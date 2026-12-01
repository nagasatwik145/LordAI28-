import { AgentToolSystemError } from "./tool-errors";
import { validateAgentToolInput, stableAgentJson } from "./tool-validation";
import type {
  AgentToolPermissionDecision,
  AgentToolPermissionPolicy,
  AgentToolRouteResult,
} from "./tool-contracts";
import type { AgentToolRegistry } from "./tool-registry";
import type { AgentToolTaskStateProvider } from "./tool-contracts";
import type { AgentJsonObject, AgentTaskStatus } from "./types";

type PendingApproval = {
  id: string;
  taskId: string;
  toolId: string;
  toolVersion: string;
  inputFingerprint: string;
  expiresAt: number;
  reason: string;
  signal: AbortSignal;
  abortHandler: () => void;
  createdAt: number;
  resolving: boolean;
};

type AuthorizationGrant = {
  id: string;
  taskId: string;
  toolId: string;
  toolVersion: string;
  inputFingerprint: string;
  expiresAt: number;
  signal: AbortSignal;
  abortHandler: () => void;
};

export interface AgentToolPermissionManagerOptions {
  registry: AgentToolRegistry;
  policy: AgentToolPermissionPolicy;
  taskStates: AgentToolTaskStateProvider;
  createId?: () => string;
  now?: () => number;
  approvalTtlMs?: number;
  authorizationTtlMs?: number;
  maxPendingApprovals?: number;
  maxOutstandingGrants?: number;
}

/** Issues one-shot capabilities after schema validation and a fresh permission check. */
export class AgentToolPermissionManager {
  private readonly pendingApprovals = new Map<string, PendingApproval>();
  private readonly grants = new Map<string, AuthorizationGrant>();
  private readonly createId: () => string;
  private readonly now: () => number;
  private readonly approvalTtlMs: number;
  private readonly authorizationTtlMs: number;
  private readonly maxPendingApprovals: number;
  private readonly maxOutstandingGrants: number;

  constructor(private readonly options: AgentToolPermissionManagerOptions) {
    this.createId = options.createId ?? (() => crypto.randomUUID());
    this.now = options.now ?? Date.now;
    this.approvalTtlMs = options.approvalTtlMs ?? 5 * 60 * 1_000;
    this.authorizationTtlMs = options.authorizationTtlMs ?? 60 * 1_000;
    this.maxPendingApprovals = options.maxPendingApprovals ?? 500;
    this.maxOutstandingGrants = options.maxOutstandingGrants ?? 1_000;
    if (
      !Number.isFinite(this.approvalTtlMs) ||
      this.approvalTtlMs < 1 ||
      !Number.isFinite(this.authorizationTtlMs) ||
      this.authorizationTtlMs < 1 ||
      !Number.isInteger(this.maxPendingApprovals) ||
      this.maxPendingApprovals < 1 ||
      !Number.isInteger(this.maxOutstandingGrants) ||
      this.maxOutstandingGrants < 1
    ) {
      throw new AgentToolSystemError(
        "INVALID_INPUT",
        "Permission retention limits must be positive.",
      );
    }
  }

