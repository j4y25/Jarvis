export type MsgRole = "user" | "assistant";

export type ToolTrace = {
  id: string;
  name: string;
  status: "running" | "done" | "error";
  summary: string;
  data?: Record<string, unknown>;
};

export type ClientActionType =
  | "open_url"
  | "set_timer"
  | "cancel_timer"
  | "new_chat"
  | "open_settings"
  | "switch_model"
  | "toggle_mute"
  | "sleep_mic"
  | "copy_text"
  | "toggle_hud"
  | "refresh_workspace";

export type ClientAction = {
  type: ClientActionType;
  label?: string;
  payload?: Record<string, unknown>;
};

export type Msg = {
  id?: string;
  role: MsgRole;
  content: string;
  createdAt?: string;
  model?: string;
  tools?: ToolTrace[];
  actions?: ClientAction[];
  latencyMs?: number;
};

export type ResponseStyle = "balanced" | "concise-voice" | "deep-technical" | "creative";

export type HudMode = "split" | "immersive" | "compact";

export type VoiceSettings = {
  autoSpeak: boolean;
  wakeWordEnabled: boolean;
  continuousMode: boolean;
  reviewBeforeSend: boolean;
  voiceName: string;
  rate: number;
  pitch: number;
  hudMode: HudMode;
};

export type ProviderStatus = {
  id: "jarvis" | "gemini" | "openai" | "anthropic" | "groq" | "openrouter" | "ollama";
  name: string;
  configured: boolean;
  source: "env" | "user" | "builtin" | "none";
  maskedKey?: string;
  baseUrl?: string;
  models: string[];
};

export type UserSettingsPublic = {
  preferredModel: string;
  responseStyle: ResponseStyle;
  customInstructions: string;
  voice: VoiceSettings;
  providers: ProviderStatus[];
};

export type StoredProviderSecrets = {
  geminiKey?: string;
  geminiModels?: string;
  openaiKey?: string;
  openaiBaseUrl?: string;
  openaiModels?: string;
  anthropicKey?: string;
  anthropicModels?: string;
  groqKey?: string;
  groqModels?: string;
  openrouterKey?: string;
  openrouterModels?: string;
  ollamaBaseUrl?: string;
};

export type NoteItem = {
  _id: string;
  userId: string;
  title: string;
  content: string;
  tag: string;
  createdAt: string;
  updatedAt: string;
};

export type TaskItem = {
  _id: string;
  userId: string;
  title: string;
  completed: boolean;
  priority: "low" | "normal" | "high";
  createdAt: string;
  updatedAt: string;
};

export type MemoryItem = {
  _id: string;
  userId: string;
  fact: string;
  category: string;
  createdAt: string;
};

export type ConversationSummary = {
  _id: string;
  title: string;
  pinned?: boolean;
  model?: string;
  messageCount?: number;
  updatedAt?: string;
};

export type UserProfile = {
  _id: string;
  email: string;
  name: string;
  isLocalGuest?: boolean;
  createdAt?: string;
};

export type TimerItem = {
  id: string;
  label: string;
  totalSeconds: number;
  remainingSeconds: number;
  endsAt: number;
  paused: boolean;
  completed: boolean;
};

export type StreamChunk =
  | { type: "meta"; conversationId: string; model: string }
  | { type: "status"; text: string }
  | { type: "tool"; tool: ToolTrace }
  | { type: "action"; action: ClientAction }
  | { type: "text"; delta: string }
  | { type: "done"; latencyMs: number; model: string }
  | { type: "error"; error: string };
