// Placeholder for a future Gemini Live adapter. No connection or audio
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

export class GeminiLiveAdapter extends BaseVoiceProvider implements VoiceProviderAdapter {
  readonly kind: VoiceProviderKind = "gemini-live";
  readonly name = "Google Gemini Live (coming soon)";
  readonly capabilities: VoiceProviderCapability = {
    nativeSpeechToSpeech: false,
    supportsInterruption: false,
    supportsContinuousStreaming: false,
    freeTier: false, // Gemini Live is a paid metered API; free tier subject to Google quotas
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
      reason: "Gemini Live voice connections are not implemented yet.",
    };
  }

  async startSession(options: VoiceSessionOptions): Promise<void> {
    if (!this.isConfigured()) {
      throw new Error("Gemini Live is coming soon and cannot start a voice session yet.");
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
    throw new Error("Gemini Live is coming soon and cannot process voice input yet.");
  }

  async interrupt(): Promise<void> {
    this.interruptEvent();
    this.status("idle");
  }

  setVoiceId(_voiceId: string | null): void {
    // Native provider voices are managed by Gemini, never mapped to Fish IDs.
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

  /** Record an estimated Gemini Live cost; adapters set the actual price. */
  recordEstimatedCost(usd: number): void {
    recordProviderCost("gemini-live", usd);
  }
}

export function createGeminiLiveAdapter(): GeminiLiveAdapter {
  return new GeminiLiveAdapter();
}
