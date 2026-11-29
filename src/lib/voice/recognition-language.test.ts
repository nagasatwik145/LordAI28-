import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getVoiceRecognitionLanguage,
  VOICE_RECOGNITION_LANGUAGE_KEY,
} from "./recognition-language";

describe("getVoiceRecognitionLanguage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses the saved recognition language", () => {
    vi.stubGlobal("window", {
      localStorage: { getItem: vi.fn(() => "hi-IN") },
      navigator: { language: "en-US" },
    });
    expect(getVoiceRecognitionLanguage()).toBe("hi-IN");
  });

  it("uses the device language when system language is selected", () => {
    vi.stubGlobal("window", {
      localStorage: { getItem: vi.fn(() => "system") },
      navigator: { language: "en-IN" },
    });
    expect(getVoiceRecognitionLanguage()).toBe("en-IN");
  });

  it("uses en-US when storage or device language is unavailable", () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: vi.fn(() => {
          throw new Error("blocked");
        }),
      },
    });
    expect(getVoiceRecognitionLanguage()).toBe("en-US");
    expect(VOICE_RECOGNITION_LANGUAGE_KEY).toBe("lord-voice-recognition-language");
  });
});
