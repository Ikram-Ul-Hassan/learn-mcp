import { createMcpHandler } from "agents/mcp/server";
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
  () =>
    createServer({
      onNotesChanged: () => handler.notify.resourcesChanged(),
    }),
  { route: "/mcp" },
);

export default {
  // The Workers runtime needs an object with fetch() as the default export, not the
  // handler function itself (a function default export is treated as a
  // WorkerEntrypoint class).
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return handler(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
