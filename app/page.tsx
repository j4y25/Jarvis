"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Box,
  Check,
  Copy,
  Download,
  Edit3,
  LayoutGrid,
  LogOut,
  Mic,
  MicOff,
  PanelLeft,
  Pin,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Square,
  Timer as TimerIcon,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { AuthGate } from "@/components/AuthGate";
import { CommandDrawer, type DrawerTab } from "@/components/CommandDrawer";
import { JarvisCore3D, type CoreState } from "@/components/JarvisCore3D";
import { MarkdownView } from "@/components/MarkdownView";
import { SettingsModal } from "@/components/SettingsModal";
import { ToolResultCard } from "@/components/ToolResultCard";
import { useJarvisVoice } from "@/hooks/useJarvisVoice";
import {
  clientMakeId,
  deleteLocalChat,
  loadLocalChats,
  mergeConversationLists,
  patchLocalChat,
  upsertLocalChat,
} from "@/lib/client-store";
import {
  formatDuration,
  matchVoiceCommand,
  parseTimerDuration,
  stripWakeWord,
} from "@/lib/commands";
import {
  DEFAULT_FREE_MODELS,
  ensurePuterSession,
  fetchCuratedPuterModels,
  isPuterSignedIn,
  loadPuter,
  runPollinationsKeyless,
  runPuterAiTurn,
  type FreeModelOption,
} from "@/lib/free-ai";
import type {
  ClientAction,
  ConversationSummary,
  HudMode,
  MemoryItem,
  Msg,
  NoteItem,
  ResponseStyle,
  StreamChunk,
  TaskItem,
  TimerItem,
  ToolTrace,
  UserProfile,
  UserSettingsPublic,
  VoiceSettings,
} from "@/lib/types";

const DEFAULT_VOICE: VoiceSettings = {
  autoSpeak: true,
  wakeWordEnabled: false,
  continuousMode: false,
  reviewBeforeSend: false,
  voiceName: "",
  rate: 1.05,
  pitch: 1.0,
  hudMode: "split",
};

const QUICK_PROMPTS = [
  "What's the weather in Mumbai?",
  "Set a timer for 5 minutes",
  "Calculate 18% of 4250",
  "Who was Alan Turing?",
];

