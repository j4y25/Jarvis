import { db, dbStatus, makeId } from "./db";
import { formatDuration, parseTimerDuration } from "./commands";
import type { ClientAction, MemoryItem, NoteItem, TaskItem, ToolTrace } from "./types";

export { formatDuration, parseTimerDuration };

const WMO_CODES: Record<number, string> = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Foggy",
  48: "Depositing rime fog",
  51: "Light drizzle",
  53: "Moderate drizzle",
  55: "Dense drizzle",
  61: "Slight rain",
  63: "Moderate rain",
  65: "Heavy rain",
  71: "Slight snowfall",
  73: "Moderate snowfall",
  75: "Heavy snowfall",
  80: "Rain showers",
  81: "Moderate rain showers",
  82: "Violent rain showers",
  95: "Thunderstorm",
  96: "Thunderstorm with hail",
  99: "Severe thunderstorm with hail",
};

// --- Safe Recursive Descent Math Parser (no eval) ---
type Token = { type: "num"; value: number } | { type: "id"; value: string } | { type: "op"; value: string };

function tokenizeMath(raw: string): Token[] {
  const s = raw
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/−/g, "-")
    .replace(/\bplus\b/gi, "+")
    .replace(/\bminus\b/gi, "-")
    .replace(/\btimes\b|\bmultiplied by\b/gi, "*")
    .replace(/\bdivided by\b|\bover\b/gi, "/")
    .replace(/\bto the power of\b|\bpower\b/gi, "^")
    .replace(/(\d+(?:\.\d+)?)\s*%\s*of\s*/gi, "($1/100)*")
    .replace(/(\d+(?:\.\d+)?)\s*%/g, "($1/100)");

  const tokens: Token[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s|,/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let num = "";
      while (i < s.length && /[0-9.]/.test(s[i])) num += s[i++];
      const val = Number(num);
      if (!Number.isFinite(val)) throw new Error(`Invalid number: ${num}`);
      tokens.push({ type: "num", value: val });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let id = "";
      while (i < s.length && /[a-zA-Z0-9_]/.test(s[i])) id += s[i++];
      tokens.push({ type: "id", value: id.toLowerCase() });
      continue;
    }
    if ("+-*/^()%".includes(ch)) {
      tokens.push({ type: "op", value: ch });
      i++;
      continue;
    }
    throw new Error(`Unsupported character in math expression: ${ch}`);
  }
  return tokens;
}

