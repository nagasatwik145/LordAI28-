# Agent Engine Foundation — Phase 1

## Architecture

The Phase 1 engine lives in `src/lib/agent-engine`. It is an internal library only: it is not imported by chat, voice, the existing LORD tool agent, Autopilot, authentication, or any route. It uses in-memory state and makes no network calls.

- `engine.ts` creates tasks, stores snapshots, calls an injected planner, validates plans, checks the safety policy, and handles cancellation.
- `types.ts` defines task, step, status, result, error, context, and JSON-safe plan data.
- `lifecycle.ts` is the transition table and rejects invalid state changes.
- `planner.ts` defines the task planner contract. It plans data only and must not execute actions.
- `tool-router.ts` defines the future registered-tool routing contract; there is no router implementation or executor in this phase.
- `safety.ts` defines the permission decision contract used to mark plans ready, awaiting approval, or denied.
- `evaluator.ts` defines future step and task result evaluation contracts; no evaluation is run yet.
- `errors.ts` provides typed engine errors; `index.ts` is the internal module entry point.

The engine receives its planner and safety policy through constructor injection. Tests provide a deterministic planner and policy. There is no built-in planner that might appear to perform AI work.

Safety policy results are validated at runtime. Only the three recognized decisions with a non-empty reason are accepted. A missing, malformed, or unknown decision fails closed as `PERMISSION_DENIED` and cannot make a task ready.

Terminal tasks (`completed`, `failed`, and `cancelled`) are retained in memory for up to 24 hours and capped at 500 by default. `AgentEngineOptions.retention` can configure `terminalTaskTtlMs` and `maxTerminalTasks`. Expired or over-cap terminal tasks are pruned during engine operations; active and `awaiting_approval` tasks are not pruned. This is in-memory retention only, not durable storage.

## Task lifecycle

`createTask` stores an `idle` task. `planTask` moves it to `planning`, requests structured steps, validates step IDs and dependency acyclicity, then checks each step with the injected safety policy. An allowed plan becomes `ready`; a plan with an approval requirement becomes `awaiting_approval`; a rejected plan becomes `failed`. Planning errors are recorded as structured task errors. Cancellation aborts the planning signal and moves the task to `cancelled`.

The transition table also defines `executing` and `completed` transitions for later phases. Phase 1 exposes no method that starts execution, approves a task, marks a step complete, or creates a result. Terminal states cannot be reopened.

## Current limitations

- State is in-memory and is lost when the process or engine instance ends.
- Pruned terminal tasks are no longer retrievable; the engine does not persist an audit history.
- Planning requires an injected implementation; this phase includes no AI or production planner.
- There is no registered tool system, tool execution, approval UI, persistence, retry policy, or result evaluation.
- The permission interface only classifies a planned step. It cannot authorize or perform a real-world action.
- The separate existing LORD agent and Autopilot systems remain unchanged and are not adapters for this engine.

## Phase 2: Tool System

The isolated tool-system design, approval requirements, security boundaries, and current limitations are documented in [Agent Engine Phase 2](agent-engine-phase-2.md). The system remains disconnected from LORD AI's user-facing runtimes.
