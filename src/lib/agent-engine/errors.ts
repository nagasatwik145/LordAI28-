export type AgentEngineErrorCode =
  | "INVALID_REQUEST"
  | "TASK_NOT_FOUND"
  | "INVALID_TRANSITION"
  | "INVALID_PLAN"
  | "PLANNING_FAILED"
  | "PERMISSION_CHECK_FAILED"
  | "PERMISSION_DENIED"
  | "INVALID_RETENTION_POLICY";

export class AgentEngineError extends Error {
  constructor(
    readonly code: AgentEngineErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "AgentEngineError";
  }
}
