import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { parse } from "yaml";
import ts from "typescript";

const pathFor = (name) => new URL("../.github/workflows/" + name, import.meta.url);
const sourceFor = (name) => readFileSync(pathFor(name), "utf8");
const parseFor = (name) => {
  const source = sourceFor(name);
  const document = parse(source, { uniqueKeys: true });
  assert.ok(document && typeof document === "object", name + ": YAML root must be a mapping");
  assert.ok(document.on && typeof document.on === "object", name + ": on must be a mapping");
  assert.ok(document.jobs && typeof document.jobs === "object", name + ": jobs must be a mapping");
  return { source, document };
};
const files = {
  api: parseFor("deploy-api.yml"), web: parseFor("deploy-web.yml"),
  audit: parseFor("audit-cloudflare-secrets.yml"), authLog: parseFor("lookup-cloudflare-auth-log.yml"),
  hmac: parseFor("lookup-cloudflare-token-hmac.yml")
};
const deployments = [["API", files.api, "deploy-api"], ["Web", files.web, "deploy-web"]];
const diagnostics = [["audit", files.audit, "audit-production-secrets"], ["auth log", files.authLog, "lookup-auth-log"], ["HMAC lookup", files.hmac, "lookup-token-hmac"]];

function strings(value, path = "$", out = []) {
  if (typeof value === "string") out.push({path,value});
  else if (Array.isArray(value)) value.forEach((v,i) => strings(v,path+"["+i+"]",out));
  else if (value && typeof value === "object") for (const [k,v] of Object.entries(value)) strings(v,path+"."+k,out);
  return out;
}
function refs(document, kind) {
  const re = kind === "secret" ? /\$\{\{\s*secrets\.([A-Z0-9_]+)\s*\}\}/g : /\$\{\{\s*vars\.([A-Z0-9_]+)\s*\}\}/g;
  return strings(document).flatMap(({path,value}) => [...value.matchAll(re)].map(m => ({name:m[1],path})));
}
function getJob(parsed,name,label) {
  const j=parsed.document.jobs?.[name];
  assert.ok(j && typeof j === "object",label+": missing job "+name);
  return j;
}
function manualOnly(parsed,label) {
  assert.deepEqual(Object.keys(parsed.document.on).sort(),["workflow_dispatch"],label+": only workflow_dispatch allowed");
}
function noLegacy(parsed,label) {
  const names=refs(parsed.document,"secret").map(x=>x.name);
  assert.equal(names.includes("CLOUDFLARE_API_TOKEN"),false,label+": legacy token secret forbidden");
  assert.equal(names.includes("CLOUDFLARE_ACCOUNT_ID"),false,label+": legacy account secret forbidden");
}

test("all five Cloudflare workflows parse as YAML 1.2 with structured jobs and permissions",()=>{
  assert.equal(Object.keys(files).length,5);
  for(const [label,p] of Object.entries(files)){
    assert.ok(Object.keys(p.document.jobs).length>0,label+": jobs required");
    const hasExplicitPermissions = (p.document.permissions && typeof p.document.permissions==="object") || Object.values(p.document.jobs).every(j => j.permissions && typeof j.permissions==="object");
    assert.ok(hasExplicitPermissions,label+": explicit workflow or per-job permissions required");
    noLegacy(p,label);
  }
});

test("deployment workflows have exact triggers, main-only guard, production Environment and isolated credentials",()=>{
  for(const [label,p,name] of deployments){
    manualOnly(p,label);
    assert.deepEqual(Object.keys(p.document.jobs),[name]);
    const j=getJob(p,name,label);
    assert.equal(j.if,"github.ref == 'refs/heads/main'");
    assert.equal(j.environment,"production");
    assert.deepEqual(j.permissions,{contents:"read"});
    assert.deepEqual(refs(p.document,"secret").map(x=>x.name),["CF_PRODUCTION_DEPLOY_TOKEN"]);
    assert.deepEqual(refs(p.document,"var").map(x=>x.name),["CF_ACCOUNT_ID"]);
    const actions=j.steps.filter(s=>s.uses==="cloudflare/wrangler-action@v3");
    assert.equal(actions.length,1);
    assert.equal(actions[0].with.apiToken,"${{ secrets.CF_PRODUCTION_DEPLOY_TOKEN }}");
    assert.equal(actions[0].with.accountId,"${{ vars.CF_ACCOUNT_ID }}");
    assert.ok(actions[0].with.command.startsWith("deploy "));
  }
  assert.ok(files.api.source.includes("auth-token-whitespace-hmac-2026-12-20-09"));
});

