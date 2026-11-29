import { describe, expect, it } from "vitest";
import { createGeminiLiveAdapter } from "./gemini-live";
import { createOpenAIRealtimeAdapter } from "./openai-realtime";

describe.each([
  ["Gemini Live", createGeminiLiveAdapter],
  ["OpenAI Realtime", createOpenAIRealtimeAdapter],
])("%s placeholder adapter", (_name, createAdapter) => {
  it("reports unavailable and refuses to start a session", async () => {
    const adapter = createAdapter();
    expect(adapter.isConfigured()).toBe(false);
    expect((await adapter.healthCheck()).status).toBe("not-configured");
    await expect(
      adapter.startSession({
        userId: "user-1",
        mode: "balanced",
        voiceId: null,
        voiceRate: 1,
        autoSpeak: true,
        pageContext: "Voice",
        systemPrompt: "LORD",
        memoryPrompt: "",
        history: [],
      }),
    ).rejects.toThrow(/coming soon/i);
  });
});