export default function Home() {
  const [authed, setAuthed] = useState<boolean>();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [items, setItems] = useState<ConversationSummary[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [puterModels, setPuterModels] = useState<FreeModelOption[]>([]);
  const [puterSignedIn, setPuterSignedIn] = useState(false);
  const [model, setModel] = useState("");
  const [settings, setSettings] = useState<UserSettingsPublic | null>(null);
  const [usage, setUsage] = useState({ used: 0, limit: 200 });
  const [dbInfo, setDbInfo] = useState({ engine: "local-vault", detail: "Initializing..." });

  const [id, setId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [statusBanner, setStatusBanner] = useState("");
  const [busy, setBusy] = useState(false);

  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [timers, setTimers] = useState<TimerItem[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>("commands");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [editingTitleVal, setEditingTitleVal] = useState("");
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [hudMode, setHudMode] = useState<HudMode>("split");

  const abortRef = useRef<AbortController | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const wakeInitRef = useRef(false);

  const voiceSettings = settings?.voice ?? DEFAULT_VOICE;

  const refreshWorkspace = useCallback(async () => {
    const r = await fetch("/api/workspace");
    if (!r.ok) return;
    const d = (await r.json()) as {
      notes: NoteItem[];
      tasks: TaskItem[];
      memories: MemoryItem[];
    };
    setNotes(d.notes ?? []);
    setTasks(d.tasks ?? []);
    setMemories(d.memories ?? []);
  }, []);

  const loadAll = useCallback(async () => {
    const r = await fetch("/api/conversations");
    if (r.status === 401) {
      setAuthed(false);
      return;
    }
    if (!r.ok) {
      setAuthed(false);
      setError("Could not load JARVIS session.");
      return;
    }
    const d = (await r.json()) as {
      items: ConversationSummary[];
      models: string[];
      settings: UserSettingsPublic;
      user: UserProfile;
      usage: { used: number; limit: number };
      db: { engine: string; detail: string };
    };
    const isPersistentDb = d.db?.engine === "mongodb" || d.db?.engine === "upstash-redis";
    const localChats = loadLocalChats(d.user._id);
    setAuthed(true);
    setItems(mergeConversationLists(d.items ?? [], localChats, isPersistentDb));
    setModels(d.models ?? []);
    setSettings(d.settings);
    setUser(d.user);
    setUsage(d.usage ?? { used: 0, limit: 200 });
    setDbInfo(d.db ?? { engine: "local-vault", detail: "" });
    setHudMode((prev) => d.settings?.voice?.hudMode ?? prev);
    setModel((cur) => {
      if (cur) return cur;
      if (d.settings?.preferredModel) return d.settings.preferredModel;
      return "free/auto";
    });
    await refreshWorkspace();
  }, [refreshWorkspace]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Preload Puter Free All-AI catalog in background (0 API keys required)
  useEffect(() => {
    if (!authed) return;
    let active = true;
    void (async () => {
      await loadPuter();
      if (!active) return;
      setPuterSignedIn(isPuterSignedIn());
      const live = await fetchCuratedPuterModels();
      if (active && live.length > 0) setPuterModels(live);
    })();
    return () => {
      active = false;
    };
  }, [authed]);

  const allModelOptions = useMemo<FreeModelOption[]>(() => {
    const base = puterModels.length
      ? [
          DEFAULT_FREE_MODELS[0],
          ...puterModels,
          ...DEFAULT_FREE_MODELS.filter((m) => !m.id.startsWith("puter/") && m.id !== "free/auto"),
        ]
      : DEFAULT_FREE_MODELS;
    const seen = new Set(base.map((m) => m.id));
    const extras: FreeModelOption[] = models
      .filter((id) => id !== "jarvis/neural-core" && !seen.has(id))
      .map((id) => ({ id, label: id, provider: "Server" }));
    return [...base, ...extras];
  }, [models, puterModels]);

  const handleConnectPuter = useCallback(async () => {
    const ok = await ensurePuterSession(true);
    setPuterSignedIn(ok);
    if (ok) {
      const live = await fetchCuratedPuterModels();
      if (live.length > 0) setPuterModels(live);
    }
    return ok;
  }, []);

  useEffect(() => {
    const el = logRef.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 220) {
      el.scrollTop = el.scrollHeight;
    }
  }, [msgs]);

  const addTimer = useCallback((seconds: number, label: string) => {
    const item: TimerItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      label,
      totalSeconds: seconds,
      remainingSeconds: seconds,
      endsAt: Date.now() + seconds * 1000,
      paused: false,
      completed: false,
    };
    setTimers((prev) => [item, ...prev]);
  }, []);

  const toggleTimer = useCallback((timerId: string) => {
    setTimers((prev) =>
      prev.map((t) => {
        if (t.id !== timerId || t.completed) return t;
        if (t.paused) {
          return { ...t, paused: false, endsAt: Date.now() + t.remainingSeconds * 1000 };
        }
        return {
          ...t,
          paused: true,
          remainingSeconds: Math.max(0, Math.ceil((t.endsAt - Date.now()) / 1000)),
        };
      })
    );
  }, []);

  const removeTimer = useCallback((timerId: string) => {
    setTimers((prev) => prev.filter((t) => t.id !== timerId));
  }, []);

  const handleActionRef = useRef<(action: ClientAction) => void>(() => {});
  const sendPromptRef = useRef<
    (text: string, opts?: { trimToIndex?: number; fromVoice?: boolean }) => Promise<void>
  >(async () => {});

  const onVoiceTranscript = useCallback(
    (transcript: string) => {
      if (voiceSettings.reviewBeforeSend) {
        setDraft(transcript);
        textareaRef.current?.focus();
        return;
      }
      void handleCommandOrChatRef.current(transcript, true);
    },
    [voiceSettings.reviewBeforeSend]
  );

  const onWakeOnly = useCallback(() => {
    setStatusBanner("Yes, I'm listening...");
  }, []);

  const voice = useJarvisVoice({
    settings: voiceSettings,
    onTranscript: onVoiceTranscript,
    onWakeOnly,
  });

  useEffect(() => {
    if (timers.length === 0) return;
    const interval = setInterval(() => {
      let finishedLabel = "";
      setTimers((prev) =>
        prev.map((t) => {
          if (t.paused || t.completed) return t;
          const rem = Math.max(0, Math.ceil((t.endsAt - Date.now()) / 1000));
          if (rem === 0) {
            finishedLabel = t.label;
            return { ...t, remainingSeconds: 0, completed: true };
          }
          return { ...t, remainingSeconds: rem };
        })
      );
      if (finishedLabel) {
        voice.playTone("timer");
        voice.speak(`Timer complete: ${finishedLabel}.`, true);
        setStatusBanner(`Timer complete: ${finishedLabel}`);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [timers.length, voice]);

  useEffect(() => {
    if (!authed || !settings || wakeInitRef.current) return;
    wakeInitRef.current = true;
    if (settings.voice.wakeWordEnabled && voice.speechSupported) {
      voice.toggleWakeMode(true);
    }
  }, [authed, settings, voice]);

  const saveSettingsPatch = useCallback(
    async (patch: {
      preferredModel?: string;
      responseStyle?: ResponseStyle;
      customInstructions?: string;
      voice?: Partial<VoiceSettings>;
      providers?: Record<string, unknown>;
      name?: string;
    }) => {
      if (patch.name) {
        await fetch("/api/auth", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: patch.name }),
        });
      }
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error("Could not save settings");
      const data = (await res.json()) as { settings: UserSettingsPublic; models: string[] };
      setSettings(data.settings);
      setModels(data.models);
      if (data.settings.voice.hudMode) setHudMode(data.settings.voice.hudMode);
      if (patch.preferredModel) {
        setModel(patch.preferredModel);
      }
      if (patch.voice && "wakeWordEnabled" in patch.voice) {
        voice.toggleWakeMode(Boolean(patch.voice.wakeWordEnabled));
      }
      await loadAll();
    },
    [loadAll, voice]
  );

  const openConvo = useCallback(
    async (next: string | null) => {
      if (busy) return;
      setError("");
      setStatusBanner("");
      setId(next);
      setSidebarOpen(false);
      if (!next) {
        setMsgs([]);
        return;
      }
      const localMatch = user ? loadLocalChats(user._id).find((c) => c._id === next) : undefined;
      if (localMatch?.messages?.length) {
        setMsgs(localMatch.messages);
      }
      const r = await fetch(`/api/conversations?id=${next}`);
      if (!r.ok) {
        if (!localMatch) setError("Could not load conversation.");
        return;
      }
      const data = (await r.json()) as { messages?: Msg[] };
      const serverMsgs = data.messages ?? [];
      if (!localMatch || serverMsgs.length >= localMatch.messages.length) {
        setMsgs(serverMsgs);
        if (user && serverMsgs.length > 0) {
          upsertLocalChat(user._id, { _id: next, messages: serverMsgs });
        }
      }
    },
    [busy, user]
  );

  const executeClientAction = useCallback(
    (action: ClientAction) => {
      const payload = action.payload ?? {};
      switch (action.type) {
        case "set_timer": {
          const seconds = Number(payload.seconds ?? 60);
          const label = String(payload.label ?? action.label ?? "JARVIS Timer");
          addTimer(seconds, label);
          setDrawerTab("timers");
          setDrawerOpen(true);
          break;
        }
        case "open_url": {
          const url = String(payload.url ?? "");
          if (url) {
            const win = window.open(url, "_blank", "noopener,noreferrer");
            if (!win) setStatusBanner(`Ready to open ${action.label ?? url}.`);
          }
          break;
        }
        case "refresh_workspace":
          void refreshWorkspace();
          break;
        case "new_chat":
          void openConvo(null);
          break;
        case "open_settings":
          setSettingsOpen(true);
          break;
        case "toggle_hud": {
          const target = payload.mode as HudMode | undefined;
          setHudMode((cur) => target ?? (cur === "immersive" ? "split" : "immersive"));
          break;
        }
        default:
          break;
      }
    },
    [addTimer, openConvo, refreshWorkspace]
  );
  handleActionRef.current = executeClientAction;

  const sendPrompt = useCallback(
    async (contentInput: string, opts?: { trimToIndex?: number; fromVoice?: boolean }) => {
      const content = contentInput.trim();
      if (!content || !model || busy) return;

      voice.stopSpeaking();
      setBusy(true);
      setError("");
      setStatusBanner("Thinking...");
      setDraft("");

      const baseMsgs =
        typeof opts?.trimToIndex === "number" ? msgs.slice(0, opts.trimToIndex) : msgs;
      const convoId = id ?? clientMakeId();
      if (!id) setId(convoId);

      const userMsg: Msg = {
        role: "user",
        content,
        createdAt: new Date().toISOString(),
      };
      const withUser = [...baseMsgs, userMsg];
      setMsgs(withUser);
      if (user?._id) {
        upsertLocalChat(user._id, { _id: convoId, model, messages: withUser });
      }

      abortRef.current = new AbortController();
      let assistantText = "";
      const collectedTools: ToolTrace[] = [];
      const collectedActions: ClientAction[] = [];
      let usedModel = model;
      let latencyMs: number | undefined;
      const startedAt = Date.now();

      const buildFinalMsgs = () => [
        ...withUser,
        {
          role: "assistant" as const,
          content: assistantText,
          model: usedModel,
          tools: collectedTools.length ? [...collectedTools] : undefined,
          actions: collectedActions.length ? [...collectedActions] : undefined,
          latencyMs,
        },
      ];

      const syncAssistant = () => {
        setMsgs(buildFinalMsgs());
      };

      const persistLocalAndServer = async (finalModel: string, finalText: string, sendToServer: boolean) => {
        const finalMsgs = [
          ...withUser,
          {
            role: "assistant" as const,
            content: finalText,
            model: finalModel,
            tools: collectedTools.length ? [...collectedTools] : undefined,
            actions: collectedActions.length ? [...collectedActions] : undefined,
            latencyMs: latencyMs ?? Date.now() - startedAt,
          },
        ];
        if (user?._id) {
          upsertLocalChat(user._id, { _id: convoId, model: finalModel, messages: finalMsgs });
        }
        if (sendToServer) {
          await fetch("/api/conversations", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              id: convoId,
              model: finalModel,
              userContent: content,
              assistantContent: finalText,
              tools: collectedTools,
              actions: collectedActions,
              latencyMs: latencyMs ?? Date.now() - startedAt,
              trimToIndex: opts?.trimToIndex,
            }),
          }).catch(() => {});
        }
      };

      const persistClientTurn = async (finalModel: string, finalText: string) => {
        await persistLocalAndServer(finalModel, finalText, true);
      };

      const runServerChat = async (serverModelId: string) => {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: convoId,
            model: serverModelId,
            content,
            trimToIndex: opts?.trimToIndex,
            clientHistory: baseMsgs.slice(-16).map((m) => ({ role: m.role, content: m.content })),
          }),
          signal: abortRef.current!.signal,
        });

        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string };
          setMsgs(baseMsgs);
          setDraft(content);
          throw new Error(errData.error || "Request failed");
        }

        const headerConvoId = res.headers.get("x-conversation-id");
        if (headerConvoId) setId(headerConvoId);

        const reader = res.body!.getReader();
        const decoder = new TextDecoder();
        let lineBuf = "";

        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          lineBuf += decoder.decode(value, { stream: true });
          const lines = lineBuf.split("\n");
          lineBuf = lines.pop() ?? "";
          for (const rawLine of lines) {
            if (!rawLine.trim()) continue;
            const chunk = JSON.parse(rawLine) as StreamChunk;
            if (chunk.type === "meta") {
              setId(chunk.conversationId);
              usedModel = chunk.model;
            } else if (chunk.type === "status") {
              setStatusBanner(chunk.text);
            } else if (chunk.type === "tool") {
              collectedTools.push(chunk.tool);
              syncAssistant();
            } else if (chunk.type === "action") {
              collectedActions.push(chunk.action);
              handleActionRef.current(chunk.action);
            } else if (chunk.type === "text") {
              setStatusBanner("");
              assistantText += chunk.delta;
              syncAssistant();
            } else if (chunk.type === "done") {
              latencyMs = chunk.latencyMs;
              syncAssistant();
            } else if (chunk.type === "error") {
              setError(chunk.error);
            }
          }
        }
      };

      try {
        const matchedToolCmd = matchVoiceCommand(content);
        const isFastServerTool =
          matchedToolCmd &&
          [
            "weather",
            "calculate",
            "add_note",
            "add_task",
            "complete_task",
            "remember",
            "search_wiki",
            "system_status",
            "time",
          ].includes(matchedToolCmd.kind);

        if (isFastServerTool || model === "jarvis/neural-core" || models.includes(model)) {
          await runServerChat(
            models.includes(model) && model !== "free/auto" ? model : "jarvis/neural-core"
          );
          if (assistantText || collectedTools.length) {
            await persistLocalAndServer(usedModel, assistantText || "(Completed)", false);
          }
        } else if (model.startsWith("puter/")) {
          const targetName = model.slice("puter/".length);
          let authedPuter = isPuterSignedIn();
          if (!authedPuter && !opts?.fromVoice) {
            setStatusBanner("Connecting Free All-AI Cloud...");
            authedPuter = await handleConnectPuter();
          }
          if (authedPuter) {
            setStatusBanner("");
            usedModel = model;
            await runPuterAiTurn({
              modelName: targetName,
              userName: user?.name || "Commander",
              messages: withUser.slice(-20),
              responseStyle: settings?.responseStyle ?? "balanced",
              customInstructions: settings?.customInstructions ?? "",
              memories,
              tasks,
              notes,
              signal: abortRef.current.signal,
              callbacks: {
                onStatus: (t) => setStatusBanner(t),
                onTool: (t) => {
                  collectedTools.push(t);
                  syncAssistant();
                },
                onAction: (a) => {
                  collectedActions.push(a);
                  handleActionRef.current(a);
                },
                onDelta: (d) => {
                  setStatusBanner("");
                  assistantText += d;
                  syncAssistant();
                },
              },
            });
            latencyMs = Date.now() - startedAt;
            syncAssistant();
            await persistClientTurn(model, assistantText || "(Completed)");
          } else {
            await runServerChat("jarvis/neural-core");
            if (assistantText || collectedTools.length) {
              await persistLocalAndServer(usedModel, assistantText || "(Completed)", false);
            }
          }
        } else if (model === "free/pollinations") {
          const pol = await runPollinationsKeyless({
            userName: user?.name || "Commander",
            messages: withUser.slice(-6),
            responseStyle: settings?.responseStyle ?? "balanced",
            customInstructions: settings?.customInstructions ?? "",
            memories,
            tasks,
            notes,
            signal: abortRef.current.signal,
          });
          if (pol.ok) {
            usedModel = "free/pollinations";
            assistantText = pol.text;
            latencyMs = Date.now() - startedAt;
            syncAssistant();
            await persistClientTurn(usedModel, assistantText);
          } else {
            await runServerChat("jarvis/neural-core");
            if (assistantText || collectedTools.length) {
              await persistLocalAndServer(usedModel, assistantText || "(Completed)", false);
            }
          }
        } else {
          // free/auto: Puter All-AI (if active) -> Pollinations Keyless -> JARVIS Knowledge Core
          if (isPuterSignedIn()) {
            const flagship =
              allModelOptions.find((m) => m.id.startsWith("puter/"))?.id ?? "puter/gpt-4o-mini";
            usedModel = flagship;
            await runPuterAiTurn({
              modelName: flagship.slice("puter/".length),
              userName: user?.name || "Commander",
              messages: withUser.slice(-20),
              responseStyle: settings?.responseStyle ?? "balanced",
              customInstructions: settings?.customInstructions ?? "",
              memories,
              tasks,
              notes,
              signal: abortRef.current.signal,
              callbacks: {
                onStatus: (t) => setStatusBanner(t),
                onTool: (t) => {
                  collectedTools.push(t);
                  syncAssistant();
                },
                onAction: (a) => {
                  collectedActions.push(a);
                  handleActionRef.current(a);
                },
                onDelta: (d) => {
                  setStatusBanner("");
                  assistantText += d;
                  syncAssistant();
                },
              },
            });
            latencyMs = Date.now() - startedAt;
            syncAssistant();
            await persistClientTurn(usedModel, assistantText || "(Completed)");
          } else {
            const pol = await runPollinationsKeyless({
              userName: user?.name || "Commander",
              messages: withUser.slice(-6),
              responseStyle: settings?.responseStyle ?? "balanced",
              customInstructions: settings?.customInstructions ?? "",
              memories,
              tasks,
              notes,
              signal: abortRef.current.signal,
            });
            if (pol.ok) {
              usedModel = "free/pollinations";
              assistantText = pol.text;
              latencyMs = Date.now() - startedAt;
              syncAssistant();
              await persistClientTurn(usedModel, assistantText);
            } else {
              await runServerChat("jarvis/neural-core");
              if (assistantText || collectedTools.length) {
                await persistLocalAndServer(usedModel, assistantText || "(Completed)", false);
              }
            }
          }
        }

        if (assistantText && (opts?.fromVoice || voiceSettings.autoSpeak)) {
          voice.speak(assistantText);
        }
      } catch (e) {
        if ((e as Error).name !== "AbortError") {
          setError((e as Error).message || "The response was interrupted.");
        }
      } finally {
        setBusy(false);
        setStatusBanner("");
        void loadAll();
      }
    },
    [
      allModelOptions,
      busy,
      handleConnectPuter,
      id,
      loadAll,
      memories,
      model,
      models,
      msgs,
      notes,
      settings?.customInstructions,
      settings?.responseStyle,
      tasks,
      user?._id,
      user?.name,
      voice,
      voiceSettings.autoSpeak,
    ]
  );
  sendPromptRef.current = sendPrompt;

  const handleCommandOrChat = useCallback(
    async (rawInput: string, fromVoice = false) => {
      const rawText = rawInput.trim();
      if (!rawText) return;

      const wakeParsed = stripWakeWord(rawText);
      const text = wakeParsed.woken && wakeParsed.command ? wakeParsed.command : rawText;

      const pushLocalTurn = (reply: string, tool?: ToolTrace, speakAlways = false) => {
        const convoId = id ?? clientMakeId();
        if (!id) setId(convoId);
        const now = new Date().toISOString();
        const userEntry: Msg = { role: "user", content: rawText, createdAt: now };
        const assistantEntry: Msg = {
          role: "assistant",
          content: reply,
          model: "jarvis/voice-router",
          tools: tool ? [tool] : undefined,
          createdAt: now,
        };
        const updatedMsgs = [...msgs, userEntry, assistantEntry];
        setMsgs(updatedMsgs);
        if (user?._id) {
          upsertLocalChat(user._id, {
            _id: convoId,
            model: "jarvis/voice-router",
            messages: updatedMsgs,
          });
        }
        void fetch("/api/conversations", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: convoId,
            model: "jarvis/voice-router",
            userContent: rawText,
            assistantContent: reply,
            tools: tool ? [tool] : undefined,
          }),
        })
          .then(() => loadAll())
          .catch(() => {});

        if (speakAlways || fromVoice || voiceSettings.autoSpeak) voice.speak(reply, speakAlways);
      };

      if (wakeParsed.woken && wakeParsed.bareWakeOnly) {
        if (!fromVoice) setDraft("");
        voice.playTone("wake");
        pushLocalTurn("Yes, I'm listening. How can I help you?", undefined, true);
        return;
      }

      const cmd = matchVoiceCommand(text);

      if (cmd) {
        if (!fromVoice) setDraft("");

        switch (cmd.kind) {
          case "new_chat":
            await openConvo(null);
            if (fromVoice || voiceSettings.autoSpeak) voice.speak("Started a fresh conversation.");
            return;
          case "open_settings":
            setSettingsOpen(true);
            if (fromVoice || voiceSettings.autoSpeak) voice.speak("Opening settings.");
            return;
          case "close_settings":
            setSettingsOpen(false);
            return;
          case "toggle_hud": {
            const next = cmd.mode ?? (hudMode === "immersive" ? "split" : "immersive");
            setHudMode(next);
            if (fromVoice || voiceSettings.autoSpeak) voice.speak(`Switched to ${next} mode.`);
            return;
          }
          case "open_drawer":
            if (cmd.tab) setDrawerTab(cmd.tab);
            setDrawerOpen(true);
            if (fromVoice || voiceSettings.autoSpeak) voice.speak("Command center opened.");
            return;
          case "mute":
            voice.stopSpeaking();
            await saveSettingsPatch({ voice: { autoSpeak: false } });
            setStatusBanner("Voice output muted.");
            return;
          case "unmute":
            await saveSettingsPatch({ voice: { autoSpeak: true } });
            voice.speak("Voice output enabled.", true);
            return;
          case "sleep":
            voice.stopSpeaking();
            voice.stopRecognition();
            await saveSettingsPatch({ voice: { wakeWordEnabled: false, continuousMode: false } });
            setStatusBanner("Voice standby engaged.");
            return;
          case "repeat_last": {
            const lastAssistant = [...msgs].reverse().find((m) => m.role === "assistant");
            if (lastAssistant) voice.speak(lastAssistant.content, true);
            else voice.speak("There is no response to repeat yet.", true);
            return;
          }
          case "copy_last": {
            const lastAssistant = [...msgs].reverse().find((m) => m.role === "assistant");
            if (lastAssistant) {
              await navigator.clipboard.writeText(lastAssistant.content).catch(() => {});
              setStatusBanner("Copied last response to clipboard.");
              if (fromVoice || voiceSettings.autoSpeak) voice.speak("Copied to clipboard.");
            }
            return;
          }
          case "cancel_timer":
            setTimers([]);
            pushLocalTurn("All active timers have been cleared.");
            return;
          case "set_timer": {
            const parsed = parseTimerDuration(cmd.rawDuration);
            if (parsed) {
              addTimer(parsed.seconds, parsed.label);
              setDrawerTab("timers");
              setDrawerOpen(true);
              const nice = formatDuration(parsed.seconds);
              pushLocalTurn(`Timer armed for **${nice}** (${parsed.label}).`, {
                id: `${Date.now()}`,
                name: "set_timer",
                status: "done",
                summary: `Timer set: ${nice} (${parsed.label})`,
                data: { kind: "timer" },
              });
              return;
            }
            break;
          }
          case "switch_model": {
            const q = cmd.query.toLowerCase();
            const found = allModelOptions.find(
              (m) => m.id.toLowerCase().includes(q) || m.label.toLowerCase().includes(q)
            );
            if (found) {
              setModel(found.id);
              pushLocalTurn(`Switched active model to **${found.label}**.`);
            } else {
              pushLocalTurn(`No free model matched **"${cmd.query}"**.`);
            }
            return;
          }
          case "open_site": {
            window.open(cmd.url, "_blank", "noopener,noreferrer");
            pushLocalTurn(`Launching **${cmd.label}**.`, {
              id: `${Date.now()}`,
              name: "open_url",
              status: "done",
              summary: `Launch ${cmd.label}`,
              data: { kind: "link", url: cmd.url, label: cmd.label },
            });
            return;
          }
          case "search_web": {
            const urlMap = {
              google: `https://www.google.com/search?q=${encodeURIComponent(cmd.query)}`,
              youtube: `https://www.youtube.com/results?search_query=${encodeURIComponent(cmd.query)}`,
              github: `https://github.com/search?q=${encodeURIComponent(cmd.query)}`,
            };
            const url = urlMap[cmd.engine];
            const label = `${cmd.engine} search: ${cmd.query}`;
            window.open(url, "_blank", "noopener,noreferrer");
            pushLocalTurn(`Opened **${label}**.`, {
              id: `${Date.now()}`,
              name: "open_url",
              status: "done",
              summary: label,
              data: { kind: "link", url, label },
            });
            return;
          }
          default:
            break;
        }
      }

      await sendPromptRef.current(text, { fromVoice });
    },
    [
      addTimer,
      allModelOptions,
      hudMode,
      id,
      loadAll,
      msgs,
      openConvo,
      saveSettingsPatch,
      user?._id,
      voice,
      voiceSettings.autoSpeak,
    ]
  );
  const handleCommandOrChatRef = useRef(handleCommandOrChat);
  handleCommandOrChatRef.current = handleCommandOrChat;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.code === "Space") {
        e.preventDefault();
        voice.toggleMic();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if (e.key === "Escape") {
        if (voice.isSpeaking) voice.stopSpeaking();
        else if (voice.voiceMode === "listening") voice.stopRecognition();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [voice]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((c) => c.title.toLowerCase().includes(q));
  }, [items, searchQuery]);

  const coreState: CoreState = useMemo(() => {
    if (voice.isSpeaking) return "speaking";
    if (busy) return "thinking";
    if (voice.voiceMode === "listening") return "listening";
    if (voice.voiceMode === "wake") return "wake";
    return "standby";
  }, [busy, voice.isSpeaking, voice.voiceMode]);

  const stateLabel =
    coreState === "speaking"
      ? "Speaking"
      : coreState === "thinking"
      ? statusBanner || "Thinking"
      : coreState === "listening"
      ? "Listening"
      : coreState === "wake"
      ? 'Wake ready · "Hey Jarvis"'
      : "Online";

  const lastAssistantMsg = useMemo(
    () => [...msgs].reverse().find((m) => m.role === "assistant"),
    [msgs]
  );
  const activeTimersCount = timers.filter((t) => !t.completed).length;
  const isHeroEmpty = msgs.length === 0 && hudMode !== "compact";

  if (authed === undefined) {
    return (
      <main className="loading-screen">
        <JarvisCore3D state="thinking" size="md" interactive={false} />
        <p>Initializing JARVIS...</p>
      </main>
    );
  }

  if (!authed) {
    return <AuthGate onSuccess={loadAll} />;
  }

  return (
    <div className="min-shell">
      <div className="ambient-aura aura-a" aria-hidden="true" />
      <div className="ambient-aura aura-b" aria-hidden="true" />

      {sidebarOpen && <div className="scrim" onClick={() => setSidebarOpen(false)} />}

      {/* Collapsible Minimal History Drawer */}
      <aside className={`sidebar-drawer ${sidebarOpen ? "open" : ""}`} aria-label="History">
        <div className="brand-row">
          <span className="hero-brand">J A R V I S</span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar"
          >
            <X size={16} />
          </button>
        </div>

        <button type="button" className="pill-solid new-chat-pill" onClick={() => openConvo(null)}>
          <Plus size={15} /> New Chat
        </button>

        <div className="search-box">
          <Search size={14} />
          <input
            placeholder="Search history..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Search conversations"
          />
        </div>

        <nav className="convo-nav" aria-label="Conversation history">
          {filteredItems.map((c) => (
            <div key={c._id} className={`convo-row ${c._id === id ? "on" : ""}`}>
              {editingTitleId === c._id ? (
                <form
                  className="rename-form"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (editingTitleVal.trim()) {
                      const nextTitle = editingTitleVal.trim();
                      if (user?._id) patchLocalChat(user._id, c._id, { title: nextTitle });
                      await fetch("/api/conversations", {
                        method: "PATCH",
                        headers: { "content-type": "application/json" },
                        body: JSON.stringify({ id: c._id, title: nextTitle }),
                      });
                      await loadAll();
                    }
                    setEditingTitleId(null);
                  }}
                >
                  <input
                    autoFocus
                    value={editingTitleVal}
                    onChange={(e) => setEditingTitleVal(e.target.value)}
                    onBlur={() => setEditingTitleId(null)}
                  />
                </form>
              ) : (
                <>
                  <button
                    type="button"
                    className="convo-title"
                    onClick={() => openConvo(c._id)}
                    title={c.title}
                  >
                    {c.pinned && <Pin size={11} className="violet" />}
                    <span>{c.title}</span>
                  </button>
                  <div className="convo-actions">
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="Pin conversation"
                      onClick={async () => {
                        if (user?._id) patchLocalChat(user._id, c._id, { pinned: !c.pinned });
                        await fetch("/api/conversations", {
                          method: "PATCH",
                          headers: { "content-type": "application/json" },
                          body: JSON.stringify({ id: c._id, pinned: !c.pinned }),
                        });
                        await loadAll();
                      }}
                    >
                      <Pin size={12} className={c.pinned ? "violet" : ""} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="Rename conversation"
                      onClick={() => {
                        setEditingTitleId(c._id);
                        setEditingTitleVal(c.title);
                      }}
                    >
                      <Edit3 size={12} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Delete ${c.title}`}
                      onClick={async () => {
                        if (busy) return;
                        if (user?._id) deleteLocalChat(user._id, c._id);
                        await fetch(`/api/conversations?id=${c._id}`, { method: "DELETE" });
                        if (c._id === id) await openConvo(null);
                        await loadAll();
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
          {filteredItems.length === 0 && (
            <p className="empty-mini" style={{ padding: "12px 6px" }}>
              No conversations yet.
            </p>
          )}
        </nav>

        <div className="sidebar-footer">
          <div className="usage-meter">
            <div className="usage-row">
              <span>
                {dbInfo.engine === "mongodb"
                  ? "MongoDB"
                  : dbInfo.engine === "upstash-redis"
                  ? "Upstash Cloud"
                  : "Local Vault"}
              </span>
              <span>
                {usage.used} / {usage.limit} today
              </span>
            </div>
            <div className="usage-track">
              <div
                className="usage-fill"
                style={{ width: `${Math.min(100, (usage.used / Math.max(1, usage.limit)) * 100)}%` }}
              />
            </div>
          </div>

          <div className="user-card">
            <div className="user-meta">
              <strong>{user?.name || "Commander"}</strong>
              <small>{user?.email}</small>
            </div>
            <button
              type="button"
              className="icon-btn"
              title="Sign out"
              aria-label="Sign out"
              onClick={async () => {
                await fetch("/api/auth", { method: "DELETE" });
                location.reload();
              }}
            >
              <LogOut size={15} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Minimal Canvas */}
      <main className="main-canvas">
        <header className="min-topbar">
          <div className="top-left">
            <button
              type="button"
              className="icon-btn"
              onClick={() => setSidebarOpen(true)}
              title="History (Ctrl+B)"
              aria-label="Open history"
            >
              <PanelLeft size={17} />
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={() => openConvo(null)}
              title="New Chat"
              aria-label="New Chat"
            >
              <Plus size={17} />
            </button>

            <select
              aria-label="AI Model"
              className="model-pill"
              value={model}
              onChange={(e) => setModel(e.target.value)}
            >
              {allModelOptions.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>

            {!puterSignedIn && (
              <button
                type="button"
                className="subtle-key-pill"
                onClick={() => void handleConnectPuter()}
                title="Activate Free GPT, Claude, Gemini, DeepSeek & Grok models (0 API keys)"
              >
                <Sparkles size={12} /> <span className="hide-sm">Unlock All-AI</span>
              </button>
            )}
          </div>

          <div className="top-right">
            {activeTimersCount > 0 && (
              <button
                type="button"
                className="min-timer-pill"
                onClick={() => {
                  setDrawerTab("timers");
                  setDrawerOpen(true);
                }}
              >
                <TimerIcon size={13} />
                <span>{formatDuration(timers.find((t) => !t.completed)?.remainingSeconds ?? 0)}</span>
              </button>
            )}

            <button
              type="button"
              className={`min-pill-btn ${hudMode === "immersive" ? "on" : ""}`}
              onClick={() => setHudMode((m) => (m === "immersive" ? "split" : "immersive"))}
              title="Toggle full 3D Voice Stage"
            >
              <Box size={14} />
              <span className="hide-sm">{hudMode === "immersive" ? "Chat" : "3D Stage"}</span>
            </button>

            <button
              type="button"
              className={`min-pill-btn ${voiceSettings.wakeWordEnabled ? "on" : ""}`}
              onClick={() => {
                const next = !voiceSettings.wakeWordEnabled;
                void saveSettingsPatch({ voice: { wakeWordEnabled: next } });
              }}
              title='Toggle "Hey Jarvis" wake word listening'
            >
              <Radio size={14} />
              <span className="hide-sm">{voiceSettings.wakeWordEnabled ? "Wake On" : "Wake"}</span>
            </button>

            <button
              type="button"
              className={`icon-btn ${voiceSettings.autoSpeak ? "" : "muted-icon"}`}
              onClick={() => {
                if (voice.isSpeaking) voice.stopSpeaking();
                void saveSettingsPatch({ voice: { autoSpeak: !voiceSettings.autoSpeak } });
              }}
              title={voiceSettings.autoSpeak ? "Mute spoken replies" : "Enable spoken replies"}
              aria-label="Toggle voice output"
            >
              {voiceSettings.autoSpeak ? <Volume2 size={16} /> : <VolumeX size={16} />}
            </button>

            {id && (
              <a
                className="icon-btn"
                href={`/api/conversations?id=${id}&format=markdown`}
                title="Export Markdown"
                aria-label="Export conversation"
              >
                <Download size={16} />
              </a>
            )}

            <button
              type="button"
              className={`icon-btn ${drawerOpen ? "active-icon" : ""}`}
              onClick={() => setDrawerOpen((v) => !v)}
              title="Workspace & Commands"
              aria-label="Toggle Command Center"
            >
              <LayoutGrid size={16} />
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={() => setSettingsOpen(true)}
              title="Settings"
              aria-label="Open Settings"
            >
              <Settings size={16} />
            </button>
          </div>
        </header>

        <div className="workspace-body">
          {/* Smart Adaptive Stage */}
          <div className="center-column">
            {hudMode === "immersive" || isHeroEmpty ? (
              <section className="hero-core-stage">
                <div className="hero-watermark-sm" aria-hidden="true">
                  JARVIS
                </div>
                <JarvisCore3D
                  state={coreState}
                  audioLevel={voice.audioLevel}
                  size="lg"
                  onPulseClick={voice.toggleMic}
                />

                <div className="core-status-row">
                  <span className={`dot-state state-${coreState}`} />
                  <span>{stateLabel}</span>
                </div>

                {(voice.voiceMode === "listening" || voice.isSpeaking) && (
                  <div className="spectrum-bars minimal" aria-hidden="true">
                    {voice.spectrum.map((v, idx) => (
                      <span
                        key={idx}
                        style={{
                          height: `${Math.round(5 + v * 22)}px`,
                          opacity: 0.35 + v * 0.65,
                        }}
                      />
                    ))}
                  </div>
                )}

                {voice.interimTranscript && (
                  <p className="live-caption">&ldquo;{voice.interimTranscript}&rdquo;</p>
                )}

                {hudMode === "immersive" && lastAssistantMsg && (
                  <div className="immersive-glass-reply">
                    <MarkdownView content={lastAssistantMsg.content} />
                  </div>
                )}

                {hudMode === "immersive" && (
                  <div className="immersive-controls">
                    <button
                      type="button"
                      className={`pill-solid ${voice.voiceMode === "listening" ? "listening-pill" : ""}`}
                      onClick={voice.toggleMic}
                    >
                      {voice.voiceMode === "listening" ? <MicOff size={15} /> : <Mic size={15} />}
                      <span>{voice.voiceMode === "listening" ? "Stop Listening" : "Speak Command"}</span>
                    </button>
                    {voice.isSpeaking && (
                      <button type="button" className="pill-ghost" onClick={voice.stopSpeaking}>
                        <Square size={13} /> Stop Voice
                      </button>
                    )}
                  </div>
                )}

                {isHeroEmpty && (
                  <div className="minimal-prompts">
                    {QUICK_PROMPTS.map((q) => (
                      <button key={q} type="button" onClick={() => void handleCommandOrChat(q, false)}>
                        {q}
                      </button>
                    ))}
                  </div>
                )}
              </section>
            ) : (
              <>
                {/* Compact Ambient 3D Presence Bar during Active Chat */}
                {hudMode !== "compact" && (
                  <div className="ambient-presence">
                    <JarvisCore3D
                      state={coreState}
                      audioLevel={voice.audioLevel}
                      size="sm"
                      onPulseClick={voice.toggleMic}
                    />
                    <span className="presence-label">{stateLabel}</span>
                    {voice.isSpeaking && (
                      <button type="button" className="presence-stop" onClick={voice.stopSpeaking}>
                        Stop
                      </button>
                    )}
                  </div>
                )}

                <div className="chat-scroll" ref={logRef}>
                  <div className="chat-editorial">
                    {msgs.map((m, idx) => (
                      <article key={m.id || idx} className={`ed-msg ed-${m.role}`}>
                        {m.role === "user" ? (
                          <div className="ed-user-pill">{m.content}</div>
                        ) : (
                          <div className="ed-assistant-wrap">
                            {m.tools && m.tools.length > 0 && (
                              <div className="tool-cards-wrap">
                                {m.tools.map((t) => (
                                  <ToolResultCard key={t.id} tool={t} />
                                ))}
                              </div>
                            )}

                            <MarkdownView
                              content={m.content || (busy && idx === msgs.length - 1 ? "..." : "")}
                            />

                            <div className="ed-meta-bar">
                              <span className="meta-tag">
                                {m.model}
                                {m.latencyMs !== undefined
                                  ? ` · ${(m.latencyMs / 1000).toFixed(1)}s`
                                  : ""}
                              </span>
                              <div className="ed-actions">
                                <button
                                  type="button"
                                  className="icon-btn"
                                  title="Copy"
                                  aria-label="Copy message"
                                  onClick={async () => {
                                    await navigator.clipboard.writeText(m.content).catch(() => {});
                                    setCopiedIdx(idx);
                                    setTimeout(() => setCopiedIdx(null), 1500);
                                  }}
                                >
                                  {copiedIdx === idx ? <Check size={13} /> : <Copy size={13} />}
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  title="Read aloud"
                                  aria-label="Read message aloud"
                                  onClick={() => voice.speak(m.content, true)}
                                >
                                  <Volume2 size={13} />
                                </button>
                                {!busy && idx > 0 && msgs[idx - 1]?.role === "user" && (
                                  <button
                                    type="button"
                                    className="icon-btn"
                                    title="Regenerate response"
                                    aria-label="Regenerate response"
                                    onClick={() =>
                                      void sendPrompt(msgs[idx - 1].content, { trimToIndex: idx - 1 })
                                    }
                                  >
                                    <RefreshCw size={13} />
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                </div>
              </>
            )}

            {/* Status / Voice Transcript Hint */}
            {(error || voice.voiceError || (statusBanner && !isHeroEmpty)) && (
              <div className="min-status">
                {error || voice.voiceError ? (
                  <span className="status-err" role="alert">
                    {error || voice.voiceError}
                  </span>
                ) : (
                  <span className="status-info">{statusBanner}</span>
                )}
              </div>
            )}

            {/* Minimal Floating Pill Composer */}
            <div className="floating-composer-wrap">
              <div className="pill-composer">
                <button
                  type="button"
                  className={`composer-mic ${
                    voice.voiceMode === "listening"
                      ? "listening"
                      : voice.voiceMode === "wake"
                      ? "wake"
                      : ""
                  }`}
                  onClick={voice.toggleMic}
                  title="Voice Command (Ctrl+Space)"
                  aria-label="Toggle voice input"
                >
                  {voice.voiceMode === "listening" ? <MicOff size={17} /> : <Mic size={17} />}
                </button>

                {!voice.speechSupported && voice.micSupported && (
                  <button
                    type="button"
                    className={`composer-mic ${voice.recordingWhisper ? "listening" : ""}`}
                    onClick={voice.toggleWhisperRecord}
                    title="Record audio (Whisper)"
                    aria-label="Record audio"
                  >
                    <Radio size={16} />
                  </button>
                )}

                <textarea
                  ref={textareaRef}
                  aria-label="Message JARVIS"
                  placeholder="Ask anything or speak a voice command..."
                  rows={1}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void handleCommandOrChat(draft, false);
                    }
                  }}
                />

                {busy ? (
                  <button
                    type="button"
                    className="composer-send stop"
                    onClick={() => abortRef.current?.abort()}
                    aria-label="Stop generation"
                  >
                    <Square size={14} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="composer-send"
                    disabled={!draft.trim()}
                    onClick={() => void handleCommandOrChat(draft, false)}
                    aria-label="Send message"
                  >
                    <ArrowUp size={16} />
                  </button>
                )}
              </div>
            </div>
          </div>

          <CommandDrawer
            open={drawerOpen}
            tab={drawerTab}
            onTabChange={setDrawerTab}
            onClose={() => setDrawerOpen(false)}
            onRunPhrase={(phrase) => void handleCommandOrChat(phrase, false)}
            timers={timers}
            onAddTimer={addTimer}
            onToggleTimer={toggleTimer}
            onRemoveTimer={removeTimer}
            notes={notes}
            tasks={tasks}
            memories={memories}
            onRefreshWorkspace={refreshWorkspace}
            dbInfo={dbInfo}
            usage={usage}
            activeModel={model}
          />
        </div>
      </main>

      {settings && user && (
        <SettingsModal
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          settings={settings}
          freeModels={allModelOptions}
          puterSignedIn={puterSignedIn}
          onConnectPuter={handleConnectPuter}
          user={user}
          voices={voice.voices}
          onSave={saveSettingsPatch}
          onTestVoice={() =>
            voice.speak(
              `JARVIS voice systems calibrated and ready, ${user.name}.`,
              true
            )
          }
        />
      )}
    </div>
  );
}
