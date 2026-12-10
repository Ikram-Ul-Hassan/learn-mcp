import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// One Zod schema gives us the TypeScript type, the runtime check and the
// JSON Schema the model reads. Keep inputs tight: required, trimmed, capped.
const inputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "name must not be empty")
    .max(100, "name must be 100 characters or fewer")
    .describe("The name of the person to greet, for example \"Ayesha\"."),
});

const outputSchema = z.object({
  greeting: z.string().describe("The greeting sentence."),
});

export function registerGreet(server: McpServer): void {
  server.registerTool(
    "greet",
    {
      title: "Greet someone",
      description:
        "Return a short, friendly greeting for one person by name. " +
        "Use this when the user asks to greet, welcome or say hello to someone.",
      inputSchema,
      outputSchema,
      annotations: {
        readOnlyHint: true, // changes nothing
        destructiveHint: false,
        idempotentHint: true, // same name, same greeting
        openWorldHint: false, // calls no outside service
      },
    },
    async ({ name }) => {
      const greeting = `Hello, ${name}! Welcome to Stockroom's MCP server.`;
      return {
        // Short text for the model, plus structured data for programs.
        content: [{ type: "text", text: greeting }],
        structuredContent: { greeting },
      };
    },
  );
}