test("diagnostic workflows are exact manual-only, main-only and read-only across all YAML nodes",()=>{
  for(const [label,p,name] of diagnostics){
    manualOnly(p,label);
    assert.deepEqual(Object.keys(p.document.jobs),[name]);
    const j=getJob(p,name,label);
    assert.equal(j.if,"github.ref == 'refs/heads/main'");
    assert.deepEqual(refs(p.document,"secret").map(x=>x.name),["CF_OBSERVABILITY_READ_TOKEN"]);
    assert.deepEqual(refs(p.document,"var").map(x=>x.name),["CF_ACCOUNT_ID"]);
    const credentialSteps = j.steps.filter(s => s.env && (Object.hasOwn(s.env,"CF_API_TOKEN") || Object.hasOwn(s.env,"CLOUDFLARE_API_TOKEN")));
    assert.equal(credentialSteps.length,1,label+": exactly one credential-bearing step expected");
    const env = credentialSteps[0].env;
    const tokenEnvName = label === "audit" ? "CLOUDFLARE_API_TOKEN" : "CF_API_TOKEN";
    const accountEnvName = label === "audit" ? "CLOUDFLARE_ACCOUNT_ID" : "CF_ACCOUNT_ID";
    assert.equal(env[tokenEnvName], "${{ secrets.CF_OBSERVABILITY_READ_TOKEN }}");
    assert.equal(env[accountEnvName], "${{ vars.CF_ACCOUNT_ID }}");
    assert.equal(p.source.includes("CF_PRODUCTION_DEPLOY_TOKEN"),false);
    noLegacy(p,label);
    const all=strings(p.document).map(x=>x.value).join("\n");
    assert.doesNotMatch(all,/cloudflare\/wrangler-action|\bwrangler\s+(?:deploy|publish)|wrangler versions deploy/i);
    const effectivePermissions = j.permissions ?? p.document.permissions;
    assert.deepEqual(effectivePermissions, label === "audit" ? {contents:"read"} : {}, label+": diagnostic job must not have write permissions");
  }
});

test("Wrangler audit maps only read-only token and account variable",()=>{
  const j=getJob(files.audit,"audit-production-secrets","audit");
  const step=j.steps.find(s=>s.env?.CLOUDFLARE_API_TOKEN!==undefined);
  assert.ok(step);
  assert.equal(step.env.CLOUDFLARE_API_TOKEN,"${{ secrets.CF_OBSERVABILITY_READ_TOKEN }}");
  assert.equal(step.env.CLOUDFLARE_ACCOUNT_ID,"${{ vars.CF_ACCOUNT_ID }}");
  assert.match(step.run,/wrangler@4 secret list/);
  assert.match(step.run,/set -euo pipefail/);
  assert.doesNotMatch(step.run,/wrangler\s+(?:deploy|publish)/i);
});

test("missing read-only credentials fail closed and no legacy fallback exists",()=>{
  for(const [label,p,name] of diagnostics){
    const script=getJob(p,name,label).steps.map(s=>s.run||"").join("\n");
    assert.ok(script.length>0);
    if(label==="audit"){
      assert.match(script,/set -euo pipefail/);
      assert.match(script,/wrangler@4 secret list/);
    }else{
      assert.match(script,/if\s*\(!TOKEN\s*\|\|\s*!ACCOUNT\)/);
      assert.match(script,/process\.exit\(1\)/);
    }
    assert.doesNotMatch(script,/CLOUDFLARE_API_TOKEN\s*\|\||CLOUDFLARE_ACCOUNT_ID\s*\|\|/);
  }
  const simulated=spawnSync("bash",["-c",'set -euo pipefail; [[ -n "$CLOUDFLARE_API_TOKEN" ]]'],{env:{PATH:process.env.PATH},encoding:"utf8"});
  assert.notEqual(simulated.status,0);
  assert.equal((simulated.stdout+simulated.stderr).includes("CF_PRODUCTION_DEPLOY_TOKEN"),false);
});

