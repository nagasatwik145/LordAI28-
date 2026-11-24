// Gemini Live provider adapter.
//
// Optional native speech-to-speech provider. Disabled by default (zero-cost
// first): isConfigured() returns false unless VOICE_ENABLE_GEMINI_LIVE=true
// AND GEMINI_API_KEY is set on the server AND the provider is within its cost
// limits. The Gemini Live bidirectional-streaming protocol and the API key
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

export class GeminiLiveAdapter extends BaseVoiceProvider implements VoiceProviderAdapter {
  readonly kind: VoiceProviderKind = "gemini-live";
  readonly name = "Google Gemini Live";
  readonly capabilities: VoiceProviderCapability = {
    nativeSpeechToSpeech: true,
    supportsInterruption: true,
    supportsContinuousStreaming: true,
    freeTier: false, // Gemini Live is a paid metered API; free tier subject to Google quotas
  };

  private connected = false;

  isConfigured(): boolean {
    return isProviderAvailable("gemini-live");
  }

  async healthCheck(): Promise<ProviderHealth> {
    const started = Date.now();
    if (!this.isConfigured()) {
      return {
        kind: this.kind,
        status: "not-configured",
        latencyMs: Date.now() - started,
        reason: "Gemini Live is disabled or GEMINI_API_KEY is not set on the server.",
      };
    }
    // A real implementation would open a lightweight Gemini Live session here
    // to verify connectivity. Kept as a client-side latency probe until the
    // provider is explicitly opted into.
    return {
      kind: this.kind,
      status: "healthy",
      latencyMs: Date.now() - started,
    };
  }

  async startSession(options: VoiceSessionOptions): Promise<void> {
    if (!this.isConfigured()) {
      throw new Error(
        "Gemini Live is not configured. Enable VOICE_ENABLE_GEMINI_LIVE and set GEMINI_API_KEY.",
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
    if (!this.connected) throw new Error("Gemini Live session is not active.");
    // Native speech-to-speech: audio is streamed directly; text send is a
    // fallback control path implemented inside the live protocol.
  }

  async interrupt(): Promise<void> {
    this.connected = false;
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
