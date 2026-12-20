import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { parse } from "yaml";

const workflow = (name) => parse(readFileSync(new URL("../.github/workflows/" + name, import.meta.url), "utf8"));
const jobs = [
  { file: "lookup-cloudflare-auth-log.yml", job: "lookup-auth-log", step: "Query Cloudflare Workers Observability (read-only)", token: "CF_API_TOKEN", account: "CF_ACCOUNT_ID" },
  { file: "lookup-cloudflare-token-hmac.yml", job: "lookup-token-hmac", step: "Query Cloudflare Workers Observability (read-only)", token: "CF_API_TOKEN", account: "CF_ACCOUNT_ID", requestId: "00000000-0000-4000-8000-000000000000" },
  { file: "audit-cloudflare-secrets.yml", job: "audit-production-secrets", step: "List production secret binding names only", token: "CLOUDFLARE_API_TOKEN", account: "CLOUDFLARE_ACCOUNT_ID" }
];

function getRun(spec) {
  const document = workflow(spec.file);
  const job = document.jobs?.[spec.job];
  assert.ok(job, spec.file + ": expected job is missing");
  const step = job.steps?.find(item => item.name === spec.step);
  assert.ok(step && typeof step.run === "string", spec.file + ": expected run step is missing");
  return step.run;
}

function makeSandbox() {
  const root = mkdtempSync(join(tmpdir(), "rinumi-credential-guard-"));
  const shim = join(root, "bin");
  const marker = join(root, "external-call.marker");
  const preload = join(root, "block-network.mjs");
  const npx = join(shim, "npx");
  const { mkdirSync } = awaitlessFs();
  mkdirSync(shim);
  writeFileSync(preload, `import { writeFileSync } from "node:fs";
globalThis.fetch = async () => {
  writeFileSync(process.env.EXTERNAL_CALL_MARKER, "fetch was attempted");
  throw new Error("network disabled by test harness");
};
`);
  writeFileSync(npx, `#!/bin/sh
printf '%s' "npx was attempted" > "$EXTERNAL_CALL_MARKER"
exit 86
`);
  const { chmodSync } = awaitlessFs();
  chmodSync(npx, 0o755);
  return { root, shim, marker, preload };
}

function awaitlessFs() {
  return requireFs;
}
import * as requireFs from "node:fs";

test("all read-only Cloudflare diagnostic scripts fail closed when either credential is absent, without network or Wrangler", () => {
  for (const spec of jobs) {
    const script = getRun(spec);
    for (const missing of ["both", "token", "account"]) {
      const box = makeSandbox();
      try {
        const env = {
          PATH: box.shim + ":" + process.env.PATH,
          HOME: box.root,
          EXTERNAL_CALL_MARKER: box.marker,
          NODE_OPTIONS: "--import=" + pathToFileURL(box.preload).href
        };
        if (missing === "token") env[spec.account] = "synthetic-account-id";
        if (missing === "account") env[spec.token] = "synthetic-read-only-token";
        if (spec.requestId) env.TARGET_ID = spec.requestId;
        const result = spawnSync("bash", ["--noprofile", "--norc", "-e", "-o", "pipefail", "-c", script], {
          cwd: box.root, env, encoding: "utf8", timeout: 5000
        });
        assert.notEqual(result.error, undefined, spec.file + " " + missing + ": execution should complete within timeout");
        assert.equal(result.error, undefined, spec.file + " " + missing + ": harness execution failed");
        assert.notEqual(result.status, 0, spec.file + " " + missing + ": missing credentials must fail closed");
        assert.equal(existsSync(box.marker), false, spec.file + " " + missing + ": external command or network was attempted");
        const output = (result.stdout || "") + (result.stderr || "");
        assert.doesNotMatch(output, /synthetic-(?:account-id|read-only-token)/, spec.file + " " + missing + ": credential value leaked");
      } finally {
        rmSync(box.root, { recursive: true, force: true });
      }
    }
  }
});
