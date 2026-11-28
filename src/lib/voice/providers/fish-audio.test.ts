import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/authenticated-fetch", () => ({ authenticatedFetch: vi.fn() }));
vi.mock("@/lib/api-config", () => ({ getApiBaseUrl: vi.fn(() => "") }));
vi.mock("./feature-flags", () => ({
  isProviderAvailable: vi.fn(() => true),
  recordProviderCost: vi.fn(),
}));

import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { getApiBaseUrl } from "@/lib/api-config";
import { isProviderAvailable } from "./feature-flags";

import {
  VoiceControlCommand,
  VoiceMessage,
  VoicePipeline,
  VoicePipelineStatus,
} from "@/lib/voice/voice-pipeline";
import { FishAudioAdapter, createFishAudioAdapter } from "./fish-audio";

const options = {
  userId: "user-1",
  conversationId: "conv-1",
  mode: "balanced" as const,
  voiceId: "9588f14d88ab4ad2b0e43d3edd6f4e0c",
  voiceRate: 1,
  autoSpeak: true,
  pageContext: "LORD AI",
  systemPrompt: "You are LORD.",
  memoryPrompt: "",
  history: [],
};

type PipelineOverrides = Partial<{
  onStatusChange: VoicePipeline["onStatusChange"];
  onTranscript: VoicePipeline["onTranscript"];
  onResponse: VoicePipeline["onResponse"];
  onError: VoicePipeline["onError"];
  onMessagesChange: VoicePipeline["onMessagesChange"];
  onControlCommand: VoicePipeline["onControlCommand"];
  onConversationChange: VoicePipeline["onConversationChange"];
  setPageContext: VoicePipeline["setPageContext"];
  setVoiceId: VoicePipeline["setVoiceId"];
  setVoiceRate: VoicePipeline["setVoiceRate"];
  setVoiceOutput: VoicePipeline["setVoiceOutput"];
  stop: VoicePipeline["stop"];
  startConversation: VoicePipeline["startConversation"];
  submitText: VoicePipeline["submitText"];
  interrupt: VoicePipeline["interrupt"];
}>;

function makePipeline(overrides: PipelineOverrides = {}): VoicePipeline {
  const pipeline = new VoicePipeline("balanced", true, 1, options.voiceId);
  pipeline.onStatusChange = overrides.onStatusChange ?? (() => {});
  pipeline.onTranscript = overrides.onTranscript ?? (() => {});
  pipeline.onResponse = overrides.onResponse ?? (() => {});
  pipeline.onError = overrides.onError ?? (() => {});
  pipeline.onMessagesChange = overrides.onMessagesChange ?? (() => {});
  pipeline.onControlCommand = overrides.onControlCommand ?? (() => true);
  pipeline.onConversationChange = overrides.onConversationChange ?? (() => {});
  pipeline.setPageContext = overrides.setPageContext ?? (() => {});
  pipeline.setVoiceId = overrides.setVoiceId ?? (() => {});
  pipeline.setVoiceRate = overrides.setVoiceRate ?? (() => {});
  pipeline.setVoiceOutput = overrides.setVoiceOutput ?? (() => {});
  pipeline.stop = overrides.stop ?? vi.fn();
  pipeline.startConversation = overrides.startConversation ?? vi.fn().mockResolvedValue(undefined);
  pipeline.submitText = overrides.submitText ?? vi.fn().mockResolvedValue(undefined);
  pipeline.interrupt = overrides.interrupt ?? vi.fn();
  return pipeline;
}

describe("FishAudioAdapter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(authenticatedFetch).mockReset();
    vi.mocked(getApiBaseUrl).mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is configured when FISH_API_KEY is present", async () => {
    const factory = vi.fn(() => makePipeline());
    const adapter = new FishAudioAdapter(factory);
    expect(adapter.isConfigured()).toBe(true);
    expect(adapter.getKind()).toBe("fish-audio");
    expect(adapter.capabilities.nativeSpeechToSpeech).toBe(false);
    expect(adapter.capabilities.supportsInterruption).toBe(true);
  });

  it("creates a default adapter via createFishAudioAdapter", () => {
    const adapter = createFishAudioAdapter();
    expect(adapter).toBeInstanceOf(FishAudioAdapter);
  });

  it("starts a session and wires pipeline callbacks", async () => {
    const startConversation = vi.fn().mockResolvedValue(undefined);
    const factory = vi.fn(() => makePipeline({ startConversation }));
    const adapter = new FishAudioAdapter(factory);
    await adapter.startSession(options);
    expect(factory).toHaveBeenCalledWith({
      mode: "balanced",
      autoSpeak: true,
      voiceRate: 1,
      voiceId: options.voiceId,
    });
    expect(startConversation).toHaveBeenCalledOnce();
  });

  it("stops the session", async () => {
    const factory = vi.fn(() => makePipeline());
    const adapter = new FishAudioAdapter(factory);
    await adapter.startSession(options);
    await adapter.stopSession();
    const pipeline = factory.mock.results[0].value as unknown as { stop: ReturnType<typeof vi.fn> };
    expect(pipeline.stop).toHaveBeenCalledOnce();
  });

  it("sends text through the pipeline", async () => {
    const submitText = vi.fn().mockResolvedValue(undefined);
    const factory = vi.fn(() => makePipeline({ submitText }));
    const adapter = new FishAudioAdapter(factory);
    await adapter.startSession(options);
    await adapter.sendText("Hello LORD");
    expect(submitText).toHaveBeenCalledWith("Hello LORD");
  });

  it("interrupts the pipeline", async () => {
    const interrupt = vi.fn();
    const factory = vi.fn(() => makePipeline({ interrupt }));
    const adapter = new FishAudioAdapter(factory);
    await adapter.startSession(options);
    await adapter.interrupt();
    expect(interrupt).toHaveBeenCalledOnce();
  });

  it("setVoiceId and setVoiceOutput propagate to pipeline", async () => {
    const setVoiceId = vi.fn();
    const setVoiceOutput = vi.fn();
    const factory = vi.fn(() => makePipeline({ setVoiceId, setVoiceOutput }));
    const adapter = new FishAudioAdapter(factory);
    await adapter.startSession(options);
    adapter.setVoiceId("other-voice");
    adapter.setVoiceOutput(false);
    expect(setVoiceId).toHaveBeenCalledWith("other-voice");
    expect(setVoiceOutput).toHaveBeenCalledWith(false);
  });

  it("updates the active pipeline speech speed", async () => {
    const setVoiceRate = vi.fn();
    const adapter = new FishAudioAdapter(() => makePipeline({ setVoiceRate }));
    await adapter.startSession(options);
    adapter.setVoiceRate(1.4);
    expect(setVoiceRate).toHaveBeenCalledWith(1.4);
  });

  it("getSessionCostUsd returns 0 for free-tier Fish Audio", async () => {
    const adapter = new FishAudioAdapter(() => makePipeline());
    expect(adapter.getSessionCostUsd()).toBe(0);
  });
});
