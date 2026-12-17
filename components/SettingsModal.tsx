"use client";
import { useState } from "react";
import { Bot, CheckCircle2, Sliders, Sparkles, Volume2, X } from "lucide-react";
import type { FreeModelOption } from "@/lib/free-ai";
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
  freeModels,
  puterSignedIn,
  onConnectPuter,
  user,
  voices,
  onSave,
  onTestVoice,
}: {
  open: boolean;
  onClose: () => void;
  settings: UserSettingsPublic;
  freeModels: FreeModelOption[];
  puterSignedIn: boolean;
  onConnectPuter: () => Promise<boolean>;
  user: UserProfile;
  voices: SpeechSynthesisVoice[];
  onSave: (patch: {
    preferredModel?: string;
    responseStyle?: ResponseStyle;
    customInstructions?: string;
    voice?: Partial<VoiceSettings>;
    name?: string;
  }) => Promise<void>;
  onTestVoice: () => void;
}) {
  const [tab, setTab] = useState<"engines" | "voice" | "persona">("engines");
  const [saving, setSaving] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [notice, setNotice] = useState("");

  const [voice, setVoice] = useState<VoiceSettings>(settings.voice);
  const [preferredModel, setPreferredModel] = useState(settings.preferredModel || "free/auto");
  const [responseStyle, setResponseStyle] = useState<ResponseStyle>(settings.responseStyle);
  const [customInstructions, setCustomInstructions] = useState(settings.customInstructions);
  const [displayName, setDisplayName] = useState(user.name);

  if (!open) return null;

  const ollama = settings.providers.find((p) => p.id === "ollama");

  async function handleConnectAllAi() {
    setConnecting(true);
    setNotice("");
    try {
      const ok = await onConnectPuter();
      setNotice(
        ok
          ? "Free All-AI Cloud activated (GPT, Claude, Gemini, DeepSeek, Grok ready)!"
          : "All-AI connection was cancelled or blocked by popup settings."
      );
    } finally {
      setConnecting(false);
    }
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
      });
      setNotice("Configuration saved and live!");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="JARVIS Settings">
      <div className="modal-card">
        <div className="modal-head">
          <div>
            <h2>JARVIS Configuration</h2>
            <p className="hint-text">Zero-key Free All-AI engines, voice calibration, and 3D HUD.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings">
            <X size={18} />
          </button>
        </div>

        <div className="modal-tabs">
          <button type="button" className={tab === "engines" ? "on" : ""} onClick={() => setTab("engines")}>
            <Sparkles size={15} /> Free AI Engines
          </button>
          <button type="button" className={tab === "voice" ? "on" : ""} onClick={() => setTab("voice")}>
            <Volume2 size={15} /> Voice & 3D HUD
          </button>
          <button type="button" className={tab === "persona" ? "on" : ""} onClick={() => setTab("persona")}>
            <Bot size={15} /> Persona & Prompt
          </button>
        </div>

        <div className="modal-body">
          {tab === "engines" && (
            <div className="provider-grid">
              <div className="provider-card">
                <div className="p-head">
                  <strong>All-AI Free Cloud (GPT · Claude · Gemini · DeepSeek · Grok)</strong>
                  <span className={`badge ${puterSignedIn ? "ok" : "dim"}`}>
                    <CheckCircle2 size={12} /> {puterSignedIn ? "Connected (0 Keys)" : "1-Click Ready"}
                  </span>
                </div>
                <p className="hint-text">
                  Access top frontier AI models directly with zero API keys to import or pay for.
                </p>
                {!puterSignedIn && (
                  <div>
                    <button
                      type="button"
                      className="primary small-btn"
                      onClick={handleConnectAllAi}
                      disabled={connecting}
                    >
                      {connecting ? "Connecting..." : "Activate Free All-AI Cloud"}
                    </button>
                  </div>
                )}
              </div>

              <div className="provider-card">
                <div className="p-head">
                  <strong>Pollinations Free Keyless Engine</strong>
                  <span className="badge ok">
                    <CheckCircle2 size={12} /> Always Active
                  </span>
                </div>
                <p className="hint-text">
                  Zero-login free AI text generation built directly into JARVIS Auto routing.
                </p>
              </div>

              <div className="provider-card">
                <div className="p-head">
                  <strong>JARVIS Neural Core & Live Tools</strong>
                  <span className="badge ok">
                    <CheckCircle2 size={12} /> Always Active
                  </span>
                </div>
                <p className="hint-text">
                  Instant voice commands, live Open-Meteo weather, Wikipedia, DuckDuckGo, StackOverflow,
                  math/currency conversions, timers, notes, tasks, and persistent memory.
                </p>
              </div>

              {ollama?.configured && (
                <div className="provider-card">
                  <div className="p-head">
                    <strong>Local Ollama Models</strong>
                    <span className="badge ok">
                      <CheckCircle2 size={12} /> {ollama.models.length} detected
                    </span>
                  </div>
                  <p className="hint-text">{ollama.models.join(", ")}</p>
                </div>
              )}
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
                  <option value="split">Smart Focus (Hero 3D + Editorial Chat)</option>
                  <option value="immersive">3D Stage (Full-Screen Voice Mode)</option>
                  <option value="compact">Compact Chat Mode</option>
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
                <label>Default Free AI Model</label>
                <select value={preferredModel} onChange={(e) => setPreferredModel(e.target.value)}>
                  {freeModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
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
