import { inspectTelegramTokenCandidates } from "./telegram-token-diagnostics";
export { SocialRoomSession } from "./social-room-session";
const WARDROBE_ITEM_SLOTS: Record<string, string> = {
  acc_star_crown: "head",
  acc_navy_cap: "head",
  acc_scarf_sky: "neck",
  acc_red_tee: "body",
  acc_blue_jeans: "legs",
  acc_white_sneakers: "feet",
  acc_travel_pack: "back",
  acc_sky_wings: "back",
  acc_round_glasses: "face",
  acc_headphones: "ears",
  fx_fireflies: "effect"
};

interface Env {
  DB: D1Database;
  TELEGRAM_BOT_TOKEN: string;
  APP_ENV?: string;
  PLUS_MONTHLY_STARS?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  ROOM_SESSION_SECRET?: string;
  MODERATION_API_TOKEN?: string;
  OWNER_TELEGRAM_ID?: string;
  TELEGRAM_BOT_USERNAME?: string;
  TELEGRAM_BOT_ID?: string;
  SOCIAL_ROOMS: DurableObjectNamespace;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*" }
  });

type BoundedJsonResult =
  | { ok: true; value: any }
  | { ok: false; status: 400 | 413; error: "invalid_json" | "request_body_too_large" };

async function readBoundedJson(request: Request, maxBytes = 8192): Promise<BoundedJsonResult> {
  const declaredLength = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return { ok: false, status: 413, error: "request_body_too_large" };
  }
  if (!request.body) return { ok: false, status: 400, error: "invalid_json" };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      totalBytes += part.value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return { ok: false, status: 413, error: "request_body_too_large" };
      }
      chunks.push(part.value);
    }
  } catch {
    return { ok: false, status: 400, error: "invalid_json" };
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { ok: false, status: 400, error: "invalid_json" };
  }
}

function hex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, "0")).join("");
}

async function hmac(key: ArrayBuffer | string, message: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    typeof key === "string" ? new TextEncoder().encode(key) : key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(message));
}

const WORKER_REVISION = "auth-hmac-signature-countercheck-2026-12-20-03";

type TelegramAuthDiagnostics = {
  worker_revision: string; request_id: string; init_data_present: boolean; init_data_bytes: number;
  parameter_count: number; field_names: string[]; duplicate_field_names: string[];
  has_hash: boolean; hash_length: number; hash_is_hex: boolean; has_signature: boolean;
  has_user: boolean; has_auth_date: boolean; has_query_id: boolean;
  data_check_string_bytes: number | null; hmac_calculated: boolean; hash_match: boolean | null;
  auth_date_age_seconds: number | null; bot_token_configured: boolean; telegram_bot_id_configured: boolean;
  ed25519_signature_valid: boolean | null; ed25519_check_stage: string;
  token_diagnostics: TelegramTokenDiagnostics | null; failure_stage: string;
};
type TelegramTokenDiagnostics = {
  token_has_bom_prefix: boolean;
  token_has_bom_anywhere: boolean;
  token_has_leading_whitespace: boolean;
  token_has_trailing_whitespace: boolean;
  token_has_cr: boolean;
  token_has_lf: boolean;
  token_has_tab: boolean;
  token_has_unicode_whitespace: boolean;
  token_has_non_ascii: boolean;
  original_utf8_bytes: number;
  original_code_points: number;
  normalized_utf8_bytes: number;
  normalized_code_points: number;
  original_hmac_match: boolean;
  normalized_hmac_match: boolean | null;
  trimmed_hmac_match: boolean | null;
  bom_stripped_hmac_match: boolean | null;
  unicode_whitespace_removed_hmac_match: boolean | null;
  nfc_hmac_match: boolean | null;
  percent_decoded_once_hmac_match: boolean | null;
  percent_decoded_twice_hmac_match: boolean | null;
  base64_decoded_once_hmac_match: boolean | null;
  base64_decoded_twice_hmac_match: boolean | null;
  candidate_stage: "original_token_matches" | "transformed_candidate_matches" | "no_candidate_matches";
};
type TelegramAuthResult = { user: { id: string } | null; reason: string; diagnostics: TelegramAuthDiagnostics };

const TELEGRAM_PRODUCTION_ED25519_PUBLIC_KEY = "e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d";

function decodeBase64Url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
    const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
    return Uint8Array.from(binary, char => char.charCodeAt(0));
  } catch { return null; }
}

async function verifyTelegramEd25519(params: URLSearchParams, botId: string): Promise<{ valid: boolean | null; stage: string }> {
  const signature = decodeBase64Url(params.get("signature") || "");
  if (!signature) return { valid: null, stage: "signature_missing_or_malformed" };
  if (!/^[0-9]+$/.test(botId)) return { valid: null, stage: "bot_id_not_configured" };
  try {
    const publicKeyBytes = Uint8Array.from(TELEGRAM_PRODUCTION_ED25519_PUBLIC_KEY.match(/.{2}/g) || [], byte => parseInt(byte, 16));
    const fields = [...params.entries()]
      .filter(([key]) => key !== "hash" && key !== "signature")
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, value]) => key + "=" + value)
      .join("\n");
    const dataCheckString = botId + ":WebAppData\n" + fields;
    let publicKey: CryptoKey;
    try {
      publicKey = await crypto.subtle.importKey("raw", publicKeyBytes, { name: "Ed25519" }, false, ["verify"]);
    } catch {
      return { valid: null, stage: "verification_unavailable" };
    }
    try {
      const valid = await crypto.subtle.verify({ name: "Ed25519" }, publicKey, signature, new TextEncoder().encode(dataCheckString));
      return { valid, stage: valid ? "verified" : "signature_invalid_for_configured_bot" };
    } catch {
      return { valid: false, stage: "signature_invalid_for_configured_bot" };
    }
  } catch {
    return { valid: null, stage: "verification_unavailable" };
  }
}

async function verifyTelegramInitData(initData: string, botToken: string, botId: string): Promise<TelegramAuthResult> {
  const requestId = crypto.randomUUID();
  const params = new URLSearchParams(initData);
  const entries = [...params.entries()];
  const counts = new Map<string, number>();
  for (const [key] of entries) counts.set(key, (counts.get(key) || 0) + 1);
  const fieldNames = [...new Set(entries.map(([key]) => key))].filter(key => /^[a-zA-Z0-9_]{1,40}$/.test(key)).sort();
  const duplicateFieldNames = [...counts.entries()].filter(([, count]) => count > 1).map(([key]) => key).filter(key => /^[a-zA-Z0-9_]{1,40}$/.test(key)).sort();
  const receivedHash = params.get("hash") || "";
  const authDateRaw = params.get("auth_date") || "";
  const authDate = /^[0-9]+$/.test(authDateRaw) ? Number(authDateRaw) : null;
  const now = Math.floor(Date.now() / 1000);
  const diagnostics: TelegramAuthDiagnostics = {
    worker_revision: WORKER_REVISION, request_id: requestId,
    init_data_present: initData.length > 0, init_data_bytes: new TextEncoder().encode(initData).byteLength,
    raw_plus_count: (initData.match(/\+/g) || []).length,
    raw_percent_escape_count: (initData.match(/%[0-9a-fA-F]{2}/g) || []).length,
    raw_space_count: (initData.match(/ /g) || []).length,
    url_params_roundtrip_changed: params.toString() !== initData,
    parameter_count: entries.length, field_names: fieldNames, duplicate_field_names: duplicateFieldNames,
    has_hash: Boolean(receivedHash), hash_length: receivedHash.length,
    hash_is_hex: /^[a-fA-F0-9]{64}$/.test(receivedHash), has_signature: params.has("signature"),
    has_user: params.has("user"), has_auth_date: Boolean(authDateRaw), has_query_id: params.has("query_id"),
    data_check_string_bytes: null, hmac_calculated: false, hash_match: null,
    auth_date_age_seconds: authDate === null ? null : now - authDate,
    bot_token_configured: Boolean(botToken), telegram_bot_id_configured: Boolean(botId),
    ed25519_signature_valid: null, ed25519_check_stage: "not_checked",
    token_diagnostics: null, failure_stage: "input"
  };
  const fail = (reason: string): TelegramAuthResult => {
    diagnostics.failure_stage = reason;
    return { user: null, reason, diagnostics };
  };
  if (!initData) return fail("missing_init_data");
  if (!botToken) return fail("missing_bot_token");
  if (!receivedHash) return fail("missing_hash");
  if (!authDateRaw || authDate === null) return fail("invalid_auth_date");
  if (authDate > now + 60) return fail("auth_date_in_future");
  if (now - authDate > 86400) return fail("auth_data_expired");

  const ed25519 = await verifyTelegramEd25519(params, botId);
  diagnostics.ed25519_signature_valid = ed25519.valid;
  diagnostics.ed25519_check_stage = ed25519.stage;

  // Keep the existing Telegram bot-token HMAC behavior unchanged during diagnosis.
  params.delete("hash");
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => key + "=" + value)
    .join("\n");
  diagnostics.data_check_string_bytes = new TextEncoder().encode(dataCheckString).byteLength;
  const secretKey = await hmac("WebAppData", botToken);
  const calculatedHash = hex(await hmac(secretKey, dataCheckString));
  diagnostics.hmac_calculated = true;
  if (calculatedHash.length !== receivedHash.length) {
    diagnostics.failure_stage = "hash_length_mismatch"; diagnostics.hash_match = false;
    return { user: null, reason: "hash_length_mismatch", diagnostics };
  }
  const a = new TextEncoder().encode(calculatedHash);
  const b = new TextEncoder().encode(receivedHash);
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a[i] ^ b[i];
  diagnostics.hash_match = mismatch === 0;
  // All candidate checks below use the exact same Telegram data_check_string,
  // including signature. They are diagnostic-only and never authorize requests.
  diagnostics.token_diagnostics = await inspectTelegramTokenCandidates(
    botToken, dataCheckString, receivedHash, diagnostics.hash_match
  );
  if (mismatch !== 0) {
    diagnostics.failure_stage = "hash_mismatch";
    return { user: null, reason: "hash_mismatch", diagnostics };
  }
  try {
    const user = JSON.parse(params.get("user") || "null");
    if (!user || (typeof user.id !== "number" && typeof user.id !== "string")) return fail("missing_user");
    diagnostics.failure_stage = "ok";
    return { user: { id: String(user.id) }, reason: "ok", diagnostics };
  } catch { return fail("invalid_user"); }
}

async function authenticate(request: Request, env: Env): Promise<TelegramAuthResult> {
  const initData = request.headers.get("X-Telegram-Init-Data") || "";
  return verifyTelegramInitData(initData, env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_BOT_ID || "");
}

async function enforceAuthenticatedApiRateLimit(
  env: Env,
  telegramUserId: string,
  method: string
): Promise<{ allowed: boolean; retryAfterSeconds: number; requestCount: number }> {
  const now = Date.now();
  const windowStart = Math.floor(now / 60000) * 60000;
  const isRead = method === "GET";
  const limit = isRead ? 120 : 60;
  const bucket = isRead ? "read" : "write";
  const scopeKey = `${bucket}:${telegramUserId}`;
  const result = await env.DB.prepare(
    `INSERT INTO api_rate_limits (scope_key, window_start, request_count, expires_at)
     VALUES (?, ?, 1, ?)
     ON CONFLICT(scope_key) DO UPDATE SET
       request_count = CASE
         WHEN api_rate_limits.window_start = excluded.window_start
           THEN api_rate_limits.request_count + 1
         ELSE 1
       END,
       window_start = excluded.window_start,
       expires_at = excluded.expires_at
     RETURNING request_count`
  ).bind(scopeKey, windowStart, windowStart + 120000)
    .first<{request_count:number}>();
  const requestCount = Number(result?.request_count || 0);

  // Opportunistically prune expired buckets when a user's new window starts.
  if (requestCount === 1) {
    await env.DB.prepare("DELETE FROM api_rate_limits WHERE expires_at <= ?").bind(now).run();
  }

  return {
    allowed: requestCount <= limit,
    retryAfterSeconds: Math.max(1, Math.ceil((windowStart + 60000 - now) / 1000)),
    requestCount
  };
}

async function pairReadyForEggSelection(env: Env, pairId: string): Promise<boolean> {
  const pair = await env.DB.prepare(
    `SELECT p.status, p.telegram_chat_id,
       (SELECT COUNT(*) FROM member_privacy_consents c
        WHERE c.pair_id = p.id AND c.consent_version = 'activity-v1' AND c.revoked_at IS NULL) AS consent_count
     FROM pairs p WHERE p.id = ?`
  ).bind(pairId).first<{status:string;telegram_chat_id:string|null;consent_count:number}>();
  return pair?.status === "active" && Boolean(pair.telegram_chat_id) && Number(pair.consent_count) === 2;
}

async function replyWithMiniApp(env: Env, chatId: string): Promise<void> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: "Добро пожаловать в Pet Together! Запустите приложение, чтобы создать пару и выбрать общее яйцо питомца.",
        reply_markup: {
          inline_keyboard: [[{
            text: "Открыть Pet Together",
            web_app: { url: "https://pet-together-web.yar-kry888.workers.dev/" }
          }]]
        },
        disable_web_page_preview: true
      }),
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) console.error("telegram_mini_app_welcome_failed", response.status);
  } catch (error) {
    console.error("telegram_mini_app_welcome_error", error instanceof Error ? error.name : "unknown");
  }
}

async function replyInTelegramGroup(env: Env, chatId: string, text: string): Promise<void> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) console.error("telegram_send_message_failed", response.status);
  } catch (error) {
    console.error("telegram_send_message_error", error instanceof Error ? error.name : "unknown");
    // A notification failure must not undo the database state transition.
  }
}


async function callTelegramApi(env: Env, method: string, payload: Record<string, unknown>): Promise<any> {
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(7000)
  });
  const result = await response.json() as any;
  if (!response.ok || !result?.ok) {
    console.error("telegram_api_call_failed", method, response.status, result?.error_code || "unknown");
    throw new Error("telegram_api_call_failed");
  }
  return result.result;
}

function base64UrlEncodeText(value: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(value)))
    .replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
}

async function createSocialRoomTicket(claims: Record<string, unknown>, secret: string): Promise<string> {
  const payload = base64UrlEncodeText(JSON.stringify(claims));
  const signature = await hmac(secret,payload);
  return payload + "." + btoa(String.fromCharCode(...new Uint8Array(signature)))
    .replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
}

async function verifySocialRoomTicket(ticket: string, secret: string): Promise<{room_id:string;pet_id:string;nonce:string;exp:number;total_points:number}|null> {
  if (!ticket || ticket.length > 3000) return null;
  const parts = ticket.split(".");
  if (parts.length !== 2) return null;
  try {
    const key = await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
    const normalized = parts[1].replaceAll("-","+").replaceAll("_","/");
    const signature = Uint8Array.from(atob(normalized + "=".repeat((4-normalized.length%4)%4)),char=>char.charCodeAt(0));
    const valid = await crypto.subtle.verify("HMAC",key,signature,new TextEncoder().encode(parts[0]));
    if (!valid) return null;
    const payload = parts[0].replaceAll("-","+").replaceAll("_","/");
    const bytes = Uint8Array.from(atob(payload + "=".repeat((4-payload.length%4)%4)),char=>char.charCodeAt(0));
    const claims = JSON.parse(new TextDecoder().decode(bytes));
    if (!claims || typeof claims.room_id!=="string" || typeof claims.pet_id!=="string" ||
        typeof claims.nonce!=="string" || typeof claims.exp!=="number" || claims.exp<=Date.now() || typeof claims.total_points!=="number") return null;
    return claims;
  } catch { return null; }
}


async function isPairPremium(env: Env, pairId: string, now = Date.now()): Promise<boolean> {
  const ownerId = env.OWNER_TELEGRAM_ID || "";
  if (ownerId) await env.DB.prepare("INSERT OR IGNORE INTO project_owners (telegram_user_id, created_at) VALUES (?, ?)").bind(ownerId,now).run();
  const result = await env.DB.prepare(
    "SELECT 1 AS active WHERE EXISTS (SELECT 1 FROM pair_subscriptions s WHERE s.pair_id = ? AND s.tier_key='plus' AND s.status='active' AND s.expires_at > ?) OR (? <> '' AND EXISTS (SELECT 1 FROM pair_members pm JOIN project_owners o ON o.telegram_user_id=pm.telegram_user_id WHERE pm.pair_id = ? AND pm.telegram_user_id = ?)) OR EXISTS (SELECT 1 FROM pair_members pm JOIN premium_user_grants g ON g.telegram_user_id=pm.telegram_user_id WHERE pm.pair_id=? AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > ?))"
  ).bind(pairId,now,ownerId,pairId,ownerId,pairId,now).first();
  return Boolean(result);
}
const PREMIUM_DURATIONS: Record<string, number | null> = {"7d":7,"14d":14,"30d":30,"90d":90,"180d":180,"365d":365,forever:null};
const PREMIUM_CATEGORIES = ["friends","testers","moderators","partners","bloggers","developers","custom"];
async function ensureConfiguredOwner(env: Env, telegramUserId: string): Promise<boolean> {
  const configured = env.OWNER_TELEGRAM_ID || "";
  if (!configured || telegramUserId !== configured) return false;
  await env.DB.prepare("INSERT OR IGNORE INTO project_owners (telegram_user_id, created_at) VALUES (?, ?)").bind(configured,Date.now()).run();
  return Boolean(await env.DB.prepare("SELECT 1 FROM project_owners WHERE telegram_user_id=?").bind(configured).first());
}

