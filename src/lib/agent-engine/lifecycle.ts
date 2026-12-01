import { AgentEngineError } from "./errors";
import type { AgentTaskStatus } from "./types";

const VALID_TRANSITIONS: Record<AgentTaskStatus, ReadonlySet<AgentTaskStatus>> = {
  idle: new Set(["planning", "cancelled"]),
  planning: new Set(["ready", "awaiting_approval", "failed", "cancelled"]),
  ready: new Set(["executing", "cancelled"]),
  executing: new Set(["awaiting_approval", "completed", "failed", "cancelled"]),
  awaiting_approval: new Set(["ready", "failed", "cancelled"]),
  completed: new Set(),
  failed: new Set(),
  cancelled: new Set(),
};

export function canTransitionAgentTask(from: AgentTaskStatus, to: AgentTaskStatus): boolean {
  return VALID_TRANSITIONS[from].has(to);
}

export function assertAgentTaskTransition(from: AgentTaskStatus, to: AgentTaskStatus): void {
  if (canTransitionAgentTask(from, to)) return;
  throw new AgentEngineError(
    "INVALID_TRANSITION",
    `Agent task cannot transition from ${from} to ${to}.`,
  );
}
