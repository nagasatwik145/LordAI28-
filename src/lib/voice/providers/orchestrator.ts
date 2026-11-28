// Voice Orchestrator.
//
// Central provider-independent voice session manager. It owns:
//   - the active VoiceProviderAdapter session
//   - provider selection (LORD LIVE vs LORD CUSTOM VOICE, with fallback)
//   - interruption and audio-queue arbitration across providers
//   - per-provider cost tracking and graceful fallback
//   - health checks and session recovery
//
// The orchestrator never touches provider API keys or provider-specific
// protocols. LORD context (system instructions, memory, history, identity)
// is assembled by the application and passed into startSession().

import type { VoiceFeatureFlags } from "./feature-flags";
import {
  defaultProvider,
  getVoiceFeatureFlags,
  isNativeSpeechToSpeech,
  isProviderAvailable,
} from "./feature-flags";
import type {
  ProviderHealth,
  VoiceProviderAdapter,
  VoiceProviderEvent,
  VoiceProviderKind,
  VoiceProviderStatus,
  VoiceSessionOptions,
} from "./types";

export interface OrchestratorOptions {
  adapters: Record<VoiceProviderKind, VoiceProviderAdapter>;
  flags?: VoiceFeatureFlags;
  onEvent?: (event: VoiceProviderEvent) => void;
}

export class VoiceOrchestrator {
  private adapters: Record<VoiceProviderKind, VoiceProviderAdapter>;
  private flags: VoiceFeatureFlags;
  private activeKind: VoiceProviderKind | null = null;
  private activeAdapter: VoiceProviderAdapter | null = null;
  private options: VoiceSessionOptions | null = null;
  private eventHandlers = new Set<(event: VoiceProviderEvent) => void>();
  private fallbackAttempted = new Set<VoiceProviderKind>();

  constructor({ adapters, flags, onEvent }: OrchestratorOptions) {
    this.adapters = { ...adapters };
    this.flags = flags ?? getVoiceFeatureFlags();
    if (onEvent) this.onEvent(onEvent);
  }

  // ------------------------------------------------------------------ setup

  onEvent(handler: (event: VoiceProviderEvent) => void): void {
    this.eventHandlers.add(handler);
    for (const adapter of Object.values(this.adapters)) {
      adapter.onEvent((event) => this.relay(event));
    }
  }

  private relay(event: VoiceProviderEvent): void {
    if (event.type === "error" && this.activeAdapter && event.error) {
      this.handleProviderError(event.error);
    }
    for (const handler of this.eventHandlers) {
      try {
        handler(event);
      } catch {
        // Listeners must not break the orchestrator.
      }
    }
  }

  // ---------------------------------------------------------------- selection

  /** Resolve the provider to use for a session. */
  selectProvider(
    preference: VoiceProviderKind | "auto" = this.flags.providerPreference,
  ): VoiceProviderKind {
    const explicit = defaultProvider(preference);

    // Honor an explicit, available provider.
    if (this.isAvailable(explicit)) return explicit;

    // Auto mode: prefer LORD LIVE (native S2S) only when enabled and available,
    // otherwise the zero-cost Fish Audio pipeline.
    if (preference === "auto") {
      if (this.flags.lordLiveEnabled) {
        for (const kind of ["gemini-live", "openai-realtime"] as VoiceProviderKind[]) {
          if (this.isAvailable(kind)) return kind;
        }
      }
      if (this.isAvailable("fish-audio")) return "fish-audio";
    }

    // Last resort: any available provider.
    for (const kind of ["fish-audio", "gemini-live", "openai-realtime"] as VoiceProviderKind[]) {
      if (this.isAvailable(kind)) return kind;
    }
    return "fish-audio";
  }

  private isAvailable(kind: VoiceProviderKind): boolean {
    const adapter = this.adapters[kind];
    if (!adapter) return false;
    return adapter.isConfigured() && isProviderAvailable(kind);
  }

  /** Publicly report whether a provider is configured and available. */
  isProviderAvailable(kind: VoiceProviderKind): boolean {
    return this.isAvailable(kind);
  }

  // ---------------------------------------------------------------- session

