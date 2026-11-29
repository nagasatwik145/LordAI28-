import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { App } from "@capacitor/app";
import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { useLocation } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { getSpeechRecognitionConstructor } from "@/lib/voice/webspeech-wake-engine";
import { monitoring } from "@/lib/monitoring-service";
import type { LordMode } from "@/lib/modes";
import {
  VoicePipeline,
  type VoiceControlCommand,
  type VoiceMessage,
  type VoicePipelineStatus,
} from "@/lib/voice/voice-pipeline";
import {
  getVoiceMicrophonePermission,
  microphonePermissionError,
  requestVoiceMicrophonePermission,
} from "@/lib/voice/microphone";
import { VoiceOrchestrator, createVoiceOrchestrator } from "@/lib/voice/providers/orchestrator";
import {
  createFishAudioAdapter,
  createGeminiLiveAdapter,
  createOpenAIRealtimeAdapter,
} from "@/lib/voice/providers";
import type { VoiceProviderEvent, VoiceSessionOptions } from "@/lib/voice/providers/types";
import { LORD_SYSTEM_PROMPT } from "@/config/lord-config";
import { updateUserSettings } from "@/lib/user-settings.functions";
import {
  detectVoicePlaybackCapabilities,
  supportsVoicePlayback,
} from "@/lib/voice/playback-capability";
import { DEFAULT_VOICE_RATE, resolveAccountVoicePreferences } from "@/lib/voice/preferences";

export type VoiceAssistantState =
  | "disabled"
  | "requesting_permission"
  | "restarting"
  | "wake_listening"
  | "activated"
  | "command_listening"
  | "processing"
  | "speaking"
  | "paused"
  | "ended"
  | "review"
  | "error";

type LegacyWakeStatus =
  "off" | "listening" | "heard" | "thinking" | "speaking" | "error" | "unsupported";

interface WakeWordContextValue {
  enabled: boolean;
  supported: boolean;
  wakeWordAvailable: boolean;
  status: LegacyWakeStatus;
  state: VoiceAssistantState;
  errorMessage: string;
  transcript: string;
  reply: string;
  messages: VoiceMessage[];
  activeConversationId: string | null;
  voiceOutputEnabled: boolean;
  voiceOutputSupported: boolean;
  voiceRate: number;
  toggle: () => void;
  enable: () => Promise<void>;
  stop: () => void;
  stopListening: () => void;
  startTapToTalk: () => Promise<void>;
  startVoiceConversation: () => Promise<void>;
  pauseVoiceConversation: () => void;
  resumeVoiceConversation: () => Promise<void>;
  endVoiceConversation: () => void;
  submitText: (text: string) => Promise<void>;
  setCommandHandler: (handler: ((text: string) => boolean) | null) => void;
  retryLast: () => Promise<void>;
  loadConversation: (conversationId: string) => Promise<void>;
  startNewConversation: () => void;
  stopSpeaking: () => void;
  saveVoicePreferences: (preferences: {
    auto_speak?: boolean;
    voice_rate?: number;
  }) => Promise<boolean>;
  clearMessages: () => void;
  interrupt: () => void;
}

const WakeWordContext = createContext<WakeWordContextValue | undefined>(undefined);

function asLegacyStatus(state: VoiceAssistantState, supported: boolean): LegacyWakeStatus {
  switch (state) {
    case "requesting_permission":
    case "processing":
    case "review":
      return "thinking";
    case "wake_listening":
    case "command_listening":
    case "restarting":
      return "listening";
    case "activated":
      return "heard";
    case "speaking":
      return "speaking";
    case "paused":
      return "off";
    case "error":
      return supported ? "error" : "unsupported";
    default:
      return "off";
  }
}

function getVoicePageContext(pathname: string) {
  const segments = pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => segment.toLowerCase());
  if (segments.includes("tutor")) return "LORD AI section: Tutor";
  if (segments.includes("study") || segments.includes("learning")) return "LORD AI section: Study";
  const section = segments[0];
  const labels: Record<string, string> = {
    chat: "Chat",
    study: "Study",
    tutor: "Tutor",
    community: "Community",
    documents: "Documents",
    command: "Command Center",
    projects: "Projects",
    research: "Research",
  };
  return section ? `LORD AI section: ${labels[section] ?? "Workspace"}` : "LORD AI dashboard";
}

