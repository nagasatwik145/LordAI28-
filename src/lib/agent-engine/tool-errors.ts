import type { AgentToolExecutionError } from "./tool-contracts";

export class AgentToolSystemError extends Error {
  constructor(
    readonly code: AgentToolExecutionError["code"],
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "AgentToolSystemError";
  }
}