export function evaluateMath(expr: string): number {
  const tokens = tokenizeMath(expr);
  if (!tokens.length) throw new Error("Empty expression");
  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpr(): number {
    let left = parseTerm();
    while (peek()?.type === "op" && (peek()!.value === "+" || peek()!.value === "-")) {
      const op = consume().value;
      const right = parseTerm();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parsePower();
    while (
      peek()?.type === "op" &&
      (peek()!.value === "*" || peek()!.value === "/" || peek()!.value === "%")
    ) {
      const op = consume().value;
      const right = parsePower();
      if (op === "*") left *= right;
      else if (op === "/") {
        if (right === 0) throw new Error("Division by zero");
        left /= right;
      } else {
        left %= right;
      }
    }
    return left;
  }

  function parsePower(): number {
    const base = parseUnary();
    if (peek()?.type === "op" && peek()!.value === "^") {
      consume();
      return Math.pow(base, parsePower());
    }
    return base;
  }

  function parseUnary(): number {
    if (peek()?.type === "op" && (peek()!.value === "-" || peek()!.value === "+")) {
      const op = consume().value;
      const val = parseUnary();
      return op === "-" ? -val : val;
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    const tok = peek();
    if (!tok) throw new Error("Unexpected end of expression");
    if (tok.type === "num") {
      consume();
      return tok.value;
    }
    if (tok.type === "op" && tok.value === "(") {
      consume();
      const val = parseExpr();
      const close = consume();
      if (!close || close.type !== "op" || close.value !== ")") {
        throw new Error("Missing closing parenthesis");
      }
      return val;
    }
    if (tok.type === "id") {
      consume();
      if (tok.value === "pi") return Math.PI;
      if (tok.value === "e") return Math.E;
      if (peek()?.type === "op" && peek()!.value === "(") {
        consume();
        const arg = parseExpr();
        const close = consume();
        if (!close || close.type !== "op" || close.value !== ")") {
          throw new Error("Missing closing parenthesis");
        }
        const fns: Record<string, (x: number) => number> = {
          sqrt: Math.sqrt,
          abs: Math.abs,
          round: Math.round,
          floor: Math.floor,
          ceil: Math.ceil,
          sin: Math.sin,
          cos: Math.cos,
          tan: Math.tan,
          log: Math.log10,
          ln: Math.log,
        };
        const fn = fns[tok.value];
        if (!fn) throw new Error(`Unknown function: ${tok.value}`);
        return fn(arg);
      }
      throw new Error(`Unknown identifier: ${tok.value}`);
    }
    throw new Error("Invalid math syntax");
  }

  const res = parseExpr();
  if (pos < tokens.length) throw new Error("Unexpected trailing tokens");
  if (!Number.isFinite(res)) throw new Error("Result is not finite");
  return Number(res.toPrecision(12));
}

const UNIT_FACTORS: Record<string, { group: string; factor: number; label: string }> = {
  km: { group: "len", factor: 1000, label: "km" },
  kilometer: { group: "len", factor: 1000, label: "km" },
  kilometers: { group: "len", factor: 1000, label: "km" },
  m: { group: "len", factor: 1, label: "m" },
  meter: { group: "len", factor: 1, label: "m" },
  meters: { group: "len", factor: 1, label: "m" },
  cm: { group: "len", factor: 0.01, label: "cm" },
  mm: { group: "len", factor: 0.001, label: "mm" },
  mi: { group: "len", factor: 1609.344, label: "miles" },
  mile: { group: "len", factor: 1609.344, label: "miles" },
  miles: { group: "len", factor: 1609.344, label: "miles" },
  ft: { group: "len", factor: 0.3048, label: "ft" },
  foot: { group: "len", factor: 0.3048, label: "ft" },
  feet: { group: "len", factor: 0.3048, label: "ft" },
  in: { group: "len", factor: 0.0254, label: "in" },
  inch: { group: "len", factor: 0.0254, label: "in" },
  inches: { group: "len", factor: 0.0254, label: "in" },
  kg: { group: "mass", factor: 1000, label: "kg" },
  kilogram: { group: "mass", factor: 1000, label: "kg" },
  kilograms: { group: "mass", factor: 1000, label: "kg" },
  g: { group: "mass", factor: 1, label: "g" },
  gram: { group: "mass", factor: 1, label: "g" },
  grams: { group: "mass", factor: 1, label: "g" },
  lb: { group: "mass", factor: 453.59237, label: "lbs" },
  lbs: { group: "mass", factor: 453.59237, label: "lbs" },
  pound: { group: "mass", factor: 453.59237, label: "lbs" },
  pounds: { group: "mass", factor: 453.59237, label: "lbs" },
  oz: { group: "mass", factor: 28.3495, label: "oz" },
  tb: { group: "data", factor: 1024 ** 4, label: "TB" },
  gb: { group: "data", factor: 1024 ** 3, label: "GB" },
  mb: { group: "data", factor: 1024 ** 2, label: "MB" },
  kb: { group: "data", factor: 1024, label: "KB" },
  b: { group: "data", factor: 1, label: "B" },
  hr: { group: "time", factor: 3600, label: "hours" },
  hrs: { group: "time", factor: 3600, label: "hours" },
  hour: { group: "time", factor: 3600, label: "hours" },
  hours: { group: "time", factor: 3600, label: "hours" },
  min: { group: "time", factor: 60, label: "minutes" },
  mins: { group: "time", factor: 60, label: "minutes" },
  minute: { group: "time", factor: 60, label: "minutes" },
  minutes: { group: "time", factor: 60, label: "minutes" },
  sec: { group: "time", factor: 1, label: "seconds" },
  secs: { group: "time", factor: 1, label: "seconds" },
  second: { group: "time", factor: 1, label: "seconds" },
  seconds: { group: "time", factor: 1, label: "seconds" },
};

let fxCache: { ts: number; rates: Record<string, number> } | null = null;

async function getFxRates(): Promise<Record<string, number>> {
  if (fxCache && Date.now() - fxCache.ts < 3600_000) return fxCache.rates;
  const res = await fetch("https://open.er-api.com/v6/latest/USD", {
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new Error("Currency feed unavailable");
  const json = (await res.json()) as { rates?: Record<string, number> };
  if (!json.rates) throw new Error("Invalid currency response");
  fxCache = { ts: Date.now(), rates: json.rates };
  return json.rates;
}

export async function safeCalculate(rawInput: string): Promise<{
  ok: boolean;
  expression: string;
  result: string;
  numericValue?: number;
  note?: string;
}> {
  const cleaned = rawInput
    .replace(/^(calculate|compute|what is|what's|convert)\s+/i, "")
    .replace(/\?+$/, "")
    .trim();

  // Temperature conversions
  const tempMatch = cleaned.match(
    /^(-?\d+(?:\.\d+)?)\s*°?\s*(c|celsius|f|fahrenheit|k|kelvin)\s+(?:to|in|into)\s+°?\s*(c|celsius|f|fahrenheit|k|kelvin)$/i
  );
  if (tempMatch) {
    const val = Number(tempMatch[1]);
    const from = tempMatch[2][0].toLowerCase();
    const to = tempMatch[3][0].toLowerCase();
    let c = val;
    if (from === "f") c = ((val - 32) * 5) / 9;
    else if (from === "k") c = val - 273.15;
    let out = c;
    if (to === "f") out = (c * 9) / 5 + 32;
    else if (to === "k") out = c + 273.15;
    const rounded = Number(out.toFixed(2));
    return {
      ok: true,
      expression: cleaned,
      result: `${rounded}°${to.toUpperCase()}`,
      numericValue: rounded,
      note: "Temperature conversion",
    };
  }

  // Unit & currency conversions
  const convMatch = cleaned.match(
    /^(-?\d+(?:\.\d+)?)\s*([a-zA-Z]+)\s+(?:to|in|into)\s+([a-zA-Z]+)$/i
  );
  if (convMatch) {
    const amount = Number(convMatch[1]);
    const fromKey = convMatch[2].toLowerCase();
    const toKey = convMatch[3].toLowerCase();
    const uFrom = UNIT_FACTORS[fromKey];
    const uTo = UNIT_FACTORS[toKey];
    if (uFrom && uTo && uFrom.group === uTo.group) {
      const val = Number(((amount * uFrom.factor) / uTo.factor).toPrecision(6));
      return {
        ok: true,
        expression: cleaned,
        result: `${val} ${uTo.label}`,
        numericValue: val,
        note: "Unit conversion",
      };
    }
    const fUpper = fromKey.toUpperCase();
    const tUpper = toKey.toUpperCase();
    if (fUpper.length === 3 && tUpper.length === 3) {
      try {
        const rates = await getFxRates();
        if (rates[fUpper] && rates[tUpper]) {
          const val = Number(((amount / rates[fUpper]) * rates[tUpper]).toFixed(2));
          return {
            ok: true,
            expression: cleaned,
            result: `${val.toLocaleString()} ${tUpper}`,
            numericValue: val,
            note: "Live exchange rate (open.er-api.com)",
          };
        }
      } catch {
        /* fall through */
      }
    }
  }

  try {
    const value = evaluateMath(cleaned);
    return {
      ok: true,
      expression: cleaned,
      result: value.toLocaleString(undefined, { maximumFractionDigits: 8 }),
      numericValue: value,
    };
  } catch (e) {
    return {
      ok: false,
      expression: cleaned,
      result: e instanceof Error ? e.message : "Could not evaluate expression",
    };
  }
}

// Timer helpers re-exported from ./commands

export type WeatherResult = {
  city: string;
  country: string;
  latitude: number;
  longitude: number;
  temperatureC: number;
  temperatureF: number;
  feelsLikeC: number;
  humidity: number;
  windKmh: number;
  condition: string;
  timezone: string;
  daily: { date: string; condition: string; minC: number; maxC: number }[];
};

export async function fetchWeather(locationInput: string): Promise<WeatherResult> {
  const query = locationInput.trim() || "New York";
  const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
    query
  )}&count=1&language=en&format=json`;
  const geoRes = await fetch(geoUrl, { signal: AbortSignal.timeout(5000) });
  if (!geoRes.ok) throw new Error("Weather geocoding service failed");
  const geo = (await geoRes.json()) as {
    results?: { name: string; country?: string; latitude: number; longitude: number; timezone?: string }[];
  };
  const place = geo.results?.[0];
  if (!place) throw new Error(`Could not find location "${query}"`);

  const wxUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=4`;
  const wxRes = await fetch(wxUrl, { signal: AbortSignal.timeout(5000) });
  if (!wxRes.ok) throw new Error("Weather forecast service failed");
  const wx = (await wxRes.json()) as {
    timezone?: string;
    current: {
      temperature_2m: number;
      apparent_temperature: number;
      relative_humidity_2m: number;
      wind_speed_10m: number;
      weather_code: number;
    };
    daily?: {
      time: string[];
      weather_code: number[];
      temperature_2m_max: number[];
      temperature_2m_min: number[];
    };
  };

  const c = wx.current;
  const daily = (wx.daily?.time ?? []).slice(0, 3).map((date, idx) => ({
    date,
    condition: WMO_CODES[wx.daily!.weather_code[idx]] ?? "Fair",
    minC: Math.round(wx.daily!.temperature_2m_min[idx]),
    maxC: Math.round(wx.daily!.temperature_2m_max[idx]),
  }));

  return {
    city: place.name,
    country: place.country ?? "",
    latitude: place.latitude,
    longitude: place.longitude,
    temperatureC: Math.round(c.temperature_2m * 10) / 10,
    temperatureF: Math.round(((c.temperature_2m * 9) / 5 + 32) * 10) / 10,
    feelsLikeC: Math.round(c.apparent_temperature * 10) / 10,
    humidity: Math.round(c.relative_humidity_2m),
    windKmh: Math.round(c.wind_speed_10m * 10) / 10,
    condition: WMO_CODES[c.weather_code] ?? "Clear",
    timezone: wx.timezone ?? place.timezone ?? "UTC",
    daily,
  };
}

export type KnowledgeResult = {
  title: string;
  summary: string;
  source: string;
  url?: string;
  related: string[];
};

export async function searchKnowledge(query: string): Promise<KnowledgeResult> {
  const q = query.trim();
  if (!q) throw new Error("Empty search query");

  const [wikiRes, ddgRes, seRes] = await Promise.allSettled([
    (async () => {
      const searchUrl = `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(
        q
      )}&limit=3&namespace=0&format=json`;
      const s = await fetch(searchUrl, {
        headers: { "user-agent": "JARVIS-AI/2.0 (local assistant)" },
        signal: AbortSignal.timeout(4500),
      });
      let topTitle = "";
      let relatedTitles: string[] = [];
      if (s.ok) {
        const arr = (await s.json()) as [string, string[], string[], string[]];
        topTitle = arr[1]?.[0] ?? "";
        relatedTitles = (arr[1] ?? []).slice(1);
      }
      if (!topTitle) {
        const fullUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
          q
        )}&srlimit=3&format=json`;
        const fsRes = await fetch(fullUrl, {
          headers: { "user-agent": "JARVIS-AI/2.0 (local assistant)" },
          signal: AbortSignal.timeout(4500),
        });
        if (fsRes.ok) {
          const fsJson = (await fsRes.json()) as {
            query?: { search?: { title: string }[] };
          };
          const hits = fsJson.query?.search ?? [];
          topTitle = hits[0]?.title ?? "";
          relatedTitles = hits.slice(1).map((h) => h.title);
        }
      }
      if (!topTitle) return null;
      const sumUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
        topTitle.replace(/\s+/g, "_")
      )}`;
      const r = await fetch(sumUrl, {
        headers: { "user-agent": "JARVIS-AI/2.0 (local assistant)" },
        signal: AbortSignal.timeout(4500),
      });
      if (!r.ok) return null;
      const j = (await r.json()) as {
        title?: string;
        extract?: string;
        content_urls?: { desktop?: { page?: string } };
      };
      if (!j.extract) return null;
      return {
        title: j.title ?? topTitle,
        summary: j.extract,
        source: "Wikipedia",
        url: j.content_urls?.desktop?.page,
        related: relatedTitles,
      };
    })(),
    (async () => {
      const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(
        q
      )}&format=json&no_html=1&skip_disambig=1`;
      const r = await fetch(url, { signal: AbortSignal.timeout(4500) });
      if (!r.ok) return null;
      const j = (await r.json()) as {
        Heading?: string;
        AbstractText?: string;
        AbstractSource?: string;
        AbstractURL?: string;
        RelatedTopics?: { Text?: string }[];
      };
      if (!j.AbstractText && !(j.RelatedTopics && j.RelatedTopics.length)) return null;
      return {
        title: j.Heading || q,
        summary:
          j.AbstractText ||
          j.RelatedTopics?.slice(0, 3)
            .map((t) => t.Text)
            .filter(Boolean)
            .join(" • ") ||
          "",
        source: j.AbstractSource || "DuckDuckGo",
        url: j.AbstractURL || undefined,
        related: (j.RelatedTopics ?? [])
          .map((t) => t.Text ?? "")
          .filter(Boolean)
          .slice(0, 3),
      };
    })(),
    (async () => {
      const url = `https://api.stackexchange.com/2.3/search/excerpts?order=desc&sort=relevance&q=${encodeURIComponent(
        q
      )}&site=stackoverflow&pagesize=3`;
      const r = await fetch(url, { signal: AbortSignal.timeout(4500) });
      if (!r.ok) return null;
      const j = (await r.json()) as {
        items?: { title?: string; excerpt?: string; question_id?: number }[];
      };
      const top = j.items?.[0];
      if (!top?.title) return null;
      const cleanExcerpt = (top.excerpt ?? "").replace(/<[^>]+>/g, "").trim();
      return {
        title: top.title,
        summary: cleanExcerpt || top.title,
        source: "StackOverflow",
        url: top.question_id ? `https://stackoverflow.com/questions/${top.question_id}` : undefined,
        related: (j.items ?? []).slice(1).map((i) => i.title ?? "").filter(Boolean),
      };
    })(),
  ]);

  const ddg = ddgRes.status === "fulfilled" ? ddgRes.value : null;
  const wiki = wikiRes.status === "fulfilled" ? wikiRes.value : null;
  const se = seRes.status === "fulfilled" ? seRes.value : null;
  if (wiki && wiki.summary) return wiki;
  if (ddg && ddg.summary) return ddg;
  if (se && se.summary) return se;

  return {
    title: q,
    summary: `No instant knowledge card was found for "${q}".`,
    source: "JARVIS Lookup",
    related: [],
  };
}

