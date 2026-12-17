import type { MemoryItem, NoteItem, ResponseStyle, TaskItem } from "./types";

const STYLE_DIRECTIVES: Record<ResponseStyle, string> = {
  balanced:
    "Deliver crisp, accurate, well-structured answers using clean Markdown when helpful. Lead with the direct answer, then provide clear reasoning or actionable steps without filler.",
  "concise-voice":
    "Optimize for spoken voice delivery: keep answers direct, natural, and concise (typically 1-3 clear sentences unless code or detailed steps are explicitly requested). Avoid excessive symbols or bullet clutter.",
  "deep-technical":
    "Provide thorough, senior-engineer-level technical precision: cover architecture, edge cases, trade-offs, and complete production-ready code.",
  creative:
    "Be vivid, original, and imaginative while staying grounded in the user's intent.",
};

export function buildSystemPrompt(params: {
  userName: string;
  responseStyle: ResponseStyle;
  customInstructions?: string;
  memories: MemoryItem[];
  tasks: TaskItem[];
  notes: NoteItem[];
  enableUniversalTools?: boolean;
}): string {
  const now = new Date();
  const isoDate = now.toISOString();
  const openTasks = params.tasks.filter((t) => !t.completed).slice(0, 8);
  const recentNotes = params.notes.slice(0, 5);
  const memories = params.memories.slice(0, 12);

  const lines: string[] = [
    "You are JARVIS, an advanced full-stack AI assistant and holographic command interface.",
    `Current UTC timestamp: ${isoDate}. Operator name: ${params.userName || "Commander"}.`,
    `Style directive: ${STYLE_DIRECTIVES[params.responseStyle] ?? STYLE_DIRECTIVES.balanced}`,
    "Rules: Never fabricate facts, file paths, or real-time events. If real-time facts, weather, or calculations are needed, use your tools. Be calm, articulate, witty only when natural, and maximally helpful.",
  ];

  if (memories.length) {
    lines.push(
      "Saved Operator Memories:\n" + memories.map((m) => `- [${m.category}] ${m.fact}`).join("\n")
    );
  }
  if (openTasks.length) {
    lines.push(
      "Open Operator Tasks:\n" + openTasks.map((t) => `- (${t.priority}) ${t.title}`).join("\n")
    );
  }
  if (recentNotes.length) {
    lines.push(
      "Recent Operator Notes:\n" +
        recentNotes.map((n) => `- ${n.title}: ${n.content.slice(0, 120)}`).join("\n")
    );
  }
  if (params.customInstructions?.trim()) {
    lines.push(`Custom Operator Instructions:\n${params.customInstructions.trim()}`);
  }
  if (params.enableUniversalTools) {
    lines.push(
      [
        "Available Tools:",
        "You may invoke a tool by outputting ONLY a block in this exact format when needed:",
        '<tool_call>{"name":"TOOL_NAME","arguments":{...}}</tool_call>',
        "Available tools:",
        '- get_weather: {"location": "city name"}',
        '- search_knowledge: {"query": "topic to verify"}',
        '- calculate: {"expression": "math or unit/currency conversion"}',
        '- create_note: {"title": "...", "content": "...", "tag": "general"}',
        '- create_task: {"title": "...", "priority": "low|normal|high"}',
        '- complete_task: {"title": "partial task title"}',
        '- save_memory: {"fact": "...", "category": "preference|profile|project"}',
        '- set_timer: {"seconds": 60, "label": "Timer"}',
        '- open_url: {"url": "https://...", "label": "Site"}',
        '- system_status: {}',
        "Only emit <tool_call> when a tool is genuinely needed; otherwise answer directly.",
      ].join("\n")
    );
  }
  return lines.join("\n\n");
}