  /** Start a voice session with the selected provider. */
  async startSession(
    options: VoiceSessionOptions,
    preference?: VoiceProviderKind | "auto",
  ): Promise<VoiceProviderKind> {
    if (!this.flags.voiceEnabled) {
      throw new Error("Voice is disabled by feature flag.");
    }
    const kind = this.selectProvider(preference);
    const adapter = this.adapters[kind];
    if (!adapter || !this.isAvailable(kind)) {
      if (
        this.flags.fallbackToFishAudio &&
        kind !== "fish-audio" &&
        this.isAvailable("fish-audio")
      ) {
        return this.startSession(options, "fish-audio");
      }
      throw new Error(`No voice provider is available for kind "${kind}".`);
    }

    // Stop any active session first.
    await this.stopSession();

    this.options = { ...options };
    this.activeKind = kind;
    this.activeAdapter = adapter;
    this.fallbackAttempted.clear();

    try {
      await adapter.startSession(this.options);
      adapter.onEvent((event) => this.relay(event));
      this.status(kind === "fish-audio" ? "listening" : "listening");
      return kind;
    } catch (error) {
      const sessionOptions = this.options;
      this.activeAdapter = null;
      this.activeKind = null;
      this.options = null;
      // Graceful fallback to the existing pipeline.
      if (
        kind !== "fish-audio" &&
        this.flags.fallbackToFishAudio &&
        this.isAvailable("fish-audio") &&
        !this.fallbackAttempted.has("fish-audio")
      ) {
        this.fallbackAttempted.add("fish-audio");
        return this.startSession(sessionOptions!, "fish-audio");
      }
      throw error;
    }
  }

  /** Stop the active session. */
  async stopSession(): Promise<void> {
    if (this.activeAdapter) {
      try {
        await this.activeAdapter.stopSession();
      } catch {
        // Stop must not throw.
      }
      this.activeAdapter = null;
    }
    this.activeKind = null;
    this.options = null;
  }

  /** Send recognized text (or a user turn) to the active provider. */
  async sendText(text: string): Promise<void> {
    if (!this.activeAdapter) throw new Error("No active voice session.");
    await this.activeAdapter.sendText(text);
  }

  /** Interrupt the active provider: stop audio, clear queue, abort request. */
  async interrupt(): Promise<void> {
    if (this.activeAdapter) {
      await this.activeAdapter.interrupt();
    }
    for (const handler of this.eventHandlers) {
      try {
        handler({ type: "interrupt" });
      } catch {
        // no-op
      }
    }
  }

  // ---------------------------------------------------------------- voice settings

  setVoiceId(voiceId: string | null): void {
    if (this.options) this.options.voiceId = voiceId;
    this.activeAdapter?.setVoiceId(voiceId);
  }

  setVoiceRate(voiceRate: number): void {
    if (this.options && Number.isFinite(voiceRate)) {
      this.options.voiceRate = Math.min(2, Math.max(0.5, voiceRate));
    }
    this.activeAdapter?.setVoiceRate(voiceRate);
  }

  setVoiceOutput(enabled: boolean): void {
    if (this.options) this.options.autoSpeak = enabled;
    this.activeAdapter?.setVoiceOutput(enabled);
  }

  // ---------------------------------------------------------------- switching

  /** Switch the active session to a different provider. */
  async switchProvider(kind: VoiceProviderKind): Promise<VoiceProviderKind> {
    if (!this.options) throw new Error("No active session to switch.");
    if (!this.isAvailable(kind)) {
      throw new Error(`Provider "${kind}" is not available.`);
    }
    await this.startSession(this.options, kind);
    return this.activeKind!;
  }

  // ---------------------------------------------------------------- health & cost

  async healthCheckAll(): Promise<ProviderHealth[]> {
    const results: ProviderHealth[] = [];
    for (const kind of ["fish-audio", "gemini-live", "openai-realtime"] as VoiceProviderKind[]) {
      results.push(await this.adapters[kind].healthCheck());
    }
    return results;
  }

  async healthCheck(kind: VoiceProviderKind): Promise<ProviderHealth> {
    return this.adapters[kind].healthCheck();
  }

  getActiveProvider(): VoiceProviderKind | null {
    return this.activeKind;
  }

  getActiveAdapter(): VoiceProviderAdapter | null {
    return this.activeAdapter;
  }

  getSessionCostUsd(): number {
    return this.activeAdapter?.getSessionCostUsd() ?? 0;
  }

  getFlags(): VoiceFeatureFlags {
    return { ...this.flags };
  }

  isSessionActive(): boolean {
    return this.activeAdapter !== null && this.options !== null;
  }

  // ---------------------------------------------------------------- internals

  private status(status: VoiceProviderStatus): void {
    this.relay({ type: "status", status });
  }

  private handleProviderError(error: string): void {
    const kind = this.activeKind;
    if (!kind || !this.options) return;
    // On provider failure, gracefully fall back to Fish Audio once.
    if (
      kind !== "fish-audio" &&
      this.flags.fallbackToFishAudio &&
      !this.fallbackAttempted.has("fish-audio") &&
      this.isAvailable("fish-audio")
    ) {
      this.fallbackAttempted.add("fish-audio");
      void this.startSession(this.options, "fish-audio").catch(() => {
        // Fallback failed; surface the original error.
      });
      return;
    }
    this.relay({ type: "error", error });
  }
}

export function createVoiceOrchestrator(options: OrchestratorOptions): VoiceOrchestrator {
  return new VoiceOrchestrator(options);
}

export type { VoiceProviderKind, VoiceSessionOptions, VoiceProviderEvent };
