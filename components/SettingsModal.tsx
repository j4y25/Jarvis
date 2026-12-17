"use client";
import { useState } from "react";
import { Bot, CheckCircle2, KeyRound, Sliders, Volume2, X } from "lucide-react";
import type {
  HudMode,
  ResponseStyle,
  UserProfile,
  UserSettingsPublic,
  VoiceSettings,
} from "@/lib/types";

export function SettingsModal({
  open,
  onClose,
  settings,
  models,
  user,
  voices,
  onSave,
  onTestVoice,
}: {
  open: boolean;
  onClose: () => void;
  settings: UserSettingsPublic;
  models: string[];
  user: UserProfile;
  voices: SpeechSynthesisVoice[];
  onSave: (patch: {
    preferredModel?: string;
    responseStyle?: ResponseStyle;
    customInstructions?: string;
    voice?: Partial<VoiceSettings>;
    providers?: Record<string, unknown>;
    name?: string;
  }) => Promise<void>;
  onTestVoice: () => void;
}) {
  const [tab, setTab] = useState<"providers" | "voice" | "persona">("providers");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [testResult, setTestResult] = useState<Record<string, { ok: boolean; message: string }>>({});

  // Provider inputs (only non-empty new keys are submitted)
  const [geminiKey, setGeminiKey] = useState("");
  const [geminiModels, setGeminiModels] = useState("");
  const [groqKey, setGroqKey] = useState("");
  const [openaiKey, setOpenaiKey] = useState("");
  const [openaiBaseUrl, setOpenaiBaseUrl] = useState(
    settings.providers.find((p) => p.id === "openai")?.baseUrl || "https://api.openai.com/v1"
  );
  const [openaiModels, setOpenaiModels] = useState("");
  const [anthropicKey, setAnthropicKey] = useState("");
  const [openrouterKey, setOpenrouterKey] = useState("");
  const [ollamaUrl, setOllamaUrl] = useState(
    settings.providers.find((p) => p.id === "ollama")?.baseUrl || "http://127.0.0.1:11434"
  );
  const [clearKeys, setClearKeys] = useState<string[]>([]);

  // Voice & Persona local edits
  const [voice, setVoice] = useState<VoiceSettings>(settings.voice);
  const [preferredModel, setPreferredModel] = useState(settings.preferredModel);
  const [responseStyle, setResponseStyle] = useState<ResponseStyle>(settings.responseStyle);
  const [customInstructions, setCustomInstructions] = useState(settings.customInstructions);
  const [displayName, setDisplayName] = useState(user.name);

  if (!open) return null;

  const providerMap = new Map(settings.providers.map((p) => [p.id, p]));

  async function testProvider(provider: string, apiKey?: string, baseUrl?: string) {
    setTestResult((prev) => ({ ...prev, [provider]: { ok: true, message: "Testing..." } }));
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider, apiKey, baseUrl }),
    });
    const data = (await res.json().catch(() => ({ ok: false, message: "Request failed" }))) as {
      ok: boolean;
      message: string;
    };
    setTestResult((prev) => ({ ...prev, [provider]: data }));
  }

  async function handleSave() {
    setSaving(true);
    setNotice("");
    try {
      await onSave({
        preferredModel,
        responseStyle,
        customInstructions,
        voice,
        name: displayName.trim() !== user.name ? displayName.trim() : undefined,
        providers: {
          ...(geminiKey ? { geminiKey } : {}),
          ...(geminiModels ? { geminiModels } : {}),
          ...(groqKey ? { groqKey } : {}),
          ...(openaiKey ? { openaiKey } : {}),
          ...(openaiBaseUrl ? { openaiBaseUrl } : {}),
          ...(openaiModels ? { openaiModels } : {}),
          ...(anthropicKey ? { anthropicKey } : {}),
          ...(openrouterKey ? { openrouterKey } : {}),
          ollamaBaseUrl: ollamaUrl,
          clearKeys,
        },
      });
      setGeminiKey("");
      setGroqKey("");
      setOpenaiKey("");
      setAnthropicKey("");
      setOpenrouterKey("");
      setClearKeys([]);
      setNotice("Configuration saved and live!");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  }

  const renderStatusBadge = (id: "gemini" | "groq" | "openai" | "anthropic" | "openrouter" | "ollama") => {
    const p = providerMap.get(id);
    if (!p?.configured) return <span className="badge dim">Not configured</span>;
    return (
      <span className="badge ok">
        <CheckCircle2 size={12} /> {p.source === "user" ? `Saved (${p.maskedKey || "active"})` : "Env active"}
      </span>
    );
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="JARVIS Settings">
      <div className="modal-card">
        <div className="modal-head">
          <div>
            <h2>JARVIS Configuration</h2>
            <p className="hint-text">Connect AI providers, calibrate voice commands, and tune your 3D HUD.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings">
            <X size={18} />
          </button>
        </div>

        <div className="modal-tabs">
          <button type="button" className={tab === "providers" ? "on" : ""} onClick={() => setTab("providers")}>
            <KeyRound size={15} /> AI Providers
          </button>
          <button type="button" className={tab === "voice" ? "on" : ""} onClick={() => setTab("voice")}>
            <Volume2 size={15} /> Voice & 3D HUD
          </button>
          <button type="button" className={tab === "persona" ? "on" : ""} onClick={() => setTab("persona")}>
            <Bot size={15} /> Persona & Prompt
          </button>
        </div>

        <div className="modal-body">
          {tab === "providers" && (
            <div className="provider-grid">
              <div className="provider-card">
                <div className="p-head">
                  <strong>Google Gemini (Recommended)</strong>
                  {renderStatusBadge("gemini")}
                </div>
                <div className="p-row">
                  <input
                    type="password"
                    placeholder="Paste Gemini API key (AIza...)"
                    value={geminiKey}
                    onChange={(e) => setGeminiKey(e.target.value)}
                  />
                  <button type="button" onClick={() => testProvider("gemini", geminiKey)}>
                    Test
                  </button>
                  {providerMap.get("gemini")?.source === "user" && (
                    <button type="button" onClick={() => setClearKeys((c) => [...c, "geminiKey"])}>
                      Clear
                    </button>
                  )}
                </div>
                <input
                  placeholder="Models (default: gemini-2.5-flash,gemini-2.5-pro)"
                  value={geminiModels}
                  onChange={(e) => setGeminiModels(e.target.value)}
                />
                {testResult.gemini && (
                  <p className={`test-msg ${testResult.gemini.ok ? "ok" : "err"}`}>{testResult.gemini.message}</p>
                )}
              </div>

              <div className="provider-card">
                <div className="p-head">
                  <strong>Groq Cloud (Ultra-Fast Voice + Whisper)</strong>
                  {renderStatusBadge("groq")}
                </div>
                <div className="p-row">
                  <input
                    type="password"
                    placeholder="Paste Groq API key (gsk_...)"
                    value={groqKey}
                    onChange={(e) => setGroqKey(e.target.value)}
                  />
                  <button type="button" onClick={() => testProvider("groq", groqKey)}>
                    Test
                  </button>
                  {providerMap.get("groq")?.source === "user" && (
                    <button type="button" onClick={() => setClearKeys((c) => [...c, "groqKey"])}>
                      Clear
                    </button>
                  )}
                </div>
                {testResult.groq && (
                  <p className={`test-msg ${testResult.groq.ok ? "ok" : "err"}`}>{testResult.groq.message}</p>
                )}
              </div>

              <div className="provider-card">
                <div className="p-head">
                  <strong>OpenAI / OpenAI-Compatible</strong>
                  {renderStatusBadge("openai")}
                </div>
                <div className="p-row">
                  <input
                    type="password"
                    placeholder="Paste OpenAI API key (sk-...)"
                    value={openaiKey}
                    onChange={(e) => setOpenaiKey(e.target.value)}
                  />
                  <button type="button" onClick={() => testProvider("openai", openaiKey, openaiBaseUrl)}>
                    Test
                  </button>
                  {providerMap.get("openai")?.source === "user" && (
                    <button type="button" onClick={() => setClearKeys((c) => [...c, "openaiKey"])}>
                      Clear
                    </button>
                  )}
                </div>
                <div className="p-row">
                  <input
                    placeholder="Base URL (https://api.openai.com/v1)"
                    value={openaiBaseUrl}
                    onChange={(e) => setOpenaiBaseUrl(e.target.value)}
                  />
                  <input
                    placeholder="Models (gpt-4o,gpt-4o-mini)"
                    value={openaiModels}
                    onChange={(e) => setOpenaiModels(e.target.value)}
                  />
                </div>
                {testResult.openai && (
                  <p className={`test-msg ${testResult.openai.ok ? "ok" : "err"}`}>{testResult.openai.message}</p>
                )}
              </div>

              <div className="provider-card">
                <div className="p-head">
                  <strong>Anthropic Claude</strong>
                  {renderStatusBadge("anthropic")}
                </div>
                <div className="p-row">
                  <input
                    type="password"
                    placeholder="Paste Anthropic key (sk-ant-...)"
                    value={anthropicKey}
                    onChange={(e) => setAnthropicKey(e.target.value)}
                  />
                  <button type="button" onClick={() => testProvider("anthropic", anthropicKey)}>
                    Test
                  </button>
                  {providerMap.get("anthropic")?.source === "user" && (
                    <button type="button" onClick={() => setClearKeys((c) => [...c, "anthropicKey"])}>
                      Clear
                    </button>
                  )}
                </div>
                {testResult.anthropic && (
                  <p className={`test-msg ${testResult.anthropic.ok ? "ok" : "err"}`}>
                    {testResult.anthropic.message}
                  </p>
                )}
              </div>

              <div className="provider-card">
                <div className="p-head">
                  <strong>OpenRouter</strong>
                  {renderStatusBadge("openrouter")}
                </div>
                <div className="p-row">
                  <input
                    type="password"
                    placeholder="Paste OpenRouter key (sk-or-...)"
                    value={openrouterKey}
                    onChange={(e) => setOpenrouterKey(e.target.value)}
                  />
                  <button type="button" onClick={() => testProvider("openrouter", openrouterKey)}>
                    Test
                  </button>
                </div>
                {testResult.openrouter && (
                  <p className={`test-msg ${testResult.openrouter.ok ? "ok" : "err"}`}>
                    {testResult.openrouter.message}
                  </p>
                )}
              </div>

              <div className="provider-card">
                <div className="p-head">
                  <strong>Ollama (Local Models)</strong>
                  {renderStatusBadge("ollama")}
                </div>
                <div className="p-row">
                  <input
                    placeholder="http://127.0.0.1:11434"
                    value={ollamaUrl}
                    onChange={(e) => setOllamaUrl(e.target.value)}
                  />
                  <button type="button" onClick={() => testProvider("ollama", undefined, ollamaUrl)}>
                    Test
                  </button>
                </div>
                {testResult.ollama && (
                  <p className={`test-msg ${testResult.ollama.ok ? "ok" : "err"}`}>{testResult.ollama.message}</p>
                )}
              </div>
            </div>
          )}

          {tab === "voice" && (
            <div className="settings-stack">
              <label className="toggle-row">
                <div>
                  <strong>Auto-Speak JARVIS Responses</strong>
                  <span>Read answers aloud using browser speech synthesis</span>
                </div>
                <input
                  type="checkbox"
                  checked={voice.autoSpeak}
                  onChange={(e) => setVoice((v) => ({ ...v, autoSpeak: e.target.checked }))}
                />
              </label>

              <label className="toggle-row">
                <div>
                  <strong>Wake Word Detection (&ldquo;Hey Jarvis&rdquo;)</strong>
                  <span>Keep listening passively for &ldquo;Hey Jarvis&rdquo; or &ldquo;Jarvis&rdquo;</span>
                </div>
                <input
                  type="checkbox"
                  checked={voice.wakeWordEnabled}
                  onChange={(e) => setVoice((v) => ({ ...v, wakeWordEnabled: e.target.checked }))}
                />
              </label>

              <label className="toggle-row">
                <div>
                  <strong>Continuous Hands-Free Conversation</strong>
                  <span>Re-open microphone automatically after JARVIS finishes speaking</span>
                </div>
                <input
                  type="checkbox"
                  checked={voice.continuousMode}
                  onChange={(e) => setVoice((v) => ({ ...v, continuousMode: e.target.checked }))}
                />
              </label>

              <label className="toggle-row">
                <div>
                  <strong>Review Voice Transcript Before Sending</strong>
                  <span>Put spoken text in the composer instead of auto-executing</span>
                </div>
                <input
                  type="checkbox"
                  checked={voice.reviewBeforeSend}
                  onChange={(e) => setVoice((v) => ({ ...v, reviewBeforeSend: e.target.checked }))}
                />
              </label>

              <div className="field-block">
                <label>3D Hologram Layout Mode</label>
                <select
                  value={voice.hudMode}
                  onChange={(e) => setVoice((v) => ({ ...v, hudMode: e.target.value as HudMode }))}
                >
                  <option value="split">Split HUD (3D Stage + Chat)</option>
                  <option value="immersive">Immersive 3D Voice Stage</option>
                  <option value="compact">Compact Header Core</option>
                </select>
              </div>

              <div className="field-block">
                <label>Speech Voice</label>
                <div className="p-row">
                  <select
                    value={voice.voiceName}
                    onChange={(e) => setVoice((v) => ({ ...v, voiceName: e.target.value }))}
                  >
                    <option value="">Auto-select best English voice</option>
                    {voices.map((v) => (
                      <option key={v.name} value={v.name}>
                        {v.name} ({v.lang})
                      </option>
                    ))}
                  </select>
                  <button type="button" onClick={onTestVoice}>
                    Test Voice
                  </button>
                </div>
              </div>

              <div className="slider-row">
                <div className="field-block">
                  <label>Speech Speed: {voice.rate.toFixed(2)}x</label>
                  <input
                    type="range"
                    min="0.7"
                    max="1.6"
                    step="0.05"
                    value={voice.rate}
                    onChange={(e) => setVoice((v) => ({ ...v, rate: Number(e.target.value) }))}
                  />
                </div>
                <div className="field-block">
                  <label>Voice Pitch: {voice.pitch.toFixed(2)}</label>
                  <input
                    type="range"
                    min="0.7"
                    max="1.4"
                    step="0.05"
                    value={voice.pitch}
                    onChange={(e) => setVoice((v) => ({ ...v, pitch: Number(e.target.value) }))}
                  />
                </div>
              </div>
            </div>
          )}

          {tab === "persona" && (
            <div className="settings-stack">
              <div className="field-block">
                <label>Operator Display Name</label>
                <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={60} />
              </div>

              <div className="field-block">
                <label>Default AI Model</label>
                <select value={preferredModel} onChange={(e) => setPreferredModel(e.target.value)}>
                  {models.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field-block">
                <label>
                  <Sliders size={13} /> Response Style
                </label>
                <select
                  value={responseStyle}
                  onChange={(e) => setResponseStyle(e.target.value as ResponseStyle)}
                >
                  <option value="balanced">Balanced (Clear Markdown + Direct Answers)</option>
                  <option value="concise-voice">Concise Voice (Optimized for Spoken Replies)</option>
                  <option value="deep-technical">Deep Technical (Architecture & Production Code)</option>
                  <option value="creative">Creative & Exploratory</option>
                </select>
              </div>

              <div className="field-block">
                <label>Custom System Instructions</label>
                <textarea
                  rows={4}
                  placeholder="Example: Always prefer TypeScript examples, call me Jay, and keep voice replies under 3 sentences."
                  value={customInstructions}
                  onChange={(e) => setCustomInstructions(e.target.value)}
                />
              </div>
            </div>
          )}
        </div>

        <div className="modal-foot">
          <span className="save-notice">{notice}</span>
          <div className="foot-btns">
            <button type="button" onClick={onClose}>
              Close
            </button>
            <button type="button" className="primary" onClick={handleSave} disabled={saving}>
              {saving ? "Saving..." : "Save Configuration"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