  async authorize(
    taskId: string,
    toolId: string,
    rawInput: unknown,
    signal: AbortSignal,
  ): Promise<AgentToolRouteResult> {
    await this.cleanupExpired();
    const tool = this.options.registry.get(toolId);
    if (!tool) return { status: "not_found", reason: "The requested tool is not registered." };
    if (!tool.enabled) return { status: "disabled", reason: "The requested tool is disabled." };
    if (signal.aborted || !(await this.isRunnableTask(taskId))) {
      return { status: "task_not_active", reason: "The task is not in an executable state." };
    }

    const validation = validateAgentToolInput(tool.inputSchema, rawInput);
    if (!validation.valid) {
      return {
        status: "invalid_input",
        reason: "Tool input did not match its schema.",
        issues: validation.issues,
      };
    }

    let decision: AgentToolPermissionDecision;
    try {
      decision = validatePermissionResult(
        await this.options.policy.checkTool(
          {
            id: tool.id,
            permissionClass: tool.permissionClass,
            requiresApproval: tool.requiresApproval,
          },
          taskId,
          validation.input,
        ),
      );
    } catch {
      decision = { decision: "deny", reason: "Permission check failed; tool access denied." };
    }

    if (decision.decision === "deny") {
      return { status: "denied", reason: decision.reason };
    }

    const approvalRequired =
      decision.decision === "require_approval" ||
      tool.requiresApproval ||
      tool.permissionClass === "sensitive";
    const fingerprint = stableAgentJson(validation.input);
    if (approvalRequired) {
      if (this.pendingApprovals.size >= this.maxPendingApprovals) {
        return { status: "denied", reason: "Pending approval capacity is full." };
      }
      const approvalId = this.createId();
      const pending: PendingApproval = {
        id: approvalId,
        taskId,
        toolId,
        toolVersion: tool.version,
        inputFingerprint: fingerprint,
        reason: decision.reason,
        signal,
        abortHandler: () => this.deletePending(approvalId),
        createdAt: this.now(),
        expiresAt: this.now() + this.approvalTtlMs,
        resolving: false,
      };
      signal.addEventListener("abort", pending.abortHandler, { once: true });
      if (signal.aborted) {
        this.deletePending(approvalId);
        return { status: "task_not_active", reason: "The task was cancelled." };
      }
      this.pendingApprovals.set(approvalId, pending);
      return {
        status: "approval_required",
        taskId,
        toolId,
        approvalId,
        reason: decision.reason,
      };
    }

    if (this.grants.size >= this.maxOutstandingGrants) {
      return { status: "denied", reason: "Authorization capacity is full." };
    }
    const authorizationId = this.createGrant(taskId, toolId, tool.version, fingerprint, signal);
    if (!authorizationId) {
      return { status: "task_not_active", reason: "The task was cancelled." };
    }
    return {
      status: "routed",
      taskId,
      toolId,
      toolVersion: tool.version,
      input: validation.input,
      authorizationId,
    };
  }

  async resolveApproval(input: {
    approvalId: string;
    taskId: string;
    toolId: string;
    rawInput: unknown;
    approved: boolean;
  }): Promise<AgentToolRouteResult> {
    await this.cleanupExpired();
    const pending = this.pendingApprovals.get(input.approvalId);
    if (!pending || pending.taskId !== input.taskId || pending.toolId !== input.toolId) {
      return {
        status: "denied",
        reason: "Approval is invalid, expired, or belongs to another request.",
      };
    }
    if (pending.resolving) {
      return { status: "denied", reason: "Approval is already being resolved." };
    }
    pending.resolving = true;

    const tool = this.options.registry.get(input.toolId);
    const validation = tool?.enabled
      ? validateAgentToolInput(tool.inputSchema, input.rawInput)
      : undefined;
    const validPending =
      !pending.signal.aborted &&
      this.now() < pending.expiresAt &&
      (await this.isApprovalTaskAvailable(input.taskId)) &&
      !!tool &&
      tool.enabled &&
      tool.version === pending.toolVersion &&
      validation?.valid === true &&
      stableAgentJson(validation.input) === pending.inputFingerprint;

    if (!validPending || !tool || !validation?.valid) {
      this.deletePending(input.approvalId);
      if (!pending.signal.aborted && (await this.isApprovalTaskAvailable(input.taskId))) {
        await this.safeResolveTaskApproval(input.taskId, false);
      }
      return { status: "denied", reason: "Approval is no longer valid for this task and input." };
    }

    if (!input.approved) {
      this.deletePending(input.approvalId);
      await this.safeResolveTaskApproval(input.taskId, false);
      return { status: "denied", reason: "Tool execution was denied." };
    }

    let decision: AgentToolPermissionDecision;
    try {
      decision = validatePermissionResult(
        await this.options.policy.checkTool(
          {
            id: tool.id,
            permissionClass: tool.permissionClass,
            requiresApproval: tool.requiresApproval,
          },
          input.taskId,
          validation.input,
        ),
      );
    } catch {
      decision = { decision: "deny", reason: "Permission check failed; tool access denied." };
    }
    if (
      this.pendingApprovals.get(input.approvalId) !== pending ||
      pending.signal.aborted ||
      !(await this.isApprovalTaskAvailable(input.taskId))
    ) {
      this.deletePending(input.approvalId);
      return { status: "denied", reason: "The task changed while approval was being resolved." };
    }
    this.deletePending(input.approvalId);
    if (decision.decision === "deny") {
      await this.safeResolveTaskApproval(input.taskId, false);
      return { status: "denied", reason: decision.reason };
    }

    const taskApprovalResolved = await this.safeResolveTaskApproval(input.taskId, true);
    if (!taskApprovalResolved) {
      return { status: "denied", reason: "The task did not accept the approval transition." };
    }

    if (this.grants.size >= this.maxOutstandingGrants) {
      await this.safeResolveTaskApproval(input.taskId, false);
      return { status: "denied", reason: "Authorization capacity is full." };
    }

    const authorizationId = this.createGrant(
      input.taskId,
      tool.id,
      tool.version,
      pending.inputFingerprint,
      pending.signal,
    );
    if (!authorizationId) {
      await this.safeResolveTaskApproval(input.taskId, false);
      return { status: "denied", reason: "The task was cancelled before authorization." };
    }
    return {
      status: "routed",
      taskId: input.taskId,
      toolId: tool.id,
      toolVersion: tool.version,
      input: validation.input,
      authorizationId,
    };
  }