async function sha256Hex(value: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

async function handlePreCheckout(query: any, env: Env): Promise<Response> {
  let valid = false;
  const configuredPrice = Number(env.PLUS_MONTHLY_STARS || "200");
  const expectedPrice = Number.isSafeInteger(configuredPrice) && configuredPrice > 0 && configuredPrice <= 10000 ? configuredPrice : 200;
  try {
    const payload = typeof query.invoice_payload === "string" ? query.invoice_payload : "";
    const payerId = String(query.from?.id || "");
    const payloadHash = await sha256Hex(payload);
    const now = Date.now();
    const intent = await env.DB.prepare(
      `SELECT payer_telegram_user_id, amount_stars, currency, status, expires_at
       FROM plus_invoice_intents WHERE invoice_payload_hash = ? LIMIT 1`
    ).bind(payloadHash).first<{payer_telegram_user_id:string;amount_stars:number;currency:string;status:string;expires_at:number|null}>();
    const candidate = Boolean(payload && payerId && intent &&
      (intent.status === "active" || (intent.status === "pending" && Number(intent.expires_at || 0) > now)) &&
      intent.payer_telegram_user_id === payerId &&
      intent.amount_stars === expectedPrice && query.total_amount === expectedPrice &&
      query.currency === "XTR" && intent.currency === "XTR");
    if (candidate) {
      // Persist approval before replying to Telegram. If the client revokes the
      // local invoice while Telegram is finalizing payment, the later paid
      // webhook can still be reconciled instead of losing a real charge.
      const approval = await env.DB.prepare(
        `UPDATE plus_invoice_intents
         SET precheckout_approved_at = COALESCE(precheckout_approved_at, ?)
         WHERE invoice_payload_hash = ? AND payer_telegram_user_id = ?
           AND amount_stars = ? AND currency = 'XTR'
           AND (status = 'active' OR (status = 'pending' AND expires_at > ?))`
      ).bind(now, payloadHash, payerId, expectedPrice, now).run();
      valid = Number(approval.meta.changes || 0) > 0;
    }
  } catch (error) {
    console.error("pre_checkout_validation_failed", error instanceof Error ? error.name : "unknown");
  }
  try {
    await callTelegramApi(env, "answerPreCheckoutQuery", {
      pre_checkout_query_id: query.id,
      ok: valid,
      ...(!valid ? { error_message: "Счёт недействителен или его нужно создать заново в Pet Together." } : {})
    });
    return json({ ok: true, pre_checkout: valid ? "approved" : "rejected" });
  } catch {
    return json({ error: "pre_checkout_response_failed" }, 503);
  }
}

async function handleSuccessfulPlusPayment(message: any, updateId: number, env: Env): Promise<Response> {
  const configuredPrice = Number(env.PLUS_MONTHLY_STARS || "200");
  const expectedPrice = Number.isSafeInteger(configuredPrice) && configuredPrice > 0 && configuredPrice <= 10000 ? configuredPrice : 200;
  const payment = message.successful_payment;
  const payerId = String(message.from?.id || "");
  const payload = typeof payment?.invoice_payload === "string" ? payment.invoice_payload : "";
  const chargeId = typeof payment?.telegram_payment_charge_id === "string" ? payment.telegram_payment_charge_id : "";
  const amount = Number(payment?.total_amount);
  const expirySeconds = Number(payment?.subscription_expiration_date);
  if (!payerId || !payload || !chargeId || payment?.currency !== "XTR" || amount !== expectedPrice ||
      !Number.isSafeInteger(expirySeconds) || expirySeconds <= Math.floor(Date.now() / 1000)) {
    console.error("plus_payment_rejected_invalid_fields", updateId);
    return json({ error: "invalid_successful_payment" }, 400);
  }

  const payloadHash = await sha256Hex(payload);
  const now = Date.now();
  const expiresAt = expirySeconds * 1000;
  const txId = crypto.randomUUID();
  const batch = await env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO payment_transactions
       (id, pair_id, provider, telegram_payment_charge_id, invoice_payload_hash,
        payer_telegram_user_id, amount_stars, currency, status, is_recurring,
        subscription_expires_at, created_at, updated_at)
       SELECT ?, i.pair_id, 'telegram_stars', ?, ?, ?, ?, 'XTR', 'paid', ?, ?, ?, ?
       FROM plus_invoice_intents i
       WHERE i.invoice_payload_hash = ? AND i.payer_telegram_user_id = ?
         AND i.amount_stars = ? AND i.currency = 'XTR'
         AND (i.status IN ('pending','active') OR (i.status = 'revoked' AND (i.precheckout_approved_at IS NOT NULL OR EXISTS (SELECT 1 FROM payment_transactions p WHERE p.invoice_payload_hash = i.invoice_payload_hash AND p.payer_telegram_user_id = i.payer_telegram_user_id))))`
    ).bind(txId, chargeId, payloadHash, payerId, amount, payment.is_recurring ? 1 : 0,
      expiresAt, now, now, payloadHash, payerId, expectedPrice),
    env.DB.prepare(
      `UPDATE plus_invoice_intents SET status = 'active', expires_at = NULL, revoked_at = NULL
       WHERE invoice_payload_hash = ? AND payer_telegram_user_id = ?
         AND EXISTS (SELECT 1 FROM payment_transactions WHERE telegram_payment_charge_id = ? AND status = 'paid')`
    ).bind(payloadHash, payerId, chargeId),
    env.DB.prepare(
      `INSERT INTO pair_subscriptions
       (pair_id, tier_key, status, provider_charge_id, subscription_charge_id, payer_telegram_user_id,
        auto_renew_enabled, starts_at, expires_at, updated_at)
       SELECT pair_id, 'plus', 'active', telegram_payment_charge_id, telegram_payment_charge_id,
              payer_telegram_user_id, 1, ?, subscription_expires_at, ?
       FROM payment_transactions WHERE telegram_payment_charge_id = ? AND status = 'paid'
       ON CONFLICT(pair_id) DO UPDATE SET
         tier_key = 'plus', status = 'active',
         provider_charge_id = excluded.provider_charge_id,
         subscription_charge_id = CASE
           WHEN (SELECT invoice_payload_hash FROM payment_transactions WHERE telegram_payment_charge_id = pair_subscriptions.subscription_charge_id)
                IS NOT (SELECT invoice_payload_hash FROM payment_transactions WHERE telegram_payment_charge_id = excluded.subscription_charge_id)
           THEN excluded.subscription_charge_id
           ELSE COALESCE(pair_subscriptions.subscription_charge_id, excluded.subscription_charge_id)
         END,
         payer_telegram_user_id = excluded.payer_telegram_user_id,
         auto_renew_enabled = 1,
         starts_at = CASE
           WHEN (SELECT invoice_payload_hash FROM payment_transactions WHERE telegram_payment_charge_id = pair_subscriptions.subscription_charge_id)
                IS NOT (SELECT invoice_payload_hash FROM payment_transactions WHERE telegram_payment_charge_id = excluded.subscription_charge_id)
           THEN excluded.starts_at
           ELSE COALESCE(pair_subscriptions.starts_at, excluded.starts_at)
         END,
         expires_at = MAX(COALESCE(pair_subscriptions.expires_at, 0), excluded.expires_at),
         updated_at = excluded.updated_at
       WHERE excluded.expires_at >= COALESCE(pair_subscriptions.expires_at, 0)`
    ).bind(now, now, chargeId),
    env.DB.prepare(
      `INSERT INTO pair_quest_progress (pair_id, quest_id, progress, completed_at)
       SELECT t.pair_id, 'plus_creator', 1, ?
       FROM payment_transactions t
       JOIN pair_subscriptions s ON s.pair_id = t.pair_id
       WHERE t.telegram_payment_charge_id = ? AND t.status = 'paid' AND s.tier_key = 'plus'
         AND s.status = 'active' AND s.expires_at > ?
       ON CONFLICT(pair_id, quest_id) DO UPDATE SET
         progress = 1, completed_at = COALESCE(pair_quest_progress.completed_at, excluded.completed_at)`
    ).bind(now, chargeId, now),
    env.DB.prepare(
      "INSERT OR IGNORE INTO telegram_update_receipts (update_id, update_kind, received_at, processed_at, status) VALUES (?, 'successful_payment', ?, ?, 'processed')"
    ).bind(updateId, now, now)
  ]);
  const tx = await env.DB.prepare(
    "SELECT pair_id, payer_telegram_user_id, amount_stars, invoice_payload_hash, subscription_expires_at, status FROM payment_transactions WHERE telegram_payment_charge_id = ?"
  ).bind(chargeId).first<{pair_id:string;payer_telegram_user_id:string;amount_stars:number;invoice_payload_hash:string;subscription_expires_at:number;status:string}>();
  if (!tx || tx.payer_telegram_user_id !== payerId || tx.amount_stars !== expectedPrice ||
      tx.invoice_payload_hash !== payloadHash) {
    console.error("plus_payment_intent_not_found", updateId);
    return json({ error: "payment_intent_not_found" }, 400);
  }
  // A replay of an already-refunded charge must never reactivate Plus.
  if (tx.status === "refunded") {
    return json({ ok: true, payment_recorded: false, reason: "charge_already_refunded" });
  }
  if (!batch[0]?.meta?.changes && Number(tx.subscription_expires_at) !== expiresAt) {
    return json({ error: "payment_charge_conflict" }, 409);
  }
  return json({ ok: true, payment_recorded: true, pair_id: tx.pair_id });
}


async function handleSubscriptionStateUpdate(subscription: any, updateId: number, env: Env): Promise<Response> {
  const payload = typeof subscription.invoice_payload === "string" ? subscription.invoice_payload : "";
  const payerId = String(subscription.user?.id || "");
  const state = subscription.state;
  if (!payload || !payerId || !["active", "canceled", "failed"].includes(state)) {
    return json({ error: "invalid_subscription_update" }, 400);
  }
  const payloadHash = await sha256Hex(payload);
  const intent = await env.DB.prepare(
    "SELECT pair_id FROM plus_invoice_intents WHERE invoice_payload_hash = ? AND payer_telegram_user_id = ?"
  ).bind(payloadHash, payerId).first<{pair_id:string}>();
  if (!intent) return json({ ok: true, ignored: true, reason: "subscription_intent_not_found" });
  const autoRenew = state === "active" ? 1 : 0;
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE plus_invoice_intents
       SET status = CASE
             WHEN ? = 'active' AND EXISTS (
               SELECT 1 FROM payment_transactions t
               JOIN pair_subscriptions s ON s.pair_id = t.pair_id
               WHERE t.invoice_payload_hash = plus_invoice_intents.invoice_payload_hash
                 AND t.payer_telegram_user_id = plus_invoice_intents.payer_telegram_user_id
                 AND t.status = 'paid'
                 AND s.tier_key = 'plus' AND s.status = 'active' AND s.expires_at > ?
             ) THEN 'active'
             ELSE 'revoked'
           END,
           expires_at = NULL,
           revoked_at = CASE
             WHEN ? = 'active' AND EXISTS (
               SELECT 1 FROM payment_transactions t
               JOIN pair_subscriptions s ON s.pair_id = t.pair_id
               WHERE t.invoice_payload_hash = plus_invoice_intents.invoice_payload_hash
                 AND t.payer_telegram_user_id = plus_invoice_intents.payer_telegram_user_id
                 AND t.status = 'paid'
                 AND s.tier_key = 'plus' AND s.status = 'active' AND s.expires_at > ?
             ) THEN NULL
             ELSE ?
           END,
           precheckout_approved_at = CASE
             WHEN ? = 'active' THEN precheckout_approved_at
             WHEN ? = 'failed' THEN NULL
             WHEN EXISTS (
               SELECT 1 FROM payment_transactions t
               WHERE t.invoice_payload_hash = plus_invoice_intents.invoice_payload_hash
                 AND t.payer_telegram_user_id = plus_invoice_intents.payer_telegram_user_id
             ) THEN NULL
             ELSE precheckout_approved_at
           END
       WHERE invoice_payload_hash = ? AND payer_telegram_user_id = ?`
    ).bind(state, now, state, now, now, state, state, payloadHash, payerId),
    env.DB.prepare(
      `UPDATE pair_subscriptions
       SET auto_renew_enabled = ?, updated_at = ?
       WHERE pair_id = ? AND payer_telegram_user_id = ? AND tier_key = 'plus'
         AND (? = 0 OR (status = 'active' AND expires_at > ?))`
    ).bind(autoRenew, now, intent.pair_id, payerId, autoRenew, now),
    env.DB.prepare(
      "INSERT OR IGNORE INTO telegram_update_receipts (update_id, update_kind, received_at, processed_at, status) VALUES (?, 'subscription_state', ?, ?, 'processed')"
    ).bind(updateId, now, now)
  ]);
  return json({ ok: true, subscription_state: state });
}

