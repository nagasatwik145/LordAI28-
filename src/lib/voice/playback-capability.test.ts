import { describe, expect, it } from "vitest";
import { supportsVoicePlayback } from "./playback-capability";

describe("supportsVoicePlayback", () => {
  it("accepts Fish Audio playback through HTML audio and object URLs", () => {
    expect(
      supportsVoicePlayback({ audioElement: true, objectUrl: true, speechSynthesis: false }),
    ).toBe(true);
  });

  it("accepts browser speech synthesis as a fallback", () => {
    expect(
      supportsVoicePlayback({ audioElement: false, objectUrl: false, speechSynthesis: true }),
    ).toBe(true);
  });

  it("reports unavailable when neither playback path is supported", () => {
    expect(
      supportsVoicePlayback({ audioElement: true, objectUrl: false, speechSynthesis: false }),
    ).toBe(false);
  });
});
