# LORD AI — Voice Architecture Risks

**Scope:** Hybrid voice provider architecture (Fish Audio default + optional Gemini Live / OpenAI Realtime).

---

## 1. Risk register

| ID | Risk | Likelihood | Impact | Owner / mitigation |
|----|------|------------|--------|--------------------|
| R1 | Provider API key accidentally committed to client bundle or logged | Low | High | Keys read only via `process.env` in server routes (`FISH_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`). Adapters contain no credentials. Code review + pre-commit secret scanning. |
| R2 | LORD LIVE cost exceeds budget (Gemini Live / OpenAI Realtime metered) | Medium | High | Per-provider `costTracker` with `maxDailyCostUsd` / `maxRequestCostUsd`; provider disabled when exceeded; fallback to fish-audio. LORD LIVE disabled by default. |
| R3 | Optional provider route (Gemini/OpenAI) added without auth middleware | Low | High | All new routes must reuse `requireSupabaseRequestAuth`. Security review before merging any provider route. |
| R4 | Fish Audio pipeline behavior changes when wrapped by adapter | Low | Medium | `FishAudioAdapter` delegates 1:1 to existing `VoicePipeline`; full existing test suite (648 tests) runs unchanged. Phase 1 adds zero runtime changes. |
| R5 | `voice_id` spoofing / untrusted voice used for TTS | Low | Medium | `voice_id` validated against Supabase `fish_voice_catalog` allowlist (`isTrustedFishVoiceId`) on settings write and TTS route. Native S2S voices never mapped to Fish IDs. |
| R6 | Fallback chain fails silently (all providers unavailable) | Low | Medium | Orchestrator throws a clear "No voice provider is available" error; UI surfaces it. `voiceEnabled=false` path throws "Voice is disabled by feature flag." |
| R7 | Cost tracker resets on server redeploy/cold start (per-process) | Medium | Low | Best-effort estimate only; limits are guards, not hard billing enforcement. Acceptable for zero-cost tier. |
| R8 | Browser SpeechRecognition sends audio to OS/browser vendor | Low | Low | Existing behavior, not introduced by migration. Documented; users advised not to speak secrets via voice. |
| R9 | Provider-side logging of transcripts (Gemini/OpenAI) | Medium | Low | Out of adapter scope; governed by provider terms. Users should not speak secrets via voice. |
| R10 | Interruption race (audio + queue + abort controllers) | Medium | Medium | `interrupt()` stops audio, clears TTS queue, aborts in-flight request; orchestrator serializes via `stopSession()` before `startSession()`. Existing `VoicePipeline.interrupt()` logic preserved. |

---

## 2. Risk appetite

- **Zero-cost default must never incur paid provider usage.** `gemini-live` and `openai-realtime` are disabled unless `VOICE_ENABLE_GEMINI_LIVE`/`VOICE_ENABLE_OPENAI_REALTIME=true` AND the corresponding server API key is present AND within cost limits. If any condition fails, the adapter reports `not-configured`/`unavailable` and the orchestrator falls back to fish-audio (free tier, $0).
- **No provider keys in the browser.** Non-negotiable. Violation = security incident.
- **Existing behavior preserved.** The 4 Fish Audio voice IDs, `VoicePipeline`, `/api/chat`, `/api/voice/tts`, Supabase schema, and user settings are unchanged through Phase 1.

---

## 3. Monitoring & kill switches

| Signal | Source | Action |
|--------|--------|--------|
| `isConfigured() === false` for fish-audio | `feature-flags.ts` / `apiKeyPresent` | Voice disabled error; surface in UI |
| Provider cost limit hit | `costTracker.withinLimits` | Provider marked unavailable; fallback to fish-audio |
| `healthCheck()` returns `unavailable`/`not-configured` | `VoiceOrchestrator.healthCheckAll()` | Don't select that provider; surface degraded state |
| `voiceEnabled === false` | `getVoiceFeatureFlags()` | Voice disabled by feature flag error |

Kill switch: set `VOICE_ENABLE_VOICE=false` (or remove `FISH_API_KEY`) to disable all voice at the feature-flag layer without code changes.
