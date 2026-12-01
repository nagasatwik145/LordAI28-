import { AgentToolSystemError } from "./tool-errors";
import type {
  AgentToolCategory,
  AgentToolDefinition,
  AgentToolDescriptor,
  AgentToolSearchOptions,
} from "./tool-contracts";
import type { AgentJsonObject, AgentJsonValue } from "./types";

type StoredTool = AgentToolDefinition<AgentJsonObject, AgentJsonValue>;

/** Registry and discovery only; it never calls a registered tool. */
export class AgentToolRegistry {
  private readonly tools = new Map<string, StoredTool>();

  register<TInput extends AgentJsonObject, TOutput extends AgentJsonValue>(
    tool: AgentToolDefinition<TInput, TOutput>,
  ): void {
    validateToolDefinition(tool);
    if (this.tools.has(tool.id)) {
      throw new AgentToolSystemError("INVALID_INPUT", `Tool ID ${tool.id} is already registered.`);
    }
    this.tools.set(tool.id, tool as unknown as StoredTool);
  }

  unregister(toolId: string): boolean {
    return this.tools.delete(toolId);
  }

  get(toolId: string): AgentToolDescriptor | undefined {
    const tool = this.tools.get(toolId);
    if (!tool) return undefined;
    const { execute: _execute, ...descriptor } = tool;
    return descriptor;
  }

  getForExecution(toolId: string): AgentToolDefinition | undefined {
    return this.tools.get(toolId);
  }

  list(options: AgentToolSearchOptions = {}): AgentToolDescriptor[] {
    return [...this.tools.values()]
      .filter((tool) => matchesSearch(tool, options))
      .map(({ execute: _execute, ...descriptor }) => descriptor);
  }

  search(query: string, category?: AgentToolCategory): AgentToolDescriptor[] {
    return this.list({ query, category });
  }

  isEnabled(toolId: string): boolean {
    return this.tools.get(toolId)?.enabled === true;
  }
}

function validateToolDefinition(tool: AgentToolDefinition): void {
  if (!tool || typeof tool !== "object") {
    throw new AgentToolSystemError("INVALID_INPUT", "Tool registration must be an object.");
  }
  if (
    typeof tool.id !== "string" ||
    !/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(tool.id) ||
    typeof tool.name !== "string" ||
    !tool.name.trim() ||
    typeof tool.description !== "string" ||
    !tool.description.trim() ||
    typeof tool.version !== "string" ||
    !/^\d+\.\d+\.\d+$/.test(tool.version) ||
    !["utility", "text", "test"].includes(tool.category) ||
    !["read_only", "low_risk", "sensitive"].includes(tool.permissionClass) ||
    typeof tool.enabled !== "boolean" ||
    typeof tool.requiresApproval !== "boolean" ||
    !Number.isInteger(tool.timeoutMs) ||
    tool.timeoutMs < 1 ||
    tool.timeoutMs > 30_000 ||
    !tool.inputSchema ||
    typeof tool.inputSchema.safeParse !== "function" ||
    !tool.outputSchema ||
    typeof tool.outputSchema.safeParse !== "function" ||
    typeof tool.execute !== "function"
  ) {
    throw new AgentToolSystemError("INVALID_INPUT", "Tool registration is invalid.");
  }
}

function matchesSearch(tool: StoredTool, options: AgentToolSearchOptions): boolean {
  if (options.enabledOnly && !tool.enabled) return false;
  if (options.category && tool.category !== options.category) return false;
  const query = options.query?.trim().toLocaleLowerCase();
  if (!query) return true;
  return [tool.id, tool.name, tool.description, tool.category].some((field) =>
    field.toLocaleLowerCase().includes(query),
  );
}
