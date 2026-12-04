import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@shiba/sdk": new URL("../../packages/sdk/src/index.ts", import.meta.url).pathname,
    },
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
