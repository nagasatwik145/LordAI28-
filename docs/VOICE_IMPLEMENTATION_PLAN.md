# LORD AI — Voice Implementation Plan

**Source:** `docs/VOICE_TARGET_ARCHITECTURE.md`, `docs/VOICE_MIGRATION_MAP.md`
**Delivery model:** Additive phases. Phase 1 introduces only new files; existing runtime behavior is unchanged until the orchestrator is wired into `WakeWordProvider` and `/voice` page.

---

## Phase 1 — Provider abstraction foundation (complete)

Files under `src/lib/voice/providers/`:

| File | Status |
|------|--------|
| `types.ts` | ✅ `VoiceProviderKind`, `VoiceSessionOptions`, `VoiceProviderAdapter`, `VoiceProviderEvent`, `ProviderHealth`, `VoiceProviderCapability` |
| `base.ts` | ✅ `BaseVoiceProvider` abstract class (event fan-out, lifecycle, cost helpers) |
| `feature-flags.ts` | ✅ `getVoiceFeatureFlags()`, `isProviderAvailable()`, `defaultProvider()` (zero-cost fish-audio default), `costTracker`, `recordProviderCost()` |
| `fish-audio.ts` | ✅ `FishAudioAdapter` wrapping existing `VoicePipeline` |
| `gemini-live.ts` | ✅ `GeminiLiveAdapter` (optional, gated) |
| `openai-realtime.ts` | ✅ `OpenAIRealtimeAdapter` (optional, gated) |
| `orchestrator.ts` | ✅ `VoiceOrchestrator` + `createVoiceOrchestrator` |
| `index.ts` | ✅ barrel export |
| `orchestrator.test.ts`, `fish-audio.test.ts` | ✅ vitest suites |

Verification (all passing): `npx vitest run` (648 passed), `npx tsc --noEmit` (clean), `npx eslint src/lib/voice/providers/` (clean).

**No existing runtime code imports the orchestrator yet.** Delivery 1 = library ready, zero behavior change.

---

## Phase 2 — Wire orchestrator into the existing voice UI

Goal: `WakeWordProvider` / `/voice` page route through `VoiceOrchestrator` instead of direct `VoicePipeline`, preserving current behavior (fish-audio default).

Tasks:
1. Create orchestrator instance in `WakeWordProvider` (or a shared voice context), using `createVoiceOrchestrator({ adapters: { "fish-audio": createFishAudioAdapter(), "gemini-live": createGeminiLiveAdapter(), "openai-realtime": createOpenAIRealtimeAdapter() } })`.
2. Replace direct `VoicePipeline` calls (`startConversation`, `submitText`, `interrupt`, `setVoiceId`, `setVoiceOutput`, `stop`) with orchestrator equivalents (`startSession`, `sendText`, `interrupt`, `setVoiceId`, `setVoiceOutput`, `stopSession`).
3. Subscribe to `orchestrator.onEvent` to surface `status`/`transcript`/`response`/`audio-start`/`audio-end`/`interrupt`/`error` to the existing UI state machine.
4. Preserve `WakeWordProvider` pause/resume on `visibilitychange`, Capacitor app state, mic permission, `devicechange`.
5. Add tests for the wired integration (mock orchestrator).

Exit criteria:
- Existing voice page behavior unchanged (fish-audio path identical to before).
- `voice_id` / `voice_rate` / `auto_speak` from user settings flow into `VoiceSessionOptions`.
- `LORD_SYSTEM_PROMPT`, `memoryPrompt`, `history` flow into `VoiceSessionOptions`.

---

## Phase 3 — LORD LIVE (optional native S2S) opt-in

Goal: Enable Gemini Live / OpenAI Realtime behind feature flags without affecting the zero-cost default.

Tasks:
1. Add env gates: `VOICE_ENABLE_GEMINI_LIVE`, `VOICE_ENABLE_OPENAI_REALTIME`, `VOICE_PROVIDER_PREFERENCE`, `VOICE_FALLBACK_TO_FISH_AUDIO`, `VOICE_ENABLE_LORD_LIVE`.
2. Add optional authenticated server routes `/api/voice/gemini-live` and `/api/voice/openai-realtime` (only when flag + key present), reusing `requireSupabaseRequestAuth`.
3. Add user-facing mode toggle (LORD LIVE vs LORD CUSTOM VOICE), persisted like `voice_id`, gated by `lordLiveEnabled`.
4. Benchmark per `docs/VOICE_BENCHMARK_METHODOLOGY.md`; enable `lordLiveEnabled=true` by default only if targets are met.
5. Add `gemini-live.test.ts` and `openai-realtime.test.ts` suites.

Exit criteria:
- LORD LIVE disabled by default; opt-in requires flag + key.
- Fallback to fish-audio works when LORD LIVE provider is unavailable.
- No regression to Phase 2 behavior.

---

## Phase 4 — Observability & hardening

Tasks:
1. Health-check dashboard: `healthCheckAll()` on startup and on provider failure; surface degraded/unavailable state in Voice Studio.
2. Per-provider cost display in settings (session cost + daily usage vs limit).
3. Session recovery: on reconnect, rebuild `VoiceSessionOptions` from Supabase history + settings and restart active adapter.
4. Integration tests covering fallback chains (gemini → fish-audio, openai → fish-audio, all unavailable → voice disabled error).

---

## Phase ordering & rollback

| Phase | Reversible? | Rollback action |
|-------|-------------|-----------------|
| 1 (abstraction) | ✅ Yes | Delete `src/lib/voice/providers/`; nothing imports it. |
| 2 (wiring) | ⚠️ Partially | Revert `WakeWordProvider`/`/voice` to direct `VoicePipeline`. |
| 3 (LORD LIVE) | ✅ Yes | Set `VOICE_ENABLE_GEMINI_LIVE=false` / `VOICE_ENABLE_OPENAI_REALTIME=false`; remove optional routes. |
| 4 (observability) | ✅ Yes | Revert dashboard/cost UI additions. |

### Phase 2 Rollback Details

To revert Phase 2 integration:

1. **Restore `WakeWordProvider.tsx`** to call `VoicePipeline` methods directly (`pipelineRef.current.startConversation()`, `.stop()`, `.submitText()`, `.interrupt()`, `.setVoiceId()`, `.setVoiceOutput()`) instead of routing through `VoiceOrchestrator`.

2. **Remove the orchestrator/adapter creation** from `wirePipeline()` — delete the `createFishAudioAdapter`, `createVoiceOrchestrator`, and related refs.

3. **Remove `voiceMode`, `setVoiceMode`, `lordLiveAvailable`** from the `WakeWordContextValue` interface and context value.

4. **Restore `/voice.tsx`** to remove the mode selector button and mode indicator text.

5. **Revert `FishAudioAdapter`** constructor to remove `externalPipeline` parameter, and `startSession` to not chain callbacks.

6. **Revert `types.ts`** to remove `rawStatus` from `VoiceProviderEvent`.

7. **Revert `orchestrator.ts`** to remove the public `isProviderAvailable` method.

After rollback, no code imports `src/lib/voice/providers/` and runtime behavior is identical to pre-Phase 2.
