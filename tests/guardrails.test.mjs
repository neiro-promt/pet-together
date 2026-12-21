import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
const schema = readFileSync(new URL("../migrations/0001_initial.sql", import.meta.url), "utf8");
const membershipMigration = readFileSync(new URL("../migrations/0007_one_pair_per_user.sql", import.meta.url), "utf8");

function section(start, end) {
  const a = source.indexOf(start);
  assert.notEqual(a, -1, `missing route marker: ${start}`);
  const b = source.indexOf(end, a + start.length);
  assert.notEqual(b, -1, `missing end marker: ${end}`);
  return source.slice(a, b);
}

test("webhook rejects requests without Telegram's secret token before parsing JSON", () => {
  const webhook = section("async function handleTelegramWebhook", "export default");
  assert.ok(webhook.indexOf("if (!configuredSecret || suppliedSecret !== configuredSecret)") <
    webhook.indexOf("const reader = request.body.getReader()"));
});

test("only group and supergroup messages can reach activity processing", () => {
  assert.match(source, /message\.chat\.type !== "group" && message\.chat\.type !== "supergroup"/);
});

test("daily pair caps remain 1000 Free and 1500 Plus messages", () => {
  assert.match(source, /THEN 1500\s+ELSE 1000/);
  assert.match(source, /counted_messages, 0\) < CASE/);
});

test("one point is awarded on every tenth counted message", () => {
  assert.match(source, /counted_messages, 0\) % 10 = 9 THEN 1 ELSE 0/);
});

test("activity processing has update and message replay barriers", () => {
  assert.match(schema, /UNIQUE \(telegram_chat_id, telegram_message_id\)/);
  assert.match(source, /INSERT OR IGNORE INTO telegram_update_receipts/);
  assert.match(source, /source_update_id/);
});

test("quest rewards are claimed through a server-side single-use route", () => {
  const claim = section('url.pathname === "/api/pair/quests/claim"', 'url.pathname === "/api/pair/quests"');
  assert.match(claim, /claimed_at IS NULL/);
  assert.match(claim, /INSERT OR IGNORE INTO pair_inventory/);
  assert.match(claim, /quest_not_completed_or_already_claimed/);
  assert.match(source, /INSERT INTO pair_quest_progress/);
});

test("progress response does not disclose species before hatch", () => {
  const progress = section('url.pathname === "/api/pair/progress"', 'url.pathname === "/api/pair/pet/reveal"');
  assert.doesNotMatch(progress, /species_key/);
  const reveal = section('url.pathname === "/api/pair/pet/reveal"', 'url.pathname === "/api/pair/egg-selection"');
  assert.match(reveal, /pet\.total_points < 3000/);
  assert.match(reveal, /species_key: pet\.species_key/);
});

test("egg confirmation requires the other member and creates only one pet", () => {
  const confirm = section('url.pathname === "/api/pair/egg-selection/confirm"', 'url.pathname === "/api/pair/egg-selection/cancel"');
  assert.match(confirm, /proposed_by_user_id === user\.id/);
  assert.match(confirm, /proposed_by_user_id <> \?/);
  assert.match(confirm, /NOT EXISTS \(SELECT 1 FROM pets WHERE pair_id = \?\)/);
  assert.match(schema, /pair_id TEXT NOT NULL UNIQUE REFERENCES pairs/);
});

test("each Telegram account can belong to only one pair", () => {
  assert.match(membershipMigration, /CREATE UNIQUE INDEX[\s\S]*ON pair_members\(telegram_user_id\)/);
});

test("message content is not persisted in the activity schema", () => {
  const activityStart = schema.indexOf("CREATE TABLE IF NOT EXISTS activity_events");
  const activityEnd = schema.indexOf("CREATE INDEX IF NOT EXISTS idx_activity_pair_day", activityStart);
  assert.notEqual(activityStart, -1, "activity_events table must exist in the initial migration");
  assert.notEqual(activityEnd, -1, "activity_events index marker must exist in the initial migration");
  const activityTable = schema.slice(activityStart, activityEnd);
  assert.doesNotMatch(activityTable, /message_text|message_body|caption|content TEXT/i);
});

