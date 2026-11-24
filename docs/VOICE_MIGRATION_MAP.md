# LORD AI — Voice Migration Dependency Map

**Source:** `docs/VOICE_ARCHITECTURE_AUDIT.md` (existing) + `docs/VOICE_TARGET_ARCHITECTURE.md` (target)
**Principle:** Zero-cost-first. Fish Audio + OpenRouter remains default and fallback. Migration is additive: an adapter boundary + orchestrator are introduced behind existing code; nothing in the existing pipeline is removed or renamed until the adapter is proven.

---

## 1. Migration ordering (dependencies first → dependents later)

| Order | Component | Depends on | Notes |
|-------|-----------|------------|-------|
| 1 | `src/lib/voice/providers/types.ts` | None | New. `VoiceProviderKind`, `VoiceSessionOptions`, `VoiceProviderAdapter`, `VoiceProviderEvent`, `ProviderHealth`, `VoiceProviderCapability`. |
| 2 | `src/lib/voice/providers/base.ts` | types.ts | New. `BaseVoiceProvider` abstract class (event fan-out, session lifecycle, cost helpers). |
| 3 | `src/lib/voice/providers/feature-flags.ts` | types.ts | New. `getVoiceFeatureFlags()`, `isProviderAvailable()`, `defaultProvider()` (zero-cost default fish-audio), `costTracker`, `recordProviderCost()`. |
| 4 | `src/lib/voice/providers/fish-audio.ts` | base.ts, voice-pipeline.ts, feature-flags.ts | New adapter wrapping existing `VoicePipeline`. Uses existing `FISH_API_KEY` + `OPENROUTER_API_KEY`. |
| 5 | `src/lib/voice/providers/gemini-live.ts` | base.ts, feature-flags.ts | New optional adapter (disabled unless `VOICE_ENABLE_GEMINI_LIVE` + `GEMINI_API_KEY`). |
| 6 | `src/lib/voice/providers/openai-realtime.ts` | base.ts, feature-flags.ts | New optional adapter (disabled unless `VOICE_ENABLE_OPENAI_REALTIME` + `OPENAI_API_KEY`). |
| 7 | `src/lib/voice/providers/orchestrator.ts` | base.ts, types.ts, feature-flags.ts | New `VoiceOrchestrator` + `createVoiceOrchestrator`. Provider selection, start/stop/sendText/interrupt/switchProvider, fallback to fish-audio, health checks, cost. |
| 8 | `src/lib/voice/providers/index.ts` | all adapters | New barrel export. |
| 9 | Tests (`*.test.ts`) | each module | Vitest suites for base, feature-flags, fish-audio, gemini-live, openai-realtime, orchestrator. |
| 10 | `WakeWordProvider.tsx` integration | orchestrator.ts | Adapt `useWakeWord` to route through `VoiceOrchestrator` instead of direct `VoicePipeline`. |
| 11 | `/voice` page UI integration | orchestrator.ts | Route voice page events through orchestrator `onEvent` stream. |
| 12 | Optional provider server routes (`/api/voice/gemini-live`, `/api/voice/openai-realtime`) | feature-flags.ts, adapter | New authenticated routes, registered only when flag + key present. Not required for delivery 1. |

**Hard rule:** Steps 1–9 introduce only new files and new exports. No existing file is modified until step 10. Existing `/api/chat`, `/api/voice/tts`, `VoicePipeline`, `WakeWordProvider`, Supabase schema, and voice IDs remain untouched through delivery 1.

---

## 2. What stays unchanged (preservation constraints)

| Item | Location | Preserved by migration |
|------|----------|------------------------|
| 4 Fish Audio voice IDs | `src/lib/voice/fish-voice-catalog.ts` | Referenced by `voiceId` in `VoiceSessionOptions`; never renamed. |
| `VoicePipeline` class | `src/lib/voice/voice-pipeline.ts` | Fully preserved; wrapped by `FishAudioAdapter`. |
| `/api/chat` (OpenRouter) | `src/routes/api/chat.ts` | Unchanged; called by `FishAudioAdapter`. |
| `/api/voice/tts` (Fish Audio) | `src/routes/api/voice/tts.ts` | Unchanged; called by `FishAudioAdapter`. |
| `requireSupabaseRequestAuth` | voice/chat routes | Unchanged; all new provider routes reuse same middleware. |
| Supabase schema | `conversations`, `messages`, `user_settings`, `fish_voice_catalog` | Unchanged. |
| `voice_id`, `voice_rate`, `auto_speak` settings | `src/lib/user-settings.functions.ts` | Unchanged; validated against trusted catalog. |
| `LORD_SYSTEM_PROMPT`, `LORD_IDENTITY`, `LordMode` | `src/config/lord-config.ts` | Unchanged; assembled into `VoiceSessionOptions` by app. |
| Tutor/study modes | `TutorView`, `LordMode` | Unchanged. |
| Browser `SpeechRecognition` / `speechSynthesis` | `voice-pipeline.ts` | Unchanged; used by `FishAudioAdapter` path. |

---

## 3. Cross-module dependency graph (post-migration)

```
Browser UI (WakeWordProvider, /voice page)
        │
        ▼
VoiceOrchestrator (orchestrator.ts)
        │
        ├── adapters["fish-audio"] ──► VoicePipeline ──► /api/chat ──► OpenRouter
        │                                │                      │
        │                                └──► /api/voice/tts ──► Fish Audio
        │
        ├── adapters["gemini-live"] ──► (optional route) ──► Gemini Live
        │
        └── adapters["openai-realtime"] ──► (optional route) ──► OpenAI Realtime
        │
        ▼
  feature-flags.ts (flags + costTracker)
        │
        ▼
  process.env (FISH_API_KEY, OPENROUTER_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY — server only)
```

---

## 4. Incremental rollout gates

| Gate | Condition | Result if not met |
|------|-----------|-------------------|
| G1 | `FISH_API_KEY` present + `customVoiceEnabled` true | `fish-audio` adapter reports not-configured; orchestrator cannot start (voice disabled path). |
| G2 | `VOICE_ENABLE_GEMINI_LIVE=true` + `GEMINI_API_KEY` present | `gemini-live` available; otherwise not-configured, never selected by default. |
| G3 | `VOICE_ENABLE_OPENAI_REALTIME=true` + `OPENAI_API_KEY` present | `openai-realtime` available; otherwise not-configured. |
| G4 | `providerPreference` set to a specific kind | Orchestrator honors explicit preference if that provider is available; otherwise falls back to fish-audio (when `fallbackToFishAudio`). |
| G5 | Per-provider `maxDailyCostUsd` / `maxRequestCostUsd` exceeded | Provider marked unavailable for the day; orchestrator falls back to fish-audio. |

---

## 5. Rollback plan

- Because steps 1–9 add only new files and exports, rollback = delete the `src/lib/voice/providers/` directory and skip step 10+. No existing code path is altered.
- The `VoiceOrchestrator` is not imported by any existing component until step 10, so delivery 1 (steps 1–9) is fully reversible with zero runtime impact.