async function handleRefundedPayment(message: any, updateId: number, env: Env): Promise<Response> {
  const payment = message.refunded_payment;
  const chargeId = typeof payment?.telegram_payment_charge_id === "string" ? payment.telegram_payment_charge_id : "";
  const payerId = message.from?.id == null ? null : String(message.from.id);
  const payload = typeof payment?.invoice_payload === "string" ? payment.invoice_payload : "";
  const amount = Number(payment?.total_amount);
  if (!chargeId || !payload || payment?.currency !== "XTR" ||
      !Number.isSafeInteger(amount) || amount <= 0) {
    return json({ error: "invalid_refunded_payment" }, 400);
  }

  const payloadHash = await sha256Hex(payload);
  const existing = await env.DB.prepare(
    "SELECT pair_id, payer_telegram_user_id, amount_stars, currency, invoice_payload_hash, status FROM payment_transactions WHERE telegram_payment_charge_id = ?"
  ).bind(chargeId).first<{pair_id:string;payer_telegram_user_id:string|null;amount_stars:number;currency:string;invoice_payload_hash:string;status:string}>();
  if (existing && ((payerId !== null && existing.payer_telegram_user_id !== payerId) ||
      existing.amount_stars !== amount || existing.currency !== "XTR" ||
      existing.invoice_payload_hash !== payloadHash)) {
    console.error("plus_refund_mismatch", updateId);
    return json({ ok: true, ignored: true, reason: "refund_mismatch" });
  }

  // A refund notification may arrive before the successful-payment webhook.
  // Reserve the unique charge ID as refunded from the server-side invoice intent
  // so a delayed payment update cannot subsequently grant Plus.
  const intent = existing ? null : await env.DB.prepare(
    "SELECT pair_id, payer_telegram_user_id FROM plus_invoice_intents WHERE invoice_payload_hash = ? AND amount_stars = ? AND currency = 'XTR'"
  ).bind(payloadHash, amount).first<{pair_id:string;payer_telegram_user_id:string}>();
  if (!existing && (!intent || (payerId !== null && intent.payer_telegram_user_id !== payerId))) {
    console.error("plus_refund_charge_not_found", updateId);
    return json({ ok: true, ignored: true, reason: "charge_not_found" });
  }
  const expectedPayer = existing?.payer_telegram_user_id || intent?.payer_telegram_user_id;
  if (!expectedPayer) return json({ ok: true, ignored: true, reason: "refund_payer_unresolved" });

  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO payment_transactions
       (id, pair_id, provider, telegram_payment_charge_id, invoice_payload_hash,
        payer_telegram_user_id, amount_stars, currency, status, is_recurring,
        subscription_expires_at, created_at, updated_at)
       SELECT ?, i.pair_id, 'telegram_stars', ?, ?, i.payer_telegram_user_id,
              ?, 'XTR', 'refunded', 0, NULL, ?, ?
       FROM plus_invoice_intents i
       WHERE i.invoice_payload_hash = ? AND i.payer_telegram_user_id = ?
         AND i.amount_stars = ? AND i.currency = 'XTR'`
    ).bind(crypto.randomUUID(), chargeId, payloadHash, amount, now, now, payloadHash, expectedPayer, amount),
    env.DB.prepare(
      `UPDATE payment_transactions SET status = 'refunded', updated_at = ?
       WHERE telegram_payment_charge_id = ? AND invoice_payload_hash = ?
         AND payer_telegram_user_id = ? AND amount_stars = ? AND currency = 'XTR'
         AND status IN ('paid','pending')`
    ).bind(now, chargeId, payloadHash, expectedPayer, amount),
    env.DB.prepare(
      `UPDATE plus_invoice_intents
       SET status = 'revoked', revoked_at = ?, precheckout_approved_at = NULL
       WHERE invoice_payload_hash = ?
         AND EXISTS (
           SELECT 1 FROM payment_transactions t
           WHERE t.telegram_payment_charge_id = ?
             AND t.invoice_payload_hash = plus_invoice_intents.invoice_payload_hash
         )
         AND NOT EXISTS (
           SELECT 1 FROM payment_transactions t
           JOIN pair_subscriptions s ON s.pair_id = t.pair_id
           WHERE t.telegram_payment_charge_id = ?
             AND s.tier_key = 'plus' AND s.status = 'active'
             AND s.expires_at > ? AND s.provider_charge_id <> ?
         )`
    ).bind(now, payloadHash, chargeId, chargeId, now, chargeId),
    env.DB.prepare(
      "UPDATE pair_subscriptions SET tier_key = 'free', status = 'refunded', auto_renew_enabled = 0, expires_at = ?, updated_at = ? WHERE provider_charge_id = ? AND status = 'active'"
    ).bind(now, now, chargeId),
    env.DB.prepare(
      "INSERT OR IGNORE INTO telegram_update_receipts (update_id, update_kind, received_at, processed_at, status) VALUES (?, 'refunded_payment', ?, ?, 'processed')"
    ).bind(updateId, now, now)
  ]);
  const recorded = await env.DB.prepare(
    "SELECT status FROM payment_transactions WHERE telegram_payment_charge_id = ? AND invoice_payload_hash = ? AND payer_telegram_user_id = ? AND amount_stars = ?"
  ).bind(chargeId, payloadHash, expectedPayer, amount).first<{status:string}>();
  if (recorded?.status !== "refunded") {
    console.error("plus_refund_not_recorded", updateId);
    return json({ ok: true, ignored: true, reason: "charge_not_recorded" });
  }
  return json({ ok: true, refund_recorded: true, preemptive: !existing });
}

async function handleTelegramWebhook(request: Request, env: Env): Promise<Response> {
  const configuredSecret = env.TELEGRAM_WEBHOOK_SECRET;
  const suppliedSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
  if (!configuredSecret || suppliedSecret !== configuredSecret) {
    return json({ error: "invalid_webhook_secret" }, 403);
  }

  const maxBodyBytes = 64 * 1024;
  const declaredLength = Number(request.headers.get("content-length") || "0");
  if (declaredLength > maxBodyBytes) return json({ error: "webhook_body_too_large" }, 413);
  let rawBody = "";
  if (request.body) {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      totalBytes += part.value.byteLength;
      if (totalBytes > maxBodyBytes) {
        await reader.cancel();
        return json({ error: "webhook_body_too_large" }, 413);
      }
      chunks.push(part.value);
    }
    const combined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    rawBody = new TextDecoder().decode(combined);
  }
  let update: any = null;
  try {
    update = JSON.parse(rawBody);
  } catch {
    return json({ error: "invalid_update" }, 400);
  }
  if (!update || !Number.isSafeInteger(update.update_id) || update.update_id < 0) return json({ error: "invalid_update" }, 400);
  if (update.pre_checkout_query) return handlePreCheckout(update.pre_checkout_query, env);
  if (update.subscription) return handleSubscriptionStateUpdate(update.subscription, update.update_id, env);
  if (update.message?.successful_payment) return handleSuccessfulPlusPayment(update.message, update.update_id, env);
  if (update.message?.refunded_payment) return handleRefundedPayment(update.message, update.update_id, env);
  const message = update.message;
  if (!message || message.from?.is_bot || !message.chat?.id || !message.message_id || !message.from?.id) {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO telegram_update_receipts (update_id, update_kind, received_at, processed_at, status) VALUES (?, ?, ?, ?, 'ignored')"
    ).bind(update.update_id, Object.keys(update).find(k => k !== "update_id") || "unknown", Date.now(), Date.now()).run();
    return json({ ok: true, ignored: true });
  }

  const serviceMessageFields = [
    "new_chat_members", "left_chat_member", "new_chat_title", "new_chat_photo",
    "delete_chat_photo", "group_chat_created", "supergroup_chat_created", "channel_chat_created",
    "migrate_to_chat_id", "migrate_from_chat_id", "pinned_message",
    "message_auto_delete_timer_changed", "forum_topic_created", "forum_topic_edited",
    "forum_topic_closed", "forum_topic_reopened", "general_forum_topic_hidden",
    "general_forum_topic_unhidden", "video_chat_started", "video_chat_ended",
    "video_chat_scheduled", "video_chat_participants_invited", "giveaway",
    "giveaway_winners", "boost_added"
  ];
  if (serviceMessageFields.some(field => message[field] !== undefined)) {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO telegram_update_receipts (update_id, update_kind, received_at, processed_at, status) VALUES (?, 'service_message', ?, ?, 'ignored')"
    ).bind(update.update_id, Date.now(), Date.now()).run();
    return json({ ok: true, ignored: true, reason: "service_message" });
  }

  if (message.chat.type === "private" && typeof message.text === "string" && /^\/(?:start|help)(?:@\w+)?(?:\s|$)/i.test(message.text)) {
    await replyWithMiniApp(env, String(message.chat.id));
    await env.DB.prepare(
      "INSERT OR IGNORE INTO telegram_update_receipts (update_id, update_kind, received_at, processed_at, status) VALUES (?, 'private_start', ?, ?, 'processed')"
    ).bind(update.update_id, Date.now(), Date.now()).run();
    return json({ ok: true, mini_app_welcome_sent: true });
  }

  if (message.chat.type !== "group" && message.chat.type !== "supergroup") {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO telegram_update_receipts (update_id, update_kind, received_at, processed_at, status) VALUES (?, 'non_group_message', ?, ?, 'ignored')"
    ).bind(update.update_id, Date.now(), Date.now()).run();
    return json({ ok: true, ignored: true });
  }

  const chatId = String(message.chat.id);
  const senderId = String(message.from.id);
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);

  if (typeof message.text === "string" && /^\/link(?:@\w+)?(?:\s|$)/i.test(message.text)) {
    const formingPair = await env.DB.prepare(
      `SELECT p.id FROM pairs p
       JOIN pair_members pm ON pm.pair_id = p.id
       WHERE pm.telegram_user_id = ? AND p.status = 'forming'
         AND (SELECT COUNT(*) FROM pair_members m WHERE m.pair_id = p.id) = 2
         AND (SELECT COUNT(*) FROM member_privacy_consents c
              WHERE c.pair_id = p.id AND c.revoked_at IS NULL AND c.consent_version = 'activity-v1') = 2
       LIMIT 1`
    ).bind(senderId).first<{ id: string }>();
    if (!formingPair) {
      await replyInTelegramGroup(env, chatId, "Pet Together: сначала оба участника должны вступить в пару и подтвердить согласие на учёт активности.");
      return json({ ok: true, link_status: "not_ready" });
    }
    await env.DB.prepare(
      "INSERT OR IGNORE INTO pair_group_link_confirmations (pair_id, telegram_chat_id, telegram_user_id, confirmed_at) VALUES (?, ?, ?, ?)"
    ).bind(formingPair.id, chatId, senderId, now).run();
    const confirmations = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM pair_group_link_confirmations WHERE pair_id = ? AND telegram_chat_id = ?"
    ).bind(formingPair.id, chatId).first<{ count: number }>();
    if (Number(confirmations?.count || 0) < 2) {
      await replyInTelegramGroup(env, chatId, "Pet Together: подтверждение принято. Ждём, пока второй участник отправит /link в этой же группе.");
      return json({ ok: true, link_status: "waiting_for_partner_confirmation" });
    }
    let linked: D1Result;
    try {
      linked = await env.DB.prepare(
        "UPDATE pairs SET telegram_chat_id = ?, status = 'active', updated_at = ? WHERE id = ? AND status = 'forming' AND (telegram_chat_id IS NULL OR telegram_chat_id = ?)"
      ).bind(chatId, now, formingPair.id, chatId).run();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes("UNIQUE constraint failed: pairs.telegram_chat_id")) throw error;
      await replyInTelegramGroup(env, chatId, "Pet Together: эта группа уже привязана к другой паре. Каждой паре нужна отдельная группа.");
      return json({ ok: true, link_status: "link_conflict" }, 409);
    }
    if (!linked.meta.changes) {
      const currentPair = await env.DB.prepare(
        "SELECT status, telegram_chat_id FROM pairs WHERE id = ?"
      ).bind(formingPair.id).first<{status:string;telegram_chat_id:string|null}>();
      if (currentPair?.status === "active" && currentPair.telegram_chat_id === chatId) {
        return json({ ok: true, link_status: "linked", pair_id: formingPair.id });
      }
      await replyInTelegramGroup(env, chatId, "Pet Together: не удалось привязать эту группу. Возможно, она уже связана с другой парой.");
      return json({ ok: true, link_status: "link_conflict" }, 409);
    }
    await replyInTelegramGroup(env, chatId, "Pet Together: группа успешно привязана! Теперь ваши сообщения в этой группе помогают развивать общего питомца. Тексты сообщений не сохраняются.");
    return json({ ok: true, link_status: "linked", pair_id: formingPair.id });
  }

  const pair = await env.DB.prepare(
    `SELECT p.id FROM pairs p
     JOIN pair_members pm ON pm.pair_id = p.id
     WHERE p.telegram_chat_id = ? AND pm.telegram_user_id = ? AND p.status = 'active'
       AND EXISTS (SELECT 1 FROM pets pet WHERE pet.pair_id = p.id)
       AND (SELECT COUNT(*) FROM member_privacy_consents c
            WHERE c.pair_id = p.id AND c.revoked_at IS NULL AND c.consent_version = 'activity-v1') = 2
     LIMIT 1`
  ).bind(chatId, senderId).first<{ id: string }>();

  if (!pair) {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO telegram_update_receipts (update_id, update_kind, received_at, processed_at, status) VALUES (?, 'message_unlinked', ?, ?, 'ignored')"
    ).bind(update.update_id, now, now).run();
    return json({ ok: true, ignored: true });
  }

  const pairHasPremium = await isPairPremium(env,pair.id,now);
  const batch = await env.DB.batch([
    env.DB.prepare(
      "INSERT OR IGNORE INTO telegram_update_receipts (update_id, update_kind, received_at, status) VALUES (?, 'message', ?, 'received')"
    ).bind(update.update_id, now),
    env.DB.prepare(
      `INSERT OR IGNORE INTO activity_events
       (id, pair_id, telegram_chat_id, telegram_message_id, telegram_user_id, event_day, occurred_at, counted, source_update_id, points_delta)
       SELECT ?, ?, ?, ?, ?, ?, ?, 1, ?, CASE WHEN COALESCE(dp.counted_messages, 0) % 10 = 9 THEN 1 ELSE 0 END
       FROM telegram_update_receipts r
       LEFT JOIN daily_progress dp ON dp.pair_id = ? AND dp.event_day = ?
       JOIN pairs p ON p.id = ?
       WHERE r.update_id = ? AND r.status = 'received'
         AND COALESCE(dp.counted_messages, 0) < CASE
           WHEN ? = 1 THEN 1500
           ELSE 1000 END
      `
    ).bind(crypto.randomUUID(), pair.id, chatId, String(message.message_id), senderId, day, now, update.update_id, pair.id, day, pair.id, update.update_id, pairHasPremium ? 1 : 0),
    env.DB.prepare(
      `INSERT INTO pair_quest_progress (pair_id, quest_id, progress, completed_at)
       SELECT pair_id, 'welcome_together', 1, ?
       FROM activity_events WHERE source_update_id = ? AND counted = 1
       ON CONFLICT(pair_id, quest_id) DO UPDATE SET
         progress = 1, completed_at = COALESCE(pair_quest_progress.completed_at, excluded.completed_at)`
    ).bind(now, update.update_id),
    env.DB.prepare(
      `INSERT INTO pair_quest_progress (pair_id, quest_id, progress, completed_at)
       SELECT pair_id, 'daily_hello', 1, NULL
       FROM activity_events WHERE source_update_id = ? AND counted = 1
       ON CONFLICT(pair_id, quest_id) DO UPDATE SET
         progress = MIN(100, pair_quest_progress.progress + 1),
         completed_at = CASE WHEN pair_quest_progress.progress + 1 >= 100
           THEN COALESCE(pair_quest_progress.completed_at, ?) ELSE pair_quest_progress.completed_at END`
    ).bind(update.update_id, now),
    env.DB.prepare(
      `INSERT INTO daily_progress (pair_id, event_day, counted_messages, points_awarded, tier_key, multiplier, updated_at)
       SELECT pair_id, event_day, 1, points_delta,
         CASE WHEN ? = 1 THEN 'plus' ELSE 'free' END,
         1, ?
       FROM activity_events
       JOIN telegram_update_receipts r ON r.update_id = activity_events.source_update_id AND r.status = 'received'
       WHERE activity_events.source_update_id = ? AND activity_events.counted = 1
       ON CONFLICT(pair_id, event_day) DO UPDATE SET
         counted_messages = daily_progress.counted_messages + 1,
         points_awarded = daily_progress.points_awarded + excluded.points_awarded,
         tier_key = excluded.tier_key,
         updated_at = excluded.updated_at
      `
    ).bind(pairHasPremium ? 1 : 0, now, update.update_id),
    env.DB.prepare(
      `UPDATE pets SET
         total_points = MIN(54000, total_points + (SELECT points_delta FROM activity_events WHERE source_update_id = ?)),
         stage_key = CASE
           WHEN total_points + (SELECT points_delta FROM activity_events WHERE source_update_id = ?) >= 43800 THEN 'ancient'
           WHEN total_points + (SELECT points_delta FROM activity_events WHERE source_update_id = ?) >= 33600 THEN 'adult'
           WHEN total_points + (SELECT points_delta FROM activity_events WHERE source_update_id = ?) >= 23400 THEN 'teen'
           WHEN total_points + (SELECT points_delta FROM activity_events WHERE source_update_id = ?) >= 13200 THEN 'young'
           WHEN total_points + (SELECT points_delta FROM activity_events WHERE source_update_id = ?) >= 8100 THEN 'grown_baby'
           WHEN total_points + (SELECT points_delta FROM activity_events WHERE source_update_id = ?) >= 3000 THEN 'baby'
           ELSE 'egg' END,
         hatched_at = CASE WHEN hatched_at IS NULL AND total_points + (SELECT points_delta FROM activity_events WHERE source_update_id = ?) >= 3000 THEN ? ELSE hatched_at END,
         updated_at = ?
       WHERE pair_id = ? AND EXISTS (
         SELECT 1 FROM activity_events e
         JOIN telegram_update_receipts r ON r.update_id = e.source_update_id AND r.status = 'received'
         WHERE e.source_update_id = ? AND e.counted = 1
       )`
    ).bind(update.update_id, update.update_id, update.update_id, update.update_id, update.update_id, update.update_id, update.update_id, update.update_id, now, now, pair.id, update.update_id),
    env.DB.prepare(
      "UPDATE telegram_update_receipts SET status = 'processed', processed_at = ? WHERE update_id = ? AND status = 'received'"
    ).bind(now, update.update_id)
  ]);

  const eventInserted = batch[1]?.meta?.changes || 0;
  return json({ ok: true, counted: eventInserted > 0, pair_id: pair.id });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/social/rooms/live" && request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const ticket = url.searchParams.get("ticket") || "";
      if (!env.SOCIAL_ROOMS || !env.ROOM_SESSION_SECRET || env.ROOM_SESSION_SECRET.length < 32) return json({ error: "realtime_not_configured" }, 503);
      const claims = await verifySocialRoomTicket(ticket,env.ROOM_SESSION_SECRET);
      if (!claims || claims.room_id.length > 100) return json({ error: "invalid_room_ticket" }, 401);
      const now = Date.now();
      const consumed = await env.DB.prepare(
        "UPDATE social_room_session_tickets SET used_at = ? WHERE nonce_hash = ? AND room_id = ? AND pet_id = ? AND used_at IS NULL AND expires_at > ?"
      ).bind(now,await sha256Hex(claims.nonce),claims.room_id,claims.pet_id,now).run();
      if (!consumed.meta.changes) return json({ error: "room_ticket_already_used_or_expired" }, 401);
      const id = env.SOCIAL_ROOMS.idFromName("social-room:" + claims.room_id);
      const stub = env.SOCIAL_ROOMS.get(id);
      const forwarded = new Request("https://social-room.internal/ws?ticket=" + encodeURIComponent(ticket), request);
      return stub.fetch(forwarded);
    }
    if (url.pathname.startsWith("/api/moderation/reports")) {
      const configuredToken = env.MODERATION_API_TOKEN || "";
      const suppliedToken = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const expectedBytes = new TextEncoder().encode(configuredToken);
      const suppliedBytes = new TextEncoder().encode(suppliedToken);
      let mismatch = expectedBytes.length ^ suppliedBytes.length;
      for (let i = 0; i < Math.max(expectedBytes.length, suppliedBytes.length); i++) {
        mismatch |= (expectedBytes[i] || 0) ^ (suppliedBytes[i] || 0);
      }
      if (!configuredToken || configuredToken.length < 32) return json({ error: "moderation_not_configured" }, 503);
      if (mismatch !== 0) return json({ error: "moderation_unauthorized" }, 401);
      if (url.pathname === "/api/moderation/reports" && request.method === "GET") {
        const status = url.searchParams.get("status") || "open";
        if (!["open","reviewing","resolved","dismissed","all"].includes(status)) return json({ error: "invalid_report_status" }, 400);
        const rows = await env.DB.prepare(
          "SELECT r.id, r.category, r.details, r.status, r.created_at, r.target_pet_id, r.room_id, rp.display_name AS reporter_name, tp.display_name AS target_name FROM social_content_reports r LEFT JOIN social_pet_profiles rp ON rp.pet_id = r.reporter_pet_id LEFT JOIN social_pet_profiles tp ON tp.pet_id = r.target_pet_id WHERE (? = 'all' OR r.status = ?) ORDER BY r.created_at ASC LIMIT 100"
        ).bind(status,status).all();
        return json({ reports: rows.results });
      }
      if (url.pathname === "/api/moderation/reports/update" && request.method === "POST") {
        const parsed = await readBoundedJson(request);
        if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
        const reportId = parsed.value?.report_id;
        const status = parsed.value?.status;
        const note = typeof parsed.value?.note === "string" ? parsed.value.note.trim().slice(0,500) : "";
        if (typeof reportId !== "string" || reportId.length > 64 || !["reviewing","resolved","dismissed","open"].includes(status) || !note) return json({ error: "invalid_moderation_update" }, 400);
        const now = Date.now();
        const auditId = crypto.randomUUID();
        const results = await env.DB.batch([
          env.DB.prepare("UPDATE social_content_reports SET status = ? WHERE id = ?")
            .bind(status,reportId),
          env.DB.prepare("INSERT INTO social_moderation_audit (id, report_id, actor, action, note, created_at) SELECT ?, id, 'operator', ?, ?, ? FROM social_content_reports WHERE id = ?")
            .bind(auditId,status,note,now,reportId)
        ]);
        if (!results[0]?.meta?.changes) return json({ error: "report_not_found" }, 404);
        return json({ ok: true, report_id: reportId, status });
      }
      return json({ error: "moderation_route_not_found" }, 404);
    }
    if (url.pathname === "/telegram/webhook" && request.method === "POST") return handleTelegramWebhook(request, env);
    if (url.pathname === "/api/federation/token" && request.method === "POST") {
      const parsed = await readBoundedJson(request);
      if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
      const body = parsed.value as { client_id?: string; client_secret?: string; code?: string; redirect_uri?: string };
      if (!body.client_id || !body.client_secret || !body.code || !body.redirect_uri || body.client_id.length > 100 || body.client_secret.length > 200 || body.code.length > 200 || body.redirect_uri.length > 500) return json({ error: "invalid_token_exchange" }, 400);
      const app = await env.DB.prepare("SELECT id, client_secret_hash, redirect_uri FROM federation_apps WHERE client_id = ? AND status = 'active'").bind(body.client_id).first<{id:string;client_secret_hash:string;redirect_uri:string}>();
      if (!app || app.redirect_uri !== body.redirect_uri || await sha256Hex(body.client_secret) !== app.client_secret_hash) return json({ error: "invalid_client" }, 401);
      const codeHash = await sha256Hex(body.code);
      const tokenBytes = new Uint8Array(32); crypto.getRandomValues(tokenBytes);
      const accessToken = btoa(String.fromCharCode(...tokenBytes)).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
      const tokenHash = await sha256Hex(accessToken);
      const now = Date.now();
      const expiresAt = now + 30 * 86400000;
      const markerBytes = new Uint32Array(1); crypto.getRandomValues(markerBytes);
      const consumeMarker = now + (markerBytes[0] % 1000000) + 1;
      const batch = await env.DB.batch([
        env.DB.prepare("UPDATE federation_authorization_codes SET used_at = ? WHERE code_hash = ? AND app_id = ? AND used_at IS NULL AND expires_at > ?").bind(consumeMarker,codeHash,app.id,now),
        env.DB.prepare("INSERT INTO federation_access_tokens (token_hash, app_id, pet_id, scopes, expires_at, created_at) SELECT ?, app_id, pet_id, scopes, ?, ? FROM federation_authorization_codes WHERE code_hash = ? AND app_id = ? AND used_at = ?").bind(tokenHash,expiresAt,now,codeHash,app.id,consumeMarker)
      ]);
      if (!batch[0]?.meta?.changes || !batch[1]?.meta?.changes) return json({ error: "authorization_code_invalid_or_used" }, 400);
      return json({ access_token: accessToken, token_type: "Bearer", expires_in: 2592000, scope: "granted" });
    }

    if (url.pathname === "/api/federation/pet" && request.method === "GET") {
      const bearer = request.headers.get("authorization") || "";
      const token = bearer.startsWith("Bearer ") ? bearer.slice(7) : "";
      if (!token || token.length > 200) return json({ error: "unauthorized" }, 401);
      const tokenHash = await sha256Hex(token);
      const grant = await env.DB.prepare("SELECT t.pet_id, t.scopes FROM federation_access_tokens t JOIN federation_apps a ON a.id = t.app_id WHERE t.token_hash = ? AND t.revoked_at IS NULL AND t.expires_at > ? AND a.status = 'active'").bind(tokenHash,Date.now()).first<{pet_id:string;scopes:string}>();
      if (!grant) return json({ error: "invalid_or_expired_token" }, 401);
      if (!grant.scopes.split(" ").includes("pet.profile.read")) return json({ error: "insufficient_scope" }, 403);
      const profile = await env.DB.prepare("SELECT s.public_handle, s.display_name, s.bio, p.stage_key, p.total_points, CASE WHEN p.hatched_at IS NOT NULL THEN p.species_key ELSE NULL END AS species_key FROM social_pet_profiles s JOIN pets p ON p.id = s.pet_id WHERE p.id = ?").bind(grant.pet_id).first();
      return json({ pet: profile });
    }

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers": "content-type, x-telegram-init-data",
          "vary": "Origin"
        }
      });
    }

    if (url.pathname === "/diagnostics/telegram-bot" && request.method === "GET") {
      try {
        const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getMe`, {
          method: "GET",
          signal: AbortSignal.timeout(7000)
        });
        const result = await response.json() as any;
        if (!response.ok || !result?.ok || !result?.result?.username) {
          return json({ ok: false, error: "telegram_get_me_failed", telegram_status: response.status });
        }
        return json({
          ok: true,
          bot_username: result.result.username,
          bot_id: String(result.result.id),
          first_name: result.result.first_name || ""
        });
      } catch {
        return json({ ok: false, error: "telegram_get_me_unavailable" }, 502);
      }
    }

    if (url.pathname === "/health" && request.method === "GET") {
      return json({ ok: true, service: "pet-together-api", environment: env.APP_ENV || "unknown", revision: WORKER_REVISION });
    }

    if (url.pathname.startsWith("/api/")) {
      const auth = await authenticate(request, env);
      if (!auth.user) {
        console.warn("telegram_webapp_auth_failed", JSON.stringify(auth.diagnostics));
        return json({
          error: "unauthorized", auth_reason: auth.reason,
          auth_diagnostics: auth.diagnostics,
          message: "Telegram session is missing, invalid, or expired."
        }, 401);
      }
      const user = auth.user;

      if (env.OWNER_TELEGRAM_ID && user.id === env.OWNER_TELEGRAM_ID) await ensureConfiguredOwner(env,user.id);
      const rateLimit = await enforceAuthenticatedApiRateLimit(env, user.id, request.method);
      if (!rateLimit.allowed) {
        const response = json({
          error: "api_rate_limited",
          retry_after_seconds: rateLimit.retryAfterSeconds
        }, 429);
        response.headers.set("retry-after", String(rateLimit.retryAfterSeconds));
        return response;
      }


      if (url.pathname.startsWith("/api/premium/owner/")) {
        if (!await ensureConfiguredOwner(env,user.id)) return json({error:"owner_only"},403);
        if (url.pathname === "/api/premium/owner/telegram-webhook" && request.method === "GET") {
          const response = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/getWebhookInfo");
          const result = await response.json() as {ok?:boolean;result?:{url?:string;pending_update_count?:number;last_error_message?:string;max_connections?:number;allowed_updates?:string[]};description?:string};
          if (!response.ok || !result.ok) return json({error:"telegram_webhook_info_failed",telegram_error:result.description||"Telegram API request failed"},502);
          const expectedUrl = new URL("/telegram/webhook",url.origin).toString();
          return json({ok:true,registered:result.result?.url===expectedUrl,url:result.result?.url||"",expected_url:expectedUrl,pending_update_count:result.result?.pending_update_count||0,last_error_message:result.result?.last_error_message||null,allowed_updates:result.result?.allowed_updates||[]});
        }
        if (url.pathname === "/api/premium/owner/telegram-webhook/register" && request.method === "POST") {
          const secret = env.TELEGRAM_WEBHOOK_SECRET || "";
          if (!env.TELEGRAM_BOT_TOKEN || !secret || !/^[A-Za-z0-9_-]{1,256}$/.test(secret)) return json({error:"telegram_webhook_secrets_not_configured_or_invalid"},503);
          const webhookUrl = new URL("/telegram/webhook",url.origin).toString();
          const response = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/setWebhook", {
            method:"POST",
            headers:{"content-type":"application/json"},
            body:JSON.stringify({url:webhookUrl,secret_token:secret,allowed_updates:["message","pre_checkout_query"],drop_pending_updates:false})
          });
          const result = await response.json() as {ok?:boolean;description?:string;result?:boolean};
          if (!response.ok || !result.ok || result.result!==true) return json({error:"telegram_webhook_registration_failed",telegram_error:result.description||"Telegram API request failed"},502);
          return json({ok:true,registered:true,url:webhookUrl,allowed_updates:["message","pre_checkout_query"]});
        }
        if (url.pathname === "/api/premium/owner/overview" && request.method === "GET") {
          const now=Date.now();
          const [giftActive,paidActive,owners,history,invites,stats]=await Promise.all([
            env.DB.prepare("SELECT id,telegram_user_id,category,source,granted_at,expires_at,revoked_at,revoked_reason,grant_note FROM premium_user_grants WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?) ORDER BY granted_at DESC LIMIT 200").bind(now).all(),
            env.DB.prepare("SELECT DISTINCT pm.telegram_user_id, s.pair_id, s.expires_at, s.payer_telegram_user_id FROM pair_subscriptions s JOIN pair_members pm ON pm.pair_id=s.pair_id WHERE s.tier_key='plus' AND s.status='active' AND s.expires_at>? ORDER BY s.expires_at DESC LIMIT 200").bind(now).all(),
            env.DB.prepare("SELECT telegram_user_id FROM project_owners").all(),
            env.DB.prepare("SELECT id,action,actor_telegram_user_id,target_telegram_user_id,category,duration_key,grant_id,invite_id,note,created_at FROM premium_audit_log ORDER BY created_at DESC LIMIT 100").all(),
            env.DB.prepare("SELECT i.id,i.code_label,i.category,i.duration_key,i.max_uses,i.used_count,i.expires_at,i.revoked_at,i.created_at,(SELECT COUNT(*) FROM premium_invite_claims c WHERE c.invite_id=i.id) AS claims FROM premium_invites i ORDER BY i.created_at DESC LIMIT 100").all(),
            env.DB.prepare("SELECT (SELECT COUNT(*) FROM premium_user_grants WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)) AS active_gifts,(SELECT COUNT(*) FROM premium_invites WHERE revoked_at IS NULL AND expires_at>? AND used_count<max_uses) AS live_invites,(SELECT COUNT(*) FROM premium_invite_claims) AS total_claims,(SELECT COUNT(*) FROM premium_audit_log) AS audit_events").bind(now,now).first()
          ]);
          const active=[...giftActive.results,...paidActive.results.map(x=>({...x,source:"paid",category:"paid"})),...owners.results.map(x=>({...x,source:"owner",category:"owner",expires_at:null}))];
          return json({owner:true,premium:{active,history:history.results,invites:invites.results,stats}});
        }
        if (url.pathname === "/api/premium/owner/grant" && request.method === "POST") {
          const parsed=await readBoundedJson(request); if(!parsed.ok)return json({error:parsed.error},parsed.status);
          const target=String(parsed.value?.telegram_user_id||""), duration=String(parsed.value?.duration||""), category=String(parsed.value?.category||"custom");
          const note=typeof parsed.value?.note==="string"?parsed.value.note.trim().slice(0,240):"";
          if(!/^\d{5,20}$/.test(target)||!Object.hasOwn(PREMIUM_DURATIONS,duration)||!PREMIUM_CATEGORIES.includes(category)||target===env.OWNER_TELEGRAM_ID)return json({error:"invalid_premium_grant"},400);
          const now=Date.now(), grantId=crypto.randomUUID(), days=PREMIUM_DURATIONS[duration], expiresAt=days===null?null:now+days*86400000;
          await env.DB.batch([
            env.DB.prepare("INSERT INTO premium_user_grants (id,telegram_user_id,source,category,granted_by,granted_at,expires_at,grant_note) VALUES (?,?,'gift',?,?,?,?,?)").bind(grantId,target,category,user.id,now,expiresAt,note),
            env.DB.prepare("INSERT INTO premium_audit_log (id,action,actor_telegram_user_id,target_telegram_user_id,category,duration_key,grant_id,note,created_at) VALUES (?,'grant',?,?,?,?,?,?,?)").bind(crypto.randomUUID(),user.id,target,category,duration,grantId,note,now)
          ]);
          return json({ok:true,grant_id:grantId,telegram_user_id:target,expires_at:expiresAt},201);
        }
        if (url.pathname === "/api/premium/owner/invites" && request.method === "POST") {
          const parsed=await readBoundedJson(request); if(!parsed.ok)return json({error:parsed.error},parsed.status);
          const duration=String(parsed.value?.duration||""),category=String(parsed.value?.category||"custom"),maxUses=Number(parsed.value?.max_uses),life=Number(parsed.value?.invite_expires_days||30);
          const note=typeof parsed.value?.note==="string"?parsed.value.note.trim().slice(0,240):"";
          if(!Object.hasOwn(PREMIUM_DURATIONS,duration)||!PREMIUM_CATEGORIES.includes(category)||!Number.isSafeInteger(maxUses)||maxUses<1||maxUses>500||!Number.isSafeInteger(life)||life<1||life>365)return json({error:"invalid_premium_invite"},400);
          const bytes=crypto.getRandomValues(new Uint8Array(24)),code=btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
          const id=crypto.randomUUID(),now=Date.now(),expires=now+life*86400000;
          await env.DB.batch([
            env.DB.prepare("INSERT INTO premium_invites (id,code_hash,code_label,category,duration_key,max_uses,used_count,expires_at,created_by,created_at,note) VALUES (?,?,?,?,?,?,0,?,?,?,?)").bind(id,await sha256Hex(code),code.slice(0,8),category,duration,maxUses,expires,user.id,now,note),
            env.DB.prepare("INSERT INTO premium_audit_log (id,action,actor_telegram_user_id,category,duration_key,invite_id,note,created_at) VALUES (?,'invite_created',?,?,?,?,?,?)").bind(crypto.randomUUID(),user.id,category,duration,id,note,now)
          ]);
          const bot=(env.TELEGRAM_BOT_USERNAME||"").replace(/^@/,"");
          return json({ok:true,invite_id:id,code,invite_url:bot?"https://t.me/"+bot+"?startapp=premium_"+code:null,max_uses:maxUses,expires_at:expires},201);
        }
        if (url.pathname === "/api/premium/owner/invites/revoke" && request.method === "POST") {
          const parsed=await readBoundedJson(request);if(!parsed.ok)return json({error:parsed.error},parsed.status);
          const id=String(parsed.value?.invite_id||""),now=Date.now();
          const revoked=await env.DB.batch([
            env.DB.prepare("UPDATE premium_invites SET revoked_at=? WHERE id=? AND revoked_at IS NULL").bind(now,id),
            env.DB.prepare("INSERT INTO premium_audit_log (id,action,actor_telegram_user_id,invite_id,note,created_at) SELECT ?,'invite_revoked',?,id,'Owner revoked invitation',? FROM premium_invites WHERE id=? AND revoked_at=?").bind(crypto.randomUUID(),user.id,now,id,now)
          ]);
          if(!revoked[0].meta.changes)return json({error:"invite_not_active"},404);
          return json({ok:true});
        }
        if (url.pathname === "/api/premium/owner/grants/revoke" && request.method === "POST") {
          const parsed=await readBoundedJson(request);if(!parsed.ok)return json({error:parsed.error},parsed.status);
          const id=String(parsed.value?.grant_id||""),reason=typeof parsed.value?.reason==="string"?parsed.value.reason.trim().slice(0,240):"Owner revoked gift Premium",now=Date.now();
          const revoked=await env.DB.batch([
            env.DB.prepare("UPDATE premium_user_grants SET revoked_at=?,revoked_reason=? WHERE id=? AND source='gift' AND revoked_at IS NULL").bind(now,reason,id),
            env.DB.prepare("INSERT INTO premium_audit_log (id,action,actor_telegram_user_id,target_telegram_user_id,category,grant_id,note,created_at) SELECT ?,'revoke',?,telegram_user_id,category,id,?,? FROM premium_user_grants WHERE id=? AND source='gift' AND revoked_at=? AND revoked_reason=?").bind(crypto.randomUUID(),user.id,reason,now,id,now,reason)
          ]);
          if(!revoked[0].meta.changes)return json({error:"active_gift_grant_not_found"},404);
          return json({ok:true});
        }
        if (url.pathname === "/api/premium/owner/users" && request.method === "GET") {
          const target=url.searchParams.get("telegram_id")||"";if(!/^\d{5,20}$/.test(target))return json({error:"valid_telegram_id_required"},400);
          const [history,active]=await Promise.all([
            env.DB.prepare("SELECT id,source,category,granted_at,expires_at,revoked_at FROM premium_user_grants WHERE telegram_user_id=? ORDER BY granted_at DESC LIMIT 50").bind(target).all(),
            env.DB.prepare("SELECT id,expires_at FROM premium_user_grants WHERE telegram_user_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?) ORDER BY granted_at DESC LIMIT 1").bind(target,Date.now()).first()
          ]);
          return json({telegram_user_id:target,is_owner:target===env.OWNER_TELEGRAM_ID,active_gift:active||null,history:history.results});
        }
        return json({error:"owner_route_not_found"},404);
      }

      if (url.pathname === "/api/premium/invite/status" && request.method === "GET") {
        const code=url.searchParams.get("code")||"";
        if(code.length<20||code.length>100)return json({error:"invalid_premium_invite_code"},400);
        const invite=await env.DB.prepare("SELECT category,duration_key,max_uses,used_count,expires_at,revoked_at FROM premium_invites WHERE code_hash=?").bind(await sha256Hex(code)).first();
        if(!invite)return json({valid:false,status:"not_found"});
        const state=invite.revoked_at?"revoked":Number(invite.expires_at)<=Date.now()?"expired":Number(invite.used_count)>=Number(invite.max_uses)?"exhausted":"available";
        return json({valid:state==="available",status:state,category:invite.category,duration:invite.duration_key,uses_left:Math.max(0,Number(invite.max_uses)-Number(invite.used_count)),expires_at:invite.expires_at});
      }

      if (url.pathname === "/api/premium/invite/claim" && request.method === "POST") {
        const parsed=await readBoundedJson(request);if(!parsed.ok)return json({error:parsed.error},parsed.status);
        const code=typeof parsed.value?.code==="string"?parsed.value.code:"";
        if(code.length<20||code.length>100)return json({error:"invalid_premium_invite_code"},400);
        const hash=await sha256Hex(code),now=Date.now(),claimId=crypto.randomUUID();
        const invite=await env.DB.prepare("SELECT duration_key FROM premium_invites WHERE code_hash=? AND revoked_at IS NULL AND expires_at>? AND used_count<max_uses").bind(hash,now).first();
        if(!invite)return json({error:"premium_invite_unavailable"},404);
        const days=PREMIUM_DURATIONS[invite.duration_key],expires=days===null?null:now+days*86400000,grantId=crypto.randomUUID();
        try {
          const results=await env.DB.batch([
            env.DB.prepare("INSERT INTO premium_invite_claims (id,invite_id,telegram_user_id,claimed_at) SELECT ?,i.id,?,? FROM premium_invites i WHERE i.code_hash=? AND i.revoked_at IS NULL AND i.expires_at>? AND i.used_count<i.max_uses AND NOT EXISTS (SELECT 1 FROM premium_invite_claims c WHERE c.invite_id=i.id AND c.telegram_user_id=?)").bind(claimId,user.id,now,hash,now,user.id),
            env.DB.prepare("INSERT INTO premium_user_grants (id,telegram_user_id,source,category,granted_by,granted_at,expires_at,grant_note) SELECT ?,?, 'gift',i.category,i.created_by,?,?, 'Accepted Premium invitation' FROM premium_invite_claims c JOIN premium_invites i ON i.id=c.invite_id WHERE c.id=? AND c.telegram_user_id=?").bind(grantId,user.id,now,expires,claimId,user.id),
            env.DB.prepare("INSERT INTO premium_audit_log (id,action,actor_telegram_user_id,target_telegram_user_id,category,duration_key,grant_id,invite_id,note,created_at) SELECT ?,'invite_claimed',?,?,i.category,i.duration_key,?,i.id,'Invitation accepted',? FROM premium_invite_claims c JOIN premium_invites i ON i.id=c.invite_id WHERE c.id=? AND c.telegram_user_id=?").bind(crypto.randomUUID(),user.id,user.id,grantId,now,claimId,user.id)
          ]);
          if(!results[0].meta.changes||!results[1].meta.changes)return json({error:"premium_invite_unavailable_or_already_used"},409);
        } catch { return json({error:"premium_invite_unavailable_or_already_used"},409); }
        return json({ok:true,grant_id:grantId,expires_at:expires,category:"gift"},201);
      }
      if (url.pathname === "/api/premium/status" && request.method === "GET") {
        const owner=await ensureConfiguredOwner(env,user.id);
        const grant=await env.DB.prepare("SELECT id,expires_at FROM premium_user_grants WHERE telegram_user_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?) ORDER BY CASE WHEN expires_at IS NULL THEN 0 ELSE 1 END,expires_at DESC LIMIT 1").bind(user.id,Date.now()).first();
        return json({owner,gift_premium:Boolean(grant),gift_expires_at:grant?.expires_at||null});
      }

      if (url.pathname === "/api/pair/create" && request.method === "POST") {
        const existing = await env.DB.prepare("SELECT pair_id FROM pair_members WHERE telegram_user_id = ? LIMIT 1").bind(user.id).first();
        if (existing) return json({ error: "already_in_pair" }, 409);
        const now = Date.now();
        const pairId = crypto.randomUUID();
        let created: D1Result[];
        try {
          created = await env.DB.batch([
            env.DB.prepare("INSERT INTO pairs (id, status, created_at, updated_at) VALUES (?, 'forming', ?, ?)").bind(pairId, now, now),
            env.DB.prepare("INSERT INTO pair_members (pair_id, telegram_user_id, role, joined_at) VALUES (?, ?, 'owner', ?)").bind(pairId, user.id, now)
          ]);
        } catch (error) {
          const racedMembership = await env.DB.prepare("SELECT pair_id FROM pair_members WHERE telegram_user_id = ? LIMIT 1").bind(user.id).first();
          if (racedMembership) return json({ error: "already_in_pair" }, 409);
          throw error;
        }
        if (!created[0].meta.changes || !created[1].meta.changes) return json({ error: "pair_creation_failed" }, 409);
        return json({ ok: true, pair_id: pairId, status: "forming" }, 201);
      }

      if (url.pathname === "/api/pair/join" && request.method === "POST") {
        const parsedBody = await readBoundedJson(request);
        if (!parsedBody.ok) return json({ error: parsedBody.error }, parsedBody.status);
        const body = parsedBody.value as { token?: string } | null;
        if (!body?.token || typeof body.token !== "string" || body.token.length < 32 || body.token.length > 200) return json({ error: "invalid_invite_token" }, 400);
        const existing = await env.DB.prepare("SELECT pair_id FROM pair_members WHERE telegram_user_id = ? LIMIT 1").bind(user.id).first();
        if (existing) return json({ error: "already_in_pair" }, 409);
        const tokenHash = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body.token)));
        const now = Date.now();
        const invite = await env.DB.prepare("SELECT id, pair_id, created_by_user_id FROM pair_invites WHERE token_hash = ? AND status = 'pending' AND expires_at > ?")
          .bind(tokenHash, now).first<{ id: string; pair_id: string; created_by_user_id: string }>();
        if (!invite) return json({ error: "invite_invalid_or_expired" }, 404);
        if (invite.created_by_user_id === user.id) return json({ error: "cannot_join_own_invite" }, 403);
        const joined = await env.DB.batch([
          env.DB.prepare("INSERT OR IGNORE INTO pair_members (pair_id, telegram_user_id, role, joined_at) SELECT pair_id, ?, 'member', ? FROM pair_invites WHERE id = ? AND status = 'pending' AND expires_at > ? AND created_by_user_id <> ? AND (SELECT COUNT(*) FROM pair_members WHERE pair_id = ?) < 2")
            .bind(user.id, now, invite.id, now, user.id, invite.pair_id),
          env.DB.prepare("UPDATE pair_invites SET status = 'accepted', accepted_by_user_id = ?, accepted_at = ? WHERE id = ? AND status = 'pending' AND EXISTS (SELECT 1 FROM pair_members WHERE pair_id = ? AND telegram_user_id = ?)")
            .bind(user.id, now, invite.id, invite.pair_id, user.id)
        ]);
        if (!joined[0].meta.changes || !joined[1].meta.changes) return json({ error: "invite_acceptance_conflict" }, 409);
        return json({ ok: true, pair_id: invite.pair_id, status: "forming" }, 200);
      }

      if (url.pathname === "/api/eggs" && request.method === "GET") {
        const result = await env.DB.prepare(
          "SELECT egg_id, display_name, description, visual_asset_key, sort_order FROM egg_catalog_public WHERE is_available = 1 ORDER BY sort_order"
        ).all();
        return json({ eggs: result.results });
      }

      if (url.pathname === "/api/shop" && request.method === "GET") {
        const result = await env.DB.prepare(
          "SELECT item_id, category, rarity, title, description, price_stars, plus_only FROM shop_catalog WHERE is_available = 1 ORDER BY category, price_stars"
        ).all();
        return json({ items: result.results });
      }

      if (url.pathname === "/api/pair/me" && request.method === "GET") {
        const membership = await env.DB.prepare(
          "SELECT pair_id, role, joined_at FROM pair_members WHERE telegram_user_id = ? LIMIT 1"
        ).bind(user.id).first<{ pair_id: string; role: string; joined_at: number }>();
        if (!membership) return json({ has_pair: false });
        const pair = await env.DB.prepare(
          "SELECT id, status, telegram_chat_id, created_at FROM pairs WHERE id = ?"
        ).bind(membership.pair_id).first<{ id: string; status: string; telegram_chat_id: string | null; created_at: number }>();
        const members = await env.DB.prepare(
          "SELECT telegram_user_id, role, joined_at FROM pair_members WHERE pair_id = ? ORDER BY joined_at"
        ).bind(membership.pair_id).all<{ telegram_user_id: string; role: string; joined_at: number }>();
        const consents = await env.DB.prepare(
          "SELECT telegram_user_id, consented_at FROM member_privacy_consents WHERE pair_id = ? AND consent_version = 'activity-v1' AND revoked_at IS NULL"
        ).bind(membership.pair_id).all<{ telegram_user_id: string; consented_at: number }>();
        const pendingInvite = await env.DB.prepare(
          "SELECT expires_at FROM pair_invites WHERE pair_id = ? AND status = 'pending' AND expires_at > ? ORDER BY created_at DESC LIMIT 1"
        ).bind(membership.pair_id, Date.now()).first<{ expires_at: number }>();
        return json({
          has_pair: true,
          pair: { id: pair?.id, status: pair?.status, group_linked: Boolean(pair?.telegram_chat_id), created_at: pair?.created_at },
          members: members.results.map(m => ({ role: m.role, is_me: m.telegram_user_id === user.id, joined_at: m.joined_at })),
          member_count: members.results.length,
          consented_members: consents.results.length,
          my_consent: consents.results.some(x => x.telegram_user_id === user.id),
          invite_pending: Boolean(pendingInvite),
          invite_expires_at: pendingInvite?.expires_at || null
        });
      }

      const membership = await env.DB.prepare(
        "SELECT pair_id FROM pair_members WHERE telegram_user_id = ? ORDER BY joined_at DESC LIMIT 1"
      ).bind(user.id).first<{ pair_id: string }>();

      if (membership && url.pathname === "/api/federation/authorize" && request.method === "POST") {
        const parsed = await readBoundedJson(request);
        if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
        const body = parsed.value as { client_id?: string; redirect_uri?: string; scopes?: string[]; state?: string; approve?: boolean };
        if (body.approve !== true || !body.client_id || !body.redirect_uri || !Array.isArray(body.scopes) || body.scopes.length < 1 || body.scopes.length > 4) return json({ error: "explicit_approval_and_scopes_required" }, 400);
        const scopes = [...new Set(body.scopes)];
        if (scopes.some(scope => scope !== "pet.profile.read")) return json({ error: "unsupported_scope" }, 400);
        const app = await env.DB.prepare("SELECT id, redirect_uri FROM federation_apps WHERE client_id = ? AND status = 'active'").bind(body.client_id).first<{id:string;redirect_uri:string}>();
        if (!app || app.redirect_uri !== body.redirect_uri) return json({ error: "app_or_redirect_uri_invalid" }, 400);
        const pet = await env.DB.prepare("SELECT id FROM pets WHERE pair_id = ?").bind(membership.pair_id).first<{id:string}>();
        if (!pet) return json({ error: "pet_not_created_yet" }, 409);
        await env.DB.prepare("INSERT OR IGNORE INTO social_pet_profiles (pet_id, pair_id, public_handle, display_name, visibility, created_at, updated_at) VALUES (?, ?, ?, ?, 'public', ?, ?)")
          .bind(pet.id,membership.pair_id,"pet-"+pet.id.replace(/-/g,"").slice(0,10),"Питомец",Date.now(),Date.now()).run();
        const bytes = new Uint8Array(32); crypto.getRandomValues(bytes);
        const code = btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
        const now = Date.now();
        await env.DB.prepare("INSERT INTO federation_authorization_codes (code_hash, app_id, pet_id, scopes, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)")
          .bind(await sha256Hex(code),app.id,pet.id,scopes.join(" "),now+300000,now).run();
        const redirect = new URL(app.redirect_uri);
        redirect.searchParams.set("code",code);
        if (typeof body.state === "string" && body.state.length <= 128) redirect.searchParams.set("state",body.state);
        return json({ ok: true, redirect_url: redirect.toString(), expires_in: 300, approved_scopes: scopes });
      }

      if (membership && url.pathname === "/api/federation/revoke" && request.method === "POST") {
        const parsed = await readBoundedJson(request);
        if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
        const clientId = parsed.value?.client_id;
        if (typeof clientId !== "string" || clientId.length > 100) return json({ error: "client_id_required" }, 400);
        const result = await env.DB.prepare("UPDATE federation_access_tokens SET revoked_at = ? WHERE app_id = (SELECT id FROM federation_apps WHERE client_id = ?) AND pet_id IN (SELECT id FROM pets WHERE pair_id = ?) AND revoked_at IS NULL")
          .bind(Date.now(),clientId,membership.pair_id).run();
        return json({ ok: true, revoked_tokens: result.meta.changes || 0 });
      }



      // Social identity is attached to the shared pet, not to an individual Telegram account.
      if (membership && url.pathname.startsWith("/api/social/")) {
        const pairId = membership.pair_id;
        const now = Date.now();
        const pet = await env.DB.prepare(
          "SELECT id, species_key, total_points, stage_key, hatched_at FROM pets WHERE pair_id = ?"
        ).bind(pairId).first<{id:string;species_key:string;total_points:number;stage_key:string;hatched_at:number|null}>();
        if (!pet) return json({ error: "pet_not_created_yet" }, 409);
        await env.DB.prepare(
          "INSERT OR IGNORE INTO social_pet_profiles (pet_id, pair_id, public_handle, display_name, visibility, created_at, updated_at) VALUES (?, ?, ?, ?, 'public', ?, ?)"
        ).bind(pet.id, pairId, "pet-"+pet.id.replace(/-/g,"").slice(0,10), "Питомец", now, now).run();

        if (url.pathname === "/api/social/profile" && request.method === "GET") {
          await env.DB.prepare("UPDATE social_pet_profiles SET updated_at = ? WHERE pet_id = ?").bind(now,pet.id).run();
          const profile = await env.DB.prepare(
            "SELECT p.id AS pet_id, s.public_handle, s.display_name, s.bio, s.visibility, p.total_points, p.stage_key, CASE WHEN p.hatched_at IS NOT NULL THEN p.species_key ELSE NULL END AS species_key, s.updated_at FROM pets p JOIN social_pet_profiles s ON s.pet_id = p.id WHERE p.id = ?"
          ).bind(pet.id).first();
          return json({ profile });
        }

        if (url.pathname === "/api/social/profile" && request.method === "PATCH") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const body = parsed.value as { display_name?: string; bio?: string; visibility?: string };
          const displayName = typeof body.display_name === "string" ? body.display_name.trim() : null;
          const bio = typeof body.bio === "string" ? body.bio.trim() : null;
          const visibility = body.visibility;
          if (displayName !== null && (displayName.length < 1 || displayName.length > 24)) return json({ error: "display_name_length_invalid" }, 400);
          if (bio !== null && bio.length > 120) return json({ error: "bio_too_long" }, 400);
          if (visibility !== undefined && !["public","friends","private"].includes(visibility)) return json({ error: "invalid_visibility" }, 400);
          await env.DB.prepare(
            "UPDATE social_pet_profiles SET display_name = COALESCE(?, display_name), bio = COALESCE(?, bio), visibility = COALESCE(?, visibility), updated_at = ? WHERE pet_id = ?"
          ).bind(displayName, bio, visibility || null, now, pet.id).run();
          return json({ ok: true });
        }


        if (url.pathname === "/api/social/discover" && request.method === "GET") {
          const query = (url.searchParams.get("q") || "").trim().replace(/^@/,"").slice(0,40);
          if (query.length < 3) return json({ error: "search_query_too_short" }, 400);
          const found = await env.DB.prepare(
            `SELECT p.id AS pet_id, s.public_handle, s.display_name, s.bio, p.stage_key, p.total_points, CASE WHEN p.hatched_at IS NOT NULL THEN p.species_key ELSE NULL END AS species_key
             FROM social_pet_profiles s JOIN pets p ON p.id = s.pet_id
             WHERE s.visibility = 'public' AND s.public_handle LIKE ? AND p.id <> ?
               AND NOT EXISTS (SELECT 1 FROM social_pet_blocks b WHERE (b.blocker_pet_id = ? AND b.blocked_pet_id = p.id) OR (b.blocker_pet_id = p.id AND b.blocked_pet_id = ?))
             ORDER BY s.updated_at DESC LIMIT 20`
          ).bind("%"+query+"%",pet.id,pet.id,pet.id).all();
          return json({ pets: found.results });
        }

        if (url.pathname === "/api/social/gifts" && request.method === "GET") {
          const gifts = await env.DB.prepare(
            "SELECT g.id, g.sender_pet_id, sender.display_name AS sender_name, g.recipient_pet_id, recipient.display_name AS recipient_name, g.item_id, catalog.title AS item_title, g.created_at FROM social_pet_gift_transfers g JOIN social_pet_profiles sender ON sender.pet_id = g.sender_pet_id JOIN social_pet_profiles recipient ON recipient.pet_id = g.recipient_pet_id JOIN shop_catalog catalog ON catalog.item_id = g.item_id WHERE g.sender_pet_id = ? OR g.recipient_pet_id = ? ORDER BY g.created_at DESC LIMIT 50"
          ).bind(pet.id,pet.id).all();
          return json({ gifts: gifts.results });
        }

        if (url.pathname === "/api/social/gifts" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const targetPetId = parsed.value?.recipient_pet_id;
          const itemId = parsed.value?.item_id;
          const idempotencyKey = parsed.value?.idempotency_key;
          if (typeof targetPetId !== "string" || targetPetId.length > 64 || targetPetId === pet.id ||
              typeof itemId !== "string" || itemId.length > 100 ||
              typeof idempotencyKey !== "string" || idempotencyKey.length < 8 || idempotencyKey.length > 80) {
            return json({ error: "recipient_item_and_idempotency_key_required" }, 400);
          }

          const prior = await env.DB.prepare(
            "SELECT id, recipient_pet_id, item_id FROM social_pet_gift_transfers WHERE sender_pair_id = ? AND idempotency_key = ?"
          ).bind(pairId,idempotencyKey).first<{id:string;recipient_pet_id:string;item_id:string}>();
          if (prior) {
            if (prior.recipient_pet_id === targetPetId && prior.item_id === itemId) {
              return json({ ok: true, gift_id: prior.id, duplicate: true });
            }
            return json({ error: "idempotency_key_already_used" }, 409);
          }

          const recipient = await env.DB.prepare(
            "SELECT pair_id FROM social_pet_profiles WHERE pet_id = ?"
          ).bind(targetPetId).first<{pair_id:string}>();
          if (!recipient || recipient.pair_id === pairId) return json({ error: "recipient_not_found" }, 404);

          const giftId = crypto.randomUUID();
          try {
            const result = await env.DB.batch([
              env.DB.prepare(
                "INSERT INTO social_pet_gift_transfers (id, idempotency_key, sender_pet_id, recipient_pet_id, sender_pair_id, recipient_pair_id, item_id, created_at) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM pair_inventory i JOIN shop_catalog c ON c.item_id = i.item_id WHERE i.pair_id = ? AND i.item_id = ? AND c.giftable = 1 AND c.category IN ('accessory','effect','skin','seasonal')) AND NOT EXISTS (SELECT 1 FROM pair_equipped_items e WHERE e.pair_id = ? AND e.item_id = ?) AND NOT EXISTS (SELECT 1 FROM pair_inventory WHERE pair_id = ? AND item_id = ?) AND EXISTS (SELECT 1 FROM social_friendships f WHERE f.pet_id = ? AND f.friend_pet_id = ?) AND NOT EXISTS (SELECT 1 FROM social_pet_blocks b WHERE (b.blocker_pet_id = ? AND b.blocked_pet_id = ?) OR (b.blocker_pet_id = ? AND b.blocked_pet_id = ?))"
              ).bind(giftId,idempotencyKey,pet.id,targetPetId,pairId,recipient.pair_id,itemId,now,pairId,itemId,pairId,itemId,recipient.pair_id,itemId,pet.id,targetPetId,pet.id,targetPetId,targetPetId,pet.id),
              env.DB.prepare(
                "DELETE FROM pair_inventory WHERE pair_id = ? AND item_id = ? AND EXISTS (SELECT 1 FROM social_pet_gift_transfers WHERE id = ?)"
              ).bind(pairId,itemId,giftId),
              env.DB.prepare(
                "INSERT INTO pair_inventory (pair_id, item_id, acquired_at, source) SELECT ?, ?, ?, 'event' WHERE EXISTS (SELECT 1 FROM social_pet_gift_transfers WHERE id = ?)"
              ).bind(recipient.pair_id,itemId,now,giftId)
            ]);
            if (!result[0]?.meta?.changes) return json({ error: "gift_requires_owned_unequipped_item_and_accepted_friendship" }, 409);
          } catch {
            const replay = await env.DB.prepare(
              "SELECT id, recipient_pet_id, item_id FROM social_pet_gift_transfers WHERE sender_pair_id = ? AND idempotency_key = ?"
            ).bind(pairId,idempotencyKey).first<{id:string;recipient_pet_id:string;item_id:string}>();
            if (replay && replay.recipient_pet_id === targetPetId && replay.item_id === itemId) {
              return json({ ok: true, gift_id: replay.id, duplicate: true });
            }
            return json({ error: "gift_transfer_conflict" }, 409);
          }
          return json({ ok: true, gift_id: giftId, recipient_pet_id: targetPetId, item_id: itemId }, 201);
        }

        if (url.pathname === "/api/social/friends" && request.method === "GET") {
          await env.DB.prepare("UPDATE social_friend_requests SET status = 'cancelled', updated_at = ? WHERE status = 'pending' AND expires_at <= ? AND (from_pet_id = ? OR to_pet_id = ?)").bind(now,now,pet.id,pet.id).run();
          const rows = await env.DB.prepare(
            `SELECT f.id AS friendship_id, f.friend_pet_id AS pet_id, sp.public_handle, sp.display_name,
             CASE WHEN p.hatched_at IS NOT NULL THEN p.species_key ELSE NULL END AS species_key,
             p.stage_key, p.total_points, CASE WHEN sp.updated_at > ? THEN 1 ELSE 0 END AS is_online,
             f.friendship_level, f.created_at, f.last_interaction_at
             FROM social_friendships f
             JOIN social_pet_profiles sp ON sp.pet_id = f.friend_pet_id
             JOIN pets p ON p.id = f.friend_pet_id
             WHERE f.pet_id = ? AND NOT EXISTS (
               SELECT 1 FROM social_pet_blocks b
               WHERE (b.blocker_pet_id = f.pet_id AND b.blocked_pet_id = f.friend_pet_id)
                  OR (b.blocker_pet_id = f.friend_pet_id AND b.blocked_pet_id = f.pet_id)
             )
             ORDER BY is_online DESC, f.friendship_level DESC, f.last_interaction_at DESC LIMIT 100`
          ).bind(now-90000,pet.id).all();
          const incoming = await env.DB.prepare(
            "SELECT r.id, r.from_pet_id, sp.public_handle, sp.display_name, r.created_at, r.expires_at FROM social_friend_requests r JOIN social_pet_profiles sp ON sp.pet_id = r.from_pet_id WHERE r.to_pet_id = ? AND r.status = 'pending' AND r.expires_at > ? ORDER BY r.created_at DESC LIMIT 50"
          ).bind(pet.id,now).all();
          const outgoing = await env.DB.prepare(
            "SELECT r.id, r.to_pet_id, sp.public_handle, sp.display_name, r.created_at, r.expires_at FROM social_friend_requests r JOIN social_pet_profiles sp ON sp.pet_id = r.to_pet_id WHERE r.from_pet_id = ? AND r.status = 'pending' AND r.expires_at > ? ORDER BY r.created_at DESC LIMIT 50"
          ).bind(pet.id,now).all();
          return json({ friends: rows.results, incoming: incoming.results, outgoing: outgoing.results });
        }

        if (url.pathname === "/api/social/friends/request" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const targetId = parsed.value?.pet_id;
          if (typeof targetId !== "string" || targetId.length > 64 || targetId === pet.id) return json({ error: "invalid_target_pet" }, 400);
          const target = await env.DB.prepare(
            "SELECT s.visibility, EXISTS (SELECT 1 FROM social_pet_blocks b WHERE (b.blocker_pet_id = ? AND b.blocked_pet_id = s.pet_id) OR (b.blocker_pet_id = s.pet_id AND b.blocked_pet_id = ?)) AS blocked FROM social_pet_profiles s WHERE s.pet_id = ?"
          ).bind(pet.id,pet.id,targetId).first<{visibility:string;blocked:number}>();
          if (!target || target.visibility === "private" || target.blocked) return json({ error: "pet_not_found" }, 404);
          await env.DB.prepare("UPDATE social_friend_requests SET status = 'cancelled', updated_at = ? WHERE status = 'pending' AND expires_at <= ? AND ((from_pet_id = ? AND to_pet_id = ?) OR (from_pet_id = ? AND to_pet_id = ?))")
            .bind(now,now,pet.id,targetId,targetId,pet.id).run();
          const existing = await env.DB.prepare(
            "SELECT id, status FROM social_friend_requests WHERE (from_pet_id = ? AND to_pet_id = ?) OR (from_pet_id = ? AND to_pet_id = ?) ORDER BY created_at DESC LIMIT 1"
          ).bind(pet.id,targetId,targetId,pet.id).first<{id:string;status:string}>();
          if (existing?.status === "accepted") return json({ error: "already_friends" }, 409);
          if (existing?.status === "pending") return json({ error: "friend_request_exists" }, 409);
          const requestId = crypto.randomUUID();
          try {
            const inserted = await env.DB.prepare(
              "INSERT INTO social_friend_requests (id, from_pet_id, to_pet_id, status, created_at, updated_at, expires_at) SELECT ?, ?, ?, 'pending', ?, ?, ? WHERE (SELECT COUNT(*) FROM social_friend_requests WHERE from_pet_id = ? AND created_at > ?) < 20"
            ).bind(requestId,pet.id,targetId,now,now,now+7*86400000,pet.id,now-86400000).run();
            if (!inserted.meta.changes) return json({ error: "friend_request_daily_limit" }, 429);
          } catch { return json({ error: "friend_request_conflict" }, 409); }
          return json({ ok: true, request_id: requestId, remaining_daily: Math.max(0,19-Number(await env.DB.prepare("SELECT COUNT(*) AS n FROM social_friend_requests WHERE from_pet_id = ? AND created_at > ?").bind(pet.id,now-86400000).first<{n:number}>().then(x=>x?.n||0))) }, 201);
        }

        if (url.pathname === "/api/social/friends/cancel" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const requestId = parsed.value?.request_id;
          if (typeof requestId !== "string" || requestId.length > 64) return json({ error: "invalid_request_id" }, 400);
          const cancelled = await env.DB.prepare("UPDATE social_friend_requests SET status = 'cancelled', updated_at = ? WHERE id = ? AND from_pet_id = ? AND status = 'pending' AND expires_at > ?")
            .bind(now,requestId,pet.id,now).run();
          if (!cancelled.meta.changes) return json({ error: "pending_request_not_found" }, 404);
          return json({ ok: true, status: "cancelled" });
        }

        if (url.pathname === "/api/social/friends/respond" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const requestId = parsed.value?.request_id;
          const accept = parsed.value?.accept;
          if (typeof requestId !== "string" || typeof accept !== "boolean") return json({ error: "request_id_and_accept_required" }, 400);
          const req = await env.DB.prepare("SELECT id, from_pet_id, to_pet_id FROM social_friend_requests WHERE id = ? AND to_pet_id = ? AND status = 'pending' AND expires_at > ?")
            .bind(requestId, pet.id, now).first<{id:string;from_pet_id:string;to_pet_id:string}>();
          if (!req) return json({ error: "pending_request_not_found" }, 404);
          if (accept) {
            const friendshipId = crypto.randomUUID();
            const reciprocalId = crypto.randomUUID();
            const result = await env.DB.batch([
              env.DB.prepare("UPDATE social_friend_requests SET status = 'accepted', updated_at = ? WHERE id = ? AND to_pet_id = ? AND status = 'pending' AND expires_at > ?").bind(now,requestId,pet.id,now),
              env.DB.prepare("INSERT OR IGNORE INTO social_friendships (id, pet_id, friend_pet_id, friendship_level, created_at, last_interaction_at, last_progress_at) SELECT ?, ?, ?, 1, ?, ?, ? WHERE EXISTS (SELECT 1 FROM social_friend_requests WHERE id = ? AND status = 'accepted')").bind(friendshipId,req.from_pet_id,req.to_pet_id,now,now,now,requestId),
              env.DB.prepare("INSERT OR IGNORE INTO social_friendships (id, pet_id, friend_pet_id, friendship_level, created_at, last_interaction_at, last_progress_at) SELECT ?, ?, ?, 1, ?, ?, ? WHERE EXISTS (SELECT 1 FROM social_friend_requests WHERE id = ? AND status = 'accepted')").bind(reciprocalId,req.to_pet_id,req.from_pet_id,now,now,now,requestId)
            ]);
            if (!result[0]?.meta?.changes) return json({ error: "request_already_handled" }, 409);
          } else {
            const declined = await env.DB.prepare("UPDATE social_friend_requests SET status = 'declined', updated_at = ? WHERE id = ? AND to_pet_id = ? AND status = 'pending' AND expires_at > ?").bind(now,requestId,pet.id,now).run();
            if (!declined.meta.changes) return json({ error: "request_already_handled" }, 409);
          }
          return json({ ok: true, status: accept ? "accepted" : "declined" });
        }

        if (url.pathname === "/api/social/safety/blocks" && request.method === "GET") {
          const rows = await env.DB.prepare(
            "SELECT b.blocked_pet_id AS pet_id, sp.public_handle, sp.display_name, b.created_at FROM social_pet_blocks b JOIN social_pet_profiles sp ON sp.pet_id = b.blocked_pet_id WHERE b.blocker_pet_id = ? ORDER BY b.created_at DESC LIMIT 200"
          ).bind(pet.id).all();
          return json({ blocks: rows.results });
        }

        if (url.pathname === "/api/social/safety/mutes" && request.method === "GET") {
          const rows = await env.DB.prepare(
            "SELECT m.muted_pet_id AS pet_id, sp.public_handle, sp.display_name, m.created_at FROM social_pet_mutes m JOIN social_pet_profiles sp ON sp.pet_id = m.muted_pet_id WHERE m.muter_pet_id = ? ORDER BY m.created_at DESC LIMIT 200"
          ).bind(pet.id).all();
          return json({ mutes: rows.results });
        }

        if (url.pathname === "/api/social/safety/block" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const targetId = parsed.value?.pet_id;
          if (typeof targetId !== "string" || targetId.length > 64 || targetId === pet.id) return json({ error: "invalid_target_pet" }, 400);
          const exists = await env.DB.prepare("SELECT 1 AS ok FROM pets WHERE id = ?").bind(targetId).first();
          if (!exists) return json({ error: "pet_not_found" }, 404);
          await env.DB.batch([
            env.DB.prepare("INSERT OR IGNORE INTO social_pet_blocks (blocker_pet_id, blocked_pet_id, created_at) VALUES (?, ?, ?)").bind(pet.id,targetId,now),
            env.DB.prepare("DELETE FROM social_friendships WHERE (pet_id = ? AND friend_pet_id = ?) OR (pet_id = ? AND friend_pet_id = ?)").bind(pet.id,targetId,targetId,pet.id),
            env.DB.prepare("UPDATE social_friend_requests SET status = 'cancelled', updated_at = ? WHERE status = 'pending' AND ((from_pet_id = ? AND to_pet_id = ?) OR (from_pet_id = ? AND to_pet_id = ?))").bind(now,pet.id,targetId,targetId,pet.id),
            env.DB.prepare("DELETE FROM social_room_members WHERE pet_id = ? AND room_id IN (SELECT room_id FROM social_room_members WHERE pet_id = ?)").bind(targetId,pet.id)
          ]);
          return json({ ok: true, blocked: true });
        }

        if (url.pathname === "/api/social/safety/unblock" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const targetId = parsed.value?.pet_id;
          if (typeof targetId !== "string" || targetId.length > 64) return json({ error: "invalid_target_pet" }, 400);
          await env.DB.prepare("DELETE FROM social_pet_blocks WHERE blocker_pet_id = ? AND blocked_pet_id = ?").bind(pet.id,targetId).run();
          return json({ ok: true, blocked: false });
        }

        if (url.pathname === "/api/social/safety/mute" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const targetId = parsed.value?.pet_id;
          if (typeof targetId !== "string" || targetId.length > 64 || targetId === pet.id) return json({ error: "invalid_target_pet" }, 400);
          const exists = await env.DB.prepare("SELECT 1 AS ok FROM pets WHERE id = ?").bind(targetId).first();
          if (!exists) return json({ error: "pet_not_found" }, 404);
          await env.DB.prepare("INSERT OR IGNORE INTO social_pet_mutes (muter_pet_id, muted_pet_id, created_at) VALUES (?, ?, ?)").bind(pet.id,targetId,now).run();
          return json({ ok: true, muted: true });
        }

        if (url.pathname === "/api/social/safety/unmute" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const targetId = parsed.value?.pet_id;
          if (typeof targetId !== "string" || targetId.length > 64) return json({ error: "invalid_target_pet" }, 400);
          await env.DB.prepare("DELETE FROM social_pet_mutes WHERE muter_pet_id = ? AND muted_pet_id = ?").bind(pet.id,targetId).run();
          return json({ ok: true, muted: false });
        }

        if (url.pathname === "/api/social/safety/report" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const targetId = typeof parsed.value?.pet_id === "string" ? parsed.value.pet_id : null;
          const roomId = typeof parsed.value?.room_id === "string" ? parsed.value.room_id : null;
          const category = parsed.value?.category;
          const details = typeof parsed.value?.details === "string" ? parsed.value.details.trim().slice(0,300) : "";
          if ((!targetId && !roomId) || (targetId && targetId.length > 64) || (roomId && roomId.length > 100) ||
              !["spam","harassment","inappropriate","impersonation","other"].includes(category) || targetId === pet.id) return json({ error: "invalid_report" }, 400);
          if (targetId && !(await env.DB.prepare("SELECT 1 AS ok FROM pets WHERE id = ?").bind(targetId).first())) return json({ error: "pet_not_found" }, 404);
          if (roomId && !(await env.DB.prepare("SELECT 1 AS ok FROM social_rooms WHERE id = ?").bind(roomId).first())) return json({ error: "room_not_found" }, 404);
          const reportId = crypto.randomUUID();
          // Enforce the rolling daily quota in the INSERT itself. A separate
          // COUNT followed by INSERT lets concurrent requests exceed the cap.
          const inserted = await env.DB.prepare(
            "INSERT INTO social_content_reports (id, reporter_pet_id, target_pet_id, room_id, category, details, created_at) SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM social_content_reports WHERE reporter_pet_id = ? AND created_at > ?) < 5"
          ).bind(reportId,pet.id,targetId,roomId,category,details,now,pet.id,now-86400000).run();
          if (!inserted.meta.changes) return json({ error: "report_limit_reached" }, 429);
          return json({ ok: true, report_id: reportId }, 201);
        }

        if (url.pathname === "/api/social/rooms" && request.method === "GET") {
          const rooms = await env.DB.prepare(
            "SELECT r.id, r.title, r.theme_key, r.visibility, r.capacity, r.owner_pet_id, sp.display_name AS host_name, (SELECT COUNT(*) FROM social_room_members m WHERE m.room_id = r.id AND m.last_seen_at > ?) AS occupants FROM social_rooms r JOIN social_pet_profiles sp ON sp.pet_id = r.owner_pet_id WHERE r.visibility = 'public' AND r.status = 'open' ORDER BY r.updated_at DESC LIMIT 40"
          ).bind(now - 90000).all();
          const mine = await env.DB.prepare(
            "SELECT r.id, r.title, r.theme_key, r.visibility, CASE WHEN r.owner_pet_id = ? THEN r.invite_code ELSE NULL END AS invite_code, r.owner_pet_id FROM social_rooms r JOIN social_room_members m ON m.room_id = r.id WHERE m.pet_id = ? AND r.status = 'open' ORDER BY r.updated_at DESC LIMIT 20"
          ).bind(pet.id,pet.id).all();
          return json({ public_rooms: rooms.results, my_rooms: mine.results });
        }

        if (url.pathname === "/api/social/rooms" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const body = parsed.value as { title?: string; theme_key?: string; visibility?: string; capacity?: number };
          const title = typeof body.title === "string" ? body.title.trim() : "Уютная комната";
          const theme = typeof body.theme_key === "string" ? body.theme_key : "cozy";
          const visibility = body.visibility === "private" ? "private" : "public";
          const capacity = Number(body.capacity || 8);
          if (!title || title.length > 40 || !["cozy","beach","disco","space","forest","winter","halloween","birthday","picnic"].includes(theme) || !Number.isInteger(capacity) || capacity < 2 || capacity > 24) return json({ error: "invalid_room_settings" }, 400);
          const active = await isPairPremium(env,pairId,now);
          if (visibility === "private" && !active) return json({ error: "premium_required" }, 403);
          const premiumThemes = ["disco","space","halloween","birthday"];
          if (!active && (capacity > 8 || premiumThemes.includes(theme))) return json({ error: "premium_required" }, 403);
          const owned = await env.DB.prepare("SELECT COUNT(*) AS n FROM social_rooms WHERE owner_pet_id = ? AND status = 'open'").bind(pet.id).first<{n:number}>();
          if (Number(owned?.n || 0) >= (active ? 5 : 1)) return json({ error: "room_limit_reached" }, 403);
          const id = crypto.randomUUID();
          const inviteCode = crypto.randomUUID().replace(/-/g,"");
          await env.DB.batch([
            env.DB.prepare("INSERT INTO social_rooms (id, owner_pet_id, title, theme_key, visibility, invite_code, capacity, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)")
              .bind(id,pet.id,title,theme,visibility,inviteCode,capacity,now,now),
            env.DB.prepare("INSERT INTO social_room_members (room_id, pet_id, pair_id, presence_state, last_seen_at, joined_at) VALUES (?, ?, ?, 'idle', ?, ?)").bind(id,pet.id,pairId,now,now)
          ]);
          return json({ ok: true, room_id: id, invite_code: inviteCode, visibility }, 201);
        }


        if (url.pathname === "/api/social/rooms/invite/rotate" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const roomId = parsed.value?.room_id;
          if (typeof roomId !== "string" || roomId.length > 100) return json({ error: "room_id_required" }, 400);
          const nextInviteCode = crypto.randomUUID().replace(/-/g,"");
          const rotated = await env.DB.prepare(
            "UPDATE social_rooms SET invite_code = ?, updated_at = ? WHERE id = ? AND owner_pet_id = ? AND visibility = 'private' AND status = 'open'"
          ).bind(nextInviteCode,now,roomId,pet.id).run();
          if (!rotated.meta.changes) return json({ error: "owned_private_room_not_found" }, 404);
          return json({ ok: true, room_id: roomId, invite_code: nextInviteCode });
        }
        if (url.pathname === "/api/social/parties" && request.method === "GET") {
          const parties = await env.DB.prepare(
            "SELECT e.id, e.owner_pet_id, e.title, e.theme_key, e.starts_at, e.ends_at, e.status, r.id AS room_id, r.title AS room_title FROM social_parties e JOIN social_rooms r ON r.id = e.room_id WHERE e.status IN ('scheduled','live') AND (r.visibility = 'public' OR e.owner_pet_id = ? OR EXISTS (SELECT 1 FROM social_room_members m WHERE m.room_id = r.id AND m.pet_id = ?)) ORDER BY COALESCE(e.starts_at, e.created_at) LIMIT 40"
          ).bind(pet.id,pet.id).all();
          return json({ parties: parties.results });
        }

        if (url.pathname === "/api/social/parties" && request.method === "POST") {
          const active = await isPairPremium(env,pairId,now);
          if (!active) return json({ error: "premium_required" }, 403);
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const body = parsed.value as { title?: string; theme_key?: string; starts_at?: number; capacity?: number };
          const title = typeof body.title === "string" ? body.title.trim() : "Вечеринка питомцев";
          const theme = typeof body.theme_key === "string" ? body.theme_key : "birthday";
          const startsAt = body.starts_at === undefined ? now : Number(body.starts_at);
          const capacity = Number(body.capacity || 16);
          if (!title || title.length > 40 || !["beach","disco","pajama","birthday","new_year","halloween","space","picnic","animal_club"].includes(theme) || !Number.isSafeInteger(startsAt) || startsAt < now-60000 || startsAt > now+90*86400000 || !Number.isInteger(capacity) || capacity < 2 || capacity > 24) return json({ error: "invalid_party_settings" }, 400);
          const roomId = crypto.randomUUID();
          const partyId = crypto.randomUUID();
          const inviteCode = crypto.randomUUID().replace(/-/g,"");
          await env.DB.batch([
            env.DB.prepare("INSERT INTO social_rooms (id, owner_pet_id, title, theme_key, visibility, invite_code, capacity, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'private', ?, ?, 'open', ?, ?)").bind(roomId,pet.id,title,theme,inviteCode,capacity,now,now),
            env.DB.prepare("INSERT INTO social_room_members (room_id, pet_id, pair_id, presence_state, last_seen_at, joined_at) VALUES (?, ?, ?, 'cheer', ?, ?)").bind(roomId,pet.id,pairId,now,now),
            env.DB.prepare("INSERT INTO social_parties (id, owner_pet_id, room_id, title, theme_key, starts_at, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'scheduled', ?)").bind(partyId,pet.id,roomId,title,theme,startsAt,now)
          ]);
          return json({ ok: true, party_id: partyId, room_id: roomId, invite_code: inviteCode, starts_at: startsAt }, 201);
        }

        if (url.pathname === "/api/social/party-invitations" && request.method === "GET") {
          await env.DB.prepare("UPDATE social_party_invitations SET status = 'revoked', updated_at = ? WHERE invitee_pet_id = ? AND status = 'pending' AND expires_at <= ?").bind(now,pet.id,now).run();
          await env.DB.prepare("UPDATE social_party_invitations SET status = 'revoked', updated_at = ? WHERE inviter_pet_id = ? AND status = 'pending' AND expires_at <= ?").bind(now,pet.id,now).run();
          const incoming = await env.DB.prepare(
            "SELECT i.id, i.party_id, i.inviter_pet_id, sp.display_name AS inviter_name, sp.public_handle AS inviter_handle, e.title, e.theme_key, e.starts_at, r.id AS room_id, r.title AS room_title FROM social_party_invitations i JOIN social_parties e ON e.id = i.party_id JOIN social_rooms r ON r.id = e.room_id JOIN social_pet_profiles sp ON sp.pet_id = i.inviter_pet_id WHERE i.invitee_pet_id = ? AND i.status = 'pending' AND i.expires_at > ? ORDER BY i.created_at DESC LIMIT 50"
          ).bind(pet.id,now).all();
          const outgoing = await env.DB.prepare(
            "SELECT i.id, i.party_id, i.invitee_pet_id, sp.display_name AS invitee_name, sp.public_handle AS invitee_handle, e.title, e.theme_key, e.starts_at, i.expires_at FROM social_party_invitations i JOIN social_parties e ON e.id = i.party_id JOIN social_pet_profiles sp ON sp.pet_id = i.invitee_pet_id WHERE i.inviter_pet_id = ? AND i.status = 'pending' AND i.expires_at > ? ORDER BY i.created_at DESC LIMIT 50"
          ).bind(pet.id,now).all();
          return json({ incoming: incoming.results, outgoing: outgoing.results });
        }

        if (url.pathname === "/api/social/parties/invite" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const partyId = parsed.value?.party_id;
          const inviteeId = parsed.value?.pet_id;
          if (typeof partyId !== "string" || typeof inviteeId !== "string" || inviteeId.length > 64 || inviteeId === pet.id) return json({ error: "invalid_party_invitation" }, 400);
          const party = await env.DB.prepare("SELECT id, starts_at FROM social_parties WHERE id = ? AND owner_pet_id = ? AND status IN ('scheduled','live')").bind(partyId,pet.id).first<{id:string;starts_at:number|null}>();
          if (!party) return json({ error: "party_not_found_or_not_owner" }, 404);
          const relationship = await env.DB.prepare(
            "SELECT 1 AS ok FROM social_friendships f WHERE f.pet_id = ? AND f.friend_pet_id = ? AND NOT EXISTS (SELECT 1 FROM social_pet_blocks b WHERE (b.blocker_pet_id = ? AND b.blocked_pet_id = ?) OR (b.blocker_pet_id = ? AND b.blocked_pet_id = ?))"
          ).bind(pet.id,inviteeId,pet.id,inviteeId,inviteeId,pet.id).first();
          if (!relationship) return json({ error: "party_invites_require_unblocked_friends" }, 403);
          await env.DB.prepare("UPDATE social_party_invitations SET status = 'revoked', updated_at = ? WHERE party_id = ? AND invitee_pet_id = ? AND status = 'pending' AND expires_at <= ?")
            .bind(now,partyId,inviteeId,now).run();
          const inviteId = crypto.randomUUID();
          const expiresAt = Math.max(now + 86400000, Number(party.starts_at || now) + 7 * 86400000);
          try {
            const inserted = await env.DB.prepare(
              "INSERT INTO social_party_invitations (id, party_id, inviter_pet_id, invitee_pet_id, status, created_at, updated_at, expires_at) SELECT ?, ?, ?, ?, 'pending', ?, ?, ? WHERE (SELECT COUNT(*) FROM social_party_invitations WHERE inviter_pet_id = ? AND created_at > ?) < 20"
            ).bind(inviteId,partyId,pet.id,inviteeId,now,now,expiresAt,pet.id,now-86400000).run();
            if (!inserted.meta.changes) return json({ error: "party_invitation_daily_limit" }, 429);
          } catch { return json({ error: "party_invitation_already_pending" }, 409); }
          return json({ ok: true, invitation_id: inviteId }, 201);
        }

        if (url.pathname === "/api/social/parties/revoke" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const invitationId = parsed.value?.invitation_id;
          if (typeof invitationId !== "string" || invitationId.length > 64) return json({ error: "invalid_invitation_id" }, 400);
          const revoked = await env.DB.prepare("UPDATE social_party_invitations SET status = 'revoked', updated_at = ? WHERE id = ? AND inviter_pet_id = ? AND status = 'pending' AND expires_at > ?")
            .bind(now,invitationId,pet.id,now).run();
          if (!revoked.meta.changes) return json({ error: "pending_party_invitation_not_found" }, 404);
          return json({ ok: true, status: "revoked" });
        }

        if (url.pathname === "/api/social/parties/manage" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const partyId = parsed.value?.party_id;
          const action = parsed.value?.action;
          if (typeof partyId !== "string" || partyId.length > 100 || !["cancel","end"].includes(action)) return json({ error: "invalid_party_management" }, 400);
          const party = await env.DB.prepare("SELECT id, room_id, status FROM social_parties WHERE id = ? AND owner_pet_id = ?")
            .bind(partyId,pet.id).first<{id:string;room_id:string;status:string}>();
          if (!party) return json({ error: "owned_party_not_found" }, 404);
          if (!["scheduled","live"].includes(party.status)) return json({ error: "party_already_finished" }, 409);
          const nextStatus = action === "cancel" ? "cancelled" : "ended";
          const partyCloseResults = await env.DB.batch([
            env.DB.prepare("UPDATE social_parties SET status = ? WHERE id = ? AND owner_pet_id = ? AND status IN ('scheduled','live')").bind(nextStatus,partyId,pet.id),
            env.DB.prepare("UPDATE social_party_invitations SET status = 'revoked', updated_at = ? WHERE party_id = ? AND status = 'pending' AND EXISTS (SELECT 1 FROM social_parties WHERE id = ? AND owner_pet_id = ? AND status = ?)").bind(now,partyId,partyId,pet.id,nextStatus),
            env.DB.prepare("UPDATE social_rooms SET status = 'closed', updated_at = ? WHERE id = ? AND EXISTS (SELECT 1 FROM social_parties WHERE id = ? AND owner_pet_id = ? AND status = ?)").bind(now,party.room_id,partyId,pet.id,nextStatus),
            env.DB.prepare("DELETE FROM social_room_members WHERE room_id = ? AND EXISTS (SELECT 1 FROM social_parties WHERE id = ? AND owner_pet_id = ? AND status = ?)").bind(party.room_id,partyId,pet.id,nextStatus)
          ]);
          if (!partyCloseResults[0]?.meta?.changes) return json({ error: "party_already_finished" }, 409);
          const roomStub = env.SOCIAL_ROOMS.get(env.SOCIAL_ROOMS.idFromName("social-room:" + party.room_id));
          await roomStub.fetch("https://room.internal/moderate/close?room_id=" + encodeURIComponent(party.room_id), {
            method: "POST",
            headers: { "x-room-session-secret": env.ROOM_SESSION_SECRET || "", "content-type": "application/json" },
            body: "{}"
          });
          return json({ ok: true, party_id: partyId, status: nextStatus });
        }

        if (url.pathname === "/api/social/parties/respond" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const invitationId = parsed.value?.invitation_id;
          const accept = parsed.value?.accept;
          if (typeof invitationId !== "string" || typeof accept !== "boolean") return json({ error: "invitation_id_and_accept_required" }, 400);
          const invitation = await env.DB.prepare(
            "SELECT i.id, i.party_id, i.inviter_pet_id, i.invitee_pet_id, p.room_id, p.status, r.capacity, r.status AS room_status, r.is_locked FROM social_party_invitations i JOIN social_parties p ON p.id = i.party_id JOIN social_rooms r ON r.id = p.room_id WHERE i.id = ? AND i.invitee_pet_id = ? AND i.status = 'pending' AND i.expires_at > ?"
          ).bind(invitationId,pet.id,now).first<{id:string;party_id:string;inviter_pet_id:string;invitee_pet_id:string;room_id:string;status:string;capacity:number;room_status:string;is_locked:number}>();
          if (!invitation) return json({ error: "pending_party_invitation_not_found" }, 404);
          if (!accept) {
            const declined = await env.DB.prepare("UPDATE social_party_invitations SET status = 'declined', updated_at = ? WHERE id = ? AND invitee_pet_id = ? AND status = 'pending' AND expires_at > ?").bind(now,invitationId,pet.id,now).run();
            if (!declined.meta.changes) return json({ error: "invitation_already_handled" }, 409);
            return json({ ok: true, status: "declined" });
          }
          if (!["scheduled","live"].includes(invitation.status) || invitation.room_status !== "open" || invitation.is_locked) return json({ error: "party_no_longer_available" }, 409);
          const blocked = await env.DB.prepare("SELECT 1 AS blocked FROM social_pet_blocks WHERE (blocker_pet_id = ? AND blocked_pet_id = ?) OR (blocker_pet_id = ? AND blocked_pet_id = ?)").bind(pet.id,invitation.inviter_pet_id,invitation.inviter_pet_id,pet.id).first();
          if (blocked) return json({ error: "party_inviter_blocked" }, 403);
          const results = await env.DB.batch([
            env.DB.prepare("UPDATE social_party_invitations SET status = 'accepted', updated_at = ? WHERE id = ? AND invitee_pet_id = ? AND status = 'pending' AND expires_at > ? AND EXISTS (SELECT 1 FROM social_parties p JOIN social_rooms r ON r.id = p.room_id WHERE p.id = social_party_invitations.party_id AND p.status IN ('scheduled','live') AND r.status = 'open' AND r.is_locked = 0 AND (SELECT COUNT(*) FROM social_room_members m WHERE m.room_id = r.id AND m.last_seen_at > ? AND m.pet_id <> ?) < r.capacity AND NOT EXISTS (SELECT 1 FROM social_pet_blocks b WHERE (b.blocker_pet_id = ? AND b.blocked_pet_id = social_party_invitations.inviter_pet_id) OR (b.blocker_pet_id = social_party_invitations.inviter_pet_id AND b.blocked_pet_id = ?)))")
              .bind(now,invitationId,pet.id,now,now-90000,pet.id,pet.id,pet.id),
            env.DB.prepare("INSERT INTO social_room_members (room_id, pet_id, pair_id, presence_state, last_seen_at, joined_at) SELECT ?, ?, ?, 'cheer', ?, ? WHERE EXISTS (SELECT 1 FROM social_party_invitations WHERE id = ? AND invitee_pet_id = ? AND status = 'accepted') ON CONFLICT(room_id, pet_id) DO UPDATE SET last_seen_at = excluded.last_seen_at")
              .bind(invitation.room_id,pet.id,pairId,now,now,invitationId,pet.id)
          ]);
          if (!results[0]?.meta?.changes) return json({ error: "party_room_full_or_invitation_handled" }, 409);
          return json({ ok: true, status: "accepted", room_id: invitation.room_id });
        }

        if (url.pathname === "/api/social/clubs" && request.method === "GET") {
          const clubs = await env.DB.prepare("SELECT c.id, c.slug, c.title, c.description, c.visibility, (SELECT COUNT(*) FROM social_club_members m WHERE m.club_id = c.id) AS member_count, (SELECT m.role FROM social_club_members m WHERE m.club_id = c.id AND m.pet_id = ?) AS my_role FROM social_clubs c WHERE c.visibility = 'public' ORDER BY c.updated_at DESC LIMIT 50").bind(pet.id).all();
          return json({ clubs: clubs.results });
        }


        if (url.pathname === "/api/social/clubs/members" && request.method === "GET") {
          const clubId = url.searchParams.get("club_id") || "";
          if (!clubId) return json({ error: "club_id_required" }, 400);
          const access = await env.DB.prepare(
            "SELECT role FROM social_club_members WHERE club_id = ? AND pet_id = ?"
          ).bind(clubId,pet.id).first<{role:string}>();
          if (!access) return json({ error: "club_membership_required" }, 403);
          const members = await env.DB.prepare(
            "SELECT m.pet_id, m.role, m.joined_at, p.display_name, p.public_handle FROM social_club_members m LEFT JOIN social_pet_profiles p ON p.pet_id = m.pet_id WHERE m.club_id = ? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'moderator' THEN 1 ELSE 2 END, m.joined_at LIMIT 100"
          ).bind(clubId).all();
          return json({ members: members.results, my_role: access.role });
        }

        if (url.pathname === "/api/social/clubs/moderate" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const clubId = parsed.value?.club_id;
          const targetPetId = parsed.value?.target_pet_id;
          const action = parsed.value?.action;
          const role = parsed.value?.role;
          if (typeof clubId !== "string" || typeof targetPetId !== "string" ||
              !["set_role","remove"].includes(action)) {
            return json({ error: "club_target_and_valid_action_required" }, 400);
          }
          if (targetPetId === pet.id) return json({ error: "cannot_moderate_self" }, 400);
          const actor = await env.DB.prepare(
            "SELECT role FROM social_club_members WHERE club_id = ? AND pet_id = ?"
          ).bind(clubId,pet.id).first<{role:string}>();
          if (!actor || !["owner","moderator"].includes(actor.role)) {
            return json({ error: "club_moderator_required" }, 403);
          }
          const target = await env.DB.prepare(
            "SELECT role FROM social_club_members WHERE club_id = ? AND pet_id = ?"
          ).bind(clubId,targetPetId).first<{role:string}>();
          if (!target) return json({ error: "club_member_not_found" }, 404);
          if (target.role === "owner") return json({ error: "club_owner_is_protected" }, 403);

          if (action === "set_role") {
            if (actor.role !== "owner") return json({ error: "club_owner_required_for_role_changes" }, 403);
            if (role !== "member" && role !== "moderator") return json({ error: "invalid_club_role" }, 400);
            const changed = await env.DB.prepare(
              "UPDATE social_club_members SET role = ? WHERE club_id = ? AND pet_id = ? AND role <> 'owner' AND EXISTS (SELECT 1 FROM social_club_members actor WHERE actor.club_id = ? AND actor.pet_id = ? AND actor.role = 'owner')"
            ).bind(role,clubId,targetPetId,clubId,pet.id).run();
            if (!changed.meta.changes) return json({ error: "club_member_not_found" }, 404);
            return json({ ok: true, target_pet_id: targetPetId, role });
          }

          if (actor.role !== "owner" && target.role !== "member") {
            return json({ error: "moderators_can_remove_members_only" }, 403);
          }
          const removed = await env.DB.prepare(
            "DELETE FROM social_club_members WHERE club_id = ? AND pet_id = ? AND role <> 'owner' AND EXISTS (SELECT 1 FROM social_club_members actor WHERE actor.club_id = ? AND actor.pet_id = ? AND (actor.role = 'owner' OR (actor.role = 'moderator' AND social_club_members.role = 'member')))"
          ).bind(clubId,targetPetId,clubId,pet.id).run();
          if (!removed.meta.changes) return json({ error: "club_member_not_found" }, 404);
          return json({ ok: true, removed: targetPetId });
        }

        if (url.pathname === "/api/social/clubs/join" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const clubId = parsed.value?.club_id;
          if (typeof clubId !== "string") return json({ error: "club_id_required" }, 400);
          const club = await env.DB.prepare("SELECT id, visibility FROM social_clubs WHERE id = ?").bind(clubId).first<{id:string;visibility:string}>();
          if (!club || club.visibility !== "public") return json({ error: "club_not_found" }, 404);
          await env.DB.prepare("INSERT OR IGNORE INTO social_club_members (club_id, pet_id, role, joined_at) VALUES (?, ?, 'member', ?)").bind(clubId,pet.id,now).run();
          return json({ ok: true, club_id: clubId });
        }

        if (url.pathname === "/api/social/clubs/leave" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const clubId = parsed.value?.club_id;
          if (typeof clubId !== "string") return json({ error: "club_id_required" }, 400);
          const result = await env.DB.prepare("DELETE FROM social_club_members WHERE club_id = ? AND pet_id = ? AND role <> 'owner'").bind(clubId,pet.id).run();
          return json({ ok: true, left: Boolean(result.meta.changes) });
        }

        if (url.pathname === "/api/social/clubs" && request.method === "POST") {
          const active = await isPairPremium(env,pairId,now);
          if (!active) return json({ error: "premium_required" }, 403);
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const title = typeof parsed.value?.title === "string" ? parsed.value.title.trim() : "";
          const description = typeof parsed.value?.description === "string" ? parsed.value.description.trim() : "";
          const slug = typeof parsed.value?.slug === "string" ? parsed.value.slug.toLowerCase().replace(/[^a-z0-9-]/g,"").slice(0,32) : "";
          if (title.length < 3 || title.length > 36 || description.length > 160 || slug.length < 3) return json({ error: "invalid_club_details" }, 400);
          const clubId = crypto.randomUUID();
          try {
            await env.DB.batch([
              env.DB.prepare("INSERT INTO social_clubs (id, owner_pet_id, slug, title, description, visibility, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'public', ?, ?)").bind(clubId,pet.id,slug,title,description,now,now),
              env.DB.prepare("INSERT INTO social_club_members (club_id, pet_id, role, joined_at) VALUES (?, ?, 'owner', ?)").bind(clubId,pet.id,now)
            ]);
          } catch { return json({ error: "club_slug_unavailable" }, 409); }
          return json({ ok: true, club_id: clubId, slug }, 201);
        }

        if (url.pathname === "/api/social/rooms/join" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const roomId = parsed.value?.room_id;
          const inviteCode = parsed.value?.invite_code;
          if (typeof roomId !== "string" && typeof inviteCode !== "string") return json({ error: "room_or_invite_required" }, 400);
          const room = await env.DB.prepare("SELECT id, visibility, invite_code, capacity, is_locked FROM social_rooms WHERE status = 'open' AND is_locked = 0 AND (id = ? OR invite_code = ?) LIMIT 1")
            .bind(typeof roomId === "string" ? roomId : "",typeof inviteCode === "string" ? inviteCode : "").first<{id:string;visibility:string;invite_code:string;capacity:number;is_locked:number}>();
          if (!room || (room.visibility === "private" && room.invite_code !== inviteCode)) return json({ error: "room_not_found" }, 404);
          const blockedOccupant = await env.DB.prepare(
            "SELECT 1 AS blocked FROM social_room_members m JOIN social_pet_blocks b ON (b.blocker_pet_id = ? AND b.blocked_pet_id = m.pet_id) OR (b.blocker_pet_id = m.pet_id AND b.blocked_pet_id = ?) WHERE m.room_id = ? AND m.pet_id <> ? AND m.last_seen_at > ? LIMIT 1"
          ).bind(pet.id,pet.id,room.id,pet.id,now-90000).first();
          if (blockedOccupant) return json({ error: "blocked_player_in_room" }, 403);
          const joined = await env.DB.prepare(
            "INSERT INTO social_room_members (room_id, pet_id, pair_id, presence_state, last_seen_at, joined_at) SELECT ?, ?, ?, 'idle', ?, ? WHERE EXISTS (SELECT 1 FROM social_rooms WHERE id = ? AND status = 'open' AND is_locked = 0) AND (SELECT COUNT(*) FROM social_room_members WHERE room_id = ? AND last_seen_at > ? AND pet_id <> ?) < ? AND NOT EXISTS (SELECT 1 FROM social_room_members m JOIN social_pet_blocks b ON (b.blocker_pet_id = ? AND b.blocked_pet_id = m.pet_id) OR (b.blocker_pet_id = m.pet_id AND b.blocked_pet_id = ?) WHERE m.room_id = ? AND m.pet_id <> ? AND m.last_seen_at > ?) ON CONFLICT(room_id, pet_id) DO UPDATE SET last_seen_at = excluded.last_seen_at"
          ).bind(room.id,pet.id,pairId,now,now,room.id,room.id,now-90000,pet.id,room.capacity,pet.id,pet.id,room.id,pet.id,now-90000).run();
          if (!joined.meta.changes) return json({ error: "room_full_or_closed" }, 409);
          return json({ ok: true, room_id: room.id });
        }

        if (url.pathname === "/api/social/rooms/moderate" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const roomId = parsed.value?.room_id;
          const targetId = parsed.value?.pet_id;
          const action = parsed.value?.action;
          if (typeof roomId !== "string" || roomId.length > 100 || !["kick","mute","unmute","lock","unlock"].includes(action)) return json({ error: "invalid_room_moderation" }, 400);
          const room = await env.DB.prepare("SELECT id, owner_pet_id, status FROM social_rooms WHERE id = ?").bind(roomId).first<{id:string;owner_pet_id:string;status:string}>();
          if (!room || room.owner_pet_id !== pet.id) return json({ error: "room_host_required" }, 403);
          if (room.status !== "open") return json({ error: "room_closed" }, 409);
          if (action === "lock" || action === "unlock") {
            const locked = action === "lock" ? 1 : 0;
            await env.DB.prepare("UPDATE social_rooms SET is_locked = ?, updated_at = ? WHERE id = ? AND owner_pet_id = ? AND status = 'open'")
              .bind(locked,now,roomId,pet.id).run();
            return json({ ok: true, room_id: roomId, locked: Boolean(locked) });
          }
          if (typeof targetId !== "string" || targetId.length > 64 || targetId === pet.id) return json({ error: "invalid_target_pet" }, 400);
          const target = await env.DB.prepare("SELECT 1 AS ok FROM social_room_members WHERE room_id = ? AND pet_id = ?").bind(roomId,targetId).first();
          if (!target) return json({ error: "room_member_not_found" }, 404);
          if (action === "kick") {
            await env.DB.prepare("DELETE FROM social_room_members WHERE room_id = ? AND pet_id = ? AND EXISTS (SELECT 1 FROM social_rooms WHERE id = ? AND owner_pet_id = ?)")
              .bind(roomId,targetId,roomId,pet.id).run();
            const stub = env.SOCIAL_ROOMS.get(env.SOCIAL_ROOMS.idFromName("social-room:" + roomId));
            await stub.fetch("https://room.internal/moderate/kick?room_id=" + encodeURIComponent(roomId), { method: "POST", headers: { "x-room-session-secret": env.ROOM_SESSION_SECRET || "", "content-type": "application/json" }, body: JSON.stringify({ pet_id: targetId }) });
            return json({ ok: true, kicked_pet_id: targetId });
          }
          if (action === "mute") {
            const duration = Number(parsed.value?.duration_seconds || 300);
            if (!Number.isInteger(duration) || duration < 30 || duration > 86400) return json({ error: "invalid_mute_duration" }, 400);
            await env.DB.prepare("INSERT INTO social_room_mutes (room_id, muted_pet_id, moderator_pet_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(room_id, muted_pet_id) DO UPDATE SET moderator_pet_id = excluded.moderator_pet_id, created_at = excluded.created_at, expires_at = excluded.expires_at")
              .bind(roomId,targetId,pet.id,now,now+duration*1000).run();
            return json({ ok: true, muted_pet_id: targetId, expires_at: now+duration*1000 });
          }
          await env.DB.prepare("DELETE FROM social_room_mutes WHERE room_id = ? AND muted_pet_id = ? AND moderator_pet_id = ?")
            .bind(roomId,targetId,pet.id).run();
          return json({ ok: true, unmuted_pet_id: targetId });
        }

        if (url.pathname === "/api/social/rooms/session" && request.method === "POST") {
          if (!env.ROOM_SESSION_SECRET || env.ROOM_SESSION_SECRET.length < 32 || !env.SOCIAL_ROOMS) {
            return json({ error: "realtime_not_configured" }, 503);
          }
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const roomId = parsed.value?.room_id;
          if (typeof roomId !== "string" || roomId.length > 100) return json({ error: "room_id_required" }, 400);
          const roomMember = await env.DB.prepare(
            "SELECT r.id, r.status, r.is_locked, sp.display_name FROM social_room_members m JOIN social_rooms r ON r.id = m.room_id JOIN social_pet_profiles sp ON sp.pet_id = m.pet_id WHERE m.room_id = ? AND m.pet_id = ? AND r.status = 'open' AND r.is_locked = 0"
          ).bind(roomId,pet.id).first<{id:string;status:string;is_locked:number;display_name:string}>();
          if (!roomMember) return json({ error: "room_membership_required" }, 403);
          const nonce = crypto.randomUUID();
          const expiresAt = Date.now() + 60000;
          const ticket = await createSocialRoomTicket({
            room_id: roomId,
            pet_id: pet.id,
            pair_id: pairId,
            display_name: roomMember.display_name.slice(0,40),
            species_key: pet.hatched_at ? pet.species_key : null,
            stage_key: pet.stage_key,
            total_points: pet.total_points,
            exp: expiresAt,
            nonce
          },env.ROOM_SESSION_SECRET);
          await env.DB.batch([
            env.DB.prepare("DELETE FROM social_room_session_tickets WHERE expires_at < ? OR used_at IS NOT NULL AND used_at < ?").bind(now-60000,now-86400000),
            env.DB.prepare("INSERT INTO social_room_session_tickets (nonce_hash, room_id, pet_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)")
              .bind(await sha256Hex(nonce),roomId,pet.id,expiresAt,now),
            env.DB.prepare("UPDATE social_room_members SET last_seen_at = ? WHERE room_id = ? AND pet_id = ?").bind(now,roomId,pet.id)
          ]);
          const wsUrl = new URL("/api/social/rooms/live",request.url);
          wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";
          wsUrl.searchParams.set("ticket",ticket);
          return json({ room_id: roomId, websocket_url: wsUrl.toString(), ticket_expires_in: 60 });
        }

        if (url.pathname === "/api/social/rooms/heartbeat" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const roomId = parsed.value?.room_id;
          if (typeof roomId !== "string" || roomId.length > 100) return json({ error: "room_id_required" }, 400);
          const result = await env.DB.prepare(
            "UPDATE social_room_members SET last_seen_at = ? WHERE room_id = ? AND pet_id = ? AND EXISTS (SELECT 1 FROM social_rooms WHERE id = ? AND status = 'open')"
          ).bind(now,roomId,pet.id,roomId).run();
          if (!result.meta.changes) return json({ error: "room_membership_required" }, 403);
          return json({ ok: true, last_seen_at: now });
        }

        if (url.pathname === "/api/social/rooms/leave" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          if (typeof parsed.value?.room_id !== "string") return json({ error: "room_id_required" }, 400);
          await env.DB.prepare("DELETE FROM social_room_members WHERE room_id = ? AND pet_id = ?").bind(parsed.value.room_id,pet.id).run();
          return json({ ok: true });
        }

        if (url.pathname === "/api/social/rooms/action" && request.method === "POST") {
          const parsed = await readBoundedJson(request);
          if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
          const roomId = parsed.value?.room_id;
          const action = parsed.value?.action;
          if (typeof roomId !== "string" || !["idle","wave","dance","sit","sleep","play","cheer"].includes(action)) return json({ error: "invalid_room_action" }, 400);
          const eventId = crypto.randomUUID();
          // Rate-limit emotes in the write statement so concurrent taps cannot
          // flood the room event feed or bypass the cooldown.
          const results = await env.DB.batch([
            env.DB.prepare(
              "INSERT INTO social_room_events (id, room_id, pet_id, event_type, payload_json, created_at) SELECT ?, ?, ?, 'emote', ?, ? WHERE EXISTS (SELECT 1 FROM social_room_members m JOIN social_rooms r ON r.id = m.room_id WHERE m.room_id = ? AND m.pet_id = ? AND r.status = 'open') AND NOT EXISTS (SELECT 1 FROM social_room_mutes WHERE room_id = ? AND muted_pet_id = ? AND expires_at > ?) AND NOT EXISTS (SELECT 1 FROM social_room_events WHERE room_id = ? AND pet_id = ? AND event_type = 'emote' AND created_at > ?)"
            ).bind(eventId,roomId,pet.id,JSON.stringify({action}),now,roomId,pet.id,roomId,pet.id,now,roomId,pet.id,now-1000),
            env.DB.prepare(
              "UPDATE social_room_members SET presence_state = ?, last_seen_at = ? WHERE room_id = ? AND pet_id = ? AND EXISTS (SELECT 1 FROM social_room_events WHERE id = ? AND pet_id = ?)"
            ).bind(action,now,roomId,pet.id,eventId,pet.id)
          ]);
          if (!results[0]?.meta?.changes) {
            const member = await env.DB.prepare("SELECT 1 AS ok FROM social_room_members WHERE room_id = ? AND pet_id = ?").bind(roomId,pet.id).first();
            if (!member) return json({ error: "not_in_room" }, 403);
            const muted = await env.DB.prepare("SELECT 1 AS muted FROM social_room_mutes WHERE room_id = ? AND muted_pet_id = ? AND expires_at > ?").bind(roomId,pet.id,now).first();
            if (muted) return json({ error: "room_muted" }, 403);
            const open = await env.DB.prepare("SELECT 1 AS ok FROM social_rooms WHERE id = ? AND status = 'open'").bind(roomId).first();
            if (!open) return json({ error: "room_not_open" }, 409);
            return json({ error: "room_action_rate_limited" }, 429);
          }
          return json({ ok: true, action });
        }

        if (url.pathname.startsWith("/api/social/rooms/") && request.method === "GET") {
          const roomId = url.pathname.split("/").pop() || "";
          const room = await env.DB.prepare("SELECT id, title, theme_key, visibility, owner_pet_id FROM social_rooms WHERE id = ? AND status = 'open'").bind(roomId).first<any>();
          if (!room) return json({ error: "room_not_found" }, 404);
          const allowed = room.visibility === "public" || room.owner_pet_id === pet.id || await env.DB.prepare("SELECT 1 AS ok FROM social_room_members WHERE room_id = ? AND pet_id = ?").bind(roomId,pet.id).first();
          if (!allowed) return json({ error: "room_private" }, 403);
          await env.DB.prepare("UPDATE social_room_members SET last_seen_at = ? WHERE room_id = ? AND pet_id = ?").bind(now,roomId,pet.id).run();
          const occupants = await env.DB.prepare(
            "SELECT p.id AS pet_id, sp.display_name, sp.public_handle, CASE WHEN p.hatched_at IS NOT NULL THEN p.species_key ELSE NULL END AS species_key, p.stage_key, p.total_points, m.presence_state, m.last_seen_at FROM social_room_members m JOIN pets p ON p.id = m.pet_id JOIN social_pet_profiles sp ON sp.pet_id = p.id WHERE m.room_id = ? AND m.last_seen_at > ? ORDER BY m.joined_at LIMIT 24"
          ).bind(roomId,now-90000).all();
          const events = await env.DB.prepare("SELECT id, pet_id, event_type, payload_json, created_at FROM social_room_events WHERE room_id = ? AND created_at > ? ORDER BY created_at DESC LIMIT 30").bind(roomId,now-300000).all();
          // Friendship grows only while both accepted friends are verifiably present
          // in the same room. The five-minute gate prevents polling from inflating time.
          const occupantIds = (occupants.results as Array<{pet_id:string}>).map(x=>x.pet_id);
          if (occupantIds.length > 1) {
            const placeholders = occupantIds.map(()=>"?").join(",");
            const pairs = await env.DB.prepare(
              `SELECT f.pet_id, f.friend_pet_id FROM social_friendships f
               WHERE f.pet_id IN (${placeholders}) AND f.friend_pet_id IN (${placeholders})
               AND f.pet_id < f.friend_pet_id
               AND f.last_progress_at <= ?
               AND NOT EXISTS (SELECT 1 FROM social_pet_blocks b WHERE (b.blocker_pet_id=f.pet_id AND b.blocked_pet_id=f.friend_pet_id) OR (b.blocker_pet_id=f.friend_pet_id AND b.blocked_pet_id=f.pet_id))`
            ).bind(...occupantIds,...occupantIds,now-300000).all<{pet_id:string;friend_pet_id:string}>();
            if (pairs.results.length) {
              const statements = pairs.results.flatMap(pair => [
                env.DB.prepare("UPDATE social_friendships SET shared_minutes = shared_minutes + 5, friendship_level = MIN(10, 1 + CAST((shared_minutes + 5) / 60 AS INTEGER)), last_progress_at = ? WHERE pet_id = ? AND friend_pet_id = ? AND last_progress_at <= ?")
                  .bind(now,pair.pet_id,pair.friend_pet_id,now-300000),
                env.DB.prepare("UPDATE social_friendships SET shared_minutes = shared_minutes + 5, friendship_level = MIN(10, 1 + CAST((shared_minutes + 5) / 60 AS INTEGER)), last_progress_at = ? WHERE pet_id = ? AND friend_pet_id = ? AND last_progress_at <= ?")
                  .bind(now,pair.friend_pet_id,pair.pet_id,now-300000)
              ]);
              await env.DB.batch(statements);
            }
          }
          return json({ room, occupants: occupants.results, events: events.results });
        }
      }

      if (membership && url.pathname === "/api/pair/plus/invoice" && request.method === "POST") {
        const pair = await env.DB.prepare(
          "SELECT status FROM pairs WHERE id = ?"
        ).bind(membership.pair_id).first<{status:string}>();
        const members = await env.DB.prepare(
          "SELECT COUNT(*) AS count FROM pair_members WHERE pair_id = ?"
        ).bind(membership.pair_id).first<{count:number}>();
        if (!pair || pair.status === "closed" || Number(members?.count || 0) !== 2) {
          return json({ error: "pair_not_ready_for_plus" }, 409);
        }
        const now = Date.now();
        const staleApprovalBefore = now - 24 * 60 * 60 * 1000;
        await env.DB.prepare(
          `UPDATE plus_invoice_intents
           SET status = 'revoked', revoked_at = COALESCE(revoked_at, ?), precheckout_approved_at = NULL
           WHERE pair_id = ? AND (
             (status = 'pending' AND expires_at <= ?
               AND (precheckout_approved_at IS NULL OR precheckout_approved_at <= ?))
             OR (status = 'revoked' AND precheckout_approved_at <= ?)
             OR (status = 'active' AND NOT EXISTS (
               SELECT 1 FROM pair_subscriptions s
               WHERE s.pair_id = plus_invoice_intents.pair_id
                 AND s.tier_key = 'plus' AND s.status = 'active' AND s.expires_at > ?
             ))
           )`
        ).bind(now, membership.pair_id, now, staleApprovalBefore, staleApprovalBefore, staleApprovalBefore).run();
        const active = await env.DB.prepare(
          "SELECT expires_at FROM pair_subscriptions WHERE pair_id = ? AND tier_key = 'plus' AND status = 'active'"
        ).bind(membership.pair_id).first<{expires_at:number}>();
        if (Number(active?.expires_at || 0) > now) {
          return json({ error: "plus_already_active", expires_at: active!.expires_at }, 409);
        }
        const openIntent = await env.DB.prepare(
          "SELECT id, status FROM plus_invoice_intents WHERE pair_id = ? AND (status IN ('pending','active') OR precheckout_approved_at IS NOT NULL) LIMIT 1"
        ).bind(membership.pair_id).first<{id:string;status:string}>();
        if (openIntent) return json({ error: "plus_invoice_already_exists", status: openIntent.status }, 409);
        const configuredPrice = Number(env.PLUS_MONTHLY_STARS || "200");
        const price = Number.isSafeInteger(configuredPrice) && configuredPrice > 0 && configuredPrice <= 10000 ? configuredPrice : 200;
        const payload = `ptplus_${crypto.randomUUID()}`;
        const payloadHash = await sha256Hex(payload);
        const intentId = crypto.randomUUID();
        try {
          await env.DB.prepare(
            "INSERT INTO plus_invoice_intents (id, pair_id, payer_telegram_user_id, invoice_payload_hash, amount_stars, currency, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, 'XTR', 'pending', ?, ?)"
          ).bind(intentId, membership.pair_id, user.id, payloadHash, price, now, now + 900000).run();
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (message.includes("UNIQUE constraint failed: plus_invoice_intents.pair_id")) {
            return json({ error: "plus_invoice_already_exists" }, 409);
          }
          throw error;
        }
        try {
          const invoiceUrl = await callTelegramApi(env, "createInvoiceLink", {
            title: "Pet Together Plus",
            description: "Подписка Plus для вашей пары на 30 дней",
            payload,
            provider_token: "",
            currency: "XTR",
            prices: [{ label: "Pet Together Plus — 30 дней", amount: price }],
            subscription_period: 2592000
          });
          return json({ ok: true, invoice_url: invoiceUrl, intent_id: intentId, amount_stars: price, period_days: 30 });
        } catch {
          await env.DB.prepare("UPDATE plus_invoice_intents SET status = 'revoked', revoked_at = ? WHERE id = ?")
            .bind(Date.now(), intentId).run();
          return json({ error: "invoice_creation_failed" }, 502);
        }
      }


      if (membership && url.pathname === "/api/pair/plus/invoice/revoke" && request.method === "POST") {
        const parsedBody = await readBoundedJson(request);
        if (!parsedBody.ok) return json({ error: parsedBody.error }, parsedBody.status);
        const body = parsedBody.value as { intent_id?: string } | null;
        if (!body?.intent_id || typeof body.intent_id !== "string") return json({ error: "intent_id_required" }, 400);
        const result = await env.DB.prepare(
          "UPDATE plus_invoice_intents SET status = 'revoked', revoked_at = ? WHERE id = ? AND pair_id = ? AND payer_telegram_user_id = ? AND status = 'pending' AND precheckout_approved_at IS NULL"
        ).bind(Date.now(), body.intent_id, membership.pair_id, user.id).run();
        if (result.meta.changes) return json({ ok: true, status: "revoked" });
        const inFlight = await env.DB.prepare(
          "SELECT id FROM plus_invoice_intents WHERE id = ? AND pair_id = ? AND payer_telegram_user_id = ? AND status = 'pending' AND precheckout_approved_at IS NOT NULL"
        ).bind(body.intent_id, membership.pair_id, user.id).first();
        return inFlight
          ? json({ error: "invoice_payment_in_progress" }, 409)
          : json({ error: "pending_invoice_not_found" }, 404);
      }

      if (membership && url.pathname === "/api/pair/plus/cancel" && request.method === "POST") {
        const subscription = await env.DB.prepare(
          "SELECT payer_telegram_user_id, subscription_charge_id, expires_at, auto_renew_enabled FROM pair_subscriptions WHERE pair_id = ? AND tier_key = 'plus' AND status = 'active'"
        ).bind(membership.pair_id).first<{payer_telegram_user_id:string|null;subscription_charge_id:string|null;expires_at:number;auto_renew_enabled:number}>();
        if (!subscription || !subscription.subscription_charge_id || !subscription.payer_telegram_user_id) {
          return json({ error: "active_telegram_subscription_not_found" }, 404);
        }
        if (subscription.payer_telegram_user_id !== user.id) {
          return json({ error: "only_payer_can_cancel_renewal" }, 403);
        }
        if (!subscription.auto_renew_enabled) {
          return json({ ok: true, auto_renew_enabled: false, expires_at: subscription.expires_at });
        }
        try {
          await callTelegramApi(env, "editUserStarSubscription", {
            user_id: Number(user.id),
            telegram_payment_charge_id: subscription.subscription_charge_id,
            is_canceled: true
          });
          await env.DB.prepare(
            "UPDATE pair_subscriptions SET auto_renew_enabled = 0, updated_at = ? WHERE pair_id = ? AND payer_telegram_user_id = ?"
          ).bind(Date.now(), membership.pair_id, user.id).run();
          return json({ ok: true, auto_renew_enabled: false, expires_at: subscription.expires_at });
        } catch {
          return json({ error: "telegram_subscription_cancel_failed" }, 502);
        }
      }

      if (membership && url.pathname === "/api/pair/invite" && request.method === "POST") {
        const pair = await env.DB.prepare("SELECT status FROM pairs WHERE id = ?").bind(membership.pair_id).first<{ status: string }>();
        if (!pair || pair.status === "closed") return json({ error: "pair_unavailable" }, 409);
        const members = await env.DB.prepare("SELECT COUNT(*) AS count FROM pair_members WHERE pair_id = ?").bind(membership.pair_id).first<{ count: number }>();
        if (Number(members?.count || 0) >= 2) return json({ error: "pair_full" }, 409);
        const random = new Uint8Array(32);
        crypto.getRandomValues(random);
        const token = btoa(String.fromCharCode(...random)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
        const tokenHash = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
        const now = Date.now();
        const inviteId = crypto.randomUUID();
        await env.DB.batch([
          env.DB.prepare("UPDATE pair_invites SET status = 'revoked' WHERE pair_id = ? AND status = 'pending'").bind(membership.pair_id),
          env.DB.prepare("INSERT INTO pair_invites (id, pair_id, token_hash, created_by_user_id, created_at, expires_at, status) VALUES (?, ?, ?, ?, ?, ?, 'pending')")
            .bind(inviteId, membership.pair_id, tokenHash, user.id, now, now + 86400000)
        ]);
        return json({ ok: true, invite_token: token, expires_at: now + 86400000 }, 201);
      }

      if (membership && url.pathname === "/api/pair/consent" && request.method === "POST") {
        const parsedBody = await readBoundedJson(request);
        if (!parsedBody.ok) return json({ error: parsedBody.error }, parsedBody.status);
        const body = parsedBody.value as { consent?: boolean } | null;
        if (typeof body?.consent !== "boolean") return json({ error: "consent_boolean_required" }, 400);
        const now = Date.now();
        if (body.consent) {
          await env.DB.prepare("INSERT INTO member_privacy_consents (pair_id, telegram_user_id, consent_version, consented_at, revoked_at) VALUES (?, ?, 'activity-v1', ?, NULL) ON CONFLICT(pair_id, telegram_user_id, consent_version) DO UPDATE SET consented_at = excluded.consented_at, revoked_at = NULL")
            .bind(membership.pair_id, user.id, now).run();
        } else {
          await env.DB.prepare("UPDATE member_privacy_consents SET revoked_at = ? WHERE pair_id = ? AND telegram_user_id = ? AND consent_version = 'activity-v1' AND revoked_at IS NULL")
            .bind(now, membership.pair_id, user.id).run();
        }
        const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM member_privacy_consents WHERE pair_id = ? AND consent_version = 'activity-v1' AND revoked_at IS NULL")
          .bind(membership.pair_id).first<{ count: number }>();
        return json({ ok: true, consented_members: Number(count?.count || 0), required_members: 2, activity_enabled: Number(count?.count || 0) === 2 });
      }

      if (url.pathname.startsWith("/api/pair/") && !membership) {
        return json({ error: "pair_not_found", message: "This Telegram account is not linked to a pair yet." }, 404);
      }

      if (url.pathname === "/api/pair/progress" && request.method === "GET") {
        const pet = await env.DB.prepare(
          "SELECT id, egg_id, total_points, stage_key, hatched_at, created_at, updated_at FROM pets WHERE pair_id = ?"
        ).bind(membership!.pair_id).first<Record<string, unknown>>();
        const today = new Date().toISOString().slice(0, 10);
        const daily = await env.DB.prepare(
          "SELECT counted_messages, points_awarded, tier_key FROM daily_progress WHERE pair_id = ? AND event_day = ?"
        ).bind(membership!.pair_id, today).first<Record<string, unknown>>();
        const subscription = await env.DB.prepare(
          "SELECT tier_key, status, expires_at, payer_telegram_user_id, auto_renew_enabled FROM pair_subscriptions WHERE pair_id = ?"
        ).bind(membership!.pair_id).first<Record<string, unknown>>();
        const plusActive = await isPairPremium(env,membership!.pair_id);
        const pairOwner = await env.DB.prepare("SELECT 1 FROM pair_members pm JOIN project_owners o ON o.telegram_user_id=pm.telegram_user_id WHERE pm.pair_id=? LIMIT 1").bind(membership!.pair_id).first();
        const giftEntitlement = await env.DB.prepare("SELECT CASE WHEN SUM(CASE WHEN g.expires_at IS NULL THEN 1 ELSE 0 END)>0 THEN NULL ELSE MAX(g.expires_at) END AS expires_at, COUNT(*) AS n FROM pair_members pm JOIN premium_user_grants g ON g.telegram_user_id=pm.telegram_user_id WHERE pm.pair_id=? AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>?)").bind(membership!.pair_id,Date.now()).first<{expires_at:number|null;n:number}>();
        const paidActive = subscription?.tier_key === "plus" && subscription?.status === "active" && Number(subscription.expires_at||0)>Date.now();
        const entitlementSource = pairOwner ? "owner" : (paidActive ? "paid" : (Number(giftEntitlement?.n||0)>0 ? "gift" : "free"));
        const entitlementExpiry = entitlementSource==="owner" ? null : (entitlementSource==="paid" ? subscription?.expires_at : (giftEntitlement?.expires_at||null));
        return json({
          pet: pet ? {
            id: pet.id,
            egg_id: pet.egg_id,
            total_points: pet.total_points,
            target_points: 54000,
            stage_key: pet.stage_key,
            hatched: Number(pet.total_points) >= 3000,
            hatched_at: pet.hatched_at,
            created_at: pet.created_at,
            updated_at: pet.updated_at
          } : null,
          daily: {
            counted_messages: daily?.counted_messages || 0,
            points_awarded: daily?.points_awarded || 0,
            message_cap: plusActive ? 1500 : 1000,
            point_cap: plusActive ? 150 : 100
          },
          subscription: {
            tier: plusActive ? "plus" : "free",
            source: entitlementSource,
            status: plusActive ? "active" : "inactive",
            expires_at: plusActive ? entitlementExpiry : null,
            is_payer: plusActive && subscription?.payer_telegram_user_id === user.id,
            auto_renew_enabled: plusActive ? Boolean(subscription?.auto_renew_enabled) : false
          }
        });
      }

      if (url.pathname === "/api/pair/pet/reveal" && request.method === "GET") {
        const pet = await env.DB.prepare(
          "SELECT egg_id, species_key, total_points, hatched_at FROM pets WHERE pair_id = ?"
        ).bind(membership!.pair_id).first<{ egg_id: string; species_key: string; total_points: number; hatched_at: number | null }>();
        if (!pet) return json({ error: "pet_not_found" }, 404);
        if (pet.total_points < 3000) return json({ error: "not_hatched_yet", points_remaining: 3000 - pet.total_points }, 403);
        return json({
          hatched: true,
          egg_id: pet.egg_id,
          species_key: pet.species_key,
          hatched_at: pet.hatched_at
        });
      }

      if (url.pathname === "/api/pair/egg-selection" && request.method === "GET") {
        const selection = await env.DB.prepare(
          "SELECT s.id, s.egg_id, s.status, s.proposed_by_user_id, s.created_at, e.display_name, e.description, e.visual_asset_key FROM pair_egg_selections s JOIN egg_catalog_public e ON e.egg_id = s.egg_id WHERE s.pair_id = ? ORDER BY s.created_at DESC LIMIT 1"
        ).bind(membership!.pair_id).first<Record<string, unknown>>();
        if (!selection) return json({ status: "none", selection: null });
        return json({
          status: selection.status,
          selection: {
            id: selection.id,
            egg_id: selection.egg_id,
            display_name: selection.display_name,
            description: selection.description,
            visual_asset_key: selection.visual_asset_key,
            proposed_by_me: selection.proposed_by_user_id === user.id,
            created_at: selection.created_at
          }
        });
      }

      if (url.pathname === "/api/pair/egg-selection" && request.method === "POST") {
        if (!(await pairReadyForEggSelection(env, membership!.pair_id))) {
          return json({ error: "pair_not_ready_for_egg_selection" }, 409);
        }
        const parsedBody = await readBoundedJson(request);
        if (!parsedBody.ok) return json({ error: parsedBody.error }, parsedBody.status);
        const body = parsedBody.value as { egg_id?: string } | null;
        if (!body?.egg_id || typeof body.egg_id !== "string") return json({ error: "invalid_egg_id" }, 400);
        const pet = await env.DB.prepare("SELECT id FROM pets WHERE pair_id = ?").bind(membership!.pair_id).first();
        if (pet) return json({ error: "pet_already_exists" }, 409);
        const egg = await env.DB.prepare("SELECT egg_id FROM egg_catalog_public WHERE egg_id = ? AND is_available = 1").bind(body.egg_id).first();
        if (!egg) return json({ error: "egg_not_available" }, 404);
        const pending = await env.DB.prepare("SELECT id FROM pair_egg_selections WHERE pair_id = ? AND status = 'pending'").bind(membership!.pair_id).first();
        if (pending) return json({ error: "selection_already_pending" }, 409);
        const selectionId = crypto.randomUUID();
        try {
          await env.DB.prepare(
            "INSERT INTO pair_egg_selections (id, pair_id, egg_id, proposed_by_user_id, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)"
          ).bind(selectionId, membership!.pair_id, body.egg_id, user.id, Date.now()).run();
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (message.includes("UNIQUE constraint failed: pair_egg_selections.pair_id")) {
            return json({ error: "selection_already_pending" }, 409);
          }
          throw error;
        }
        return json({ ok: true, selection_id: selectionId, status: "pending" }, 201);
      }

      if (url.pathname === "/api/pair/egg-selection/confirm" && request.method === "POST") {
        if (!(await pairReadyForEggSelection(env, membership!.pair_id))) {
          return json({ error: "pair_not_ready_for_egg_selection" }, 409);
        }
        const parsedBody = await readBoundedJson(request);
        if (!parsedBody.ok) return json({ error: parsedBody.error }, parsedBody.status);
        const body = parsedBody.value as { selection_id?: string } | null;
        if (!body?.selection_id) return json({ error: "selection_id_required" }, 400);
        const selection = await env.DB.prepare(
          "SELECT id, egg_id, proposed_by_user_id FROM pair_egg_selections WHERE id = ? AND pair_id = ? AND status = 'pending'"
        ).bind(body.selection_id, membership!.pair_id).first<{ id: string; egg_id: string; proposed_by_user_id: string }>();
        if (!selection) return json({ error: "pending_selection_not_found" }, 404);
        if (selection.proposed_by_user_id === user.id) return json({ error: "proposer_cannot_confirm" }, 403);
        const pet = await env.DB.prepare("SELECT id FROM pets WHERE pair_id = ?").bind(membership!.pair_id).first();
        if (pet) return json({ error: "pet_already_exists" }, 409);
        const secret = await env.DB.prepare("SELECT species_key FROM egg_species_secret WHERE egg_id = ?").bind(selection.egg_id).first<{ species_key: string }>();
        if (!secret) return json({ error: "egg_mapping_missing" }, 500);
        const now = Date.now();
        const petId = crypto.randomUUID();
        const results = await env.DB.batch([
          env.DB.prepare("INSERT INTO pets (id, pair_id, egg_id, species_key, total_points, stage_key, created_at, updated_at) SELECT ?, ?, ?, ?, 0, 'egg', ?, ? WHERE EXISTS (SELECT 1 FROM pair_egg_selections WHERE id = ? AND pair_id = ? AND status = 'pending' AND proposed_by_user_id <> ?) AND NOT EXISTS (SELECT 1 FROM pets WHERE pair_id = ?)")
            .bind(petId, membership!.pair_id, selection.egg_id, secret.species_key, now, now, selection.id, membership!.pair_id, user.id, membership!.pair_id),
          env.DB.prepare("UPDATE pair_egg_selections SET status = 'confirmed', confirmed_by_user_id = ?, confirmed_at = ? WHERE id = ? AND pair_id = ? AND status = 'pending' AND proposed_by_user_id <> ? AND EXISTS (SELECT 1 FROM pets WHERE id = ? AND pair_id = ? AND egg_id = ?)")
            .bind(user.id, now, selection.id, membership!.pair_id, user.id, petId, membership!.pair_id, selection.egg_id)
        ]);
        // A no-op SQL statement does not abort D1.batch(). Check both writes explicitly:
        // the pet is inserted first, and the selection is confirmed only when that exact pet exists.
        if (!results[0].meta.changes || !results[1].meta.changes) return json({ error: "selection_race_lost" }, 409);
        return json({ ok: true, status: "confirmed", pet_created: true });
      }

      if (url.pathname === "/api/pair/egg-selection/cancel" && request.method === "POST") {
        const parsedBody = await readBoundedJson(request);
        if (!parsedBody.ok) return json({ error: parsedBody.error }, parsedBody.status);
        const body = parsedBody.value as { selection_id?: string } | null;
        if (!body?.selection_id) return json({ error: "selection_id_required" }, 400);
        const result = await env.DB.prepare(
          "UPDATE pair_egg_selections SET status = 'cancelled' WHERE id = ? AND pair_id = ? AND proposed_by_user_id = ? AND status = 'pending'"
        ).bind(body.selection_id, membership!.pair_id, user.id).run();
        if (!result.meta.changes) return json({ error: "pending_selection_not_found_or_not_proposer" }, 404);
        return json({ ok: true, status: "cancelled" });
      }

      if (url.pathname === "/api/pair/room" && request.method === "GET") {
        const room = await env.DB.prepare("SELECT room_theme, placed_items_json, updated_at FROM room_layout WHERE pair_id = ?")
          .bind(membership!.pair_id).first();
        return json({ room: room || { room_theme: "starter_room", placed_items_json: "[]", updated_at: null } });
      }

      if (url.pathname === "/api/pair/inventory" && request.method === "GET") {
        const inventory = await env.DB.prepare(
          "SELECT i.item_id, i.acquired_at, i.source, c.category, c.rarity, c.title, c.description, c.giftable FROM pair_inventory i JOIN shop_catalog c ON c.item_id = i.item_id WHERE i.pair_id = ? ORDER BY i.acquired_at DESC"
        ).bind(membership!.pair_id).all();
        return json({ items: inventory.results });
      }

      if (url.pathname === "/api/pair/wardrobe" && request.method === "GET") {
        const equipped = await env.DB.prepare(
          "SELECT e.slot_key, e.item_id, c.title, c.rarity FROM pair_equipped_items e JOIN shop_catalog c ON c.item_id = e.item_id WHERE e.pair_id = ? ORDER BY e.slot_key"
        ).bind(membership!.pair_id).all();
        return json({ equipped: equipped.results });
      }

      if (url.pathname === "/api/pair/wardrobe/equip" && request.method === "POST") {
        const parsed = await readBoundedJson(request);
        if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
        const body = parsed.value as { slot_key?: string; item_id?: string };
        const slots = ["head","neck","body","legs","feet","back","face","ears","effect","hand"];
        if (!body || typeof body.slot_key !== "string" || !slots.includes(body.slot_key) ||
            typeof body.item_id !== "string" || !/^[a-z0-9_]{1,64}$/.test(body.item_id) || WARDROBE_ITEM_SLOTS[body.item_id] !== body.slot_key) {
          return json({ error: "valid_slot_and_item_required" }, 400);
        }
        const owned = await env.DB.prepare(
          "SELECT 1 AS ok FROM pair_inventory i JOIN shop_catalog c ON c.item_id = i.item_id WHERE i.pair_id = ? AND i.item_id = ? AND c.category IN ('accessory','effect')"
        ).bind(membership!.pair_id,body.item_id).first();
        if (!owned) return json({ error: "item_not_owned_or_not_wearable" }, 403);
        const now = Date.now();
        await env.DB.batch([
          env.DB.prepare("DELETE FROM pair_equipped_items WHERE pair_id = ? AND item_id = ?").bind(membership!.pair_id,body.item_id),
          env.DB.prepare("INSERT INTO pair_equipped_items (pair_id, slot_key, item_id, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(pair_id, slot_key) DO UPDATE SET item_id = excluded.item_id, updated_at = excluded.updated_at")
            .bind(membership!.pair_id,body.slot_key,body.item_id,now)
        ]);
        return json({ ok: true, slot_key: body.slot_key, item_id: body.item_id });
      }

      if (url.pathname === "/api/pair/wardrobe/unequip" && request.method === "POST") {
        const parsed = await readBoundedJson(request);
        if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
        const slot = parsed.value?.slot_key;
        if (typeof slot !== "string" || !["head","neck","body","legs","feet","back","face","ears","effect","hand"].includes(slot)) return json({ error: "valid_slot_required" }, 400);
        const result = await env.DB.prepare("DELETE FROM pair_equipped_items WHERE pair_id = ? AND slot_key = ?")
          .bind(membership!.pair_id,slot).run();
        return json({ ok: true, removed: Boolean(result.meta.changes) });
      }

      if (url.pathname === "/api/pair/room" && request.method === "POST") {
        const parsed = await readBoundedJson(request);
        if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
        const body = parsed.value as { room_theme?: string; placed_items?: string[] };
        const theme = body?.room_theme || "starter_room";
        const placed = body?.placed_items || [];
        if (typeof theme !== "string" || !["starter_room","cloud_nook"].includes(theme) ||
            !Array.isArray(placed) || placed.length > 8 ||
            placed.some((id: unknown) => typeof id !== "string" || !/^[a-z0-9_]{1,64}$/.test(id))) {
          return json({ error: "invalid_room_layout" }, 400);
        }
        if (theme === "cloud_nook") {
          const ownsTheme = await env.DB.prepare("SELECT 1 AS ok FROM pair_inventory WHERE pair_id = ? AND item_id = 'room_cloud_nook'").bind(membership!.pair_id).first();
          if (!ownsTheme) return json({ error: "room_theme_not_owned" }, 403);
        }
        if (placed.length) {
          const placeholders = placed.map(() => "?").join(",");
          const owned = await env.DB.prepare(
            "SELECT COUNT(*) AS count FROM pair_inventory i JOIN shop_catalog c ON c.item_id = i.item_id WHERE i.pair_id = ? AND c.category = 'room' AND i.item_id IN ("+placeholders+")"
          ).bind(membership!.pair_id,...placed).first<{count:number}>();
          if ((owned?.count || 0) !== new Set(placed).size) return json({ error: "room_items_not_owned" }, 403);
        }
        const now = Date.now();
        await env.DB.prepare("INSERT INTO room_layout (pair_id, room_theme, placed_items_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(pair_id) DO UPDATE SET room_theme = excluded.room_theme, placed_items_json = excluded.placed_items_json, updated_at = excluded.updated_at")
          .bind(membership!.pair_id,theme,JSON.stringify([...new Set(placed)]),now).run();
        return json({ ok: true, room_theme: theme, placed_items: [...new Set(placed)] });
      }

      if (url.pathname === "/api/pair/quests/claim" && request.method === "POST") {
        const parsedBody = await readBoundedJson(request);
        if (!parsedBody.ok) return json({ error: parsedBody.error }, parsedBody.status);
        const body = parsedBody.value as { quest_id?: string } | null;
        if (!body || typeof body.quest_id !== "string" || !/^[a-z0-9_]{1,64}$/.test(body.quest_id)) {
          return json({ error: "valid_quest_id_required" }, 400);
        }
        const now = Date.now();
        const claimed = await env.DB.batch([
          env.DB.prepare(
            `UPDATE pair_quest_progress SET claimed_at = ?
             WHERE pair_id = ? AND quest_id = ? AND completed_at IS NOT NULL AND claimed_at IS NULL
               AND EXISTS (
                 SELECT 1 FROM quests q WHERE q.quest_id = pair_quest_progress.quest_id
                   AND q.is_available = 1
                   AND (q.plus_only = 0 OR EXISTS (SELECT 1 FROM pair_subscriptions s WHERE s.pair_id=pair_quest_progress.pair_id AND s.tier_key='plus' AND s.status='active' AND s.expires_at>?) OR EXISTS (SELECT 1 FROM pair_members pm JOIN premium_user_grants g ON g.telegram_user_id=pm.telegram_user_id WHERE pm.pair_id=pair_quest_progress.pair_id AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>?)) OR (?<>'' AND EXISTS (SELECT 1 FROM pair_members pm JOIN project_owners o ON o.telegram_user_id=pm.telegram_user_id WHERE pm.pair_id=pair_quest_progress.pair_id AND pm.telegram_user_id=?)))
                   AND (q.reward_points = 0 OR EXISTS (
                     SELECT 1 FROM pets p WHERE p.pair_id = pair_quest_progress.pair_id
                   ))
               )`
          ).bind(now, membership!.pair_id, body.quest_id, now, now, env.OWNER_TELEGRAM_ID || '', env.OWNER_TELEGRAM_ID || ''),
          env.DB.prepare(
            `INSERT OR IGNORE INTO pair_inventory (pair_id, item_id, acquired_at, source)
             SELECT p.pair_id, q.reward_item_id, ?, 'quest'
             FROM pair_quest_progress p JOIN quests q ON q.quest_id = p.quest_id
             WHERE p.pair_id = ? AND p.quest_id = ? AND p.claimed_at = ?
               AND q.reward_item_id IS NOT NULL`
          ).bind(now, membership!.pair_id, body.quest_id, now),
          env.DB.prepare(
            `UPDATE pets SET
               total_points = MIN(54000, total_points + (
                 SELECT q.reward_points FROM quests q
                 WHERE q.quest_id = ? AND EXISTS (
                   SELECT 1 FROM pair_quest_progress p WHERE p.pair_id = pets.pair_id
                     AND p.quest_id = q.quest_id AND p.claimed_at = ?
                 )
               )),
               stage_key = CASE
                 WHEN total_points + (SELECT q.reward_points FROM quests q WHERE q.quest_id = ?) >= 43800 THEN 'ancient'
                 WHEN total_points + (SELECT q.reward_points FROM quests q WHERE q.quest_id = ?) >= 33600 THEN 'adult'
                 WHEN total_points + (SELECT q.reward_points FROM quests q WHERE q.quest_id = ?) >= 23400 THEN 'teen'
                 WHEN total_points + (SELECT q.reward_points FROM quests q WHERE q.quest_id = ?) >= 13200 THEN 'young'
                 WHEN total_points + (SELECT q.reward_points FROM quests q WHERE q.quest_id = ?) >= 8100 THEN 'grown_baby'
                 WHEN total_points + (SELECT q.reward_points FROM quests q WHERE q.quest_id = ?) >= 3000 THEN 'baby'
                 ELSE stage_key END,
               hatched_at = CASE WHEN hatched_at IS NULL AND total_points + (
                 SELECT q.reward_points FROM quests q WHERE q.quest_id = ?
               ) >= 3000 THEN ? ELSE hatched_at END,
               updated_at = ?
             WHERE pair_id = ? AND EXISTS (
               SELECT 1 FROM pair_quest_progress p WHERE p.pair_id = pets.pair_id
                 AND p.quest_id = ? AND p.claimed_at = ?
             )`
          ).bind(body.quest_id, now, body.quest_id, body.quest_id, body.quest_id, body.quest_id,
            body.quest_id, body.quest_id, body.quest_id, now, now, membership!.pair_id, body.quest_id, now)
        ]);
        if (!claimed[0]?.meta?.changes) {
          return json({ error: "quest_not_completed_or_already_claimed" }, 409);
        }
        const reward = await env.DB.prepare(
          "SELECT reward_points, reward_item_id FROM quests WHERE quest_id = ?"
        ).bind(body.quest_id).first<{reward_points:number;reward_item_id:string|null}>();
        return json({ ok: true, claimed: true, reward: reward || null });
      }

      if (url.pathname === "/api/pair/quests" && request.method === "GET") {
        const quests = await env.DB.prepare(
          "SELECT q.quest_id, q.title, q.description, q.reward_item_id, q.reward_points, q.plus_only, COALESCE(p.progress, 0) AS progress, p.completed_at, p.claimed_at FROM quests q LEFT JOIN pair_quest_progress p ON p.quest_id = q.quest_id AND p.pair_id = ? WHERE q.is_available = 1 ORDER BY q.plus_only, q.quest_id"
        ).bind(membership!.pair_id).all();
        return json({ quests: quests.results });
      }

      if (url.pathname === "/api/config" && request.method === "GET") {
        return json({
          progression: {
            firstPetTarget: 54000,
            freeDailyMessageCap: 1000,
            plusDailyMessageCap: 1500,
            freeDailyPointCap: 100,
            plusDailyPointCap: 150,
            pointsPerMessages: 10,
            hatchAt: 3000
          },
          plus: {
            monthlyStars: Number(env.PLUS_MONTHLY_STARS || "200"),
            scope: "pair",
            benefits: [
              "up to 150 progress points per active day",
              "exclusive accessories and room themes",
              "extra quests and extended statistics",
              "one monthly cosmetic gift"
            ]
          }
        });
      }
    }

    return json({ error: "not_found" }, 404);
  }
};
