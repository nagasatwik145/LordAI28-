import { describe, expect, it } from "vitest";
import {
  findSafeSpeechChunkBoundary,
  normalizeSpeechText,
  shouldReadSourcesAloud,
} from "./speech-text";

describe("normalizeSpeechText", () => {
  it("removes decorative symbol sequences without changing the displayed text", () => {
    expect(normalizeSpeechText("@ ! > . $ # & * ( ) ^ % _ + + = |")).toBe("");
  });

  it("speaks meaningful currency, percentages, math, and handles", () => {
    expect(normalizeSpeechText("50% costs $100. A + B = C. @username")).toBe(
      "50 percent costs 100 dollars. A plus B equals C. at username",
    );
  });

  it("removes Markdown syntax, keeps useful link labels, and omits destinations", () => {
    const spoken = normalizeSpeechText(
      "## Useful **answer**\n\n- Read [the guide](https://example.com/docs?q=1).\n> Keep the quote.",
    );
    expect(spoken).toContain("Useful answer");
    expect(spoken).toContain("Read the guide");
    expect(spoken).not.toContain("example dot com");
    expect(spoken).toContain("Keep the quote");
    expect(spoken).not.toMatch(/[#*`|]/);
  });

  it("turns fenced JSON into key and value phrases", () => {
    expect(normalizeSpeechText('Result: ```json\n{"ok":true,"count":3}\n```')).toBe(
      "Result: ok: true. count: 3",
    );
  });

  it("speaks raw JSON as fields instead of punctuation", () => {
    expect(normalizeSpeechText('{"email":"a+b@example.com","total":"$100"}')).toBe(
      "email: a plus b at example dot com. total: 100 dollars",
    );
  });

  it("speaks code and mathematical operators as words", () => {
    expect(normalizeSpeechText("Use `foo_bar`; x === 2, 2 * 3 >= 6, and x^2.")).toBe(
      "Use foo bar; x is strictly equal to 2, 2 times 3 is greater than or equal to 6, and x to the power of 2.",
    );
    expect(normalizeSpeechText("Return Promise<User> from the function.")).toBe(
      "Return Promise of User from the function.",
    );
  });

  it("speaks email addresses and URLs without reading delimiter characters", () => {
    expect(normalizeSpeechText("Email name@example.com or visit https://example.com/a-b.")).toBe(
      "Email name at example dot com or visit",
    );
  });

  it("removes citations and source metadata while preserving the answer, dates, and values", () => {
    expect(
      normalizeSpeechText(
        "Revenue was $2.4 million in 2026 [1]. [S2] The report was published on 2026-11-29.\n\n### Sources\n1. [Annual report](https://example.com/report) — example.com · Published November 2026",
      ),
    ).toBe(
      "Revenue was 2.4 million dollars in 2026. The report was published on November 29, 2026.",
    );
  });

  it("preserves meaningful Markdown link text but removes citation-only links", () => {
    expect(
      normalizeSpeechText(
        "Read [the research summary](https://example.com/report) [S1](https://example.org).",
      ),
    ).toBe("Read the research summary.");
  });

  it("reads sources and URLs only when the user explicitly requests them", () => {
    const request = "Please read the sources and URLs aloud.";
    expect(shouldReadSourcesAloud(request)).toBe(true);
    expect(
      normalizeSpeechText("Sources: [Example](https://example.com/article)", {
        readSourcesAloud: shouldReadSourcesAloud(request),
      }),
    ).toContain("example dot com slash article");
    expect(shouldReadSourcesAloud("What are the main findings?")).toBe(false);
  });

  it("keeps explicit website descriptions while removing default source footers", () => {
    expect(normalizeSpeechText("The report is useful.\n\nReferences:\nexample.com/report")).toBe(
      "The report is useful.",
    );
    expect(
      normalizeSpeechText("Describe https://example.com for me.", { readSourcesAloud: true }),
    ).toContain("example dot com");
  });

  it("does not split streaming chunks inside citations, URLs, or Markdown links", () => {
    const buffer = `The answer is 42 [S1](https://example.com/a-long-reference) and more explanation that continues past the normal chunk length to keep reading naturally.`;
    const boundary = findSafeSpeechChunkBoundary(buffer, 55);
    expect(boundary).toBeGreaterThan(25);
    expect(buffer.slice(0, boundary)).not.toMatch(/\[S?\d*$/i);
    expect(buffer.slice(0, boundary)).not.toMatch(/https?:\/\/[^\s]*$/i);
    expect(buffer.slice(0, boundary)).not.toMatch(/\[[^\]]*$/);
  });

  it("expands common abbreviations and ISO dates while preserving mixed-language words", () => {
    expect(normalizeSpeechText("Dr. Lee: e.g. 50% on 2026-11-09. Hola, 世界!")).toBe(
      "Doctor Lee: for example 50 percent on November 9, 2026. Hola, 世界.",
    );
  });

  it("removes HTML and decodes entities", () => {
    expect(normalizeSpeechText("<p>Fish &amp; chips</p> &lt;safe&gt;")).toBe("Fish and chips safe");
  });

  it("reads table cells and list content without Markdown bars or bullets", () => {
    expect(
      normalizeSpeechText("| Name | Score |\n| --- | --- |\n| Ada | 50% |\n\n- Next step"),
    ).toBe("Name, Score. Ada, 50 percent. Next step");
  });

  it("is stable when applied at both client and server TTS boundaries", () => {
    const once = normalizeSpeechText("A + B = 3, visit the website.");
    expect(normalizeSpeechText(once)).toBe(once);
  });
});
