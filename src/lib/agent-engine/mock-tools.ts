import { z } from "zod";
import type { AgentToolDefinition } from "./tool-contracts";
import type { AgentJsonObject } from "./types";

const arithmeticInputSchema = z
  .object({
    operation: z.enum(["add", "subtract", "multiply", "divide"]),
    left: z.number().finite(),
    right: z.number().finite(),
  })
  .strict();
const textInputSchema = z
  .object({
    operation: z.enum(["uppercase", "lowercase", "reverse"]),
    text: z.string().max(5_000),
  })
  .strict();
const delayedInputSchema = z
  .object({
    delayMs: z.number().int().min(0).max(500),
    response: z.string().max(1_000),
  })
  .strict();

export function createMockAgentTools(): AgentToolDefinition[] {
  return [
    {
      id: "mock.arithmetic",
      name: "Arithmetic",
      description: "Performs one basic arithmetic operation locally.",
      version: "1.0.0",
      category: "utility",
      inputSchema: arithmeticInputSchema,
      outputSchema: z.object({ value: z.number().finite() }).strict(),
      enabled: true,
      permissionClass: "read_only",
      requiresApproval: false,
      timeoutMs: 1_000,
      async execute(input) {
        const args = arithmeticInputSchema.parse(input);
        if (args.operation === "divide" && args.right === 0) {
          throw new Error("Division by zero.");
        }
        const value =
          args.operation === "add"
            ? args.left + args.right
            : args.operation === "subtract"
              ? args.left - args.right
              : args.operation === "multiply"
                ? args.left * args.right
                : args.left / args.right;
        return { value };
      },
    },
    {
      id: "mock.text-transform",
      name: "Text Transform",
      description: "Applies a local deterministic text transformation.",
      version: "1.0.0",
      category: "text",
      inputSchema: textInputSchema,
      outputSchema: z.object({ text: z.string() }).strict(),
      enabled: true,
      permissionClass: "read_only",
      requiresApproval: false,
      timeoutMs: 1_000,
      async execute(input) {
        const args = textInputSchema.parse(input);
        const text =
          args.operation === "uppercase"
            ? args.text.toLocaleUpperCase()
            : args.operation === "lowercase"
              ? args.text.toLocaleLowerCase()
              : [...args.text].reverse().join("");
        return { text };
      },
    },
    {
      id: "mock.delayed-response",
      name: "Delayed Response",
      description: "Returns a supplied string after a bounded local delay.",
      version: "1.0.0",
      category: "test",
      inputSchema: delayedInputSchema,
      outputSchema: z.object({ response: z.string() }).strict(),
      enabled: true,
      permissionClass: "low_risk",
      requiresApproval: false,
      timeoutMs: 2_000,
      async execute(input, context) {
        const args = delayedInputSchema.parse(input);
        await wait(args.delayMs, context.signal);
        return { response: args.response };
      },
    },
  ] as AgentToolDefinition<AgentJsonObject>[];
}

function wait(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new Error("Cancelled."));
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", onAbort);
      reject(new Error("Cancelled."));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
