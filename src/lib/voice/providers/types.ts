// Hybrid voice provider contract.
//
// Every voice provider (Fish Audio, Gemini Live, OpenAI Realtime) implements
// VoiceProviderAdapter. The Voice Orchestrator depends only on this interface;
// provider-specific protocols, events, and credentials stay inside their
// adapters and are never touched by the orchestrator.
//
// LORD context (system instructions, memory, conversation history, user
// identity) is assembled by the application and passed into startSession.
//
// Zero-cost-first: isConfigured() returns false unless the provider's feature
// flag is on AND its server API key is present. Disabled providers are never
// selected by default and fall back to the existing Fish Audio pipeline.

import type { LordMode } from "@/lib/modes";

export type VoiceProviderKind = "fish-audio" | "gemini-live" | "openai-realtime";

export type VoiceProviderStatus =
  | "idle"
  | "listening"
  | "thinking"
  | "speaking"
  | "paused"
  | "error"
  | "unavailable"
  | "not-configured";

export interface VoiceMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
}

export interface VoiceSessionOptions {
  userId: string;
  conversationId?: string;
  mode: LordMode;
  voiceId: string | null;
  voiceRate: number;
  autoSpeak: boolean;
  pageContext: string;
  /** LORD system instructions (application-owned). */
  systemPrompt: string;
  /** Retrieved memory context (application-owned). */
  memoryPrompt: string;
  /** Conversation history (application-owned). */
  history: VoiceMessage[];
}

export interface VoiceProviderEvent {
  type:
    | "status"
    | "transcript"
    | "response"
    | "audio-start"
    | "audio-end"
    | "command"
    | "interrupt"
    | "error"
    | "cost";
  status?: VoiceProviderStatus;
  /** Raw provider-specific status (e.g. VoicePipelineStatus) when available. */
  rawStatus?: string;
  text?: string;
  message?: VoiceMessage;
  error?: string;
  costUsd?: number;
}

export interface ProviderHealth {
  kind: VoiceProviderKind;
  status: "healthy" | "degraded" | "unavailable" | "not-configured";
  latencyMs: number | null;
  reason?: string;
}

export interface VoiceProviderCapability {
  nativeSpeechToSpeech: boolean;
  supportsInterruption: boolean;
  supportsContinuousStreaming: boolean;
  freeTier: boolean;
}

export interface VoiceProviderAdapter {
  readonly kind: VoiceProviderKind;
  readonly name: string;
  readonly capabilities: VoiceProviderCapability;
  isConfigured(): boolean;
  healthCheck(): Promise<ProviderHealth>;
  startSession(options: VoiceSessionOptions): Promise<void>;
  stopSession(): Promise<void>;
  sendText(text: string): Promise<void>;
  interrupt(): Promise<void>;
  setVoiceId(voiceId: string | null): void;
  setVoiceRate(voiceRate: number): void;
  setVoiceOutput(enabled: boolean): void;
  onEvent(handler: (event: VoiceProviderEvent) => void): void;
  getSessionCostUsd(): number;
}
