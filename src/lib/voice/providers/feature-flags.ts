// Voice provider feature flags and per-provider cost tracking.
//
// Fish Audio + OpenRouter is the only implemented provider. Gemini Live and
// OpenAI Realtime remain unavailable until their connection transports exist.
//
// All reads are server-side (process.env). Nothing here exposes provider
// credentials to the browser.

import type { VoiceProviderKind } from "./types";

export interface ProviderCostLimits {
  enabled: boolean;
  maxDailyCostUsd: number;
  maxRequestCostUsd: number;
}

export interface VoiceFeatureFlags {
  voiceEnabled: boolean;
  customVoiceEnabled: boolean; // Fish Audio + OpenRouter (existing pipeline)
  lordLiveEnabled: boolean; // Native speech-to-speech (Gemini Live / OpenAI Realtime)
  providerPreference: VoiceProviderKind | "auto";
  costLimits: Record<VoiceProviderKind, ProviderCostLimits>;
  fallbackToFishAudio: boolean;
}

const DEFAULT_COST_LIMITS: ProviderCostLimits = {
  enabled: true,
  maxDailyCostUsd: 5,
  maxRequestCostUsd: 0.25,
};

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return value.toLowerCase() === "true" || value === "1";
}

function parsePref(value: string | undefined): VoiceProviderKind | "auto" {
  if (!value) return "auto";
  const v = value.toLowerCase().trim();
  if (v === "fish-audio" || v === "gemini-live" || v === "openai-realtime")
    return v as VoiceProviderKind;
  return "auto";
}

function parseNumber(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function apiKeyPresent(kind: VoiceProviderKind): boolean {
  switch (kind) {
    case "fish-audio":
      // Fish Audio pipeline is the default zero-cost voice pipeline in client & server
      return true;
    case "gemini-live":
      return Boolean(process.env.GEMINI_API_KEY?.trim());
    case "openai-realtime":
      return Boolean(process.env.OPENAI_API_KEY?.trim());
  }
}

export function getVoiceFeatureFlags(): VoiceFeatureFlags {
  const geminiEnabled =
    parseBool(process.env.VOICE_ENABLE_GEMINI_LIVE, false) && apiKeyPresent("gemini-live");
  const openaiEnabled =
    parseBool(process.env.VOICE_ENABLE_OPENAI_REALTIME, false) && apiKeyPresent("openai-realtime");

  return {
    voiceEnabled: parseBool(process.env.VOICE_ENABLE_VOICE, true),
    customVoiceEnabled: parseBool(process.env.VOICE_ENABLE_CUSTOM_VOICE, true),
    lordLiveEnabled: parseBool(process.env.VOICE_ENABLE_LORD_LIVE, false),
    providerPreference: parsePref(process.env.VOICE_PROVIDER_PREFERENCE),
    fallbackToFishAudio: parseBool(process.env.VOICE_FALLBACK_TO_FISH_AUDIO, true),
    costLimits: {
      "fish-audio": {
        enabled: parseBool(process.env.VOICE_FISH_AUDIO_ENABLED, true),
        maxDailyCostUsd: parseNumber(process.env.VOICE_FISH_AUDIO_MAX_DAILY_COST_USD, 5),
        maxRequestCostUsd: parseNumber(process.env.VOICE_FISH_AUDIO_MAX_REQUEST_COST_USD, 0.25),
      },
      "gemini-live": {
        enabled: geminiEnabled,
        maxDailyCostUsd: parseNumber(process.env.VOICE_GEMINI_LIVE_MAX_DAILY_COST_USD, 5),
        maxRequestCostUsd: parseNumber(process.env.VOICE_GEMINI_LIVE_MAX_REQUEST_COST_USD, 0.25),
      },
      "openai-realtime": {
        enabled: openaiEnabled,
        maxDailyCostUsd: parseNumber(process.env.VOICE_OPENAI_REALTIME_MAX_DAILY_COST_USD, 5),
        maxRequestCostUsd: parseNumber(
          process.env.VOICE_OPENAI_REALTIME_MAX_REQUEST_COST_USD,
          0.25,
        ),
      },
    },
  };
}

/** Provider availability: implemented provider, enabled flag, and cost budget. */
export function isProviderAvailable(kind: VoiceProviderKind): boolean {
  // Native providers are placeholders until their realtime transports exist.
  if (kind !== "fish-audio") return false;
  const flags = getVoiceFeatureFlags();
  const limit = flags.costLimits[kind];
  if (!limit.enabled) return false;
  if (!apiKeyPresent(kind)) return false;
  return costTracker.withinLimits(kind, limit);
}

export function isNativeSpeechToSpeech(kind: VoiceProviderKind): boolean {
  return kind === "gemini-live" || kind === "openai-realtime";
}

export function defaultProvider(kind: VoiceProviderKind | "auto"): VoiceProviderKind {
  if (kind && kind !== "auto") return kind;
  // Zero-cost default: existing Fish Audio pipeline.
  return "fish-audio";
}

// ---------------------------------------------------------------------------
// Per-process cost tracker. Resets on server redeploy/cold start. Costs are
// best-effort estimates recorded by adapters; they never block the app and
// only gate the specific provider that exceeded its limit.
// ---------------------------------------------------------------------------

interface ProviderUsage {
  dailyUsd: number;
  requests: number;
  lastRequestAt: number | null;
}

const usageByProvider = new Map<VoiceProviderKind, ProviderUsage>();

function usageFor(kind: VoiceProviderKind): ProviderUsage {
  let usage = usageByProvider.get(kind);
  if (!usage) {
    usage = { dailyUsd: 0, requests: 0, lastRequestAt: null };
    usageByProvider.set(kind, usage);
  }
  return usage;
}

const costTracker = {
  record(kind: VoiceProviderKind, usd: number): void {
    if (!Number.isFinite(usd) || usd < 0) return;
    const usage = usageFor(kind);
    usage.dailyUsd += usd;
    usage.requests += 1;
    usage.lastRequestAt = Date.now();
  },

  withinLimits(kind: VoiceProviderKind, limit: ProviderCostLimits): boolean {
    const usage = usageFor(kind);
    if (usage.dailyUsd >= limit.maxDailyCostUsd && usage.requests > 0) return false;
    return true;
  },

  snapshot(kind: VoiceProviderKind): ProviderUsage {
    return { ...usageFor(kind) };
  },

  reset(): void {
    usageByProvider.clear();
  },
};

export { costTracker };

export function recordProviderCost(kind: VoiceProviderKind, usd: number): void {
  costTracker.record(kind, usd);
}

export function providerCostSnapshot(kind: VoiceProviderKind): ProviderUsage {
  return costTracker.snapshot(kind);
}
