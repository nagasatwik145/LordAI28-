import type { AgentToolExecutionStatus } from "./tool-contracts";
import { AgentToolSystemError } from "./tool-errors";

const TRANSITIONS: Record<AgentToolExecutionStatus, ReadonlySet<AgentToolExecutionStatus>> = {
  queued: new Set(["validating", "cancelled", "denied", "failed"]),
  validating: new Set(["awaiting_approval", "executing", "denied", "failed", "cancelled"]),
  awaiting_approval: new Set(["queued", "denied", "cancelled"]),
  executing: new Set(["completed", "failed", "cancelled", "timed_out"]),
  completed: new Set(),
  failed: new Set(),
  cancelled: new Set(),
  timed_out: new Set(),
  denied: new Set(),
};

export function canTransitionToolExecution(
  from: AgentToolExecutionStatus,
  to: AgentToolExecutionStatus,
): boolean {
  return TRANSITIONS[from].has(to);
}

export function assertToolExecutionTransition(
  from: AgentToolExecutionStatus,
  to: AgentToolExecutionStatus,
): void {
  if (!canTransitionToolExecution(from, to)) {
    throw new AgentToolSystemError(
      "INVALID_TRANSITION",
      `Tool execution cannot transition from ${from} to ${to}.`,
    );
  }
}
