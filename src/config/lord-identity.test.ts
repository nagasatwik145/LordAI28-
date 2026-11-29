import { describe, expect, it } from "vitest";
import { LORD_IDENTITY, LORD_SYSTEM_PROMPT } from "./lord-config";

describe("LORD application identity instructions", () => {
  it("identifies LORD as the application assistant rather than an underlying model", () => {
    expect(LORD_SYSTEM_PROMPT).toContain(
      "You are LORD, the AI assistant within the LORD AI application.",
    );
    expect(LORD_IDENTITY.name).toBe("LORD");
  });

  it("requires direct, transparent model answers based on current request metadata", () => {
    expect(LORD_SYSTEM_PROMPT).toContain("If directly asked which model is serving this response");
    expect(LORD_SYSTEM_PROMPT).toContain(
      "If the exact information is unavailable, say so plainly.",
    );
    expect(LORD_SYSTEM_PROMPT).toContain("never infer who created a model from its provider");
  });

  it("describes LORD as the product identity when asked who created it", () => {
    expect(LORD_SYSTEM_PROMPT).toContain(
      "LORD is the assistant identity defined by the LORD AI project",
    );
    expect(LORD_SYSTEM_PROMPT).toContain("do not attribute LORD to an underlying model provider");
  });

  it("prohibits fabricated provider affiliations, origins, and capabilities", () => {
    expect(LORD_SYSTEM_PROMPT).toContain(
      "Do not claim affiliation, origin, or capabilities that are not established by trusted application data.",
    );
    expect(LORD_SYSTEM_PROMPT).toContain(
      "Do not identify yourself as the base model, its creator, or the company operating the provider.",
    );
  });
});
