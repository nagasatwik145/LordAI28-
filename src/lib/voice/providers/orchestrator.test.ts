import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./feature-flags", () => ({
  isProviderAvailable: vi.fn(() => true),
  getVoiceFeatureFlags: vi.fn(() => ({
    voiceEnabled: true,
    customVoiceEnabled: true,
    lordLiveEnabled: false,
    providerPreference: "auto",
    fallbackToFishAudio: true,
    costLimits: {},
  })),
  defaultProvider: vi.fn((kind: "auto" | string) => (kind === "auto" ? "fish-audio" : kind)),
  isNativeSpeechToSpeech: vi.fn(
    (kind: string) => kind === "gemini-live" || kind === "openai-realtime",
  ),
  recordProviderCost: vi.fn(),
  providerCostSnapshot: vi.fn(() => ({ dailyUsd: 0, requests: 0, lastRequestAt: null })),
}));

import {
  VoiceFeatureFlags,
  isProviderAvailable,
  getVoiceFeatureFlags,
  defaultProvider,
} from "./feature-flags";
import { VoiceOrchestrator } from "./orchestrator";
import type { VoiceProviderAdapter, VoiceProviderCapability, VoiceProviderKind } from "./types";

const options = {
  userId: "user-1",
  mode: "balanced" as const,
  voiceId: null,
  voiceRate: 1,
  autoSpeak: true,
  pageContext: "LORD AI",
  systemPrompt: "You are LORD.",
  memoryPrompt: "",
  history: [],
};

type AdapterMock = {
  isConfigured: ReturnType<typeof vi.fn>;
  startSession: ReturnType<typeof vi.fn>;
  stopSession: ReturnType<typeof vi.fn>;
  sendText: ReturnType<typeof vi.fn>;
  interrupt: ReturnType<typeof vi.fn>;
  setVoiceId: ReturnType<typeof vi.fn>;
  setVoiceRate: ReturnType<typeof vi.fn>;
  setVoiceOutput: ReturnType<typeof vi.fn>;
  onEvent: ReturnType<typeof vi.fn>;
  getSessionCostUsd: ReturnType<typeof vi.fn>;
  healthCheck: ReturnType<typeof vi.fn>;
  kind: VoiceProviderKind;
  name: string;
  capabilities: VoiceProviderCapability;
  [key: string]: unknown;
};

function makeAdapter(
  kind: VoiceProviderKind,
  overrides: Record<string, unknown> = {},
): AdapterMock {
  return {
    kind,
    name: `mock-${kind}`,
    capabilities: {
      nativeSpeechToSpeech: false,
      supportsInterruption: true,
      supportsContinuousStreaming: false,
      freeTier: true,
    },
    isConfigured: vi.fn(() => true),
    startSession: vi.fn().mockResolvedValue(undefined),
    stopSession: vi.fn().mockResolvedValue(undefined),
    sendText: vi.fn().mockResolvedValue(undefined),
    interrupt: vi.fn().mockResolvedValue(undefined),
    setVoiceId: vi.fn(),
    setVoiceRate: vi.fn(),
    setVoiceOutput: vi.fn(),
    onEvent: vi.fn(),
    getSessionCostUsd: vi.fn(() => 0),
    healthCheck: vi.fn().mockResolvedValue({ kind, status: "healthy", latencyMs: 0 }),
    ...overrides,
  } as AdapterMock;
}

function makeAdapters(): Record<VoiceProviderKind, VoiceProviderAdapter> {
  return {
    "fish-audio": makeAdapter("fish-audio"),
    "gemini-live": makeAdapter("gemini-live"),
    "openai-realtime": makeAdapter("openai-realtime"),
  } as Record<VoiceProviderKind, VoiceProviderAdapter>;
}

