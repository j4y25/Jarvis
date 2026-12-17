import { matchVoiceCommand } from "./commands";
import { buildSystemPrompt } from "./prompts";
import { listAvailableModels, type ResolvedRuntimeConfig } from "./settings";
import {
  TOOL_DEFINITIONS,
  executeToolCall,
  parseTimerDuration,
} from "./tools";
import type {
  ClientAction,
  MemoryItem,
  Msg,
  NoteItem,
  ResponseStyle,
  StreamChunk,
  TaskItem,
  ToolTrace,
} from "./types";

export type TurnContext = {
  userId: string;
  userName: string;
  modelId: string;
  messages: Msg[];
  memories: MemoryItem[];
  tasks: TaskItem[];
  notes: NoteItem[];
  responseStyle: ResponseStyle;
  customInstructions: string;
  config: ResolvedRuntimeConfig;
  signal: AbortSignal;
};

async function* parseSseLines(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed) yield trimmed;
      }
    }
    if (buffer.trim()) yield buffer.trim();
  } finally {
    reader.releaseLock();
  }
}

// --- Built-in JARVIS Neural Core (zero external keys needed) ---
async function* runLocalCore(ctx: TurnContext): AsyncGenerator<StreamChunk> {
  const lastUser = [...ctx.messages].reverse().find((m) => m.role === "user")?.content ?? "";
  const matched = matchVoiceCommand(lastUser);

  const emitTool = async (
    name: string,
    args: Record<string, unknown>,
    statusText: string
  ): Promise<{ trace: ToolTrace; action?: ClientAction; resultText: string; chunks: StreamChunk[] }> => {
    const chunks: StreamChunk[] = [{ type: "status", text: statusText }];
    const res = await executeToolCall(ctx.userId, name, args);
    chunks.push({ type: "tool", tool: res.trace });
    if (res.action) chunks.push({ type: "action", action: res.action });
    return { ...res, chunks };
  };

  if (matched) {
    switch (matched.kind) {
      case "weather": {
        const res = await emitTool("get_weather", { location: matched.location }, `Checking weather for ${matched.location}...`);
        for (const c of res.chunks) yield c;
        if (res.trace.status === "done" && res.trace.data) {
          const d = res.trace.data as Record<string, unknown>;
          yield {
            type: "text",
            delta: `Currently in **${d.city}${d.country ? `, ${d.country}` : ""}**, it is **${d.temperatureC}°C (${d.temperatureF}°F)** with **${String(d.condition).toLowerCase()}**. Humidity is ${d.humidity}% and winds are at ${d.windKmh} km/h.`,
          };
        } else {
          yield { type: "text", delta: `I couldn't retrieve the weather right now: ${res.trace.summary}` };
        }
        return;
      }
      case "calculate": {
        const res = await emitTool("calculate", { expression: matched.expression }, "Computing result...");
        for (const c of res.chunks) yield c;
        if (res.trace.status === "done" && res.trace.data) {
          const d = res.trace.data as Record<string, unknown>;
          yield {
            type: "text",
            delta: `**${d.expression}** equals **${d.result}**${d.note ? ` *(${d.note})*` : ""}.`,
          };
        } else {
          yield { type: "text", delta: `I couldn't evaluate \`${matched.expression}\`: ${res.trace.summary}` };
        }
        return;
      }
      case "set_timer": {
        const parsed = parseTimerDuration(matched.rawDuration);
        if (!parsed) {
          yield { type: "text", delta: "Tell me how long the timer should run — for example, `Set a timer for 5 minutes`." };
          return;
        }
        const res = await emitTool("set_timer", parsed, "Starting timer...");
        for (const c of res.chunks) yield c;
        yield {
          type: "text",
          delta: `Timer armed for **${res.trace.summary.replace("Timer set: ", "")}**. I'll alert you when it finishes.`,
        };
        return;
      }
      case "add_note": {
        const res = await emitTool("create_note", { content: matched.content }, "Saving note...");
        for (const c of res.chunks) yield c;
        yield { type: "text", delta: `Saved to your notes: **"${matched.content}"**.` };
        return;
      }
      case "add_task": {
        const res = await emitTool("create_task", { title: matched.title }, "Adding task...");
        for (const c of res.chunks) yield c;
        yield { type: "text", delta: `Task added: **${matched.title}**.` };
        return;
      }
      case "complete_task": {
        const res = await emitTool("complete_task", { title: matched.title }, "Updating task...");
        for (const c of res.chunks) yield c;
        yield {
          type: "text",
          delta:
            res.trace.status === "done"
              ? `Marked **${res.trace.summary.replace("Completed ", "")}** as completed.`
              : res.trace.summary,
        };
        return;
      }
      case "remember": {
        const res = await emitTool("save_memory", { fact: matched.fact }, "Updating memory...");
        for (const c of res.chunks) yield c;
        yield { type: "text", delta: `Understood, ${ctx.userName}. I'll remember: **${matched.fact}**.` };
        return;
      }
      case "open_site": {
        const res = await emitTool("open_url", { url: matched.url, label: matched.label }, `Launching ${matched.label}...`);
        for (const c of res.chunks) yield c;
        yield { type: "text", delta: `Opening **${matched.label}** for you now.` };
        return;
      }
      case "search_web": {
        const urlMap = {
          google: `https://www.google.com/search?q=${encodeURIComponent(matched.query)}`,
          youtube: `https://www.youtube.com/results?search_query=${encodeURIComponent(matched.query)}`,
          github: `https://github.com/search?q=${encodeURIComponent(matched.query)}`,
        };
        const label = `${matched.engine[0].toUpperCase() + matched.engine.slice(1)} Search: ${matched.query}`;
        const res = await emitTool("open_url", { url: urlMap[matched.engine], label }, `Searching ${matched.engine}...`);
        for (const c of res.chunks) yield c;
        yield { type: "text", delta: `Launched a ${matched.engine} search for **"${matched.query}"**.` };
        return;
      }
      case "search_wiki": {
        const res = await emitTool("search_knowledge", { query: matched.query }, `Looking up "${matched.query}"...`);
        for (const c of res.chunks) yield c;
        if (res.trace.data) {
          const d = res.trace.data as Record<string, unknown>;
          yield { type: "text", delta: `### ${d.title}\n\n${d.summary}` };
        }
        return;
      }
      case "system_status": {
        const res = await emitTool("system_status", {}, "Running system diagnostics...");
        for (const c of res.chunks) yield c;
        const d = (res.trace.data ?? {}) as Record<string, unknown>;
        yield {
          type: "text",
          delta: `All core systems nominal, ${ctx.userName}.\n\n- **Database Engine:** \`${d.engine}\` (${d.detail})\n- **Saved Notes:** ${d.notesCount}\n- **Open Tasks:** ${d.tasksOpen}\n- **Stored Memories:** ${d.memoriesCount}\n- **Voice & 3D Hologram Core:** Online`,
        };
        return;
      }
      case "time": {
        const now = new Date();
        const formatted = now.toLocaleString("en-US", {
          weekday: "long",
          year: "numeric",
          month: "long",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        });
        yield { type: "text", delta: `It is currently **${formatted}** (server local time).` };
        return;
      }
      default:
        break;
    }
  }

  // Conversational intelligence + live factual lookup on JARVIS Neural Core
  const lower = lastUser.toLowerCase().trim();
  if (/^(hi|hello|hey|good morning|good afternoon|good evening|yo)\b/.test(lower) && lower.length < 40) {
    const openCount = ctx.tasks.filter((t) => !t.completed).length;
    yield {
      type: "text",
      delta: `Online and ready, **${ctx.userName}**.${
        openCount > 0 ? ` You currently have **${openCount} open task${openCount === 1 ? "" : "s"}**.` : ""
      } Speak a voice command, ask a question, or connect a Gemini / OpenAI / Groq / Anthropic / Ollama model in **Settings** for full deep reasoning.`,
    };
    return;
  }

  if (/\b(who are you|what can you do|help|capabilities|commands)\b/i.test(lower) && lower.length < 80) {
    yield {
      type: "text",
      delta: [
        `I'm **JARVIS**, your full-stack voice-activated AI command system.`,
        "",
        "**Active capabilities right now:**",
        "- **Voice Commands & Wake Word:** Say *\"Hey Jarvis\"*, toggle hands-free continuous mode, or press `Ctrl+Space`.",
        "- **Live Knowledge & Weather:** Ask *\"What's the weather in Tokyo?\"* or *\"Who was Alan Turing?\"*",
        "- **Timers, Notes, Tasks & Memory:** *\"Set a timer for 5 minutes\"*, *\"Add task deploy app\"*, *\"Remember that I use Next.js\"*",
        "- **Math, Units & Currency:** *\"Calculate 18% of 4250\"*, *\"Convert 100 USD to INR\"*",
        "- **Frontier AI Models:** Open **Settings** (gear icon) and add a **Google Gemini**, **Groq**, **OpenAI**, **Anthropic**, or **Ollama** endpoint to unlock full coding and deep reasoning.",
      ].join("\n"),
    };
    return;
  }

  if (/\b(my tasks|show tasks|what are my tasks|list tasks)\b/i.test(lower)) {
    const open = ctx.tasks.filter((t) => !t.completed);
    yield {
      type: "text",
      delta: open.length
        ? `Your open tasks:\n${open.map((t, i) => `${i + 1}. **${t.title}** (${t.priority})`).join("\n")}`
        : "Your task queue is completely clear.",
    };
    return;
  }

  if (/\b(my notes|show notes|list notes)\b/i.test(lower)) {
    yield {
      type: "text",
      delta: ctx.notes.length
        ? `Recent notes:\n${ctx.notes.slice(0, 6).map((n) => `- **${n.title}**: ${n.content}`).join("\n")}`
        : "You don't have any saved notes yet. Say *\"Take a note: ...\"* to create one.",
    };
    return;
  }

  if (/\b(what do you remember|my memories|what do you know about me)\b/i.test(lower)) {
    yield {
      type: "text",
      delta: ctx.memories.length
        ? `Here is what I remember:\n${ctx.memories.map((m) => `- ${m.fact}`).join("\n")}`
        : "No persistent memories saved yet. Say *\"Remember that ...\"* anytime.",
    };
    return;
  }

  // Question lookup via Wikipedia/DuckDuckGo when user asks a factual question
  const questionTopic = lastUser
    .replace(/^(?:who is|who was|what is|what are|tell me about|explain|define|search for)\s+/i, "")
    .replace(/\?+$/, "")
    .trim();

  if (questionTopic.length >= 2 && questionTopic.length <= 120) {
    const res = await emitTool("search_knowledge", { query: questionTopic }, `Searching knowledge for "${questionTopic}"...`);
    for (const c of res.chunks) yield c;
    const d = res.trace.data as { title?: string; summary?: string; source?: string; url?: string } | undefined;
    if (d?.summary && !d.summary.startsWith("No instant knowledge card")) {
      yield {
        type: "text",
        delta: `### ${d.title}\n\n${d.summary}${
          d.url ? `\n\n*Source: [${d.source}](${d.url})*` : ""
        }\n\n> **Tip:** Connect a Gemini, OpenAI, Groq, Anthropic, or local Ollama model in **Settings** for multi-step coding, brainstorming, and custom analysis.`,
      };
      return;
    }
  }

  // Friendly guidance when no cloud/local LLM is configured for open-ended reasoning
  const { providers } = await listAvailableModels(ctx.userId);
  const configuredOthers = providers.filter((p) => p.id !== "jarvis" && p.configured);
  if (configuredOthers.length > 0) {
    yield {
      type: "text",
      delta: `You're currently on **JARVIS Neural Core** (built-in commands & live lookup). Switch the model selector at the top to **${configuredOthers[0].models[0]}** for full generative AI responses on "${lastUser.slice(0, 80)}".`,
    };
  } else {
    yield {
      type: "text",
      delta: [
        `I received: **"${lastUser}"**`,
        "",
        `Right now I am running on **JARVIS Neural Core** (built-in voice commands, live weather, Wikipedia/knowledge lookup, math/currency, timers, notes, tasks, and memories) because no external LLM key or Ollama instance is connected yet.`,
        "",
        `To get frontier-grade reasoning, coding, and open-ended conversation:`,
        `1. Click **Settings** (top-right gear icon) -> **AI Providers**.`,
        `2. Paste a free/cloud key (**Google Gemini**, **Groq**, **OpenAI**, **Anthropic**, or **OpenRouter**) OR start **Ollama** locally.`,
        `3. Select your new model from the top model dropdown and ask again!`,
      ].join("\n"),
    };
  }
}

