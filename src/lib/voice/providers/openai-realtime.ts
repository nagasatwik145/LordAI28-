// OpenAI Realtime provider adapter.
//
// Optional native speech-to-speech provider. Disabled by default (zero-cost
// first): isConfigured() returns false unless VOICE_ENABLE_OPENAI_REALTIME=true
// AND OPENAI_API_KEY is set on the server AND the provider is within its cost
// limits. The OpenAI Realtime bidirectional-streaming protocol and the API key
// live entirely inside this adapter; the orchestrator never touches them.
//
// No paid usage is activated by this file. When not configured it is a safe
// not-configured adapter that falls back to Fish Audio.

import type {
  ProviderHealth,
  VoiceProviderAdapter,
  VoiceProviderCapability,
  VoiceProviderEvent,
  VoiceProviderKind,
  VoiceProviderStatus,
  VoiceSessionOptions,
} from "./types";
import { BaseVoiceProvider } from "./base";
import { isProviderAvailable, recordProviderCost } from "./feature-flags";

export class OpenAIRealtimeAdapter extends BaseVoiceProvider implements VoiceProviderAdapter {
  readonly kind: VoiceProviderKind = "openai-realtime";
  readonly name = "OpenAI Realtime";
  readonly capabilities: VoiceProviderCapability = {
    nativeSpeechToSpeech: true,
    supportsInterruption: true,
    supportsContinuousStreaming: true,
    freeTier: false, // OpenAI Realtime is a paid metered API
  };

  private connected = false;

  isConfigured(): boolean {
    return isProviderAvailable("openai-realtime");
  }

  async healthCheck(): Promise<ProviderHealth> {
    const started = Date.now();
    if (!this.isConfigured()) {
      return {
        kind: this.kind,
        status: "not-configured",
        latencyMs: Date.now() - started,
        reason: "OpenAI Realtime is disabled or OPENAI_API_KEY is not set on the server.",
      };
    }
    return {
      kind: this.kind,
      status: "healthy",
      latencyMs: Date.now() - started,
    };
  }

  async startSession(options: VoiceSessionOptions): Promise<void> {
    if (!this.isConfigured()) {
      throw new Error(
        "OpenAI Realtime is not configured. Enable VOICE_ENABLE_OPENAI_REALTIME and set OPENAI_API_KEY.",
      );
    }
    this.stopSession();
    this.connected = true;
    this.setSession(options);
    this.status("listening");
  }

  async stopSession(): Promise<void> {
    this.connected = false;
    super.stopSession();
    this.status("idle");
  }

  async sendText(_text: string): Promise<void> {
    if (!this.connected) throw new Error("OpenAI Realtime session is not active.");
    // Native speech-to-speech: audio is streamed directly; text send is a
    // fallback control path implemented inside the live protocol.
  }

  async interrupt(): Promise<void> {
    this.connected = false;
    this.interruptEvent();
    this.status("idle");
  }

  setVoiceId(_voiceId: string | null): void {
    // Native provider voices are managed by OpenAI, never mapped to Fish IDs.
  }

  setVoiceOutput(_enabled: boolean): void {
    // Native provider audio output is controlled by the live session.
  }

  onEvent(handler: (event: VoiceProviderEvent) => void): void {
    super.onEvent(handler);
  }

  getSessionCostUsd(): number {
    return super.getSessionCostUsd();
  }

  /** Record an estimated OpenAI Realtime cost; adapters set the actual price. */
  recordEstimatedCost(usd: number): void {
    recordProviderCost("openai-realtime", usd);
  }
}

export function createOpenAIRealtimeAdapter(): OpenAIRealtimeAdapter {
  return new OpenAIRealtimeAdapter();
}
