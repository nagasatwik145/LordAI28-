# LORD AI — Voice Architecture Audit (Phase 1)

**Repository:** `/workspaces/LordAI28-`
**Audited:** 2026-11-15
**Status:** Discovery complete — no production code modified.

This document captures the *actual* existing voice architecture and dependencies before any migration. It is the baseline for the hybrid voice architecture.

---

## 1. Executive summary of the current pipeline

LORD AI voice is a **client-orchestrated STT → LLM → TTS pipeline** backed by authenticated server routes:

1. **Speech input:** Browser/Android WebView `SpeechRecognition` (Web Speech API), tap-to-talk or continuous session. There is **no acoustic wake-word model**; "Hey Lord" is matched as text in transcripts by `WebSpeechWakeEngine` (now disconnected from activation).
2. **Intelligence:** Recognized text is POSTed to the existing authenticated `/api/chat` route, which streams a response from **OpenRouter** (free-tier chat models only by default), applying LORD system instructions, memory, response style, web search, council, and reality check.
3. **Speech output:** Completed AI sentences are streamed incrementally to the authenticated `/api/voice/tts` route, which calls **Fish Audio** TTS and streams MP3 back to the browser for `HTMLAudioElement` playback. Browser `speechSynthesis` is the fallback when Fish Audio is unavailable.
4. **Persistence:** Voice conversations and messages are written to Supabase (`conversations`, `messages`) with `metadata.source = "voice"`, scoped to the authenticated user. Guest sessions work without DB writes.
5. **Interruption:** `VoicePipeline.interrupt()` stops audio, clears the TTS queue, and aborts the in-flight `/api/chat` request.

The pipeline lives almost entirely in `src/lib/voice/voice-pipeline.ts` (`VoicePipeline` class) and is exposed to UI via `src/components/lord/WakeWordProvider.tsx` (`useWakeWord`).

---

## 2. File inventory (voice & related)

| File | Role |
|------|------|
| `src/lib/voice/voice-pipeline.ts` | Core pipeline: recognition, chat request, streaming TTS, playback, interruption, persistence (1268 lines) |
| `src/lib/voice/voice-pipeline.test.ts` | Vitest suite for VoicePipeline (mocked fetch/supabase) |
| `src/lib/voice/fish-voice-catalog.ts` | Public 4-voice catalog (Lord, Lord-Tutor, Potato, Victor) |
| `src/lib/voice/fish-voice-catalog.server.ts` | Server-side trusted-voice validation against Supabase `fish_voice_catalog` |
| `src/lib/voice/wake-engine.ts` | `WakeEngine` interface |
| `src/lib/voice/webspeech-wake-engine.ts` | `WebSpeechWakeEngine` (legacy transcript matcher; disconnected) |
| `src/lib/voice/microphone.ts` | Mic permission helpers |
| `src/lib/voice/speech-text.ts` | Text normalization for TTS boundaries |
| `src/lib/voice/mission-command.ts` | Voice mission command parsing |
| `src/lib/voice/mission-engine.server.ts` | Voice mission planning/execution via `runLordText` |
| `src/lib/voice/index.ts` | Re-exports `WakeEngine` |
| `src/components/lord/WakeWordProvider.tsx` | React context + `useWakeWord` hook wrapping `VoicePipeline` |
| `src/routes/_authenticated/voice.tsx` | Authenticated `/voice` page UI |
| `src/routes/api/voice/tts.ts` | Authenticated Fish Audio TTS route (streams MP3) |
| `src/routes/api/voice/catalog.ts` | Authenticated voice catalog route |
| `src/routes/api/voice/catalog/manage.ts` | Voice catalog admin management |
| `src/routes/api/chat.ts` | Authenticated OpenRouter chat stream (memory, council, reality check, web search) |
| `src/lib/ai/gateway.ts` | `streamChat` over OpenRouter with model fallback candidates |
| `src/lib/ai/client.ts` | `OpenRouterClient` (stream/complete) |
| `src/lib/ai/config.ts` | `getAIConfig()` reads `OPENROUTER_API_KEY` |
| `src/lib/lord/llm.ts` | `runLordText/runLordJson/runLordVision` — free-only OpenRouter routing |
| `src/config/lord-config.ts` | `LORD_IDENTITY`, model registry, feature flags, routing, provider health, cost config |
| `src/lib/memory/service.ts` | Supabase-backed memory CRUD with embeddings |
| `src/lib/user-settings.functions.ts` | `voice_id`, `voice_rate`, `auto_speak` settings (validated against trusted catalog) |
| `src/routes/_authenticated/settings.tsx` | Voice Studio UI (4 voices, preview, rate, auto-speak) |
| `src/lib/ai/chat-model-catalog.ts` | `FREE_CHAT_MODEL_IDS` = `cohere/north-mini-code:free`, `google/gemma-3-27b-it` |

