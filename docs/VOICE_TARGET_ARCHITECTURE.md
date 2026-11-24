# LORD AI — Target Hybrid Voice Architecture

**Status:** Proposed (Phase 2 design). Not yet applied to production.
**Principle:** Zero-cost-first. The existing Fish Audio + OpenRouter pipeline remains the default and the fallback. Gemini Live and OpenAI Realtime are **optional, opt-in providers** that are disabled unless explicitly enabled with a configured API key and cost limits.

---

## 1. Design goals

- Provider independence: a central **Voice Orchestrator** owns sessions, context, interruption, and provider selection; provider-specific protocols and credentials stay inside adapters.
- Two modes:
  - **LORD LIVE** — native speech-to-speech (Gemini Live / OpenAI Realtime).
  - **LORD CUSTOM VOICE** — existing Fish Audio voices + OpenRouter intelligence (incremental TTS, playback queue, interruption).
- Never represent a native provider voice as one of the Fish Audio voices.
- Application-owned: LORD personality, system instructions, history, memory, auth, tool permissions, business logic, tutor instructions, user settings.
- Sensitive tools execute through the authenticated backend. No provider API keys in the browser.
- Preserve the existing pipeline as a fallback; feature flags; session recovery; graceful fallback; rollback.

---

## 2. High-level component map

```
Browser / Capacitor WebView
└── Voice UI (existing /voice page, WakeWordProvider)
      └── VoiceOrchestrator (src/lib/voice/providers/orchestrator.ts)
            ├── session state, conversation context, user identity
            ├── provider selection (LORD LIVE vs LORD CUSTOM VOICE)
            ├── interruption & audio queue arbitration
            ├── feature flags + per-provider cost tracker
            └── fallback / recovery controller

Adapters (provider-specific protocols live here only):
├── FishAudioAdapter        ← wraps existing /api/chat + /api/voice/tts
├── GeminiLiveAdapter       ← optional, gated behind flag + GEMINI_API_KEY
├── OpenAIRealtimeAdapter   ← optional, gated behind flag + OPENAI_API_KEY
└── VoiceProviderAdapter    ← shared interface (types.ts)

Server boundary (all provider keys server-side):
├── POST /api/voice/tts            (Fish Audio) — existing, unchanged
├── POST /api/chat                 (OpenRouter) — existing, unchanged
├── POST /api/voice/gemini-live    (Gemini Live) — new, optional route
└── POST /api/voice/openai-realtime (OpenAI Realtime) — new, optional route
```

---

## 3. Provider contract (`src/lib/voice/providers/types.ts`)

All adapters implement `VoiceProviderAdapter`. The orchestrator depends only on this interface.

```ts
export type VoiceProviderKind = "fish-audio" | "gemini-live" | "openai-realtime";

export interface VoiceSessionOptions {
  userId: string;
  conversationId?: string;
  mode: LordMode;
  voiceId: string | null;            // Fish Audio voice id (CUSTOM VOICE only)
  voiceRate: number;
  autoSpeak: boolean;
  pageContext: string;
  systemPrompt: string;              // LORD system instructions (app-owned)
  memoryPrompt: string;              // retrieved memory (app-owned)
  history: VoiceMessage[];           // conversation history (app-owned)
}

export interface VoiceProviderAdapter {
  readonly kind: VoiceProviderKind;
  readonly name: string;
  readonly capabilities: VoiceProviderCapability;   // nativeS2S, interruption, streaming, freeTier
  isConfigured(): boolean;                    // flag + key present
  healthCheck(): Promise<ProviderHealth>;
  startSession(options: VoiceSessionOptions): Promise<void>;
  stopSession(): Promise<void>;
  sendText(text: string): Promise<void>;
  interrupt(): Promise<void>;
  setVoiceId(voiceId: string | null): void;
  setVoiceOutput(enabled: boolean): void;
  onEvent(handler: (event: VoiceProviderEvent) => void): void;
  getSessionCostUsd(): number;
}
```

Rules:
- Provider-specific protocols, events, and credentials are **private to the adapter**. The orchestrator never touches `GEMINI_API_KEY`, `OPENAI_API_KEY`, or `FISH_API_KEY` directly.
- `isConfigured()` returns `false` when the provider's feature flag is off **or** its server API key is missing. Such adapters are never selected by default.
- Native speech-to-speech providers (`gemini-live`, `openai-realtime`) are **not** forced through STT→LLM→TTS; their adapters implement bidirectional streaming directly.

