import { AgentEngineError } from "./errors";
import { assertAgentTaskTransition } from "./lifecycle";
import type { AgentTaskPlanner } from "./planner";
import type { AgentPermissionDecision, AgentSafetyPolicy } from "./safety";
import type {
  AgentExecutionContext,
  AgentJsonObject,
  AgentTask,
  AgentTaskContext,
  AgentTaskError,
  AgentTaskStep,
  AgentTaskStatus,
  CreateAgentTaskInput,
  PlannedAgentStep,
} from "./types";

export interface AgentEngineOptions {
  planner: AgentTaskPlanner;
  safetyPolicy: AgentSafetyPolicy;
  createId?: () => string;
  now?: () => Date;
  retention?: AgentTaskRetentionPolicy;
}

export interface AgentTaskRetentionPolicy {
  /** How long terminal tasks remain available. Defaults to 24 hours. */
  terminalTaskTtlMs?: number;
  /** Maximum number of terminal tasks retained, oldest first. Defaults to 500. */
  maxTerminalTasks?: number;
}

const DEFAULT_MAX_REQUEST_LENGTH = 8_000;
const MAX_AGENT_PLAN_STEPS = 100;
const DEFAULT_TERMINAL_TASK_TTL_MS = 24 * 60 * 60 * 1_000;
const DEFAULT_MAX_TERMINAL_TASKS = 500;
const TERMINAL_TASK_STATUSES = new Set<AgentTaskStatus>(["completed", "failed", "cancelled"]);

/**
 * Isolated in-memory controller for task state and planning.
 * This class has no tool executor and is not wired to application runtimes.
 */
export class AgentEngine {
  private readonly tasks = new Map<string, AgentTask>();
  private readonly abortControllers = new Map<string, AbortController>();
  private readonly createId: () => string;
  private readonly now: () => Date;
  private readonly retention: Required<AgentTaskRetentionPolicy>;

  constructor(private readonly options: AgentEngineOptions) {
    this.createId = options.createId ?? (() => crypto.randomUUID());
    this.now = options.now ?? (() => new Date());
    this.retention = {
      terminalTaskTtlMs: options.retention?.terminalTaskTtlMs ?? DEFAULT_TERMINAL_TASK_TTL_MS,
      maxTerminalTasks: options.retention?.maxTerminalTasks ?? DEFAULT_MAX_TERMINAL_TASKS,
    };
    if (
      !Number.isFinite(this.retention.terminalTaskTtlMs) ||
      this.retention.terminalTaskTtlMs < 0 ||
      !Number.isInteger(this.retention.maxTerminalTasks) ||
      this.retention.maxTerminalTasks < 1
    ) {
      throw new AgentEngineError(
        "INVALID_RETENTION_POLICY",
        "The task retention policy is invalid.",
      );
    }
  }

  createTask(input: CreateAgentTaskInput): AgentTask {
    this.pruneTerminalTasks();
    const request = input.request.trim();
    if (!request || request.length > DEFAULT_MAX_REQUEST_LENGTH) {
      throw new AgentEngineError(
        "INVALID_REQUEST",
        `Task requests must be between 1 and ${DEFAULT_MAX_REQUEST_LENGTH} characters.`,
      );
    }

    const id = this.createId();
    if (this.tasks.has(id)) {
      throw new AgentEngineError(
        "INVALID_REQUEST",
        "The task ID generator returned a duplicate ID.",
      );
    }
    const createdAt = this.timestamp();
    const context: AgentTaskContext = {
      ...(input.requestId ? { requestId: input.requestId } : {}),
      metadata: cloneJsonObject(input.metadata ?? {}),
    };
    const task: AgentTask = {
      id,
      request,
      status: "idle",
      steps: [],
      currentStepId: null,
      createdAt,
      updatedAt: createdAt,
      context,
      result: null,
      error: null,
    };

    this.tasks.set(id, task);
    this.abortControllers.set(id, new AbortController());
    return cloneTask(task);
  }

  getTask(taskId: string): AgentTask | undefined {
    this.pruneTerminalTasks();
    const task = this.tasks.get(taskId);
    return task ? cloneTask(task) : undefined;
  }

