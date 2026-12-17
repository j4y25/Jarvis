"use client";
import { useState } from "react";
import {
  Activity,
  Brain,
  Check,
  CheckSquare,
  Mic,
  Pause,
  Play,
  Plus,
  Square,
  StickyNote,
  Timer,
  Trash2,
  X,
} from "lucide-react";
import { VOICE_COMMAND_EXAMPLES } from "@/lib/commands";
import type { MemoryItem, NoteItem, TaskItem, TimerItem } from "@/lib/types";

export type DrawerTab = "commands" | "timers" | "workspace" | "telemetry";

function formatClock(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) {
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function CommandDrawer({
  open,
  tab,
  onTabChange,
  onClose,
  onRunPhrase,
  timers,
  onAddTimer,
  onToggleTimer,
  onRemoveTimer,
  notes,
  tasks,
  memories,
  onRefreshWorkspace,
  dbInfo,
  usage,
  activeModel,
}: {
  open: boolean;
  tab: DrawerTab;
  onTabChange: (t: DrawerTab) => void;
  onClose: () => void;
  onRunPhrase: (phrase: string) => void;
  timers: TimerItem[];
  onAddTimer: (seconds: number, label: string) => void;
  onToggleTimer: (id: string) => void;
  onRemoveTimer: (id: string) => void;
  notes: NoteItem[];
  tasks: TaskItem[];
  memories: MemoryItem[];
  onRefreshWorkspace: () => Promise<void>;
  dbInfo: { engine: string; detail: string };
  usage: { used: number; limit: number };
  activeModel: string;
}) {
  const [newTask, setNewTask] = useState("");
  const [newNote, setNewNote] = useState("");
  const [newMemory, setNewMemory] = useState("");
  const [customMin, setCustomMin] = useState("5");
  const [customLabel, setCustomLabel] = useState("Focus Sprint");

  if (!open) return null;

  async function addWorkspaceItem(kind: "task" | "note" | "memory", payload: Record<string, unknown>) {
    await fetch("/api/workspace", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind, ...payload }),
    });
    await onRefreshWorkspace();
  }

  async function toggleTask(t: TaskItem) {
    await fetch("/api/workspace", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "task", id: t._id, completed: !t.completed }),
    });
    await onRefreshWorkspace();
  }

  async function deleteItem(kind: "note" | "task" | "memory", id: string) {
    await fetch(`/api/workspace?kind=${kind}&id=${id}`, { method: "DELETE" });
    await onRefreshWorkspace();
  }

  return (
    <aside className="hud-drawer" aria-label="JARVIS Command Center">
      <div className="drawer-head">
        <div>
          <h3>COMMAND CENTER</h3>
          <span className="drawer-sub">Voice, Timers, Workspace & Memory</span>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close drawer">
          <X size={16} />
        </button>
      </div>

      <div className="drawer-tabs" role="tablist">
        <button
          type="button"
          className={tab === "commands" ? "on" : ""}
          onClick={() => onTabChange("commands")}
        >
          <Mic size={14} /> Voice
        </button>
        <button
          type="button"
          className={tab === "timers" ? "on" : ""}
          onClick={() => onTabChange("timers")}
        >
          <Timer size={14} /> Timers {timers.length > 0 ? `(${timers.length})` : ""}
        </button>
        <button
          type="button"
          className={tab === "workspace" ? "on" : ""}
          onClick={() => onTabChange("workspace")}
        >
          <CheckSquare size={14} /> Tasks & Notes
        </button>
        <button
          type="button"
          className={tab === "telemetry" ? "on" : ""}
          onClick={() => onTabChange("telemetry")}
        >
          <Brain size={14} /> Memory
        </button>
      </div>

      <div className="drawer-body">
        {tab === "commands" && (
          <div className="drawer-section">
            <p className="hint-text">
              Click any phrase below to execute immediately, or speak it aloud with the microphone or{" "}
              <strong>&ldquo;Hey Jarvis&rdquo;</strong> wake word.
            </p>
            {VOICE_COMMAND_EXAMPLES.map((group) => (
              <div key={group.category} className="cmd-group">
                <h4>{group.category}</h4>
                <div className="cmd-chips">
                  {group.phrases.map((phrase) => (
                    <button
                      key={phrase}
                      type="button"
                      className="cmd-chip"
                      onClick={() => onRunPhrase(phrase.replace(/^Hey Jarvis,\s*/i, ""))}
                    >
                      {phrase}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === "timers" && (
          <div className="drawer-section">
            <div className="quick-timers">
              <button type="button" onClick={() => onAddTimer(60, "1m Quick Timer")}>
                + 1 min
              </button>
              <button type="button" onClick={() => onAddTimer(300, "5m Timer")}>
                + 5 min
              </button>
              <button type="button" onClick={() => onAddTimer(900, "15m Sprint")}>
                + 15 min
              </button>
              <button type="button" onClick={() => onAddTimer(1500, "25m Focus")}>
                + 25 min
              </button>
            </div>

            <form
              className="inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                const mins = Math.max(0.1, Number(customMin) || 1);
                onAddTimer(Math.round(mins * 60), customLabel.trim() || "Custom Timer");
              }}
            >
              <input
                type="number"
                step="0.5"
                min="0.1"
                value={customMin}
                onChange={(e) => setCustomMin(e.target.value)}
                aria-label="Minutes"
                className="timer-min-input"
              />
              <input
                value={customLabel}
                onChange={(e) => setCustomLabel(e.target.value)}
                placeholder="Label"
                aria-label="Timer label"
              />
              <button type="submit" className="primary small-btn">
                Start
              </button>
            </form>

            {timers.length === 0 ? (
              <p className="empty-mini">No active timers. Try saying &ldquo;Set a timer for 5 minutes&rdquo;.</p>
            ) : (
              <div className="timer-list">
                {timers.map((t) => (
                  <div key={t.id} className={`timer-card ${t.completed ? "done" : ""}`}>
                    <div>
                      <div className="timer-clock">{formatClock(t.remainingSeconds)}</div>
                      <div className="timer-lbl">
                        {t.label} {t.completed ? "• COMPLETE" : t.paused ? "• PAUSED" : ""}
                      </div>
                    </div>
                    <div className="timer-actions">
                      {!t.completed && (
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => onToggleTimer(t.id)}
                          aria-label={t.paused ? "Resume timer" : "Pause timer"}
                        >
                          {t.paused ? <Play size={14} /> : <Pause size={14} />}
                        </button>
                      )}
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => onRemoveTimer(t.id)}
                        aria-label="Delete timer"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "workspace" && (
          <div className="drawer-section">
            <h4>
              <CheckSquare size={14} /> Tasks ({tasks.filter((t) => !t.completed).length} open)
            </h4>
            <form
              className="inline-form"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newTask.trim()) return;
                const title = newTask.trim();
                setNewTask("");
                await addWorkspaceItem("task", { title, priority: "normal" });
              }}
            >
              <input
                value={newTask}
                onChange={(e) => setNewTask(e.target.value)}
                placeholder="Add task..."
                aria-label="Add task"
              />
              <button type="submit" className="primary small-btn" aria-label="Create task">
                <Plus size={14} />
              </button>
            </form>
            <div className="ws-list">
              {tasks.map((t) => (
                <div key={t._id} className={`ws-item ${t.completed ? "is-done" : ""}`}>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => toggleTask(t)}
                    aria-label="Toggle task"
                  >
                    {t.completed ? <Check size={14} className="cyan" /> : <Square size={14} />}
                  </button>
                  <span className="ws-text">{t.title}</span>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => deleteItem("task", t._id)}
                    aria-label="Delete task"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
              {tasks.length === 0 && <p className="empty-mini">No tasks yet.</p>}
            </div>

            <h4 style={{ marginTop: 18 }}>
              <StickyNote size={14} /> Notes ({notes.length})
            </h4>
            <form
              className="inline-form"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newNote.trim()) return;
                const content = newNote.trim();
                setNewNote("");
                await addWorkspaceItem("note", { content });
              }}
            >
              <input
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                placeholder="Quick note..."
                aria-label="Add note"
              />
              <button type="submit" className="primary small-btn" aria-label="Save note">
                <Plus size={14} />
              </button>
            </form>
            <div className="ws-list">
              {notes.map((n) => (
                <div key={n._id} className="ws-card">
                  <div className="ws-card-head">
                    <strong>{n.title}</strong>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => deleteItem("note", n._id)}
                      aria-label="Delete note"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                  <p>{n.content}</p>
                </div>
              ))}
              {notes.length === 0 && <p className="empty-mini">No notes yet.</p>}
            </div>
          </div>
        )}

        {tab === "telemetry" && (
          <div className="drawer-section">
            <h4>
              <Brain size={14} /> Persistent Operator Memories ({memories.length})
            </h4>
            <form
              className="inline-form"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newMemory.trim()) return;
                const fact = newMemory.trim();
                setNewMemory("");
                await addWorkspaceItem("memory", { fact });
              }}
            >
              <input
                value={newMemory}
                onChange={(e) => setNewMemory(e.target.value)}
                placeholder="Remember that..."
                aria-label="Add memory"
              />
              <button type="submit" className="primary small-btn" aria-label="Save memory">
                <Plus size={14} />
              </button>
            </form>
            <div className="ws-list">
              {memories.map((m) => (
                <div key={m._id} className="ws-item">
                  <span className="ws-text">{m.fact}</span>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => deleteItem("memory", m._id)}
                    aria-label="Delete memory"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
              {memories.length === 0 && (
                <p className="empty-mini">
                  Tell JARVIS &ldquo;Remember that I prefer concise Python code&rdquo; to build long-term memory.
                </p>
              )}
            </div>

            <div className="telemetry-box">
              <h4>
                <Activity size={14} /> Full-Stack Telemetry
              </h4>
              <div className="tele-row">
                <span>Storage Engine</span>
                <strong>{dbInfo.engine}</strong>
              </div>
              <div className="tele-row">
                <span>Active AI Model</span>
                <strong>{activeModel}</strong>
              </div>
              <div className="tele-row">
                <span>Daily Requests</span>
                <strong>
                  {usage.used} / {usage.limit}
                </strong>
              </div>
              <p className="hint-text" style={{ marginTop: 8 }}>
                {dbInfo.detail}
              </p>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
