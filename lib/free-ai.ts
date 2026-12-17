"use client";
import { buildSystemPrompt } from "./prompts";
import type {
  ClientAction,
  MemoryItem,
  Msg,
  NoteItem,
  ResponseStyle,
  TaskItem,
  ToolTrace,
} from "./types";

export type FreeModelOption = {
  id: string;
  label: string;
  provider: string;
  needsPuterAuth?: boolean;
};

export const DEFAULT_FREE_MODELS: FreeModelOption[] = [
  { id: "free/auto", label: "JARVIS Auto (Best Free AI)", provider: "Auto" },
  { id: "puter/gpt-4o-mini", label: "OpenAI GPT-4o Mini (Free)", provider: "OpenAI", needsPuterAuth: true },
  { id: "puter/gpt-4o", label: "OpenAI GPT-4o (Free)", provider: "OpenAI", needsPuterAuth: true },
  { id: "puter/claude-3-7-sonnet", label: "Claude 3.7 Sonnet (Free)", provider: "Anthropic", needsPuterAuth: true },
  { id: "puter/gemini-2.5-flash", label: "Gemini 2.5 Flash (Free)", provider: "Google", needsPuterAuth: true },
  { id: "puter/deepseek-chat", label: "DeepSeek Chat (Free)", provider: "DeepSeek", needsPuterAuth: true },
  { id: "puter/deepseek-reasoner", label: "DeepSeek Reasoner (Free)", provider: "DeepSeek", needsPuterAuth: true },
  { id: "puter/grok-3-mini", label: "xAI Grok (Free)", provider: "xAI", needsPuterAuth: true },
  { id: "free/pollinations", label: "Pollinations Free (No Sign-In)", provider: "Pollinations" },
  { id: "jarvis/neural-core", label: "JARVIS Instant Tools & Knowledge", provider: "Built-in" },
];

type PuterRawModel = {
  id?: string;
  name?: string;
  provider?: string;
  aliases?: string[];
};

type PuterApi = {
  auth: {
    isSignedIn: () => boolean;
    signIn: (opts?: { attempt_temp_user_creation?: boolean }) => Promise<unknown>;
  };
  ai: {
    listModels?: () => Promise<PuterRawModel[]>;
    chat: (
      promptOrMessages: string | { role: string; content: string }[],
      opts?: { model?: string; stream?: boolean }
    ) => Promise<AsyncIterable<{ text?: string }> | { message?: { content?: string }; toString?: () => string }>;
  };
};

let puterLoadPromise: Promise<PuterApi | null> | null = null;

export function getPuter(): PuterApi | null {
  if (typeof window === "undefined") return null;
  return ((window as unknown as { puter?: PuterApi }).puter) ?? null;
}

export function loadPuter(): Promise<PuterApi | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  const existing = getPuter();
  if (existing) return Promise.resolve(existing);
  if (puterLoadPromise) return puterLoadPromise;

  puterLoadPromise = new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://js.puter.com/v2/";
    script.async = true;
    const timer = setTimeout(() => resolve(getPuter()), 6500);
    script.onload = () => {
      clearTimeout(timer);
      resolve(getPuter());
    };
    script.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    document.head.appendChild(script);
  });
  return puterLoadPromise;
}

export function isPuterSignedIn(): boolean {
  try {
    return Boolean(getPuter()?.auth?.isSignedIn());
  } catch {
    return false;
  }
}

export async function ensurePuterSession(interactive: boolean): Promise<boolean> {
  const p = await loadPuter();
  if (!p?.auth) return false;
  try {
    if (p.auth.isSignedIn()) return true;
    if (!interactive) return false;
    await p.auth.signIn({ attempt_temp_user_creation: true });
    return p.auth.isSignedIn();
  } catch {
    return false;
  }
}

export async function fetchCuratedPuterModels(): Promise<FreeModelOption[]> {
  const p = await loadPuter();
  if (!p?.ai?.listModels) return [];
  try {
    const raw = await p.ai.listModels();
    if (!Array.isArray(raw) || raw.length === 0) return [];

    const wantPatterns = [
      /gpt-5|gpt-4o|gpt-4\.1|o3-mini/i,
      /claude.*(sonnet|opus|haiku)/i,
      /gemini.*(flash|pro)/i,
      /deepseek.*(chat|reasoner|v3|r1)/i,
      /grok/i,
      /llama-3\.3|llama-4/i,
      /qwen.*(max|plus|coder|3)/i,
      /mistral-large/i,
    ];

    const picked: FreeModelOption[] = [];
    const seen = new Set<string>();
    for (const pat of wantPatterns) {
      const matches = raw.filter((m) => m.id && pat.test(m.id)).slice(0, 3);
      for (const m of matches) {
        const id = `puter/${m.id}`;
        if (seen.has(id)) continue;
        seen.add(id);
        picked.push({
          id,
          label: `${m.name || m.id} (Free)`,
          provider: m.provider || "All-AI",
          needsPuterAuth: true,
        });
      }
    }
    return picked.slice(0, 18);
  } catch {
    return [];
  }
}

function extractToolCalls(text: string): {
  calls: { name: string; arguments: Record<string, unknown> }[];
  cleaned: string;
} {
  const calls: { name: string; arguments: Record<string, unknown> }[] = [];
  const cleaned = text.replace(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g, (_, inner) => {
    try {
      const parsed = JSON.parse(inner) as { name?: string; arguments?: Record<string, unknown> };
      if (parsed.name) calls.push({ name: parsed.name, arguments: parsed.arguments ?? {} });
    } catch {
      /* ignore */
    }
    return "";
  });
  return { calls, cleaned: cleaned.trim() };
}

