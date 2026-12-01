import { AgentToolSystemError } from "./tool-errors";
import { validateAgentToolInput, stableAgentJson } from "./tool-validation";
import { AgentToolPermissionManager } from "./permission-manager";
import { AgentToolRegistry } from "./tool-registry";
import { assertToolExecutionTransition } from "./tool-lifecycle";
import type {
  AgentToolExecutionContext,
  AgentToolExecutionError,
  AgentToolExecutionRecord,
  AgentToolExecutionRequest,
  AgentToolExecutionStatus,
  AgentToolTaskStateProvider,
} from "./tool-contracts";
import type { AgentExecutionContext, AgentJsonValue } from "./types";

const ACTIVE_TASK_STATUSES = new Set(["ready", "executing"]);

export interface AgentToolExecutorOptions {
  registry: AgentToolRegistry;
  permissions: AgentToolPermissionManager;
  taskStates: AgentToolTaskStateProvider;
  createId?: () => string;
  now?: () => Date;
  maxConcurrentExecutions?: number;
  maxTrackedExecutions?: number;
}

/** Executes only requests carrying a one-shot grant minted by the permission manager. */
export class AgentToolExecutor {
  private readonly records = new Map<string, AgentToolExecutionRecord>();
  private readonly executionKeys = new Map<string, string>();
  private readonly controllers = new Map<string, AbortController>();
  private reservedExecutionSlots = 0;
  private readonly createId: () => string;
  private readonly now: () => Date;
  private readonly maxConcurrentExecutions: number;
  private readonly maxTrackedExecutions: number;

  constructor(private readonly options: AgentToolExecutorOptions) {
    this.createId = options.createId ?? (() => crypto.randomUUID());
    this.now = options.now ?? (() => new Date());
    this.maxConcurrentExecutions = options.maxConcurrentExecutions ?? 5;
    this.maxTrackedExecutions = options.maxTrackedExecutions ?? 1_000;
    if (
      !Number.isInteger(this.maxConcurrentExecutions) ||
      this.maxConcurrentExecutions < 1 ||
      !Number.isInteger(this.maxTrackedExecutions) ||
      this.maxTrackedExecutions < 1
    ) {
      throw new AgentToolSystemError("INVALID_INPUT", "Executor limits must be positive integers.");
    }
  }

  getExecution(executionId: string): AgentToolExecutionRecord | undefined {
    const record = this.records.get(executionId);
    return record ? cloneRecord(record) : undefined;
  }

