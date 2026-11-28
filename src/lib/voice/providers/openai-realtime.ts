// Placeholder for a future OpenAI Realtime adapter. No connection or audio
// transport is implemented, so this provider always reports unavailable.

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
import { recordProviderCost } from "./feature-flags";

export class OpenAIRealtimeAdapter extends BaseVoiceProvider implements VoiceProviderAdapter {
  readonly kind: VoiceProviderKind = "openai-realtime";
  readonly name = "OpenAI Realtime (coming soon)";
  readonly capabilities: VoiceProviderCapability = {
    nativeSpeechToSpeech: false,
    supportsInterruption: false,
    supportsContinuousStreaming: false,
    freeTier: false, // OpenAI Realtime is a paid metered API
  };

  isConfigured(): boolean {
    return false;
  }

  async healthCheck(): Promise<ProviderHealth> {
    const started = Date.now();
    return {
      kind: this.kind,
      status: "not-configured",
      latencyMs: Date.now() - started,
      reason: "OpenAI Realtime voice connections are not implemented yet.",
    };
  }

  async startSession(options: VoiceSessionOptions): Promise<void> {
    if (!this.isConfigured()) {
      throw new Error("OpenAI Realtime is coming soon and cannot start a voice session yet.");
    }
    this.stopSession();
    this.setSession(options);
    this.status("listening");
  }

  async stopSession(): Promise<void> {
    super.stopSession();
    this.status("idle");
  }

  async sendText(_text: string): Promise<void> {
    throw new Error("OpenAI Realtime is coming soon and cannot process voice input yet.");
  }

  async interrupt(): Promise<void> {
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
