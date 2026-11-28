// Fish Audio provider adapter.
//
// Wraps the existing VoicePipeline (Web Speech STT -> /api/chat OpenRouter ->
// /api/voice/tts Fish Audio -> HTMLAudio playback) behind the VoiceProviderAdapter
// interface. This is the zero-cost default and the fallback for all other
// providers. No new network calls, credentials, or paid services are introduced.

import { VoicePipeline } from "@/lib/voice/voice-pipeline";
import type { LordMode } from "@/lib/modes";
import type {
  ProviderHealth,
  VoiceMessage,
  VoiceProviderAdapter,
  VoiceProviderCapability,
  VoiceProviderEvent,
  VoiceProviderKind,
  VoiceProviderStatus,
  VoiceSessionOptions,
} from "./types";
import { BaseVoiceProvider } from "./base";
import { isProviderAvailable, recordProviderCost } from "./feature-flags";

type PipelineFactory = (options: {
  mode: LordMode;
  autoSpeak: boolean;
  voiceRate: number;
  voiceId: string | null;
}) => VoicePipeline;

export class FishAudioAdapter extends BaseVoiceProvider implements VoiceProviderAdapter {
  readonly kind: VoiceProviderKind = "fish-audio";
  readonly name = "Fish Audio (existing pipeline)";
  readonly capabilities: VoiceProviderCapability = {
    nativeSpeechToSpeech: false,
    supportsInterruption: true,
    supportsContinuousStreaming: true,
    freeTier: true,
  };

  private pipeline: VoicePipeline | null = null;
  private factory: PipelineFactory;
  private options: VoiceSessionOptions | null = null;
  private externalPipeline: VoicePipeline | null = null;

  constructor(factory?: PipelineFactory, externalPipeline?: VoicePipeline) {
    super();
    this.factory =
      factory ??
      ((params) =>
        new VoicePipeline(params.mode, params.autoSpeak, params.voiceRate, params.voiceId));
    this.externalPipeline = externalPipeline ?? null;
  }

  isConfigured(): boolean {
    return isProviderAvailable("fish-audio");
  }

  async healthCheck(): Promise<ProviderHealth> {
    const started = Date.now();
    try {
      const configured = this.isConfigured();
      if (!configured) {
        return {
          kind: this.kind,
          status: "not-configured",
          latencyMs: Date.now() - started,
          reason: "Fish Audio is not configured (FISH_API_KEY missing or flag disabled).",
        };
      }
      return {
        kind: this.kind,
        status: "healthy",
        latencyMs: Date.now() - started,
      };
    } catch (error) {
      return {
        kind: this.kind,
        status: "unavailable",
        latencyMs: Date.now() - started,
        reason: error instanceof Error ? error.message : "Health check failed.",
      };
    }
  }

  async startSession(options: VoiceSessionOptions): Promise<void> {
    if (!this.isConfigured()) {
      throw new Error("Fish Audio provider is not configured.");
    }
    this.stopSession();
    this.options = options;

    const pipeline =
      this.externalPipeline ??
      this.factory({
        mode: options.mode,
        autoSpeak: options.autoSpeak,
        voiceRate: options.voiceRate,
        voiceId: options.voiceId,
      });
    pipeline.setPageContext(options.pageContext);

    // Chain with any callbacks already wired by the application so both the
    // orchestrator event stream and the existing UI receive notifications.
    const prevOnStatusChange = pipeline.onStatusChange;
    const prevOnTranscript = pipeline.onTranscript;
    const prevOnResponse = pipeline.onResponse;
    const prevOnError = pipeline.onError;
    const prevOnMessagesChange = pipeline.onMessagesChange;
    const prevOnControlCommand = pipeline.onControlCommand;
    const prevOnConversationChange = pipeline.onConversationChange;

    pipeline.onStatusChange = (status) => {
      this.status(this.mapPipelineStatus(status), status);
      if (status === "error") this.error("Voice pipeline error.");
      prevOnStatusChange?.(status);
    };
    pipeline.onTranscript = (text) => {
      this.transcript(text);
      prevOnTranscript?.(text);
    };
    pipeline.onResponse = (text) => {
      if (!text) return;
      const message: VoiceMessage = { id: crypto.randomUUID(), role: "assistant", text };
      this.response(message);
      prevOnResponse?.(text);
    };
    pipeline.onError = (message) => {
      this.error(message);
      prevOnError?.(message);
    };
    pipeline.onMessagesChange = (messages) => {
      for (const message of messages) {
        if (message.role === "assistant") {
          this.response(message);
        }
      }
      prevOnMessagesChange?.(messages);
    };
    pipeline.onControlCommand = (text) => {
      this.command(text);
      prevOnControlCommand?.(text);
      return true;
    };
    pipeline.onConversationChange = (conversationId) => {
      prevOnConversationChange?.(conversationId);
    };

    this.pipeline = pipeline;
    this.setSession(options);
    pipeline.startConversation();
    this.status("listening");
  }