  getTaskStatus(taskId: string): AgentTaskStatus {
    this.pruneTerminalTasks();
    return this.requireTask(taskId).status;
  }

  async planTask(taskId: string): Promise<AgentTask> {
    this.pruneTerminalTasks();
    const task = this.requireTask(taskId);
    this.transition(task, "planning");
    const controller = this.abortControllers.get(taskId)!;
    const context = this.executionContext(task, controller.signal);

    let plannedSteps: readonly PlannedAgentStep[];
    try {
      plannedSteps = await this.options.planner.plan(task.request, context);
      if (this.isCancelled(taskId)) return cloneTask(task);
      validatePlan(plannedSteps);
    } catch (error) {
      if (this.isCancelled(taskId)) return cloneTask(task);
      this.failTask(
        task,
        error instanceof AgentEngineError ? error.code : "PLANNING_FAILED",
        errorMessage(error, "The task planner failed."),
      );
      return cloneTask(task);
    }

    const steps = plannedSteps.map(createTaskStep);
    task.steps = steps;
    task.currentStepId = steps[0]?.id ?? null;

    try {
      let approvalRequired = false;
      for (const step of steps) {
        const rawPermission: unknown = await this.options.safetyPolicy.checkStep(step, context);
        if (this.isCancelled(taskId)) return cloneTask(task);
        const permission = validatePermissionDecision(rawPermission);
        if (permission.decision === "deny") {
          task.currentStepId = step.id;
          this.failTask(task, "PERMISSION_DENIED", permission.reason, step.id);
          return cloneTask(task);
        }
        if (permission.decision === "require_approval" || step.requiresApproval) {
          approvalRequired = true;
        }
      }
      if (this.isCancelled(taskId)) return cloneTask(task);
      this.transition(task, approvalRequired ? "awaiting_approval" : "ready");
    } catch (error) {
      if (this.isCancelled(taskId)) return cloneTask(task);
      this.failTask(
        task,
        "PERMISSION_CHECK_FAILED",
        errorMessage(error, "The task permission check failed."),
      );
    }

    return cloneTask(task);
  }

  cancelTask(taskId: string): AgentTask {
    this.pruneTerminalTasks();
    const task = this.requireTask(taskId);
    if (task.status === "cancelled") return cloneTask(task);
    this.transition(task, "cancelled");
    this.abortControllers.get(taskId)?.abort(new Error("Task cancelled."));
    return cloneTask(task);
  }

  private requireTask(taskId: string): AgentTask {
    const task = this.tasks.get(taskId);
    if (!task) throw new AgentEngineError("TASK_NOT_FOUND", `Agent task ${taskId} was not found.`);
    return task;
  }

  private isCancelled(taskId: string): boolean {
    return this.tasks.get(taskId)?.status === "cancelled";
  }

  private executionContext(task: AgentTask, signal: AbortSignal): AgentExecutionContext {
    return {
      taskId: task.id,
      ...(task.context.requestId ? { requestId: task.context.requestId } : {}),
      metadata: cloneJsonObject(task.context.metadata),
      signal,
    };
  }

  private transition(task: AgentTask, status: AgentTaskStatus): void {
    assertAgentTaskTransition(task.status, status);
    task.status = status;
    task.updatedAt = this.timestamp();
    if (TERMINAL_TASK_STATUSES.has(status)) this.pruneTerminalTasks();
  }

  private pruneTerminalTasks(): void {
    const terminal = [...this.tasks.values()]
      .filter((task) => TERMINAL_TASK_STATUSES.has(task.status))
      .sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt));
    if (terminal.length === 0) return;
    const now = this.now().getTime();
    const expired = terminal.filter(
      (task) => now - Date.parse(task.updatedAt) >= this.retention.terminalTaskTtlMs,
    );
    const expiredIds = new Set(expired.map((task) => task.id));
    const retained = terminal.filter((task) => !expiredIds.has(task.id));
    const excessCount = Math.max(0, retained.length - this.retention.maxTerminalTasks);
    for (const task of [...expired, ...retained.slice(0, excessCount)]) {
      this.tasks.delete(task.id);
      this.abortControllers.delete(task.id);
    }
  }

  private failTask(task: AgentTask, code: string, message: string, stepId?: string): void {
    task.error = {
      code,
      message,
      recoverable: false,
      occurredAt: this.timestamp(),
      ...(stepId ? { stepId } : {}),
    } satisfies AgentTaskError;
    this.transition(task, "failed");
  }

  private timestamp(): string {
    return this.now().toISOString();
  }
}

