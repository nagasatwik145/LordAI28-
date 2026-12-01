import type { ZodType } from "zod";
import type { AgentToolInputValidation, AgentToolValidationIssue } from "./tool-contracts";
import type { AgentJsonObject } from "./types";

const DANGEROUS_KEYS = new Set(["__proto__", "prototype", "constructor"]);

export function validateAgentToolInput(
  schema: ZodType<AgentJsonObject>,
  input: unknown,
): AgentToolInputValidation {
  if (!isPlainJsonRecord(input)) {
    return { valid: false, issues: [{ path: "", message: "Input must be a plain JSON object." }] };
  }

  if (containsDangerousKey(input)) {
    return {
      valid: false,
      issues: [{ path: "", message: "Input contains a prohibited property." }],
    };
  }

  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const issues: AgentToolValidationIssue[] = parsed.error.issues.map((issue) => ({
      path: issue.path.map(String).join("."),
      message: issue.message,
    }));
    return { valid: false, issues };
  }

  const output = parsed.data;
  if (!isPlainJsonRecord(output) || containsDangerousKey(output)) {
    return {
      valid: false,
      issues: [{ path: "", message: "Validated input must remain a plain JSON object." }],
    };
  }

  return { valid: true, input: JSON.parse(JSON.stringify(output)) as AgentJsonObject };
}

export function stableAgentJson(value: AgentJsonObject): string {
  return JSON.stringify(sortJson(value));
}

function isPlainJsonRecord(value: unknown): value is AgentJsonObject {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}

function containsDangerousKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsDangerousKey);
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(
    ([key, child]) => DANGEROUS_KEYS.has(key) || containsDangerousKey(child),
  );
}

function sortJson(value: AgentJsonObject): AgentJsonObject {
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortJsonValue(value[key])]),
  );
}

function sortJsonValue(value: AgentJsonObject[string]): AgentJsonObject[string] {
  if (Array.isArray(value)) return value.map(sortJsonValue);
  if (value !== null && typeof value === "object") return sortJson(value);
  return value;
}