---

## 4. Two voice modes

| | LORD LIVE | LORD CUSTOM VOICE |
|---|---|---|
| Provider | `gemini-live` or `openai-realtime` (native S2S) | `fish-audio` (OpenRouter LLM + Fish Audio TTS) |
| Speech path | Bidirectional audio stream (no intermediate text TTS) | STT → OpenRouter → Fish Audio TTS → playback queue |
| Turn detection | Native provider VAD | Browser SpeechRecognition endpointing |
| Interruption | Native provider barge-in | `interrupt()` stops audio + queue + aborts chat |
| Voice identity | Native provider voice (not a Fish ID) | One of the 4 Fish Audio catalog voices |
| Context | systemPrompt + memoryPrompt + history | systemPrompt + memoryPrompt + history |
| Fallback | fish-audio | fish-audio |

Mode selection is a user-visible preference (persisted like `voice_id`), gated by `lordLiveEnabled` / `customVoiceEnabled` flags. Default = `fish-audio` (LORD CUSTOM VOICE), preserving current behavior.

---

## 5. Orchestrator responsibilities

- Owns the single active `VoiceProviderAdapter` session.
- Resolves the provider: explicit user preference → flag-enabled + configured → fallback to `fish-audio`.
- Merges LORD context (system prompt, memory, history) into `VoiceSessionOptions` before handing it to the adapter — context is assembled by the app, never by the provider.
- Arbitrates interruption across providers (stop audio, clear queue, abort in-flight request).
- Tracks per-provider session cost; disables a provider that hits its cost limit and falls back.
- Runs health checks on startup and on failure; marks providers degraded/unavailable.
- Session recovery: on reconnect, rebuilds `VoiceSessionOptions` from Supabase history + settings and restarts the active adapter.
- Emits a normalized `VoiceProviderEvent` stream to the UI so the existing `WakeWordProvider`/`/voice` page can be adapted incrementally.

---

## 6. Security boundaries

- **No provider API keys in the browser.** `FISH_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY` are read only in server routes / server-side SDK code.
- Fish Audio TTS and OpenRouter chat stay on their existing authenticated routes (`requireSupabaseRequestAuth`).
- New optional provider routes (`/api/voice/gemini-live`, `/api/voice/openai-realtime`) require the same auth middleware and are registered only when the corresponding flag + key are present.
- Tool execution (Command Center agent) continues through `src/lib/lord/agent.ts` permission layer on the authenticated backend; voice does not bypass it.
- `voice_id` remains validated against the trusted `fish_voice_catalog` allowlist; native S2S voices are never mapped to Fish IDs.

---

## 7. Data flow (LORD CUSTOM VOICE — preserves existing behavior)

```
User speaks
  → Web Speech API (browser STT)
  → VoiceOrchestrator.sendText(transcript)
  → FishAudioAdapter
       → POST /api/chat (OpenRouter, LORD system prompt + memory + history)
       → stream text deltas
       → enqueue sentences to TTS queue
       → POST /api/voice/tts (Fish Audio, trusted voice_id)
       → HTMLAudio playback (interruptible)
  → Supabase: conversation + messages persisted
```

Data flow (LORD LIVE — optional):
```
User speaks
  → microphone audio → VoiceOrchestrator
  → GeminiLiveAdapter / OpenAIRealtimeAdapter (server-side authenticated route)
  → native bidirectional S2S stream → audio back to browser
  → systemPrompt + memoryPrompt injected server-side
```

---

## 8. Zero-cost-first configuration

- Default provider: `fish-audio` (uses existing configured `FISH_API_KEY` + `OPENROUTER_API_KEY` free-tier models).
- `gemini-live` and `openai-realtime`: **disabled by default**. Enabled only when:
  1. The feature flag is explicitly set (`VOICE_ENABLE_GEMINI_LIVE=true` / `VOICE_ENABLE_OPENAI_REALTIME=true`), **and**
  2. The corresponding server API key env var is present, **and**
  3. Per-provider cost limits are not exceeded.
- If a provider key is missing, the flag is off, or the cost limit is reached, the adapter reports `not-configured`/`unavailable` and the orchestrator falls back to `fish-audio` without throwing.
- Cost tracking: `recordProviderCost(kind, usd)` per session; `maxDailyCostUsd` and `maxRequestCostUsd` limits per provider. Exceeding a limit gracefully disables that provider for the day.
