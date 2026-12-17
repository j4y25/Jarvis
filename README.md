# JARVIS Mark II — Full-Stack 3D Free All-AI Voice Platform

An upgraded minimal, full-stack 3D voice-activated AI workspace built with **Next.js 15, React 19, Three.js, Web Speech / Web Audio APIs, Puter All-AI Cloud, Pollinations, and MongoDB (with Upstash / Local JSON Vault fallback)**.

## Highlights

- **Zero API Key Import Required**:
  - **JARVIS Auto (`free/auto`)**: Smart auto-routing across instant live tools, Free All-AI Cloud models (**OpenAI GPT**, **Anthropic Claude**, **Google Gemini**, **DeepSeek**, **xAI Grok**, **Llama**, **Mistral**, **Qwen** via Puter.js), Pollinations keyless generation, and multi-source live knowledge synthesis (Wikipedia, DuckDuckGo, StackOverflow).
- **Interactive Iridescent 3D Core (`components/JarvisCore3D.tsx`)**: Real-time Three.js `MeshPhysicalMaterial` liquid-chrome sculpture + tilted halo ring reactive to microphone and speech amplitude (`standby`, `wake`, `listening`, `thinking`, `speaking`).
- **Voice Commands & TTS (`hooks/useJarvisVoice.ts`, `lib/commands.ts`)**: Wake word (`"Hey Jarvis"`), push-to-talk (`Ctrl+Space`), continuous hands-free mode, synthesized audio feedback chimes, and natural Markdown-cleaned TTS output.
- **Full-Stack Persistence (`lib/db.ts`, `app/api/*`)**: Signed stateless session cookies, MongoDB / Upstash Redis / Vault fallback, conversation history (search, pin, rename, export Markdown), notes, tasks, memories, and live timers.

## Running Locally & Live

```bash
npm install
npm run dev       # http://localhost:3000
npm test          # unit tests
npm run build     # production build
```
