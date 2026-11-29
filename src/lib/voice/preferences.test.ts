import { describe, expect, it } from "vitest";
import { DEFAULT_VOICE_RATE, resolveAccountVoicePreferences } from "./preferences";

describe("resolveAccountVoicePreferences", () => {
  it("uses saved account preferences", () => {
    expect(resolveAccountVoicePreferences({ auto_speak: false, voice_rate: 1.25 })).toEqual({
      auto_speak: false,
      voice_rate: 1.25,
    });
  });

  it("provides defaults and clamps invalid saved speeds", () => {
    expect(resolveAccountVoicePreferences(undefined)).toEqual({
      auto_speak: true,
      voice_rate: DEFAULT_VOICE_RATE,
    });
    expect(resolveAccountVoicePreferences({ voice_rate: 4 })).toEqual({
      auto_speak: true,
      voice_rate: 2,
    });
    expect(resolveAccountVoicePreferences({ voice_rate: Number.NaN })).toEqual({
      auto_speak: true,
      voice_rate: DEFAULT_VOICE_RATE,
    });
  });
});
