import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AgentEngine,
  AgentEngineError,
  assertAgentTaskTransition,
  canTransitionAgentTask,
} from "./index";
import type {
  AgentExecutionContext,
  AgentPermissionDecision,
  AgentTaskPlanner,
  AgentTaskRetentionPolicy,
  PlannedAgentStep,
} from "./index";

const step: PlannedAgentStep = {
  id: "step-1",
  description: "Prepare a draft plan",
  action: null,
  input: { topic: "example" },
  dependsOn: [],
  requiresApproval: false,
};

function createPlanner(planned: readonly PlannedAgentStep[] = [step]): AgentTaskPlanner {
  return {
    async plan() {
      return planned;
    },
  };
}

function createEngine(
  options: {
    planner?: AgentTaskPlanner;
    decision?: unknown;
    now?: () => Date;
    createId?: () => string;
    retention?: AgentTaskRetentionPolicy;
  } = {},
) {
  return new AgentEngine({
    planner: options.planner ?? createPlanner(),
    safetyPolicy: {
      async checkStep() {
        const decision = options.decision === undefined ? "allow" : options.decision;
        if (decision && typeof decision === "object") {
          return decision as AgentPermissionDecision;
        }
        return {
          decision,
          reason: decision === "deny" ? "This step is not permitted." : "Policy check completed.",
        } as AgentPermissionDecision;
      },
    },
    createId: options.createId ?? (() => "task-1"),
    now: options.now,
    retention: options.retention,
  });
}

