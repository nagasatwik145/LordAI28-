import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { getApiBaseUrl } from "@/lib/api-config";
import { supabase } from "@/integrations/supabase/client";
import type { LordMode } from "@/lib/modes";
import {
  findSafeSpeechChunkBoundary,
  findSpeechSourceSectionStart,
  normalizeSpeechText,
  shouldReadSourcesAloud,
} from "./speech-text";
import { getVoiceRecognitionLanguage } from "./recognition-language";
import {
  getSpeechRecognitionConstructor,
  type SpeechRecognitionLike,
} from "./webspeech-wake-engine";
import { parseLordError } from "@/lib/lord-error";
import { DEFAULT_VOICE_RATE } from "./preferences";

export type VoicePipelineStatus =
  | "requesting_permission"
  | "restarting"
  | "command_listening"
  | "processing"
  | "speaking"
  | "wake_listening"
  | "paused"
  | "review"
  | "error";

export interface VoiceMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
}

export type VoiceControlCommand =
  "pause" | "resume" | "repeat" | "slower" | "stop-speaking" | "end";

function parseVoiceControlCommand(transcript: string): VoiceControlCommand | null {
  const normalized = transcript
    .trim()
    .toLocaleLowerCase()
    .replace(/^hey[\s,!.?;:\u2014\u2013-]+lord[\s,!.?;:\u2014\u2013-]*/, "")
    .replace(/[.!?]+$/g, "")
    .replace(/\s+/g, " ");
  switch (normalized) {
    case "pause listening":
      return "pause";
    case "resume listening":
      return "resume";
    case "repeat that":
      return "repeat";
    case "speak slower":
      return "slower";
    case "stop speaking":
      return "stop-speaking";
    case "bye lord":
    case "stop voice":
    case "turn off voice":
      return "end";
    default:
      return null;
  }
}

function splitSpeechText(text: string, maxLength = 1200): string[] {
  const sentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [text];
  return sentences.flatMap((sentence) => {
    const chunks: string[] = [];
    let remaining = sentence.trim();
    while (remaining.length > maxLength) {
      const splitAt = remaining.lastIndexOf(" ", maxLength);
      const boundary = splitAt > maxLength * 0.6 ? splitAt : maxLength;
      chunks.push(remaining.slice(0, boundary).trim());
      remaining = remaining.slice(boundary).trim();
    }
    if (remaining) chunks.push(remaining);
    return chunks;
  });
}

type VoiceFailureStage =
  "conversation" | "user_message" | "chat_request" | "response" | "assistant_message";

export function isMissingColumnError(error: unknown, columnName: string): boolean {
  const value = error && typeof error === "object" ? (error as Record<string, unknown>) : null;
  const code = typeof value?.code === "string" ? value.code : "";
  const message =
    error instanceof Error
      ? error.message
      : typeof value?.message === "string"
        ? value.message
        : "";
  const normalizedMessage = message.toLowerCase();
  if (code === "42703") return true;
  const columnMatches =
    normalizedMessage.includes(`.${columnName}`) ||
    normalizedMessage.includes(`"${columnName}"`) ||
    normalizedMessage.includes(` ${columnName}`) ||
    normalizedMessage.includes(`${columnName}`);
  return columnMatches && /does not exist|missing column/i.test(message);
}

function describeFailure(error: unknown, stage: VoiceFailureStage): string {
  const value = error && typeof error === "object" ? (error as Record<string, unknown>) : null;
  const code = typeof value?.code === "string" ? value.code : undefined;
  const message =
    error instanceof Error
      ? error.message
      : typeof value?.message === "string"
        ? value.message
        : "";
  const stageText: Record<VoiceFailureStage, string> = {
    conversation: "Could not create a voice conversation.",
    user_message: "Could not save your voice command.",
    chat_request: "Could not reach LORD's chat service.",
    response: "LORD could not complete the response.",
    assistant_message: "LORD replied, but the response could not be saved.",
  };
  const safeCode = code && /^[A-Z0-9_-]{2,20}$/i.test(code) ? ` (${code})` : "";
  if (stage === "chat_request" && /failed to fetch|networkerror/i.test(message)) {
    return "Could not reach LORD's chat service. Check your connection and try again.";
  }
  if (stage === "response") {
    const lordError = parseLordError(message);
    if (lordError?.code === "AI_PROVIDER_UNAVAILABLE") {
      return "LORD couldn't get a response from the available models. Please retry your command.";
    }
    if (lordError?.code === "AI_RATE_LIMITED") {
      return "LORD is receiving too many requests right now. Please retry shortly.";
    }
    if (lordError?.code === "AI_TIMEOUT") {
      return "LORD's response timed out. Please retry your command.";
    }
    if (lordError?.code === "AI_CREDITS_EXHAUSTED") {
      return "LORD couldn't respond because the configured AI account has no available credits.";
    }
    if (lordError?.code === "AI_AUTH_ERROR" || lordError?.code === "AI_NOT_CONFIGURED") {
      return "LORD's AI service needs attention. Please try again later.";
    }
  }
  if (stage === "conversation" || stage === "user_message" || stage === "assistant_message") {
    if (code === "42501")
      return "LORD could not save this conversation because database access was denied. Sign in again, then retry.";
    if (code === "23505")
      return "This voice message was already saved. Retry the command to continue.";
    return `${stageText[stage]}${safeCode} Check your connection and retry.`;
  }
  if (message && error instanceof Error && !message.trimStart().startsWith("{")) return message;
  return `${stageText[stage]}${safeCode} Retry your command.`;
}

function logVoiceEvent(event: string, details: Record<string, unknown> = {}) {
  console.info(JSON.stringify({ event: `voice_${event}`, ...details }));
}

function logRecognitionDiagnostic(event: string, details: Record<string, unknown> = {}) {
  if (!import.meta.env.DEV) return;
  console.info(
    JSON.stringify({
      event: `voice_recognition_${event}`,
      timestamp: new Date().toISOString(),
      ...details,
    }),
  );
}

const voiceClock = {
  start: Date.now(),
  marks: new Map<string, number>(),
};

function voiceMark(name: string) {
  voiceClock.marks.set(name, Date.now());
}

function voiceElapsed(name: string): number {
  const mark = voiceClock.marks.get(name);
  return mark ? Date.now() - mark : -1;
}

export interface VoicePerformanceMetrics {
  speechStartAt?: number;
  speechEndAt?: number;
  sttCompleteAt?: number;
  apiRequestAt?: number;
  firstTokenAt?: number;
  firstTextChunkForTtsAt?: number;
  ttsRequestAt?: number;
  ttsFirstAudioAt?: number;
  ttsPlaybackStartAt?: number;
  responseCompleteAt?: number;
  sttFinalizationMs?: number;
  llmTtftMs?: number;
  ttsTtfaMs?: number;
  voiceTtfrMs?: number;
  totalResponseMs?: number;
}

