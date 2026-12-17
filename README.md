# JARVIS Mark II — Full-Stack 3D Voice AI

An upgraded full-stack AI command center built with **Next.js 15, React 19, Three.js, Web Speech / Web Audio APIs, and MongoDB (with automatic Local JSON Vault fallback)**.

## What's Included

- **Interactive 3D Holographic Core (`components/JarvisCore3D.tsx`)**: Real-time Three.js WebGL particle neural sphere, geodesic wireframe core, and gyroscopic orbital rings reacting to live microphone & speech amplitude across `standby`, `wake`, `listening`, `thinking`, and `speaking` states, plus Split 3D, Immersive 3D Stage, and Compact HUD modes.
- **Hands-Free Voice Command Engine (`hooks/useJarvisVoice.ts`, `lib/commands.ts`)**:
  - Wake word detection (`"Hey Jarvis"` / `"Jarvis"`)
  - Push-to-talk (`Ctrl+Space`), continuous conversation loop, and optional Whisper transcription (`/api/transcribe`)
  - Natural Markdown-cleaned Text-to-Speech output with voice, rate, and pitch controls
  - Fast-path deterministic voice commands (timers, weather, calculations, unit/currency conversions, notes, tasks, persistent memories, web launches, HUD/voice controls)
- **Multi-Provider AI + Tool Calling (`lib/ai.ts`, `lib/tools.ts`)**:
  - Supports **Google Gemini**, **Groq**, **OpenAI / Compatible**, **Anthropic Claude**, **OpenRouter**, **Ollama (local)**, and **JARVIS Neural Core** (built-in engine with live Open-Meteo weather, Wikipedia/DuckDuckGo knowledge lookup, safe math/units, timers, notes, tasks, and memories — works immediately even before adding an API key!).
  - Configure & test API keys live in **Settings -> AI Providers** (encrypted at rest via AES-256-GCM).
- **Full-Stack Persistence & APIs (`lib/db.ts`, `app/api/*`)**:
  - MongoDB primary store with automatic `.jarvis-data/vault.json` local fallback if MongoDB is unavailable
  - User auth (`login`, `register`, 1-click `Local Commander` session), conversation search/pin/rename/export, workspace CRUD (`/api/workspace`), settings (`/api/settings`), health telemetry (`/api/health`).

## Running Live

```bash
npm install
npm run dev       # http://localhost:3000
```

Run tests and production build check:

```bash
npm test
npm run build
```
