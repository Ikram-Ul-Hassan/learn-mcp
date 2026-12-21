import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Caller } from "../auth/caller";
import { listCompanyMembers } from "../auth/companies";
import { toolError } from "./errors";

const MAX_MEMBERS = 100;

// No input at all. The company comes from the caller, so there is no argument
// that could name another one. Unknown arguments are refused.
const inputSchema = z.strictObject({});

const outputSchema = z.object({
  members: z.array(
    z.object({
      name: z.string(),
      email: z.string(),
      role: z.enum(["admin", "member"]),
      joinedAt: z.string().describe("When they joined the company, ISO 8601 in UTC."),
    }),
  ),
  total: z.number().int().describe(`How many people are in the company. Only the first ${MAX_MEMBERS} are listed.`),
});

export function registerListCompanyMembers(server: McpServer, db: D1Database, caller: Caller): void {
  server.registerTool(
    "list_company_members",
    {
      title: "List company members",
      description:
        "List the people in the signed-in user's company: name, email, role (admin or member) and when they joined. " +
        "Company admins only; a member gets a 403 error. " +
        "Use this when an admin asks who is in the company or who has access.",
      inputSchema,
      outputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      // The role was read from the membership table for this very request.
      if (caller.role !== "admin") {
        return toolError(
          `403 Forbidden: only a company admin can list members, and this user's role is "${caller.role}". ` +
            "Don't try again. Tell the user to ask an admin of their company.",
        );
      }
      try {
        const result = await listCompanyMembers(db, caller.orgId, MAX_MEMBERS);
        const lines = result.members.map((m) => `- ${m.name} | ${m.email} | ${m.role} | joined ${m.joinedAt.slice(0, 10)}`);
        return {
          content: [{ type: "text", text: `${result.total} member(s):\n${lines.join("\n")}` }],
          structuredContent: { ...result },
        };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        console.error(JSON.stringify({ event: "auth_storage_error", tool: "list_company_members", orgId: caller.orgId, reason }));
        return toolError("The member list could not be read. Try again in a moment. If it keeps failing, tell the user the service is unavailable.");
      }
    },
  );
}
