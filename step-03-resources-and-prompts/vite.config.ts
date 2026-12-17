import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// cf dev, cf build and cf deploy hand the build to Vite. The Cloudflare Vite
// plugin reads cloudflare.config.ts (the Worker name, entrypoint and the NOTES
// KV binding), so nothing about the Worker is repeated here.
export default defineConfig({
  plugins: [cloudflare({ viteEnvironment: { name: "worker" } })],
  environments: {
    // Source maps make error stack traces in Cloudflare's logs point to src/.
    worker: { build: { sourcemap: true } },
  },
});
