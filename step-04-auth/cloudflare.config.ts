import { bindings, defineConfig } from "cf/config";
// The cf-worker import attribute lets TypeScript infer the Worker module, so
// the tests get a typed exports.default from cloudflare:workers.
import * as entrypoint from "./src/index" with { type: "cf-worker" };

// Copied from step 03, with this step's own name, date and KV namespace.
export default defineConfig(({ mode }) => ({
  worker: {
    // Each step deploys as its own Worker, so earlier steps stay live while they are graded.
    name: "learn-mcp-step-04",
    // The day this step was created, in UTC. No nodejs_compat flag: Node.js
    // compatibility is on by default for compatibility dates from 2026-08-04.
    compatibilityDate: "2026-12-21",
    entrypoint,
    // Publish on <name>.<your-subdomain>.workers.dev, so clients get a public /mcp URL.
    workersDev: true,
    observability: {
      enabled: true,
    },
    env: {
      // The notes live in Workers KV, a store every copy of this Worker can read.
      // The id is not a secret. It is the learn-mcp-step-04-notes namespace, so
      // step 03's notes stay separate. Local dev and tests use a local copy of
      // KV; only a deploy uses this namespace.
      NOTES: bindings.kv({
        id: "d266f48b0dce4961aa5d69a9888a6104",
      }),
      // Sign-in data only: users, sessions, companies and OAuth tokens. The id
      // is not a secret. Local dev and tests use a local copy of this database.
      AUTH_DB: bindings.d1({
        name: "learn-mcp-step-04-auth",
        id: "f8f9a5dc-5160-4aa1-8c6d-2921f526edab",
      }),
      // This server's own address. Every sign-in URL is built from it, so it must be exact.
      // `npm run dev` runs in "development" mode; everything else gets the deployed address.
      BETTER_AUTH_URL: bindings.text<string>(
        mode === "development" ? "http://localhost:5173" : "https://learn-mcp-step-04.ikramautomations.workers.dev",
      ),
      // Only the names live here. The values are set with
      // `cf workers secrets update` when deployed, and in .dev.vars locally.
      BETTER_AUTH_SECRET: bindings.secret(),
      GOOGLE_CLIENT_ID: bindings.secret(),
      GOOGLE_CLIENT_SECRET: bindings.secret(),
    },
  },
}));
