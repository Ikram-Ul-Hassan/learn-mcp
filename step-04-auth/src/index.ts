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
 * handler.notify publishes list-changed notifications to every client that
 * holds a subscriptions/listen stream open on THIS handler, in THIS copy of
 * the Worker. The factory only uses `handler` later, when a request runs, so
 * referring to it inside the arrow function is safe.
 */
const handler = createMcpHandler(
  ({ authInfo }) =>
    createServer({
      // Set for this one request by serveProtectedMcp below.
      caller: callerFrom(authInfo),
      onNotesChanged: () => handler.notify.resourcesChanged(),
    }),
  { route: "/mcp" },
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