  async consumeAuthorization(
    authorizationId: string,
    taskId: string,
    toolId: string,
    toolVersion: string,
    input: AgentJsonObject,
  ): Promise<boolean> {
    await this.cleanupExpired();
    const grant = this.grants.get(authorizationId);
    this.deleteGrant(authorizationId);
    if (
      !grant ||
      grant.taskId !== taskId ||
      grant.toolId !== toolId ||
      grant.toolVersion !== toolVersion ||
      this.now() >= grant.expiresAt ||
      grant.inputFingerprint !== stableAgentJson(input) ||
      !(await this.isRunnableTask(taskId))
    ) {
      return false;
    }
    return true;
  }

  invalidateTask(taskId: string): void {
    for (const [id, pending] of this.pendingApprovals) {
      if (pending.taskId === taskId) this.deletePending(id);
    }
    for (const [id, grant] of this.grants) {
      if (grant.taskId === taskId) this.deleteGrant(id);
    }
  }

  private async isRunnableTask(taskId: string): Promise<boolean> {
    try {
      const status = await this.options.taskStates.getTaskStatus(taskId);
      return status === "ready" || status === "executing";
    } catch {
      return false;
    }
  }

  private async isApprovalTaskAvailable(taskId: string): Promise<boolean> {
    try {
      const status = await this.options.taskStates.getTaskStatus(taskId);
      return status === "ready" || status === "executing" || status === "awaiting_approval";
    } catch {
      return false;
    }
  }

  private async safeResolveTaskApproval(taskId: string, approved: boolean): Promise<boolean> {
    try {
      return await this.options.taskStates.resolveApproval(taskId, approved);
    } catch {
      return false;
    }
  }

  private deletePending(id: string): void {
    const pending = this.pendingApprovals.get(id);
    if (!pending) return;
    pending.signal.removeEventListener("abort", pending.abortHandler);
    this.pendingApprovals.delete(id);
  }

  private async cleanupExpired(): Promise<void> {
    const now = this.now();
    for (const [id, pending] of this.pendingApprovals) {
      if (now >= pending.expiresAt || pending.signal.aborted) {
        this.deletePending(id);
        if (!pending.signal.aborted && (await this.isApprovalTaskAvailable(pending.taskId))) {
          await this.safeResolveTaskApproval(pending.taskId, false);
        }
      }
    }
    for (const [id, grant] of this.grants) {
      if (now >= grant.expiresAt) this.grants.delete(id);
    }
  }
}

function validatePermissionResult(value: unknown): AgentToolPermissionDecision {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { decision: "deny", reason: "Permission policy returned an invalid result." };
  }
  const candidate = value as { decision?: unknown; reason?: unknown };
  if (
    !["allow", "deny", "require_approval"].includes(String(candidate.decision)) ||
    typeof candidate.reason !== "string" ||
    !candidate.reason.trim()
  ) {
    return { decision: "deny", reason: "Permission policy returned an invalid result." };
  }
  return {
    decision: candidate.decision as AgentToolPermissionDecision["decision"],
    reason: candidate.reason,
  };
}