function pendingTagPrefixLength(text: string, tag = "<tool_call>"): number {
  const maxCheck = Math.min(text.length, tag.length - 1);
  for (let len = maxCheck; len >= 1; len--) {
    if (tag.startsWith(text.slice(-len))) return len;
  }
  return 0;
}

export async function runPollinationsKeyless(params: {
  userName: string;
  messages: Msg[];
  responseStyle: ResponseStyle;
  customInstructions: string;
  memories: MemoryItem[];
  tasks: TaskItem[];
  notes: NoteItem[];
  signal?: AbortSignal;
}): Promise<{ ok: true; text: string } | { ok: false; reason: string }> {
  const systemPrompt = buildSystemPrompt({
    userName: params.userName,
    responseStyle: params.responseStyle,
    customInstructions: params.customInstructions,
    memories: params.memories,
    tasks: params.tasks,
    notes: params.notes,
    enableUniversalTools: false,
  }).slice(0, 900);

  const recent = params.messages
    .slice(-4)
    .map((m) => `${m.role === "user" ? "User" : "JARVIS"}: ${m.content}`)
    .join("\n");

  const url = `https://text.pollinations.ai/${encodeURIComponent(recent)}?system=${encodeURIComponent(
    systemPrompt
  )}`;

  try {
    const res = await fetch(url, { signal: params.signal ?? AbortSignal.timeout(18000) });
    const body = await res.text();
    if (!res.ok) {
      return { ok: false, reason: body.slice(0, 140) };
    }
    if (!body.trim() || body.includes("Free limit reached")) {
      return { ok: false, reason: "Cooldown active" };
    }
    return { ok: true, text: body.trim() };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : "Network unavailable" };
  }
}

export type FreeStreamCallbacks = {
  onStatus: (text: string) => void;
  onTool: (tool: ToolTrace) => void;
  onAction: (action: ClientAction) => void;
  onDelta: (delta: string) => void;
};

export async function runPuterAiTurn(params: {
  modelName: string;
  userName: string;
  messages: Msg[];
  responseStyle: ResponseStyle;
  customInstructions: string;
  memories: MemoryItem[];
  tasks: TaskItem[];
  notes: NoteItem[];
  signal: AbortSignal;
  callbacks: FreeStreamCallbacks;
}): Promise<string> {
  const p = await loadPuter();
  if (!p?.ai?.chat) throw new Error("Free All-AI cloud script failed to load.");

  const systemPrompt = buildSystemPrompt({
    userName: params.userName,
    responseStyle: params.responseStyle,
    customInstructions: params.customInstructions,
    memories: params.memories,
    tasks: params.tasks,
    notes: params.notes,
    enableUniversalTools: true,
  });

  const convo: { role: string; content: string }[] = [
    { role: "system", content: systemPrompt },
    ...params.messages.map((m) => ({ role: m.role, content: m.content })),
  ];

  let finalAnswer = "";

  for (let round = 0; round < 3; round++) {
    if (params.signal.aborted) break;
    const response = await p.ai.chat(convo, {
      model: params.modelName || undefined,
      stream: true,
    });

    let full = "";
    let emittedLen = 0;
    let inToolBlock = false;

    const handleDelta = (delta: string) => {
      if (!delta) return;
      full += delta;
      if (inToolBlock) {
        const closeIdx = full.indexOf("</tool_call>", emittedLen);
        if (closeIdx >= 0) {
          inToolBlock = false;
          emittedLen = closeIdx + "</tool_call>".length;
        }
        return;
      }
      const openIdx = full.indexOf("<tool_call>", emittedLen);
      if (openIdx >= 0) {
        if (openIdx > emittedLen) {
          const piece = full.slice(emittedLen, openIdx);
          finalAnswer += piece;
          params.callbacks.onDelta(piece);
        }
        inToolBlock = true;
        emittedLen = openIdx;
        const closeIdx = full.indexOf("</tool_call>", openIdx);
        if (closeIdx >= 0) {
          inToolBlock = false;
          emittedLen = closeIdx + "</tool_call>".length;
        }
        return;
      }
      const visible = full.slice(emittedLen);
      const hold = pendingTagPrefixLength(visible);
      const safe = visible.length - hold;
      if (safe > 0) {
        const piece = visible.slice(0, safe);
        finalAnswer += piece;
        params.callbacks.onDelta(piece);
        emittedLen += safe;
      }
    };

    if (response && Symbol.asyncIterator in (response as object)) {
      for await (const part of response as AsyncIterable<{ text?: string }>) {
        if (params.signal.aborted) break;
        if (part?.text) handleDelta(part.text);
      }
    } else {
      const single =
        (response as { message?: { content?: string }; toString?: () => string })?.message?.content ??
        String(response ?? "");
      handleDelta(single);
    }

    if (!inToolBlock && emittedLen < full.length) {
      const tail = full.slice(emittedLen);
      finalAnswer += tail;
      params.callbacks.onDelta(tail);
    }

    const { calls } = extractToolCalls(full);
    if (!calls.length) break;

    convo.push({ role: "assistant", content: full });
    const toolResults: string[] = [];
    for (const c of calls) {
      params.callbacks.onStatus(`Running ${c.name.replace(/_/g, " ")}...`);
      const res = await fetch("/api/tools", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tool: c.name, args: c.arguments }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        trace?: ToolTrace;
        action?: ClientAction;
        resultText?: string;
      };
      if (data.trace) params.callbacks.onTool(data.trace);
      if (data.action) params.callbacks.onAction(data.action);
      toolResults.push(`[Tool ${c.name}]: ${data.resultText ?? "{}"}`);
    }
    convo.push({
      role: "user",
      content: `Tool results:\n${toolResults.join("\n")}\nNow give the final answer.`,
    });
  }

  return finalAnswer.trim();
}