describe("Agent Engine Phase 1 foundation", () => {
  it("creates an idle task and returns an isolated state snapshot", () => {
    const engine = createEngine();
    const created = engine.createTask({
      request: "  Organize these notes  ",
      requestId: "request-1",
      metadata: { preferences: { style: "brief" } },
    });

    expect(created).toMatchObject({
      id: "task-1",
      request: "Organize these notes",
      status: "idle",
      steps: [],
      currentStepId: null,
    });
    expect(created.context).toEqual({
      requestId: "request-1",
      metadata: { preferences: { style: "brief" } },
    });

    (created.context.metadata.preferences as { style: string }).style = "mutated";
    expect(engine.getTask("task-1")?.context.metadata.preferences).toEqual({ style: "brief" });
  });

  it("rejects empty and oversized requests", () => {
    const engine = createEngine();
    expect(() => engine.createTask({ request: "   " })).toThrowError(
      expect.objectContaining({ code: "INVALID_REQUEST" }),
    );
    expect(() => engine.createTask({ request: "x".repeat(8_001) })).toThrowError(AgentEngineError);
  });

  it("plans structured steps and moves the task to ready without executing tools", async () => {
    const timestamps = [
      new Date("2026-01-01T00:00:00.000Z"),
      new Date("2026-01-01T00:00:01.000Z"),
      new Date("2026-01-01T00:00:02.000Z"),
    ];
    let receivedContext: AgentExecutionContext | undefined;
    const planner: AgentTaskPlanner = {
      async plan(request, context) {
        expect(request).toBe("Prepare a trip outline");
        receivedContext = context;
        return [step];
      },
    };
    const engine = createEngine({
      planner,
      now: () => timestamps.shift() ?? new Date("2026-01-01T00:00:03.000Z"),
    });
    const created = engine.createTask({ request: "Prepare a trip outline" });
    const planned = await engine.planTask(created.id);

    expect(planned.status).toBe("ready");
    expect(planned.steps).toMatchObject([
      { id: "step-1", status: "pending", action: null, result: null, error: null },
    ]);
    expect(planned.currentStepId).toBe("step-1");
    expect(planned.createdAt).toBe("2026-01-01T00:00:00.000Z");
    expect(planned.updatedAt).toBe("2026-01-01T00:00:02.000Z");
    expect(receivedContext?.signal.aborted).toBe(false);
    expect(engine.getTaskStatus(created.id)).toBe("ready");
  });

  it("moves plans requiring permission to awaiting_approval without executing them", async () => {
    const engine = createEngine({
      planner: createPlanner([{ ...step, requiresApproval: true }]),
    });
    const task = engine.createTask({ request: "Draft a public announcement" });

    const planned = await engine.planTask(task.id);

    expect(planned.status).toBe("awaiting_approval");
    expect(planned.steps[0]).toMatchObject({ status: "pending", requiresApproval: true });
  });

  it("records denied steps as a failed task with structured error state", async () => {
    const engine = createEngine({ decision: "deny" });
    const task = engine.createTask({ request: "Perform a restricted action" });

    const planned = await engine.planTask(task.id);

    expect(planned.status).toBe("failed");
    expect(planned.error).toMatchObject({
      code: "PERMISSION_DENIED",
      message: "This step is not permitted.",
      recoverable: false,
      stepId: "step-1",
    });
  });

  it.each([
    ["unknown decision", { decision: "maybe", reason: "not recognized" }],
    ["missing decision", { reason: "decision missing" }],
    ["missing policy result", null],
    ["malformed policy result", { decision: "allow", reason: "" }],
    ["missing reason", { decision: "allow" }],
  ])("fails closed for a %s", async (_label, decision) => {
    const engine = createEngine({ decision });
    const task = engine.createTask({ request: "Check an untrusted policy result" });

    const result = await engine.planTask(task.id);

    expect(result.status).toBe("failed");
    expect(result.error).toMatchObject({
      code: "PERMISSION_DENIED",
      recoverable: false,
      message: "Safety policy returned an invalid decision; task denied.",
    });
    expect(result.status).not.toBe("ready");
  });

  it("expires terminal tasks after the configured retention time", async () => {
    let currentTime = new Date("2026-01-01T00:00:00.000Z");
    let taskNumber = 0;
    const engine = createEngine({
      decision: "deny",
      now: () => currentTime,
      createId: () => `retained-${++taskNumber}`,
      retention: { terminalTaskTtlMs: 1_000 },
    });
    const task = engine.createTask({ request: "Create a denied task" });
    await engine.planTask(task.id);
    expect(engine.getTask(task.id)?.status).toBe("failed");

    currentTime = new Date(currentTime.getTime() + 1_000);
    const next = engine.createTask({ request: "Trigger retention cleanup" });

    expect(engine.getTask(task.id)).toBeUndefined();
    expect(engine.getTask(next.id)?.status).toBe("idle");
    expect(engine.cancelTask(next.id).status).toBe("cancelled");
  });

  it("enforces the terminal-task cap while preserving active and approval tasks", async () => {
    let taskNumber = 0;
    let currentTime = new Date("2026-01-01T00:00:00.000Z");
    const ids = () => `bounded-${++taskNumber}`;
    const deniedEngine = createEngine({
      decision: "deny",
      now: () => currentTime,
      createId: ids,
      retention: { maxTerminalTasks: 1, terminalTaskTtlMs: 60_000 },
    });
    const first = deniedEngine.createTask({ request: "First denied task" });
    await deniedEngine.planTask(first.id);
    currentTime = new Date(currentTime.getTime() + 1);
    const second = deniedEngine.createTask({ request: "Second denied task" });
    await deniedEngine.planTask(second.id);
    expect(deniedEngine.getTask(first.id)).toBeUndefined();
    expect(deniedEngine.getTask(second.id)?.status).toBe("failed");

    const active = deniedEngine.createTask({ request: "Keep active task" });
    const approvalEngine = new AgentEngine({
      planner: createPlanner([{ ...step, requiresApproval: true }]),
      safetyPolicy: {
        async checkStep() {
          return { decision: "allow", reason: "Allowed" };
        },
      },
      createId: ids,
      now: () => currentTime,
      retention: { maxTerminalTasks: 1, terminalTaskTtlMs: 60_000 },
    });
    const awaitingApproval = approvalEngine.createTask({ request: "Keep approval task" });
    await approvalEngine.planTask(awaitingApproval.id);
    const terminal = approvalEngine.createTask({ request: "Terminal task" });
    approvalEngine.cancelTask(terminal.id);
    const triggerCleanup = approvalEngine.createTask({ request: "Trigger cleanup" });

    expect(deniedEngine.getTask(active.id)?.status).toBe("idle");
    expect(deniedEngine.cancelTask(active.id).status).toBe("cancelled");
    expect(approvalEngine.getTask(awaitingApproval.id)?.status).toBe("awaiting_approval");
    expect(approvalEngine.getTask(triggerCleanup.id)?.status).toBe("idle");
  });

  it("records planner failures and invalid plans without leaking into another task", async () => {
    const planner: AgentTaskPlanner = {
      async plan() {
        throw new Error("planner unavailable");
      },
    };
    const engine = createEngine({ planner });
    const task = engine.createTask({ request: "Make a plan" });

    const failed = await engine.planTask(task.id);

    expect(failed.status).toBe("failed");
    expect(failed.error).toMatchObject({ code: "PLANNING_FAILED", message: "planner unavailable" });
    expect(engine.getTask("missing")).toBeUndefined();
  });

  it("records permission policy failures as structured task errors", async () => {
    const engine = new AgentEngine({
      planner: createPlanner(),
      safetyPolicy: {
        async checkStep() {
          throw new Error("policy service unavailable");
        },
      },
      createId: () => "permission-error-task",
    });
    const task = engine.createTask({ request: "Check a planned step" });

    await expect(engine.planTask(task.id)).resolves.toMatchObject({
      status: "failed",
      error: { code: "PERMISSION_CHECK_FAILED", message: "policy service unavailable" },
    });
  });

  it("rejects duplicate step identifiers and dependency cycles", async () => {
    const duplicatePlanner = createPlanner([step, { ...step }]);
    const duplicateEngine = createEngine({ planner: duplicatePlanner });
    const duplicateTask = duplicateEngine.createTask({ request: "Duplicate plan" });
    await expect(duplicateEngine.planTask(duplicateTask.id)).resolves.toMatchObject({
      status: "failed",
      error: { code: "INVALID_PLAN" },
    });

    const cyclicPlanner = createPlanner([
      { ...step, dependsOn: ["step-2"] },
      { ...step, id: "step-2", dependsOn: ["step-1"] },
    ]);
    const cyclicEngine = createEngine({ planner: cyclicPlanner, createId: () => "cycle-task" });
    const cyclicTask = cyclicEngine.createTask({ request: "Cyclic plan" });
    await expect(cyclicEngine.planTask(cyclicTask.id)).resolves.toMatchObject({
      status: "failed",
      error: { code: "INVALID_PLAN", message: expect.stringContaining("cycle") },
    });
  });

  it("cancels idle and planned tasks and makes repeated cancellation idempotent", async () => {
    let taskNumber = 0;
    const engine = createEngine({ createId: () => `task-${++taskNumber}` });
    const idle = engine.createTask({ request: "Cancel before planning" });
    expect(engine.cancelTask(idle.id).status).toBe("cancelled");
    expect(engine.cancelTask(idle.id).status).toBe("cancelled");

    const planned = engine.createTask({ request: "Cancel after planning", requestId: "planned" });
    await engine.planTask(planned.id);
    expect(engine.cancelTask(planned.id).status).toBe("cancelled");
  });

  it("aborts planning context and does not overwrite a concurrent cancellation", async () => {
    let resolvePlan: ((steps: readonly PlannedAgentStep[]) => void) | undefined;
    let signal: AbortSignal | undefined;
    const planner: AgentTaskPlanner = {
      plan(_request, context) {
        signal = context.signal;
        return new Promise((resolve) => {
          resolvePlan = resolve;
        });
      },
    };
    const engine = createEngine({ planner });
    const task = engine.createTask({ request: "Cancel an active plan" });
    const planning = engine.planTask(task.id);
    expect(engine.getTaskStatus(task.id)).toBe("planning");

    engine.cancelTask(task.id);
    expect(signal?.aborted).toBe(true);
    resolvePlan?.([step]);

    await expect(planning).resolves.toMatchObject({ status: "cancelled" });
  });

  it("rejects invalid transitions and terminal task changes", () => {
    expect(canTransitionAgentTask("idle", "planning")).toBe(true);
    expect(canTransitionAgentTask("ready", "executing")).toBe(true);
    expect(canTransitionAgentTask("completed", "executing")).toBe(false);
    expect(canTransitionAgentTask("cancelled", "planning")).toBe(false);
    expect(() => assertAgentTaskTransition("idle", "completed")).toThrowError(
      expect.objectContaining({ code: "INVALID_TRANSITION" }),
    );
    expect(() => assertAgentTaskTransition("completed", "planning")).toThrowError(AgentEngineError);
  });

  it("stays isolated from existing agent, voice, memory, and route runtimes", () => {
    const files = readdirSync("src/lib/agent-engine").filter(
      (file) => file.endsWith(".ts") && !file.endsWith(".test.ts"),
    );
    for (const file of files) {
      const source = readFileSync(`src/lib/agent-engine/${file}`, "utf8");
      expect(source, file).not.toMatch(/from ["']@\//);
      expect(source, file).not.toMatch(/from ["']\.\.\//);
      expect(source, file).not.toMatch(/from ["'](?:react|@tanstack\/react-router)/);
    }
  });
});
