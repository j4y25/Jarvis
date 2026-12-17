"use client";
import type { ConversationSummary, Msg } from "./types";

export type StoredConversation = ConversationSummary & {
  messages: Msg[];
  updatedAt: string;
};

const keyFor = (userId: string) => `jarvis:v2:chats:${userId}`;

export function clientMakeId(): string {
  const bytes = new Uint8Array(12);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 12; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function loadLocalChats(userId: string): StoredConversation[] {
  if (typeof window === "undefined" || !userId) return [];
  try {
    const raw = window.localStorage.getItem(keyFor(userId));
    if (!raw) return [];
    const list = JSON.parse(raw) as StoredConversation[];
    if (!Array.isArray(list)) return [];
    return sortLocalChats(list);
  } catch {
    return [];
  }
}

function saveLocalChats(userId: string, list: StoredConversation[]) {
  if (typeof window === "undefined" || !userId) return;
  try {
    window.localStorage.setItem(keyFor(userId), JSON.stringify(sortLocalChats(list).slice(0, 80)));
  } catch {
    /* ignore storage quota errors */
  }
}

function sortLocalChats(list: StoredConversation[]): StoredConversation[] {
  return [...list].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    return new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime();
  });
}

export function upsertLocalChat(
  userId: string,
  convo: {
    _id: string;
    title?: string;
    pinned?: boolean;
    model?: string;
    messages: Msg[];
    updatedAt?: string;
  }
) {
  if (!userId || !convo._id) return;
  const list = loadLocalChats(userId);
  const idx = list.findIndex((c) => c._id === convo._id);
  const existing = idx >= 0 ? list[idx] : undefined;
  const next: StoredConversation = {
    _id: convo._id,
    title:
      convo.title ||
      existing?.title ||
      convo.messages.find((m) => m.role === "user")?.content.slice(0, 64) ||
      "New Chat",
    pinned: convo.pinned ?? existing?.pinned ?? false,
    model: convo.model ?? existing?.model,
    messages: convo.messages,
    messageCount: convo.messages.length,
    updatedAt: convo.updatedAt || new Date().toISOString(),
  };
  if (idx >= 0) list[idx] = next;
  else list.unshift(next);
  saveLocalChats(userId, list);
}

export function patchLocalChat(
  userId: string,
  convoId: string,
  patch: { title?: string; pinned?: boolean }
) {
  if (!userId || !convoId) return;
  const list = loadLocalChats(userId);
  const idx = list.findIndex((c) => c._id === convoId);
  if (idx < 0) return;
  list[idx] = { ...list[idx], ...patch };
  saveLocalChats(userId, list);
}

export function deleteLocalChat(userId: string, convoId: string) {
  if (!userId || !convoId) return;
  const list = loadLocalChats(userId).filter((c) => c._id !== convoId);
  saveLocalChats(userId, list);
}

export function mergeConversationLists(
  serverItems: ConversationSummary[],
  localItems: StoredConversation[],
  isPersistentDb: boolean
): ConversationSummary[] {
  const byId = new Map<string, ConversationSummary>();
  for (const l of localItems) {
    byId.set(l._id, {
      _id: l._id,
      title: l.title,
      pinned: l.pinned,
      model: l.model,
      messageCount: l.messages.length,
      updatedAt: l.updatedAt,
    });
  }
  for (const s of serverItems) {
    const prev = byId.get(s._id);
    if (!prev || isPersistentDb || (s.messageCount ?? 0) >= (prev.messageCount ?? 0)) {
      byId.set(s._id, s);
    }
  }
  return [...byId.values()].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    return new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime();
  });
}