export const TOOL_DEFINITIONS = [
  {
    name: "get_weather",
    description: "Get live current weather and 3-day forecast for a city or location.",
    parameters: {
      type: "object",
      properties: { location: { type: "string", description: "City or place name, e.g. Mumbai, London" } },
      required: ["location"],
    },
  },
  {
    name: "search_knowledge",
    description: "Look up factual summaries, definitions, people, history, science, or topics via live Wikipedia & DuckDuckGo knowledge APIs.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "Topic or entity to look up" } },
      required: ["query"],
    },
  },
  {
    name: "calculate",
    description: "Evaluate math expressions, percentages, unit conversions (km to miles, C to F, kg to lbs), or currency conversions.",
    parameters: {
      type: "object",
      properties: { expression: { type: "string", description: "Math or conversion expression" } },
      required: ["expression"],
    },
  },
  {
    name: "create_note",
    description: "Save a persistent note to the user's JARVIS workspace.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        content: { type: "string" },
        tag: { type: "string" },
      },
      required: ["content"],
    },
  },
  {
    name: "create_task",
    description: "Add a to-do task to the user's JARVIS task list.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        priority: { type: "string", enum: ["low", "normal", "high"] },
      },
      required: ["title"],
    },
  },
  {
    name: "save_memory",
    description: "Remember an important user preference, fact, or detail across future conversations.",
    parameters: {
      type: "object",
      properties: {
        fact: { type: "string" },
        category: { type: "string" },
      },
      required: ["fact"],
    },
  },
  {
    name: "set_timer",
    description: "Start a live countdown timer in the user's JARVIS HUD.",
    parameters: {
      type: "object",
      properties: {
        seconds: { type: "number" },
        label: { type: "string" },
      },
      required: ["seconds"],
    },
  },
  {
    name: "open_url",
    description: "Open a website or web search for the user.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string" },
        label: { type: "string" },
      },
      required: ["url"],
    },
  },
];