### Supabase migrations (voice)
- `supabase/migrations/20261114153000_voice_studio_three_voice_catalog.sql` — enforces the 4-voice catalog, resets invalid `user_settings.voice_id`, deletes unapproved voices
- `supabase/migrations/20261115040000_voice_studio_lord_display_name.sql` — renames default voice to "Lord" (voice ID unchanged)

---

## 3. Existing voice pipeline trace (end to end)

### 3.1 Session start (`WakeWordProvider` → `VoicePipeline`)
- `startVoiceConversation()` sets `continuousSession = true`, requests mic permission via `requestVoiceMicrophonePermission()` (`getUserMedia`), then calls `VoicePipeline.startConversation()` → `startListening()`.
- `startListening()` constructs `SpeechRecognition` (`window.SpeechRecognition` / `webkitSpeechRecognition`), `continuous = false`, `interimResults = true`, `lang = "en-US"`.
- On final transcript: control-command parsing (`pause listening`, `resume listening`, `repeat that`, `speak slower`, `stop speaking`, `bye lord`/stop voice/turn off voice → `end`), `onCommand` handler (mission commands), else `processSpeech(text)`.

### 3.2 STT → chat (`processSpeech`)
1. `stopListening()`, `processing = true`, status `processing`.
2. `supabase.auth.getSession()` / `getUser()` to resolve the authenticated user (guests allowed without DB).
3. `ensureConversation(text, userId)` inserts into Supabase `conversations` (`metadata: { source: "voice" }`), with a fallback insert without `metadata` if the column is missing (`isMissingColumnError` / code `42703`).
4. User message persisted in background (`messages` insert, `model: this.mode`).
5. POST `${getApiBaseUrl()}/api/chat` with `{ messages, mode, context: { page, responseStyle: "concise" } }`, header `X-Lord-Voice-Mode: true`, via `authenticatedFetch` (Supabase JWT).
6. SSE stream parsed: `data: { type: "text-delta", delta }`. Completed sentences extracted via `extractSentences` and enqueued to TTS queue **incrementally** while streaming continues.
7. Assistant message appended to local `messages`, persisted to Supabase (`pendingAssistantSave` retry on failure).
8. `ttsPlaybackStarted()` waits for first audio; if TTS never starts, falls back to browser `speechSynthesis`.
9. `resumeAfterTurn()` schedules recognition restart after 250ms (continuous session).

### 3.3 TTS & playback
- `playTtsQueue()` shifts segments, calls `playTtsSegment()` → POST `${getApiBaseUrl()}/api/voice/tts` `{ text, speed, voiceId }` → `authenticatedFetch` → `audio/mp3` stream → `URL.createObjectURL` → `new Audio(...).play()`.
- `activeAudio` tracked; `stopSpeaking()` / `interrupt()` pause + clear queue + abort controllers.
- `speak()` fallback: full-blob TTS, then `window.speechSynthesis` with `SpeechSynthesisUtterance` chunks (rate, onend chain).
- `normalizeSpeechText()` cleans Markdown/JSON/URLs/math for spoken output; stored message text is never mutated.

### 3.4 Voice Activity Detection / wake word
- **No server-side VAD.** Browser `SpeechRecognition` handles endpointing (`onend`, `no-speech`, `network` events).
- `webspeech-wake-engine.ts` `WebSpeechWakeEngine` matches `\bhey[\s...]+lord\b/i` in final transcripts — explicitly documented as **not an acoustic wake-word detector**. Wake activation is disconnected (`WakeWordProvider.enable()` sets an error state: "A local ‘Hey Lord’ wake-word model is not bundled yet").
- `WakeWordProvider` listens to `visibilitychange`, Capacitor `appStateChange`, mic permission changes, and `devicechange` to pause/stop sessions.

