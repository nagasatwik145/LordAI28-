export interface VoicePlaybackCapabilities {
  audioElement: boolean;
  objectUrl: boolean;
  speechSynthesis: boolean;
}

export function supportsVoicePlayback(capabilities: VoicePlaybackCapabilities): boolean {
  const fishAudioPlayback = capabilities.audioElement && capabilities.objectUrl;
  return fishAudioPlayback || capabilities.speechSynthesis;
}

export function detectVoicePlaybackCapabilities(): VoicePlaybackCapabilities {
  if (typeof window === "undefined") {
    return { audioElement: false, objectUrl: false, speechSynthesis: false };
  }
  return {
    audioElement:
      typeof document !== "undefined" && typeof document.createElement("audio").play === "function",
    objectUrl: typeof URL !== "undefined" && typeof URL.createObjectURL === "function",
    speechSynthesis: "speechSynthesis" in window,
  };
}
