import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticatedFetch: vi.fn(),
  getUser: vi.fn(),
  getSession: vi.fn(),
  from: vi.fn(),
}));

vi.mock("@/lib/authenticated-fetch", () => ({ authenticatedFetch: mocks.authenticatedFetch }));
vi.mock("@/lib/api-config", () => ({ getApiBaseUrl: () => "" }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getUser: mocks.getUser, getSession: mocks.getSession }, from: mocks.from },
}));

import { VoicePipeline } from "./voice-pipeline";
import { DEFAULT_VOICE_RATE } from "./preferences";

const conversationId = "11111111-1111-4111-8111-111111111111";
const assistantStream = () =>
  new Response('data: {"type":"text-delta","delta":"Hello from LORD."}\n\n', {
    headers: { "Content-Type": "text/event-stream" },
  });

const streamedAssistantResponse = (deltas: string[]) =>
  new Response(
    deltas.map((delta) => `data: ${JSON.stringify({ type: "text-delta", delta })}\n\n`).join(""),
    { headers: { "Content-Type": "text/event-stream" } },
  );

function setupDatabase() {
  const messageInsert = vi.fn().mockResolvedValue({ error: null });
  mocks.getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
  mocks.getSession.mockResolvedValue({
    data: { session: { user: { id: "user-1" } } },
    error: null,
  });
  mocks.from.mockImplementation((table: string) => {
    if (table === "conversations") {
      return {
        insert: () => ({
          select: () => ({ single: async () => ({ data: { id: conversationId }, error: null }) }),
        }),
        update: () => ({ eq: async () => ({ error: null }) }),
      };
    }
    return { insert: messageInsert };
  });
  mocks.authenticatedFetch.mockImplementation(async () => assistantStream());
  return { messageInsert };
}

