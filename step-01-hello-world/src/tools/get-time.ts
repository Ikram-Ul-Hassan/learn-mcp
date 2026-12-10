import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Used when the caller gives no timezone. A constant, not request state.
const DEFAULT_TIMEZONE = "Asia/Karachi";

const inputSchema = z.object({
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(64)
    // IANA names only use letters, digits and _ + - /. This rejects junk
    // early; the real check (does the zone exist?) happens in the handler.
    .regex(/^[A-Za-z0-9_+\-/]+$/, "timezone must be an IANA name such as Europe/London")
    .optional()
    .describe(
      `An IANA timezone name, for example "Asia/Karachi", "Europe/London" or "America/New_York". ` +
        `Leave it out to use ${DEFAULT_TIMEZONE}.`,
    ),
});

const outputSchema = z.object({
  timezone: z.string().describe("The IANA timezone used."),
  iso: z.string().describe("The current instant in UTC, ISO 8601 format."),
  local: z.string().describe("The current date and time in that timezone, human-readable."),
});

export function registerGetTime(server: McpServer): void {
  server.registerTool(
    "get_time",
    {
      title: "Get the current time",
      description:
        "Return the current date and time in an IANA timezone. " +
        `If no timezone is given, it uses ${DEFAULT_TIMEZONE}. ` +
        "Use this when the user asks what time or date it is somewhere.",
      inputSchema,
      outputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false, // the answer changes every second
        openWorldHint: false,
      },
    },
    async ({ timezone }) => {
      const zone = timezone ?? DEFAULT_TIMEZONE;
      const now = new Date();

      let local: string;
      try {
        // Intl throws a RangeError for a timezone that does not exist.
        local = new Intl.DateTimeFormat("en-US", {
          timeZone: zone,
          dateStyle: "full",
          timeStyle: "long",
        }).format(now);
      } catch (error) {
        // Only an unknown timezone is expected here; anything else is a real bug.
        if (!(error instanceof RangeError)) throw error;
        // A recoverable error: tell the model what went wrong and how to fix it,
        // instead of throwing an opaque failure.
        return {
          isError: true,
          content: [
            {
              type: "text",
              text:
                `Unknown timezone "${zone}". Use an IANA name such as ` +
                `"Asia/Karachi", "Europe/London" or "America/New_York", or leave it out.`,
            },
          ],
        };
      }

      const iso = now.toISOString();
      return {
        content: [{ type: "text", text: `It is ${local} (${zone}).` }],
        structuredContent: { timezone: zone, iso, local },
      };
    },
  );
}