function validatePermissionDecision(value: unknown): AgentPermissionDecision {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { decision: "deny", reason: "Safety policy returned an invalid decision; task denied." };
  }

  const candidate = value as { decision?: unknown; reason?: unknown };
  if (
    (candidate.decision !== "allow" &&
      candidate.decision !== "require_approval" &&
      candidate.decision !== "deny") ||
    typeof candidate.reason !== "string" ||
    !candidate.reason.trim()
  ) {
    return { decision: "deny", reason: "Safety policy returned an invalid decision; task denied." };
  }

  return {
    decision: candidate.decision,
    reason: candidate.reason,
  };
}

function validatePlan(steps: readonly PlannedAgentStep[]): void {
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new AgentEngineError("INVALID_PLAN", "The planner must return at least one task step.");
  }
  if (steps.length > MAX_AGENT_PLAN_STEPS) {
    throw new AgentEngineError(
      "INVALID_PLAN",
      `The planner returned more than ${MAX_AGENT_PLAN_STEPS} task steps.`,
    );
  }

  const ids = new Set<string>();
  for (const step of steps) {
    if (
      !step ||
      typeof step.id !== "string" ||
      !step.id.trim() ||
      typeof step.description !== "string" ||
      !step.description.trim() ||
      !(step.action === null || (typeof step.action === "string" && step.action.trim())) ||
      !step.input ||
      typeof step.input !== "object" ||
      Array.isArray(step.input) ||
      !Array.isArray(step.dependsOn) ||
      typeof step.requiresApproval !== "boolean"
    ) {
      throw new AgentEngineError("INVALID_PLAN", "The planner returned an invalid task step.");
    }
    if (ids.has(step.id)) {
      throw new AgentEngineError(
        "INVALID_PLAN",
        `The planner returned duplicate step ID ${step.id}.`,
      );
    }
    try {
      cloneJsonObject(step.input);
    } catch {
      throw new AgentEngineError("INVALID_PLAN", `Step ${step.id} has non-serializable input.`);
    }
    ids.add(step.id);
  }

  for (const step of steps) {
    if (new Set(step.dependsOn).size !== step.dependsOn.length) {
      throw new AgentEngineError("INVALID_PLAN", `Step ${step.id} has duplicate dependencies.`);
    }
    for (const dependency of step.dependsOn) {
      if (!ids.has(dependency) || dependency === step.id) {
        throw new AgentEngineError("INVALID_PLAN", `Step ${step.id} has an invalid dependency.`);
      }
    }
  }

  const dependencies = new Map(steps.map((step) => [step.id, step.dependsOn]));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const visit = (id: string): void => {
    if (visiting.has(id))
      throw new AgentEngineError("INVALID_PLAN", "The plan contains a dependency cycle.");
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of dependencies.get(id) ?? []) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of ids) visit(id);
}

function createTaskStep(step: PlannedAgentStep): AgentTaskStep {
  return {
    ...step,
    input: cloneJsonObject(step.input),
    dependsOn: [...step.dependsOn],
    status: "pending",
    result: null,
    error: null,
  };
}

function cloneTask(task: AgentTask): AgentTask {
  return {
    ...task,
    context: {
      ...(task.context.requestId ? { requestId: task.context.requestId } : {}),
      metadata: cloneJsonObject(task.context.metadata),
    },
    steps: task.steps.map((step) => ({
      ...step,
      input: cloneJsonObject(step.input),
      dependsOn: [...step.dependsOn],
      result: step.result ? { ...step.result } : null,
      error: step.error ? { ...step.error } : null,
    })),
    result: task.result ? { ...task.result } : null,
    error: task.error ? { ...task.error } : null,
  };
}

function cloneJsonObject(value: AgentJsonObject): AgentJsonObject {
  return JSON.parse(JSON.stringify(value)) as AgentJsonObject;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