// --- OpenAI-Compatible Streaming + Native Tool Loop (OpenAI, Groq, OpenRouter) ---
async function* runOpenAiCompat(
  ctx: TurnContext,
  url: string,
  apiKey: string,
  model: string,
  extraHeaders: Record<string, string> = {}
): AsyncGenerator<StreamChunk> {
  const systemPrompt = buildSystemPrompt({
    userName: ctx.userName,
    responseStyle: ctx.responseStyle,
    customInstructions: ctx.customInstructions,
    memories: ctx.memories,
    tasks: ctx.tasks,
    notes: ctx.notes,
    enableUniversalTools: false,
  });

  type OaiMsg = {
    role: string;
    content: string | null;
    tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
    tool_call_id?: string;
  };

  const convo: OaiMsg[] = [
    { role: "system", content: systemPrompt },
    ...ctx.messages.map((m) => ({ role: m.role, content: m.content })),
  ];

  const tools = TOOL_DEFINITIONS.map((t) => ({
    type: "function" as const,
    function: t,
  }));

  for (let round = 0; round < 3; round++) {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
        ...extraHeaders,
      },
      body: JSON.stringify({
        model,
        messages: convo,
        tools,
        tool_choice: "auto",
        stream: true,
      }),
      signal: ctx.signal,
    });

    if (!res.ok || !res.body) {
      const errBody = await res.text().catch(() => "");
      throw new Error(`Provider returned ${res.status}: ${errBody.slice(0, 220)}`);
    }

    let textAcc = "";
    const toolAcc = new Map<number, { id: string; name: string; arguments: string }>();

    for await (const line of parseSseLines(res.body, ctx.signal)) {
      const raw = line.replace(/^data:\s*/, "");
      if (raw === "[DONE]" || !raw.startsWith("{")) continue;
      const j = JSON.parse(raw) as {
        error?: { message?: string };
        choices?: {
          delta?: {
            content?: string;
            tool_calls?: {
              index: number;
              id?: string;
              function?: { name?: string; arguments?: string };
            }[];
          };
        }[];
      };
      if (j.error) throw new Error(j.error.message || "Provider stream error");
      const delta = j.choices?.[0]?.delta;
      if (!delta) continue;
      if (delta.content) {
        textAcc += delta.content;
        yield { type: "text", delta: delta.content };
      }
      if (delta.tool_calls) {
        for (const tc of delta.tool_calls) {
          const entry = toolAcc.get(tc.index) ?? { id: tc.id || `call_${tc.index}`, name: "", arguments: "" };
          if (tc.id) entry.id = tc.id;
          if (tc.function?.name) entry.name += tc.function.name;
          if (tc.function?.arguments) entry.arguments += tc.function.arguments;
          toolAcc.set(tc.index, entry);
        }
      }
    }

    if (toolAcc.size === 0) break;

    const calls = [...toolAcc.values()];
    convo.push({
      role: "assistant",
      content: textAcc || null,
      tool_calls: calls.map((c) => ({
        id: c.id,
        type: "function",
        function: { name: c.name, arguments: c.arguments },
      })),
    });

    for (const c of calls) {
      yield { type: "status", text: `Running ${c.name.replace(/_/g, " ")}...` };
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(c.arguments || "{}");
      } catch {
        args = {};
      }
      const executed = await executeToolCall(ctx.userId, c.name, args);
      yield { type: "tool", tool: executed.trace };
      if (executed.action) yield { type: "action", action: executed.action };
      convo.push({ role: "tool", tool_call_id: c.id, content: executed.resultText });
    }
  }
}