function buildVoiceMetrics(): VoicePerformanceMetrics {
  const m = voiceClock.marks;
  const speechEnd = m.get("speech_end");
  const sttComplete = m.get("stt_complete");
  const apiRequest = m.get("api_request");
  const firstToken = m.get("first_ai_token");
  const firstChunk = m.get("tts_first_chunk_ready");
  const ttsRequest = m.get("tts_request");
  const ttsFirstAudio = m.get("tts_first_audio");
  const playbackStart = m.get("tts_playback_start");
  const responseComplete = m.get("response_complete");
  const metrics: VoicePerformanceMetrics = {
    speechStartAt: m.get("speech_start"),
    speechEndAt: speechEnd,
    sttCompleteAt: sttComplete,
    apiRequestAt: apiRequest,
    firstTokenAt: firstToken,
    firstTextChunkForTtsAt: firstChunk,
    ttsRequestAt: ttsRequest,
    ttsFirstAudioAt: ttsFirstAudio,
    ttsPlaybackStartAt: playbackStart,
    responseCompleteAt: responseComplete,
  };
  if (speechEnd !== undefined && sttComplete !== undefined) {
    metrics.sttFinalizationMs = sttComplete - speechEnd;
  }
  if (apiRequest !== undefined && firstToken !== undefined) {
    metrics.llmTtftMs = firstToken - apiRequest;
  }
  const ttsStart = firstChunk ?? ttsRequest;
  if (ttsStart !== undefined && ttsFirstAudio !== undefined) {
    metrics.ttsTtfaMs = ttsFirstAudio - ttsStart;
  }
  if (speechEnd !== undefined && playbackStart !== undefined) {
    metrics.voiceTtfrMs = playbackStart - speechEnd;
  }
  if (speechEnd !== undefined && responseComplete !== undefined) {
    metrics.totalResponseMs = responseComplete - speechEnd;
  }
  return metrics;
}

export class VoicePipeline {
  private recognition: SpeechRecognitionLike | null = null;
  private continuousSession = false;
  private sessionPaused = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private restartAttempts = 0;
  private unexpectedEndCount = 0;
  private recognitionStarting = false;
  private abortController: AbortController | null = null;
  private processing = false;
  private messages: VoiceMessage[] = [];
  private conversationId: string | null = null;
  private mode: LordMode;
  private pageContext = "LORD AI";
  private autoSpeak: boolean;
  private voiceRate: number;
  private voiceId: string | null;
  private interimTranscript = "";
  private readSourcesAloud = false;
  private failedUserMessage: VoiceMessage | null = null;
  private failedUserSaved = false;
  private speechStoppedByUser = false;
  private speaking = false;
  private activeAudio: HTMLAudioElement | null = null;
  private activeAudioUrl: string | null = null;
  private activeAudioFinish: (() => void) | null = null;
  private ttsAbortController: AbortController | null = null;
  private cancelled = false;
  private requestGeneration = 0;
  private speechGeneration = 0;
  // Streaming TTS state: completed AI sentences are queued and played in order so
  // playback can start while the model is still generating the rest of the reply.
  private partialSentence = "";
  private ttsQueue: string[] = [];
  private isPlayingTts = false;
  private ttsDrainResolver: (() => void) | null = null;
  private ttsPlaybackStartedResolver: (() => void) | null = null;
  private ttsPlaybackStartedFlag = false;
  private segmentAbortController: AbortController | null = null;
  private prefetchedTtsAudio: {
    text: string;
    controller: AbortController;
    promise: Promise<Blob | null>;
  } | null = null;
  private pendingAssistantSave: {
    message: VoiceMessage;
    conversationId: string;
    userId: string;
  } | null = null;

  onStatusChange: (status: VoicePipelineStatus) => void = () => {};
  onTranscript: (text: string) => void = () => {};
  onResponse: (text: string) => void = () => {};
  onError: (error: string) => void = () => {};
  onMessagesChange: (messages: VoiceMessage[]) => void = () => {};
  onConversationChange: (conversationId: string | null) => void = () => {};
  onCommand: ((text: string) => boolean) | null = null;
  onControlCommand: ((command: VoiceControlCommand) => void) | null = null;
  onPerformance: ((metrics: VoicePerformanceMetrics) => void) | null = null;

  setPageContext(page: string) {
    this.pageContext = page.slice(0, 120);
  }

  repeatLastResponse() {
    const answer = [...this.messages].reverse().find((message) => message.role === "assistant");
    if (!answer) return false;
    void this.speak(answer.text).then((started) => {
      if (started) this.onStatusChange("speaking");
    });
    return true;
  }

  speakSlower() {
    this.voiceRate = Math.max(0.65, Math.round((this.voiceRate - 0.15) * 100) / 100);
    return this.voiceRate;
  }

  setVoiceRate(rate: number) {
    if (!Number.isFinite(rate)) return;
    const nextRate = Math.min(2, Math.max(0.5, rate));
    if (nextRate === this.voiceRate) return;
    this.voiceRate = nextRate;
    this.prefetchedTtsAudio?.controller.abort();
    this.prefetchedTtsAudio = null;
    if (this.activeAudio && this.ttsQueue.length > 0) void this.prefetchNextTtsAudio();
  }

  constructor(
    mode: LordMode = "balanced",
    autoSpeak = true,
    voiceRate = DEFAULT_VOICE_RATE,
    voiceId: string | null = null,
  ) {
    this.mode = mode;
    this.autoSpeak = autoSpeak;
    this.voiceRate = voiceRate;
    this.voiceId = voiceId;
  }

  setVoiceId(voiceId: string | null) {
    this.voiceId = voiceId;
  }

  setVoiceOutput(enabled: boolean) {
    this.autoSpeak = enabled;
    if (!enabled) this.stopSpeaking();
  }

  startConversation() {
    this.sessionPaused = false;
    this.continuousSession = true;
    this.restartAttempts = 0;
    this.unexpectedEndCount = 0;
    return this.startListening();
  }

  pauseConversation() {
    this.continuousSession = false;
    this.sessionPaused = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    this.stopListening();
    this.stopSpeaking();
    this.onStatusChange("paused");
  }

  resumeConversation() {
    this.sessionPaused = false;
    this.continuousSession = true;
    this.restartAttempts = 0;
    this.unexpectedEndCount = 0;
    if (this.processing || this.speaking) return true;
    return this.startListening();
  }

