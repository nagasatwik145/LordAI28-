// Base voice provider adapter.
//
// Shared behavior: event fan-out, session lifecycle guards, cost tracking
// helpers, and safe no-op defaults for providers that are not configured.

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

interface CostSnapshot {
  totalUsd: number;
  requests: number;
}

export abstract class BaseVoiceProvider implements VoiceProviderAdapter {
  public abstract readonly kind: VoiceProviderKind;
  public abstract readonly name: string;
  public abstract readonly capabilities: VoiceProviderCapability;

  private handlers = new Set<(event: VoiceProviderEvent) => void>();
  private session: VoiceSessionOptions | null = null;
  private cost = { totalUsd: 0, requests: 0 };
  private startedAt: number | null = null;

  isConfigured(): boolean {
    return false;
  }

  async healthCheck(): Promise<ProviderHealth> {
    return {
      kind: this.kind,
      status: "not-configured",
      latencyMs: null,
      reason: `${this.name} is not configured (feature flag or server API key missing).`,
    };
  }

  async startSession(_options: VoiceSessionOptions): Promise<void> {
    throw new Error(`${this.name} is not available.`);
  }

  async stopSession(): Promise<void> {
    this.session = null;
    this.startedAt = null;
  }

  async sendText(_text: string): Promise<void> {
    throw new Error(`${this.name} is not available.`);
  }

  async interrupt(): Promise<void> {
    // No-op by default.
  }

  setVoiceId(_voiceId: string | null): void {
    // No-op by default.
  }

  setVoiceRate(_voiceRate: number): void {
    // No-op by default.
  }

  setVoiceOutput(_enabled: boolean): void {
    // No-op by default.
  }

  onEvent(handler: (event: VoiceProviderEvent) => void): void {
    this.handlers.add(handler);
  }

  getSessionCostUsd(): number {
    return this.cost.totalUsd;
  }

  protected emit(event: VoiceProviderEvent): void {
    for (const handler of this.handlers) {
      try {
        handler(event);
      } catch {
        // A listener must never break the provider.
      }
    }
  }

  protected setSession(options: VoiceSessionOptions): void {
    this.session = options;
    this.startedAt = Date.now();
    this.cost = { totalUsd: 0, requests: 0 };
  }

  protected recordCost(usd: number): void {
    if (!Number.isFinite(usd) || usd < 0) return;
    this.cost.totalUsd += usd;
    this.cost.requests += 1;
    this.emit({ type: "cost", costUsd: usd });
  }

  protected status(status: VoiceProviderStatus, rawStatus?: string): void {
    this.emit({ type: "status", status, rawStatus });
  }

  protected transcript(text: string): void {
    this.emit({ type: "transcript", text });
  }

  protected response(message: VoiceMessage): void {
    this.emit({ type: "response", message });
  }

  protected audioStart(): void {
    this.emit({ type: "audio-start" });
  }

  protected audioEnd(): void {
    this.emit({ type: "audio-end" });
  }

  protected command(text: string): void {
    this.emit({ type: "command", text });
  }

  protected error(message: string): void {
    this.emit({ type: "error", error: message });
  }

  protected interruptEvent(): void {
    this.emit({ type: "interrupt" });
  }

  getKind(): VoiceProviderKind {
    return this.kind;
  }

  getName(): string {
    return this.name;
  }

  getCapabilities(): VoiceProviderCapability {
    return this.capabilities;
  }

  getCostSnapshot(): CostSnapshot {
    return { ...this.cost };
  }
}
