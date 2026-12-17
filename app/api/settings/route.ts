import { currentUser, fail, sameOrigin } from "@/lib/auth";
import {
  discoverOllamaModels,
  getResolvedConfig,
  getUserSettingsPublic,
  listAvailableModels,
  saveUserSettings,
  type SaveSettingsPayload,
} from "@/lib/settings";

export async function GET() {
  const userId = await currentUser();
  if (!userId) return fail("Sign in", 401);
  const settings = await getUserSettingsPublic(userId);
  const { models } = await listAvailableModels(userId);
  return Response.json({ settings, models });
}

export async function POST(req: Request) {
  const userId = await currentUser();
  if (!userId || !sameOrigin(req)) return fail("Not allowed", 403);
  const body = (await req.json().catch(() => ({}))) as SaveSettingsPayload;
  const settings = await saveUserSettings(userId, body);
  const { models } = await listAvailableModels(userId);
  return Response.json({ ok: true, settings, models });
}

export async function PUT(req: Request) {
  const userId = await currentUser();
  if (!userId || !sameOrigin(req)) return fail("Not allowed", 403);
  const body = (await req.json().catch(() => ({}))) as {
    provider: string;
    apiKey?: string;
    baseUrl?: string;
  };
  const cfg = await getResolvedConfig(userId);
  const pickKey = (typed: string | undefined, saved: string) =>
    typed && !typed.includes("••••") ? typed.trim() : saved;

  try {
    if (body.provider === "ollama") {
      const url = (body.baseUrl || cfg.ollamaBaseUrl || "http://127.0.0.1:11434").trim();
      const models = await discoverOllamaModels(url);
      if (!models.length) {
        return Response.json({
          ok: false,
          message: `No running Ollama models found at ${url}. Start Ollama and pull a model.`,
        });
      }
      return Response.json({
        ok: true,
        message: `Connected to Ollama! Found ${models.length} model(s): ${models.slice(0, 3).join(", ")}`,
      });
    }

    if (body.provider === "gemini") {
      const key = pickKey(body.apiKey, cfg.geminiKey);
      if (!key) return Response.json({ ok: false, message: "Enter a Gemini API key first." });
      const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=5", {
        headers: { "x-goog-api-key": key },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) return Response.json({ ok: false, message: `Gemini rejected key (${res.status})` });
      return Response.json({ ok: true, message: "Google Gemini connection verified!" });
    }

    if (body.provider === "openai" || body.provider === "groq" || body.provider === "openrouter") {
      const key =
        body.provider === "openai"
          ? pickKey(body.apiKey, cfg.openaiKey)
          : body.provider === "groq"
          ? pickKey(body.apiKey, cfg.groqKey)
          : pickKey(body.apiKey, cfg.openrouterKey);
      const base =
        body.provider === "openai"
          ? (body.baseUrl || cfg.openaiBaseUrl || "https://api.openai.com/v1").replace(/\/+$/, "")
          : body.provider === "groq"
          ? "https://api.groq.com/openai/v1"
          : "https://openrouter.ai/api/v1";
      if (!key) return Response.json({ ok: false, message: "Enter an API key first." });
      const res = await fetch(`${base}/models`, {
        headers: { authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) return Response.json({ ok: false, message: `Provider returned ${res.status}` });
      return Response.json({ ok: true, message: `${body.provider.toUpperCase()} connection verified!` });
    }

    if (body.provider === "anthropic") {
      const key = pickKey(body.apiKey, cfg.anthropicKey);
      if (!key) return Response.json({ ok: false, message: "Enter an Anthropic API key first." });
      const res = await fetch("https://api.anthropic.com/v1/models", {
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) return Response.json({ ok: false, message: `Anthropic returned ${res.status}` });
      return Response.json({ ok: true, message: "Anthropic Claude connection verified!" });
    }

    return fail("Unknown provider");
  } catch (e) {
    return Response.json({
      ok: false,
      message: e instanceof Error ? e.message : "Connection test failed",
    });
  }
}