  private resumeAfterTurn() {
    if (
      !this.continuousSession ||
      this.cancelled ||
      this.processing ||
      this.speaking ||
      this.recognition ||
      this.restartTimer
    )
      return;
    this.onStatusChange("wake_listening");
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.restartListening();
    }, 250);
  }

  private restartListening() {
    if (
      !this.continuousSession ||
      this.cancelled ||
      this.processing ||
      this.recognition ||
      this.restartTimer
    )
      return;
    if (!this.startListening(true)) this.scheduleRecognitionRetry();
  }

  private scheduleRecognitionRetry() {
    if (
      !this.continuousSession ||
      this.cancelled ||
      this.restartTimer ||
      this.recognition ||
      this.processing
    )
      return;
    if (this.restartAttempts >= 3) {
      this.continuousSession = false;
      this.onError("Speech recognition stopped repeatedly. Restart voice or use text chat.");
      this.onStatusChange("error");
      return;
    }
    const delay = 400 * 2 ** this.restartAttempts++;
    logRecognitionDiagnostic("restart_attempt_scheduled", {
      delayMs: delay,
      attempt: this.restartAttempts,
      sessionActive: this.continuousSession,
      paused: this.sessionPaused,
      processing: this.processing,
    });
    this.onStatusChange("restarting");
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.restartListening();
    }, delay);
  }

  startListening(isAutomaticRestart = false) {
    if (this.processing) return false;
    if (this.recognition || this.recognitionStarting) {
      logRecognitionDiagnostic("start_ignored", {
        reason: "recognition_already_starting_or_active",
      });
      return false;
    }
    this.cancelled = false;
    this.stopSpeaking();
    const Recognition = getSpeechRecognitionConstructor();
    if (!Recognition) {
      this.continuousSession = false;
      logVoiceEvent("recognition_unavailable");
      this.onError(
        "Speech recognition is not supported in this browser. Use the text command box.",
      );
      this.onStatusChange("error");
      return false;
    }

    const recognition = new Recognition();
    logVoiceEvent("recognition_initialized", { browserApi: "Web Speech API" });
    recognition.lang = getVoiceRecognitionLanguage();
    recognition.continuous = false;
    recognition.interimResults = true;
    logRecognitionDiagnostic("initialized", {
      language: recognition.lang,
      continuous: recognition.continuous,
      interimResults: recognition.interimResults,
      automaticRestart: isAutomaticRestart,
    });
    let finalHandled = false;
    this.interimTranscript = "";
    recognition.onstart = () => {
      if (this.recognition !== recognition) return;
      this.recognitionStarting = false;
      // Chrome normally runs a finite recognition session. Once a new instance
      // has actually started, previous end/error retries are no longer a
      // consecutive failure streak.
      this.restartAttempts = 0;
      this.onError("");
      logVoiceEvent("recognition_resumed");
      logRecognitionDiagnostic("started", {
        sessionActive: this.continuousSession,
        paused: this.sessionPaused,
        language: recognition.lang,
      });
      this.onStatusChange("command_listening");
    };
    recognition.onaudiostart = () => {
      if (this.recognition !== recognition) return;
      logRecognitionDiagnostic("audio_started", {
        sessionActive: this.continuousSession,
        paused: this.sessionPaused,
      });
    };
    recognition.onspeechstart = () => {
      if (this.recognition !== recognition) return;
      logRecognitionDiagnostic("speech_detected", {
        sessionActive: this.continuousSession,
        paused: this.sessionPaused,
      });
    };
    recognition.onspeechend = () => {
      if (this.recognition !== recognition) return;
      logRecognitionDiagnostic("speech_ended", {
        sessionActive: this.continuousSession,
        paused: this.sessionPaused,
      });
    };
    recognition.onaudioend = () => {
      if (this.recognition !== recognition) return;
      logRecognitionDiagnostic("audio_ended", {
        sessionActive: this.continuousSession,
        paused: this.sessionPaused,
      });
    };
    recognition.onresult = (event) => {
      if (this.recognition !== recognition || finalHandled) return;
      this.recognitionStarting = false;
      const resultRows = Array.from(event.results);
      const finalRows = resultRows.filter((result) => result.isFinal);
      const transcript = Array.from(event.results)
        .map((result) => result[0]?.transcript ?? "")
        .join(" ")
        .trim();
      logRecognitionDiagnostic("result_event", {
        resultCount: resultRows.length,
        finalResultCount: finalRows.length,
        transcriptCharacters: transcript.length,
        sessionActive: this.continuousSession,
        paused: this.sessionPaused,
      });
      if (transcript && transcript !== this.interimTranscript) {
        this.interimTranscript = transcript;
        this.restartAttempts = 0;
        this.unexpectedEndCount = 0;
        if (!voiceClock.marks.has("speech_start")) {
          voiceMark("speech_start");
          logVoiceEvent("speech_start", { chars: transcript.length });
        }
        this.onTranscript(transcript);
        if (finalRows.length === 0) {
          logRecognitionDiagnostic("interim_transcript", { characters: transcript.length });
        }
      }
      const finalTranscript = finalRows
        .map((result) => result[0]?.transcript ?? "")
        .join(" ")
        .trim();
      if (finalTranscript && !finalHandled) {
        finalHandled = true;
        logRecognitionDiagnostic("final_transcript", {
          characters: finalTranscript.length,
          sessionActive: this.continuousSession,
          commandHandlerInstalled: Boolean(this.onCommand),
        });
        logVoiceEvent("transcript_captured", { characters: finalTranscript.length });
        this.stopListening();
        if (finalTranscript.trim().length < 2) {
          this.onTranscript("");
          this.resumeAfterTurn();
          return;
        }
        const controlCommand = parseVoiceControlCommand(finalTranscript);
        if (controlCommand) {
          this.onControlCommand?.(controlCommand);
          return;
        }
        if (this.onCommand?.(finalTranscript)) {
          this.onStatusChange("review");
          return;
        }
        void this.processSpeech(finalTranscript);
      } else if (Array.from(event.results).some((result) => result.isFinal) && !finalHandled) {
        finalHandled = true;
        logRecognitionDiagnostic("empty_final_transcript", {
          resultCount: resultRows.length,
          sessionActive: this.continuousSession,
        });
        this.stopListening();
        if (this.continuousSession) {
          this.onTranscript("");
          this.resumeAfterTurn();
        } else {
          this.onError(
            "I couldn't make out any words. Tap to talk and try again, or type your command.",
          );
          this.onStatusChange("error");
        }
      }
    };
    recognition.onerror = (event) => {
      if (this.recognition !== recognition) return;
      this.recognitionStarting = false;
      logRecognitionDiagnostic("error", {
        code: event.error ?? "unknown",
        sessionActive: this.continuousSession,
        paused: this.sessionPaused,
        processing: this.processing,
      });
      if (event.error === "aborted") {
        this.detachRecognition(recognition);
        if (this.continuousSession) this.scheduleRecognitionRetry();
        return;
      }
      logVoiceEvent("recognition_error", { code: event.error ?? "unknown" });
      if (event.error === "no-speech" || event.error === "network") {
        this.detachRecognition(recognition, true);
        if (this.continuousSession) {
          this.onStatusChange("restarting");
          this.scheduleRecognitionRetry();
        } else {
          this.onError(
            event.error === "network"
              ? "Speech recognition could not reach its speech service. Check your connection and retry, or use text chat."
              : "I didn't hear any speech. Tap to talk and try again, or type your command.",
          );
          this.continuousSession = false;
          this.onStatusChange("error");
        }
        return;
      }
      this.detachRecognition(recognition, true);
      this.onError(
        event.error === "not-allowed"
          ? "Microphone permission was denied. Allow access and try again."
          : event.error === "service-not-allowed"
            ? "This browser or device has disabled its speech recognition service. Check browser settings or use text chat."
            : event.error === "language-not-supported"
              ? `The speech service does not support ${recognition.lang}. Choose another recognition language in Settings.`
              : event.error === "network"
                ? "Speech recognition could not reach its speech service. Check your connection and retry, or use text chat."
                : event.error === "audio-capture"
                  ? "No usable microphone was found. Check your microphone or use text chat."
                  : `Speech recognition was interrupted (${event.error ?? "unknown error"}). Tap the microphone to retry.`,
      );
      this.onStatusChange("error");
      this.continuousSession = false;
    };
    recognition.onend = () => {
      if (this.recognition !== recognition) return;
      this.recognitionStarting = false;
      logRecognitionDiagnostic("ended", {
        sessionActive: this.continuousSession,
        paused: this.sessionPaused,
        processing: this.processing,
        finalHandled,
        unexpectedEndCount: this.unexpectedEndCount,
      });
      this.detachRecognition(recognition);
      if (finalHandled || this.processing) return;
      if (this.continuousSession && !this.cancelled) {
        this.unexpectedEndCount += 1;
        if (this.unexpectedEndCount >= 5) {
          this.continuousSession = false;
          this.onError(
            "Speech recognition keeps closing before hearing speech. Restart voice or use text chat.",
          );
          this.onStatusChange("error");
          return;
        }
        this.scheduleRecognitionRetry();
      } else this.onStatusChange("wake_listening");
    };
    this.recognition = recognition;
    this.recognitionStarting = true;
    try {
      this.onStatusChange(isAutomaticRestart ? "restarting" : "requesting_permission");
      logRecognitionDiagnostic("start_called", {
        sessionActive: this.continuousSession,
        paused: this.sessionPaused,
        language: recognition.lang,
        automaticRestart: isAutomaticRestart,
      });
      recognition.start();
      logVoiceEvent("recognition_started");
      return true;
    } catch (error) {
      logVoiceEvent("recognition_start_failed");
      this.recognition = null;
      this.recognitionStarting = false;
      logRecognitionDiagnostic("start_failed", {
        errorName: error instanceof Error ? error.name : "unknown",
        sessionActive: this.continuousSession,
        paused: this.sessionPaused,
      });
      const denied = error instanceof DOMException && error.name === "NotAllowedError";
      const noMicrophone = error instanceof DOMException && error.name === "NotFoundError";
      if (isAutomaticRestart && !denied && !noMicrophone && this.continuousSession) {
        this.onStatusChange("restarting");
        return false;
      }
      this.continuousSession = false;
      this.onError(
        denied
          ? "Microphone permission was denied. Allow microphone access, then retry voice."
          : noMicrophone
            ? "No microphone is available. Connect one or use text chat."
            : "Speech recognition could not start. Use the text command box or retry.",
      );
      this.onStatusChange("error");
      return false;
    }
  }

  async submitText(text: string) {
    const controlCommand = parseVoiceControlCommand(text);
    if (controlCommand) {
      this.onControlCommand?.(controlCommand);
      return;
    }
    if (this.onCommand?.(text)) {
      this.onTranscript(text.trim());
      this.onStatusChange("review");
      return;
    }
    await this.processSpeech(text);
  }

  async retryLast() {
    if (!this.failedUserMessage || this.processing) return;
    if (this.pendingAssistantSave) {
      await this.retryAssistantSave();
      return;
    }
    await this.processSpeech(this.failedUserMessage.text, true);
  }

  private async retryAssistantSave() {
    const pending = this.pendingAssistantSave;
    if (!pending || this.processing) return;
    this.processing = true;
    this.onStatusChange("processing");
    try {
      const { error } = await supabase.from("messages").insert({
        id: pending.message.id,
        conversation_id: pending.conversationId,
        user_id: pending.userId,
        role: "assistant",
        content: pending.message.text,
        model: this.mode,
      });
      if (error) throw new Error(describeFailure(error, "assistant_message"), { cause: error });
      await supabase
        .from("conversations")
        .update({ last_message_at: new Date().toISOString() })
        .eq("id", pending.conversationId);
      this.pendingAssistantSave = null;
      this.failedUserMessage = null;
      this.failedUserSaved = false;
      this.onStatusChange("wake_listening");
    } catch (error) {
      this.onError(
        error instanceof Error ? error.message : describeFailure(error, "assistant_message"),
      );
      this.onStatusChange("error");
    } finally {
      this.processing = false;
    }
  }

  private async ensureConversation(
    firstText: string,
    userIdOverride?: string,
  ): Promise<{ id: string; userId: string }> {
    let userId = userIdOverride;
    if (!userId) {
      const { data, error: authError } = await supabase.auth.getUser();
      if (authError || !data.user) throw new Error("Sign in to save and send voice conversations.");
      userId = data.user.id;
    }
    if (this.conversationId) return { id: this.conversationId, userId };

    const title = firstText.slice(0, 60) || "Voice conversation";
    const primaryInsert = {
      user_id: userId,
      title,
      metadata: { source: "voice" },
    };
    const { data: conversation, error } = await supabase
      .from("conversations")
      .insert(primaryInsert)
      .select("id")
      .single();
    if (error && !isMissingColumnError(error, "metadata")) throw error;
    if (error) {
      const fallback = await supabase
        .from("conversations")
        .insert({ user_id: userId, title })
        .select("id")
        .single();
      if (fallback.error) throw fallback.error;
      this.conversationId = fallback.data.id;
      this.onConversationChange(fallback.data.id);
      return { id: fallback.data.id, userId };
    }
    this.conversationId = conversation.id;
    this.onConversationChange(conversation.id);
    return { id: conversation.id, userId };
  }

  async loadConversation(conversationId: string) {
    this.stop();
    const { data: auth, error: authError } = await supabase.auth.getUser();
    if (authError || !auth.user) throw new Error("Sign in to view saved voice conversations.");

    const { data: conversation, error: conversationError } = await supabase
      .from("conversations")
      .select("id")
      .eq("id", conversationId)
      .eq("user_id", auth.user.id)
      .maybeSingle();
    if (conversationError) throw conversationError;
    if (!conversation) throw new Error("That voice conversation is unavailable.");

    const { data: rows, error } = await supabase
      .from("messages")
      .select("id, role, content")
      .eq("conversation_id", conversationId)
      .eq("user_id", auth.user.id)
      .order("created_at", { ascending: true });
    if (error) throw error;

    this.conversationId = conversationId;
    this.failedUserMessage = null;
    this.failedUserSaved = false;
    this.pendingAssistantSave = null;
    this.messages = (rows ?? [])
      .filter(
        (row): row is typeof row & { role: "user" | "assistant" } =>
          row.role === "user" || row.role === "assistant",
      )
      .map((row) => ({ id: row.id, role: row.role, text: row.content ?? "" }));
    this.onConversationChange(conversationId);
    this.onMessagesChange([...this.messages]);
    this.onResponse("");
    this.onTranscript("");
  }

  startNewConversation() {
    this.stop();
    this.conversationId = null;
    this.failedUserMessage = null;
    this.failedUserSaved = false;
    this.pendingAssistantSave = null;
    this.messages = [];
    this.onConversationChange(null);
    this.onMessagesChange([]);
    this.onResponse("");
    this.onTranscript("");
  }

  private async processSpeech(rawText: string, retry = false) {
    const text = rawText.trim();
    if (!text || this.processing) return;
    let failureStage: VoiceFailureStage = "conversation";
    this.cancelled = false;
    this.readSourcesAloud = shouldReadSourcesAloud(text);
    const generation = ++this.requestGeneration;
    this.stopListening();
    this.processing = true;
    this.onStatusChange("processing");
    voiceClock.marks.clear();
    voiceClock.start = Date.now();
    this.ttsPlaybackStartedResolver = null;
    this.ttsPlaybackStartedFlag = false;
    voiceMark("speech_end");
    logVoiceEvent("request_started", { retry, messageCount: this.messages.length });

    let userMessage = retry ? this.failedUserMessage : null;
    if (!userMessage) {
      userMessage = { id: crypto.randomUUID(), role: "user", text };
      this.failedUserMessage = userMessage;
      this.failedUserSaved = false;
      this.messages.push(userMessage);
      this.onMessagesChange([...this.messages]);
    }

    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw new Error("Could not verify your sign-in. Please retry.");
      let authenticatedUser: { id: string } | null = null;
      if (sessionData.session) {
        const { data: authData, error: authError } = await supabase.auth.getUser();
        if (authError) throw new Error("Could not verify your sign-in. Please retry.");
        authenticatedUser = authData.user;
      }
      voiceMark("stt_complete");

      // Resolve the conversation before the AI request so a database write failure
      // surfaces before LORD starts generating (this is a no-op once a conversation
      // already exists for the session). The user-message insert is intentionally
      // backgrounded below so it never blocks the first AI token.
      let conversationId: string | null = null;
      let userId: string | null = null;
      if (authenticatedUser) {
        const conversation = await this.ensureConversation(text, authenticatedUser.id);
        conversationId = conversation.id;
        userId = conversation.userId;
      }
      if (generation !== this.requestGeneration) return;

      // Persist the user message in the background; it does not block the AI request.
      const persistencePromise = (async () => {
        if (!authenticatedUser || !conversationId || !userId || this.failedUserSaved) return;
        const { error } = await supabase.from("messages").insert({
          id: userMessage.id,
          conversation_id: conversationId,
          user_id: userId,
          role: "user",
          content: userMessage.text,
          model: this.mode,
        });
        if (generation !== this.requestGeneration) return;
        if (error) {
          console.error(
            JSON.stringify({
              event: "voice_user_message_insert_failed",
              requestId: generation,
              error: error instanceof Error ? error.message : String(error),
            }),
          );
          return;
        }
        this.failedUserSaved = true;
        await supabase
          .from("conversations")
          .update({ last_message_at: new Date().toISOString() })
          .eq("id", conversationId);
      })();

      const body = {
        messages: this.messages.map((message) => ({
          id: message.id,
          role: message.role,
          parts: [{ type: "text", text: message.text }],
        })),
        mode: this.mode,
        context: { page: this.pageContext, responseStyle: "concise" as const },
      };
      const abortController = new AbortController();
      this.abortController = abortController;
      failureStage = "chat_request";
      voiceMark("api_request");
      logVoiceEvent("api_request_started", {
        endpoint: "/api/chat",
        messageCount: body.messages.length,
      });
      let response: Response;
      try {
        response = await authenticatedFetch(`${getApiBaseUrl()}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Lord-Voice-Mode": "true" },
          body: JSON.stringify(body),
          signal: abortController.signal,
        });
      } catch (error) {
        throw new Error(describeFailure(error, "chat_request"), { cause: error });
      }
      if (generation !== this.requestGeneration) return;
      logVoiceEvent("api_response", { status: response.status, ok: response.ok });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { message?: string };
          message?: string;
        } | null;
        throw new Error(
          payload?.error?.message ??
            payload?.message ??
            `Chat request failed (${response.status}).`,
        );
      }

      failureStage = "response";
      const answer = await this.streamAiResponse(response, abortController, this.readSourcesAloud);
      if (generation !== this.requestGeneration) return;
      this.abortController = null;
      if (!answer.trim()) throw new Error("LORD returned an empty response. Retry your command.");
      voiceMark("response_complete");
      const perf = buildVoiceMetrics();
      logVoiceEvent("response_completed", {
        characters: answer.length,
        sttFinalizationMs: perf.sttFinalizationMs,
        llmTtftMs: perf.llmTtftMs,
        ttsTtfaMs: perf.ttsTtfaMs,
        voiceTtfrMs: perf.voiceTtfrMs,
        totalResponseMs: perf.totalResponseMs,
      });
      try {
        this.onPerformance?.(perf);
      } catch {
        // Performance listeners must not break voice turns.
      }

      const assistantMessage: VoiceMessage = {
        id: crypto.randomUUID(),
        role: "assistant",
        text: answer,
      };
      this.messages.push(assistantMessage);
      this.onMessagesChange([...this.messages]);

      // Conversation + user message are already persisted in the background.
      await persistencePromise;
      if (generation !== this.requestGeneration) return;
      if (conversationId && userId) {
        const { error: saveError } = await supabase.from("messages").insert({
          id: assistantMessage.id,
          conversation_id: conversationId,
          user_id: userId,
          role: "assistant",
          content: answer,
          model: this.mode,
        });
        if (generation !== this.requestGeneration) return;
        if (saveError) {
          failureStage = "assistant_message";
          this.pendingAssistantSave = { message: assistantMessage, conversationId, userId };
          throw Object.assign(new Error(describeFailure(saveError, "assistant_message")), {
            cause: saveError,
            voiceStage: "assistant_message",
          });
        }
        await supabase
          .from("conversations")
          .update({ last_message_at: new Date().toISOString() })
          .eq("id", conversationId);
      }

      this.failedUserMessage = null;
      this.failedUserSaved = false;
      this.pendingAssistantSave = null;
      this.processing = false;
      if (this.sessionPaused) {
        this.onStatusChange("paused");
        return;
      }
      if (this.autoSpeak) {
        // Streaming playback was already started during streamAiResponse. Wait for
        // the first segment to begin playing so the turn isn't reported complete
        // before audio starts; the queue drain resumes listening afterward.
        await this.ttsPlaybackStarted();
        if (this.autoSpeak && !this.speaking) {
          // TTS could not produce audio (provider unavailable). Fall back to browser
          // speech synthesis so LORD's reply is still spoken.
          this.ttsQueue = [];
          this.isPlayingTts = false;
          await this.speak(answer, this.readSourcesAloud);
        }
      }
      if (generation !== this.requestGeneration) return;
      this.resumeAfterTurn();
    } catch (error) {
      if (generation !== this.requestGeneration) return;
      this.processing = false;
      this.abortController = null;
      if (error instanceof Error && error.name === "AbortError") return;
      const markedStage =
        error && typeof error === "object" && "voiceStage" in error
          ? (error as { voiceStage?: VoiceFailureStage }).voiceStage
          : undefined;
      const message =
        markedStage === "response"
          ? describeFailure(error, "response")
          : error instanceof Error
            ? error.message
            : describeFailure(error, failureStage);
      const cause = error instanceof Error ? error.cause : error;
      const errorCode =
        cause && typeof cause === "object" && "code" in cause
          ? String((cause as { code?: unknown }).code ?? "")
          : undefined;
      logVoiceEvent("request_failed", {
        stage: markedStage ?? failureStage,
        errorType: error instanceof Error ? "Error" : "structured",
        code: errorCode,
      });
      this.onError(message);
      this.onStatusChange("error");
      this.resumeAfterTurn();
    }
  }

  // ---- Incremental streaming text-to-speech --------------------------------
  // Completed AI sentences are enqueued as they are produced and played back in
  // order, so LORD can begin speaking while the model is still generating the
  // remainder of the reply.

  private extractSentences(buffer: string): { sentences: string[]; remainder: string } {
    const sentences: string[] = [];
    let start = 0;
    let i = 0;
    const n = buffer.length;
    while (i < n) {
      const ch = buffer[i];
      const tokenStart = Math.max(
        buffer.lastIndexOf(" ", i),
        buffer.lastIndexOf("\n", i),
        buffer.lastIndexOf("(", i),
        buffer.lastIndexOf("<", i),
      );
      const isUrlToken = /(?:https?:\/\/|www\.)/i.test(buffer.slice(tokenStart + 1, i + 1));
      const isSentenceEnd = (ch === "." || ch === "!" || ch === "?") && !isUrlToken;
      const isClauseEnd =
        (ch === "," || ch === ";" || ch === "—" || ch === "\n") && i - start >= 35;
      if (isSentenceEnd || isClauseEnd) {
        // Avoid splitting on decimal numbers such as "3.14".
        const isDecimal =
          ch === "." && i > 0 && i + 1 < n && /\d/.test(buffer[i - 1]) && /\d/.test(buffer[i + 1]);
        if (!isDecimal) {
          const end = isSentenceEnd ? i + 1 : i;
          const sentence = buffer.slice(start, end).trim();
          if (sentence) sentences.push(sentence);
          let j = end;
          while (j < n && /\s/.test(buffer[j])) j++;
          start = j;
          i = j;
          continue;
        }
      }
      i++;
    }
    return { sentences, remainder: buffer.slice(start) };
  }

  private async streamAiResponse(
    response: Response,
    abortController: AbortController,
    readSourcesAloud = false,
  ): Promise<string> {
    if (!response.body) throw new Error("No response body");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let answer = "";
    let firstToken = true;
    let suppressSourceSpeech = false;

    const handleDelta = (delta: string) => {
      if (firstToken) {
        firstToken = false;
        voiceMark("first_ai_token");
        logVoiceEvent("first_ai_token", { deltaChars: delta.length });
      }
      answer += delta;
      this.onResponse(answer);
      if (this.autoSpeak && (!suppressSourceSpeech || readSourcesAloud)) {
        let speechBuffer = this.partialSentence + delta;
        if (!readSourcesAloud && !suppressSourceSpeech) {
          const sourceSectionStart = findSpeechSourceSectionStart(speechBuffer);
          if (sourceSectionStart !== null) {
            speechBuffer = speechBuffer.slice(0, sourceSectionStart);
            suppressSourceSpeech = true;
          }
        }
        const { sentences, remainder } = this.extractSentences(speechBuffer);
        this.partialSentence = remainder;
        for (const sentence of sentences) {
          if (!voiceClock.marks.has("tts_first_chunk_ready")) voiceMark("tts_first_chunk_ready");
          this.enqueueTtsSegment(sentence, readSourcesAloud);
        }
        if (!suppressSourceSpeech && this.partialSentence.length > 55) {
          const boundary = findSafeSpeechChunkBoundary(this.partialSentence, 55);
          const forced = boundary > 0 ? this.partialSentence.slice(0, boundary).trim() : "";
          if (boundary > 0) this.partialSentence = this.partialSentence.slice(boundary).trim();
          if (forced) {
            if (!voiceClock.marks.has("tts_first_chunk_ready")) voiceMark("tts_first_chunk_ready");
            this.enqueueTtsSegment(forced, readSourcesAloud);
          }
        }
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let event: { type?: unknown; delta?: unknown; errorText?: unknown };
        try {
          event = JSON.parse(payload) as { type?: unknown; delta?: unknown; errorText?: unknown };
        } catch {
          continue;
        }
        if (event.type === "text-delta" && typeof event.delta === "string") {
          handleDelta(event.delta);
        } else if (event.type === "error") {
          const errorText = typeof event.errorText === "string" ? event.errorText : "";
          throw Object.assign(
            new Error(errorText || "LORD could not complete the response. Please retry."),
            { voiceStage: "response" },
          );
        }
      }
    }

    const trailing = buf.trim();
    if (trailing.startsWith("data:")) {
      const payload = trailing.slice(5).trim();
      if (payload && payload !== "[DONE]") {
        let event: { type?: unknown; delta?: unknown; errorText?: unknown } | null = null;
        try {
          event = JSON.parse(payload) as { type?: unknown; delta?: unknown; errorText?: unknown };
        } catch {
          // Ignore a malformed final chunk.
        }
        if (event?.type === "text-delta" && typeof event.delta === "string") {
          handleDelta(event.delta);
        } else if (event?.type === "error") {
          const errorText = typeof event.errorText === "string" ? event.errorText : "";
          throw Object.assign(
            new Error(errorText || "LORD could not complete the response. Please retry."),
            { voiceStage: "response" },
          );
        }
      }
    }

    const remainder = this.partialSentence.trim();
    this.partialSentence = "";
    if (remainder && this.autoSpeak) {
      if (!voiceClock.marks.has("tts_first_chunk_ready")) voiceMark("tts_first_chunk_ready");
      this.enqueueTtsSegment(remainder, readSourcesAloud);
    }
    return answer;
  }

  private enqueueTtsSegment(sentence: string, readSourcesAloud = this.readSourcesAloud) {
    const clean = normalizeSpeechText(sentence, { readSourcesAloud });
    if (!clean) return;
    this.ttsQueue.push(clean);
    if (!voiceClock.marks.has("tts_request")) voiceMark("tts_request");
    logVoiceEvent("tts_segment_queued", { chars: clean.length, queued: this.ttsQueue.length });
    if (this.activeAudio && this.isPlayingTts) void this.prefetchNextTtsAudio();
    void this.playTtsQueue();
  }

  private resolvePlaybackStarted() {
    this.ttsPlaybackStartedFlag = true;
    if (this.ttsPlaybackStartedResolver) {
      const resolve = this.ttsPlaybackStartedResolver;
      this.ttsPlaybackStartedResolver = null;
      resolve();
    }
  }

  private ttsPlaybackStarted(): Promise<void> {
    if (this.ttsPlaybackStartedFlag) return Promise.resolve();
    return new Promise<void>((resolve) => {
      this.ttsPlaybackStartedResolver = resolve;
    });
  }

  private async playTtsQueue() {
    if (this.isPlayingTts) return;
    const segment = this.ttsQueue.shift();
    if (!segment) {
      this.isPlayingTts = false;
      if (this.ttsDrainResolver) {
        const resolve = this.ttsDrainResolver;
        this.ttsDrainResolver = null;
        resolve();
      }
      // Once the queue has drained, listening for the next turn can resume.
      if (!this.processing && !this.speaking) this.resumeAfterTurn();
      return;
    }
    this.isPlayingTts = true;
    try {
      await this.playTtsSegment(segment);
    } finally {
      this.isPlayingTts = false;
      void this.playTtsQueue();
    }
  }

  private async requestTtsAudio(segment: string, signal: AbortSignal): Promise<Blob | null> {
    try {
      const response = await authenticatedFetch(`${getApiBaseUrl()}/api/voice/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: segment,
          speed: this.voiceRate,
          voiceId: this.voiceId,
          readSourcesAloud: this.readSourcesAloud,
        }),
        signal,
      });
      if (!response.ok || signal.aborted) {
        if (!signal.aborted) logVoiceEvent("tts_unavailable", { status: response.status });
        return null;
      }
      const audio = await response.blob();
      return signal.aborted || audio.size === 0 ? null : audio;
    } catch {
      if (!signal.aborted) logVoiceEvent("tts_unavailable");
      return null;
    }
  }

  /** Generate one queued clip while the current Fish Audio clip is playing. */
  private prefetchNextTtsAudio() {
    if (this.prefetchedTtsAudio || !this.activeAudio || this.ttsQueue.length === 0) return;
    const text = this.ttsQueue[0];
    const controller = new AbortController();
    const pending = {
      text,
      controller,
      promise: this.requestTtsAudio(text, controller.signal),
    };
    this.prefetchedTtsAudio = pending;
  }

  private async playTtsSegment(segment: string): Promise<void> {
    if (typeof window === "undefined") return;
    const prefetched = this.prefetchedTtsAudio?.text === segment ? this.prefetchedTtsAudio : null;
    if (prefetched) this.prefetchedTtsAudio = null;
    const controller = prefetched?.controller ?? new AbortController();
    this.segmentAbortController = controller;
    try {
      if (!voiceClock.marks.has("tts_request")) voiceMark("tts_request");
      const audioBlob = prefetched
        ? await prefetched.promise
        : await this.requestTtsAudio(segment, controller.signal);
      if (controller.signal.aborted) return;
      if (!audioBlob) {
        this.resolvePlaybackStarted();
        return;
      }
      voiceMark("tts_first_audio");
      logVoiceEvent("tts_first_audio", { segmentChars: segment.length });
      const audioUrl = URL.createObjectURL(audioBlob);
      const audio = new Audio(audioUrl);
      this.activeAudio = audio;
      this.activeAudioUrl = audioUrl;
      audio.preload = "auto";
      const finished = new Promise<void>((resolve) => {
        this.activeAudioFinish = resolve;
        audio.onended = () => {
          if (this.activeAudioFinish === resolve) this.activeAudioFinish = null;
          this.clearActiveAudio(audio);
          resolve();
        };
        audio.onerror = () => {
          if (this.activeAudioFinish === resolve) this.activeAudioFinish = null;
          this.clearActiveAudio(audio);
          logVoiceEvent("tts_playback_failed");
          resolve();
        };
      });
      await audio.play();
      this.prefetchNextTtsAudio();
      if (!voiceClock.marks.has("tts_playback_start")) voiceMark("tts_playback_start");
      this.resolvePlaybackStarted();
      this.speaking = true;
      this.onStatusChange("speaking");
      logVoiceEvent("tts_playback_started", { provider: "fish-audio" });
      await finished;
      this.speaking = false;
    } catch {
      if (controller.signal.aborted) return;
      this.resolvePlaybackStarted();
      // A TTS failure stops further segments for this turn so the caller can fall
      // back to browser speech synthesis if nothing has started playing.
      this.ttsQueue = [];
      this.isPlayingTts = false;
      if (this.ttsDrainResolver) {
        const resolve = this.ttsDrainResolver;
        this.ttsDrainResolver = null;
        resolve();
      }
      logVoiceEvent("tts_unavailable");
    } finally {
      if (this.segmentAbortController === controller) this.segmentAbortController = null;
    }
  }

  private clearActiveAudio(audio: HTMLAudioElement) {
    if (this.activeAudio === audio) {
      this.activeAudio = null;
      if (this.activeAudioUrl) {
        URL.revokeObjectURL(this.activeAudioUrl);
        this.activeAudioUrl = null;
      }
    }
  }

  /** Interrupt LORD mid-reply: stop audio, clear the TTS queue, and abort the AI request. */
  interrupt() {
    const interruptAt = Date.now();
    this.stopSpeaking();
    this.stopListening();
    this.ttsQueue = [];
    this.isPlayingTts = false;
    this.partialSentence = "";
    if (this.ttsDrainResolver) {
      const resolve = this.ttsDrainResolver;
      this.ttsDrainResolver = null;
      resolve();
    }
    this.abortController?.abort();
    this.abortController = null;
    logVoiceEvent("interrupt_completed", { interruptionMs: Date.now() - interruptAt });
    if (!this.processing && !this.speaking) this.resumeAfterTurn();
  }

  getLastVoiceMetrics(): VoicePerformanceMetrics | null {
    if (voiceClock.marks.size === 0) return null;
    return buildVoiceMetrics();
  }

  private async speak(text: string, readSourcesAloud = this.readSourcesAloud): Promise<boolean> {
    if (typeof window === "undefined" || !text) return false;
    const speechText = normalizeSpeechText(text, { readSourcesAloud });
    if (!speechText) return false;
    const playbackGeneration = this.speechGeneration;
    const controller = new AbortController();
    this.ttsAbortController = controller;
    try {
      const response = await authenticatedFetch(`${getApiBaseUrl()}/api/voice/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: speechText,
          speed: this.voiceRate,
          voiceId: this.voiceId,
          readSourcesAloud,
        }),
        signal: controller.signal,
      });
      if (playbackGeneration !== this.speechGeneration) return false;
      if (response.ok) {
        const audioBlob = await response.blob();
        if (playbackGeneration !== this.speechGeneration) return false;
        const audioUrl = URL.createObjectURL(audioBlob);
        const audio = new Audio(audioUrl);
        this.activeAudio = audio;
        this.activeAudioUrl = audioUrl;
        audio.preload = "auto";
        audio.onended = () => {
          if (this.activeAudio !== audio) return;
          this.activeAudio = null;
          if (this.activeAudioUrl) URL.revokeObjectURL(this.activeAudioUrl);
          this.activeAudioUrl = null;
          this.speaking = false;
          this.resumeAfterTurn();
        };
        audio.onerror = () => {
          if (this.activeAudio !== audio) return;
          this.activeAudio = null;
          if (this.activeAudioUrl) URL.revokeObjectURL(this.activeAudioUrl);
          this.activeAudioUrl = null;
          this.speaking = false;
          logVoiceEvent("tts_playback_failed");
          this.onError("Speech playback stopped. The text response is still available.");
          this.resumeAfterTurn();
        };
        await audio.play();
        this.speaking = true;
        logVoiceEvent("tts_playback_started", { provider: "fish-audio" });
        return true;
      }
      logVoiceEvent("tts_unavailable", { status: response.status });
    } catch {
      if (playbackGeneration !== this.speechGeneration) return false;
      logVoiceEvent("tts_unavailable");
    } finally {
      if (this.ttsAbortController === controller) this.ttsAbortController = null;
    }
    if (!("speechSynthesis" in window)) {
      this.onError("Spoken replies are unavailable here. LORD's text response is still available.");
      return false;
    }
    try {
      const speechGeneration = ++this.speechGeneration;
      window.speechSynthesis.cancel();
      this.speechStoppedByUser = false;
      this.speaking = true;
      const chunks = splitSpeechText(speechText);
      let index = 0;
      const speakNext = () => {
        const part = chunks[index++]?.trim();
        if (!part) {
          this.speaking = false;
          this.resumeAfterTurn();
          return;
        }
        const utterance = new SpeechSynthesisUtterance(part);
        utterance.rate = this.voiceRate;
        utterance.onstart = () =>
          logVoiceEvent("tts_playback_started", { chunk: index, chunks: chunks.length });
        utterance.onend = () => {
          if (this.cancelled || speechGeneration !== this.speechGeneration) return;
          logVoiceEvent("tts_chunk_completed", { chunk: index, chunks: chunks.length });
          if (this.speechStoppedByUser) {
            this.speechStoppedByUser = false;
            this.speaking = false;
            return;
          }
          speakNext();
        };
        utterance.onerror = () => {
          if (this.cancelled || speechGeneration !== this.speechGeneration) return;
          if (this.speechStoppedByUser) {
            this.speechStoppedByUser = false;
            this.speaking = false;
            this.resumeAfterTurn();
            return;
          }
          this.speaking = false;
          logVoiceEvent("tts_playback_failed");
          this.onError("Speech playback stopped. The text response is still available.");
          this.resumeAfterTurn();
        };
        window.speechSynthesis.speak(utterance);
      };
      speakNext();
      return true;
    } catch {
      this.speaking = false;
      logVoiceEvent("tts_playback_failed", { reason: "synchronous_error" });
      this.onError("Spoken replies could not start. LORD's text response is still available.");
      return false;
    }
  }

  stopListening() {
    const recognition = this.recognition;
    if (recognition) this.detachRecognition(recognition, true);
  }

  private detachRecognition(recognition: SpeechRecognitionLike, abort = false) {
    if (this.recognition === recognition) {
      this.recognition = null;
      this.recognitionStarting = false;
    }
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    recognition.onstart = null;
    try {
      if (abort) recognition.abort();
    } catch {
      // Recognition may already have ended.
    }
  }

  stopSpeaking() {
    this.speechGeneration += 1;
    this.ttsAbortController?.abort();
    this.ttsAbortController = null;
    this.segmentAbortController?.abort();
    this.segmentAbortController = null;
    this.prefetchedTtsAudio?.controller.abort();
    this.prefetchedTtsAudio = null;
    this.ttsQueue = [];
    this.isPlayingTts = false;
    if (this.ttsDrainResolver) {
      const resolve = this.ttsDrainResolver;
      this.ttsDrainResolver = null;
      resolve();
    }
    const audio = this.activeAudio;
    this.activeAudio = null;
    const finishActiveAudio = this.activeAudioFinish;
    this.activeAudioFinish = null;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.currentTime = 0;
      this.speaking = false;
      if (this.activeAudioUrl) URL.revokeObjectURL(this.activeAudioUrl);
      this.activeAudioUrl = null;
      finishActiveAudio?.();
      this.resumeAfterTurn();
    }
    if (this.speaking && typeof window !== "undefined" && "speechSynthesis" in window) {
      this.speechStoppedByUser = true;
      this.speaking = false;
      window.speechSynthesis.cancel();
      if (!this.recognition && !this.processing) this.resumeAfterTurn();
    }
  }

  stop() {
    this.continuousSession = false;
    this.sessionPaused = false;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    this.cancelled = true;
    this.requestGeneration += 1;
    this.speechGeneration += 1;
    this.ttsAbortController?.abort();
    this.ttsAbortController = null;
    this.segmentAbortController?.abort();
    this.segmentAbortController = null;
    this.ttsQueue = [];
    this.isPlayingTts = false;
    if (this.ttsDrainResolver) {
      const resolve = this.ttsDrainResolver;
      this.ttsDrainResolver = null;
      resolve();
    }
    this.stopListening();
    this.speechStoppedByUser = true;
    this.speaking = false;
    const audio = this.activeAudio;
    this.activeAudio = null;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.currentTime = 0;
      if (this.activeAudioUrl) URL.revokeObjectURL(this.activeAudioUrl);
      this.activeAudioUrl = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    this.abortController?.abort();
    this.abortController = null;
    this.processing = false;
  }

  clearMessages() {
    this.startNewConversation();
  }

  getMessages(): VoiceMessage[] {
    return [...this.messages];
  }
}
