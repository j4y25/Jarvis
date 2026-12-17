import { db, dbStatus, makeId, validId } from "@/lib/db";
import { currentUserProfile, fail, sameOrigin } from "@/lib/auth";
import { getUserSettingsPublic, listAvailableModels } from "@/lib/settings";
import type { ClientAction, Msg, ToolTrace } from "@/lib/types";

export async function GET(req: Request) {
  const user = await currentUserProfile();
  if (!user) return fail("Sign in", 401);
  const userId = user._id;
  const d = await db();
  const convos = d.collection("conversations");
  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();

  if (id) {
    if (!validId(id)) return fail("Not found", 404);
    const one = await convos.findOne({ _id: id, userId });
    if (!one) return fail("Not found", 404);
    if (url.searchParams.get("format") === "markdown") {
      const msgs = (one.messages as { role: string; content: string }[] | undefined) ?? [];
      const md = [
        `# ${String(one.title ?? "JARVIS Conversation")}`,
        "",
        ...msgs.map((m) => `### ${m.role === "user" ? user.name : "JARVIS"}\n\n${m.content}`),
      ].join("\n\n---\n\n");
      return new Response(md, {
        headers: {
          "content-type": "text/markdown; charset=utf-8",
          "content-disposition": `attachment; filename="jarvis-${id}.md"`,
        },
      });
    }
    return Response.json(one);
  }

  const day = new Date().toISOString().slice(0, 10);
  const limit = Number(process.env.DAILY_LIMIT || 200);

  const [allItems, modelData, settings, usageDoc, dbInfo] = await Promise.all([
    convos
      .find({ userId }, { projection: { title: 1, pinned: 1, model: 1, updatedAt: 1, messages: 1 } })
      .sort({ updatedAt: -1 })
      .limit(80)
      .toArray(),
    listAvailableModels(userId),
    getUserSettingsPublic(userId),
    d.collection("usage").findOne({ _id: `${userId}:${day}` }),
    dbStatus(),
  ]);

  const items = allItems
    .filter((c) => !q || String(c.title ?? "").toLowerCase().includes(q))
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
    .map((c) => ({
      _id: String(c._id),
      title: String(c.title ?? "Untitled"),
      pinned: Boolean(c.pinned),
      model: c.model ? String(c.model) : undefined,
      messageCount: Array.isArray(c.messages) ? c.messages.length : 0,
      updatedAt: c.updatedAt ? new Date(String(c.updatedAt)).toISOString() : undefined,
    }));

  return Response.json({
    items,
    models: modelData.models,
    settings,
    user,
    usage: { used: Number(usageDoc?.n ?? 0), limit },
    db: dbInfo,
  });
}

export async function POST(req: Request) {
  const user = await currentUserProfile();
  if (!user || !sameOrigin(req)) return fail("Sign in again.", 401);
  const userId = user._id;
  const body = (await req.json().catch(() => ({}))) as {
    id?: string | null;
    model?: string;
    userContent?: string;
    assistantContent?: string;
    tools?: ToolTrace[];
    actions?: ClientAction[];
    latencyMs?: number;
    trimToIndex?: number;
  };
  const userContent = String(body.userContent ?? "").trim();
  const assistantContent = String(body.assistantContent ?? "").trim();
  if (!userContent || !assistantContent) return fail("Message content required.");

  const d = await db();
  const convos = d.collection("conversations");
  const existing =
    body.id && validId(body.id) ? await convos.findOne({ _id: body.id, userId }) : null;
  const convoId = existing?._id ? String(existing._id) : body.id && validId(body.id) ? body.id : makeId();

  if (
    existing &&
    typeof body.trimToIndex === "number" &&
    body.trimToIndex >= 0 &&
    Array.isArray(existing.messages) &&
    body.trimToIndex <= existing.messages.length
  ) {
    await convos.updateOne(
      { _id: convoId, userId },
      { $set: { messages: existing.messages.slice(0, body.trimToIndex) } }
    );
  }

  const day = new Date().toISOString().slice(0, 10);
  await d
    .collection("usage")
    .findOneAndUpdate({ _id: `${userId}:${day}` }, { $inc: { n: 1 } }, { upsert: true });

  const now = new Date().toISOString();
  const userMsg: Msg = { id: makeId(), role: "user", content: userContent, createdAt: now };
  const assistantMsg: Msg = {
    id: makeId(),
    role: "assistant",
    content: assistantContent,
    createdAt: now,
    model: body.model || "free/auto",
    tools: body.tools?.length ? body.tools : undefined,
    actions: body.actions?.length ? body.actions : undefined,
    latencyMs: body.latencyMs,
  };

  await convos.updateOne(
    { _id: convoId, userId },
    {
      $push: { messages: { $each: [userMsg, assistantMsg] } },
      $set: { updatedAt: new Date(), model: assistantMsg.model },
      $setOnInsert: { title: userContent.slice(0, 64), pinned: false },
    },
    { upsert: true }
  );

  return Response.json({ ok: true, id: convoId });
}

export async function PATCH(req: Request) {
  const user = await currentUserProfile();
  if (!user || !sameOrigin(req)) return fail("Not allowed", 403);
  const body = (await req.json().catch(() => ({}))) as {
    id?: string;
    title?: string;
    pinned?: boolean;
  };
  if (!validId(body.id)) return fail("Not found", 404);
  const patch: Record<string, unknown> = {};
  if (typeof body.title === "string" && body.title.trim()) {
    patch.title = body.title.trim().slice(0, 100);
  }
  if (typeof body.pinned === "boolean") {
    patch.pinned = body.pinned;
  }
  if (!Object.keys(patch).length) return fail("Nothing to update.");
  const res = await (await db())
    .collection("conversations")
    .updateOne({ _id: body.id, userId: user._id }, { $set: patch });
  if (!res.matchedCount) return fail("Not found", 404);
  return Response.json({ ok: true });
}

export async function DELETE(req: Request) {
  const user = await currentUserProfile();
  if (!user || !sameOrigin(req)) return fail("Not allowed", 403);
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!validId(id)) return fail("Not found", 404);
  await (await db()).collection("conversations").deleteOne({ _id: id, userId: user._id });
  return Response.json({ ok: true });
}
