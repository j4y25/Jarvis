import { db, makeId, validId } from "@/lib/db";
import { currentUserProfile, fail, sameOrigin } from "@/lib/auth";
import { runJarvisTurn } from "@/lib/ai";
import { listAvailableModels } from "@/lib/settings";
import type {
  ClientAction,
  MemoryItem,
  Msg,
  NoteItem,
  StreamChunk,
  TaskItem,
  ToolTrace,
} from "@/lib/types";

export const maxDuration = 60;

type ConvoDoc = {
  _id: string;
  userId: string;
  title: string;
  model?: string;
  messages: Msg[];
  updatedAt: Date;
};

export async function POST(req: Request) {
  const user = await currentUserProfile();
  if (!user || !sameOrigin(req)) return fail("Sign in again.", 401);
  const userId = user._id;

  const body = (await req.json().catch(() => ({}))) as {
    id?: string | null;
    model?: string;
    content?: string;
    trimToIndex?: number;
  };

  const content = typeof body.content === "string" ? body.content.trim() : "";
  if (!content || content.length > 24000) {
    return fail("Message must be 1 to 24,000 characters.");
  }

  const { models, config } = await listAvailableModels(userId);
  const model =
    body.model && models.includes(body.model)
      ? body.model
      : config.preferredModel && models.includes(config.preferredModel)
      ? config.preferredModel
      : models[0] ?? "jarvis/neural-core";

  const d = await db();
  const convos = d.collection<ConvoDoc>("conversations");
  const existing =
    body.id && validId(body.id)
      ? await convos.findOne({ _id: body.id, userId })
      : null;

  if (body.id && !validId(body.id)) {
    return fail("Conversation not found.", 404);
  }

  const day = new Date().toISOString().slice(0, 10);
  const limit = Number(process.env.DAILY_LIMIT || 200);
  const usage = await d
    .collection<{ _id: string; n: number }>("usage")
    .findOneAndUpdate(
      { _id: `${userId}:${day}` },
      { $inc: { n: 1 } },
      { upsert: true, returnDocument: "after" }
    );
  if ((usage?.n ?? 1) > limit) {
    return fail("Daily message limit reached.", 429);
  }

  const convoId =
    existing?._id ? String(existing._id) : body.id && validId(body.id) ? body.id : makeId();
  let priorMessages = existing?.messages ?? [];
  if (
    priorMessages.length === 0 &&
    Array.isArray((body as { clientHistory?: Msg[] }).clientHistory)
  ) {
    priorMessages = (body as { clientHistory?: Msg[] }).clientHistory!.slice(-16);
  }
  if (
    typeof body.trimToIndex === "number" &&
    body.trimToIndex >= 0 &&
    body.trimToIndex <= priorMessages.length
  ) {
    priorMessages = priorMessages.slice(0, body.trimToIndex);
    await convos.updateOne({ _id: convoId, userId }, { $set: { messages: priorMessages } });
  }

  const userMessage: Msg = {
    id: makeId(),
    role: "user",
    content,
    createdAt: new Date().toISOString(),
  };

  await convos.updateOne(
    { _id: convoId, userId },
    {
      $push: { messages: userMessage },
      $set: { updatedAt: new Date(), model },
      $setOnInsert: { title: content.slice(0, 64), pinned: false },
    },
    { upsert: true }
  );

  const [memories, tasks, notes] = await Promise.all([
    d.collection<MemoryItem>("memories").find({ userId }).sort({ createdAt: -1 }).limit(15).toArray(),
    d.collection<TaskItem>("tasks").find({ userId }).sort({ updatedAt: -1 }).limit(15).toArray(),
    d.collection<NoteItem>("notes").find({ userId }).sort({ updatedAt: -1 }).limit(8).toArray(),
  ]);

  const history = [...priorMessages, userMessage].slice(-24);
  const abort = new AbortController();
  const encoder = new TextEncoder();
  const startedAt = Date.now();

  let answer = "";
  const tools: ToolTrace[] = [];
  const actions: ClientAction[] = [];
  let saved = false;

  const saveAssistant = async () => {
    if (saved || (!answer && tools.length === 0)) return;
    saved = true;
    const assistantMsg: Msg = {
      id: makeId(),
      role: "assistant",
      content: answer || "(Completed action)",
      createdAt: new Date().toISOString(),
      model,
      tools: tools.length ? tools : undefined,
      actions: actions.length ? actions : undefined,
      latencyMs: Date.now() - startedAt,
    };
    await convos.updateOne(
      { _id: convoId, userId },
      { $push: { messages: assistantMsg }, $set: { updatedAt: new Date(), model } }
    );
  };

  const stream = new ReadableStream({
    async start(controller) {
      const send = (chunk: StreamChunk) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(chunk)}\n`));
      };
      send({ type: "meta", conversationId: convoId, model });
      try {
        for await (const chunk of runJarvisTurn({
          userId,
          userName: user.name,
          modelId: model,
          messages: history,
          memories,
          tasks,
          notes,
          responseStyle: config.responseStyle,
          customInstructions: config.customInstructions,
          config,
          signal: abort.signal,
        })) {
          if (abort.signal.aborted) break;
          if (chunk.type === "text") answer += chunk.delta;
          else if (chunk.type === "tool") tools.push(chunk.tool);
          else if (chunk.type === "action") actions.push(chunk.action);
          send(chunk);
        }
        await saveAssistant();
        send({ type: "done", latencyMs: Date.now() - startedAt, model });
        controller.close();
      } catch (e) {
        if (abort.signal.aborted) {
          await saveAssistant();
          return;
        }
        const msg = e instanceof Error ? e.message : "Stream interrupted";
        console.error("[JARVIS chat error]", e);
        await saveAssistant();
        send({ type: "error", error: msg });
        controller.close();
      }
    },
    async cancel() {
      abort.abort();
      await saveAssistant();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-conversation-id": convoId,
    },
  });
}
