import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { FISH_VOICES, LORD_DEFAULT_VOICE_ID, type FishVoice } from "./fish-voice-catalog";

const ALLOWED_VOICE_IDS = new Set<string>(FISH_VOICES.map((voice) => voice.id));
const DEFAULT_VOICES = FISH_VOICES.map((voice) => ({ ...voice })) as FishVoice[];

export async function getTrustedFishVoices(): Promise<FishVoice[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from("fish_voice_catalog")
      .select("id, name, description, category, is_default")
      .in("id", [...ALLOWED_VOICE_IDS]);

    if (error || !data) {
      console.error("[fish-voice-catalog] Could not load trusted voice catalog", error?.message);
      return DEFAULT_VOICES;
    }

    const byId = new Map<string, FishVoice>(data.map((voice) => [voice.id, voice as FishVoice]));
    return FISH_VOICES.map((voice) => byId.get(voice.id) ?? ({ ...voice } as FishVoice));
  } catch (error) {
    console.error("[fish-voice-catalog] Could not load trusted voice catalog", error);
    return DEFAULT_VOICES;
  }
}

export async function isTrustedFishVoiceId(value: unknown): Promise<boolean> {
  if (typeof value !== "string" || !ALLOWED_VOICE_IDS.has(value)) return false;
  try {
    const { data, error } = await supabaseAdmin
      .from("fish_voice_catalog")
      .select("id")
      .eq("id", value)
      .maybeSingle();
    if (error) return value === LORD_DEFAULT_VOICE_ID || ALLOWED_VOICE_IDS.has(value);
    return Boolean(data);
  } catch {
    return value === LORD_DEFAULT_VOICE_ID || ALLOWED_VOICE_IDS.has(value);
  }
}