  async execute(
    request: AgentToolExecutionRequest,
    context: AgentExecutionContext,
  ): Promise<AgentToolExecutionRecord> {
    const record = this.createRecord(request.taskId, request.toolId);
    if (!record)
      return this.ephemeralFailure(request, "EXECUTION_LIMIT", "Execution capacity is full.");
    this.transition(record, "validating");

    if (context.taskId !== request.taskId || context.signal.aborted) {
      this.finish(record, "cancelled", "TOOL_CANCELLED", "The task was cancelled.");
      return cloneRecord(record);
    }

    const tool = this.options.registry.getForExecution(request.toolId);
    if (!tool) {
      this.finish(record, "denied", "TOOL_NOT_FOUND", "The requested tool is not registered.");
      return cloneRecord(record);
    }
    if (!tool.enabled) {
      this.finish(record, "denied", "TOOL_DISABLED", "The requested tool is disabled.");
      return cloneRecord(record);
    }

    const validation = validateAgentToolInput(tool.inputSchema, request.input);
    if (!validation.valid) {
      this.finish(record, "denied", "INVALID_INPUT", "Tool input did not match its schema.");
      return cloneRecord(record);
    }
    const key = `${request.taskId}:${request.toolId}:${stableAgentJson(validation.input)}`;
    if (this.executionKeys.has(key)) {
      this.finish(
        record,
        "denied",
        "DUPLICATE_EXECUTION",
        "This task and tool request was already submitted.",
      );
      return cloneRecord(record);
    }
    if (this.activeExecutionCount() + this.reservedExecutionSlots >= this.maxConcurrentExecutions) {
      this.finish(record, "denied", "EXECUTION_LIMIT", "Concurrent execution capacity is full.");
      return cloneRecord(record);
    }
    this.executionKeys.set(key, record.id);
    this.reservedExecutionSlots += 1;

    const authorized = await this.options.permissions.consumeAuthorization(
      request.authorizationId,
      request.taskId,
      tool.id,
      tool.version,
      validation.input,
    );
    if (!authorized) {
      this.reservedExecutionSlots -= 1;
      this.executionKeys.delete(key);
      this.finish(
        record,
        "denied",
        "PERMISSION_DENIED",
        "Tool authorization is missing or no longer valid.",
      );
      return cloneRecord(record);
    }

    const taskStatus = await this.options.taskStates.getTaskStatus(request.taskId);
    if (!ACTIVE_TASK_STATUSES.has(taskStatus ?? "") || context.signal.aborted) {
      this.reservedExecutionSlots -= 1;
      this.executionKeys.delete(key);
      this.finish(record, "denied", "TASK_NOT_ACTIVE", "The task is not in an executable state.");
      return cloneRecord(record);
    }

    this.reservedExecutionSlots -= 1;
    const controller = new AbortController();
    const relayAbort = () => controller.abort(context.signal.reason);
    context.signal.addEventListener("abort", relayAbort, { once: true });
    if (context.signal.aborted) relayAbort();
    this.controllers.set(record.id, controller);
    this.transition(record, "executing");

    let timedOut = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let rejectOnAbort: (() => void) | undefined;
    try {
      const toolContext: AgentToolExecutionContext = {
        ...context,
        signal: controller.signal,
        toolId: tool.id,
        toolVersion: tool.version,
      };
      const execution = Promise.resolve().then(() => tool.execute(validation.input, toolContext));
      const aborted = new Promise<never>((_, reject) => {
        rejectOnAbort = () => reject(new Error("TOOL_CANCELLED"));
        if (controller.signal.aborted) rejectOnAbort();
        else controller.signal.addEventListener("abort", rejectOnAbort, { once: true });
      });
      const timeout = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          timedOut = true;
          controller.abort(new Error("Tool execution timed out."));
          reject(new Error("TOOL_TIMEOUT"));
        }, tool.timeoutMs);
      });
      const output = await Promise.race([execution, timeout, aborted]);
      if (context.signal.aborted || controller.signal.aborted) {
        this.finish(record, "cancelled", "TOOL_CANCELLED", "The task was cancelled.");
      } else {
        const outputResult = tool.outputSchema.safeParse(output);
        if (!outputResult.success || !isJsonValue(outputResult.data)) {
          this.finish(record, "failed", "INVALID_OUTPUT", "The tool returned an invalid result.");
        } else {
          record.result = JSON.parse(JSON.stringify(outputResult.data)) as AgentJsonValue;
          this.transition(record, "completed");
        }
      }
    } catch {
      if (timedOut) {
        this.finish(
          record,
          "timed_out",
          "TOOL_TIMEOUT",
          "The tool exceeded its execution time limit.",
        );
      } else if (context.signal.aborted) {
        this.finish(record, "cancelled", "TOOL_CANCELLED", "The task was cancelled.");
      } else {
        this.finish(
          record,
          "failed",
          "TOOL_EXECUTION_FAILED",
          "The tool could not complete the request.",
        );
      }
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      context.signal.removeEventListener("abort", relayAbort);
      if (rejectOnAbort) controller.signal.removeEventListener("abort", rejectOnAbort);
      this.controllers.delete(record.id);
    }
    return cloneRecord(record);
  }

  cancelTask(taskId: string): void {
    this.options.permissions.invalidateTask(taskId);
    for (const [executionId, record] of this.records) {
      if (record.taskId === taskId)
        this.controllers.get(executionId)?.abort(new Error("Task cancelled."));
    }
  }

  forgetTask(taskId: string): boolean {
    if (
      [...this.records.values()].some(
        (record) => record.taskId === taskId && record.status === "executing",
      )
    ) {
      return false;
    }
    for (const [id, record] of this.records) {
      if (record.taskId !== taskId) continue;
      this.records.delete(id);
      this.controllers.delete(id);
    }
    for (const [key, id] of this.executionKeys) {
      if (this.records.get(id)?.taskId !== taskId) this.executionKeys.delete(key);
    }
    this.options.permissions.invalidateTask(taskId);
    return true;
  }

  private createRecord(taskId: string, toolId: string): AgentToolExecutionRecord | undefined {
    if (this.records.size >= this.maxTrackedExecutions) return undefined;
    const id = this.createId();
    if (this.records.has(id)) return undefined;
    const now = this.timestamp();
    const record: AgentToolExecutionRecord = {
      id,
      taskId,
      toolId,
      status: "queued",
      createdAt: now,
      updatedAt: now,
      result: null,
      error: null,
    };
    this.records.set(record.id, record);
    return record;
  }

  private ephemeralFailure(
    request: AgentToolExecutionRequest,
    code: AgentToolExecutionError["code"],
    message: string,
  ): AgentToolExecutionRecord {
    const now = this.timestamp();
    return {
      id: this.createId(),
      taskId: request.taskId,
      toolId: request.toolId,
      status: "denied",
      createdAt: now,
      updatedAt: now,
      result: null,
      error: { code, message },
    };
  }

  private activeExecutionCount(): number {
    return [...this.records.values()].filter((record) => record.status === "executing").length;
  }

  private transition(record: AgentToolExecutionRecord, status: AgentToolExecutionStatus): void {
    try {
      assertToolExecutionTransition(record.status, status);
    } catch {
      record.error = {
        code: "INVALID_TRANSITION",
        message: "Invalid tool execution state transition.",
      };
      record.status = "failed";
      record.updatedAt = this.timestamp();
      return;
    }
    record.status = status;
    record.updatedAt = this.timestamp();
  }

  private finish(
    record: AgentToolExecutionRecord,
    status: AgentToolExecutionStatus,
    code: AgentToolExecutionError["code"],
    message: string,
  ): void {
    record.error = { code, message };
    this.transition(record, status);
  }

  private timestamp(): string {
    return this.now().toISOString();
  }
}

function cloneRecord(record: AgentToolExecutionRecord): AgentToolExecutionRecord {
  return {
    ...record,
    result:
      record.result === null ? null : (JSON.parse(JSON.stringify(record.result)) as AgentJsonValue),
    error: record.error ? { ...record.error } : null,
  };
}

function isJsonValue(value: unknown): value is AgentJsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonValue);
  if (value && typeof value === "object") {
    return (
      Object.getPrototypeOf(value) === Object.prototype &&
      Object.entries(value).every(
        ([key, child]) =>
          !["__proto__", "prototype", "constructor"].includes(key) && isJsonValue(child),
      )
    );
  }
  return false;
}
