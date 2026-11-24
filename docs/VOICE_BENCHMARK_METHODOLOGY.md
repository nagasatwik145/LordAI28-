# LORD AI — Voice Benchmark Methodology

**Purpose:** Measure latency, cost, and reliability of the hybrid voice providers (Fish Audio default vs. optional Gemini Live / OpenAI Realtime) so LORD LIVE vs LORD CUSTOM VOICE selection and fallback behavior can be tuned against real user-facing metrics.

**Scope:** End-to-end voice turn: spoken input → provider response audio → playback start. Cost per turn and per day tracked against configured limits.

---

## 1. Metrics

| Metric | Definition | Target (CUSTOM VOICE) | Target (LORD LIVE) |
|--------|------------|-----------------------|---------------------|
| TTFA (time-to-first-audio) | User stops speaking → first audio byte played | ≤ 1.2 s | ≤ 0.8 s |
| TTRR (time-to-full-response) | User stops speaking → final audio completes | ≤ 3.0 s | ≤ 2.5 s |
| Interruption latency | `interrupt()` called → audio stopped + queue cleared | ≤ 0.3 s | ≤ 0.2 s |
| Cost per turn | `recordProviderCost(kind, usd)` per completed turn | $0.00 (fish-audio free tier) | ≤ $0.02 |
| Daily cost | Sum of `recordProviderCost` per provider per day | ≤ $5.00 | ≤ $5.00 |
| Fallback rate | Turns that fall back to fish-audio after provider failure | ≤ 1% | ≤ 5% (while optional) |
| Error rate | Turns ending in `error` event with no audio | ≤ 1% | ≤ 2% |

---

## 2. Test harness

Benchmarks run against a local build or a dedicated staging deployment with:
- `FISH_API_KEY` and `OPENROUTER_API_KEY` set (zero-cost baseline).
- `GEMINI_API_KEY` / `OPENAI_API_KEY` optionally set behind flags for LORD LIVE measurement.
- A scripted sequence of ~20 spoken utterances of varying length (short query, long explanation, tutor-style question, interruption mid-response).
- Each utterance measured through `VoiceOrchestrator` events: `transcript` → `response`/`text-delta` → `audio-start` → `audio-end` → `interrupt` / `error`.
- Timestamps recorded at orchestrator level (`VoiceOrchestratorEvent` `status` changes: `listening` → `thinking` → `speaking` → `idle`).

Benchmark client pseudo-flow:
```
for each utterance:
  t0 = now
  orchestrator.startSession(options)
  simulate STT transcript → orchestrator.sendText(text)
  record t_ttfa = first event with type audio-start
  record t_full = event audio-end
  record cost delta via getSessionCostUsd()
  (on 20% of turns, call orchestrator.interrupt() mid-response; record interruption latency)
  orchestrator.stopSession()
```

---

## 3. Cost measurement

- `VoiceProviderAdapter.getSessionCostUsd()` returns per-session cost recorded by the adapter via `recordProviderCost(kind, usd)`.
- Fish Audio free tier (`s2.1-pro-free`): cost recorded as `0` (tracked usage, $0 price).
- Gemini Live / OpenAI Realtime: adapters record the provider's actual per-minute/per-token price; benchmarks assert cost per turn ≤ target and daily accumulation ≤ `maxDailyCostUsd`.
- Cost snapshots via `providerCostSnapshot(kind)` before/after each benchmark run.

---

## 4. Test environments

| Environment | Purpose | Keys |
|-------------|---------|------|
| Local dev | Latency baseline, no network to provider | `FISH_API_KEY` only; Gemini/OpenAI disabled |
| Staging | Full hybrid incl. optional providers | All keys; flags toggled per run |
| Production shadow | Real traffic, fish-audio only | Existing keys; no LORD LIVE enabled |

---

## 5. How results drive configuration

- If LORD LIVE TTFA > target or cost/turn > target → keep `lordLiveEnabled=false` by default; expose as opt-in premium feature.
- If fallback rate > target for a provider → lower that provider's cost limit or disable until stability improves.
- If fish-audio TTFA consistently meets target → confirms zero-cost-first default is correct; no paid provider enabled by default.

---

## 6. Non-goals

- Benchmarking browser `SpeechRecognition` accuracy (STT engine is OS/browser-provided, out of adapter scope).
- Load testing provider rate limits (handled by provider-side quotas + cost limits).
- Measuring Supabase write latency (existing, out of voice-adapter scope).