describe("VoicePipeline", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupDatabase();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts text to the shared authenticated /api/chat route and renders the response", async () => {
    const pipeline = new VoicePipeline("balanced", false);
    const onMessagesChange = vi.fn();
    pipeline.onMessagesChange = onMessagesChange;
    await pipeline.submitText("How are you?");

    expect(mocks.authenticatedFetch).toHaveBeenCalledWith(
      "/api/chat",
      expect.objectContaining({ method: "POST", headers: expect.any(Object) }),
    );
    const request = mocks.authenticatedFetch.mock.calls[0][1];
    const body = JSON.parse(request.body);
    expect(body.messages.at(-1).parts[0].text).toBe("How are you?");
    expect(onMessagesChange).toHaveBeenLastCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ role: "assistant", text: "Hello from LORD." }),
      ]),
    );
  });

  it("sends the selected voice and speed to the authenticated Fish Audio endpoint", async () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn(() => "blob:voice-preview"),
      revokeObjectURL: vi.fn(),
    });
    vi.stubGlobal(
      "Audio",
      class {
        preload = "";
        onended: (() => void) | null = null;
        onerror: (() => void) | null = null;
        async play() {}
        pause() {}
      },
    );
    mocks.authenticatedFetch.mockResolvedValue(new Response(new Blob(["audio"]), { status: 200 }));
    const voiceId = "9de091e13a954983acda089d1c3e83ec";
    const pipeline = new VoicePipeline("balanced", true, 1.15, voiceId);
    pipeline.setVoiceRate(1.4);

    await (pipeline as unknown as { speak: (text: string) => Promise<boolean> }).speak(
      "Voice **selection** test! A + B = 50%.",
    );

    expect(mocks.authenticatedFetch).toHaveBeenCalledWith(
      "/api/voice/tts",
      expect.objectContaining({ method: "POST" }),
    );
    expect(JSON.parse(mocks.authenticatedFetch.mock.calls[0][1].body)).toEqual({
      text: "Voice selection test. A plus B equals 50 percent.",
      speed: 1.4,
      voiceId,
      readSourcesAloud: false,
    });
  });

  it("keeps streamed citations and source footers in the transcript but out of Fish Audio", async () => {
    class FakeAudio {
      static instances: FakeAudio[] = [];
      src = "";
      preload = "";
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      play = vi.fn().mockResolvedValue(undefined);
      pause = vi.fn();
      currentTime = 0;
      constructor() {
        FakeAudio.instances.push(this);
      }
    }
    vi.stubGlobal("window", { Audio: FakeAudio });
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn(() => "blob:speech-clean"),
      revokeObjectURL: vi.fn(),
    });
    const fullAnswer =
      "The answer is 42 [S1]. The value was 2.4 in 2026.\n\n### Sources\n1. [Example report](<https://example.com/report>) — example.com · Published 2026";
    const ttsBodies: Array<{ text: string; readSourcesAloud?: boolean }> = [];
    mocks.authenticatedFetch.mockImplementation(async (url: string | URL, init?: RequestInit) => {
      if (String(url) === "/api/chat") {
        return streamedAssistantResponse([
          "The answer is 42 [S",
          "1]. The value was 2.4 in 2026.",
          "\n\n### Sou",
          "rces\n1. [Example report](<https://example.com/report>) — example.com · Published 2026",
        ]);
      }
      const body = JSON.parse((init?.body as string) ?? "{}") as {
        text: string;
        readSourcesAloud?: boolean;
      };
      ttsBodies.push(body);
      return new Response(new Blob(["audio"], { type: "audio/mpeg" }));
    });
    const pipeline = new VoicePipeline("balanced", true);
    await pipeline.submitText("What was the answer?");

    expect(pipeline.getMessages().find((message) => message.role === "assistant")?.text).toBe(
      fullAnswer,
    );
    await vi.waitFor(() => expect(ttsBodies.length).toBeGreaterThan(1));
    expect(ttsBodies.map(({ text }) => text).join(" ")).toContain("The answer is 42");
    expect(ttsBodies.map(({ text }) => text).join(" ")).toContain("2.4");
    expect(ttsBodies.map(({ text }) => text).join(" ")).not.toMatch(
      /source|example|https|\.com|published/i,
    );
    expect(ttsBodies.every((body) => body.readSourcesAloud === false)).toBe(true);
    pipeline.stop();
  });

  it("reads sources aloud when the user explicitly asks for them", async () => {
    class FakeAudio {
      static instances: FakeAudio[] = [];
      src = "";
      preload = "";
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      play = vi.fn().mockResolvedValue(undefined);
      pause = vi.fn();
      currentTime = 0;
      constructor() {
        FakeAudio.instances.push(this);
      }
    }
    vi.stubGlobal("window", { Audio: FakeAudio });
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn(() => "blob:speech-sources"),
      revokeObjectURL: vi.fn(),
    });
    const ttsBodies: Array<{ text: string; readSourcesAloud?: boolean }> = [];
    mocks.authenticatedFetch.mockImplementation(async (url: string | URL, init?: RequestInit) => {
      if (String(url) === "/api/chat") {
        return streamedAssistantResponse([
          "Here is the requested source.\n\nSources: [Example report](https://example.com/report)",
        ]);
      }
      ttsBodies.push(JSON.parse((init?.body as string) ?? "{}"));
      return new Response(new Blob(["audio"], { type: "audio/mpeg" }));
    });
    const pipeline = new VoicePipeline("balanced", true);
    await pipeline.submitText("Please read the sources and URLs aloud.");

    await vi.waitFor(() => expect(ttsBodies.length).toBeGreaterThan(1));
    expect(ttsBodies.every((body) => body.readSourcesAloud === true)).toBe(true);
    expect(ttsBodies.map(({ text }) => text).join(" ")).toContain("Sources");
    expect(ttsBodies.map(({ text }) => text).join(" ")).toContain("example dot com");
    pipeline.stop();
  });

  it.each([
    { label: "default", rate: DEFAULT_VOICE_RATE },
    { label: "slower", rate: 0.85 },
    { label: "faster", rate: 1.4 },
  ])("keeps the $label Fish speed across prefetched speech chunks", async ({ rate }) => {
    class FakeAudio {
      static instances: FakeAudio[] = [];
      preload = "";
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      play = vi.fn().mockResolvedValue(undefined);
      pause = vi.fn();
      currentTime = 0;
      constructor(readonly src: string) {
        FakeAudio.instances.push(this);
      }
    }
    FakeAudio.instances = [];
    vi.stubGlobal("window", { Audio: FakeAudio });
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn(() => "blob:chunk"),
      revokeObjectURL: vi.fn(),
    });
    mocks.authenticatedFetch.mockImplementation(async (url: string | URL) => {
      if (String(url) === "/api/voice/tts") {
        return new Response(new Blob(["audio"], { type: "audio/mpeg" }));
      }
      return assistantStream();
    });

    const pipeline = new VoicePipeline("balanced", true, rate);
    const internal = pipeline as unknown as { enqueueTtsSegment: (text: string) => void };
    internal.enqueueTtsSegment("First sentence.");
    await vi.waitFor(() => expect(FakeAudio.instances).toHaveLength(1));
    internal.enqueueTtsSegment("Second sentence.");
    await vi.waitFor(() => expect(mocks.authenticatedFetch).toHaveBeenCalledTimes(2));

    const ttsRequests = mocks.authenticatedFetch.mock.calls.map(([, init]) =>
      JSON.parse((init as RequestInit).body as string),
    );
    expect(ttsRequests.map((request) => request.speed)).toEqual([rate, rate]);
    expect(FakeAudio.instances).toHaveLength(1);

    FakeAudio.instances[0].onended?.();
    await vi.waitFor(() => expect(FakeAudio.instances).toHaveLength(2));
    expect(FakeAudio.instances[1].play).toHaveBeenCalledOnce();
    FakeAudio.instances[1].onended?.();
    pipeline.stop();
  });

  it.each([0.85, DEFAULT_VOICE_RATE, 1.4])(
    "interrupts active and prefetched audio at speed %s",
    async (rate) => {
      class FakeAudio {
        static instance: FakeAudio | null = null;
        preload = "";
        onended: (() => void) | null = null;
        onerror: (() => void) | null = null;
        play = vi.fn().mockResolvedValue(undefined);
        pause = vi.fn();
        currentTime = 0;
        constructor(readonly src: string) {
          FakeAudio.instance = this;
        }
      }
      vi.stubGlobal("window", { Audio: FakeAudio });
      vi.stubGlobal("Audio", FakeAudio);
      vi.stubGlobal("URL", {
        createObjectURL: vi.fn(() => "blob:interrupt"),
        revokeObjectURL: vi.fn(),
      });
      const requestSignals: AbortSignal[] = [];
      let ttsCalls = 0;
      mocks.authenticatedFetch.mockImplementation((url: string | URL, init?: RequestInit) => {
        if (String(url) !== "/api/voice/tts") return Promise.resolve(assistantStream());
        requestSignals.push(init?.signal as AbortSignal);
        ttsCalls += 1;
        if (ttsCalls > 1) {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted", "AbortError")),
              { once: true },
            );
          });
        }
        return Promise.resolve(new Response(new Blob(["audio"], { type: "audio/mpeg" })));
      });

      const pipeline = new VoicePipeline("balanced", true, rate);
      const internal = pipeline as unknown as { enqueueTtsSegment: (text: string) => void };
      internal.enqueueTtsSegment("Playing now.");
      await vi.waitFor(() => expect(FakeAudio.instance).toBeTruthy());
      internal.enqueueTtsSegment("Queued next.");
      await vi.waitFor(() => expect(ttsCalls).toBe(2));

      pipeline.interrupt();

      expect(FakeAudio.instance?.pause).toHaveBeenCalledOnce();
      expect(requestSignals).toHaveLength(2);
      expect(requestSignals.every((signal) => signal.aborted)).toBe(true);
      pipeline.stop();
    },
  );

  it("regenerates a prefetched chunk at the new speed without stalling the queue", async () => {
    class FakeAudio {
      static instances: FakeAudio[] = [];
      preload = "";
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      play = vi.fn().mockResolvedValue(undefined);
      pause = vi.fn();
      currentTime = 0;
      constructor(readonly src: string) {
        FakeAudio.instances.push(this);
      }
    }
    vi.stubGlobal("window", { Audio: FakeAudio });
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn(() => "blob:rate-change"),
      revokeObjectURL: vi.fn(),
    });
    let callCount = 0;
    let stalePrefetchSignal: AbortSignal | undefined;
    mocks.authenticatedFetch.mockImplementation((url: string | URL, init?: RequestInit) => {
      if (String(url) !== "/api/voice/tts") return Promise.resolve(assistantStream());
      callCount += 1;
      if (callCount === 2) {
        stalePrefetchSignal = init?.signal as AbortSignal;
        return new Promise<Response>((_resolve, reject) => {
          stalePrefetchSignal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        });
      }
      return Promise.resolve(new Response(new Blob(["audio"], { type: "audio/mpeg" })));
    });

    const pipeline = new VoicePipeline("balanced", true, DEFAULT_VOICE_RATE);
    const internal = pipeline as unknown as { enqueueTtsSegment: (text: string) => void };
    internal.enqueueTtsSegment("Current sentence.");
    await vi.waitFor(() => expect(FakeAudio.instances).toHaveLength(1));
    internal.enqueueTtsSegment("Next sentence.");
    await vi.waitFor(() => expect(callCount).toBe(2));

    pipeline.setVoiceRate(1.4);
    await vi.waitFor(() => expect(callCount).toBe(3));
    const speeds = mocks.authenticatedFetch.mock.calls.map(
      ([, init]) => JSON.parse((init as RequestInit).body as string).speed,
    );
    expect(speeds).toEqual([DEFAULT_VOICE_RATE, DEFAULT_VOICE_RATE, 1.4]);
    expect(stalePrefetchSignal?.aborted).toBe(true);

    FakeAudio.instances[0].onended?.();
    await vi.waitFor(() => expect(FakeAudio.instances).toHaveLength(2));
    expect(FakeAudio.instances[1].play).toHaveBeenCalledOnce();
    FakeAudio.instances[1].onended?.();
    pipeline.stop();
  });

  it("uses the same clean speech text for browser fallback and leaves message text unchanged", async () => {
    const speechSynthesis = {
      cancel: vi.fn(),
      speak: vi.fn((utterance: MockUtterance) => queueMicrotask(() => utterance.onend?.())),
    };
    class MockUtterance {
      rate = 1;
      onstart: (() => void) | null = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(readonly text: string) {}
    }
    vi.stubGlobal("window", { speechSynthesis });
    vi.stubGlobal("SpeechSynthesisUtterance", MockUtterance);
    const rawAnswer = "Hello! **A + B** = 50%.";
    mocks.authenticatedFetch
      .mockImplementationOnce(
        async () =>
          new Response(`data: ${JSON.stringify({ type: "text-delta", delta: rawAnswer })}\n\n`, {
            headers: { "Content-Type": "text/event-stream" },
          }),
      )
      // Every TTS call is unavailable so LORD falls back to browser synthesis.
      .mockImplementation(async () => new Response(null, { status: 503 }));
    const pipeline = new VoicePipeline("balanced", true);
    const onMessagesChange = vi.fn();
    pipeline.onMessagesChange = onMessagesChange;
    await pipeline.submitText("Please read this naturally");

    // Streaming TTS sends completed sentences one at a time, so the first TTS call
    // carries a clean sentence segment rather than the entire reply.
    const firstTtsCall = mocks.authenticatedFetch.mock.calls.find(
      ([url]) => url === "/api/voice/tts",
    );
    expect(firstTtsCall).toBeTruthy();
    const firstTtsText = JSON.parse(firstTtsCall![1].body).text;
    expect(firstTtsText.length).toBeGreaterThan(0);
    const requestText = "Hello. A plus B equals 50 percent.";
    expect(onMessagesChange.mock.calls.at(-1)?.[0]).toEqual(
      expect.arrayContaining([expect.objectContaining({ role: "assistant", text: rawAnswer })]),
    );
    // When TTS is unavailable, LORD falls back to browser speech synthesis for the
    // full clean reply text.
    await vi.waitFor(() => expect(speechSynthesis.speak).toHaveBeenCalledTimes(2));
    expect(speechSynthesis.speak.mock.calls.map(([utterance]) => utterance.text).join(" ")).toBe(
      requestText,
    );
    expect(rawAnswer).toBe("Hello! **A + B** = 50%.");
  });

  it("handles exact voice controls locally, adds coarse page context, and leaves ordinary text alone", async () => {
    const pipeline = new VoicePipeline("balanced", false);
    const command = vi.fn();
    pipeline.onControlCommand = command;
    pipeline.setPageContext("LORD AI section: Study");

    await pipeline.submitText("Hey, LORD, pause listening!");
    expect(command).toHaveBeenCalledWith("pause");
    expect(mocks.authenticatedFetch).not.toHaveBeenCalled();

    await pipeline.submitText("I might stop voice someday, but keep helping me.");
    const body = JSON.parse(mocks.authenticatedFetch.mock.calls[0][1].body);
    expect(body.context).toEqual({ page: "LORD AI section: Study", responseStyle: "concise" });
    expect(command).toHaveBeenCalledOnce();
  });

  it.each([
    ["Bye LORD", "end"],
    ["Stop voice.", "end"],
    ["Turn off voice!", "end"],
    ["Resume listening", "resume"],
    ["Repeat that", "repeat"],
    ["Speak slower", "slower"],
    ["Stop speaking", "stop-speaking"],
  ] as const)("recognizes the exact voice control %s", async (text, expected) => {
    const pipeline = new VoicePipeline("balanced", false);
    const command = vi.fn();
    pipeline.onControlCommand = command;
    await pipeline.submitText(text);
    expect(command).toHaveBeenCalledExactlyOnceWith(expected);
    expect(mocks.authenticatedFetch).not.toHaveBeenCalled();
  });

  it("stores voice conversations with the voice metadata tag so history queries match the database", async () => {
    const pipeline = new VoicePipeline("balanced", false);
    const insertSpy = vi.fn().mockReturnValue({
      select: () => ({ single: async () => ({ data: { id: conversationId }, error: null }) }),
    });
    mocks.from.mockImplementation((table: string) => {
      if (table === "conversations") {
        return {
          insert: insertSpy,
          update: () => ({ eq: async () => ({ error: null }) }),
        };
      }
      return { insert: vi.fn().mockResolvedValue({ error: null }) };
    });

    await pipeline.submitText("Say hello");

    expect(insertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: "user-1",
        metadata: { source: "voice" },
      }),
    );
  });

  it("falls back when the metadata column has not been added to conversations yet", async () => {
    const pipeline = new VoicePipeline("balanced", false);
    const insertSpy = vi.fn((payload: Record<string, unknown>) => ({
      select: () => ({
        single: async () => {
          if (payload.metadata) {
            return {
              data: null,
              error: {
                code: "42703",
                message: "column conversations.metadata does not exist",
              },
            };
          }
          return { data: { id: conversationId }, error: null };
        },
      }),
    }));
    mocks.from.mockImplementation((table: string) => {
      if (table === "conversations") {
        return {
          insert: insertSpy,
          update: () => ({ eq: async () => ({ error: null }) }),
        };
      }
      return { insert: vi.fn().mockResolvedValue({ error: null }) };
    });

    await pipeline.submitText("Say hello");

    expect(insertSpy).toHaveBeenCalledTimes(2);
    expect(insertSpy.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        user_id: "user-1",
        metadata: { source: "voice" },
      }),
    );
    expect(insertSpy.mock.calls[1][0]).toEqual({
      user_id: "user-1",
      title: "Say hello",
    });
  });

  it("allows guest voice requests without database writes when a guest cookie is present", async () => {
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });
    mocks.getUser.mockResolvedValue({
      data: { user: null },
      error: new Error("Auth session missing"),
    });
    vi.stubGlobal("document", { cookie: "lord_guest_session=test-session" });

    const pipeline = new VoicePipeline("balanced", false);
    await pipeline.submitText("Guest voice command");

    expect(mocks.authenticatedFetch).toHaveBeenCalledTimes(1);
    expect(mocks.getUser).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
    expect(pipeline.getMessages()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: "user", text: "Guest voice command" }),
        expect.objectContaining({ role: "assistant", text: "Hello from LORD." }),
      ]),
    );
  });

  it("preserves a failed transcript and retries the same saved user message", async () => {
    const { messageInsert } = setupDatabase();
    mocks.authenticatedFetch
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockImplementationOnce(async () => assistantStream());
    const pipeline = new VoicePipeline("balanced", false);
    const onError = vi.fn();
    pipeline.onError = onError;

    await pipeline.submitText("Original command");
    expect(onError).toHaveBeenLastCalledWith(expect.stringContaining("Check your connection"));
    const originalId = pipeline.getMessages()[0].id;
    await pipeline.retryLast();

    expect(pipeline.getMessages().filter((message) => message.role === "user")).toHaveLength(1);
    expect(pipeline.getMessages()[0].id).toBe(originalId);
    expect(messageInsert).toHaveBeenCalledTimes(2);
    expect(mocks.authenticatedFetch).toHaveBeenCalledTimes(2);
  });

  it("shows a friendly provider error and retries the failed voice request without duplicating its message", async () => {
    const { messageInsert } = setupDatabase();
    const providerError = JSON.stringify({
      success: false,
      code: "AI_PROVIDER_UNAVAILABLE",
      provider: "openrouter",
      model: "cohere/north-mini-code:free",
      message: "OpenRouter is temporarily unavailable.",
      recoverable: true,
      requestId: "request-123",
    });
    mocks.authenticatedFetch
      .mockResolvedValueOnce(
        new Response(`data: ${JSON.stringify({ type: "error", errorText: providerError })}\n\n`, {
          headers: { "Content-Type": "text/event-stream" },
        }),
      )
      .mockImplementationOnce(async () => assistantStream());
    const pipeline = new VoicePipeline("balanced", false);
    const onError = vi.fn();
    pipeline.onError = onError;

    await pipeline.submitText("Original voice request");
    expect(onError).toHaveBeenLastCalledWith(
      "LORD couldn't get a response from the available models. Please retry your command.",
    );
    await pipeline.retryLast();

    expect(pipeline.getMessages().filter((message) => message.role === "user")).toHaveLength(1);
    expect(messageInsert.mock.calls.filter(([payload]) => payload.role === "user")).toHaveLength(1);
    const requestBodies = mocks.authenticatedFetch.mock.calls.map(([, init]) =>
      JSON.parse((init as RequestInit).body as string),
    );
    expect(requestBodies[0].messages).toEqual(requestBodies[1].messages);
    expect(requestBodies[0].context).toEqual({ page: "LORD AI", responseStyle: "concise" });
  });

  it("explains structured Supabase failures rather than hiding them as a generic voice error", async () => {
    mocks.from.mockImplementation((table: string) =>
      table === "conversations"
        ? {
            insert: () => ({
              select: () => ({ single: async () => ({ data: null, error: { code: "42501" } }) }),
            }),
          }
        : { insert: vi.fn() },
    );
    const pipeline = new VoicePipeline("balanced", false);
    const onError = vi.fn();
    pipeline.onError = onError;
    await pipeline.submitText("Can you help?");

    expect(onError).toHaveBeenCalledWith(expect.stringContaining("database access was denied"));
    expect(mocks.authenticatedFetch).not.toHaveBeenCalled();
  });

  it("handles multiple consecutive commands without carrying failed state forward", async () => {
    const pipeline = new VoicePipeline("balanced", false);
    await pipeline.submitText("First command");
    await pipeline.submitText("Second command");

    expect(
      pipeline
        .getMessages()
        .filter((message) => message.role === "user")
        .map((m) => m.text),
    ).toEqual(["First command", "Second command"]);
    expect(pipeline.getMessages().filter((message) => message.role === "assistant")).toHaveLength(
      2,
    );
  });

  it("starts one Chrome Web Speech recognition session and surfaces network/no-speech failures", () => {
    class FakeRecognition {
      continuous = false;
      interimResults = false;
      lang = "";
      start = vi.fn();
      stop = vi.fn();
      abort = vi.fn();
      onresult:
        | ((event: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void)
        | null = null;
      onend: (() => void) | null = null;
      onerror: ((event: { error?: string }) => void) | null = null;
    }
    vi.stubGlobal("window", {
      webkitSpeechRecognition: FakeRecognition,
      navigator: { language: "hi-IN" },
    });
    const pipeline = new VoicePipeline("balanced", false);
    const onError = vi.fn();
    pipeline.onError = onError;

    expect(pipeline.startListening()).toBe(true);
    expect(pipeline.startListening()).toBe(false);
    const recognition = (pipeline as unknown as { recognition: FakeRecognition }).recognition;
    expect(recognition.lang).toBe("hi-IN");
    recognition.onerror?.({ error: "network" });
    expect(onError).toHaveBeenLastCalledWith(expect.stringContaining("speech service"));
    pipeline.stop();
    expect(recognition.abort).toHaveBeenCalledOnce();

    const noSpeechPipeline = new VoicePipeline("balanced", false);
    const noSpeechError = vi.fn();
    noSpeechPipeline.onError = noSpeechError;
    noSpeechPipeline.startListening();
    const noSpeechRecognition = (noSpeechPipeline as unknown as { recognition: FakeRecognition })
      .recognition;
    noSpeechRecognition.onerror?.({ error: "no-speech" });
    expect(noSpeechError).toHaveBeenLastCalledWith(expect.stringContaining("didn't hear"));
    noSpeechPipeline.stop();
  });

  it("submits a finalized Chrome transcript and rejects an empty final transcript", async () => {
    class FakeRecognition {
      continuous = false;
      interimResults = false;
      lang = "";
      start = vi.fn();
      stop = vi.fn();
      abort = vi.fn();
      onresult:
        | ((event: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void)
        | null = null;
      onend: (() => void) | null = null;
      onerror: ((event: { error?: string }) => void) | null = null;
    }
    vi.stubGlobal("window", { webkitSpeechRecognition: FakeRecognition });
    const pipeline = new VoicePipeline("balanced", false);
    const onTranscript = vi.fn();
    pipeline.onTranscript = onTranscript;
    pipeline.startListening();
    const recognition = (pipeline as unknown as { recognition: FakeRecognition }).recognition;
    recognition.onresult?.({
      results: [{ isFinal: true, 0: { transcript: "Find my next meeting" } }],
    });
    await vi.waitFor(() => expect(mocks.authenticatedFetch).toHaveBeenCalledOnce());
    expect(onTranscript).toHaveBeenCalledWith("Find my next meeting");
    expect(
      JSON.parse(mocks.authenticatedFetch.mock.calls[0][1].body).messages[0].parts[0].text,
    ).toBe("Find my next meeting");

    const emptyPipeline = new VoicePipeline("balanced", false);
    const onError = vi.fn();
    emptyPipeline.onError = onError;
    emptyPipeline.startListening();
    const emptyRecognition = (emptyPipeline as unknown as { recognition: FakeRecognition })
      .recognition;
    emptyRecognition.onresult?.({ results: [{ isFinal: true, 0: { transcript: "   " } }] });
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("couldn't make out any words"));
    emptyPipeline.stop();
  });

  it("registers capture handlers before start and forwards interim and final speech results", async () => {
    let handlersReadyWhenStarted = false;
    class FakeRecognition {
      continuous = false;
      interimResults = false;
      lang = "";
      onstart: (() => void) | null = null;
      onaudiostart: (() => void) | null = null;
      onspeechstart: (() => void) | null = null;
      onspeechend: (() => void) | null = null;
      onaudioend: (() => void) | null = null;
      onresult:
        | ((event: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void)
        | null = null;
      onend: (() => void) | null = null;
      onerror: ((event: { error?: string }) => void) | null = null;
      start = vi.fn(() => {
        handlersReadyWhenStarted = Boolean(
          this.onstart &&
          this.onaudiostart &&
          this.onspeechstart &&
          this.onspeechend &&
          this.onaudioend &&
          this.onresult &&
          this.onerror &&
          this.onend,
        );
      });
      stop = vi.fn();
      abort = vi.fn();
    }
    vi.stubGlobal("window", { webkitSpeechRecognition: FakeRecognition });
    const pipeline = new VoicePipeline("balanced", false);
    const transcripts: string[] = [];
    pipeline.onTranscript = (value) => transcripts.push(value);
    pipeline.startListening();
    const recognition = (pipeline as unknown as { recognition: FakeRecognition }).recognition;
    expect(handlersReadyWhenStarted).toBe(true);
    recognition.onstart?.();
    recognition.onaudiostart?.();
    recognition.onspeechstart?.();
    recognition.onresult?.({
      results: [{ isFinal: false, 0: { transcript: "Check my" } }],
    });
    expect(transcripts).toContain("Check my");
    expect(mocks.authenticatedFetch).not.toHaveBeenCalled();

    recognition.onresult?.({
      results: [{ isFinal: true, 0: { transcript: "Check my calendar" } }],
    });
    await vi.waitFor(() => expect(mocks.authenticatedFetch).toHaveBeenCalledOnce());
    expect(transcripts).toContain("Check my calendar");
    expect(pipeline.getMessages().filter((message) => message.role === "user")).toHaveLength(1);
    pipeline.stop();
  });

  it("restarts listening after a completed turn only while the voice session remains active", async () => {
    class FakeRecognition {
      continuous = false;
      interimResults = false;
      lang = "";
      onstart: (() => void) | null = null;
      start = vi.fn();
      stop = vi.fn();
      abort = vi.fn();
      onresult:
        | ((event: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void)
        | null = null;
      onend: (() => void) | null = null;
      onerror: ((event: { error?: string }) => void) | null = null;
    }
    const instances: FakeRecognition[] = [];
    class RecordingRecognition extends FakeRecognition {
      constructor() {
        super();
        instances.push(this);
      }
    }
    vi.stubGlobal("window", { webkitSpeechRecognition: RecordingRecognition });
    const pipeline = new VoicePipeline("balanced", false);
    expect(pipeline.startConversation()).toBe(true);
    expect(pipeline.startConversation()).toBe(false);
    instances[0].onresult?.({
      results: [{ isFinal: true, 0: { transcript: "First hands free turn" } }],
    });
    await vi.waitFor(() => expect(mocks.authenticatedFetch).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(instances).toHaveLength(2);
    expect(instances[1].start).toHaveBeenCalledOnce();

    instances[1].onresult?.({
      results: [{ isFinal: true, 0: { transcript: "Second hands free turn" } }],
    });
    await vi.waitFor(() => expect(mocks.authenticatedFetch).toHaveBeenCalledTimes(2));
    expect(
      pipeline
        .getMessages()
        .filter((message) => message.role === "user")
        .map((message) => message.text),
    ).toEqual(["First hands free turn", "Second hands free turn"]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(instances).toHaveLength(3);

    pipeline.pauseConversation();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(instances).toHaveLength(3);
    pipeline.stop();
  });

  it("restarts unexpected Chrome recognition ends and resets retries after each successful start", async () => {
    vi.useFakeTimers();
    try {
      const instances: Array<{
        start: ReturnType<typeof vi.fn>;
        onstart: (() => void) | null;
        onend: (() => void) | null;
      }> = [];
      class FakeRecognition {
        continuous = false;
        interimResults = false;
        lang = "";
        onstart: (() => void) | null = null;
        onend: (() => void) | null = null;
        onerror: ((event: { error?: string }) => void) | null = null;
        onresult = null;
        start = vi.fn();
        stop = vi.fn();
        abort = vi.fn();
        constructor() {
          instances.push(this);
        }
      }
      vi.stubGlobal("window", { webkitSpeechRecognition: FakeRecognition });
      const pipeline = new VoicePipeline("balanced", false);
      const states: string[] = [];
      const onError = vi.fn();
      pipeline.onStatusChange = (state) => states.push(state);
      pipeline.onError = onError;

      expect(pipeline.startConversation()).toBe(true);
      for (let turn = 0; turn < 4; turn += 1) {
        const recognition = instances[turn];
        recognition.onstart?.();
        recognition.onend?.();
        expect(states.at(-1)).toBe("restarting");
        await vi.advanceTimersByTimeAsync(400);
        expect(instances).toHaveLength(turn + 2);
      }
      instances.at(-1)?.onstart?.();
      expect(states.at(-1)).toBe("command_listening");
      expect(onError).not.toHaveBeenCalledWith(expect.stringContaining("stopped repeatedly"));
      pipeline.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops a rapid loop of unexpected ends and reports recovery only after repeated failures", async () => {
    vi.useFakeTimers();
    try {
      const instances: Array<{ onstart: (() => void) | null; onend: (() => void) | null }> = [];
      class FakeRecognition {
        continuous = false;
        interimResults = false;
        lang = "";
        onstart: (() => void) | null = null;
        onend: (() => void) | null = null;
        onerror = null;
        onresult = null;
        start = vi.fn();
        stop = vi.fn();
        abort = vi.fn();
        constructor() {
          instances.push(this);
        }
      }
      vi.stubGlobal("window", { webkitSpeechRecognition: FakeRecognition });
      const pipeline = new VoicePipeline("balanced", false);
      const onError = vi.fn();
      pipeline.onError = onError;
      pipeline.startConversation();
      for (let ended = 0; ended < 5; ended += 1) {
        const recognition = instances.at(-1)!;
        recognition.onstart?.();
        recognition.onend?.();
        if (ended < 4) await vi.advanceTimersByTimeAsync(400);
      }
      expect(instances).toHaveLength(5);
      expect(onError).toHaveBeenCalledWith(expect.stringContaining("keeps closing"));
      await vi.advanceTimersByTimeAsync(10000);
      expect(instances).toHaveLength(5);
      pipeline.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not restart after an intentional pause or session end, even if a queued onend arrives", async () => {
    vi.useFakeTimers();
    try {
      const instances: Array<{ onstart: (() => void) | null; onend: (() => void) | null }> = [];
      class FakeRecognition {
        continuous = false;
        interimResults = false;
        lang = "";
        onstart: (() => void) | null = null;
        onend: (() => void) | null = null;
        onerror = null;
        onresult = null;
        start = vi.fn();
        stop = vi.fn();
        abort = vi.fn();
        constructor() {
          instances.push(this);
        }
      }
      vi.stubGlobal("window", { webkitSpeechRecognition: FakeRecognition });
      const pipeline = new VoicePipeline("balanced", false);
      pipeline.startConversation();
      const staleEnd = instances[0].onend;
      pipeline.pauseConversation();
      staleEnd?.();
      await vi.advanceTimersByTimeAsync(5000);
      expect(instances).toHaveLength(1);

      expect(pipeline.resumeConversation()).toBe(true);
      const endSession = instances[1].onend;
      pipeline.stop();
      endSession?.();
      await vi.advanceTimersByTimeAsync(5000);
      expect(instances).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("allows a user retry after permission failure without looping or duplicating recognition", () => {
    const instances: Array<{
      onerror: ((event: { error?: string }) => void) | null;
      start: ReturnType<typeof vi.fn>;
    }> = [];
    class FakeRecognition {
      continuous = false;
      interimResults = false;
      lang = "";
      onstart = null;
      onend = null;
      onresult = null;
      onerror: ((event: { error?: string }) => void) | null = null;
      start = vi.fn();
      stop = vi.fn();
      abort = vi.fn();
      constructor() {
        instances.push(this);
      }
    }
    vi.stubGlobal("window", { webkitSpeechRecognition: FakeRecognition });
    const pipeline = new VoicePipeline("balanced", false);
    const onError = vi.fn();
    pipeline.onError = onError;
    pipeline.startConversation();
    instances[0].onerror?.({ error: "not-allowed" });
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("permission was denied"));

    expect(pipeline.startConversation()).toBe(true);
    expect(instances).toHaveLength(2);
    expect(pipeline.startListening()).toBe(false);
    expect(instances).toHaveLength(2);
    pipeline.stop();
  });

  it("does not process a duplicated final transcript from a recognition instance", async () => {
    class FakeRecognition {
      continuous = false;
      interimResults = false;
      lang = "";
      onstart = null;
      onend = null;
      onerror = null;
      onresult:
        | ((event: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void)
        | null = null;
      start = vi.fn();
      stop = vi.fn();
      abort = vi.fn();
    }
    vi.stubGlobal("window", { webkitSpeechRecognition: FakeRecognition });
    const pipeline = new VoicePipeline("balanced", false);
    pipeline.startListening();
    const recognition = (pipeline as unknown as { recognition: FakeRecognition }).recognition;
    const onResult = recognition.onresult;
    const finalEvent = { results: [{ isFinal: true, 0: { transcript: "Unique command" } }] };
    onResult?.(finalEvent);
    onResult?.(finalEvent);
    await vi.waitFor(() => expect(mocks.authenticatedFetch).toHaveBeenCalledOnce());
    expect(pipeline.getMessages().filter((message) => message.role === "user")).toHaveLength(1);
    pipeline.stop();
  });

  it("stops automatic restarts after permission denial but allows a manual retry", async () => {
    vi.useFakeTimers();
    try {
      const instances: FakeRecognition[] = [];
      class FakeRecognition {
        continuous = false;
        interimResults = false;
        lang = "";
        onstart = null;
        onend = null;
        onresult = null;
        onerror: ((event: { error?: string }) => void) | null = null;
        start = vi.fn();
        stop = vi.fn();
        abort = vi.fn();
        constructor() {
          instances.push(this);
        }
      }
      vi.stubGlobal("window", { webkitSpeechRecognition: FakeRecognition });
      const pipeline = new VoicePipeline("balanced", false);
      pipeline.startConversation();
      instances[0].onerror?.({ error: "service-not-allowed" });
      await vi.advanceTimersByTimeAsync(10000);
      expect(instances).toHaveLength(1);
      expect(pipeline.startListening()).toBe(true);
      expect(instances).toHaveLength(2);
      pipeline.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("bounds repeated speech-service failures instead of restarting forever", async () => {
    vi.useFakeTimers();
    try {
      const instances: Array<{
        start: ReturnType<typeof vi.fn>;
        abort: ReturnType<typeof vi.fn>;
        onerror: ((event: { error?: string }) => void) | null;
      }> = [];
      class FailingRecognition {
        continuous = false;
        interimResults = false;
        lang = "";
        onresult = null;
        onend = null;
        onerror: ((event: { error?: string }) => void) | null = null;
        start = vi.fn(() => setTimeout(() => this.onerror?.({ error: "network" }), 0));
        stop = vi.fn();
        abort = vi.fn();
        constructor() {
          instances.push(this);
        }
      }
      vi.stubGlobal("window", { webkitSpeechRecognition: FailingRecognition });
      const pipeline = new VoicePipeline("balanced", false);
      const onError = vi.fn();
      pipeline.onError = onError;
      expect(pipeline.startConversation()).toBe(true);

      await vi.runAllTimersAsync();
      expect(instances).toHaveLength(4);
      expect(onError).toHaveBeenCalledWith(expect.stringContaining("stopped repeatedly"));
      pipeline.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers a clear fallback when Chrome Web Speech recognition is unavailable", () => {
    vi.stubGlobal("window", {});
    const pipeline = new VoicePipeline("balanced", false);
    const onError = vi.fn();
    pipeline.onError = onError;

    expect(pipeline.startListening()).toBe(false);
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("not supported"));
  });

  it("waits for the recognition start event before reporting listening and handles spoken exit locally", () => {
    class FakeRecognition {
      continuous = false;
      interimResults = false;
      lang = "";
      start = vi.fn();
      stop = vi.fn();
      abort = vi.fn();
      onstart: (() => void) | null = null;
      onresult:
        | ((event: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void)
        | null = null;
      onend: (() => void) | null = null;
      onerror: ((event: { error?: string }) => void) | null = null;
    }
    vi.stubGlobal("window", { webkitSpeechRecognition: FakeRecognition });
    const pipeline = new VoicePipeline("balanced", false);
    const states: string[] = [];
    const control = vi.fn();
    pipeline.onStatusChange = (state) => states.push(state);
    pipeline.onControlCommand = control;

    expect(pipeline.startConversation()).toBe(true);
    expect(states.at(-1)).toBe("requesting_permission");
    const recognition = (pipeline as unknown as { recognition: FakeRecognition }).recognition;
    recognition.onstart?.();
    expect(states.at(-1)).toBe("command_listening");
    recognition.onresult?.({ results: [{ isFinal: true, 0: { transcript: "Bye LORD" } }] });
    expect(control).toHaveBeenCalledExactlyOnceWith("end");
    expect(mocks.authenticatedFetch).not.toHaveBeenCalled();
    pipeline.stop();
  });

  it("reports successful and failed TTS playback without hiding the text response", async () => {
    class FakeAudio {
      static instances: FakeAudio[] = [];
      src = "";
      preload = "";
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onpause: (() => void) | null = null;
      play = vi.fn().mockResolvedValue(undefined);
      pause = vi.fn();
      currentTime = 0;

      constructor() {
        FakeAudio.instances.push(this);
      }
    }

    const createObjectURL = vi.fn(() => "blob:mock-audio");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("window", {
      Audio: FakeAudio,
      URL: { createObjectURL, revokeObjectURL },
    });
    vi.stubGlobal("Audio", FakeAudio);
    mocks.authenticatedFetch.mockImplementation(async (url: string | URL) => {
      const target = typeof url === "string" ? url : url.toString();
      if (target === "/api/chat") return assistantStream();
      return new Response(new Blob(["music"], { type: "audio/mpeg" }));
    });

    const pipeline = new VoicePipeline("balanced", true);
    const onError = vi.fn();
    pipeline.onError = onError;

    await pipeline.submitText("Speak this response");
    await vi.waitFor(() => expect(mocks.authenticatedFetch).toHaveBeenCalledTimes(2));
    const firstAudio = (pipeline as unknown as { activeAudio: FakeAudio | null }).activeAudio;
    expect(firstAudio).toBeTruthy();
    firstAudio!.onended?.();
    expect(pipeline.getMessages().some((message) => message.text === "Hello from LORD.")).toBe(
      true,
    );

    await pipeline.submitText("Speak another response");
    const secondAudio = (pipeline as unknown as { activeAudio: FakeAudio | null }).activeAudio;
    secondAudio!.onerror?.();
    expect(pipeline.getMessages().some((message) => message.text === "Hello from LORD.")).toBe(
      true,
    );
  });
});
