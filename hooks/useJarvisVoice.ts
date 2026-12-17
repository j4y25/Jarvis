"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { stripWakeWord } from "@/lib/commands";
import type { VoiceSettings } from "@/lib/types";

type SpeechRecInstance = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type SpeechRecCtor = new () => SpeechRecInstance;

export type VoiceMode = "off" | "wake" | "listening";

export function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " Code snippet ready below. ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~>]+/g, " ")
    .replace(/\|/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1800);
}

export function useJarvisVoice({
  settings,
  onTranscript,
  onWakeOnly,
}: {
  settings: VoiceSettings;
  onTranscript: (text: string) => void;
  onWakeOnly?: () => void;
}) {
  const [voiceMode, setVoiceMode] = useState<VoiceMode>("off");
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState("");
  const [audioLevel, setAudioLevel] = useState(0);
  const [spectrum, setSpectrum] = useState<number[]>(() => Array(16).fill(0.08));
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [micSupported, setMicSupported] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const [recordingWhisper, setRecordingWhisper] = useState(false);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;
  const onWakeOnlyRef = useRef(onWakeOnly);
  onWakeOnlyRef.current = onWakeOnly;
  const speakRef = useRef<(rawText: string, force?: boolean) => void>(() => {});
  const wakeDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastWakeAckRef = useRef<number>(0);

  const modeRef = useRef<VoiceMode>("off");
  const speakingRef = useRef(false);
  const recRef = useRef<SpeechRecInstance | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const analyserRafRef = useRef<number>(0);
  const speakAnimRafRef = useRef<number>(0);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    const win = window as unknown as {
      SpeechRecognition?: SpeechRecCtor;
      webkitSpeechRecognition?: SpeechRecCtor;
    };
    setSpeechSupported(Boolean(win.SpeechRecognition || win.webkitSpeechRecognition));
    setMicSupported(Boolean(navigator.mediaDevices?.getUserMedia));

    const loadVoices = () => {
      if (!("speechSynthesis" in window)) return;
      const list = window.speechSynthesis.getVoices();
      if (list.length) setVoices(list);
    };
    loadVoices();
    if ("speechSynthesis" in window) {
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }
    return () => {
      if ("speechSynthesis" in window) {
        window.speechSynthesis.onvoiceschanged = null;
      }
    };
  }, []);

  const getAudioContext = useCallback(() => {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
      audioCtxRef.current = new Ctx();
    }
    if (audioCtxRef.current.state === "suspended") {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, []);

  const playTone = useCallback(
    (kind: "wake" | "confirm" | "timer" | "error") => {
      try {
        const ctx = getAudioContext();
        if (!ctx) return;
        const now = ctx.currentTime;
        const playNote = (freq: number, start: number, dur: number, gainVal = 0.08) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "sine";
          osc.frequency.setValueAtTime(freq, now + start);
          gain.gain.setValueAtTime(0.001, now + start);
          gain.gain.exponentialRampToValueAtTime(gainVal, now + start + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + start);
          osc.stop(now + start + dur + 0.02);
        };
        if (kind === "wake") {
          playNote(523.25, 0, 0.11);
          playNote(783.99, 0.09, 0.16);
        } else if (kind === "confirm") {
          playNote(659.25, 0, 0.09, 0.06);
          playNote(987.77, 0.07, 0.12, 0.06);
        } else if (kind === "timer") {
          playNote(880, 0, 0.18, 0.12);
          playNote(1046.5, 0.22, 0.18, 0.12);
          playNote(880, 0.44, 0.25, 0.12);
        } else {
          playNote(260, 0, 0.18, 0.08);
        }
      } catch {
        /* ignore audio context restrictions */
      }
    },
    [getAudioContext]
  );

  const stopMicAnalyser = useCallback(() => {
    cancelAnimationFrame(analyserRafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (!speakingRef.current) {
      setAudioLevel(0);
      setSpectrum(Array(16).fill(0.08));
    }
  }, []);

  const startMicAnalyser = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) return;
    if (streamRef.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const ctx = getAudioContext();
      if (!ctx) return;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);
      const bins = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        if (!streamRef.current) return;
        analyser.getByteFrequencyData(bins);
        let sum = 0;
        const bars: number[] = [];
        for (let i = 0; i < 16; i++) {
          const v = (bins[i] ?? 0) / 255;
          sum += v;
          bars.push(Math.max(0.08, Math.min(1, v * 1.35)));
        }
        if (!speakingRef.current) {
          setAudioLevel(Math.min(1, (sum / 16) * 1.8));
          setSpectrum(bars);
        }
        analyserRafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      /* analyser optional if permission denied or virtual device missing */
    }
  }, [getAudioContext]);

  const stopSpeaking = useCallback(() => {
    speakingRef.current = false;
    setIsSpeaking(false);
    cancelAnimationFrame(speakAnimRafRef.current);
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    if (!streamRef.current) {
      setAudioLevel(0);
      setSpectrum(Array(16).fill(0.08));
    }
  }, []);

  const stopRecognition = useCallback(() => {
    if (wakeDebounceRef.current) {
      clearTimeout(wakeDebounceRef.current);
      wakeDebounceRef.current = null;
    }
    modeRef.current = "off";
    setVoiceMode("off");
    setInterimTranscript("");
    try {
      recRef.current?.abort();
    } catch {
      /* ignore */
    }
    recRef.current = null;
    stopMicAnalyser();
  }, [stopMicAnalyser]);

  const launchRecognition = useCallback(
    (targetMode: "wake" | "listening") => {
      const win = window as unknown as {
        SpeechRecognition?: SpeechRecCtor;
        webkitSpeechRecognition?: SpeechRecCtor;
      };
      const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
      if (!Ctor) {
        setVoiceError("Web Speech API isn't supported in this browser. Try Chrome/Edge or use Whisper record.");
        return;
      }

      try {
        recRef.current?.abort();
      } catch {
        /* ignore */
      }

      setVoiceError("");
      modeRef.current = targetMode;
      setVoiceMode(targetMode);
      startMicAnalyser();

      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = "en-US";

      const triggerWakeAck = () => {
        if (Date.now() - lastWakeAckRef.current < 2200) return;
        lastWakeAckRef.current = Date.now();
        playTone("wake");
        modeRef.current = "listening";
        setVoiceMode("listening");
        setInterimTranscript("Yes, I'm listening...");
        onWakeOnlyRef.current?.();
        speakRef.current("Yes, I'm listening.", true);
      };

      rec.onresult = (ev) => {
        if (speakingRef.current) return;
        let interim = "";
        let finalSeg = "";
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const item = ev.results[i];
          const text = item[0]?.transcript ?? "";
          if (item.isFinal) finalSeg += text + " ";
          else interim += text;
        }
        const cleanInterim = interim.trim();
        setInterimTranscript(cleanInterim);

        if (wakeDebounceRef.current) {
          clearTimeout(wakeDebounceRef.current);
          wakeDebounceRef.current = null;
        }

        const cleanFinal = finalSeg.trim();
        if (!cleanFinal) {
          if (cleanInterim && modeRef.current === "wake") {
            const pInt = stripWakeWord(cleanInterim);
            if (pInt.woken && pInt.bareWakeOnly) {
              wakeDebounceRef.current = setTimeout(() => {
                if (modeRef.current === "wake" && !speakingRef.current) {
                  triggerWakeAck();
                }
              }, 700);
            }
          }
          return;
        }

        if (modeRef.current === "wake") {
          const parsed = stripWakeWord(cleanFinal);
          if (!parsed.woken) return;
          if (parsed.bareWakeOnly) {
            triggerWakeAck();
            return;
          }
          playTone("confirm");
          setInterimTranscript("");
          onTranscriptRef.current(parsed.command);
          return;
        }

        if (modeRef.current === "listening") {
          const parsed = stripWakeWord(cleanFinal);
          if (parsed.woken && parsed.bareWakeOnly) {
            triggerWakeAck();
            return;
          }
          const payload = parsed.woken ? parsed.command : cleanFinal;
          if (!payload) return;
          playTone("confirm");
          setInterimTranscript("");
          if (!settingsRef.current.continuousMode && !settingsRef.current.wakeWordEnabled) {
            stopRecognition();
          } else if (settingsRef.current.wakeWordEnabled && !settingsRef.current.continuousMode) {
            modeRef.current = "wake";
            setVoiceMode("wake");
          }
          onTranscriptRef.current(payload);
        }
      };

      rec.onerror = (ev) => {
        if (ev.error === "aborted" || ev.error === "no-speech") return;
        if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
          setVoiceError("Microphone access was blocked. Allow microphone permission in your browser.");
          stopRecognition();
        } else {
          setVoiceError(`Voice engine notice: ${ev.error}`);
        }
      };

      rec.onend = () => {
        if (modeRef.current !== "off" && !speakingRef.current) {
          setTimeout(() => {
            if (modeRef.current !== "off" && !speakingRef.current) {
              try {
                rec.start();
              } catch {
                /* ignore restart race */
              }
            }
          }, 180);
        }
      };

      recRef.current = rec;
      try {
        rec.start();
      } catch (e) {
        setVoiceError(e instanceof Error ? e.message : "Could not start microphone");
        stopRecognition();
      }
    },
    [playTone, startMicAnalyser, stopRecognition]
  );

  const speak = useCallback(
    (rawText: string, force = false) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
      if (!force && !settingsRef.current.autoSpeak) return;
      const text = cleanTextForSpeech(rawText);
      if (!text) return;

      window.speechSynthesis.cancel();
      const utt = new SpeechSynthesisUtterance(text);
      const allVoices = window.speechSynthesis.getVoices();
      const chosen =
        allVoices.find((v) => v.name === settingsRef.current.voiceName) ||
        allVoices.find((v) => /Google UK English Male|Ryan|Daniel|Guy|Samantha|Alex/i.test(v.name)) ||
        allVoices.find((v) => v.lang.startsWith("en"));
      if (chosen) utt.voice = chosen;
      utt.rate = settingsRef.current.rate || 1.05;
      utt.pitch = settingsRef.current.pitch || 1.0;

      const startWaveAnim = () => {
        const start = performance.now();
        const frame = (t: number) => {
          if (!speakingRef.current) return;
          const s = (t - start) / 1000;
          const lvl = 0.25 + Math.abs(Math.sin(s * 7.5)) * 0.42 + Math.abs(Math.cos(s * 13)) * 0.18;
          setAudioLevel(lvl);
          setSpectrum(
            Array.from({ length: 16 }, (_, idx) =>
              Math.max(0.1, Math.min(1, 0.25 + Math.abs(Math.sin(s * 8 + idx * 0.55)) * 0.7))
            )
          );
          speakAnimRafRef.current = requestAnimationFrame(frame);
        };
        speakAnimRafRef.current = requestAnimationFrame(frame);
      };

      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(safetyTimer);
        speakingRef.current = false;
        setIsSpeaking(false);
        cancelAnimationFrame(speakAnimRafRef.current);
        if (!streamRef.current) {
          setAudioLevel(0);
          setSpectrum(Array(16).fill(0.08));
        }
        if (settingsRef.current.continuousMode && modeRef.current === "off") {
          launchRecognition("listening");
        } else if (modeRef.current !== "off" && recRef.current) {
          try {
            recRef.current.start();
          } catch {
            /* already active */
          }
        }
      };

      const safetyTimer = setTimeout(finish, Math.min(20000, Math.max(3000, text.length * 95)));

      utt.onstart = () => {
        speakingRef.current = true;
        setIsSpeaking(true);
        startWaveAnim();
      };

      utt.onend = finish;
      utt.onerror = finish;

      speakingRef.current = true;
      setIsSpeaking(true);
      window.speechSynthesis.speak(utt);
    },
    [launchRecognition]
  );
  speakRef.current = speak;

  const toggleMic = useCallback(() => {
    if (speakingRef.current) stopSpeaking();
    if (modeRef.current === "listening") {
      if (settingsRef.current.wakeWordEnabled) {
        launchRecognition("wake");
      } else {
        stopRecognition();
      }
      return;
    }
    playTone("wake");
    launchRecognition("listening");
  }, [launchRecognition, playTone, stopRecognition, stopSpeaking]);

  const toggleWakeMode = useCallback(
    (enabled: boolean) => {
      if (enabled) {
        launchRecognition("wake");
      } else if (modeRef.current === "wake") {
        stopRecognition();
      }
    },
    [launchRecognition, stopRecognition]
  );

  // Whisper MediaRecorder fallback
  const toggleWhisperRecord = useCallback(async () => {
    if (recordingWhisper) {
      mediaRecRef.current?.stop();
      setRecordingWhisper(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setVoiceError("Microphone recording is unavailable in this browser.");
      return;
    }
    try {
      setVoiceError("");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      audioChunksRef.current = [];
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: "audio/webm" });
        const form = new FormData();
        form.append("audio", blob, "voice.webm");
        const res = await fetch("/api/transcribe", { method: "POST", body: form });
        const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
        if (!res.ok) {
          setVoiceError(data.error ?? "Whisper transcription failed");
          return;
        }
        if (data.text?.trim()) onTranscriptRef.current(data.text.trim());
      };
      mediaRecRef.current = mr;
      mr.start();
      playTone("wake");
      setRecordingWhisper(true);
    } catch (e) {
      setVoiceError(e instanceof Error ? e.message : "Could not record audio");
    }
  }, [playTone, recordingWhisper]);

  useEffect(() => {
    return () => {
      stopSpeaking();
      stopRecognition();
      audioCtxRef.current?.close().catch(() => {});
    };
  }, [stopRecognition, stopSpeaking]);

  return {
    voiceMode,
    isSpeaking,
    interimTranscript,
    audioLevel,
    spectrum,
    voices,
    speechSupported,
    micSupported,
    voiceError,
    recordingWhisper,
    setVoiceError,
    toggleMic,
    toggleWakeMode,
    stopRecognition,
    speak,
    stopSpeaking,
    playTone,
    toggleWhisperRecord,
  };
}