// --- Google Gemini Native SSE Streaming + Function Calling ---
async function* runGemini(ctx: TurnContext, model: string): AsyncGenerator<StreamChunk> {
  const systemPrompt = buildSystemPrompt({
    userName: ctx.userName,
    responseStyle: ctx.responseStyle,
    customInstructions: ctx.customInstructions,
    memories: ctx.memories,
    tasks: ctx.tasks,
    notes: ctx.notes,
    enableUniversalTools: false,
  });

  type GeminiPart =
    | { text: string }
    | { functionCall: { name: string; args: Record<string, unknown> } }
    | { functionResponse: { name: string; response: { result: string } } };

  const contents: { role: "user" | "model"; parts: GeminiPart[] }[] = ctx.messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:streamGenerateContent?alt=sse`;

  for (let round = 0; round < 3; round++) {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": ctx.config.geminiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        tools: [{ functionDeclarations: TOOL_DEFINITIONS }],
      }),
      signal: ctx.signal,
    });

    if (!res.ok || !res.body) {
      const errBody = await res.text().catch(() => "");
      throw new Error(`Gemini returned ${res.status}: ${errBody.slice(0, 220)}`);
    }

    const modelParts: GeminiPart[] = [];
    const fnCalls: { name: string; args: Record<string, unknown> }[] = [];

    for await (const line of parseSseLines(res.body, ctx.signal)) {
      const raw = line.replace(/^data:\s*/, "");
      if (!raw.startsWith("{")) continue;
      const j = JSON.parse(raw) as {
        error?: { message?: string };
        candidates?: { content?: { parts?: GeminiPart[] } }[];
      };
      if (j.error) throw new Error(j.error.message || "Gemini stream error");
      const parts = j.candidates?.[0]?.content?.parts ?? [];
      for (const p of parts) {
        if ("text" in p && p.text) {
          modelParts.push({ text: p.text });
          yield { type: "text", delta: p.text };
        } else if ("functionCall" in p && p.functionCall) {
          modelParts.push(p);
          fnCalls.push(p.functionCall);
        }
      }
    }

    if (fnCalls.length === 0) break;

    contents.push({ role: "model", parts: modelParts });
    const responseParts: GeminiPart[] = [];
    for (const fc of fnCalls) {
      yield { type: "status", text: `Running ${fc.name.replace(/_/g, " ")}...` };
      const executed = await executeToolCall(ctx.userId, fc.name, fc.args ?? {});
      yield { type: "tool", tool: executed.trace };
      if (executed.action) yield { type: "action", action: executed.action };
      responseParts.push({
        functionResponse: { name: fc.name, response: { result: executed.resultText } },
      });
    }
    contents.push({ role: "user", parts: responseParts });
  }
}

// --- Universal Tool-Aware Streamer for Ollama & Anthropic ---
function extractToolCalls(text: string): { calls: { name: string; arguments: Record<string, unknown> }[]; cleaned: string } {
  const calls: { name: string; arguments: Record<string, unknown> }[] = [];
  const cleaned = text.replace(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g, (_, inner) => {
    try {
      const parsed = JSON.parse(inner) as { name?: string; arguments?: Record<string, unknown> };
      if (parsed.name) calls.push({ name: parsed.name, arguments: parsed.arguments ?? {} });
    } catch {
      /* ignore malformed */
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

async function* streamWithUniversalToolSupport(
  ctx: TurnContext,
  initialSystem: string,
  fetchTurn: (
    convo: { role: "user" | "assistant"; content: string }[],
    system: string
  ) => AsyncGenerator<string>
): AsyncGenerator<StreamChunk> {
  const convo: { role: "user" | "assistant"; content: string }[] = ctx.messages.map((m) => ({
    role: m.role,
    content: m.content,
  }));

  for (let round = 0; round < 3; round++) {
    let full = "";
    let emittedLen = 0;
    let inToolBlock = false;

    for await (const delta of fetchTurn(convo, initialSystem)) {
      full += delta;
      if (inToolBlock) {
        const closeIdx = full.indexOf("</tool_call>", emittedLen);
        if (closeIdx >= 0) {
          inToolBlock = false;
          emittedLen = closeIdx + "</tool_call>".length;
        }
        continue;
      }
      const openIdx = full.indexOf("<tool_call>", emittedLen);
      if (openIdx >= 0) {
        if (openIdx > emittedLen) {
          yield { type: "text", delta: full.slice(emittedLen, openIdx) };
        }
        inToolBlock = true;
        emittedLen = openIdx;
        const closeIdx = full.indexOf("</tool_call>", openIdx);
        if (closeIdx >= 0) {
          inToolBlock = false;
          emittedLen = closeIdx + "</tool_call>".length;
        }
        continue;
      }
      const visibleCandidate = full.slice(emittedLen);
      const holdLen = pendingTagPrefixLength(visibleCandidate);
      const safeCount = visibleCandidate.length - holdLen;
      if (safeCount > 0) {
        yield { type: "text", delta: visibleCandidate.slice(0, safeCount) };
        emittedLen += safeCount;
      }
    }

    if (!inToolBlock && emittedLen < full.length) {
      yield { type: "text", delta: full.slice(emittedLen) };
    }

    const { calls } = extractToolCalls(full);
    if (!calls.length) break;

    convo.push({ role: "assistant", content: full });
    const results: string[] = [];
    for (const c of calls) {
      yield { type: "status", text: `Running ${c.name.replace(/_/g, " ")}...` };
      const executed = await executeToolCall(ctx.userId, c.name, c.arguments);
      yield { type: "tool", tool: executed.trace };
      if (executed.action) yield { type: "action", action: executed.action };
      results.push(`[Tool ${c.name}]: ${executed.resultText}`);
    }
    convo.push({
      role: "user",
      content: `Tool results:\n${results.join("\n")}\nNow give the final answer.`,
    });
  }
}

async function* runAnthropic(ctx: TurnContext, model: string): AsyncGenerator<StreamChunk> {
  const systemPrompt = buildSystemPrompt({
    userName: ctx.userName,
    responseStyle: ctx.responseStyle,
    customInstructions: ctx.customInstructions,
    memories: ctx.memories,
    tasks: ctx.tasks,
    notes: ctx.notes,
    enableUniversalTools: true,
  });

  yield* streamWithUniversalToolSupport(ctx, systemPrompt, async function* (convo, system) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": ctx.config.anthropicKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({ model, max_tokens: 4096, system, messages: convo, stream: true }),
      signal: ctx.signal,
    });
    if (!res.ok || !res.body) {
      const errBody = await res.text().catch(() => "");
      throw new Error(`Anthropic returned ${res.status}: ${errBody.slice(0, 220)}`);
    }
    for await (const line of parseSseLines(res.body, ctx.signal)) {
      const raw = line.replace(/^data:\s*/, "");
      if (!raw.startsWith("{")) continue;
      const j = JSON.parse(raw) as { error?: { message?: string }; delta?: { text?: string } };
      if (j.error) throw new Error(j.error.message || "Anthropic stream error");
      if (j.delta?.text) yield j.delta.text;
    }
  });
}

async function* runOllama(ctx: TurnContext, model: string): AsyncGenerator<StreamChunk> {
  const systemPrompt = buildSystemPrompt({
    userName: ctx.userName,
    responseStyle: ctx.responseStyle,
    customInstructions: ctx.customInstructions,
    memories: ctx.memories,
    tasks: ctx.tasks,
    notes: ctx.notes,
    enableUniversalTools: true,
  });
  const cleanBase = ctx.config.ollamaBaseUrl.replace(/\/+$/, "");

  yield* streamWithUniversalToolSupport(ctx, systemPrompt, async function* (convo, system) {
    const res = await fetch(`${cleanBase}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [{ role: "system", content: system }, ...convo],
        stream: true,
      }),
      signal: ctx.signal,
    });
    if (!res.ok || !res.body) {
      const errBody = await res.text().catch(() => "");
      throw new Error(`Ollama returned ${res.status}: ${errBody.slice(0, 220)}`);
    }
    for await (const line of parseSseLines(res.body, ctx.signal)) {
      if (!line.startsWith("{")) continue;
      const j = JSON.parse(line) as { error?: string; message?: { content?: string } };
      if (j.error) throw new Error(j.error);
      if (j.message?.content) yield j.message.content;
    }
  });
}

