import { describe, expect, it } from "vitest";
import { nextMissionControlOpen } from "./mission-control-state";

describe("Mission Control disclosure state", () => {
  it("opens when a voice mission command needs review", () => {
    expect(nextMissionControlOpen(false, "voice-command")).toBe(true);
  });

  it("does not hide an outstanding confirmation", () => {
    expect(nextMissionControlOpen(true, "toggle", true)).toBe(true);
  });

  it("allows normal collapse and expansion without a pending action", () => {
    expect(nextMissionControlOpen(true, "toggle")).toBe(false);
    expect(nextMissionControlOpen(false, "toggle")).toBe(true);
  });
});
