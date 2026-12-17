"use client";
import {
  Calculator,
  CheckCircle2,
  CloudSun,
  Cpu,
  ExternalLink,
  Globe,
  ListTodo,
  Sparkles,
  StickyNote,
  Timer,
} from "lucide-react";
import type { ToolTrace } from "@/lib/types";

export function ToolResultCard({ tool }: { tool: ToolTrace }) {
  const data = (tool.data ?? {}) as Record<string, unknown>;
  const kind = String(data.kind ?? "");

  if (kind === "weather" && tool.status === "done") {
    const daily = (data.daily as { date: string; condition: string; minC: number; maxC: number }[]) ?? [];
    return (
      <div className="tool-card weather-card">
        <div className="tool-card-head">
          <span className="tool-badge">
            <CloudSun size={14} /> LIVE WEATHER
          </span>
          <span className="tool-sub">
            {String(data.city)}
            {data.country ? `, ${String(data.country)}` : ""}
          </span>
        </div>
        <div className="weather-main">
          <div>
            <div className="weather-temp">{String(data.temperatureC)}°C</div>
            <div className="weather-cond">
              {String(data.condition)} • Feels like {String(data.feelsLikeC)}°C
            </div>
          </div>
          <div className="weather-stats">
            <span>Humidity: {String(data.humidity)}%</span>
            <span>Wind: {String(data.windKmh)} km/h</span>
            <span>{String(data.temperatureF)}°F</span>
          </div>
        </div>
        {daily.length > 0 && (
          <div className="weather-days">
            {daily.map((d) => (
              <div key={d.date} className="weather-day">
                <span>{d.date.slice(5)}</span>
                <span>{d.condition}</span>
                <strong>
                  {d.minC}° / {d.maxC}°
                </strong>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (kind === "knowledge" && tool.status === "done") {
    return (
      <div className="tool-card">
        <div className="tool-card-head">
          <span className="tool-badge">
            <Globe size={14} /> {String(data.source ?? "KNOWLEDGE")}
          </span>
          {Boolean(data.url) && (
            <a href={String(data.url)} target="_blank" rel="noopener noreferrer" className="tool-link">
              Open source <ExternalLink size={12} />
            </a>
          )}
        </div>
        <div className="tool-title">{String(data.title)}</div>
        <p className="tool-desc">{String(data.summary ?? "").slice(0, 260)}...</p>
      </div>
    );
  }

  if (kind === "math" && tool.status === "done") {
    return (
      <div className="tool-card compact">
        <div className="tool-card-head">
          <span className="tool-badge">
            <Calculator size={14} /> COMPUTATION
          </span>
          {Boolean(data.note) && <span className="tool-sub">{String(data.note)}</span>}
        </div>
        <div className="math-row">
          <span className="math-expr">{String(data.expression)} =</span>
          <strong className="math-ans">{String(data.result)}</strong>
        </div>
      </div>
    );
  }

  if (kind === "link" && tool.status === "done") {
    return (
      <div className="tool-pill-card">
        <ExternalLink size={14} />
        <span>{tool.summary}</span>
        <a href={String(data.url)} target="_blank" rel="noopener noreferrer" className="pill-action">
          Open <ExternalLink size={12} />
        </a>
      </div>
    );
  }

  if (kind === "system") {
    return (
      <div className="tool-card compact">
        <div className="tool-card-head">
          <span className="tool-badge">
            <Cpu size={14} /> SYSTEM TELEMETRY
          </span>
          <span className="tool-sub">{String(data.engine)}</span>
        </div>
        <div className="sys-grid">
          <span>Notes: {String(data.notesCount ?? 0)}</span>
          <span>Open Tasks: {String(data.tasksOpen ?? 0)}</span>
          <span>Memories: {String(data.memoriesCount ?? 0)}</span>
        </div>
      </div>
    );
  }

  const icon =
    kind === "timer" ? (
      <Timer size={14} />
    ) : kind === "note" ? (
      <StickyNote size={14} />
    ) : kind === "task" ? (
      <ListTodo size={14} />
    ) : kind === "memory" ? (
      <Sparkles size={14} />
    ) : (
      <CheckCircle2 size={14} />
    );

  return (
    <div className={`tool-pill-card ${tool.status === "error" ? "is-error" : ""}`}>
      {icon}
      <span>{tool.summary}</span>
    </div>
  );
}