test("Plus pre-checkout approval is persisted and required for revoked-invoice reconciliation", () => {
  const preCheckout = section("async function handlePreCheckout", "async function handleSuccessfulPlusPayment");
  assert.match(preCheckout, /SET precheckout_approved_at = COALESCE/);
  assert.match(preCheckout, /status = 'pending' AND expires_at > \?/);
  const successfulPayment = section("async function handleSuccessfulPlusPayment", "async function handleSubscriptionStateUpdate");
  assert.match(successfulPayment, /i\.status = 'revoked' AND \(/);
  assert.match(successfulPayment, /i\.precheckout_approved_at IS NOT NULL/);
  assert.match(successfulPayment, /FROM payment_transactions p WHERE p\.invoice_payload_hash = i\.invoice_payload_hash/);
  assert.match(successfulPayment, /status = 'paid'/);
  assert.match(successfulPayment, /charge_already_refunded/);
  assert.match(successfulPayment, /invoice_payload_hash FROM payment_transactions WHERE telegram_payment_charge_id = pair_subscriptions\.subscription_charge_id/);
  assert.match(successfulPayment, /excluded\.subscription_charge_id/);
});

test("approved Plus invoices stay locked during payment and expire safely after 24 hours", () => {
  const invoiceRoute = section('url.pathname === "/api/pair/plus/invoice"', 'url.pathname === "/api/pair/plus/invoice/revoke"');
  assert.match(invoiceRoute, /24 \* 60 \* 60 \* 1000/);
  assert.match(invoiceRoute, /precheckout_approved_at = NULL/);
  assert.match(invoiceRoute, /precheckout_approved_at IS NOT NULL/);
  assert.match(invoiceRoute, /status = 'active' AND NOT EXISTS/);
});

test("Telegram active subscription updates require a currently paid entitlement", () => {
  const stateUpdate = section("async function handleSubscriptionStateUpdate", "async function handleRefundedPayment");
  assert.match(stateUpdate, /t\.status = 'paid'/);
  assert.match(stateUpdate, /s\.tier_key = 'plus' AND s\.status = 'active' AND s\.expires_at > \?/);
});

test("refunds arriving before payment create a charge tombstone", () => {
  const refund = section("async function handleRefundedPayment", "async function handleTelegramWebhook");
  assert.match(refund, /INSERT OR IGNORE INTO payment_transactions/);
  assert.match(refund, /'refunded', 0, NULL/);
  assert.match(refund, /status IN \('paid','pending'\)/);
  assert.match(refund, /preemptive: !existing/);
});

test("refunds release only the currently entitled Plus invoice", () => {
  const refund = section("async function handleRefundedPayment", "async function handleTelegramWebhook");
  assert.match(refund, /UPDATE plus_invoice_intents/);
  assert.match(refund, /s\.provider_charge_id <> \?/);
  assert.match(refund, /s\.expires_at > \?/);
  assert.match(refund, /existing\.invoice_payload_hash !== payloadHash/);
  assert.match(refund, /recorded\?\.status !== "refunded"/);
});

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const publicHtml = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const diagnosticWorkflow = readFileSync(new URL("../.github/workflows/diagnostic-tests.yml", import.meta.url), "utf8");
test("auth diagnostics do not expose token candidate or token-shape oracle fields", () => {
  assert.doesNotMatch(source, /inspectTelegramTokenWhitespaceHmac|token_whitespace_hmac|trimmed_hmac_match|bom_stripped_hmac_match/);
  assert.match(source, /hmac_check_stage/);
  assert.match(source, /ed25519_check_stage/);
});
test("diagnostic workflow always typechecks the Worker source", () => {
  assert.match(diagnosticWorkflow, /name: Typecheck Worker source and imported modules\s+run: npx tsc/);
  assert.doesNotMatch(diagnosticWorkflow, /hashFiles\(['"]src\/telegram-token-diagnostics\.ts/);
});
test("Mini App API CORS preflight allows the Telegram initData header before auth", () => {
  const optionsIndex = source.indexOf('if (request.method === "OPTIONS")');
  const authIndex = source.indexOf('if (url.pathname.startsWith("/api/"))', optionsIndex);
  assert.ok(optionsIndex >= 0 && authIndex > optionsIndex);
  assert.match(source, /access-control-allow-headers": "content-type, x-telegram-init-data"/);
  assert.match(html, /https:\/\/telegram\.org\/js\/telegram-web-app\.js/);
});
test("Mini App forwards raw Telegram initData unchanged to the Worker auth header", () => {
  assert.equal(html, publicHtml);
  assert.match(html, /const getInitData=\(\)=>window\.Telegram\?\.WebApp\?\.initData\|\|""/);
  assert.match(html, /"X-Telegram-Init-Data":initData/);
  assert.match(source, /request\.headers\.get\("X-Telegram-Init-Data"\)/);
  assert.match(source, /verifyTelegramInitData\(initData, env\.TELEGRAM_BOT_TOKEN, env\.TELEGRAM_BOT_ID \|\| ""\)/);
});

test("Mini App layout accounts for Telegram safe areas and narrow screens", () => {
  assert.match(html, /name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"/);
  assert.match(html, /min-height:100dvh/);
  assert.match(html, /env\(safe-area-inset-top\)/);
  assert.match(html, /env\(safe-area-inset-bottom\)/);
  assert.match(html, /@media\(max-width:360px\)/);
  assert.match(html, /overflow-x:hidden/);
});


const evolutionSprites = readFileSync(new URL("../assets/creatures/evolution-sprites.svg", import.meta.url), "utf8");
const wardrobeSprites = readFileSync(new URL("../assets/wardrobe/wardrobe-sprites.svg", import.meta.url), "utf8");
const roomSession = readFileSync(new URL("../src/social-room-session.ts", import.meta.url), "utf8");
const wrangler = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");

test("all inline Mini App scripts parse without syntax errors", () => {
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
    .map(match => match[1].trim())
    .filter(Boolean);
  assert.ok(scripts.length > 0, "expected at least one inline script");
  for (const [index, script] of scripts.entries()) {
    assert.doesNotThrow(() => new Function(script), `inline script ${index + 1} must parse`);
  }
});

test("evolution sprite sheet contains all 60 designs for six visual forms", () => {
  const groups = [...evolutionSprites.matchAll(/<g\s+transform="translate\(\d+ (?:0|32|64|96|128|160)\)"[^>]*>/g)];
  assert.equal(groups.length, 60);
  assert.match(evolutionSprites, /viewBox="0 0 320 192"/);
});

test("Mini App maps all ten new species keys and six visual stages", () => {
  for (const key of ["foxling","owlcat","mossbun","shadowwolf","deerling","drakepup","raccoonix","axolup","penguinny","turtlizard"]) assert.ok(html.includes(key));
  assert.match(html, /function visualEvolutionRow/);
  assert.match(html, /background-size:1000% 600%/);
});

test("wardrobe atlas contains independent pixel-art layers for clothing and accessories", () => {
  assert.equal([...wardrobeSprites.matchAll(/<g transform="translate\(\d+ 0\)">/g)].length, 12);
  assert.match(wardrobeSprites, /viewBox="0 0 384 32"/);
  for (const id of ["acc_red_tee","acc_blue_jeans","acc_white_sneakers","acc_navy_cap","acc_round_glasses","acc_headphones","acc_travel_pack","acc_sky_wings"]) {
    assert.ok(html.includes(id), "Mini App should know wardrobe item " + id);
  }
  assert.match(html, /wardrobe-sprites\.svg/);
  assert.match(html, /function paintWardrobe/);
});

test("social realtime rooms use signed tickets and hibernatable WebSocket state", () => {
  assert.match(roomSession, /acceptWebSocket\(server/);
  assert.match(roomSession, /serializeAttachment/);
  assert.match(roomSession, /getWebSockets/);
  assert.match(roomSession, /message_too_large/);
  assert.match(roomSession, /rate_limited/);
  assert.match(roomSession, /currentGlobalRate/);
  assert.match(roomSession, /samePetSockets\.length >= 2/);
  assert.match(roomSession, /Invalid or expired room ticket/);
  assert.doesNotMatch(roomSession, /server\.accept\(/);
  assert.match(source, /createSocialRoomTicket/);
  assert.match(source, /ROOM_SESSION_SECRET/);
  assert.match(source, /room_ticket_already_used_or_expired/);
  assert.match(source, /social_room_session_tickets/);
  assert.match(wrangler, /class_name = "SocialRoomSession"/);
  assert.match(wrangler, /new_sqlite_classes = \["SocialRoomSession"\]/);
});

test("social moderation and gifting use mobile-safe dialogs with explicit gift confirmation", () => {
  assert.match(html, /<dialog class="app-dialog" id="appDialog"/);
  assert.match(html, /async function showAppDialog/);
  assert.doesNotMatch(html, /\bprompt\s*\(/);
  assert.match(html, /dialog\.returnValue=""/);
  assert.match(html, /Отправить подарок\?/);
  assert.match(html, /confirmText:"Отправить подарок"/);
});

test("social dashboard controls are present in the Mini App", () => {
  for (const id of ["socialHandle","socialDisplayName","socialFriends","socialRooms","socialParties","socialClubs","socialRoomStage","leaveSocialRoom"]) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.match(html, /new WebSocket\(session\.websocket_url\)/);
  assert.match(html, /socialRoomReconnectAttempts/);
});

test("every directly referenced Mini App DOM id exists in the HTML", () => {
  const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map(match => match[1]));
  const references = [...html.matchAll(/\$\("([^"]+)"\)/g)].map(match => match[1]);
  const missing = [...new Set(references.filter(id => !ids.has(id)))];
  assert.deepEqual(missing, []);
});