  async stopSession(): Promise<void> {
    const active = this.pipeline ?? this.externalPipeline;
    active?.stop();
    // Only null pipeline instances we created via the factory. Externally
    // supplied pipelines remain owned by the caller (e.g. WakeWordProvider).
    if (this.pipeline) this.pipeline = null;
    this.options = null;
    super.stopSession();
  }

  async sendText(text: string): Promise<void> {
    const pipeline = this.pipeline ?? this.externalPipeline;
    if (!pipeline) throw new Error("Fish Audio session is not active.");
    await pipeline.submitText(text);
  }

  async interrupt(): Promise<void> {
    const pipeline = this.pipeline ?? this.externalPipeline;
    pipeline?.interrupt();
    this.interruptEvent();
    this.status("idle");
  }

  setVoiceId(voiceId: string | null): void {
    const pipeline = this.pipeline ?? this.externalPipeline;
    pipeline?.setVoiceId(voiceId);
    if (this.options) this.options.voiceId = voiceId;
  }

  setVoiceRate(voiceRate: number): void {
    const pipeline = this.pipeline ?? this.externalPipeline;
    pipeline?.setVoiceRate(voiceRate);
    if (this.options && Number.isFinite(voiceRate)) {
      this.options.voiceRate = Math.min(2, Math.max(0.5, voiceRate));
    }
  }

  setVoiceOutput(enabled: boolean): void {
    const pipeline = this.pipeline ?? this.externalPipeline;
    pipeline?.setVoiceOutput(enabled);
    if (this.options) this.options.autoSpeak = enabled;
  }

  onEvent(handler: (event: VoiceProviderEvent) => void): void {
    super.onEvent(handler);
  }

  getPipeline(): VoicePipeline | null {
    return this.pipeline ?? this.externalPipeline;
  }

  getSessionCostUsd(): number {
    return super.getSessionCostUsd();
  }

  private mapPipelineStatus(status: string): VoiceProviderStatus {
    switch (status) {
      case "command_listening":
      case "wake_listening":
        return "listening";
      case "processing":
        return "thinking";
      case "speaking":
        return "speaking";
      case "paused":
        return "paused";
      case "error":
        return "error";
      case "disabled":
      case "ended":
        return "idle";
      default:
        return "idle";
    }
  }

  /** Record the estimated cost of a TTS segment. Fish Audio free tier = 0. */
  recordSegmentCost(segmentChars: number): void {
    // s2.1-pro-free is a free-tier Fish Audio model. Cost is recorded as 0
    // so usage is tracked without fabricating a price.
    recordProviderCost("fish-audio", 0);
  }
}

export function createFishAudioAdapter(
  factory?: PipelineFactory,
  externalPipeline?: VoicePipeline,
): FishAudioAdapter {
  return new FishAudioAdapter(factory, externalPipeline);
}
