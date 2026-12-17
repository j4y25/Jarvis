import { db, makeId, validId } from "@/lib/db";
import { currentUser, fail, sameOrigin } from "@/lib/auth";
import type { MemoryItem, NoteItem, TaskItem } from "@/lib/types";

export async function GET() {
  const userId = await currentUser();
  if (!userId) return fail("Sign in", 401);
  const d = await db();
  const [notes, tasks, memories] = await Promise.all([
    d.collection<NoteItem>("notes").find({ userId }).sort({ updatedAt: -1 }).limit(100).toArray(),
    d.collection<TaskItem>("tasks").find({ userId }).sort({ updatedAt: -1 }).limit(100).toArray(),
    d.collection<MemoryItem>("memories").find({ userId }).sort({ createdAt: -1 }).limit(100).toArray(),
  ]);
  return Response.json({ notes, tasks, memories });
}

export async function POST(req: Request) {
  const userId = await currentUser();
  if (!userId || !sameOrigin(req)) return fail("Not allowed", 403);
  const body = (await req.json().catch(() => ({}))) as {
    kind?: "note" | "task" | "memory";
    title?: string;
    content?: string;
    tag?: string;
    priority?: "low" | "normal" | "high";
    fact?: string;
    category?: string;
  };

  const d = await db();
  const now = new Date().toISOString();

  if (body.kind === "note") {
    const content = (body.content ?? "").trim();
    if (!content) return fail("Note content is required.");
    const title = (body.title ?? content.slice(0, 50)).trim();
    const note: NoteItem = {
      _id: makeId(),
      userId,
      title,
      content,
      tag: (body.tag ?? "general").trim() || "general",
      createdAt: now,
      updatedAt: now,
    };
    await d.collection("notes").insertOne(note);
    return Response.json({ ok: true, item: note });
  }

  if (body.kind === "task") {
    const title = (body.title ?? "").trim();
    if (!title) return fail("Task title is required.");
    const priority = ["low", "normal", "high"].includes(String(body.priority))
      ? (body.priority as TaskItem["priority"])
      : "normal";
    const task: TaskItem = {
      _id: makeId(),
      userId,
      title,
      completed: false,
      priority,
      createdAt: now,
      updatedAt: now,
    };
    await d.collection("tasks").insertOne(task);
    return Response.json({ ok: true, item: task });
  }

  if (body.kind === "memory") {
    const fact = (body.fact ?? "").trim();
    if (!fact) return fail("Memory fact is required.");
    const mem: MemoryItem = {
      _id: makeId(),
      userId,
      fact,
      category: (body.category ?? "preference").trim() || "preference",
      createdAt: now,
    };
    await d.collection("memories").insertOne(mem);
    return Response.json({ ok: true, item: mem });
  }

  return fail("Unsupported workspace item kind.");
}

export async function PATCH(req: Request) {
  const userId = await currentUser();
  if (!userId || !sameOrigin(req)) return fail("Not allowed", 403);
  const body = (await req.json().catch(() => ({}))) as {
    kind?: "note" | "task";
    id?: string;
    title?: string;
    content?: string;
    completed?: boolean;
    priority?: "low" | "normal" | "high";
  };
  if (!validId(body.id)) return fail("Invalid id", 404);
  const d = await db();
  const now = new Date().toISOString();

  if (body.kind === "task") {
    const patch: Record<string, unknown> = { updatedAt: now };
    if (typeof body.completed === "boolean") patch.completed = body.completed;
    if (typeof body.title === "string" && body.title.trim()) patch.title = body.title.trim();
    if (body.priority && ["low", "normal", "high"].includes(body.priority)) {
      patch.priority = body.priority;
    }
    const res = await d.collection("tasks").updateOne({ _id: body.id, userId }, { $set: patch });
    if (!res.matchedCount) return fail("Task not found", 404);
    return Response.json({ ok: true });
  }

  if (body.kind === "note") {
    const patch: Record<string, unknown> = { updatedAt: now };
    if (typeof body.title === "string" && body.title.trim()) patch.title = body.title.trim();
    if (typeof body.content === "string" && body.content.trim()) patch.content = body.content.trim();
    const res = await d.collection("notes").updateOne({ _id: body.id, userId }, { $set: patch });
    if (!res.matchedCount) return fail("Note not found", 404);
    return Response.json({ ok: true });
  }

  return fail("Unsupported kind");
}

export async function DELETE(req: Request) {
  const userId = await currentUser();
  if (!userId || !sameOrigin(req)) return fail("Not allowed", 403);
  const url = new URL(req.url);
  const kind = url.searchParams.get("kind");
  const id = url.searchParams.get("id") ?? "";
  if (!validId(id)) return fail("Invalid id", 404);
  const map: Record<string, string> = { note: "notes", task: "tasks", memory: "memories" };
  const colName = kind ? map[kind] : undefined;
  if (!colName) return fail("Invalid kind");
  await (await db()).collection(colName).deleteOne({ _id: id, userId });
  return Response.json({ ok: true });
}
