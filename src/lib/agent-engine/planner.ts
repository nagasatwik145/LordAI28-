import type { AgentExecutionContext, PlannedAgentStep } from "./types";

/** Plans a request into data only. Planning must not execute actions. */
export interface AgentTaskPlanner {
  plan(request: string, context: AgentExecutionContext): Promise<readonly PlannedAgentStep[]>;
}
