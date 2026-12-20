import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const workflow = (name) =>
  readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8");

const deployApi = workflow("deploy-api.yml");
const deployWeb = workflow("deploy-web.yml");
const audit = workflow("audit-cloudflare-secrets.yml");
const authLog = workflow("lookup-cloudflare-auth-log.yml");
const tokenHmac = workflow("lookup-cloudflare-token-hmac.yml");

function jobBlock(source, jobName) {
  const marker = `  ${jobName}:\n`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `missing job ${jobName}`);
  const rest = source.slice(start + marker.length);
  const nextJob = rest.search(/^  [a-zA-Z0-9_-]+:\s*$/m);
  return nextJob === -1 ? rest : rest.slice(0, nextJob);
}

function assertNoLegacyCredentialReferences(source, label) {
  assert.doesNotMatch(source, /secrets\.CLOUDFLARE_API_TOKEN/, `${label}: legacy API token secret reference`);
  assert.doesNotMatch(source, /secrets\.CLOUDFLARE_ACCOUNT_ID/, `${label}: legacy account ID secret reference`);
}

test("deployment workflows are manual-only and protected by main + production Environment", () => {
  for (const [label, source, jobName] of [
    ["API", deployApi, "deploy-api"],
    ["Web", deployWeb, "deploy-web"],
  ]) {
    const triggerSection = source.split("\nconcurrency:")[0];
    assert.match(triggerSection, /workflow_dispatch:/, `${label}: workflow_dispatch required`);
    assert.doesNotMatch(triggerSection, /^\s+push:/m, `${label}: push trigger is forbidden`);
    assert.doesNotMatch(triggerSection, /^\s+pull_request:/m, `${label}: pull_request trigger is forbidden`);

    const job = jobBlock(source, jobName);
    assert.match(job, /if: github\.ref == 'refs\/heads\/main'/);
    assert.match(job, /environment: production/);
    assert.match(job, /secrets\.CF_PRODUCTION_DEPLOY_TOKEN/);
    assert.match(job, /vars\.CF_ACCOUNT_ID/);
    assert.doesNotMatch(job, /CF_OBSERVABILITY_READ_TOKEN/);
    assertNoLegacyCredentialReferences(job, label);

    // GitHub evaluates the job-level condition before allocating a runner or exposing Environment secrets.
    assert.ok(job.indexOf("if: github.ref == 'refs/heads/main'") < job.indexOf("steps:"));
  }

  assert.match(deployApi, /auth-token-whitespace-hmac-2026-12-20-09/);
  assert.match(deployApi, /Run independent Telegram HMAC reference validator/);
  assert.match(deployApi, /Verify the production Worker token belongs to @RinumiBot/);
  assert.match(deployApi, /Verify the deployed production API revision/);
  assert.match(deployWeb, /Verify the deployed diagnostic frontend/);
});

test("read-only Cloudflare workflows receive only the observability token", () => {
  for (const [label, source, jobName] of [
    ["secret audit", audit, "audit-production-secrets"],
    ["auth log lookup", authLog, "lookup-auth-log"],
    ["token HMAC lookup", tokenHmac, "lookup-token-hmac"],
  ]) {
    const triggerSection = source.split("\npermissions:")[0];
    assert.match(triggerSection, /workflow_dispatch:/, `${label}: explicit manual trigger required`);
    assert.doesNotMatch(triggerSection, /^\s+push:/m, `${label}: diagnostic lookups must not run automatically on push`);
    const job = jobBlock(source, jobName);
    assert.match(job, /if: github\.ref == 'refs\/heads\/main'/, `${label}: main-only guard required`);
    assert.match(job, /CF_OBSERVABILITY_READ_TOKEN/, `${label}: read-only token required`);
    assert.match(job, /vars\.CF_ACCOUNT_ID/, `${label}: account variable required`);
    assert.doesNotMatch(job, /CF_PRODUCTION_DEPLOY_TOKEN/, `${label}: deployment token must not be exposed`);
    assertNoLegacyCredentialReferences(job, label);
    assert.doesNotMatch(job, /cloudflare\/wrangler-action|wrangler deploy|wrangler versions deploy|wrangler publish/i);
  }

  assert.match(audit, /wrangler@4 secret list/);
  assert.match(authLog, /workers\/observability\/telemetry\/keys/);
  assert.match(authLog, /workers\/observability\/telemetry\/query/);
  assert.match(tokenHmac, /workers\/observability\/telemetry\/keys/);
  assert.match(tokenHmac, /workers\/observability\/telemetry\/query/);
});

test("token HMAC lookup keeps only original, trim and BOM diagnostic candidates", () => {
  const match = tokenHmac.match(/const tokenFields = \[([\s\S]*?)\];/);
  assert.ok(match, "tokenFields allow-list must exist");
  const fields = [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1]);
  assert.deepEqual(fields.filter((name) => name.endsWith("_hmac_match")), [
    "original_hmac_match",
    "trimmed_hmac_match",
    "bom_stripped_hmac_match",
  ]);

  for (const forbidden of [
    "normalized_hmac_match",
    "unicode_whitespace_removed_hmac_match",
    "nfc_hmac_match",
    "percent_decoded_once_hmac_match",
    "percent_decoded_twice_hmac_match",
    "base64_decoded_once_hmac_match",
    "base64_decoded_twice_hmac_match",
    "candidate_stage",
  ]) {
    assert.equal(tokenHmac.includes(forbidden), false, `forbidden diagnostic candidate: ${forbidden}`);
  }

  assert.doesNotMatch(tokenHmac, /initData|init_data|TELEGRAM_BOT_TOKEN|secret_key|received_hash|calculated_hash/);
  assert.match(tokenHmac, /if: github\.ref == 'refs\/heads\/main'/);
  assert.doesNotMatch(tokenHmac.split("\npermissions:")[0], /^\s+push:/m);
});

test("diagnostic workflows cannot deploy or publish Workers", () => {
  for (const [label, source] of [
    ["secret audit", audit],
    ["auth log lookup", authLog],
    ["token HMAC lookup", tokenHmac],
  ]) {
    assert.doesNotMatch(source, /cloudflare\/wrangler-action|wrangler deploy|wrangler versions deploy|wrangler publish/i, label);
    assert.doesNotMatch(source, /CF_PRODUCTION_DEPLOY_TOKEN/, label);
  }
});