### 3.5 Voice Studio & four voice IDs
Catalog (`src/lib/voice/fish-voice-catalog.ts`), order enforced by migration:
1. `9588f14d88ab4ad2b0e43d3edd6f4e0c` — **Lord** (default, `is_default: true`)
2. `9de091e13a954983acda089d1c3e83ec` — Lord-Tutor
3. `b5b2d75e20714cea8a93411b36bda311` — Potato
4. `ef9c79b62ef34530bf452c0e50e3c260` — Victor

- `FISH_VOICE_ID` env = `3b236efc60e64de29578815a59070170` — **not** in the approved catalog; treated as an untrusted env fallback only.
- Server validates voice IDs against Supabase `fish_voice_catalog` (`isTrustedFishVoiceId`) with `ALLOWED_VOICE_IDS` allowlist.
- User settings `voice_id` validated via `isFishVoiceIdFormat` + `isTrustedFishVoiceId`.

### 3.6 Fish Audio TTS integration
- `POST https://api.fish.audio/v1/tts`, `Authorization: Bearer ${FISH_API_KEY}` (server-only, never in browser).
- Model: `FISH_TTS_MODEL` env or `s2.1-pro-free`, format `mp3`, `prosody.speed`.
- Streamed upstream→client via `new Response(upstream.body, ...)`.
- Auth: `requireSupabaseRequestAuth` middleware on `/api/voice/tts`.
- `FISH_API_KEY` is present in `.env`.

### 3.7 OpenRouter chat & streaming
- `/api/chat` (`src/routes/api/chat.ts`) — authenticated, requires `OPENROUTER_API_KEY`.
- Model selection: free models only for non-Pro users (`FREE_CHAT_MODEL_IDS` + registry `pricing === 0`), Pro entitlement for paid models.
- Streaming via `src/lib/ai/gateway.ts` `streamChat()` → `OpenRouterClient.streamChatEvents()` → `https://openrouter.ai/api/v1/chat/completions`.
- Free-only routing in `src/lib/lord/llm.ts` (`runLordText`): filters models to `pricing.inputPer1MTokens === 0 && output === 0`.
- LORD system prompt (`LORD_SYSTEM_PROMPT` in lord-config), memory prompt (`buildMemoryPrompt`), response style, web search (Tavily), council, reality check applied server-side.

### 3.8 LORD system instructions & memory
- `LORD_IDENTITY` (`src/config/lord-config.ts`): name "LORD", full name "LORD Intelligent Operating Layer", version 1.0.0, personality scores, default mode `balanced`.
- `LORD_SYSTEM_PROMPT` in lord-config (app-owned personality).
- Memory: Supabase `memories` table, embeddings via `src/lib/memory/embeddings.ts`, retrieval `buildMemoryPrompt` in `src/routes/api/chat/-memory`. Sensitive content blocked (`isSensitive`).
- `src/lib/lord/agent.ts` — tool-driven Command Center brain (tool registry, permissions, planning, execution). Separate from chat voice but part of LORD intelligence.

### 3.9 Tutor and study modes
- `LORD_MODES`: `fast`, `balanced`, `coding`, `creative`, `reasoning`, `local`. `defaultMode = "balanced"`.
- `LORD_MODE_LABELS` / `LORD_MODE_DESCRIPTIONS`. `TutorView` (`src/components/study/views/TutorView.tsx`) uses `voice_id` from user settings and calls `/api/voice/tts` for preview.
- `mode` is sent in chat context; `responseStyle` configurable.

### 3.10 Settings & feature flags
- `src/config/lord-config.ts` `FEATURE_FLAGS`: `voice: true`, `streaming: true`, `memory: true`, `toolCalling: false`, `webSearch: false`, etc.
- `MODE_ROUTING_CONFIG` per mode (latency/cost caps, preferred providers).
- `COST_CONFIGURATION`: `maximumRequestCost: 0.25`, `maximumDailyCost: 5`.
- `src/lib/user-settings.functions.ts`: `voice_rate` (0.5–2), `voice_id`, `auto_speak`, `default_mode`.
- `src/routes/_authenticated/settings.tsx` — Voice Studio panel.

