import { describe, expect, it } from "vitest";
import { DEFAULT_VOICE_RATE } from "./preferences";
import { buildFishTtsRequestBody } from "./fish-tts-request";

describe("Fish Audio TTS request speed", () => {
  it.each([0.85, DEFAULT_VOICE_RATE, 1.4])("sends %s as generated speech speed", (speed) => {
    expect(buildFishTtsRequestBody("Hello", speed, "voice-id")).toEqual({
      text: "Hello",
      format: "mp3",
      prosody: { speed },
      reference_id: "voice-id",
    });
  });

  it("uses the conversational default when a caller omits speed", () => {
    expect(buildFishTtsRequestBody("Hello", undefined, null).prosody.speed).toBe(
      DEFAULT_VOICE_RATE,
    );
  });
});