describe("VoiceOrchestrator", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(isProviderAvailable).mockImplementation(() => true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("starts a session with fish-audio by default (zero-cost default)", async () => {
    const adapters = makeAdapters();
    const orchestrator = new VoiceOrchestrator({ adapters });
    const kind = await orchestrator.startSession(options);
    expect(kind).toBe("fish-audio");
    expect(adapters["fish-audio"].startSession).toHaveBeenCalledOnce();
    expect(orchestrator.getActiveProvider()).toBe("fish-audio");
    expect(orchestrator.isSessionActive()).toBe(true);
  });

  it("uses an explicit available provider when requested", async () => {
    const adapters = makeAdapters();
    vi.mocked(isProviderAvailable).mockReturnValue(true);
    const orchestrator = new VoiceOrchestrator({ adapters });
    const kind = await orchestrator.startSession(options, "gemini-live");
    expect(kind).toBe("gemini-live");
    expect(adapters["gemini-live"].startSession).toHaveBeenCalledOnce();
  });

  it("falls back to fish-audio when the preferred provider is unavailable", async () => {
    const adapters = makeAdapters();
    // gemini-live unavailable, fish-audio available.
    vi.mocked(isProviderAvailable).mockImplementation((kind) => kind === "fish-audio");
    const orchestrator = new VoiceOrchestrator({ adapters });
    const kind = await orchestrator.startSession(options, "gemini-live");
    expect(kind).toBe("fish-audio");
    expect(adapters["fish-audio"].startSession).toHaveBeenCalledOnce();
  });

  it("preserves session options when a selected provider fails and Fish Audio fallback starts", async () => {
    const adapters = makeAdapters();
    adapters["gemini-live"] = makeAdapter("gemini-live", {
      startSession: vi.fn().mockRejectedValue(new Error("provider connection failed")),
    }) as unknown as VoiceProviderAdapter;
    const orchestrator = new VoiceOrchestrator({ adapters });

    await expect(orchestrator.startSession(options, "gemini-live")).resolves.toBe("fish-audio");
    expect(adapters["fish-audio"].startSession).toHaveBeenCalledWith(options);
  });

  it("throws when no provider is available", async () => {
    const adapters = makeAdapters();
    vi.mocked(isProviderAvailable).mockReturnValue(false);
    const orchestrator = new VoiceOrchestrator({ adapters });
    await expect(orchestrator.startSession(options)).rejects.toThrow(/No voice provider/);
  });

  it("stops the active session", async () => {
    const adapters = makeAdapters();
    const orchestrator = new VoiceOrchestrator({ adapters });
    await orchestrator.startSession(options);
    await orchestrator.stopSession();
    expect(adapters["fish-audio"].stopSession).toHaveBeenCalledOnce();
    expect(orchestrator.isSessionActive()).toBe(false);
    expect(orchestrator.getActiveProvider()).toBe(null);
  });

  it("sends text through the active adapter", async () => {
    const adapters = makeAdapters();
    const orchestrator = new VoiceOrchestrator({ adapters });
    await orchestrator.startSession(options);
    await orchestrator.sendText("Hello LORD");
    expect(adapters["fish-audio"].sendText).toHaveBeenCalledWith("Hello LORD");
  });

  it("interrupts the active adapter and relays an interrupt event", async () => {
    const adapters = makeAdapters();
    const onEvent = vi.fn();
    const orchestrator = new VoiceOrchestrator({ adapters, onEvent });
    await orchestrator.startSession(options);
    await orchestrator.interrupt();
    expect(adapters["fish-audio"].interrupt).toHaveBeenCalledOnce();
    expect(onEvent).toHaveBeenCalledWith({ type: "interrupt" });
  });

  it("setVoiceId and setVoiceOutput propagate to the active adapter", async () => {
    const adapters = makeAdapters();
    const orchestrator = new VoiceOrchestrator({ adapters });
    await orchestrator.startSession(options);
    orchestrator.setVoiceId("voice-x");
    orchestrator.setVoiceOutput(false);
    expect(adapters["fish-audio"].setVoiceId).toHaveBeenCalledWith("voice-x");
    expect(adapters["fish-audio"].setVoiceOutput).toHaveBeenCalledWith(false);
  });

  it("switchProvider changes the active adapter", async () => {
    const adapters = makeAdapters();
    const orchestrator = new VoiceOrchestrator({ adapters });
    await orchestrator.startSession(options);
    const kind = await orchestrator.switchProvider("fish-audio");
    expect(kind).toBe("fish-audio");
  });

  it("healthCheckAll returns health for every provider", async () => {
    const adapters = makeAdapters();
    const orchestrator = new VoiceOrchestrator({ adapters });
    const health = await orchestrator.healthCheckAll();
    expect(health).toHaveLength(3);
    expect(adapters["fish-audio"].healthCheck).toHaveBeenCalledOnce();
  });

  it("relays adapter events to listeners", async () => {
    const adapters = makeAdapters();
    const onEvent = vi.fn();
    const orchestrator = new VoiceOrchestrator({ adapters, onEvent });
    await orchestrator.startSession(options);
    (adapters["fish-audio"] as unknown as AdapterMock).onEvent.mock.calls[0][0]({
      type: "transcript",
      text: "hey lord",
    });
    expect(onEvent).toHaveBeenCalledWith({ type: "transcript", text: "hey lord" });
  });

  it("throws when voice is disabled by feature flag", async () => {
    const adapters = makeAdapters();
    vi.mocked(getVoiceFeatureFlags).mockReturnValueOnce({
      voiceEnabled: false,
    } as VoiceFeatureFlags);
    const orchestrator = new VoiceOrchestrator({ adapters });
    await expect(orchestrator.startSession(options)).rejects.toThrow(/Voice is disabled/);
  });
});
