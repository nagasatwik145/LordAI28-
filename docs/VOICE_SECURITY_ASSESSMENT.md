# LORD AI — Voice Security Assessment

**Scope:** Hybrid voice architecture (existing Fish Audio + OpenRouter pipeline + optional Gemini Live / OpenAI Realtime adapters).
**Core principle:** Zero provider API keys in the browser. All provider credentials are server-side only (`process.env`), accessed through authenticated routes.

---

## 1. Threat model

| Threat | Asset | Mitigation |
|--------|-------|------------|
| Provider API key exfiltration from client bundle | `FISH_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY` | Keys read only via `process.env` in server routes / server-side SDK. Never passed to client. Adapters hold no keys. |
| Unauthorized voice invocation | User conversations, `conversations`/`messages` tables | All voice routes guarded by `requireSupabaseRequestAuth` (Supabase JWT). Guest sessions allowed without DB writes but cannot call provider TTS/chat routes without auth. |
| Voice impersonation / spoofed voice_id | `fish_voice_catalog` allowlist | `voice_id` validated against Supabase `fish_voice_catalog` (`isTrustedFishVoiceId`) on settings write and TTS route. Native S2S voices are never mapped to Fish IDs. |
| Cost abuse / runaway spend | Provider daily/per-request cost | Per-provider `costTracker` with `maxDailyCostUsd` / `maxRequestCostUsd`. Provider disabled when limit exceeded; orchestrator falls back to fish-audio. |
| Sensitive tool execution via voice | Command Center agent tools | Voice does not bypass `src/lib/lord/agent.ts` permission layer. Sensitive tools execute through authenticated backend only. |
| Memory / PII leakage through provider | `memories` table, `systemPrompt`, `memoryPrompt` | Context assembled server-side by the app; sent to provider only within authenticated chat/TTS requests. No provider retains conversation context beyond the request unless the provider's own policy applies (out of scope). |
| Man-in-the-middle on provider traffic | TTS/chat request/response | Existing routes use HTTPS via `authenticatedFetch` / server fetch. |

---

## 2. Boundary enforcement (server vs. browser)

| Boundary | Enforced where | Status |
|----------|----------------|--------|
| `FISH_API_KEY` | `src/routes/api/voice/tts.ts` (server) | ✅ Server-only (`process.env.FISH_API_KEY`) |
| `OPENROUTER_API_KEY` | `src/lib/ai/config.ts` (server) | ✅ Server-only (`process.env.OPENROUTER_API_KEY`) |
| `GEMINI_API_KEY` | New optional route (server) | ✅ Not set in `.env`; unused unless opted in |
| `OPENAI_API_KEY` | New optional route (server) | ✅ Not set in `.env`; unused unless opted in |
| Adapter protocol details | `src/lib/voice/providers/*` (shared client/server code, but no keys) | ✅ Adapters contain protocol logic only; credentials live in server routes |
| Voice session context (`systemPrompt`, `memoryPrompt`, `history`) | App layer → `VoiceSessionOptions` → adapter | ✅ Assembled server-side / by app; never exposed to provider beyond the request |

---

## 3. New optional provider routes (Gemini Live / OpenAI Realtime)

These routes do not exist yet. When added, they must:

1. Be registered behind the same `requireSupabaseRequestAuth` middleware as `/api/chat` and `/api/voice/tts`.
2. Read `GEMINI_API_KEY` / `OPENAI_API_KEY` from `process.env` only (server-side).
3. Return a 403/503 when the corresponding feature flag (`VOICE_ENABLE_GEMINI_LIVE` / `VOICE_ENABLE_OPENAI_REALTIME`) is off or the key is missing — never fall back to an unauthenticated path.
4. Enforce per-provider cost limits before forwarding any request to the provider.
5. Never return provider API keys or raw provider credentials to the browser.

---

## 4. Voice identity allowlist

- Fish Audio `voice_id` must be one of the 4 trusted catalog IDs: Lord (`9588...`), Lord-Tutor (`9de0...`), Potato (`b5b2...`), Victor (`ef9c...`).
- `FISH_VOICE_ID` env (`3b23...`) is **not** in the approved catalog; treated as untrusted env fallback only and must not be used for TTS without explicit catalog approval.
- Native S2S provider voices (Gemini Live / OpenAI Realtime) are managed by the provider and are never mapped to Fish Audio IDs or exposed as Fish voices.

---

## 5. Residual risks (accepted / tracked)

| Risk | Severity | Disposition |
|------|----------|-------------|
| Provider-side logging of transcripts (Gemini/OpenAI) | Medium | Out of adapter scope; documented in provider terms. Users should not speak secrets via voice. |
| Browser SpeechRecognition may send audio to OS/browser vendor | Low | Existing behavior; not introduced by this migration. |
| Cost tracker resets on server redeploy/cold start | Low | Per-process estimates; limits are best-effort guards, not hard billing enforcement. |
| New provider route surface area | Medium | Mitigated by auth middleware + flag gating + not registered by default. |

---

## 6. Phase 2 Integration Security Verification

| Check | Status | Notes |
|-------|--------|-------|
| No provider API keys in browser | ✅ Verified | `FISH_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY` remain `process.env`-only on the server. `WakeWordProvider` and `/voice` page reference no keys. |
| All voice routes auth-guarded | ✅ Verified | `/api/chat` and `/api/voice/tts` retain `requireSupabaseRequestAuth`. Orchestrator runs client-side; no new routes introduced in Phase 2. |
| Voice identity allowlist enforced | ✅ Verified | `FishAudioAdapter` passes `voiceId` to existing `VoicePipeline` → `/api/voice/tts` → `isTrustedFishVoiceId` validation. |
| No duplicate sessions | ✅ Verified | `VoiceOrchestrator.startSession` calls `stopSession()` before starting a new one. `WakeWordProvider.stop()` routes through `orchestrator.stopSession()`. |
| No overlapping playback | ✅ Verified | Existing `VoicePipeline.interrupt()`/`stopSpeaking()` logic preserved; orchestrator serializes via adapter. |
| LORD personality preserved | ✅ Verified | `LORD_SYSTEM_PROMPT` passed unchanged via `VoiceSessionOptions.systemPrompt`. |
| Memory/context preserved | ✅ Verified | `history` and `conversationId` passed via `VoiceSessionOptions`; Supabase writes unchanged. |
| Guest access preserved | ✅ Verified | `userId` defaults to `""` when unauthenticated; pipeline handles guest flows as before. |
