export interface AccountVoicePreferences {
  auto_speak: boolean;
  voice_rate: number;
}

export const DEFAULT_VOICE_RATE = 1.15;

export function resolveAccountVoicePreferences(
  preferences: Partial<AccountVoicePreferences> | null | undefined,
): AccountVoicePreferences {
  const rate = Number(preferences?.voice_rate ?? DEFAULT_VOICE_RATE);
  return {
    auto_speak: preferences?.auto_speak ?? true,
    voice_rate: Number.isFinite(rate) ? Math.min(2, Math.max(0.5, rate)) : DEFAULT_VOICE_RATE,
  };
}
