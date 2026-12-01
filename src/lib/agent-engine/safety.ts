import type { AgentExecutionContext, AgentTaskStep } from "./types";

export type AgentPermissionDecision =
  | { decision: "allow"; reason: string }
  | { decision: "require_approval"; reason: string }
  | { decision: "deny"; reason: string };

/** Policy boundary checked while planning; it never performs an action. */
export interface AgentSafetyPolicy {
  checkStep(step: AgentTaskStep, context: AgentExecutionContext): Promise<AgentPermissionDecision>;
}
