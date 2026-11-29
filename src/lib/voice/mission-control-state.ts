export type MissionControlAction = "toggle" | "voice-command";

export function nextMissionControlOpen(
  currentlyOpen: boolean,
  action: MissionControlAction,
  confirmationPending = false,
): boolean {
  if (action === "voice-command") return true;
  if (confirmationPending) return true;
  return !currentlyOpen;
}
