import { cookies } from "next/headers";
import { db } from "./db";
import { decryptSecret, encryptSecret, maskSecret } from "./auth";
import type {
  ProviderStatus,
  ResponseStyle,
  StoredProviderSecrets,
  UserSettingsPublic,
  VoiceSettings,
} from "./types";

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  autoSpeak: true,
  wakeWordEnabled: false,
  continuousMode: false,
  reviewBeforeSend: false,
  voiceName: "",
  rate: 1.05,
  pitch: 1.0,
  hudMode: "split",
};

const splitList = (s?: string) =>
  (s ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

export type ResolvedRuntimeConfig = {
  preferredModel: string;
  responseStyle: ResponseStyle;
  customInstructions: string;
  voice: VoiceSettings;
  ollamaBaseUrl: string;
  geminiKey: string;
  geminiModels: string[];
  openaiKey: string;
  openaiBaseUrl: string;
  openaiModels: string[];
  anthropicKey: string;
  anthropicModels: string[];
  groqKey: string;
  groqModels: string[];
  openrouterKey: string;
  openrouterModels: string[];
  sources: Record<string, "user" | "env" | "none">;
};

async function readSettingsCookie(userId: string): Promise<Record<string, unknown> | null> {
  try {
    const raw = (await cookies()).get("jarvis_cfg")?.value;
    if (!raw) return null;
    const dec = decryptSecret(raw);
    if (!dec) return null;
    const parsed = JSON.parse(dec) as Record<string, unknown>;
    if (parsed.userId !== userId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function getResolvedConfig(userId: string): Promise<ResolvedRuntimeConfig> {
  const dbDoc = await (await db()).collection("settings").findOne({ userId });
  const doc = dbDoc ?? (await readSettingsCookie(userId));
  const stored = (doc?.providers ?? {}) as StoredProviderSecrets;
  const env = process.env;

  const pickSecret = (enc: string | undefined, envVal: string | undefined) => {
    const dec = decryptSecret(enc).trim();
    if (dec) return { value: dec, source: "user" as const };
    const ev = (envVal ?? "").trim();
    if (ev) return { value: ev, source: "env" as const };
    return { value: "", source: "none" as const };
  };

  const gemini = pickSecret(stored.geminiKey, env.GEMINI_API_KEY || env.GOOGLE_API_KEY);
  const openai = pickSecret(stored.openaiKey, env.OPENAI_API_KEY);
  const anthropic = pickSecret(stored.anthropicKey, env.ANTHROPIC_API_KEY);
  const groq = pickSecret(stored.groqKey, env.GROQ_API_KEY);
  const openrouter = pickSecret(stored.openrouterKey, env.OPENROUTER_API_KEY);

  const ollamaUrl = (stored.ollamaBaseUrl || env.OLLAMA_BASE_URL || "").trim();
  const openaiBaseUrl = (
    stored.openaiBaseUrl ||
    env.OPENAI_BASE_URL ||
    "https://api.openai.com/v1"
  ).trim();

  const geminiModels = splitList(stored.geminiModels || env.GEMINI_MODELS);
  const openaiModels = splitList(stored.openaiModels || env.OPENAI_MODELS);
  const anthropicModels = splitList(stored.anthropicModels || env.ANTHROPIC_MODELS);
  const groqModels = splitList(stored.groqModels || env.GROQ_MODELS);
  const openrouterModels = splitList(stored.openrouterModels || env.OPENROUTER_MODELS);

  return {
    preferredModel: String(doc?.preferredModel ?? ""),
    responseStyle: (["balanced", "concise-voice", "deep-technical", "creative"].includes(
      String(doc?.responseStyle)
    )
      ? String(doc?.responseStyle)
      : "balanced") as ResponseStyle,
    customInstructions: String(doc?.customInstructions ?? ""),
    voice: {
      ...DEFAULT_VOICE_SETTINGS,
      ...((doc?.voice as Partial<VoiceSettings> | undefined) ?? {}),
    },
    ollamaBaseUrl: ollamaUrl,
    geminiKey: gemini.value,
    geminiModels: geminiModels.length
      ? geminiModels
      : ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
    openaiKey: openai.value,
    openaiBaseUrl,
    openaiModels: openaiModels.length ? openaiModels : ["gpt-4o", "gpt-4o-mini", "o3-mini"],
    anthropicKey: anthropic.value,
    anthropicModels: anthropicModels.length
      ? anthropicModels
      : ["claude-sonnet-4-5", "claude-3-7-sonnet-latest"],
    groqKey: groq.value,
    groqModels: groqModels.length
      ? groqModels
      : ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
    openrouterKey: openrouter.value,
    openrouterModels: openrouterModels.length
      ? openrouterModels
      : ["openai/gpt-4o-mini", "anthropic/claude-3.7-sonnet", "google/gemini-2.5-flash"],
    sources: {
      gemini: gemini.source,
      openai: openai.source,
      anthropic: anthropic.source,
      groq: groq.source,
      openrouter: openrouter.source,
      ollama: ollamaUrl ? (stored.ollamaBaseUrl ? "user" : "env") : "none",
    },
  };
}

export async function discoverOllamaModels(baseUrl: string): Promise<string[]> {
  if (!baseUrl) return [];
  try {
    const clean = baseUrl.replace(/\/+$/, "");
    const res = await fetch(`${clean}/api/tags`, {
      signal: AbortSignal.timeout(1500),
      cache: "no-store",
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { models?: { name: string }[] };
    return (data.models ?? []).map((m) => `ollama/${m.name}`);
  } catch {
    return [];
  }
}

export async function listAvailableModels(userId: string): Promise<{
  models: string[];
  providers: ProviderStatus[];
  config: ResolvedRuntimeConfig;
}> {
  const cfg = await getResolvedConfig(userId);
  const ollamaModels = await discoverOllamaModels(cfg.ollamaBaseUrl);

  const providers: ProviderStatus[] = [
    {
      id: "jarvis",
      name: "JARVIS Neural Core (Built-in)",
      configured: true,
      source: "builtin",
      models: ["jarvis/neural-core"],
    },
    {
      id: "gemini",
      name: "Google Gemini",
      configured: Boolean(cfg.geminiKey),
      source: cfg.sources.gemini,
      maskedKey: maskSecret(cfg.geminiKey),
      models: cfg.geminiKey ? cfg.geminiModels.map((m) => `gemini/${m}`) : [],
    },
    {
      id: "openai",
      name: "OpenAI / Compatible",
      configured: Boolean(cfg.openaiKey),
      source: cfg.sources.openai,
      maskedKey: maskSecret(cfg.openaiKey),
      baseUrl: cfg.openaiBaseUrl,
      models: cfg.openaiKey ? cfg.openaiModels.map((m) => `openai/${m}`) : [],
    },
    {
      id: "anthropic",
      name: "Anthropic Claude",
      configured: Boolean(cfg.anthropicKey),
      source: cfg.sources.anthropic,
      maskedKey: maskSecret(cfg.anthropicKey),
      models: cfg.anthropicKey ? cfg.anthropicModels.map((m) => `anthropic/${m}`) : [],
    },
    {
      id: "groq",
      name: "Groq Cloud (Ultra-Fast Voice)",
      configured: Boolean(cfg.groqKey),
      source: cfg.sources.groq,
      maskedKey: maskSecret(cfg.groqKey),
      models: cfg.groqKey ? cfg.groqModels.map((m) => `groq/${m}`) : [],
    },
    {
      id: "openrouter",
      name: "OpenRouter",
      configured: Boolean(cfg.openrouterKey),
      source: cfg.sources.openrouter,
      maskedKey: maskSecret(cfg.openrouterKey),
      models: cfg.openrouterKey ? cfg.openrouterModels.map((m) => `openrouter/${m}`) : [],
    },
    {
      id: "ollama",
      name: "Ollama (Local LLM)",
      configured: ollamaModels.length > 0,
      source: cfg.sources.ollama,
      baseUrl: cfg.ollamaBaseUrl,
      models: ollamaModels,
    },
  ];

  // Prioritize real frontier/local models first if configured, then built-in neural-core so it always works
  const cloudAndLocal = providers.filter((p) => p.id !== "jarvis").flatMap((p) => p.models);
  const models = [...cloudAndLocal, "jarvis/neural-core"];
  return { models, providers, config: cfg };
}

export async function getUserSettingsPublic(userId: string): Promise<UserSettingsPublic> {
  const { models, providers, config } = await listAvailableModels(userId);
  const isClientFree =
    config.preferredModel === "free/auto" ||
    config.preferredModel === "free/pollinations" ||
    config.preferredModel.startsWith("puter/");
  const preferred =
    config.preferredModel && (isClientFree || models.includes(config.preferredModel))
      ? config.preferredModel
      : models.find((m) => m !== "jarvis/neural-core") ?? "free/auto";

  return {
    preferredModel: preferred,
    responseStyle: config.responseStyle,
    customInstructions: config.customInstructions,
    voice: config.voice,
    providers,
  };
}

export type SaveSettingsPayload = {
  preferredModel?: string;
  responseStyle?: ResponseStyle;
  customInstructions?: string;
  voice?: Partial<VoiceSettings>;
  providers?: Partial<StoredProviderSecrets> & { clearKeys?: string[] };
};

export async function saveUserSettings(userId: string, body: SaveSettingsPayload) {
  const d = await db();
  const col = d.collection("settings");
  const existing = (await col.findOne({ userId })) ?? (await readSettingsCookie(userId));
  const prevProviders = (existing?.providers ?? {}) as StoredProviderSecrets;
  const nextProviders: StoredProviderSecrets = { ...prevProviders };

  if (body.providers) {
    const clear = new Set(body.providers.clearKeys ?? []);
    const secretFields: (keyof StoredProviderSecrets)[] = [
      "geminiKey",
      "openaiKey",
      "anthropicKey",
      "groqKey",
      "openrouterKey",
    ];
    for (const field of secretFields) {
      if (clear.has(field)) {
        delete nextProviders[field];
      } else {
        const val = body.providers[field];
        if (typeof val === "string" && val.trim() && !val.includes("••••")) {
          nextProviders[field] = encryptSecret(val.trim());
        }
      }
    }
    const plainFields: (keyof StoredProviderSecrets)[] = [
      "geminiModels",
      "openaiBaseUrl",
      "openaiModels",
      "anthropicModels",
      "groqModels",
      "openrouterModels",
      "ollamaBaseUrl",
    ];
    for (const field of plainFields) {
      const val = body.providers[field];
      if (typeof val === "string") {
        nextProviders[field] = val.trim();
      }
    }
  }

  const nextVoice: VoiceSettings = {
    ...DEFAULT_VOICE_SETTINGS,
    ...((existing?.voice as Partial<VoiceSettings> | undefined) ?? {}),
    ...(body.voice ?? {}),
  };
  nextVoice.rate = Math.max(0.6, Math.min(1.8, Number(nextVoice.rate) || 1.05));
  nextVoice.pitch = Math.max(0.6, Math.min(1.6, Number(nextVoice.pitch) || 1.0));

  const updateDoc = {
    userId,
    preferredModel:
      typeof body.preferredModel === "string"
        ? body.preferredModel
        : String(existing?.preferredModel ?? ""),
    responseStyle:
      body.responseStyle ?? (String(existing?.responseStyle ?? "balanced") as ResponseStyle),
    customInstructions:
      typeof body.customInstructions === "string"
        ? body.customInstructions.slice(0, 2000)
        : String(existing?.customInstructions ?? ""),
    voice: nextVoice,
    providers: nextProviders,
    updatedAt: new Date().toISOString(),
  };

  await col.updateOne({ userId }, { $set: updateDoc }, { upsert: true });

  if (d.engine === "local-vault") {
    try {
      const compact = { ...updateDoc, customInstructions: updateDoc.customInstructions.slice(0, 600) };
      const enc = encryptSecret(JSON.stringify(compact));
      if (enc.length < 3800) {
        (await cookies()).set("jarvis_cfg", enc, {
          httpOnly: true,
          sameSite: "lax",
          secure:
            process.env.NODE_ENV === "production" &&
            (Boolean(process.env.VERCEL) || Boolean(process.env.APP_URL?.startsWith("https://"))),
          maxAge: 14 * 86400,
          path: "/",
        });
      }
    } catch {
      /* ignore cookie write outside request scope */
    }
  }

  return getUserSettingsPublic(userId);
}