test("HMAC lookup exposes only original, trim and BOM diagnostic candidates",()=>{
  const source=files.hmac.source;
  const match=source.match(/const tokenFields = \[([\s\S]*?)\];/);
  assert.ok(match);
  const names=[...match[1].matchAll(/'([^']+)'/g)].map(m=>m[1]).filter(x=>x.endsWith("_hmac_match"));
  assert.deepEqual(names,["original_hmac_match","trimmed_hmac_match","bom_stripped_hmac_match"]);
  for(const bad of ["normalized_hmac_match","unicode_whitespace_removed_hmac_match","nfc_hmac_match","percent_decoded_once_hmac_match","percent_decoded_twice_hmac_match","base64_decoded_once_hmac_match","base64_decoded_twice_hmac_match","candidate_stage"]) assert.equal(source.includes(bad),false,bad);
  assert.doesNotMatch(source,/console\.log\([^\n]*(?:TOKEN|initData|receivedHash|calculatedHash)/i);
  assert.doesNotMatch(source,/console\.log\([^\n]*diagnostic\s*\)/i);
});

test("HMAC lookup never passes token or Telegram hash material to console output",()=>{
  const j=getJob(files.hmac,"lookup-token-hmac","HMAC lookup");
  const step=j.steps.find(s=>typeof s.run==="string" && s.run.includes("node --input-type=module <<'NODE'"));
  assert.ok(step,"Node diagnostic script required");
  const match=step.run.match(/node --input-type=module <<'NODE'\n([\s\S]*?)\nNODE/);
  assert.ok(match,"heredoc script must be extractable");
  const script=ts.createSourceFile("lookup-token-hmac.js",match[1],ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
  assert.equal(script.parseDiagnostics.length,0,"lookup script must parse as JavaScript");
  const sensitive=new Set(["TOKEN","initData","receivedHash","calculatedHash","secretKey"]);
  const visit=(node)=>{
    if(ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
       ts.isIdentifier(node.expression.expression) && node.expression.expression.text==="console" &&
       ["log","error","warn","info"].includes(node.expression.name.text)){
      const output=node.arguments.map(arg=>arg.getText(script)).join(" ");
      for(const name of sensitive) assert.equal(new RegExp("\\b"+name+"\\b").test(output),false,"sensitive identifier logged: "+name);
    }
    ts.forEachChild(node,visit);
  };
  visit(script);
  for (const name of ["initData","receivedHash","calculatedHash"]) assert.equal(match[1].includes(name),false,"sensitive value name in lookup script: "+name);
});

test("diagnostic HMAC candidates never control authorization when PR #1 source is present",(t)=>{
  const indexPath=new URL("../src/index.ts",import.meta.url);
  const helperPath=new URL("../src/telegram-token-diagnostics.ts",import.meta.url);
  if(!existsSync(helperPath)){t.skip("PR #3 base has no PR #1 helper; AST boundary check runs after PR #1 is updated onto this test branch.");return;}
  const indexText=readFileSync(indexPath,"utf8"), helperText=readFileSync(helperPath,"utf8");
  const index=ts.createSourceFile("index.ts",indexText,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
  const helper=ts.createSourceFile("telegram-token-diagnostics.ts",helperText,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
  assert.equal(index.parseDiagnostics.length,0); assert.equal(helper.parseDiagnostics.length,0);
  const fn=index.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==="verifyTelegramInitData");
  assert.ok(fn?.body);
  const names=["original_hmac_match","trimmed_hmac_match","bom_stripped_hmac_match","trimmedHmacMatch","bomStrippedHmacMatch"];
  const conditions=[];
  const visit=n=>{if(ts.isIfStatement(n))conditions.push(n.expression);if(ts.isConditionalExpression(n))conditions.push(n.condition);if(ts.isSwitchStatement(n))conditions.push(n.expression);ts.forEachChild(n,visit);};
  visit(fn.body);
  for(const c of conditions)for(const name of names)assert.equal(c.getText(index).includes(name),false,"auth condition references "+name);
  assert.match(helperText,/originalHmacMatch:\s*boolean/);
  assert.match(helperText,/originalHmacMatch,\s*trimmedHmacMatch,\s*bomStrippedHmacMatch/);
  assert.doesNotMatch(helperText,/return\s*\{[^}]*user\s*:/s);
});