export function WakeWordProvider({
  children,
  mode = "balanced",
  autoSpeak = true,
  voiceRate = DEFAULT_VOICE_RATE,
  voiceId = null,
}: {
  children: ReactNode;
  mode?: LordMode;
  autoSpeak?: boolean;
  voiceRate?: number;
  voiceId?: string | null;
}) {
  const queryClient = useQueryClient();
  const saveUserSettings = useServerFn(updateUserSettings);
  const location = useLocation();
  const [state, setState] = useState<VoiceAssistantState>("disabled");
  const [errorMessage, setErrorMessage] = useState("");
  const [transcript, setTranscript] = useState("");
  const [reply, setReply] = useState("");
  const [messages, setMessages] = useState<VoiceMessage[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [voiceOutputEnabled, setVoiceOutputState] = useState(autoSpeak);
  const [currentVoiceRate, setCurrentVoiceRate] = useState(voiceRate);
  const [userId, setUserId] = useState<string | null>(null);
  const [supported, setSupported] = useState(false);
  const [voiceOutputSupported, setVoiceOutputSupported] = useState(false);
  const pipelineRef = useRef<VoicePipeline | null>(null);
  const orchestratorRef = useRef<VoiceOrchestrator | null>(null);
  const adapterRef = useRef<ReturnType<typeof createFishAudioAdapter> | null>(null);
  const userIdRef = useRef<string | null>(null);
  const permissionRequestRef = useRef(0);
  const permissionInFlightRef = useRef(false);
  const continuousSessionRef = useRef(false);
  const commandHandlerRef = useRef<((text: string) => boolean) | null>(null);
  const controlHandlerRef = useRef<(command: VoiceControlCommand) => void>(() => {});
  const enabledRef = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  useEffect(() => {
    setSupported(
      Boolean(navigator.mediaDevices?.getUserMedia) && Boolean(getSpeechRecognitionConstructor()),
    );
    setVoiceOutputSupported(supportsVoicePlayback(detectVoicePlaybackCapabilities()));
  }, []);

  useEffect(() => {
    void supabase.auth.getUser().then(({ data, error }) => {
      if (!error && data.user) {
        setUserId(data.user.id);
        userIdRef.current = data.user.id;
      }
    });
  }, []);

  const updateState = useCallback((next: VoiceAssistantState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const handleOrchestratorEvent = useCallback(
    (event: VoiceProviderEvent) => {
      switch (event.type) {
        case "error":
          setErrorMessage(event.error ?? "");
          updateState("error");
          if (event.error) {
            void monitoring.logEvent({
              type: "error",
              category: "voice",
              message: event.error,
            });
          }
          break;
        case "status":
          if (event.status === "error") {
            continuousSessionRef.current = false;
            enabledRef.current = false;
          }
          break;
        default:
          break;
      }
    },
    [updateState],
  );

  const stop = useCallback(() => {
    permissionRequestRef.current += 1;
    permissionInFlightRef.current = false;
    enabledRef.current = false;
    continuousSessionRef.current = false;
    void orchestratorRef.current?.stopSession();
    updateState("disabled");
  }, [updateState]);

  const pauseForLifecycle = useCallback(
    (message: string) => {
      stop();
      setErrorMessage(message);
      updateState("paused");
    },
    [stop, updateState],
  );

  const saveVoicePreferences = useCallback(
    async (preferences: { auto_speak?: boolean; voice_rate?: number }) => {
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      const accountBacked = Boolean(authData.user);
      if (accountBacked) await saveUserSettings({ data: preferences });
      const resolved = resolveAccountVoicePreferences({
        auto_speak: preferences.auto_speak ?? voiceOutputEnabled,
        voice_rate: preferences.voice_rate ?? currentVoiceRate,
      });
      setVoiceOutputState(resolved.auto_speak);
      setCurrentVoiceRate(resolved.voice_rate);
      pipelineRef.current?.setVoiceOutput(resolved.auto_speak);
      orchestratorRef.current?.setVoiceOutput(resolved.auto_speak);
      pipelineRef.current?.setVoiceRate(resolved.voice_rate);
      orchestratorRef.current?.setVoiceRate(resolved.voice_rate);
      if (accountBacked) {
        queryClient.setQueryData(
          ["user_settings"],
          (previous: Record<string, unknown> | undefined) => ({
            default_mode: "balanced",
            voice_id: null,
            notifications_enabled: true,
            theme: "dark",
            ...previous,
            ...resolved,
          }),
        );
        await queryClient.invalidateQueries({ queryKey: ["user_settings"] });
      }
      return accountBacked;
    },
    [currentVoiceRate, queryClient, saveUserSettings, voiceOutputEnabled],
  );

  const wirePipeline = useCallback(() => {
    if (pipelineRef.current) return pipelineRef.current;
    const pipeline = new VoicePipeline(mode, voiceOutputEnabled, currentVoiceRate, voiceId);
    pipeline.setPageContext(getVoicePageContext(location.pathname));
    pipeline.onControlCommand = (command) => controlHandlerRef.current(command);
    pipeline.onStatusChange = (pipelineStatus: VoicePipelineStatus) => {
      if (pipelineStatus === "error") {
        continuousSessionRef.current = false;
        enabledRef.current = false;
      }
      if (pipelineStatus === "wake_listening" && !continuousSessionRef.current) {
        enabledRef.current = false;
        updateState("disabled");
      } else if (pipelineStatus === "wake_listening") {
        updateState("wake_listening");
      } else {
        updateState(pipelineStatus);
      }
    };
    pipeline.onTranscript = setTranscript;
    pipeline.onResponse = setReply;
    pipeline.onCommand = (text) => commandHandlerRef.current?.(text) ?? false;
    pipeline.onError = (message) => {
      setErrorMessage(message);
      if (message) monitoring.logEvent({ type: "error", category: "voice", message });
    };
    pipeline.onMessagesChange = setMessages;
    pipeline.onConversationChange = (conversationId) => {
      setActiveConversationId(conversationId);
      if (conversationId) {
        void queryClient.invalidateQueries({ queryKey: ["voice-conversations"] });
      }
    };
    pipelineRef.current = pipeline;

    // Wrap the pipeline in the Fish Audio adapter and expose it through the
    // Voice Orchestrator. The adapter chains callbacks so both the orchestrator
    // event stream and this provider's UI state receive notifications.
    const adapter = createFishAudioAdapter(undefined, pipeline);
    const orchestrator = createVoiceOrchestrator({
      adapters: {
        "fish-audio": adapter,
        "gemini-live": createGeminiLiveAdapter(),
        "openai-realtime": createOpenAIRealtimeAdapter(),
      },
      onEvent: (event: VoiceProviderEvent) => {
        handleOrchestratorEvent(event);
      },
    });
    adapterRef.current = adapter;
    orchestratorRef.current = orchestrator;

    return pipeline;
  }, [
    location.pathname,
    mode,
    queryClient,
    updateState,
    voiceOutputEnabled,
    currentVoiceRate,
    voiceId,
    handleOrchestratorEvent,
  ]);

  useEffect(() => {
    orchestratorRef.current?.setVoiceId(voiceId);
    pipelineRef.current?.setVoiceId(voiceId);
  }, [voiceId]);

  useEffect(() => {
    const preferences = resolveAccountVoicePreferences({
      auto_speak: autoSpeak,
      voice_rate: voiceRate,
    });
    setVoiceOutputState(preferences.auto_speak);
    setCurrentVoiceRate(preferences.voice_rate);
    pipelineRef.current?.setVoiceOutput(preferences.auto_speak);
    orchestratorRef.current?.setVoiceOutput(preferences.auto_speak);
    pipelineRef.current?.setVoiceRate(preferences.voice_rate);
    orchestratorRef.current?.setVoiceRate(preferences.voice_rate);
  }, [autoSpeak, voiceRate]);

  const enable = useCallback(async () => {
    enabledRef.current = false;
    setErrorMessage(
      "A local ‘Hey Lord’ wake-word model is not bundled yet. Use Tap to Talk for voice commands.",
    );
    updateState("error");
  }, [updateState]);

  const startTapToTalk = useCallback(async () => {
    if (!supported) {
      setErrorMessage("Speech recognition is not supported. Use the text command box instead.");
      updateState("error");
      return;
    }
    if (permissionInFlightRef.current) return;
    permissionInFlightRef.current = true;
    const requestId = ++permissionRequestRef.current;
    if (!enabledRef.current) updateState("requesting_permission");
    try {
      if (!enabledRef.current) {
        const permission = await getVoiceMicrophonePermission();
        console.info(
          JSON.stringify({ event: "voice_microphone_permission_state", state: permission }),
        );
        if (permission !== "granted") await requestVoiceMicrophonePermission();
      }
      console.info(JSON.stringify({ event: "voice_microphone_permission_result", granted: true }));
      if (requestId !== permissionRequestRef.current) return;
      enabledRef.current = true;
    } catch (error) {
      if (requestId !== permissionRequestRef.current) return;
      console.warn(
        JSON.stringify({
          event: "voice_microphone_permission_result",
          granted: false,
          errorName: error instanceof Error ? error.name : "unknown",
        }),
      );
      enabledRef.current = false;
      setErrorMessage(microphonePermissionError(error));
      updateState("error");
      return;
    } finally {
      if (requestId === permissionRequestRef.current) permissionInFlightRef.current = false;
    }
    wirePipeline().startListening();
  }, [supported, updateState, wirePipeline]);

  const buildSessionOptions = useCallback(
    (): VoiceSessionOptions => ({
      userId: userId ?? "",
      conversationId: activeConversationId ?? undefined,
      mode,
      voiceId,
      voiceRate: currentVoiceRate,
      autoSpeak: voiceOutputEnabled,
      pageContext: getVoicePageContext(location.pathname),
      systemPrompt: LORD_SYSTEM_PROMPT,
      memoryPrompt: "",
      history: messages,
    }),
    [
      userId,
      activeConversationId,
      mode,
      voiceId,
      currentVoiceRate,
      voiceOutputEnabled,
      location.pathname,
      messages,
    ],
  );

  const startVoiceConversation = useCallback(async () => {
    if (!supported || permissionInFlightRef.current) {
      if (!supported) {
        setErrorMessage("Continuous speech recognition is unavailable here. Use text chat.");
        updateState("error");
      }
      return;
    }

    // Unlock browser audio policy synchronously on user gesture
    try {
      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioContextClass) {
        const audioCtx = new AudioContextClass();
        if (audioCtx.state === "suspended") {
          void audioCtx.resume();
        }
      }
    } catch {
      // Ignore audio context errors
    }

    permissionInFlightRef.current = true;
    const requestId = ++permissionRequestRef.current;
    updateState("requesting_permission");
    setErrorMessage("");
    try {
      // The Web Speech API owns microphone capture and permission. Avoid opening
      // a second getUserMedia stream alongside the recognizer.
      continuousSessionRef.current = true;
      enabledRef.current = true;
      await wirePipeline();
      await orchestratorRef.current?.startSession(buildSessionOptions(), "fish-audio");
    } catch (error) {
      continuousSessionRef.current = false;
      enabledRef.current = false;
      setErrorMessage(microphonePermissionError(error));
      updateState("error");
    } finally {
      if (requestId === permissionRequestRef.current) permissionInFlightRef.current = false;
    }
  }, [supported, updateState, wirePipeline, buildSessionOptions]);

  const pauseVoiceConversation = useCallback(() => {
    continuousSessionRef.current = false;
    enabledRef.current = false;
    adapterRef.current?.getPipeline()?.pauseConversation();
    updateState("paused");
  }, [updateState]);

  const endVoiceConversation = useCallback(() => {
    permissionRequestRef.current += 1;
    permissionInFlightRef.current = false;
    enabledRef.current = false;
    continuousSessionRef.current = false;
    void orchestratorRef.current?.stopSession();
    setErrorMessage("");
    updateState("ended");
  }, [updateState]);

  const resumeVoiceConversation = useCallback(async () => {
    if (!supported || permissionInFlightRef.current) return;
    permissionInFlightRef.current = true;
    const requestId = ++permissionRequestRef.current;
    updateState("requesting_permission");
    try {
      continuousSessionRef.current = true;
      enabledRef.current = true;
      if (!wirePipeline().resumeConversation()) {
        continuousSessionRef.current = false;
        enabledRef.current = false;
      }
    } catch (error) {
      continuousSessionRef.current = false;
      enabledRef.current = false;
      setErrorMessage(microphonePermissionError(error));
      updateState("error");
    } finally {
      if (requestId === permissionRequestRef.current) permissionInFlightRef.current = false;
    }
  }, [supported, updateState, wirePipeline]);

  const submitText = useCallback(
    async (text: string) => {
      await wirePipeline();
      const orch = orchestratorRef.current;
      if (!orch) return;
      if (!orch.isSessionActive()) {
        await orch.startSession(buildSessionOptions(), "fish-audio");
      }
      await orch.sendText(text);
    },
    [wirePipeline, buildSessionOptions],
  );
  const stopListening = useCallback(() => {
    if (stateRef.current !== "command_listening") return;
    if (continuousSessionRef.current) {
      adapterRef.current?.getPipeline()?.pauseConversation();
      continuousSessionRef.current = false;
      enabledRef.current = false;
      updateState("paused");
      return;
    }
    enabledRef.current = false;
    adapterRef.current?.getPipeline()?.stopListening();
    updateState("disabled");
  }, [updateState]);
  const setCommandHandler = useCallback((handler: ((text: string) => boolean) | null) => {
    commandHandlerRef.current = handler;
  }, []);
  const retryLast = useCallback(() => wirePipeline().retryLast(), [wirePipeline]);
  const loadConversation = useCallback(
    async (conversationId: string) => {
      stop();
      setErrorMessage("");
      try {
        await wirePipeline().loadConversation(conversationId);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to load voice history.";
        setErrorMessage(message);
        updateState("error");
      }
    },
    [stop, updateState, wirePipeline],
  );
  const startNewConversation = useCallback(() => {
    stop();
    wirePipeline().startNewConversation();
    setErrorMessage("");
  }, [stop, wirePipeline]);
  const stopSpeaking = useCallback(() => adapterRef.current?.getPipeline()?.stopSpeaking(), []);
  const interrupt = useCallback(() => void orchestratorRef.current?.interrupt(), []);
  const clearMessages = useCallback(() => {
    startNewConversation();
  }, [startNewConversation]);
  const toggle = useCallback(() => {
    if (enabledRef.current || stateRef.current === "requesting_permission") stop();
    else void enable();
  }, [enable, stop]);

  useEffect(() => {
    adapterRef.current?.getPipeline()?.setPageContext(getVoicePageContext(location.pathname));
    pipelineRef.current?.setPageContext(getVoicePageContext(location.pathname));
  }, [location.pathname]);

  useEffect(() => {
    controlHandlerRef.current = (command) => {
      switch (command) {
        case "pause":
          pauseVoiceConversation();
          break;
        case "resume":
          if (stateRef.current === "paused" || continuousSessionRef.current) {
            void resumeVoiceConversation();
          }
          break;
        case "repeat":
          if (!adapterRef.current?.getPipeline()?.repeatLastResponse()) {
            setErrorMessage("There is no LORD reply to repeat yet.");
          }
          break;
        case "slower":
          adapterRef.current?.getPipeline()?.speakSlower();
          setErrorMessage("I’ll speak more slowly from now on.");
          break;
        case "stop-speaking":
          adapterRef.current?.getPipeline()?.stopSpeaking();
          break;
        case "end":
          endVoiceConversation();
          break;
      }
    };
  }, [endVoiceConversation, pauseVoiceConversation, resumeVoiceConversation]);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT") return;
      continuousSessionRef.current = false;
      enabledRef.current = false;
      void orchestratorRef.current?.stopSession();
      pipelineRef.current?.startNewConversation();
      userIdRef.current = null;
      setUserId(null);
      setMessages([]);
      setActiveConversationId(null);
      setErrorMessage("");
      updateState("ended");
    });
    return () => data.subscription.unsubscribe();
  }, [updateState]);

  useEffect(() => {
    orchestratorRef.current?.setVoiceOutput(voiceOutputEnabled);
    pipelineRef.current?.setVoiceOutput(voiceOutputEnabled);
  }, [voiceOutputEnabled]);

  useEffect(() => {
    const handleVisibility = () => {
      if (
        document.visibilityState === "hidden" &&
        [
          "requesting_permission",
          "restarting",
          "wake_listening",
          "activated",
          "command_listening",
          "processing",
          "speaking",
        ].includes(stateRef.current)
      ) {
        pauseForLifecycle(
          "Voice mode paused because this tab is in the background. Enable it again when you return.",
        );
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, [pauseForLifecycle]);

  useEffect(() => {
    let disposed = false;
    let permission: PermissionStatus | null = null;
    const handlePermissionChange = () => {
      if (!permission || permission.state !== "denied" || !enabledRef.current) return;
      stop();
      setErrorMessage(
        "Microphone permission was revoked. Allow microphone access in browser settings, then resume voice.",
      );
      updateState("error");
    };
    if (navigator.permissions?.query) {
      void navigator.permissions
        .query({ name: "microphone" as PermissionName })
        .then((status) => {
          if (disposed) return;
          permission = status;
          permission.addEventListener("change", handlePermissionChange);
        })
        .catch(() => undefined);
    }
    const handleDeviceChange = () => {
      if (!enabledRef.current || !navigator.mediaDevices?.enumerateDevices) return;
      void navigator.mediaDevices.enumerateDevices().then((devices) => {
        if (!enabledRef.current || devices.some((device) => device.kind === "audioinput")) return;
        stop();
        setErrorMessage("The microphone was disconnected. Reconnect it and resume voice.");
        updateState("error");
      });
    };
    navigator.mediaDevices?.addEventListener("devicechange", handleDeviceChange);
    return () => {
      disposed = true;
      permission?.removeEventListener("change", handlePermissionChange);
      navigator.mediaDevices?.removeEventListener("devicechange", handleDeviceChange);
    };
  }, [stop, updateState]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let active = true;
    let listener: PluginListenerHandle | null = null;
    void App.addListener("appStateChange", ({ isActive }) => {
      if (
        active &&
        !isActive &&
        [
          "requesting_permission",
          "restarting",
          "wake_listening",
          "activated",
          "command_listening",
          "processing",
          "speaking",
        ].includes(stateRef.current)
      ) {
        pauseForLifecycle(
          "Voice mode paused because LORD is in the background. Return to the app and activate voice manually.",
        );
      }
    })
      .then((handle) => {
        if (!active) void handle.remove();
        else listener = handle;
      })
      .catch((error: unknown) => {
        console.error("[voice] Could not subscribe to Android app lifecycle changes.", error);
      });
    return () => {
      active = false;
      void listener?.remove();
    };
  }, [pauseForLifecycle]);

  useEffect(
    () => () => {
      enabledRef.current = false;
      void orchestratorRef.current?.stopSession();
    },
    [],
  );

  const legacyStatus = asLegacyStatus(state, supported);
  const value: WakeWordContextValue = {
    enabled: enabledRef.current || state === "requesting_permission",
    supported,
    wakeWordAvailable: false,
    status: legacyStatus,
    state,
    errorMessage,
    transcript,
    reply,
    messages,
    activeConversationId,
    voiceOutputEnabled,
    voiceOutputSupported,
    voiceRate: currentVoiceRate,
    toggle,
    enable,
    stop,
    stopListening,
    startTapToTalk,
    startVoiceConversation,
    pauseVoiceConversation,
    resumeVoiceConversation,
    endVoiceConversation,
    submitText,
    setCommandHandler,
    retryLast,
    loadConversation,
    startNewConversation,
    stopSpeaking,
    saveVoicePreferences,
    clearMessages,
    interrupt,
  };

  return <WakeWordContext.Provider value={value}>{children}</WakeWordContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components -- custom hook is intentionally exported alongside the provider
export function useWakeWord() {
  const context = useContext(WakeWordContext);
  if (!context) throw new Error("useWakeWord must be used within WakeWordProvider");
  return context;
}
