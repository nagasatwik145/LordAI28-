import type { AgentExecutionContext } from "./types";
import type {
  AgentToolApprovalRequest,
  AgentToolRouteRequest,
  AgentToolRouteResult,
} from "./tool-contracts";
import { AgentToolPermissionManager } from "./permission-manager";

/** Resolves and authorizes tool requests; it never invokes a tool handler. */
export class AgentToolRouter {
  constructor(private readonly permissions: AgentToolPermissionManager) {}

  route(
    request: AgentToolRouteRequest,
    context: AgentExecutionContext,
  ): Promise<AgentToolRouteResult> {
    return this.permissions.authorize(
      context.taskId,
      request.toolId,
      request.input,
      context.signal,
    );
  }

  resolveApproval(
    request: AgentToolApprovalRequest,
    context: AgentExecutionContext,
  ): Promise<AgentToolRouteResult> {
    if (context.taskId !== request.taskId) {
      return Promise.resolve({
        status: "denied",
        reason: "Approval task does not match the execution context.",
      });
    }
    return this.permissions.resolveApproval({
      approvalId: request.approvalId,
      taskId: request.taskId,
      toolId: request.toolId,
      rawInput: request.input,
      approved: request.approved,
    });
  }
}

/** Compatibility result shape for callers that record an execution summary. */
export type AgentToolExecutionResult = import("./types").AgentStepResult;
