export const VOICE_RECOGNITION_LANGUAGE_KEY = "lord-voice-recognition-language";

export const VOICE_RECOGNITION_LANGUAGES = [
  { value: "system", label: "Device language" },
  { value: "en-US", label: "English (United States)" },
  { value: "en-GB", label: "English (United Kingdom)" },
  { value: "hi-IN", label: "Hindi (India)" },
] as const;

export function getVoiceRecognitionLanguage(): string {
  if (typeof window === "undefined") return "en-US";
  try {
    const preference = window.localStorage.getItem(VOICE_RECOGNITION_LANGUAGE_KEY);
    if (preference && preference !== "system") return preference;
  } catch {
    // Use the browser language when local storage is unavailable.
  }
  return window.navigator?.language || "en-US";
}

export function saveVoiceRecognitionLanguage(language: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(VOICE_RECOGNITION_LANGUAGE_KEY, language);
  } catch {
    // Recognition still uses the selected language until the page is closed.
  }
}