export async function* runJarvisTurn(ctx: TurnContext): AsyncGenerator<StreamChunk> {
  const slash = ctx.modelId.indexOf("/");
  const provider = slash >= 0 ? ctx.modelId.slice(0, slash) : "jarvis";
  const model = slash >= 0 ? ctx.modelId.slice(slash + 1) : ctx.modelId;

  switch (provider) {
    case "jarvis":
      yield* runLocalCore(ctx);
      return;
    case "gemini":
      yield* runGemini(ctx, model);
      return;
    case "openai":
      yield* runOpenAiCompat(
        ctx,
        `${ctx.config.openaiBaseUrl.replace(/\/+$/, "")}/chat/completions`,
        ctx.config.openaiKey,
        model
      );
      return;
    case "groq":
      yield* runOpenAiCompat(
        ctx,
        "https://api.groq.com/openai/v1/chat/completions",
        ctx.config.groqKey,
        model
      );
      return;
    case "openrouter":
      yield* runOpenAiCompat(
        ctx,
        "https://openrouter.ai/api/v1/chat/completions",
        ctx.config.openrouterKey,
        model,
        { "HTTP-Referer": process.env.APP_URL || "http://localhost:3000", "X-Title": "JARVIS AI" }
      );
      return;
    case "anthropic":
      yield* runAnthropic(ctx, model);
      return;
    case "ollama":
      yield* runOllama(ctx, model);
      return;
    default:
      yield* runLocalCore(ctx);
  }
}
