import { currentUser, fail, sameOrigin } from "@/lib/auth";
import { getResolvedConfig } from "@/lib/settings";

export const maxDuration = 60;

export async function POST(req: Request) {
  const userId = await currentUser();
  if (!userId || !sameOrigin(req)) return fail("Not allowed", 403);

  const cfg = await getResolvedConfig(userId);
  const useGroq = Boolean(cfg.groqKey);
  const useOpenAi = Boolean(cfg.openaiKey);
  if (!useGroq && !useOpenAi) {
    return fail("Server Whisper transcription requires a Groq or OpenAI key in Settings.", 400);
  }

  const form = await req.formData().catch(() => null);
  const audio = form?.get("audio");
  if (!(audio instanceof Blob)) {
    return fail("Audio file is required.");
  }

  const outForm = new FormData();
  outForm.append("file", audio, "voice.webm");
  outForm.append("model", useGroq ? "whisper-large-v3-turbo" : "whisper-1");

  const endpoint = useGroq
    ? "https://api.groq.com/openai/v1/audio/transcriptions"
    : `${cfg.openaiBaseUrl.replace(/\/+$/, "")}/audio/transcriptions`;
  const key = useGroq ? cfg.groqKey : cfg.openaiKey;

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: outForm,
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    return fail(`Transcription error (${res.status}): ${errText.slice(0, 140)}`, 502);
  }
  const data = (await res.json()) as { text?: string };
  return Response.json({ text: data.text ?? "" });
}