export async function executeToolCall(
  userId: string,
  name: string,
  args: Record<string, unknown>
): Promise<{ trace: ToolTrace; action?: ClientAction; resultText: string }> {
  const id = makeId();
  try {
    switch (name) {
      case "get_weather": {
        const loc = String(args.location ?? args.city ?? "New York");
        const wx = await fetchWeather(loc);
        const summary = `${wx.city}${wx.country ? `, ${wx.country}` : ""}: ${wx.temperatureC}°C (${wx.temperatureF}°F), ${wx.condition}, Wind ${wx.windKmh} km/h, Humidity ${wx.humidity}%`;
        return {
          trace: { id, name, status: "done", summary, data: { kind: "weather", ...wx } },
          resultText: JSON.stringify(wx),
        };
      }
      case "search_knowledge": {
        const q = String(args.query ?? args.q ?? "");
        const res = await searchKnowledge(q);
        return {
          trace: {
            id,
            name,
            status: "done",
            summary: `${res.title} (${res.source})`,
            data: { kind: "knowledge", ...res },
          },
          resultText: JSON.stringify(res),
        };
      }
      case "calculate": {
        const expr = String(args.expression ?? "");
        const calc = await safeCalculate(expr);
        return {
          trace: {
            id,
            name,
            status: calc.ok ? "done" : "error",
            summary: calc.ok ? `${calc.expression} = ${calc.result}` : calc.result,
            data: { kind: "math", ...calc },
          },
          resultText: JSON.stringify(calc),
        };
      }
      case "create_note": {
        const content = String(args.content ?? "").trim();
        if (!content) throw new Error("Note content required");
        const title = String(args.title ?? content.slice(0, 48)).trim();
        const tag = String(args.tag ?? "general").trim();
        const now = new Date().toISOString();
        const note: NoteItem = {
          _id: makeId(),
          userId,
          title,
          content,
          tag,
          createdAt: now,
          updatedAt: now,
        };
        await (await db()).collection("notes").insertOne(note);
        return {
          trace: { id, name, status: "done", summary: `Saved note "${title}"`, data: { kind: "note", note } },
          action: { type: "refresh_workspace" },
          resultText: JSON.stringify({ ok: true, note }),
        };
      }
      case "create_task": {
        const title = String(args.title ?? "").trim();
        if (!title) throw new Error("Task title required");
        const priority = (["low", "normal", "high"].includes(String(args.priority))
          ? String(args.priority)
          : "normal") as TaskItem["priority"];
        const now = new Date().toISOString();
        const task: TaskItem = {
          _id: makeId(),
          userId,
          title,
          completed: false,
          priority,
          createdAt: now,
          updatedAt: now,
        };
        await (await db()).collection("tasks").insertOne(task);
        return {
          trace: { id, name, status: "done", summary: `Added task: ${title}`, data: { kind: "task", task } },
          action: { type: "refresh_workspace" },
          resultText: JSON.stringify({ ok: true, task }),
        };
      }
      case "complete_task": {
        const query = String(args.title ?? "").toLowerCase().trim();
        const col = (await db()).collection<TaskItem>("tasks");
        const openTasks = await col.find({ userId, completed: false }).toArray();
        const match = openTasks.find((t) => t.title.toLowerCase().includes(query));
        if (!match) {
          return {
            trace: { id, name, status: "error", summary: `No open task matching "${query}"` },
            resultText: JSON.stringify({ ok: false, error: "Task not found" }),
          };
        }
        await col.updateOne(
          { _id: match._id, userId },
          { $set: { completed: true, updatedAt: new Date().toISOString() } }
        );
        return {
          trace: { id, name, status: "done", summary: `Completed "${match.title}"` },
          action: { type: "refresh_workspace" },
          resultText: JSON.stringify({ ok: true, completed: match.title }),
        };
      }
      case "save_memory": {
        const fact = String(args.fact ?? "").trim();
        if (!fact) throw new Error("Memory fact required");
        const category = String(args.category ?? "preference");
        const mem: MemoryItem = {
          _id: makeId(),
          userId,
          fact,
          category,
          createdAt: new Date().toISOString(),
        };
        await (await db()).collection("memories").insertOne(mem);
        return {
          trace: { id, name, status: "done", summary: `Remembered: ${fact}`, data: { kind: "memory", memory: mem } },
          action: { type: "refresh_workspace" },
          resultText: JSON.stringify({ ok: true, memory: mem }),
        };
      }
      case "set_timer": {
        const seconds = Math.max(1, Math.min(86400, Math.round(Number(args.seconds ?? 60))));
        const label = String(args.label ?? "JARVIS Timer").trim() || "JARVIS Timer";
        return {
          trace: {
            id,
            name,
            status: "done",
            summary: `Timer set: ${formatDuration(seconds)} (${label})`,
            data: { kind: "timer", seconds, label },
          },
          action: { type: "set_timer", label, payload: { seconds, label } },
          resultText: JSON.stringify({ ok: true, seconds, label }),
        };
      }
      case "open_url": {
        const raw = String(args.url ?? "").trim();
        const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
        const parsed = new URL(url);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          throw new Error("Only http/https URLs allowed");
        }
        const label = String(args.label ?? parsed.hostname);
        return {
          trace: {
            id,
            name,
            status: "done",
            summary: `Launch ${label}`,
            data: { kind: "link", url: parsed.toString(), label },
          },
          action: { type: "open_url", label, payload: { url: parsed.toString(), label } },
          resultText: JSON.stringify({ ok: true, url: parsed.toString(), label }),
        };
      }
      case "system_status": {
        const status = await dbStatus();
        const d = await db();
        const [notesCount, tasksOpen, memoriesCount] = await Promise.all([
          d.collection("notes").countDocuments({ userId }),
          d.collection("tasks").countDocuments({ userId, completed: false }),
          d.collection("memories").countDocuments({ userId }),
        ]);
        const data = { kind: "system", ...status, notesCount, tasksOpen, memoriesCount };
        return {
          trace: { id, name, status: "done", summary: `${status.engine} online`, data },
          resultText: JSON.stringify(data),
        };
      }
      default:
        return {
          trace: { id, name, status: "error", summary: `Unknown tool: ${name}` },
          resultText: JSON.stringify({ ok: false, error: `Unknown tool: ${name}` }),
        };
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Tool execution failed";
    return {
      trace: { id, name, status: "error", summary: msg },
      resultText: JSON.stringify({ ok: false, error: msg }),
    };
  }
}

// formatDuration re-exported from ./commands
