// The Worker's tests: plain Node, no browser and no Workers runtime (GitHub is the in-memory fake
// in test/fake-github.ts). Run from editor/: npm run test:worker.

import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  cacheDir: fileURLToPath(new URL("../node_modules/.vite", import.meta.url)),
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
