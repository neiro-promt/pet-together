import { vi } from "vitest";
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

// Install a deny-by-default global fetch before test modules are evaluated.
// Per-test beforeEach hooks re-install this guard after tests that restore globals.
vi.stubGlobal("fetch", vi.fn(async () => new Response(
  JSON.stringify({ ok: false, description: "Outbound network disabled in tests" }),
  { status: 503, headers: { "content-type": "application/json" } }
)));

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
