import "dotenv/config"; // load DATABASE_URL for local runs (CI sets it directly)
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    fileParallelism: false, // tests share one real Postgres
    testTimeout: 15_000,
  },
});