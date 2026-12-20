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
          compatibilityDate: "2026-12-19",
          d1Databases: { DB: "pet-together-test-db" },
          durableObjects: { SOCIAL_ROOMS: "SocialRoomSession" },
          bindings: {
            TELEGRAM_BOT_TOKEN: "synthetic-test-bot-token",
            TELEGRAM_WEBHOOK_SECRET: "synthetic-test-webhook-secret",
            APP_ENV: "test",
            PLUS_MONTHLY_STARS: "200",
            ROOM_SESSION_SECRET: "synthetic-room-session-secret-with-at-least-32-bytes",
            MODERATION_API_TOKEN: "synthetic-moderation-token-at-least-32-bytes",
            OWNER_TELEGRAM_ID: "7990000999",
            TELEGRAM_BOT_USERNAME: "pet_together_test_bot",
            TELEGRAM_BOT_ID: "123456789",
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