### 3.11 Supabase auth & persistence
- `src/lib/authenticated-fetch.ts` `authenticatedFetch` attaches Supabase JWT.
- `requireSupabaseRequestAuth` middleware on voice/chat routes.
- `conversations` (`user_id`, `title`, `metadata`, `last_message_at`, `client_tag`), `messages` (`conversation_id`, `user_id`, `role`, `content`, `model`, `streaming`, `client_tag`, `metadata`), `user_settings` (`voice_id`, `voice_rate`, `auto_speak`), `fish_voice_catalog`, `memories`.
- Offline cache (`chat-offline-cache`), real-time sync (`lib/realtime`).

---

## 4. Dependencies

| Dependency | Purpose | Cost |
|---|---|---|
| `ai` / `@ai-sdk/react` / `@ai-sdk/openai` / `@ai-sdk/google` / `@ai-sdk/openai-compatible` | AI SDK primitives + provider SDKs | Free (client libs) |
| `@supabase/supabase-js` | Auth + DB client | Free tier (Supabase) |
| `openrouter` API key | Chat intelligence | Free-tier models configured; paid models Pro-only |
| `fish.audio` API key | TTS | `FISH_API_KEY` configured; usage metered by Fish Audio |
| Browser `SpeechRecognition` / `speechSynthesis` | STT / TTS fallback | Free (browser) |
| Capacitor | Android/iOS WebView | Free |

**No provider API keys are exposed to the browser.** `FISH_API_KEY` and `OPENROUTER_API_KEY` are read server-side only (`process.env`). `GEMINI_API_KEY` / `OPENAI_API_KEY` env vars exist in `PROVIDER_REGISTRY` but are **not set** in `.env`.

---

## 5. What must be preserved (migration constraints)

- Fish Audio pipeline and all 4 voice IDs (Lord, Lord-Tutor, Potato, Victor) — voice IDs must not change.
- `LORD_SYSTEM_PROMPT`, personality, `LORD_IDENTITY`.
- Conversation history, memory retrieval, Supabase schema (`conversations.messages`, `user_settings.voice_id`, `fish_voice_catalog`).
- Auth (Supabase), guest access.
- Tutor/study modes, `LordMode` values.
- Voice Studio preferences (`voice_id`, `voice_rate`, `auto_speak`).
- Interruption, no overlapping playback, no duplicate messages.
- Tool permissions and application business logic (Command Center agent).
- No provider API keys in the browser; sensitive tools via authenticated backend.

---

## 6. Identified gaps for hybrid migration

| Area | Current state | Gap |
|---|---|---|
| Provider abstraction | None — VoicePipeline is tightly coupled to Fish Audio + OpenRouter + Web Speech | No adapter boundary; provider protocols leak into core |
| Native speech-to-speech | Not supported | No Gemini Live / OpenAI Realtime adapter |
| Two voice modes | Single mode (Fish Audio + OpenRouter) | No LORD LIVE vs LORD CUSTOM VOICE separation |
| Provider selection | Hard-coded OpenRouter + Fish Audio | No orchestrated provider selection / fallback |
| Cost tracking | `COST_CONFIGURATION` (chat only) | No per-voice-provider cost tracking or usage limits |
| Feature flags | `FEATURE_FLAGS.voice` only | No per-provider enable/disable flags |
| Health checks | Model health in `lord-config` | No per-voice-provider health check or session recovery |
| API key isolation | Server-side keys for Fish/OpenRouter | New providers must also keep keys server-side (routes) |

---

## 7. Authentication boundary

All voice routes require `requireSupabaseRequestAuth`. The browser never holds `FISH_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, or `OPENAI_API_KEY`. Any new provider adapter for Gemini Live / OpenAI Realtime **must** be accessed through an authenticated server route (or server-side SDK) — never by embedding keys in client code. This satisfies the security requirement "Do not expose permanent provider API keys in the browser."
