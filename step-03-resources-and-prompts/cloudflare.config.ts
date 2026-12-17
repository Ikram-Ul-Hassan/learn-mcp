import { bindings, defineConfig } from "cf/config";
// The cf-worker import attribute lets TypeScript infer the Worker module, so
// the tests get a typed exports.default from cloudflare:workers.
import * as entrypoint from "./src/index" with { type: "cf-worker" };

// Created by `cf migrate` from step 02's wrangler.jsonc, then tidied by hand.
export default defineConfig({
  worker: {
    // Each step deploys as its own Worker, so earlier steps stay live while they are graded.
    name: "learn-mcp-step-03",
    // The day this step was created, in UTC. No nodejs_compat flag: Node.js
    // compatibility is on by default for compatibility dates from 2026-08-04.
    compatibilityDate: "2026-12-17",
    entrypoint,
    // Publish on <name>.<your-subdomain>.workers.dev, so clients get a public /mcp URL.
    workersDev: true,
    observability: {
      enabled: true,
    },
    env: {
      // The notes live in Workers KV, a store every copy of this Worker can read.
      // The id is not a secret. It is the learn-mcp-step-03-notes namespace, so
      // step 02's notes stay separate. Local dev and tests use a local copy of
      // KV; only a deploy uses this namespace.
      NOTES: bindings.kv({
        id: "f3685ccb9eec4a0e826cd523b2d54925",
      }),
    },
  },
});
