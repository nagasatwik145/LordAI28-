import type { ZodType } from "zod";
import type { AgentExecutionContext, AgentJsonObject, AgentJsonValue } from "./types";

export type AgentToolCategory = "utility" | "text" | "test";
export type AgentToolPermissionClass = "read_only" | "low_risk" | "sensitive";

export interface AgentToolDefinition<
  TInput extends AgentJsonObject = AgentJsonObject,
  TOutput extends AgentJsonValue = AgentJsonValue,
> {
  id: string;
  name: string;
  description: string;
  version: string;
  category: AgentToolCategory;
  inputSchema: ZodType<TInput>;
  outputSchema: ZodType<TOutput>;
  enabled: boolean;
  permissionClass: AgentToolPermissionClass;
  requiresApproval: boolean;
  timeoutMs: number;
  execute(input: TInput, context: AgentToolExecutionContext): Promise<TOutput>;
}

export type AgentToolDescriptor = Omit<AgentToolDefinition, "execute">;

export interface AgentToolExecutionContext extends AgentExecutionContext {
  toolId: string;
  toolVersion: string;
}

export interface AgentToolTaskStateProvider {
  /** Must read authoritative task state; callers must not supply a claimed status. */
  getTaskStatus(taskId: string): AgentTaskStatus | undefined | Promise<AgentTaskStatus | undefined>;
  /** Must apply the existing task lifecycle's approval transition and report whether it succeeded. */
  resolveApproval(taskId: string, approved: boolean): boolean | Promise<boolean>;
}

import type { AgentTaskStatus } from "./types";

export interface AgentToolSearchOptions {
  query?: string;
  category?: AgentToolCategory;
  enabledOnly?: boolean;
}

export type AgentToolValidationIssue = {
  path: string;
  message: string;
};

export type AgentToolInputValidation =
  { valid: true; input: AgentJsonObject } | { valid: false; issues: AgentToolValidationIssue[] };

export type AgentToolPermissionDecision =
  | { decision: "allow"; reason: string }
  | { decision: "deny"; reason: string }
  | { decision: "require_approval"; reason: string };

export interface AgentToolPermissionPolicy {
  checkTool(
    tool: Pick<AgentToolDefinition, "id" | "permissionClass" | "requiresApproval">,
    taskId: string,
    input: AgentJsonObject,
  ): AgentToolPermissionDecision | unknown | Promise<AgentToolPermissionDecision | unknown>;
}

export type AgentToolExecutionStatus =
  | "queued"
  | "validating"
  | "awaiting_approval"
  | "executing"
  | "completed"
  | "failed"
  | "cancelled"
  | "timed_out"
  | "denied";

export interface AgentToolExecutionRecord {
  id: string;
  taskId: string;
  toolId: string;
  status: AgentToolExecutionStatus;
  createdAt: string;
  updatedAt: string;
  result: AgentJsonValue | null;
  error: AgentToolExecutionError | null;
}

export interface AgentToolExecutionError {
  code:
    | "TOOL_NOT_FOUND"
    | "TOOL_DISABLED"
    | "INVALID_INPUT"
    | "PERMISSION_DENIED"
    | "APPROVAL_REQUIRED"
    | "TASK_NOT_ACTIVE"
    | "DUPLICATE_EXECUTION"
    | "EXECUTION_LIMIT"
    | "TOOL_TIMEOUT"
    | "TOOL_CANCELLED"
    | "TOOL_EXECUTION_FAILED"
    | "INVALID_OUTPUT"
    | "INVALID_TRANSITION";
  message: string;
}

export type AgentToolRouteRequest = {
  toolId: string;
  input: AgentJsonObject;
};

export type AgentToolRouteResult =
  | {
      status: "routed";
      taskId: string;
      toolId: string;
      toolVersion: string;
      input: AgentJsonObject;
      authorizationId: string;
    }
  | {
      status: "approval_required";
      taskId: string;
      toolId: string;
      approvalId: string;
      reason: string;
    }
  | {
      status: "denied" | "not_found" | "disabled" | "invalid_input" | "task_not_active";
      reason: string;
      issues?: AgentToolValidationIssue[];
    };

export interface AgentToolExecutionRequest extends AgentToolRouteRequest {
  taskId: string;
  authorizationId: string;
}

export interface AgentToolApprovalRequest extends AgentToolRouteRequest {
  taskId: string;
  approvalId: string;
  approved: boolean;
}
