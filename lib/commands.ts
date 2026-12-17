export type VoiceCommandMatch =
  | { kind: "new_chat" }
  | { kind: "open_settings" }
  | { kind: "close_settings" }
  | { kind: "toggle_hud"; mode?: "split" | "immersive" | "compact" }
  | { kind: "open_drawer"; tab?: "commands" | "timers" | "workspace" | "telemetry" }
  | { kind: "mute" }
  | { kind: "unmute" }
  | { kind: "sleep" }
  | { kind: "repeat_last" }
  | { kind: "copy_last" }
  | { kind: "set_timer"; rawDuration: string }
  | { kind: "cancel_timer" }
  | { kind: "weather"; location: string }
  | { kind: "time"; city?: string }
  | { kind: "calculate"; expression: string }
  | { kind: "add_note"; content: string }
  | { kind: "add_task"; title: string }
  | { kind: "complete_task"; title: string }
  | { kind: "remember"; fact: string }
  | { kind: "open_site"; url: string; label: string }
  | { kind: "search_web"; engine: "google" | "youtube" | "github"; query: string }
  | { kind: "search_wiki"; query: string }
  | { kind: "switch_model"; query: string }
  | { kind: "system_status" };

const KNOWN_SITES: Record<string, { url: string; label: string }> = {
  youtube: { url: "https://www.youtube.com", label: "YouTube" },
  google: { url: "https://www.google.com", label: "Google" },
  github: { url: "https://github.com", label: "GitHub" },
  gmail: { url: "https://mail.google.com", label: "Gmail" },
  wikipedia: { url: "https://en.wikipedia.org", label: "Wikipedia" },
  reddit: { url: "https://www.reddit.com", label: "Reddit" },
  spotify: { url: "https://open.spotify.com", label: "Spotify" },
  calendar: { url: "https://calendar.google.com", label: "Google Calendar" },
  drive: { url: "https://drive.google.com", label: "Google Drive" },
  maps: { url: "https://maps.google.com", label: "Google Maps" },
  vercel: { url: "https://vercel.com", label: "Vercel" },
  x: { url: "https://x.com", label: "X" },
  twitter: { url: "https://x.com", label: "X" },
  linkedin: { url: "https://www.linkedin.com", label: "LinkedIn" },
};

export function stripWakeWord(input: string): {
  woken: boolean;
  bareWakeOnly: boolean;
  command: string;
} {
  const trimmed = input.trim();
  const re =
    /^(?:(?:hey|hi|ok|okay|yo|hello)[\s,]+)?(?:jarvis|jervis|jarves|jarvas|jarviz)\b[\s,.:!?-]*(.*)$/i;
  const match = trimmed.match(re);
  if (!match) {
    return { woken: false, bareWakeOnly: false, command: trimmed };
  }
  const rest = (match[1] ?? "").trim();
  return {
    woken: true,
    bareWakeOnly: rest.length === 0,
    command: rest,
  };
}

