import type { CallToolResult } from "@modelcontextprotocol/server";

/**
 * Tool errors are RESULTS, not exceptions. A thrown exception reaches the
 * model as an opaque failure ("the server is down"); an error result with
 * isError: true says what went wrong and what to do next, so the model can
 * fix its call or tell the user something true.
 *
 * Invalid input never gets this far: the SDK checks every call against the
 * tool's Zod input schema first and returns the schema's own messages as an
 * error result. These helpers cover what only the handler can know.
 */

/** An error result with one clear, actionable sentence or two. */
export function toolError(text: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text }] };
}

/**
 * KV did not answer, or returned something we can't read. Log the details
 * for us (never the note's text), and give the model a safe next step.
 */
export function storageError(tool: string, error: unknown, nextStep: string): CallToolResult {
  const reason = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({ event: "notes_storage_error", tool, reason }));
  return toolError(`The notes storage could not be reached, so ${tool} did not finish. ${nextStep}`);
}
