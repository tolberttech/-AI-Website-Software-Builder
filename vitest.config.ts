import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const alias = { "@": fileURLToPath(new URL("./src", import.meta.url)) };
export default defineConfig({
  test: {
    projects: [
      { resolve: { alias }, test: { name: "unit", include: ["tests/unit/**/*.test.ts"], env: { APP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"), DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unused" } } },
      // Runs the built platform: web, worker and gateway, with real sandboxes and mock outside services.
      { resolve: { alias }, test: { name: "e2e", include: ["tests/e2e/**/*.test.ts"], globalSetup: "tests/support/setup.ts", testTimeout: 180_000, hookTimeout: 180_000 } },
    ],
  },
});