export function matchVoiceCommand(rawInput: string): VoiceCommandMatch | null {
  const text = rawInput.trim().replace(/[.!?]+$/, "").trim();
  if (!text) return null;
  const lower = text.toLowerCase();

  // UI & Voice lifecycle commands
  if (/^(new chat|start( a)? new chat|clear chat|clear screen|reset conversation)$/.test(lower)) {
    return { kind: "new_chat" };
  }
  if (/^(open|show) settings$|^settings$|^configure (api|models?|providers?)$/.test(lower)) {
    return { kind: "open_settings" };
  }
  if (/^(close|hide|exit) settings$/.test(lower)) {
    return { kind: "close_settings" };
  }
  if (/^(?:switch\s+to\s+)?(?:immersive|hologram|full\s*3d)\s*mode$|^open 3d( view| mode| core)?$/.test(lower)) {
    return { kind: "toggle_hud", mode: "immersive" };
  }
  if (/^(?:switch\s+to\s+)?(?:split|standard|normal)\s*mode$/.test(lower)) {
    return { kind: "toggle_hud", mode: "split" };
  }
  if (/^(?:switch\s+to\s+)?(?:compact|minimal)\s*mode$/.test(lower)) {
    return { kind: "toggle_hud", mode: "compact" };
  }
  if (/^(toggle|switch)(?:\s+to)?\s*(3d|hud|hologram)(\s*mode)?$/.test(lower)) {
    return { kind: "toggle_hud" };
  }
  if (/^(show|open)\s*(voice\s*)?commands$|^command center$/.test(lower)) {
    return { kind: "open_drawer", tab: "commands" };
  }
  if (/^(show|open)\s*(my\s*)?(notes|tasks|todo|to-do|workspace)$/.test(lower)) {
    return { kind: "open_drawer", tab: "workspace" };
  }
  if (/^(show|open)\s*(my\s*)?(timers?|alarms?)$/.test(lower)) {
    return { kind: "open_drawer", tab: "timers" };
  }
  if (/^(show|open)\s*(my\s*)?(memory|memories|telemetry)$/.test(lower)) {
    return { kind: "open_drawer", tab: "telemetry" };
  }
  if (/^(mute|stop talking|stop speaking|be quiet|quiet|silence|shut up)$/.test(lower)) {
    return { kind: "mute" };
  }
  if (/^(unmute|speak responses|enable voice|turn on voice)$/.test(lower)) {
    return { kind: "unmute" };
  }
  if (/^(go to sleep|stop listening|sleep mode|standby|stand down)$/.test(lower)) {
    return { kind: "sleep" };
  }
  if (/^(repeat( that| last( response)?)?|read that again|say that again)$/.test(lower)) {
    return { kind: "repeat_last" };
  }
  if (/^(copy( that| last( response)?)?)$/.test(lower)) {
    return { kind: "copy_last" };
  }

  // System diagnostics
  if (/^(system status|status report|diagnostics|health check|jarvis status)$/.test(lower)) {
    return { kind: "system_status" };
  }

  // Timers
  if (/^(cancel|stop|clear|delete)\s*(all\s*)?(the\s*)?timers?$/.test(lower)) {
    return { kind: "cancel_timer" };
  }
  const timerMatch = text.match(
    /^(?:set|start|create)\s+(?:a\s+)?timer\s+(?:for\s+)?(.+)$|^timer\s+(?:for\s+)?(.+)$|^remind me in\s+(.+)$/i
  );
  if (timerMatch) {
    const rawDuration = (timerMatch[1] ?? timerMatch[2] ?? timerMatch[3] ?? "").trim();
    if (/\d/.test(rawDuration)) return { kind: "set_timer", rawDuration };
  }

  // Weather
  const wxMatch = text.match(
    /^(?:what(?:'s| is)\s+the\s+)?weather(?:\s+(?:like\s+)?(?:in|for|at)\s+(.+))?$|^(?:weather\s+)?forecast\s+(?:in|for)\s+(.+)$/i
  );
  if (wxMatch) {
    return { kind: "weather", location: (wxMatch[1] ?? wxMatch[2] ?? "New York").trim() };
  }

  // Time & Date
  const timeCityMatch = text.match(
    /^(?:what(?:'s| is)\s+the\s+)?time\s+(?:in|at)\s+(.+)$/i
  );
  if (timeCityMatch) {
    return { kind: "time", city: timeCityMatch[1].trim() };
  }
  if (
    /^(what('s| is) (the )?(current )?time|time now|what('s| is) (today'?s )?date|what day is it|today'?s date)$/.test(
      lower
    )
  ) {
    return { kind: "time" };
  }

  // Notes, Tasks & Memory
  const noteMatch = text.match(/^(?:take a note|save a note|add note|note that)[:\s]+(.+)$/i);
  if (noteMatch) return { kind: "add_note", content: noteMatch[1].trim() };

  const taskMatch = text.match(/^(?:add(?: a)? task|create(?: a)? task|new task|todo)[:\s]+(.+)$/i);
  if (taskMatch) return { kind: "add_task", title: taskMatch[1].trim() };

  const doneMatch = text.match(/^(?:complete|finish|check off)\s+task[:\s]+(.+)$/i);
  if (doneMatch) return { kind: "complete_task", title: doneMatch[1].trim() };

  const remMatch = text.match(/^remember(?:\s+that)?[:\s]+(.+)$/i);
  if (remMatch) return { kind: "remember", fact: remMatch[1].trim() };

  // Model switching
  const modelMatch = text.match(/^(?:switch|change)\s+model\s+(?:to\s+)?(.+)$|^use\s+model\s+(.+)$/i);
  if (modelMatch) {
    return { kind: "switch_model", query: (modelMatch[1] ?? modelMatch[2] ?? "").trim() };
  }

  // Web searches & site launches
  const googleMatch = text.match(/^(?:search\s+google\s+for|google\s+search|google)\s+(.+)$/i);
  if (googleMatch) return { kind: "search_web", engine: "google", query: googleMatch[1].trim() };

  const ytMatch = text.match(/^(?:search\s+youtube\s+for|youtube\s+search)\s+(.+)$/i);
  if (ytMatch) return { kind: "search_web", engine: "youtube", query: ytMatch[1].trim() };

  const ghMatch = text.match(/^(?:search\s+github\s+for|github\s+search)\s+(.+)$/i);
  if (ghMatch) return { kind: "search_web", engine: "github", query: ghMatch[1].trim() };

  const wikiMatch = text.match(/^(?:search\s+wikipedia\s+for|wikipedia)\s+(.+)$/i);
  if (wikiMatch) return { kind: "search_wiki", query: wikiMatch[1].trim() };

  const openMatch = text.match(/^(?:open|launch|go to)\s+(.+)$/i);
  if (openMatch) {
    const target = openMatch[1].trim().toLowerCase();
    if (KNOWN_SITES[target]) {
      return { kind: "open_site", ...KNOWN_SITES[target] };
    }
    if (/^[a-z0-9-]+(\.[a-z]{2,})+(\/.*)?$/i.test(target)) {
      return { kind: "open_site", url: `https://${target}`, label: target };
    }
  }

  // Pure math or unit/currency conversions
  const calcPrefix = text.match(/^(?:calculate|compute|convert)\s+(.+)$/i);
  if (calcPrefix) {
    return { kind: "calculate", expression: calcPrefix[1].trim() };
  }
  if (/^\d[\d\s.,+\-*/^()%]*[+\-*/^%][\d\s.,+\-*/^()%]*\d$/.test(text)) {
    return { kind: "calculate", expression: text };
  }
  if (/^\d+(?:\.\d+)?\s*(?:%|percent)\s+of\s+\d+(?:\.\d+)?$/i.test(text)) {
    return { kind: "calculate", expression: text };
  }
  if (/^-?\d+(?:\.\d+)?\s*°?\s*[a-z]{1,10}\s+(?:to|in|into)\s+°?\s*[a-z]{1,10}$/i.test(text)) {
    return { kind: "calculate", expression: text };
  }

  return null;
}

export function parseTimerDuration(text: string): { seconds: number; label: string } | null {
  const lower = text.toLowerCase();
  let total = 0;
  const regex = /(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(lower)) !== null) {
    const n = Number(match[1]);
    const unit = match[2];
    if (unit.startsWith("h")) total += n * 3600;
    else if (unit.startsWith("m")) total += n * 60;
    else total += n;
  }
  total = Math.round(total);
  if (total <= 0) return null;

  const labelMatch = text.match(/(?:for|named|called|label(?:ed)?)\s+([a-zA-Z0-9 _-]{2,40})$/i);
  let label = labelMatch ? labelMatch[1].trim() : "JARVIS Timer";
  if (/^\d+\s*(hours?|hrs?|minutes?|mins?|seconds?|secs?|h|m|s)/i.test(label)) {
    label = "JARVIS Timer";
  }
  return { seconds: Math.min(total, 86400), label };
}

export function formatDuration(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${m}m ${rem}s`;
  if (m > 0) return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
  return `${rem}s`;
}

export const VOICE_COMMAND_EXAMPLES = [
  { category: "Voice & HUD", phrases: ["Hey Jarvis, go to sleep", "Switch to 3D mode", "New chat", "Mute / Unmute", "Repeat that"] },
  { category: "Timers & Utilities", phrases: ["Set a timer for 5 minutes for coffee", "Cancel timer", "What's the weather in Mumbai?", "Calculate 18% of 4250", "Convert 100 USD to INR"] },
  { category: "Notes, Tasks & Memory", phrases: ["Add task deploy Jarvis live", "Take a note: meeting at 4 PM", "Remember that I prefer TypeScript", "Show my tasks"] },
  { category: "Web & Knowledge", phrases: ["Open YouTube", "Search Google for Next.js 15", "Search Wikipedia for quantum computing", "System status"] },
];
