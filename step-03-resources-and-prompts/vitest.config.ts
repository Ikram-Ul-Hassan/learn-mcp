import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Runs the tests inside the real Workers runtime (workerd, through Miniflare),
// using the same cloudflare.config.ts as `npm run dev` and `npm run deploy`.
export default defineConfig({
  plugins: [cloudflareTest({ config: true })],
});
