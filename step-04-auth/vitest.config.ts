import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Runs the tests inside the real Workers runtime (workerd, through Miniflare),
// using the same cloudflare.config.ts as `npm run dev` and `npm run deploy`.
export default defineConfig(async () => ({
  plugins: [
    cloudflareTest({
      config: true,
      miniflare: {
        bindings: {
          // Made-up values, so the tests need no .dev.vars and never use a real secret.
          BETTER_AUTH_URL: "http://localhost:5173",
          BETTER_AUTH_SECRET: "test-only-secret-that-is-long-enough-1234",
          GOOGLE_CLIENT_ID: "test-google-client-id",
          GOOGLE_CLIENT_SECRET: "test-google-client-secret",
          // The same SQL files the real database gets, applied in test/setup.ts.
          TEST_MIGRATIONS: await readD1Migrations("./migrations"),
        },
      },
    }),
  ],
  test: { setupFiles: ["./test/setup.ts"] },
}));
