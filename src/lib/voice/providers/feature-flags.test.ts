import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { costTracker, isProviderAvailable } from "./feature-flags";

describe("voice provider availability", () => {
  beforeEach(() => costTracker.reset());

  afterEach(() => {
    costTracker.reset();
    vi.unstubAllEnvs();
  });

  it("keeps Fish Audio available while realtime placeholder providers remain unavailable", () => {
    vi.stubEnv("VOICE_ENABLE_GEMINI_LIVE", "true");
    vi.stubEnv("GEMINI_API_KEY", "test-gemini-key");
    vi.stubEnv("VOICE_ENABLE_OPENAI_REALTIME", "true");
    vi.stubEnv("OPENAI_API_KEY", "test-openai-key");
    vi.stubEnv("VOICE_FISH_AUDIO_ENABLED", "true");

    expect(isProviderAvailable("fish-audio")).toBe(true);
    expect(isProviderAvailable("gemini-live")).toBe(false);
    expect(isProviderAvailable("openai-realtime")).toBe(false);
  });
});
