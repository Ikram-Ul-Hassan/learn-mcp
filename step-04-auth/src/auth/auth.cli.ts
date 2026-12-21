import { DatabaseSync } from "node:sqlite";
import { createAuth } from "./auth";

/**
 * Used ONLY by Better Auth's CLI (npm run auth:generate), never by the Worker.
 *
 * The CLI can't open a D1 binding, so it gets the same settings on an empty
 * in-memory SQLite database, and writes the SQL for the tables they need.
 * The values below are placeholders, not secrets.
 */
export const auth = createAuth({
  // The CLI only reads the schema, so the D1-only calls (batch, prepare().bind()) never run.
  db: new DatabaseSync(":memory:") as unknown as D1Database,
  baseURL: "http://localhost:5173",
  secret: "placeholder-used-only-to-generate-the-schema",
  googleClientId: "placeholder",
  googleClientSecret: "placeholder",
});
