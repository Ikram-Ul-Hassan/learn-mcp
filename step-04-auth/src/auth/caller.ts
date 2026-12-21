import { requireMcpAuth } from "@better-auth/mcp";
import { createResourceServerChallenge } from "@better-auth/oauth-provider";
import type { AuthInfo } from "@modelcontextprotocol/server";
import type { StatelessMcpHandler } from "agents/mcp/server";
import { APIError } from "better-auth/api";
import { type Auth, mcpResource, ORG_CLAIM, TOOLS_SCOPE } from "./auth";
import { findMembership, type Role } from "./companies";

/**
 * Who is calling, for one request. Tools read this and nothing else: no tool
 * takes a user, company or role as an argument, because the model fills in
 * arguments and could be talked into sending someone else's.
 */
export interface Caller {
  /** From the verified token. */
  readonly userId: string;
  /** The company chosen when the user connected. From the verified token. */
  readonly orgId: string;
  /** From the membership table, looked up again on every request. */
  readonly role: Role;
}

/**
 * Let a request reach the MCP handler only with a valid access token.
 *
 * requireMcpAuth checks the signature, issuer, expiry, audience (the token
 * must be for THIS /mcp address) and scope. With no token or a bad one it
 * answers 401 with a WWW-Authenticate header. That header points to our
 * discovery document, which is how Claude and ChatGPT find the sign-in.
 */
export function serveProtectedMcp(
  request: Request,
  auth: Auth,
  config: { db: D1Database; baseURL: string },
  handler: Pick<StatelessMcpHandler, "fetch">,
): Promise<Response> {
  const resource = mcpResource(config.baseURL);

  const protectedHandler = requireMcpAuth(
    auth,
    async (verifiedRequest, claims) => {
      const userId = claims.sub;
      const orgId = claims[ORG_CLAIM];

      // The token proves who the user was when it was issued, up to an hour ago.
      // They may have been removed or demoted since, so ask the database now.
      const membership =
        typeof userId === "string" && typeof orgId === "string" ? await findMembership(config.db, userId, orgId) : null;
      if (!userId || !membership) return signInAgain(verifiedRequest, resource);

      const caller: Caller = { userId, orgId: membership.orgId, role: membership.role };
      const authInfo: AuthInfo = {
        // Left empty on purpose: no tool needs the raw token, so none can leak it.
        token: "",
        clientId: String(claims.azp),
        scopes: String(claims.scope ?? "").split(" ").filter(Boolean),
        extra: { caller },
      };
      return handler.fetch(verifiedRequest, { authInfo });
    },
    { resource, requiredScopes: [TOOLS_SCOPE] },
  );
  return protectedHandler(request);
}

/**
 * Read the caller inside the server factory or a tool handler.
 * Throws if there isn't one, so a wiring mistake stops the request instead of
 * running a tool for nobody.
 */
export function callerFrom(authInfo: AuthInfo | undefined): Caller {
  const caller = authInfo?.extra?.caller as Caller | undefined;
  if (!caller) throw new Error("No verified caller: /mcp was reached without serveProtectedMcp");
  return caller;
}

/**
 * The token is genuine, but the user is no longer in that company. Answer like
 * an invalid token, so the client starts a new sign-in, where the user can
 * only choose a company they belong to now.
 */
function signInAgain(request: Request, resource: string): Response {
  const description = "You no longer belong to the company this connection was made for. Sign in again.";
  const error = new APIError("UNAUTHORIZED", { message: description, error: "invalid_token", error_description: description });
  const challenge = createResourceServerChallenge(error, resource, { request, challengeScopes: [TOOLS_SCOPE] });
  if (!challenge) throw error;
  const headers = new Headers(challenge.headers);
  headers.set("content-type", "application/json");
  return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: description }, id: null }), {
    status: 401,
    headers,
  });
}
