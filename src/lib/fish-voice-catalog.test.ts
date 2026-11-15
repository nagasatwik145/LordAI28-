import { describe, expect, it } from "vitest";
import {
  requireHealthCenterAdmin,
  requireSupabaseRequestAuth,
} from "@/integrations/supabase/auth-middleware";
import {
  FISH_VOICES,
  LORD_DEFAULT_VOICE_ID,
  isFishVoiceIdFormat,
} from "@/lib/voice/fish-voice-catalog";
import { Route as catalogRoute } from "@/routes/api/voice/catalog";
import { Route as catalogManageRoute } from "@/routes/api/voice/catalog/manage";

describe("Fish Audio Voice Studio catalog", () => {
  it("defines exactly four Voice Studio voices in the required order", () => {
    expect(FISH_VOICES).toHaveLength(4);
    expect(FISH_VOICES.map((voice) => voice.name)).toEqual([
      "Lord",
      "Lord-Tutor",
      "Potato",
      "Victor",
    ]);
  });
  it("keeps the Lord voice as the only default catalog entry", () => {
    expect(FISH_VOICES[0].id).toBe(LORD_DEFAULT_VOICE_ID);
    expect(FISH_VOICES[0].id).toBe("9588f14d88ab4ad2b0e43d3edd6f4e0c");
    expect(FISH_VOICES[0].name).toBe("Lord");
    expect(FISH_VOICES[0].description).toBe(
      "The original LORD voice and default voice for all users and sessions.",
    );
    expect(FISH_VOICES[0].is_default).toBe(true);
    expect(FISH_VOICES.filter((voice) => voice.is_default)).toHaveLength(1);
  });

  it("maps Lord-Tutor, Potato, and Victor to the correct IDs", () => {
    expect(FISH_VOICES[1]).toMatchObject({
      name: "Lord-Tutor",
      id: "9de091e13a954983acda089d1c3e83ec",
      is_default: false,
    });
    expect(FISH_VOICES[2]).toMatchObject({
      name: "Potato",
      id: "b5b2d75e20714cea8a93411b36bda311",
      is_default: false,
    });
    expect(FISH_VOICES[3]).toMatchObject({
      name: "Victor",
      id: "ef9c79b62ef34530bf452c0e50e3c260",
      is_default: false,
    });
  });

  it("accepts all approved Fish Audio reference IDs and rejects invalid values", () => {
    for (const voice of FISH_VOICES) {
      expect(isFishVoiceIdFormat(voice.id)).toBe(true);
    }
    expect(isFishVoiceIdFormat("not-a-voice-id")).toBe(false);
    expect(isFishVoiceIdFormat("123")).toBe(false);
    expect(isFishVoiceIdFormat("")).toBe(false);
  });

  it("allows authenticated catalog reads but gates management behind admin middleware", () => {
    expect(catalogRoute.options.server?.middleware).toContain(requireSupabaseRequestAuth);
    expect(catalogManageRoute.options.server?.middleware).toContain(requireHealthCenterAdmin);
  });
});
