import type {
  AgentExecutionContext,
  AgentTask,
  AgentTaskResult,
  AgentTaskStep,
  AgentStepResult,
} from "./types";

export type AgentEvaluation =
  { complete: true; summary: string } | { complete: false; reason: string };

/** Contract for later result verification; no evaluation is run in Phase 1. */
export interface AgentResultEvaluator {
  evaluateStep(
    step: AgentTaskStep,
    result: AgentStepResult,
    context: AgentExecutionContext,
  ): Promise<AgentEvaluation>;
  evaluateTask(
    task: AgentTask,
    result: AgentTaskResult,
    context: AgentExecutionContext,
  ): Promise<AgentEvaluation>;
}
