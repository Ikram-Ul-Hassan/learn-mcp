import { createMcpHandler } from "agents/mcp/server";
import { callerFrom, serveProtectedMcp } from "./auth/caller";
import { authFor, handleAuthRequest } from "./auth/routes";
import { createServer } from "./server";

/**
 * Created ONCE, when the Worker starts. The handler holds no request data:
 * it only knows the route and the factory to call. For each request it calls
 * createServer() to build a fresh McpServer, so the handler is safe to share.
 *
 * We pass a factory, never a server instance (passing an instance gives the
 * old, sessionful "legacy" handler instead).
 *
 * We don't use handler.notify (step 03 did). It sends to EVERY open listen
 * stream, so company A's client would hear each time someone in company B saved
 * a note, and the SDK gives no way to pick the receivers.
 */
const handler = createMcpHandler(
  ({ authInfo }) =>
    createServer({
      // Set for this one request by serveProtectedMcp below.
      caller: callerFrom(authInfo),
    }),
  {
    route: "/mcp",
    // No CORS headers, so no other website's page can read our answers. Claude and
    // ChatGPT call us from their servers, where CORS doesn't apply.
    corsOptions: false,
  },
);

export default {
  // The Workers runtime needs an object with fetch() as the default export, not the
  // handler function itself (a function default export is treated as a
  // WorkerEntrypoint class).
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    // Sign-in pages, OAuth endpoints and discovery documents.
    const authResponse = await handleAuthRequest(request, env, ctx);
    if (authResponse) return authResponse;

    if (new URL(request.url).pathname !== "/mcp") return new Response("Not Found", { status: 404 });

    // No tool, resource or prompt runs without a valid token.
    const config = { db: env.AUTH_DB, baseURL: env.BETTER_AUTH_URL };
    return serveProtectedMcp(request, authFor(env, ctx), config, handler);
  },
} satisfies ExportedHandler<Env>;
