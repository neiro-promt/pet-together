import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      const migrations = await readD1Migrations(path.resolve("migrations"));
      return {
        main: "./src/index.ts",
        miniflare: {
          compatibilityDate: "2026-12-20",
          d1Databases: { DB: "pet-together-test-db" },
          bindings: {
            TELEGRAM_BOT_TOKEN: "synthetic-test-bot-token",
            TELEGRAM_WEBHOOK_SECRET: "synthetic-test-webhook-secret",
            APP_ENV: "test",
            PLUS_MONTHLY_STARS: "150",
            TEST_MIGRATIONS: migrations
          }
        }
      };
    })
  ],
  test: {
    include: ["tests/**/*.integration.test.ts"],
    setupFiles: ["./tests/apply-migrations.ts"],
    testTimeout: 20000,
    hookTimeout: 20000,
    fileParallelism: false
  }
});
