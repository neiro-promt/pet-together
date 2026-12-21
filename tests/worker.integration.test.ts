import { verifyTelegramInitData } from "../src/index";
import { env, exports } from "cloudflare:workers";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const BOT_TOKEN = "synthetic-test-bot-token";
const WEBHOOK_SECRET = "synthetic-test-webhook-secret";

const encoder = new TextEncoder();

// Capture the setupFiles guard at test-module evaluation time. This verifies that
// the deny-by-default fetch stub was installed before this module was imported.
const fetchAtModuleEvaluation = globalThis.fetch;
it("has the deny-by-default fetch guard before test module evaluation", async () => {
  expect(vi.isMockFunction(fetchAtModuleEvaluation)).toBe(true);
  const response = await fetchAtModuleEvaluation("https://api.telegram.org/botSYNTHETIC/getMe");
  expect(response.status).toBe(503);
  expect(await response.text()).toContain("Outbound network disabled in tests");
});

// afterEach reinstalls the guard. This final assertion runs after the last test,
// checking the guard is still active after all explicit per-test fetch mocks.
afterAll(async () => {
  expect(vi.isMockFunction(globalThis.fetch)).toBe(true);
  const response = await fetch("https://api.telegram.org/botSYNTHETIC/getMe");
  expect(response.status).toBe(503);
});


// Prevent any real outbound Telegram/third-party request from the Worker test runtime.
// Individual tests may install explicit synthetic fetch mocks for the API methods they exercise.
const installDenyFetch = () => vi.stubGlobal("fetch", vi.fn(async () => new Response(
  JSON.stringify({ ok: false, description: "Outbound network disabled in tests" }),
  { status: 503, headers: { "content-type": "application/json" } }
)));
beforeEach(installDenyFetch);
afterEach(installDenyFetch);

function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map(value => value.toString(16).padStart(2, "0")).join("");
}

async function signInitData(userId: number, includeSignature = false, token = BOT_TOKEN, authDate = String(Math.floor(Date.now() / 1000))): Promise<string> {
  const params = new URLSearchParams({
    auth_date: authDate,
    query_id: `test-${userId}`,
    user: JSON.stringify({ id: userId, first_name: "Test + % café 🐾" })
  });
  if (includeSignature) params.set("signature", "synthetic-ed25519-signature");
  const checkParams = new URLSearchParams(params);
  const dataCheckString = [...checkParams.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  const webAppDataKey = await crypto.subtle.importKey(
    "raw", encoder.encode("WebAppData"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const secret = await crypto.subtle.sign("HMAC", webAppDataKey, encoder.encode(token));
  const signingKey = await crypto.subtle.importKey(
    "raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const hash = toHex(await crypto.subtle.sign("HMAC", signingKey, encoder.encode(dataCheckString)));
  params.set("hash", hash);
  return params.toString();
}

it("does not expose a positive HMAC result in failed-auth responses or logs", async () => {
  const initData = await officialTelegramFixture(BOT_TOKEN);
  const direct = await verifyTelegramInitData(initData, BOT_TOKEN, "7342037359");
  expect(direct.reason).toBe("auth_data_expired");
  expect(direct.diagnostics.hash_match).toBe(true);
  const logSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const response = await exports.default.fetch(new Request("https://pet-together.test/api/pair/me", {
      headers: { "X-Telegram-Init-Data": initData }
    }));
    expect(response.status).toBe(401);
    const data = await response.json() as any;
    expect(data.auth_reason).toBe("authentication_failed");
    expect(data.auth_diagnostics.hash_match).toBeNull();
    expect(data.auth_diagnostics.hmac_check_stage).toBe("not_disclosed");
    const logPayload = logSpy.mock.calls.map(call => call.map(String).join(" ")).join("\\n");
    expect(logPayload).not.toContain('"hash_match":true');
    expect(logPayload).not.toContain('"hmac_check_stage":"verified"');
  } finally { logSpy.mockRestore(); }
});

it("allows CORS preflight for the Mini App Telegram auth header before authentication", async () => {
  const response = await exports.default.fetch(new Request("https://pet-together.test/api/pair/me", {
    method: "OPTIONS",
    headers: {
      origin: "https://pet-together-web.yar-kry888.workers.dev",
      "access-control-request-method": "GET",
      "access-control-request-headers": "content-type,x-telegram-init-data"
    }
  }));
  expect(response.status).toBe(204);
  expect(response.headers.get("access-control-allow-origin")).toBe("*");
  expect(response.headers.get("access-control-allow-methods")).toContain("GET");
  expect(response.headers.get("access-control-allow-headers")).toContain("x-telegram-init-data");
});

it("verifies Telegram's published production Ed25519 initData example", async () => {
  const publicKeyHex = "e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d";
  const publicKeyBytes = Uint8Array.from(publicKeyHex.match(/.{2}/g) || [], byte => parseInt(byte, 16));
  const publicKey = await crypto.subtle.importKey("raw", publicKeyBytes, { name: "Ed25519" }, false, ["verify"]);
  const signature = "zL-ucjNyREiHDE8aihFwpfR9aggP2xiAo3NSpfe-p7IbCisNlDKlo7Kb6G4D0Ao2mBrSgEk4maLSdv6MLIlADQ";
  const normalized = signature.replaceAll("-", "+").replaceAll("_", "/");
  const signatureBytes = Uint8Array.from(atob(normalized + "=".repeat((4 - normalized.length % 4) % 4)), char => char.charCodeAt(0));
  const dataCheckString = [
    "7342037359:WebAppData",
    "auth_date=1733584787",
    "chat_instance=8134722200314281151",
    "chat_type=private",
    'user={"id":279058397,"first_name":"Vladislav + - ? \\/","last_name":"Kibenko","username":"vdkfrost","language_code":"ru","is_premium":true,"allows_write_to_pm":true,"photo_url":"https:\\/\\/t.me\\/i\\/userpic\\/320\\/4FPEE4tmP3ATHa57u6MqTDih13LTOiMoKoLDRG4PnSA.svg"}'
  ].join("\n");
  expect(signatureBytes).toHaveLength(64);
  expect(await crypto.subtle.verify({ name: "Ed25519" }, publicKey, signatureBytes, encoder.encode(dataCheckString))).toBe(true);
});

it("supports WebCrypto Ed25519 verification in the Worker runtime", async () => {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]) as CryptoKeyPair;
  const message = encoder.encode("Rinumi Ed25519 runtime capability test");
  const signature = await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, message);
  expect(await crypto.subtle.verify({ name: "Ed25519" }, pair.publicKey, signature, message)).toBe(true);
  expect(await crypto.subtle.verify({ name: "Ed25519" }, pair.publicKey, signature, encoder.encode("tampered"))).toBe(false);
});

it("matches Telegram's published Mini App HMAC-SHA256 example", async () => {
  const token = "synthetic-telegram-hmac-fixture-only";
  const dataCheckString = [
    "auth_date=1662771648",
    "query_id=AAHdF6IQAAAAAN0XohDhrOrc",
    'user={"id":279058397,"first_name":"Vladislav","last_name":"Kibenko","username":"vdkfrost","language_code":"ru","is_premium":true}'
  ].join("\n");
  const webAppDataKey = await crypto.subtle.importKey(
    "raw", encoder.encode("WebAppData"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const secretKey = await crypto.subtle.sign("HMAC", webAppDataKey, encoder.encode(token));
  expect(toHex(secretKey)).toBe("cdedd1cbd3580dd2863ff60a878eb547b8a3badd3e8f73b552d935fec6a02730");
  const signingKey = await crypto.subtle.importKey(
    "raw", secretKey, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const hash = await crypto.subtle.sign("HMAC", signingKey, encoder.encode(dataCheckString));
  expect(toHex(hash)).toBe("893d7e0a39fa52ba34252c926f689c856f968a58a5dd70aab710aa3dd650ea3b");
});

async function api(userId: number, path: string, method = "GET", body?: unknown, includeSignature = false) {
  const initData = await signInitData(userId, includeSignature);
  const response = await exports.default.fetch(new Request(`https://pet-together.test${path}`, {
    method,
    headers: {
      "X-Telegram-Init-Data": initData,
      ...(body === undefined ? {} : { "content-type": "application/json" })
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  }));
  return { response, data: await response.json() as any };
}

it("accepts HMAC-valid initData containing a separately supplied signature field", async () => {
  const initData = await signInitData(987654321, true);
  const auth = await verifyTelegramInitData(initData, BOT_TOKEN, "9005472389");
  expect(auth.reason).toBe("ok");
  expect(auth.diagnostics.hash_match).toBe(true);
  expect(auth.diagnostics.ed25519_signature_valid).toBeNull();
  const response = await exports.default.fetch(new Request("https://pet-together.test/api/pair/create", {
    method: "POST",
    headers: { "X-Telegram-Init-Data": initData, "content-type": "application/json" },
    body: "{}"
  }));
  expect(response.status).toBe(201);
});

it("rejects initData if the separately supplied Ed25519 signature field is altered", async () => {
  const userId = 987654320;
  const params = new URLSearchParams(await signInitData(userId, true));
  params.set("signature", "altered-ed25519-signature");
  const response = await exports.default.fetch(new Request("https://pet-together.test/api/pair/me", {
    headers: { "X-Telegram-Init-Data": params.toString() }
  }));
  const data = await response.json() as any;
  expect(response.status).toBe(401);
  expect(data.auth_reason).toBe("authentication_failed");
  expect(data.auth_diagnostics.ed25519_check_stage).toBe("signature_malformed_base64url");
  expect(data.auth_diagnostics.hash_match).toBeNull();
  expect(data.auth_diagnostics.hmac_check_stage).toBe("not_disclosed");
});

it("returns safe auth diagnostics for a URL-encoded initData hash mismatch", async () => {
  const userId = 987654322;
  const initData = new URLSearchParams(await signInitData(userId, true));
  // Canonical base64url for 63 bytes: valid encoding, deliberately wrong Ed25519 length.
  initData.set("signature", "A".repeat(84));
  initData.set("hash", "0".repeat(64));
  const authLogSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  const response = await exports.default.fetch(new Request("https://pet-together.test/api/pair/me", {
    headers: { "X-Telegram-Init-Data": initData.toString() }
  }));
  const authLogPayload = authLogSpy.mock.calls.map(call => call.map(String).join(" ")).join("\n");
  authLogSpy.mockRestore();
  const data = await response.json() as any;
  expect(response.status).toBe(401);
  expect(data.auth_reason).toBe("authentication_failed");
  expect(data.auth_diagnostics).toMatchObject({
    worker_revision: "telegram-auth-strict-input-matrix-2026-12-21-10",
    hash_match: null, hmac_check_stage: "not_disclosed", ed25519_signature_valid: null,
    ed25519_check_stage: "signature_invalid_length", failure_stage: "authentication_failed"
  });
  expect(data.auth_diagnostics).not.toHaveProperty("field_names");
  expect(data.auth_diagnostics).not.toHaveProperty("init_data");
  expect(data.auth_diagnostics).not.toHaveProperty("received_hash");
  expect(data.auth_diagnostics).not.toHaveProperty("calculated_hash");
  expect(data.auth_diagnostics).not.toHaveProperty("bot_token");
  expect(data.auth_diagnostics).not.toHaveProperty("secret_key");
  expect(data.auth_diagnostics).not.toHaveProperty("user_id");
  expect(data.auth_diagnostics).not.toHaveProperty("user");
  expect(data.auth_diagnostics).not.toHaveProperty("token_whitespace_hmac");
  const safeDiagnosticJson = JSON.stringify(data.auth_diagnostics);
  expect(safeDiagnosticJson).not.toContain(BOT_TOKEN);
  expect(authLogPayload).not.toContain(BOT_TOKEN);
  expect(authLogPayload).not.toContain("synthetic-ed25519-signature");
  expect(authLogPayload).not.toContain("Test + % café");
});

async function apiRaw(userId: number, path: string, rawBody: string) {
  const initData = await signInitData(userId);
  const response = await exports.default.fetch(new Request(`https://pet-together.test${path}`, {
    method: "POST",
    headers: {
      "X-Telegram-Init-Data": initData,
      "content-type": "application/json"
    },
    body: rawBody
  }));
  return { response, data: await response.json() as any };
}

async function webhook(updateId: number, messageId: number, userId: number, chatId: number, text: string, extraMessageFields: Record<string, unknown> = {}) {
  const response = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
    },
    body: JSON.stringify({
      update_id: updateId,
      message: {
        message_id: messageId,
        from: { id: userId, is_bot: false },
        chat: { id: chatId, type: "supergroup" },
        ...extraMessageFields,
        text
      }
    })
  }));
  return { response, data: await response.json() as any };
}

async function createLinkedPair(userA: number, userB: number, chatId: number) {
  const created = await api(userA, "/api/pair/create", "POST", {});
  expect(created.response.status).toBe(201);
  const invite = await api(userA, "/api/pair/invite", "POST", {});
  expect(invite.response.status).toBe(201);
  const joined = await api(userB, "/api/pair/join", "POST", { token: invite.data.invite_token });
  expect(joined.response.status).toBe(200);

  expect((await api(userA, "/api/pair/consent", "POST", { consent: true })).response.status).toBe(200);
  expect((await api(userB, "/api/pair/consent", "POST", { consent: true })).response.status).toBe(200);

  const firstLink = await webhook(chatId * -10 - 1, 1, userA, chatId, "/link");
  expect(firstLink.data.link_status).toBe("waiting_for_partner_confirmation");
  const secondLink = await webhook(chatId * -10 - 2, 2, userB, chatId, "/link");
  expect(secondLink.data.link_status).toBe("linked");
  return created.data.pair_id as string;
}

async function confirmSharedEgg(userA: number, userB: number, eggId: string) {
  const proposal = await api(userA, "/api/pair/egg-selection", "POST", { egg_id: eggId });
  expect(proposal.response.status).toBe(201);
  const confirmation = await api(userB, "/api/pair/egg-selection/confirm", "POST", {
    selection_id: proposal.data.selection_id
  });
  expect(confirmation.response.status).toBe(200);
  expect(confirmation.data.pet_created).toBe(true);
}



async function officialTelegramFixture(token = BOT_TOKEN): Promise<string> {
  const params = new URLSearchParams();
  params.set("auth_date", "1733584787");
  params.set("chat_instance", "8134722200314281151");
  params.set("chat_type", "private");
  params.set("user", '{"id":279058397,"first_name":"Vladislav + - ? \\/","last_name":"Kibenko","username":"vdkfrost","language_code":"ru","is_premium":true,"allows_write_to_pm":true,"photo_url":"https:\\/\\/t.me\\/i\\/userpic\\/320\\/4FPEE4tmP3ATHa57u6MqTDih13LTOiMoKoLDRG4PnSA.svg"}');
  params.set("signature", "zL-ucjNyREiHDE8aihFwpfR9aggP2xiAo3NSpfe-p7IbCisNlDKlo7Kb6G4D0Ao2mBrSgEk4maLSdv6MLIlADQ");
  const check = [...params.entries()].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(([k,v]) => k+"="+v).join("\n");
  const root = await crypto.subtle.importKey("raw", encoder.encode("WebAppData"), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  const derived = await crypto.subtle.sign("HMAC", root, encoder.encode(token));
  const key = await crypto.subtle.importKey("raw", derived, {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  params.set("hash", toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(check))));
  return params.toString();
}

async function resignFixtureHmac(params: URLSearchParams, token = BOT_TOKEN): Promise<string> {
  params.delete("hash");
  const check = [...params.entries()]
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, value]) => key + "=" + value).join("\n");
  const root = await crypto.subtle.importKey("raw", encoder.encode("WebAppData"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const derived = await crypto.subtle.sign("HMAC", root, encoder.encode(token));
  const key = await crypto.subtle.importKey("raw", derived, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  params.set("hash", toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(check))));
  return params.toString();
}

describe("Telegram initData strict validation and independent crypto checks", () => {
  it.each([
    ["both pass", "valid", BOT_TOKEN, true, true],
    ["HMAC only fails", "wrong-token", "synthetic-wrong-token", false, true],
    ["Ed25519 only fails", "alter-signature", BOT_TOKEN, true, false],
    ["both fail", "tamper-fields", BOT_TOKEN, false, false]
  ])("classifies independent HMAC/Ed25519 matrix: %s", async (_label, mutation, token, hmacValid, edValid) => {
    const params = new URLSearchParams(await officialTelegramFixture(BOT_TOKEN));
    if (mutation === "alter-signature") {
      const encoded = params.get("signature") || "";
      const normalized = encoded.replaceAll("-", "+").replaceAll("_", "/");
      const bytes = Uint8Array.from(atob(normalized + "=".repeat((4 - normalized.length % 4) % 4)), char => char.charCodeAt(0));
      bytes[0] ^= 1;
      const altered = btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
      params.set("signature", altered);
      // Recompute HMAC over the altered signature: only Ed25519 should fail.
      await resignFixtureHmac(params, BOT_TOKEN);
    } else if (mutation === "tamper-fields") {
      params.set("user", '{"id":279058397,"first_name":"tampered"}');
      // Keep the original HMAC and Ed25519 signature: both must now fail.
    }
    const result = await verifyTelegramInitData(params.toString(), token as string, "7342037359");
    expect(result.diagnostics.hash_match).toBe(hmacValid);
    expect(result.diagnostics.ed25519_signature_valid).toBe(edValid);
    expect(result.diagnostics.ed25519_check_stage).toBe(edValid ? "verified" : "signature_invalid_for_configured_bot");
    // The published Telegram fixture has an old auth_date; freshness is intentionally
    // evaluated after both independent cryptographic checks.
    expect(result.reason).toBe(hmacValid ? "auth_data_expired" : "hash_mismatch");
  });

  it("classifies missing initData, token, hash and auth_date as input failures", async () => {
    expect((await verifyTelegramInitData("", BOT_TOKEN, "9005472389")).reason).toBe("missing_init_data");
    const valid = new URLSearchParams(await signInitData(987650100));
    expect((await verifyTelegramInitData(valid.toString(), "", "9005472389")).reason).toBe("missing_bot_token");
    const noHash = new URLSearchParams(valid); noHash.delete("hash");
    expect((await verifyTelegramInitData(noHash.toString(), BOT_TOKEN, "9005472389")).reason).toBe("missing_hash");
    const noDate = new URLSearchParams(valid); noDate.delete("auth_date");
    expect((await verifyTelegramInitData(noDate.toString(), BOT_TOKEN, "9005472389")).reason).toBe("missing_auth_date");
  });

  it("still runs independent Ed25519 verification when the Bot Token is absent", async () => {
    const result = await verifyTelegramInitData(await officialTelegramFixture(BOT_TOKEN), "", "7342037359");
    expect(result.reason).toBe("missing_bot_token");
    expect(result.diagnostics.ed25519_signature_valid).toBe(true);
    expect(result.diagnostics.ed25519_check_stage).toBe("verified");
    expect(result.diagnostics.hash_match).toBeNull();
    expect(result.diagnostics.hmac_check_stage).toBe("bot_token_not_configured");
  });

  it("installs the outbound fetch deny stub before Worker tests and returns only its local 503", async () => {
    expect(vi.isMockFunction(fetch)).toBe(true);
    const response = await fetch("https://network-disabled.invalid/test");
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ description: "Outbound network disabled in tests" });
  });

  it("detects tampering as simultaneous HMAC and Ed25519 failure from a valid signature", async () => {
    const params = new URLSearchParams(await officialTelegramFixture(BOT_TOKEN));
    params.set("user", '{"id":279058397,"first_name":"tampered"}');
    const result = await verifyTelegramInitData(params.toString(), BOT_TOKEN, "7342037359");
    expect(result.diagnostics.hash_match).toBe(false);
    expect(result.diagnostics.ed25519_signature_valid).toBe(false);
    expect(result.reason).toBe("hash_mismatch");
  });

  it("distinguishes an unconfigured Bot ID from an invalid signature", async () => {
    const result = await verifyTelegramInitData(await officialTelegramFixture(BOT_TOKEN), BOT_TOKEN, "");
    expect(result.diagnostics.hash_match).toBe(true);
    expect(result.diagnostics.ed25519_signature_valid).toBeNull();
    expect(result.diagnostics.ed25519_check_stage).toBe("bot_id_not_configured");
  });

  it("classifies Ed25519 public-key import exceptions separately", async () => {
    const raw = await officialTelegramFixture(BOT_TOKEN);
    const original = crypto.subtle.importKey.bind(crypto.subtle);
    const spy = vi.spyOn(crypto.subtle, "importKey").mockImplementation(async (format, keyData, algorithm, extractable, usages) => {
      if (typeof algorithm === "object" && algorithm !== null && algorithm.name === "Ed25519") {
        throw new Error("synthetic Ed25519 import failure");
      }
      return original(format, keyData, algorithm, extractable, usages);
    });
    try {
      const result = await verifyTelegramInitData(raw, BOT_TOKEN, "7342037359");
      expect(result.diagnostics.hash_match).toBe(true);
      expect(result.diagnostics.ed25519_signature_valid).toBeNull();
      expect(result.diagnostics.ed25519_check_stage).toBe("crypto_import_failed");
    } finally { spy.mockRestore(); }
  });

  it("classifies malformed and future auth_date values after HMAC verification", async () => {
    const malformed = await verifyTelegramInitData(await signInitData(987650099, false, BOT_TOKEN, "not-a-date"), BOT_TOKEN, "9005472389");
    expect(malformed.reason).toBe("invalid_auth_date");
    expect(malformed.diagnostics.hash_match).toBe(true);
    const futureDate = String(Math.floor(Date.now() / 1000) + 3600);
    const future = await verifyTelegramInitData(await signInitData(987650098, false, BOT_TOKEN, futureDate), BOT_TOKEN, "9005472389");
    expect(future.reason).toBe("auth_date_in_future");
    expect(future.diagnostics.hash_match).toBe(true);
  });

  it("preserves UTF-8 and URLSearchParams form encoding in the HMAC check string", async () => {
    const raw = await signInitData(987650097);
    expect(raw).toContain("%2B");
    expect(raw).toContain("%25");
    expect(raw).toContain("%C3%A9");
    const result = await verifyTelegramInitData(raw, BOT_TOKEN, "9005472389");
    expect(result.reason).toBe("ok");
    expect(result.diagnostics.hash_match).toBe(true);
  });

  it("rejects malformed HMAC hash formats before cryptographic classification", async () => {
    const valid = new URLSearchParams(await signInitData(987650101));
    valid.set("hash", "g".repeat(64));
    expect((await verifyTelegramInitData(valid.toString(), BOT_TOKEN, "9005472389")).reason).toBe("malformed_hash");
    valid.set("hash", "a".repeat(63));
    expect((await verifyTelegramInitData(valid.toString(), BOT_TOKEN, "9005472389")).reason).toBe("malformed_hash");
  });

  it("rejects duplicate parameters, including duplicate hash and user fields", async () => {
    const raw = await signInitData(987650102);
    for (const suffix of ["&hash=" + "a".repeat(64), "&user=%7B%22id%22%3A1%7D"]) {
      const result = await verifyTelegramInitData(raw + suffix, BOT_TOKEN, "9005472389");
      expect(result.reason).toBe("duplicate_parameters");
      expect(result.diagnostics.hash_match).toBeNull();
      expect(result.diagnostics.ed25519_signature_valid).toBeNull();
    }
  });

  it("distinguishes malformed percent escapes from invalid UTF-8", async () => {
    const base = await signInitData(987650103);
    expect((await verifyTelegramInitData(base + "&extra=%ZZ", BOT_TOKEN, "9005472389")).reason).toBe("malformed_percent_encoding");
    expect((await verifyTelegramInitData(base + "&extra=%E0%A4", BOT_TOKEN, "9005472389")).reason).toBe("invalid_utf8");
  });

  it("classifies missing, malformed and wrong-length Ed25519 signatures without mislabelling crypto failures", async () => {
    const base = new URLSearchParams(await signInitData(987650104));
    const missing = new URLSearchParams(base); missing.delete("signature");
    let result = await verifyTelegramInitData(missing.toString(), BOT_TOKEN, "9005472389");
    expect(result.diagnostics.hash_match).toBe(true);
    expect(result.diagnostics.ed25519_check_stage).toBe("signature_missing");

    base.set("signature", "%%%");
    result = await verifyTelegramInitData(base.toString(), BOT_TOKEN, "9005472389");
    expect(result.diagnostics.ed25519_check_stage).toBe("signature_malformed_base64url");

    // Non-zero unused trailing bits can decode to the same bytes in permissive
    // base64 decoders. Require the unique canonical base64url representation.
    const validSignature = new URLSearchParams(await officialTelegramFixture(BOT_TOKEN)).get("signature") || "";
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const lastIndex = alphabet.indexOf(validSignature.at(-1) || "");
    const nonCanonicalLast = (lastIndex & 0b110000) | ((lastIndex + 1) & 0b001111);
    base.set("signature", validSignature.slice(0, -1) + alphabet[nonCanonicalLast]);
    result = await verifyTelegramInitData(base.toString(), BOT_TOKEN, "9005472389");
    expect(result.diagnostics.ed25519_check_stage).toBe("signature_malformed_base64url");

    base.set("signature", "AQID");
    result = await verifyTelegramInitData(base.toString(), BOT_TOKEN, "9005472389");
    expect(result.diagnostics.ed25519_check_stage).toBe("signature_invalid_length");
  });

  it("reports WebCrypto verify exceptions separately while retaining an independent HMAC result", async () => {
    const raw = await officialTelegramFixture(BOT_TOKEN);
    const spy = vi.spyOn(crypto.subtle, "verify").mockImplementation(async () => { throw new Error("synthetic crypto failure"); });
    try {
      const result = await verifyTelegramInitData(raw, BOT_TOKEN, "7342037359");
      expect(result.diagnostics.hash_match).toBe(true);
      expect(result.diagnostics.ed25519_signature_valid).toBeNull();
      expect(result.diagnostics.ed25519_check_stage).toBe("crypto_verify_failed");
    } finally { spy.mockRestore(); }
  });

  it("does not expose token shape, candidate HMAC booleans, hashes or initData in diagnostics", async () => {
    const result = await verifyTelegramInitData(await signInitData(987650105), BOT_TOKEN + "\\n", "9005472389");
    const diagnostic = JSON.stringify(result.diagnostics);
    for (const forbidden of [BOT_TOKEN, "token_whitespace_hmac", "trimmed_hmac_match", "bom_stripped_hmac_match", "received_hash", "calculated_hash", "init_data"]) {
      expect(diagnostic).not.toContain(forbidden);
    }
    expect(result.reason).toBe("hash_mismatch");
  });
});

describe("Pet Together Worker + local D1 integration", () => {

  it("enforces an atomic per-user write request limit and returns Retry-After", async () => {
    const userId = 710099901;
    const attempts = await Promise.all(Array.from({ length: 62 }, () =>
      api(userId, "/api/pair/create", "POST", {})
    ));
    const limited = attempts.filter(result => result.response.status === 429);
    const allowed = attempts.filter(result => result.response.status !== 429);
    expect(limited).toHaveLength(2);
    expect(allowed).toHaveLength(60);
    expect(limited.every(result => result.data.error === "api_rate_limited")).toBe(true);
    expect(limited.every(result => Number(result.response.headers.get("retry-after")) > 0)).toBe(true);
  });

  it("creates pair-wide Plus invoices and activates both members after verified Stars payment", async () => {
    const userA = 710009901;
    const userB = 710009902;
    const chatId = -100710009901;
    const pairId = await createLinkedPair(userA, userB, chatId);

    let invoicePayload = "";
    let canceledChargeId = "";
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/createInvoiceLink")) {
        invoicePayload = String((JSON.parse(String(init?.body || "{}")) as any).payload || "");
        return new Response(JSON.stringify({ ok: true, result: "https://t.me/$test_plus_invoice" }), {
          status: 200, headers: { "content-type": "application/json" }
        });
      }
      if (url.endsWith("/editUserStarSubscription")) {
        canceledChargeId = String((JSON.parse(String(init?.body || "{}")) as any).telegram_payment_charge_id || "");
        return new Response(JSON.stringify({ ok: true, result: true }), {
          status: 200, headers: { "content-type": "application/json" }
        });
      }
      if (url.endsWith("/answerPreCheckoutQuery")) {
        return new Response(JSON.stringify({ ok: true, result: true }), {
          status: 200, headers: { "content-type": "application/json" }
        });
      }
      throw new Error("Unexpected Telegram API request: " + url);
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const invoiceAttempts = await Promise.all([
        api(userA, "/api/pair/plus/invoice", "POST", {}),
        api(userA, "/api/pair/plus/invoice", "POST", {})
      ]);
      const invoice = invoiceAttempts.find(result => result.response.status === 200)!;
      const concurrentConflict = invoiceAttempts.find(result => result.response.status === 409);
      expect(invoice).toBeTruthy();
      expect(concurrentConflict?.data.error).toBe("plus_invoice_already_exists");
      expect(invoice.data.amount_stars).toBe(200);
      expect(invoice.data.invoice_url).toBe("https://t.me/$test_plus_invoice");
      const duplicateInvoice = await api(userB, "/api/pair/plus/invoice", "POST", {});
      expect(duplicateInvoice.response.status).toBe(409);
      expect(duplicateInvoice.data.error).toBe("plus_invoice_already_exists");

      expect(invoicePayload.length).toBeGreaterThan(10);
      const payload = invoicePayload;
      const intent = await env.DB.prepare(
        "SELECT invoice_payload_hash FROM plus_invoice_intents WHERE pair_id = ? AND payer_telegram_user_id = ?"
      ).bind(pairId, String(userA)).first<{invoice_payload_hash:string}>();
      expect(intent?.invoice_payload_hash).toBe(toHex(await crypto.subtle.digest("SHA-256", encoder.encode(payload))));

      const preCheckout = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
        },
        body: JSON.stringify({
          update_id: 710009811,
          pre_checkout_query: {
            id: "precheckout-710009811",
            from: { id: userA },
            currency: "XTR",
            total_amount: 200,
            invoice_payload: payload
          }
        })
      }));
      expect(preCheckout.status).toBe(200);
      const approvedIntent = await env.DB.prepare(
        "SELECT precheckout_approved_at FROM plus_invoice_intents WHERE pair_id = ?"
      ).bind(pairId).first<{precheckout_approved_at:number|null}>();
      expect(Number(approvedIntent?.precheckout_approved_at || 0)).toBeGreaterThan(0);

      const revokeInFlight = await api(userA, "/api/pair/plus/invoice/revoke", "POST", {
        intent_id: invoice.data.intent_id
      });
      expect(revokeInFlight.response.status).toBe(409);
      expect(revokeInFlight.data.error).toBe("invoice_payment_in_progress");

      const canceledBeforePayment = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
        },
        body: JSON.stringify({
          update_id: 710009810,
          subscription: { user: { id: userA }, invoice_payload: payload, state: "canceled" }
        })
      }));
      expect(canceledBeforePayment.status).toBe(200);
      const replacementInvoice = await api(userA, "/api/pair/plus/invoice", "POST", {});
      expect(replacementInvoice.response.status).toBe(409);
      expect(replacementInvoice.data.error).toBe("plus_invoice_already_exists");

      const paymentResponse = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
        },
        body: JSON.stringify({
          update_id: 710009812,
          message: {
            message_id: 812,
            from: { id: userA, is_bot: false },
            chat: { id: userA, type: "private" },
            successful_payment: {
              currency: "XTR",
              total_amount: 200,
              invoice_payload: payload,
              telegram_payment_charge_id: "test-charge-710009812",
              is_recurring: false,
              is_first_recurring: true,
              subscription_expiration_date: Math.floor(Date.now() / 1000) + 2592000
            }
          }
        })
      }));
      expect(paymentResponse.status).toBe(200);
      const reconciledIntent = await env.DB.prepare(
        "SELECT status, precheckout_approved_at FROM plus_invoice_intents WHERE pair_id = ?"
      ).bind(pairId).first<{status:string;precheckout_approved_at:number|null}>();
      expect(reconciledIntent?.status).toBe("active");
      expect(Number(reconciledIntent?.precheckout_approved_at || 0)).toBeGreaterThan(0);
      const subscription = await env.DB.prepare(
        "SELECT tier_key, status, payer_telegram_user_id, expires_at FROM pair_subscriptions WHERE pair_id = ?"
      ).bind(pairId).first<any>();
      expect(subscription?.tier_key).toBe("plus");
      expect(subscription?.status).toBe("active");
      expect(subscription?.payer_telegram_user_id).toBe(String(userA));
      expect(Number(subscription?.expires_at)).toBeGreaterThan(Date.now());
      const plusQuest = await env.DB.prepare(
        "SELECT progress, completed_at FROM pair_quest_progress WHERE pair_id = ? AND quest_id = 'plus_creator'"
      ).bind(pairId).first<any>();
      expect(plusQuest?.progress).toBe(1);
      expect(plusQuest?.completed_at).not.toBeNull();

      const firstChargeId = "test-charge-710009812";
      const renewalExpirySeconds = Math.floor(Date.now() / 1000) + 2 * 2592000;
      const renewalResponse = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
        },
        body: JSON.stringify({
          update_id: 710009815,
          message: {
            message_id: 815,
            from: { id: userA, is_bot: false },
            chat: { id: userA, type: "private" },
            successful_payment: {
              currency: "XTR",
              total_amount: 200,
              invoice_payload: payload,
              telegram_payment_charge_id: "renewal-charge-710009815",
              is_recurring: true,
              subscription_expiration_date: renewalExpirySeconds
            }
          }
        })
      }));
      expect(renewalResponse.status).toBe(200);
      const chargeState = await env.DB.prepare(
        "SELECT provider_charge_id, subscription_charge_id FROM pair_subscriptions WHERE pair_id = ?"
      ).bind(pairId).first<any>();
      expect(chargeState?.provider_charge_id).toBe("renewal-charge-710009815");
      expect(chargeState?.subscription_charge_id).toBe(firstChargeId);

      const mismatchedRefund = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
        },
        body: JSON.stringify({
          update_id: 710009818,
          message: {
            message_id: 818,
            from: { id: userA, is_bot: false },
            chat: { id: userA, type: "private" },
            refunded_payment: {
              currency: "XTR",
              total_amount: 1,
              invoice_payload: payload,
              telegram_payment_charge_id: "renewal-charge-710009815"
            }
          }
        })
      }));
      expect(mismatchedRefund.status).toBe(200);
      const mismatchResult = await mismatchedRefund.json() as any;
      expect(mismatchResult.reason).toBe("refund_mismatch");
      const afterMismatchedRefund = await env.DB.prepare(
        "SELECT tier_key, status FROM pair_subscriptions WHERE pair_id = ?"
      ).bind(pairId).first<any>();
      expect(afterMismatchedRefund?.tier_key).toBe("plus");
      expect(afterMismatchedRefund?.status).toBe("active");

      const refundedOlderCharge = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
        },
        body: JSON.stringify({
          update_id: 710009814,
          message: {
            message_id: 814,
            from: { id: userA, is_bot: false },
            chat: { id: userA, type: "private" },
            refunded_payment: {
              currency: "XTR",
              total_amount: 200,
              invoice_payload: payload,
              telegram_payment_charge_id: firstChargeId
            }
          }
        })
      }));
      expect(refundedOlderCharge.status).toBe(200);
      const afterOlderRefund = await env.DB.prepare(
        "SELECT tier_key, status, provider_charge_id FROM pair_subscriptions WHERE pair_id = ?"
      ).bind(pairId).first<any>();
      expect(afterOlderRefund?.tier_key).toBe("plus");
      expect(afterOlderRefund?.status).toBe("active");
      expect(afterOlderRefund?.provider_charge_id).toBe("renewal-charge-710009815");

      const partnerProgress = await api(userB, "/api/pair/progress");
      expect(partnerProgress.data.subscription.tier).toBe("plus");
      const partnerCancel = await api(userB, "/api/pair/plus/cancel", "POST", {});
      expect(partnerCancel.response.status).toBe(403);
      const payerCancel = await api(userA, "/api/pair/plus/cancel", "POST", {});
      expect(payerCancel.response.status).toBe(200);
      expect(canceledChargeId).toBe(firstChargeId);

      const canceled = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
        },
        body: JSON.stringify({
          update_id: 710009813,
          subscription: { user: { id: userA }, invoice_payload: payload, state: "canceled" }
        })
      }));
      expect(canceled.status).toBe(200);
      const renewalState = await env.DB.prepare(
        "SELECT auto_renew_enabled FROM pair_subscriptions WHERE pair_id = ?"
      ).bind(pairId).first<{auto_renew_enabled:number}>();
      expect(renewalState?.auto_renew_enabled).toBe(0);

      const refunded = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
        },
        body: JSON.stringify({
          update_id: 710009816,
          message: {
            message_id: 816,
            from: { id: userA, is_bot: false },
            chat: { id: userA, type: "private" },
            refunded_payment: {
              currency: "XTR",
              total_amount: 200,
              invoice_payload: payload,
              telegram_payment_charge_id: "renewal-charge-710009815"
            }
          }
        })
      }));
      expect(refunded.status).toBe(200);
      const refundedSubscription = await env.DB.prepare(
        "SELECT tier_key, status FROM pair_subscriptions WHERE pair_id = ?"
      ).bind(pairId).first<{tier_key:string;status:string}>();
      expect(refundedSubscription?.tier_key).toBe("free");
      expect(refundedSubscription?.status).toBe("refunded");
      const refundedIntent = await env.DB.prepare(
        "SELECT status, precheckout_approved_at FROM plus_invoice_intents WHERE pair_id = ?"
      ).bind(pairId).first<any>();
      expect(refundedIntent?.status).toBe("revoked");
      expect(refundedIntent?.precheckout_approved_at).toBeNull();

      const replayedPayment = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
        },
        body: JSON.stringify({
          update_id: 710009819,
          message: {
            message_id: 819,
            from: { id: userA, is_bot: false },
            chat: { id: userA, type: "private" },
            successful_payment: {
              currency: "XTR",
              total_amount: 200,
              invoice_payload: payload,
              telegram_payment_charge_id: "renewal-charge-710009815",
              is_recurring: true,
              subscription_expiration_date: renewalExpirySeconds
            }
          }
        })
      }));
      expect(replayedPayment.status).toBe(200);
      const replayResult = await replayedPayment.json() as any;
      expect(replayResult.reason).toBe("charge_already_refunded");
      const afterReplay = await env.DB.prepare(
        "SELECT tier_key, status FROM pair_subscriptions WHERE pair_id = ?"
      ).bind(pairId).first<any>();
      expect(afterReplay?.tier_key).toBe("free");
      expect(afterReplay?.status).toBe("refunded");

      const staleActiveUpdate = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
        },
        body: JSON.stringify({
          update_id: 710009822,
          subscription: { user: { id: userA }, invoice_payload: payload, state: "active" }
        })
      }));
      expect(staleActiveUpdate.status).toBe(200);
      const afterStaleActiveUpdate = await env.DB.prepare(
        "SELECT status FROM plus_invoice_intents WHERE pair_id = ? AND invoice_payload_hash = ?"
      ).bind(pairId, toHex(await crypto.subtle.digest("SHA-256", encoder.encode(payload)))).first<{status:string}>();
      expect(afterStaleActiveUpdate?.status).toBe("revoked");

      const preemptiveInvoice = await api(userA, "/api/pair/plus/invoice", "POST", {});
      expect(preemptiveInvoice.response.status).toBe(200);
      const preemptivePayload = invoicePayload;
      const preemptiveCharge = "refund-before-success-charge-710009823";
      const refundArrivesFirst = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
        },
        body: JSON.stringify({
          update_id: 710009823,
          message: {
            message_id: 823,
            from: { id: userA, is_bot: false },
            chat: { id: userA, type: "private" },
            refunded_payment: {
              currency: "XTR",
              total_amount: 200,
              invoice_payload: preemptivePayload,
              telegram_payment_charge_id: preemptiveCharge
            }
          }
        })
      }));
      expect(refundArrivesFirst.status).toBe(200);
      const preemptiveRefundRow = await env.DB.prepare(
        "SELECT status, payer_telegram_user_id FROM payment_transactions WHERE telegram_payment_charge_id = ?"
      ).bind(preemptiveCharge).first<any>();
      expect(preemptiveRefundRow?.status).toBe("refunded");
      expect(preemptiveRefundRow?.payer_telegram_user_id).toBe(String(userA));

      const delayedSuccessAfterRefund = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
        },
        body: JSON.stringify({
          update_id: 710009824,
          message: {
            message_id: 824,
            from: { id: userA, is_bot: false },
            chat: { id: userA, type: "private" },
            successful_payment: {
              currency: "XTR",
              total_amount: 200,
              invoice_payload: preemptivePayload,
              telegram_payment_charge_id: preemptiveCharge,
              is_recurring: false,
              is_first_recurring: true,
              subscription_expiration_date: Math.floor(Date.now() / 1000) + 2592000
            }
          }
        })
      }));
      expect(delayedSuccessAfterRefund.status).toBe(200);
      const delayedSuccessResult = await delayedSuccessAfterRefund.json() as any;
      expect(delayedSuccessResult.reason).toBe("charge_already_refunded");
      const stillFreeAfterDelayedSuccess = await env.DB.prepare(
        "SELECT tier_key, status FROM pair_subscriptions WHERE pair_id = ?"
      ).bind(pairId).first<any>();
      expect(stillFreeAfterDelayedSuccess?.tier_key).toBe("free");

      const repurchaseInvoice = await api(userA, "/api/pair/plus/invoice", "POST", {});
      expect(repurchaseInvoice.response.status).toBe(200);
      const replacementPayload = invoicePayload;
      const replacementPreCheckout = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
        },
        body: JSON.stringify({
          update_id: 710009820,
          pre_checkout_query: {
            id: "precheckout-after-refund-710009820",
            from: { id: userA },
            currency: "XTR",
            total_amount: 200,
            invoice_payload: replacementPayload
          }
        })
      }));
      expect(replacementPreCheckout.status).toBe(200);
      const replacementExpiry = Math.floor(Date.now() / 1000) + 2592000;
      const replacementPayment = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
        },
        body: JSON.stringify({
          update_id: 710009821,
          message: {
            message_id: 821,
            from: { id: userA, is_bot: false },
            chat: { id: userA, type: "private" },
            successful_payment: {
              currency: "XTR",
              total_amount: 200,
              invoice_payload: replacementPayload,
              telegram_payment_charge_id: "after-refund-charge-710009821",
              is_recurring: false,
              is_first_recurring: true,
              subscription_expiration_date: replacementExpiry
            }
          }
        })
      }));
      expect(replacementPayment.status).toBe(200);
      const repurchasedSubscription = await env.DB.prepare(
        "SELECT tier_key, status, provider_charge_id, subscription_charge_id, expires_at FROM pair_subscriptions WHERE pair_id = ?"
      ).bind(pairId).first<any>();
      expect(repurchasedSubscription?.tier_key).toBe("plus");
      expect(repurchasedSubscription?.status).toBe("active");
      expect(repurchasedSubscription?.provider_charge_id).toBe("after-refund-charge-710009821");
      expect(repurchasedSubscription?.subscription_charge_id).toBe("after-refund-charge-710009821");
      expect(Number(repurchasedSubscription?.expires_at)).toBeGreaterThan(Date.now());
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not grant Plus for a revoked invoice that never passed Telegram pre-checkout", async () => {
    const userA = 710009921;
    const userB = 710009922;
    const chatId = -100710009921;
    const pairId = await createLinkedPair(userA, userB, chatId);
    let payload = "";
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/createInvoiceLink")) {
        payload = String((JSON.parse(String(init?.body || "{}")) as any).payload || "");
        return new Response(JSON.stringify({ ok: true, result: "https://t.me/$revoked_invoice" }), {
          status: 200, headers: { "content-type": "application/json" }
        });
      }
      throw new Error("Unexpected Telegram API request: " + url);
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const invoice = await api(userA, "/api/pair/plus/invoice", "POST", {});
      expect(invoice.response.status).toBe(200);
      expect(payload.length).toBeGreaterThan(10);
      await env.DB.prepare(
        "UPDATE plus_invoice_intents SET status = 'revoked', revoked_at = ? WHERE pair_id = ?"
      ).bind(Date.now(), pairId).run();

      const paymentResponse = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
        },
        body: JSON.stringify({
          update_id: 710009923,
          message: {
            message_id: 923,
            from: { id: userA, is_bot: false },
            chat: { id: userA, type: "private" },
            successful_payment: {
              currency: "XTR",
              total_amount: 200,
              invoice_payload: payload,
              telegram_payment_charge_id: "revoked-unapproved-charge-710009923",
              is_recurring: false,
              is_first_recurring: true,
              subscription_expiration_date: Math.floor(Date.now() / 1000) + 2592000
            }
          }
        })
      }));
      expect(paymentResponse.status).toBe(400);
      const transaction = await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM payment_transactions WHERE telegram_payment_charge_id = ?"
      ).bind("revoked-unapproved-charge-710009923").first<{count:number}>();
      expect(transaction?.count).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("releases an approved Plus invoice lock after 24 hours without a payment outcome", async () => {
    const userA = 710009931;
    const userB = 710009932;
    const chatId = -100710009931;
    const pairId = await createLinkedPair(userA, userB, chatId);
    const payloads: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/createInvoiceLink")) {
        payloads.push(String((JSON.parse(String(init?.body || "{}")) as any).payload || ""));
        return new Response(JSON.stringify({ ok: true, result: "https://t.me/$stale_plus_invoice" }), {
          status: 200, headers: { "content-type": "application/json" }
        });
      }
      if (url.endsWith("/answerPreCheckoutQuery")) {
        return new Response(JSON.stringify({ ok: true, result: true }), {
          status: 200, headers: { "content-type": "application/json" }
        });
      }
      throw new Error("Unexpected Telegram API request: " + url);
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const firstInvoice = await api(userA, "/api/pair/plus/invoice", "POST", {});
      expect(firstInvoice.response.status).toBe(200);
      const firstPayload = payloads[0];
      const preCheckout = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
        },
        body: JSON.stringify({
          update_id: 710009933,
          pre_checkout_query: {
            id: "precheckout-stale-710009933",
            from: { id: userA },
            currency: "XTR",
            total_amount: 200,
            invoice_payload: firstPayload
          }
        })
      }));
      expect(preCheckout.status).toBe(200);

      const staleAt = Date.now() - 25 * 60 * 60 * 1000;
      await env.DB.prepare(
        "UPDATE plus_invoice_intents SET expires_at = ?, precheckout_approved_at = ? WHERE pair_id = ?"
      ).bind(staleAt, staleAt, pairId).run();

      const replacement = await api(userA, "/api/pair/plus/invoice", "POST", {});
      expect(replacement.response.status).toBe(200);
      expect(payloads).toHaveLength(2);
      const intents = await env.DB.prepare(
        "SELECT status, precheckout_approved_at FROM plus_invoice_intents WHERE pair_id = ? ORDER BY created_at, rowid"
      ).bind(pairId).all<{status:string;precheckout_approved_at:number|null}>();
      expect(intents.results).toHaveLength(2);
      expect(intents.results[0].status).toBe("revoked");
      expect(intents.results[0].precheckout_approved_at).toBeNull();
      expect(intents.results[1].status).toBe("pending");

      // Legacy paid intents without the new pre-checkout marker must also be
      // released after the associated entitlement has been expired for 24 hours.
      const expiredAt = Date.now() - 25 * 60 * 60 * 1000;
      const replacementPayloadHash = toHex(await crypto.subtle.digest("SHA-256", encoder.encode(payloads[1])));
      await env.DB.prepare(
        "UPDATE plus_invoice_intents SET status = 'active', expires_at = NULL, precheckout_approved_at = NULL WHERE pair_id = ? AND invoice_payload_hash = ?"
      ).bind(pairId, replacementPayloadHash).run();
      await env.DB.prepare(
        `INSERT INTO pair_subscriptions
         (pair_id, tier_key, status, provider_charge_id, subscription_charge_id,
          payer_telegram_user_id, auto_renew_enabled, starts_at, expires_at, updated_at)
         VALUES (?, 'plus', 'active', 'stale-expired-charge', 'stale-expired-charge',
                 ?, 0, ?, ?, ?)`
      ).bind(pairId, String(userA), expiredAt - 2592000000, expiredAt, Date.now()).run();
      const afterExpiredEntitlement = await api(userA, "/api/pair/plus/invoice", "POST", {});
      expect(afterExpiredEntitlement.response.status).toBe(200);
      const oldActiveIntent = await env.DB.prepare(
        "SELECT status FROM plus_invoice_intents WHERE pair_id = ? AND invoice_payload_hash = ?"
      ).bind(pairId, toHex(await crypto.subtle.digest("SHA-256", encoder.encode(payloads[1])))).first<{status:string}>();
      expect(oldActiveIntent?.status).toBe("revoked");
      expect(payloads).toHaveLength(3);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("ignores Telegram service messages without consuming pair activity", async () => {
    const userA = 710000131;
    const userB = 710000132;
    const chatId = -100710000131;
    const pairId = await createLinkedPair(userA, userB, chatId);
    await confirmSharedEgg(userA, userB, "egg_03");
    const result = await webhook(710001301, 1, userA, chatId, "", {
      new_chat_members: [{ id: 710000132, is_bot: false, first_name: "Partner" }]
    });
    expect(result.data.ignored).toBe(true);
    expect(result.data.reason).toBe("service_message");
    const progress = await env.DB.prepare(
      "SELECT counted_messages FROM daily_progress WHERE pair_id = ?"
    ).bind(pairId).first<{counted_messages:number}>();
    expect(progress).toBeNull();
  });

  it("bounds authenticated API JSON bodies and rejects malformed JSON", async () => {
    const tooLarge = await apiRaw(710000111, "/api/pair/join", JSON.stringify({ token: "x".repeat(9000) }));
    expect(tooLarge.response.status).toBe(413);
    expect(tooLarge.data.error).toBe("request_body_too_large");

    const malformed = await apiRaw(710000112, "/api/pair/join", "{not-json");
    expect(malformed.response.status).toBe(400);
    expect(malformed.data.error).toBe("invalid_json");
  });

  it("prevents concurrent requests from creating multiple pairs for one Telegram user", async () => {
    const userId = 710000121;
    const results = await Promise.all([
      api(userId, "/api/pair/create", "POST", {}),
      api(userId, "/api/pair/create", "POST", {})
    ]);
    expect(results.map(result => result.response.status).sort()).toEqual([201, 409]);
    const memberships = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM pair_members WHERE telegram_user_id = ?"
    ).bind(String(userId)).first<{count:number}>();
    expect(memberships?.count).toBe(1);
    const pairs = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM pairs WHERE id IN (SELECT pair_id FROM pair_members WHERE telegram_user_id = ?)"
    ).bind(String(userId)).first<{count:number}>();
    expect(pairs?.count).toBe(1);
  });

  it("links a pair correctly when both /link confirmations arrive concurrently", async () => {
    const userA = 710000161;
    const userB = 710000162;
    const chatId = -100710000161;
    const created = await api(userA, "/api/pair/create", "POST", {});
    expect(created.response.status).toBe(201);
    const invite = await api(userA, "/api/pair/invite", "POST", {});
    expect(invite.response.status).toBe(201);
    expect((await api(userB, "/api/pair/join", "POST", { token: invite.data.invite_token })).response.status).toBe(200);
    expect((await api(userA, "/api/pair/consent", "POST", { consent: true })).response.status).toBe(200);
    expect((await api(userB, "/api/pair/consent", "POST", { consent: true })).response.status).toBe(200);

    const confirmations = await Promise.all([
      webhook(710001601, 61, userA, chatId, "/link"),
      webhook(710001602, 62, userB, chatId, "/link")
    ]);
    expect(confirmations.every(result => result.data.link_status !== "link_conflict")).toBe(true);
    const pair = await env.DB.prepare("SELECT status, telegram_chat_id FROM pairs WHERE id = ?")
      .bind(created.data.pair_id).first<{status:string;telegram_chat_id:string|null}>();
    expect(pair?.status).toBe("active");
    expect(pair?.telegram_chat_id).toBe(String(chatId));
  });

  it("rejects linking one Telegram group to two different pairs", async () => {
    const firstChat = -100710000901;
    await createLinkedPair(710000901, 710000902, firstChat);

    const owner = 710000903;
    const partner = 710000904;
    const created = await api(owner, "/api/pair/create", "POST", {});
    expect(created.response.status).toBe(201);
    const invite = await api(owner, "/api/pair/invite", "POST", {});
    expect(invite.response.status).toBe(201);
    expect((await api(partner, "/api/pair/join", "POST", { token: invite.data.invite_token })).response.status).toBe(200);
    expect((await api(owner, "/api/pair/consent", "POST", { consent: true })).response.status).toBe(200);
    expect((await api(partner, "/api/pair/consent", "POST", { consent: true })).response.status).toBe(200);

    const firstConfirmation = await webhook(710009001, 3, owner, firstChat, "/link");
    expect(firstConfirmation.data.link_status).toBe("waiting_for_partner_confirmation");
    const secondConfirmation = await webhook(710009002, 4, partner, firstChat, "/link");
    expect(secondConfirmation.response.status).toBe(409);
    expect(secondConfirmation.data.link_status).toBe("link_conflict");
    const pair = await env.DB.prepare("SELECT status, telegram_chat_id FROM pairs WHERE id = ?")
      .bind(created.data.pair_id).first<{status:string;telegram_chat_id:string|null}>();
    expect(pair?.status).toBe("forming");
    expect(pair?.telegram_chat_id).toBeNull();
  });

  it("accepts an invite once and never allows a third pair member", async () => {
    const owner = 710000701;
    const partner = 710000702;
    const third = 710000703;
    expect((await api(owner, "/api/pair/create", "POST", {})).response.status).toBe(201);
    const invite = await api(owner, "/api/pair/invite", "POST", {});
    expect(invite.response.status).toBe(201);
    const joined = await api(partner, "/api/pair/join", "POST", { token: invite.data.invite_token });
    expect(joined.response.status).toBe(200);
    const replay = await api(third, "/api/pair/join", "POST", { token: invite.data.invite_token });
    expect(replay.response.status).toBe(404);
    const newInvite = await api(owner, "/api/pair/invite", "POST", {});
    expect(newInvite.response.status).toBe(409);
    expect(newInvite.data.error).toBe("pair_full");
  });

  it("rejects expired pair invitations", async () => {
    const owner = 710000801;
    const partner = 710000802;
    expect((await api(owner, "/api/pair/create", "POST", {})).response.status).toBe(201);
    const invite = await api(owner, "/api/pair/invite", "POST", {});
    expect(invite.response.status).toBe(201);
    const tokenHashBytes = await crypto.subtle.digest("SHA-256", encoder.encode(invite.data.invite_token));
    const tokenHash = toHex(tokenHashBytes);
    await env.DB.prepare("UPDATE pair_invites SET expires_at = ? WHERE token_hash = ?")
      .bind(Date.now() - 1, tokenHash).run();
    const expired = await api(partner, "/api/pair/join", "POST", { token: invite.data.invite_token });
    expect(expired.response.status).toBe(404);
    expect(expired.data.error).toBe("invite_invalid_or_expired");
  });

  it("allows only one pending egg proposal under concurrent requests", async () => {
    const userA = 710000141;
    const userB = 710000142;
    const chatId = -100710000141;
    const pairId = await createLinkedPair(userA, userB, chatId);
    const proposals = await Promise.all([
      api(userA, "/api/pair/egg-selection", "POST", { egg_id: "egg_01" }),
      api(userB, "/api/pair/egg-selection", "POST", { egg_id: "egg_02" })
    ]);
    expect(proposals.map(result => result.response.status).sort()).toEqual([201, 409]);
    const pending = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM pair_egg_selections WHERE pair_id = ? AND status = 'pending'"
    ).bind(pairId).first<{count:number}>();
    expect(pending?.count).toBe(1);
  });

  it("creates exactly one pet when the same egg confirmation is submitted concurrently", async () => {
    const userA = 710000581;
    const userB = 710000582;
    const chatId = -100710000581;
    const pairId = await createLinkedPair(userA, userB, chatId);
    const proposal = await api(userA, "/api/pair/egg-selection", "POST", { egg_id: "egg_04" });
    expect(proposal.response.status).toBe(201);

    const confirmations = await Promise.all([
      api(userB, "/api/pair/egg-selection/confirm", "POST", { selection_id: proposal.data.selection_id }),
      api(userB, "/api/pair/egg-selection/confirm", "POST", { selection_id: proposal.data.selection_id })
    ]);
    const confirmationStatuses = confirmations.map(result => result.response.status);
    expect(confirmationStatuses.filter(status => status === 200)).toHaveLength(1);
    expect(confirmationStatuses.every(status => status === 200 || status === 404 || status === 409)).toBe(true);

    const pets = await env.DB.prepare("SELECT COUNT(*) AS count FROM pets WHERE pair_id = ?")
      .bind(pairId).first<{count:number}>();
    const selections = await env.DB.prepare(
      "SELECT status, confirmed_by_user_id FROM pair_egg_selections WHERE id = ?"
    ).bind(proposal.data.selection_id).first<{status:string;confirmed_by_user_id:string}>();
    expect(pets?.count).toBe(1);
    expect(selections?.status).toBe("confirmed");
    expect(selections?.confirmed_by_user_id).toBe(String(userB));
  });

  it("blocks egg selection until both consents and the group link are active", async () => {
    const userA = 710000601;
    const userB = 710000602;
    const created = await api(userA, "/api/pair/create", "POST", {});
    expect(created.response.status).toBe(201);
    const invite = await api(userA, "/api/pair/invite", "POST", {});
    expect(invite.response.status).toBe(201);
    expect((await api(userB, "/api/pair/join", "POST", { token: invite.data.invite_token })).response.status).toBe(200);
    expect((await api(userA, "/api/pair/consent", "POST", { consent: true })).response.status).toBe(200);
    expect((await api(userB, "/api/pair/consent", "POST", { consent: true })).response.status).toBe(200);
    const selection = await api(userA, "/api/pair/egg-selection", "POST", { egg_id: "egg_01" });
    expect(selection.response.status).toBe(409);
    expect(selection.data.error).toBe("pair_not_ready_for_egg_selection");
  });

  it("authenticates Telegram Mini App sessions and creates a pair", async () => {
    const userId = 799000001;
    const created = await api(userId, "/api/pair/create", "POST", {});
    expect(created.response.status).toBe(201);
    expect(created.data.status).toBe("forming");

    const me = await api(userId, "/api/pair/me");
    expect(me.response.status).toBe(200);
    expect(me.data.has_pair).toBe(true);
    expect(me.data.member_count).toBe(1);

    const duplicate = await api(userId, "/api/pair/create", "POST", {});
    expect(duplicate.response.status).toBe(409);
  });

  it("rejects invalid Telegram sessions and invalid webhook secrets", async () => {
    const unauthenticated = await exports.default.fetch(new Request("https://pet-together.test/api/pair/me"));
    expect(unauthenticated.status).toBe(401);

    const rejectedWebhook = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ update_id: 1, message: {} })
    }));
    expect(rejectedWebhook.status).toBe(403);
  });

  it("rejects oversized webhook payloads before JSON parsing", async () => {
    const response = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
      },
      body: JSON.stringify({ update_id: 1, message: { text: "x".repeat(70 * 1024) } })
    }));
    expect(response.status).toBe(413);
    expect((await response.json() as any).error).toBe("webhook_body_too_large");
  });

  it("stops counting immediately when one member revokes consent", async () => {
    const userA = 710000201;
    const userB = 710000202;
    const chatId = -100710000201;
    const pairId = await createLinkedPair(userA, userB, chatId);
    await confirmSharedEgg(userA, userB, "egg_01");
    expect((await webhook(710002001, 1, userA, chatId, "before revocation")).data.counted).toBe(true);
    expect((await api(userB, "/api/pair/consent", "POST", { consent: false })).data.activity_enabled).toBe(false);
    const after = await webhook(710002002, 2, userA, chatId, "after revocation");
    expect(after.data.ignored).toBe(true);
    const count = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM activity_events WHERE pair_id = ?"
    ).bind(pairId).first<{count:number}>();
    expect(count?.count).toBe(1);
  });

  it("does not consume daily activity before the shared egg is confirmed", async () => {
    const userA = 710000501;
    const userB = 710000502;
    const chatId = -100710000501;
    const pairId = await createLinkedPair(userA, userB, chatId);
    const beforePet = await webhook(710005001, 1, userA, chatId, "before egg confirmation");
    expect(beforePet.data.ignored).toBe(true);
    const noProgress = await env.DB.prepare(
      "SELECT counted_messages FROM daily_progress WHERE pair_id = ?"
    ).bind(pairId).first<{counted_messages:number}>();
    expect(noProgress).toBeNull();

    const proposal = await api(userA, "/api/pair/egg-selection", "POST", { egg_id: "egg_02" });
    expect(proposal.response.status).toBe(201);
    const confirmation = await api(userB, "/api/pair/egg-selection/confirm", "POST", {
      selection_id: proposal.data.selection_id
    });
    expect(confirmation.data.pet_created).toBe(true);
    const afterPet = await webhook(710005002, 2, userA, chatId, "after egg confirmation");
    expect(afterPet.data.counted).toBe(true);
    const progress = await env.DB.prepare(
      "SELECT counted_messages FROM daily_progress WHERE pair_id = ?"
    ).bind(pairId).first<{counted_messages:number}>();
    expect(progress?.counted_messages).toBe(1);
  });

  it("enforces the shared Free and Plus daily message caps", async () => {
    const freeA = 710000301;
    const freeB = 710000302;
    const freeChat = -100710000301;
    const freePair = await createLinkedPair(freeA, freeB, freeChat);
    await confirmSharedEgg(freeA, freeB, "egg_01");
    const now = Date.now();
    const day = new Date(now).toISOString().slice(0, 10);
    await env.DB.prepare(
      "INSERT INTO daily_progress (pair_id, event_day, counted_messages, points_awarded, tier_key, multiplier, updated_at) VALUES (?, ?, 1000, 100, 'free', 1, ?)"
    ).bind(freePair, day, now).run();
    const freeOverCap = await webhook(710003001, 710003001, freeA, freeChat, "over Free cap");
    expect(freeOverCap.data.counted).toBe(false);
    const freeProgress = await env.DB.prepare(
      "SELECT counted_messages FROM daily_progress WHERE pair_id = ? AND event_day = ?"
    ).bind(freePair, day).first<{counted_messages:number}>();
    expect(freeProgress?.counted_messages).toBe(1000);

    const plusA = 710000401;
    const plusB = 710000402;
    const plusChat = -100710000401;
    const plusPair = await createLinkedPair(plusA, plusB, plusChat);
    await confirmSharedEgg(plusA, plusB, "egg_02");
    await env.DB.prepare(
      "INSERT INTO pair_subscriptions (pair_id, tier_key, status, starts_at, expires_at, updated_at) VALUES (?, 'plus', 'active', ?, ?, ?)"
    ).bind(plusPair, now, now + 30 * 86400000, now).run();
    await env.DB.prepare(
      "INSERT INTO daily_progress (pair_id, event_day, counted_messages, points_awarded, tier_key, multiplier, updated_at) VALUES (?, ?, 1499, 149, 'plus', 1, ?)"
    ).bind(plusPair, day, now).run();
    const lastPlusMessage = await webhook(710004001, 710004001, plusA, plusChat, "last Plus message");
    expect(lastPlusMessage.data.counted).toBe(true);
    const plusOverCap = await webhook(710004002, 710004002, plusA, plusChat, "over Plus cap");
    expect(plusOverCap.data.counted).toBe(false);
    const plusProgress = await env.DB.prepare(
      "SELECT counted_messages, points_awarded FROM daily_progress WHERE pair_id = ? AND event_day = ?"
    ).bind(plusPair, day).first<{counted_messages:number;points_awarded:number}>();
    expect(plusProgress?.counted_messages).toBe(1500);
    expect(plusProgress?.points_awarded).toBe(150);
  });

  it("deduplicates the same Telegram message even if it arrives with a new update id", async () => {
    const userA = 710000151;
    const userB = 710000152;
    const chatId = -100710000151;
    const pairId = await createLinkedPair(userA, userB, chatId);
    await confirmSharedEgg(userA, userB, "egg_05");
    const first = await webhook(710001501, 51, userA, chatId, "hello");
    expect(first.data.counted).toBe(true);
    const replayWithNewUpdateId = await webhook(710001502, 51, userA, chatId, "hello");
    expect(replayWithNewUpdateId.data.counted).toBe(false);
    const progress = await env.DB.prepare(
      "SELECT counted_messages, points_awarded FROM daily_progress WHERE pair_id = ?"
    ).bind(pairId).first<{counted_messages:number;points_awarded:number}>();
    expect(progress?.counted_messages).toBe(1);
    expect(progress?.points_awarded).toBe(0);
  });

  it("advances from baby to grown_baby at 8100 points and to young at 13200", async () => {
    const userA = 710000171;
    const userB = 710000172;
    const chatId = -100710000171;
    const pairId = await createLinkedPair(userA, userB, chatId);
    await confirmSharedEgg(userA, userB, "egg_02");

    await env.DB.prepare("UPDATE pets SET total_points = 8099, stage_key = 'baby', hatched_at = ? WHERE pair_id = ?")
      .bind(Date.now(), pairId).run();
    for (let index = 0; index < 10; index++) {
      await webhook(710001710 + index, 710001710 + index, userA, chatId, `grown baby threshold ${index}`);
    }
    let pet = await env.DB.prepare("SELECT total_points, stage_key FROM pets WHERE pair_id = ?")
      .bind(pairId).first<{total_points:number;stage_key:string}>();
    expect(pet?.total_points).toBe(8100);
    expect(pet?.stage_key).toBe("grown_baby");

    await env.DB.prepare("UPDATE pets SET total_points = 13199, stage_key = 'grown_baby' WHERE pair_id = ?").bind(pairId).run();
    for (let index = 0; index < 10; index++) {
      await webhook(710001720 + index, 710001720 + index, userA, chatId, `young threshold ${index}`);
    }
    pet = await env.DB.prepare("SELECT total_points, stage_key FROM pets WHERE pair_id = ?")
      .bind(pairId).first<{total_points:number;stage_key:string}>();
    expect(pet?.total_points).toBe(13200);
    expect(pet?.stage_key).toBe("young");
  });

  it("reaches the ancient stage at 43800 points and keeps it through the 54000-point cap", async () => {
    const userA = 710000181;
    const userB = 710000182;
    const chatId = -100710000181;
    const pairId = await createLinkedPair(userA, userB, chatId);
    await confirmSharedEgg(userA, userB, "egg_06");

    await env.DB.prepare("UPDATE pets SET total_points = 43799, stage_key = 'teen' WHERE pair_id = ?").bind(pairId).run();
    for (let index = 0; index < 10; index++) {
      await webhook(710001810 + index, 710001810 + index, userA, chatId, `adult threshold ${index}`);
    }
    let pet = await env.DB.prepare("SELECT total_points, stage_key FROM pets WHERE pair_id = ?")
      .bind(pairId).first<{total_points:number;stage_key:string}>();
    expect(pet?.total_points).toBe(43800);
    expect(pet?.stage_key).toBe("ancient");

    await env.DB.prepare("UPDATE pets SET total_points = 53999, stage_key = 'ancient' WHERE pair_id = ?").bind(pairId).run();
    for (let index = 0; index < 10; index++) {
      await webhook(710001820 + index, 710001820 + index, userA, chatId, `ancient threshold ${index}`);
    }
    pet = await env.DB.prepare("SELECT total_points, stage_key FROM pets WHERE pair_id = ?")
      .bind(pairId).first<{total_points:number;stage_key:string}>();
    expect(pet?.total_points).toBe(54000);
    expect(pet?.stage_key).toBe("ancient");
  });

  it("tracks pair quests from counted messages and grants a reward exactly once", async () => {
    const userA = 710008101;
    const userB = 710008102;
    const chatId = -100710008101;
    const pairId = await createLinkedPair(userA, userB, chatId);
    await confirmSharedEgg(userA, userB, "egg_03");

    const first = await webhook(710008110, 710008110, userA, chatId, "first shared message");
    expect(first.data.counted).toBe(true);
    let quests = await api(userA, "/api/pair/quests");
    const welcome = quests.data.quests.find((quest: any) => quest.quest_id === "welcome_together");
    expect(welcome.progress).toBe(1);
    expect(welcome.completed_at).not.toBeNull();

    for (let index = 1; index < 100; index++) {
      const result = await webhook(710008110 + index, 710008110 + index, userA, chatId, `shared message ${index}`);
      expect(result.data.counted).toBe(true);
    }
    quests = await api(userB, "/api/pair/quests");
    const century = quests.data.quests.find((quest: any) => quest.quest_id === "daily_hello");
    expect(century.progress).toBe(100);
    expect(century.completed_at).not.toBeNull();

    const before = await env.DB.prepare("SELECT total_points FROM pets WHERE pair_id = ?")
      .bind(pairId).first<{total_points:number}>();
    const claim = await api(userA, "/api/pair/quests/claim", "POST", { quest_id: "daily_hello" });
    expect(claim.response.status).toBe(200);
    expect(claim.data.reward.reward_points).toBe(10);
    const duplicate = await api(userB, "/api/pair/quests/claim", "POST", { quest_id: "daily_hello" });
    expect(duplicate.response.status).toBe(409);
    const after = await env.DB.prepare("SELECT total_points FROM pets WHERE pair_id = ?")
      .bind(pairId).first<{total_points:number}>();
    expect(after?.total_points).toBe(Number(before?.total_points || 0) + 10);
  });

  it("runs invite, consent, group linking, egg confirmation, activity and hatch reveal", async () => {
    const userA = 710000101;
    const userB = 710000102;
    const chatId = -100710000101;
    const pairId = await createLinkedPair(userA, userB, chatId);

    const proposed = await api(userA, "/api/pair/egg-selection", "POST", { egg_id: "egg_04" });
    expect(proposed.response.status).toBe(201);
    const selfConfirm = await api(userA, "/api/pair/egg-selection/confirm", "POST", {
      selection_id: proposed.data.selection_id
    });
    expect(selfConfirm.response.status).toBe(403);

    const confirmed = await api(userB, "/api/pair/egg-selection/confirm", "POST", {
      selection_id: proposed.data.selection_id
    });
    expect(confirmed.response.status).toBe(200);
    expect(confirmed.data.pet_created).toBe(true);

    const beforeHatch = await api(userA, "/api/pair/pet/reveal");
    expect(beforeHatch.response.status).toBe(403);
    const publicEggs = await api(userA, "/api/eggs");
    expect(publicEggs.response.status).toBe(200);
    expect(JSON.stringify(publicEggs.data)).not.toMatch(/foxling|owlcat|mossbun|shadowwolf|deerling|drakepup|raccoonix|axolup|penguinny|turtlizard/);
    const progressBeforeHatch = await api(userA, "/api/pair/progress");
    expect(JSON.stringify(progressBeforeHatch.data)).not.toContain("species_key");
    expect(JSON.stringify(progressBeforeHatch.data)).not.toContain("shadowwolf");

    for (let index = 0; index < 10; index++) {
      const result = await webhook(710001000 + index, 710001000 + index, userA, chatId, `activity ${index}`);
      expect(result.response.status).toBe(200);
      expect(result.data.counted).toBe(true);
    }

    const replay = await webhook(710001009, 710001009, userA, chatId, "duplicate replay");
    expect(replay.response.status).toBe(200);
    expect(replay.data.counted).toBe(false);

    // A different update_id must not make the same Telegram message count twice.
    const duplicateMessage = await webhook(710001010, 710001009, userA, chatId, "same message, new update");
    expect(duplicateMessage.response.status).toBe(200);
    expect(duplicateMessage.data.counted).toBe(false);

    const daily = await env.DB.prepare(
      "SELECT counted_messages, points_awarded FROM daily_progress WHERE pair_id = ?"
    ).bind(pairId).first<{ counted_messages: number; points_awarded: number }>();
    expect(daily?.counted_messages).toBe(10);
    expect(daily?.points_awarded).toBe(1);

    // Revoking either member's consent immediately stops future activity counting.
    expect((await api(userB, "/api/pair/consent", "POST", { consent: false })).response.status).toBe(200);
    const afterRevocation = await webhook(710001011, 710001011, userA, chatId, "must not count");
    expect(afterRevocation.response.status).toBe(200);
    expect(afterRevocation.data.ignored).toBe(true);
    const eventCount = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM activity_events WHERE pair_id = ?"
    ).bind(pairId).first<{count:number}>();
    expect(eventCount?.count).toBe(10);

    await env.DB.prepare(
      "UPDATE pets SET total_points = 3000, stage_key = 'baby', hatched_at = ? WHERE pair_id = ?"
    ).bind(Date.now(), pairId).run();
    const revealed = await api(userA, "/api/pair/pet/reveal");
    expect(revealed.response.status).toBe(200);
    expect(revealed.data.species_key).toBe("shadowwolf");
  });
  it("supports social profiles, friend requests, public rooms and Premium gates", async () => {
    const pairA = await createLinkedPair(710020101, 710020102, -100710020101);
    const pairB = await createLinkedPair(710020201, 710020202, -100710020201);
    const pairC = await createLinkedPair(710020301, 710020302, -100710020301);
    const pairD = await createLinkedPair(710020401, 710020402, -100710020401);
    await confirmSharedEgg(710020101, 710020102, "egg_01");
    await confirmSharedEgg(710020201, 710020202, "egg_02");
    await confirmSharedEgg(710020301, 710020302, "egg_03");
    await confirmSharedEgg(710020401, 710020402, "egg_04");

    const profileA = await api(710020101, "/api/social/profile");
    const profileB = await api(710020201, "/api/social/profile");
    const profileC = await api(710020301, "/api/social/profile");
    expect(profileA.response.status).toBe(200);
    expect(profileA.data.profile.public_handle).toMatch(/^pet-/);
    expect(profileA.data.profile.species_key).toBeNull();

    const clubId = "test-club-moderation";
    const clubNow = Date.now();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO social_clubs (id, owner_pet_id, slug, title, description, visibility, created_at, updated_at) VALUES (?, ?, ?, ?, '', 'public', ?, ?)")
        .bind(clubId,profileA.data.profile.pet_id,"test-club-moderation","Test Club",clubNow,clubNow),
      env.DB.prepare("INSERT INTO social_club_members (club_id, pet_id, role, joined_at) VALUES (?, ?, 'owner', ?)")
        .bind(clubId,profileA.data.profile.pet_id,clubNow),
      env.DB.prepare("INSERT INTO social_club_members (club_id, pet_id, role, joined_at) VALUES (?, ?, 'member', ?)")
        .bind(clubId,profileB.data.profile.pet_id,clubNow),
      env.DB.prepare("INSERT INTO social_club_members (club_id, pet_id, role, joined_at) VALUES (?, ?, 'member', ?)")
        .bind(clubId,profileC.data.profile.pet_id,clubNow)
    ]);
    const clubMembers = await api(710020101, "/api/social/clubs/members?club_id=" + clubId);
    expect(clubMembers.response.status).toBe(200);
    expect(clubMembers.data.members).toHaveLength(3);
    expect(clubMembers.data.my_role).toBe("owner");
    const outsiderClubMembers = await api(710020401, "/api/social/clubs/members?club_id=" + clubId);
    expect(outsiderClubMembers.response.status).toBe(403);
    const promoteMember = await api(710020101, "/api/social/clubs/moderate", "POST", {
      club_id: clubId, target_pet_id: profileB.data.profile.pet_id, action: "set_role", role: "moderator"
    });
    expect(promoteMember.response.status).toBe(200);
    const moderatorCannotChangeRoles = await api(710020201, "/api/social/clubs/moderate", "POST", {
      club_id: clubId, target_pet_id: profileC.data.profile.pet_id, action: "set_role", role: "moderator"
    });
    expect(moderatorCannotChangeRoles.response.status).toBe(403);
    const protectedOwner = await api(710020201, "/api/social/clubs/moderate", "POST", {
      club_id: clubId, target_pet_id: profileA.data.profile.pet_id, action: "remove"
    });
    expect(protectedOwner.response.status).toBe(403);
    const demoteMember = await api(710020101, "/api/social/clubs/moderate", "POST", {
      club_id: clubId, target_pet_id: profileB.data.profile.pet_id, action: "set_role", role: "member"
    });
    expect(demoteMember.response.status).toBe(200);

    const discover = await api(710020201, "/api/social/discover?q=" + profileA.data.profile.public_handle.slice(0, 8));
    expect(discover.response.status).toBe(200);
    const target = discover.data.pets.find((pet: any) => pet.pet_id === profileA.data.profile.pet_id);
    expect(target).toBeTruthy();

    const oversizedFreeRoom = await api(710020101, "/api/social/rooms", "POST", { title: "Too large", theme_key: "cozy", visibility: "public", capacity: 24 });
    expect(oversizedFreeRoom.response.status).toBe(403);
    const premiumThemeRoom = await api(710020101, "/api/social/rooms", "POST", { title: "Space", theme_key: "space", visibility: "public", capacity: 8 });
    expect(premiumThemeRoom.response.status).toBe(403);

    const request = await api(710020201, "/api/social/friends/request", "POST", { pet_id: profileA.data.profile.pet_id });
    expect(request.response.status).toBe(201);
    const incoming = await api(710020101, "/api/social/friends");
    expect(incoming.data.incoming).toHaveLength(1);
    const accepted = await api(710020101, "/api/social/friends/respond", "POST", { request_id: request.data.request_id, accept: true });
    expect(accepted.response.status).toBe(200);

    const unownedGift = await api(710020101, "/api/social/gifts", "POST", {
      recipient_pet_id: profileB.data.profile.pet_id, item_id: "acc_scarf_sky", idempotency_key: "gift-unowned-001"
    });
    expect(unownedGift.response.status).toBe(409);
    await env.DB.prepare("INSERT INTO pair_inventory (pair_id, item_id, acquired_at, source) VALUES (?, 'acc_scarf_sky', ?, 'grant')")
      .bind(pairA,Date.now()).run();
    const nonFriendGift = await api(710020101, "/api/social/gifts", "POST", {
      recipient_pet_id: profileC.data.profile.pet_id, item_id: "acc_scarf_sky", idempotency_key: "gift-nonfriend-001"
    });
    expect(nonFriendGift.response.status).toBe(409);
    const gift = await api(710020101, "/api/social/gifts", "POST", {
      recipient_pet_id: profileB.data.profile.pet_id, item_id: "acc_scarf_sky", idempotency_key: "gift-scarf-0001"
    });
    expect(gift.response.status).toBe(201);
    const giftReplay = await api(710020101, "/api/social/gifts", "POST", {
      recipient_pet_id: profileB.data.profile.pet_id, item_id: "acc_scarf_sky", idempotency_key: "gift-scarf-0001"
    });
    expect(giftReplay.response.status).toBe(200);
    expect(giftReplay.data.duplicate).toBe(true);
    const idempotencyCollision = await api(710020101, "/api/social/gifts", "POST", {
      recipient_pet_id: profileC.data.profile.pet_id, item_id: "acc_scarf_sky", idempotency_key: "gift-scarf-0001"
    });
    expect(idempotencyCollision.response.status).toBe(409);
    const receivedGiftHistory = await api(710020201, "/api/social/gifts");
    expect(receivedGiftHistory.data.gifts.some((entry: any) => entry.id === gift.data.gift_id)).toBe(true);
    const senderNoLongerOwns = await env.DB.prepare("SELECT COUNT(*) AS n FROM pair_inventory WHERE pair_id = ? AND item_id = 'acc_scarf_sky'")
      .bind(pairA).first<{n:number}>();
    const recipientOwnsGift = await env.DB.prepare("SELECT COUNT(*) AS n FROM pair_inventory WHERE pair_id = ? AND item_id = 'acc_scarf_sky'")
      .bind(pairB).first<{n:number}>();
    expect(senderNoLongerOwns?.n).toBe(0);
    expect(recipientOwnsGift?.n).toBe(1);

    await env.DB.prepare("INSERT INTO pair_inventory (pair_id, item_id, acquired_at, source) VALUES (?, 'acc_star_crown', ?, 'grant')")
      .bind(pairA,Date.now()).run();
    await env.DB.prepare("INSERT INTO pair_equipped_items (pair_id, slot_key, item_id, updated_at) VALUES (?, 'head', 'acc_star_crown', ?)")
      .bind(pairA,Date.now()).run();
    const equippedGift = await api(710020101, "/api/social/gifts", "POST", {
      recipient_pet_id: profileB.data.profile.pet_id, item_id: "acc_star_crown", idempotency_key: "gift-equipped-001"
    });
    expect(equippedGift.response.status).toBe(409);

    const friends = await api(710020201, "/api/social/friends");
    expect(friends.data.friends).toHaveLength(1);
    expect(friends.data.friends[0].is_online).toBe(1);
    await env.DB.prepare("UPDATE social_pet_profiles SET updated_at = ? WHERE pet_id = ?").bind(Date.now()-120000,profileA.data.profile.pet_id).run();
    const offline = await api(710020201, "/api/social/friends");
    expect(offline.data.friends[0].is_online).toBe(0);
    await api(710020101, "/api/social/profile");
    const onlineAgain = await api(710020201, "/api/social/friends");
    expect(onlineAgain.data.friends[0].is_online).toBe(1);

    const cancellableFriendRequest = await api(710020101, "/api/social/friends/request", "POST", { pet_id: profileC.data.profile.pet_id });
    expect(cancellableFriendRequest.response.status).toBe(201);
    const cancelledFriendRequest = await api(710020101, "/api/social/friends/cancel", "POST", { request_id: cancellableFriendRequest.data.request_id });
    expect(cancelledFriendRequest.response.status).toBe(200);
    const expiringFriendRequest = await api(710020101, "/api/social/friends/request", "POST", { pet_id: profileC.data.profile.pet_id });
    expect(expiringFriendRequest.response.status).toBe(201);
    await env.DB.prepare("UPDATE social_friend_requests SET expires_at = ? WHERE id = ?").bind(Date.now()-1,expiringFriendRequest.data.request_id).run();
    const expiredFriendInbox = await api(710020301, "/api/social/friends");
    expect(expiredFriendInbox.data.incoming.some((item: any) => item.id === expiringFriendRequest.data.request_id)).toBe(false);
    const expiredFriendStatus = await env.DB.prepare("SELECT status FROM social_friend_requests WHERE id = ?").bind(expiringFriendRequest.data.request_id).first<{status:string}>();
    expect(expiredFriendStatus?.status).toBe("cancelled");
    const expiredFriendResponse = await api(710020301, "/api/social/friends/respond", "POST", { request_id: expiringFriendRequest.data.request_id, accept: true });
    expect(expiredFriendResponse.response.status).toBe(404);

    const room = await api(710020101, "/api/social/rooms", "POST", { title: "Тестовая комната", theme_key: "cozy", visibility: "public" });
    expect(room.response.status).toBe(201);
    const joined = await api(710020201, "/api/social/rooms/join", "POST", { room_id: room.data.room_id });
    expect(joined.response.status).toBe(200);
    const guestCannotLock = await api(710020201, "/api/social/rooms/moderate", "POST", { room_id: room.data.room_id, action: "lock" });
    expect(guestCannotLock.response.status).toBe(403);
    const lockedRoom = await api(710020101, "/api/social/rooms/moderate", "POST", { room_id: room.data.room_id, action: "lock" });
    expect(lockedRoom.response.status).toBe(200);
    const lockedJoin = await api(710020301, "/api/social/rooms/join", "POST", { room_id: room.data.room_id });
    expect(lockedJoin.response.status).toBe(404);
    const lockedSession = await api(710020201, "/api/social/rooms/session", "POST", { room_id: room.data.room_id });
    expect(lockedSession.response.status).toBe(403);
    const unlockedRoom = await api(710020101, "/api/social/rooms/moderate", "POST", { room_id: room.data.room_id, action: "unlock" });
    expect(unlockedRoom.response.status).toBe(200);
    const mutedInRoom = await api(710020101, "/api/social/rooms/moderate", "POST", { room_id: room.data.room_id, pet_id: profileB.data.profile.pet_id, action: "mute", duration_seconds: 90 });
    expect(mutedInRoom.response.status).toBe(200);
    const muteRecord = await env.DB.prepare("SELECT expires_at FROM social_room_mutes WHERE room_id = ? AND muted_pet_id = ?").bind(room.data.room_id,profileB.data.profile.pet_id).first<{expires_at:number}>();
    expect(muteRecord?.expires_at).toBeGreaterThan(Date.now());
    const mutedRestAction = await api(710020201, "/api/social/rooms/action", "POST", { room_id: room.data.room_id, action: "wave" });
    expect(mutedRestAction.response.status).toBe(403);
    expect(mutedRestAction.data.error).toBe("room_muted");
    const unmutedInRoom = await api(710020101, "/api/social/rooms/moderate", "POST", { room_id: room.data.room_id, pet_id: profileB.data.profile.pet_id, action: "unmute" });
    expect(unmutedInRoom.response.status).toBe(200);
    const action = await api(710020201, "/api/social/rooms/action", "POST", { room_id: room.data.room_id, action: "dance" });
    expect(action.response.status).toBe(200);
    const spammedAction = await api(710020201, "/api/social/rooms/action", "POST", { room_id: room.data.room_id, action: "wave" });
    expect(spammedAction.response.status).toBe(429);
    await env.DB.prepare("UPDATE social_friendships SET last_progress_at = ? WHERE (pet_id = ? AND friend_pet_id = ?) OR (pet_id = ? AND friend_pet_id = ?)")
      .bind(Date.now()-360000,profileA.data.profile.pet_id,profileB.data.profile.pet_id,profileB.data.profile.pet_id,profileA.data.profile.pet_id).run();
    const snapshot = await api(710020101, "/api/social/rooms/" + room.data.room_id);
    expect(snapshot.data.occupants).toHaveLength(2);
    expect(snapshot.data.events.some((event: any) => event.event_type === "emote")).toBe(true);
    const friendshipProgress = await env.DB.prepare("SELECT friendship_level, shared_minutes FROM social_friendships WHERE pet_id = ? AND friend_pet_id = ?")
      .bind(profileA.data.profile.pet_id,profileB.data.profile.pet_id).first<{friendship_level:number;shared_minutes:number}>();
    expect(friendshipProgress?.shared_minutes).toBe(5);
    expect(friendshipProgress?.friendship_level).toBe(1);
    const joinedC = await api(710020301, "/api/social/rooms/join", "POST", { room_id: room.data.room_id });
    expect(joinedC.response.status).toBe(200);
    const guestTicket = await api(710020301, "/api/social/rooms/session", "POST", { room_id: room.data.room_id });
    expect(guestTicket.response.status).toBe(200);
    const guestSocketResponse = await exports.default.fetch(new Request(guestTicket.data.websocket_url.replace(/^wss:/, "https:"), { headers: { Upgrade: "websocket" } }));
    expect(guestSocketResponse.status).toBe(101);
    const guestSocket = (guestSocketResponse as Response & { webSocket?: WebSocket }).webSocket as (WebSocket & { accept: () => void }) | undefined;
    expect(guestSocket).toBeTruthy();
    guestSocket!.accept();
    const kicked = await api(710020101, "/api/social/rooms/moderate", "POST", { room_id: room.data.room_id, pet_id: profileC.data.profile.pet_id, action: "kick" });
    expect(kicked.response.status).toBe(200);
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(guestSocket!.readyState).toBe(WebSocket.CLOSED);
    const kickedMembership = await env.DB.prepare("SELECT 1 AS ok FROM social_room_members WHERE room_id = ? AND pet_id = ?").bind(room.data.room_id,profileC.data.profile.pet_id).first();
    expect(kickedMembership).toBeNull();

    await env.DB.prepare("INSERT INTO pair_subscriptions (pair_id, tier_key, status, starts_at, expires_at, updated_at) VALUES (?, 'plus', 'active', ?, ?, ?) ON CONFLICT(pair_id) DO UPDATE SET tier_key = 'plus', status = 'active', expires_at = excluded.expires_at")
      .bind(pairA,Date.now(),Date.now()+30*86400000,Date.now()).run();
    const party = await api(710020101, "/api/social/parties", "POST", { title: "Friend party", theme_key: "birthday" });
    expect(party.response.status).toBe(201);
    const friendCount = Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM social_friend_requests WHERE from_pet_id = ? AND created_at > ?").bind(profileA.data.profile.pet_id,Date.now()-86400000).first<{n:number}>())?.n || 0);
    for (let index = friendCount; index < 20; index += 1) {
      await env.DB.prepare("INSERT INTO social_friend_requests (id, from_pet_id, to_pet_id, status, created_at, updated_at, expires_at) VALUES (?, ?, ?, 'cancelled', ?, ?, ?)")
        .bind(crypto.randomUUID(),profileA.data.profile.pet_id,profileC.data.profile.pet_id,Date.now()-500,Date.now()-500,Date.now()+1000).run();
    }
    const friendQuota = await api(710020101, "/api/social/friends/request", "POST", { pet_id: profileC.data.profile.pet_id });
    expect(friendQuota.response.status).toBe(429);
    const partyCount = Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM social_party_invitations WHERE inviter_pet_id = ? AND created_at > ?").bind(profileA.data.profile.pet_id,Date.now()-86400000).first<{n:number}>())?.n || 0);
    for (let index = partyCount; index < 20; index += 1) {
      await env.DB.prepare("INSERT INTO social_party_invitations (id, party_id, inviter_pet_id, invitee_pet_id, status, created_at, updated_at, expires_at) VALUES (?, ?, ?, ?, 'revoked', ?, ?, ?)")
        .bind(crypto.randomUUID(),party.data.party_id,profileA.data.profile.pet_id,profileB.data.profile.pet_id,Date.now()-500,Date.now()-500,Date.now()+1000).run();
    }
    const partyQuota = await api(710020101, "/api/social/parties/invite", "POST", { party_id: party.data.party_id, pet_id: profileB.data.profile.pet_id });
    expect(partyQuota.response.status).toBe(429);
    await env.DB.prepare("DELETE FROM social_party_invitations WHERE inviter_pet_id = ? AND party_id = ? AND status = 'revoked' AND created_at > ?")
      .bind(profileA.data.profile.pet_id,party.data.party_id,Date.now()-1000).run();
    const partyInvite = await api(710020101, "/api/social/parties/invite", "POST", { party_id: party.data.party_id, pet_id: profileB.data.profile.pet_id });
    expect(partyInvite.response.status).toBe(201);
    const duplicatePartyInvite = await api(710020101, "/api/social/parties/invite", "POST", { party_id: party.data.party_id, pet_id: profileB.data.profile.pet_id });
    expect(duplicatePartyInvite.response.status).toBe(409);
    const invitationInbox = await api(710020201, "/api/social/party-invitations");
    expect(invitationInbox.data.incoming).toHaveLength(1);
    const acceptedPartyInvite = await api(710020201, "/api/social/parties/respond", "POST", { invitation_id: partyInvite.data.invitation_id, accept: true });
    expect(acceptedPartyInvite.response.status).toBe(200);
    expect(acceptedPartyInvite.data.room_id).toBeTruthy();
    const partyRoomMembers = await env.DB.prepare("SELECT COUNT(*) AS n FROM social_room_members WHERE room_id = ? AND pet_id = ?")
      .bind(party.data.room_id,profileB.data.profile.pet_id).first<{n:number}>();
    expect(partyRoomMembers?.n).toBe(1);

    const revocablePartyInvite = await api(710020101, "/api/social/parties/invite", "POST", { party_id: party.data.party_id, pet_id: profileB.data.profile.pet_id });
    expect(revocablePartyInvite.response.status).toBe(201);
    const revokedPartyInvite = await api(710020101, "/api/social/parties/revoke", "POST", { invitation_id: revocablePartyInvite.data.invitation_id });
    expect(revokedPartyInvite.response.status).toBe(200);
    const unauthorizedRevoke = await api(710020201, "/api/social/parties/revoke", "POST", { invitation_id: revocablePartyInvite.data.invitation_id });
    expect(unauthorizedRevoke.response.status).toBe(404);

    const expiringPartyInvite = await api(710020101, "/api/social/parties/invite", "POST", { party_id: party.data.party_id, pet_id: profileB.data.profile.pet_id });
    expect(expiringPartyInvite.response.status).toBe(201);
    await env.DB.prepare("UPDATE social_party_invitations SET expires_at = ? WHERE id = ?").bind(Date.now()-1,expiringPartyInvite.data.invitation_id).run();
    const expiredPartyInbox = await api(710020201, "/api/social/party-invitations");
    expect(expiredPartyInbox.data.incoming.some((item: any) => item.id === expiringPartyInvite.data.invitation_id)).toBe(false);
    const expiredPartyStatus = await env.DB.prepare("SELECT status FROM social_party_invitations WHERE id = ?").bind(expiringPartyInvite.data.invitation_id).first<{status:string}>();
    expect(expiredPartyStatus?.status).toBe("revoked");
    const expiredPartyResponse = await api(710020201, "/api/social/parties/respond", "POST", { invitation_id: expiringPartyInvite.data.invitation_id, accept: true });
    expect(expiredPartyResponse.response.status).toBe(404);
    const pendingBeforeCancel = await api(710020101, "/api/social/parties/invite", "POST", { party_id: party.data.party_id, pet_id: profileB.data.profile.pet_id });
    expect(pendingBeforeCancel.response.status).toBe(201);
    const guestCannotCancelParty = await api(710020201, "/api/social/parties/manage", "POST", { party_id: party.data.party_id, action: "cancel" });
    expect(guestCannotCancelParty.response.status).toBe(404);
    const cancelledParty = await api(710020101, "/api/social/parties/manage", "POST", { party_id: party.data.party_id, action: "cancel" });
    expect(cancelledParty.response.status).toBe(200);
    expect(cancelledParty.data.status).toBe("cancelled");
    const revokedByCancel = await env.DB.prepare("SELECT status FROM social_party_invitations WHERE id = ?").bind(pendingBeforeCancel.data.invitation_id).first<{status:string}>();
    expect(revokedByCancel?.status).toBe("revoked");
    const closedPartyRoom = await env.DB.prepare("SELECT status FROM social_rooms WHERE id = ?").bind(party.data.room_id).first<{status:string}>();
    expect(closedPartyRoom?.status).toBe("closed");

    await env.DB.prepare("INSERT INTO pair_inventory (pair_id, item_id, acquired_at, source) VALUES (?, 'acc_round_glasses', ?, 'grant')")
      .bind(pairA,Date.now()).run();
    const blocked = await api(710020201, "/api/social/safety/block", "POST", { pet_id: profileA.data.profile.pet_id });
    expect(blocked.response.status).toBe(200);
    const giftAfterBlock = await api(710020101, "/api/social/gifts", "POST", {
      recipient_pet_id: profileB.data.profile.pet_id, item_id: "acc_round_glasses", idempotency_key: "gift-blocked-001"
    });
    expect(giftAfterBlock.response.status).toBe(409);
    const hiddenFromFriends = await api(710020201, "/api/social/friends");
    expect(hiddenFromFriends.data.friends).toHaveLength(0);
    const hiddenFromDiscovery = await api(710020201, "/api/social/discover?q=" + profileA.data.profile.public_handle.slice(0,8));
    expect(hiddenFromDiscovery.data.pets.some((pet: any) => pet.pet_id === profileA.data.profile.pet_id)).toBe(false);
    const blockedRequest = await api(710020101, "/api/social/friends/request", "POST", { pet_id: profileB.data.profile.pet_id });
    expect(blockedRequest.response.status).toBe(404);
    const blockList = await api(710020201, "/api/social/safety/blocks");
    expect(blockList.data.blocks).toHaveLength(1);
    const sharedRoomMemberships = await env.DB.prepare("SELECT COUNT(*) AS n FROM social_room_members WHERE room_id = ? AND pet_id IN (?, ?)")
      .bind(room.data.room_id,profileA.data.profile.pet_id,profileB.data.profile.pet_id).first<{n:number}>();
    expect(sharedRoomMemberships?.n).toBe(1);
    const blockerStillInRoom = await env.DB.prepare("SELECT COUNT(*) AS n FROM social_room_members WHERE room_id = ? AND pet_id = ?")
      .bind(room.data.room_id,profileB.data.profile.pet_id).first<{n:number}>();
    const blockedPetRemoved = await env.DB.prepare("SELECT COUNT(*) AS n FROM social_room_members WHERE room_id = ? AND pet_id = ?")
      .bind(room.data.room_id,profileA.data.profile.pet_id).first<{n:number}>();
    expect(blockerStillInRoom?.n).toBe(1);
    expect(blockedPetRemoved?.n).toBe(0);
    const muted = await api(710020201, "/api/social/safety/mute", "POST", { pet_id: profileA.data.profile.pet_id });
    expect(muted.response.status).toBe(200);
    const muteList = await api(710020201, "/api/social/safety/mutes");
    expect(muteList.data.mutes).toHaveLength(1);
    const report = await api(710020201, "/api/social/safety/report", "POST", { pet_id: profileA.data.profile.pet_id, category: "harassment", details: "Synthetic test report" });
    expect(report.response.status).toBe(201);
    const unauthorizedQueue = await exports.default.fetch(new Request("https://pet-together.test/api/moderation/reports", {
      headers: { Authorization: "Bearer wrong-token" }
    }));
    expect(unauthorizedQueue.status).toBe(401);
    const moderationQueue = await exports.default.fetch(new Request("https://pet-together.test/api/moderation/reports?status=open", {
      headers: { Authorization: "Bearer synthetic-moderation-token-at-least-32-bytes" }
    }));
    expect(moderationQueue.status).toBe(200);
    const queueData = await moderationQueue.json() as any;
    expect(queueData.reports.some((item: any) => item.id === report.data.report_id)).toBe(true);
    const triaged = await exports.default.fetch(new Request("https://pet-together.test/api/moderation/reports/update", {
      method: "POST",
      headers: { Authorization: "Bearer synthetic-moderation-token-at-least-32-bytes", "content-type": "application/json" },
      body: JSON.stringify({ report_id: report.data.report_id, status: "reviewing", note: "Reviewed synthetic fixture" })
    }));
    expect(triaged.status).toBe(200);
    const audit = await env.DB.prepare("SELECT action, note FROM social_moderation_audit WHERE report_id = ? ORDER BY created_at DESC LIMIT 1")
      .bind(report.data.report_id).first<{action:string;note:string}>();
    expect(audit?.action).toBe("reviewing");
    expect(audit?.note).toBe("Reviewed synthetic fixture");
    for (let index = 0; index < 3; index += 1) {
      const additionalReport = await api(710020201, "/api/social/safety/report", "POST", { pet_id: profileA.data.profile.pet_id, category: "other" });
      expect(additionalReport.response.status).toBe(201);
    }
    const concurrentReports = await Promise.all(Array.from({ length: 6 }, () =>
      api(710020201, "/api/social/safety/report", "POST", { pet_id: profileA.data.profile.pet_id, category: "spam" })
    ));
    expect(concurrentReports.filter(result => result.response.status === 201)).toHaveLength(1);
    expect(concurrentReports.filter(result => result.response.status === 429)).toHaveLength(5);
    const selfBlock = await api(710020201, "/api/social/safety/block", "POST", { pet_id: profileB.data.profile.pet_id });
    expect(selfBlock.response.status).toBe(400);
    const unmuted = await api(710020201, "/api/social/safety/unmute", "POST", { pet_id: profileA.data.profile.pet_id });
    expect(unmuted.response.status).toBe(200);
    const unblocked = await api(710020201, "/api/social/safety/unblock", "POST", { pet_id: profileA.data.profile.pet_id });
    expect(unblocked.response.status).toBe(200);

    const privateRoom = await api(710020101, "/api/social/rooms", "POST", { title: "Private", theme_key: "cozy", visibility: "private" });
    expect(privateRoom.response.status).toBe(201);    const oldInviteAttempt = await api(710020201, "/api/social/rooms/join", "POST", { invite_code: privateRoom.data.invite_code });
    expect(oldInviteAttempt.response.status).toBe(200);
    const guestRoomList = await api(710020201, "/api/social/rooms");
    const guestPrivateRoom = guestRoomList.data.my_rooms.find((item: any) => item.id === privateRoom.data.room_id);
    expect(guestPrivateRoom).toBeTruthy();
    expect(guestPrivateRoom.invite_code).toBeNull();
    const ownerRoomList = await api(710020101, "/api/social/rooms");
    const ownerPrivateRoom = ownerRoomList.data.my_rooms.find((item: any) => item.id === privateRoom.data.room_id);
    expect(ownerPrivateRoom.invite_code).toBe(privateRoom.data.invite_code);
    await api(710020201, "/api/social/rooms/leave", "POST", { room_id: privateRoom.data.room_id });
    const rotatedInvite = await api(710020101, "/api/social/rooms/invite/rotate", "POST", { room_id: privateRoom.data.room_id });
    expect(rotatedInvite.response.status).toBe(200);
    expect(rotatedInvite.data.invite_code).not.toBe(privateRoom.data.invite_code);
    const revokedInviteAttempt = await api(710020201, "/api/social/rooms/join", "POST", { invite_code: privateRoom.data.invite_code });
    expect(revokedInviteAttempt.response.status).toBe(404);
    const newInviteAttempt = await api(710020201, "/api/social/rooms/join", "POST", { invite_code: rotatedInvite.data.invite_code });
    expect(newInviteAttempt.response.status).toBe(200);
    const nonOwnerRotation = await api(710020201, "/api/social/rooms/invite/rotate", "POST", { room_id: privateRoom.data.room_id });
    expect(nonOwnerRotation.response.status).toBe(404);
    const privateParty = await api(710020101, "/api/social/parties", "POST", { title: "Party", theme_key: "birthday" });
    expect(privateParty.response.status).toBe(201);
    expect(pairA).not.toBe(pairB);
  });

  it("supports owner-approved cross-bot federation with one-time scoped tokens", async () => {
    const pairId = await createLinkedPair(710030101, 710030102, -100710030101);
    await confirmSharedEgg(710030101, 710030102, "egg_01");
    const clientId = "test-social-app-7100301";
    const clientSecret = "synthetic-federation-secret";
    const redirectUri = "https://partner.example/callback";
    const appId = crypto.randomUUID();
    const secretHash = toHex(await crypto.subtle.digest("SHA-256", encoder.encode(clientSecret)));
    await env.DB.prepare("INSERT INTO federation_apps (id, client_id, client_secret_hash, display_name, redirect_uri, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)")
      .bind(appId,clientId,secretHash,"Test partner",redirectUri,Date.now(),Date.now()).run();

    const approval = await api(710030101, "/api/federation/authorize", "POST", {
      client_id: clientId, redirect_uri: redirectUri, scopes: ["pet.profile.read"], state: "state-123", approve: true
    });
    expect(approval.response.status).toBe(200);
    const callback = new URL(approval.data.redirect_url);
    expect(callback.origin + callback.pathname).toBe(redirectUri);
    expect(callback.searchParams.get("state")).toBe("state-123");
    const code = callback.searchParams.get("code")!;

    const exchange = await exports.default.fetch(new Request("https://pet-together.test/api/federation/token", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri })
    }));
    expect(exchange.status).toBe(200);
    const tokenData = await exchange.json() as any;
    expect(tokenData.token_type).toBe("Bearer");
    const profileResponse = await exports.default.fetch(new Request("https://pet-together.test/api/federation/pet", {
      headers: { authorization: "Bearer " + tokenData.access_token }
    }));
    expect(profileResponse.status).toBe(200);
    const profileData = await profileResponse.json() as any;
    expect(profileData.pet.public_handle).toMatch(/^pet-/);
    expect(profileData.pet.species_key).toBeNull();

    const replay = await exports.default.fetch(new Request("https://pet-together.test/api/federation/token", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri })
    }));
    expect(replay.status).toBe(400);
    const revoked = await api(710030101, "/api/federation/revoke", "POST", { client_id: clientId });
    expect(revoked.response.status).toBe(200);
    const afterRevoke = await exports.default.fetch(new Request("https://pet-together.test/api/federation/pet", {
      headers: { authorization: "Bearer " + tokenData.access_token }
    }));
    expect(afterRevoke.status).toBe(401);
    expect(pairId).toBeTruthy();
  });

  it("equips only owned cosmetics and persists pair-shared wardrobe and room themes", async () => {
    const pairId = await createLinkedPair(710030201, 710030202, -100710030201);
    await confirmSharedEgg(710030201, 710030202, "egg_01");
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO pair_inventory (pair_id, item_id, acquired_at, source) VALUES (?, 'acc_star_crown', ?, 'grant')").bind(pairId,now),
      env.DB.prepare("INSERT INTO pair_inventory (pair_id, item_id, acquired_at, source) VALUES (?, 'room_cloud_nook', ?, 'grant')").bind(pairId,now),
      env.DB.prepare("INSERT INTO pair_inventory (pair_id, item_id, acquired_at, source) VALUES (?, 'acc_red_tee', ?, 'grant')").bind(pairId,now),
      env.DB.prepare("INSERT INTO pair_inventory (pair_id, item_id, acquired_at, source) VALUES (?, 'acc_blue_jeans', ?, 'grant')").bind(pairId,now)
    ]);
    const equipped = await api(710030201, "/api/pair/wardrobe/equip", "POST", { slot_key: "head", item_id: "acc_star_crown" });
    expect(equipped.response.status).toBe(200);
    const shirt = await api(710030201, "/api/pair/wardrobe/equip", "POST", { slot_key: "body", item_id: "acc_red_tee" });
    expect(shirt.response.status).toBe(200);
    const wrongSlot = await api(710030201, "/api/pair/wardrobe/equip", "POST", { slot_key: "head", item_id: "acc_red_tee" });
    expect(wrongSlot.response.status).toBe(400);
    const wardrobe = await api(710030202, "/api/pair/wardrobe", "GET");
    expect(wardrobe.response.status).toBe(200);
    expect(wardrobe.data.equipped).toEqual(expect.arrayContaining([expect.objectContaining({slot_key:"head",item_id:"acc_star_crown"}),expect.objectContaining({slot_key:"body",item_id:"acc_red_tee"})]));
    const rejected = await api(710030201, "/api/pair/wardrobe/equip", "POST", { slot_key: "head", item_id: "not_owned_hat" });
    expect(rejected.response.status).toBe(400);
    const room = await api(710030201, "/api/pair/room", "POST", { room_theme: "cloud_nook", placed_items: ["room_cloud_nook"] });
    expect(room.response.status).toBe(200);
    const savedRoom = await api(710030202, "/api/pair/room", "GET");
    expect(savedRoom.data.room.room_theme).toBe("cloud_nook");
    const removed = await api(710030201, "/api/pair/wardrobe/unequip", "POST", { slot_key: "head" });
    expect(removed.response.status).toBe(200);
  });

  it("issues signed short-lived tickets and routes room sockets through the hibernatable session", async () => {
    await createLinkedPair(710030301, 710030302, -100710030301);
    await confirmSharedEgg(710030301, 710030302, "egg_02");
    const profile = await api(710030301, "/api/social/profile");
    expect(profile.response.status).toBe(200);
    const created = await api(710030301, "/api/social/rooms", "POST", {
      title: "Тестовая гостиная", theme_key: "cozy", visibility: "public", capacity: 2
    });
    expect(created.response.status).toBe(201);
    await createLinkedPair(710030303, 710030304, -100710030303);
    await confirmSharedEgg(710030303, 710030304, "egg_03");
    await api(710030303, "/api/social/profile");
    const secondJoin = await api(710030303, "/api/social/rooms/join", "POST", { room_id: created.data.room_id });
    expect(secondJoin.response.status).toBe(200);
    await createLinkedPair(710030305, 710030306, -100710030305);
    await confirmSharedEgg(710030305, 710030306, "egg_04");
    await api(710030305, "/api/social/profile");
    const fullJoin = await api(710030305, "/api/social/rooms/join", "POST", { room_id: created.data.room_id });
    expect(fullJoin.response.status).toBe(409);
    const session = await api(710030301, "/api/social/rooms/session", "POST", { room_id: created.data.room_id });
    expect(session.response.status).toBe(200);
    expect(session.data.websocket_url).toMatch(/^wss:\/\//);
    const socketResponse = await exports.default.fetch(new Request(session.data.websocket_url.replace(/^wss:/, "https:"), {
      headers: { Upgrade: "websocket" }
    }));
    expect(socketResponse.status).toBe(101);
    const heartbeat = await api(710030301, "/api/social/rooms/heartbeat", "POST", { room_id: created.data.room_id });
    expect(heartbeat.response.status).toBe(200);
    const replay = await exports.default.fetch(new Request(session.data.websocket_url.replace(/^wss:/, "https:"), {
      headers: { Upgrade: "websocket" }
    }));
    expect(replay.status).toBe(401);
    const url = new URL(session.data.websocket_url.replace(/^wss:/, "https:"));
    const ticket = url.searchParams.get("ticket") || "";
    url.searchParams.set("ticket", ticket.slice(0,-1) + (ticket.endsWith("A") ? "B" : "A"));
    const tampered = await exports.default.fetch(new Request(url.toString(), { headers: { Upgrade: "websocket" } }));
    expect(tampered.status).toBe(401);
  });

  it("rejects stale room socket tickets after membership revocation or room closure", async () => {
    await createLinkedPair(710030401, 710030402, -100710030401);
    await confirmSharedEgg(710030401, 710030402, "egg_05");
    const profile = await api(710030401, "/api/social/profile");
    const petId = profile.data.profile.pet_id;

    const firstRoom = await api(710030401, "/api/social/rooms", "POST", {
      title: "Membership revocation", theme_key: "cozy", visibility: "public", capacity: 4
    });
    expect(firstRoom.response.status).toBe(201);
    const firstTicket = await api(710030401, "/api/social/rooms/session", "POST", { room_id: firstRoom.data.room_id });
    expect(firstTicket.response.status).toBe(200);
    const backupTicket = await api(710030401, "/api/social/rooms/session", "POST", { room_id: firstRoom.data.room_id });
    expect(backupTicket.response.status).toBe(200);

    const liveResponse = await exports.default.fetch(new Request(firstTicket.data.websocket_url.replace(/^wss:/, "https:"), {
      headers: { Upgrade: "websocket" }
    }));
    expect(liveResponse.status).toBe(101);
    const liveClient = (liveResponse as Response & { webSocket?: WebSocket }).webSocket as (WebSocket & { accept: () => void }) | undefined;
    expect(liveClient).toBeTruthy();
    liveClient!.accept();

    await env.DB.prepare("DELETE FROM social_room_members WHERE room_id = ? AND pet_id = ?")
      .bind(firstRoom.data.room_id,petId).run();
    liveClient!.send(JSON.stringify({ type: "ping" }));
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(liveClient!.readyState).toBe(WebSocket.CLOSED);

    // A second unused ticket must also fail the upgrade after membership is revoked.
    const revokedSocket = await exports.default.fetch(new Request(backupTicket.data.websocket_url.replace(/^wss:/, "https:"), {
      headers: { Upgrade: "websocket" }
    }));
    expect(revokedSocket.status).toBe(403);

    await createLinkedPair(710030403, 710030404, -100710030403);
    await confirmSharedEgg(710030403, 710030404, "egg_06");
    const secondRoom = await api(710030403, "/api/social/rooms", "POST", {
      title: "Closed room", theme_key: "cozy", visibility: "public", capacity: 4
    });
    expect(secondRoom.response.status).toBe(201);
    const secondTicket = await api(710030403, "/api/social/rooms/session", "POST", { room_id: secondRoom.data.room_id });
    expect(secondTicket.response.status).toBe(200);
    await env.DB.prepare("UPDATE social_rooms SET status = 'closed' WHERE id = ?")
      .bind(secondRoom.data.room_id).run();
    const closedSocket = await exports.default.fetch(new Request(secondTicket.data.websocket_url.replace(/^wss:/, "https:"), {
      headers: { Upgrade: "websocket" }
    }));
    expect(closedSocket.status).toBe(403);
  });


  it("restricts OWNER controls to the configured Telegram ID and grants server-side gift Premium", async () => {
    const ownerId = 7990000999;
    const outsiderId = 710000011;
    const targetId = 710000012;
    const denied = await api(outsiderId, "/api/premium/owner/overview");
    expect(denied.response.status).toBe(403);
    const ownerStatus = await api(ownerId, "/api/premium/status");
    expect(ownerStatus.response.status).toBe(200);
    expect(ownerStatus.data.owner).toBe(true);
    const grant = await api(ownerId, "/api/premium/owner/grant", "POST", {
      telegram_user_id: String(targetId), duration: "7d", category: "testers", note: "integration"
    });
    expect(grant.response.status).toBe(201);
    const recipientStatus = await api(targetId, "/api/premium/status");
    expect(recipientStatus.data.gift_premium).toBe(true);
    const cannotSelfPromote = await api(outsiderId, "/api/premium/owner/grant", "POST", {
      telegram_user_id: String(outsiderId), duration: "forever", category: "custom"
    });
    expect(cannotSelfPromote.response.status).toBe(403);
    const cannotGiftOwner = await api(ownerId, "/api/premium/owner/grant", "POST", {
      telegram_user_id: String(ownerId), duration: "forever", category: "custom"
    });
    expect(cannotGiftOwner.response.status).toBe(400);
    const revoked = await api(ownerId, "/api/premium/owner/grants/revoke", "POST", { grant_id: grant.data.grant_id });
    expect(revoked.response.status).toBe(200);
    expect((await api(targetId, "/api/premium/status")).data.gift_premium).toBe(false);
  });

  it("creates categorized Premium invites, claims each once, enforces use limits and revocation", async () => {
    const ownerId = 7990000999;
    const first = 710000021, second = 710000022, third = 710000023;
    const created = await api(ownerId, "/api/premium/owner/invites", "POST", {
      duration: "14d", category: "bloggers", max_uses: 2, invite_expires_days: 30, note: "launch creators"
    });
    expect(created.response.status).toBe(201);
    expect(created.data.code.length).toBeGreaterThan(20);
    expect(created.data.invite_url).toContain("startapp=premium_");
    expect((await api(first, "/api/premium/invite/status?code=" + created.data.code)).data.status).toBe("available");
    const claimed = await api(first, "/api/premium/invite/claim", "POST", { code: created.data.code });
    expect(claimed.response.status).toBe(201);
    expect((await api(first, "/api/premium/status")).data.gift_premium).toBe(true);
    expect((await api(first, "/api/premium/invite/claim", "POST", { code: created.data.code })).response.status).toBe(409);
    expect((await api(second, "/api/premium/invite/claim", "POST", { code: created.data.code })).response.status).toBe(201);
    expect((await api(third, "/api/premium/invite/claim", "POST", { code: created.data.code })).response.status).toBe(404);
    const overview = await api(ownerId, "/api/premium/owner/overview");
    expect(overview.response.status).toBe(200);
    expect(overview.data.premium.invites.find((x: any) => x.id === created.data.invite_id).used_count).toBe(2);

    const oneUse = await api(ownerId, "/api/premium/owner/invites", "POST", {
      duration: "forever", category: "developers", max_uses: 1, invite_expires_days: 7
    });
    expect(oneUse.response.status).toBe(201);
    expect((await api(ownerId, "/api/premium/owner/invites/revoke", "POST", { invite_id: oneUse.data.invite_id })).response.status).toBe(200);
    expect((await api(third, "/api/premium/invite/claim", "POST", { code: oneUse.data.code })).response.status).toBe(404);
  });

  it("applies OWNER Premium to the shared pair activity economy without a Stars payment", async () => {
    const ownerId = 7990000999, partnerId = 710000031, chatId = -100710000031;
    await createLinkedPair(ownerId, partnerId, chatId);
    await confirmSharedEgg(ownerId, partnerId, "egg_07");
    const progress = await api(partnerId, "/api/pair/progress");
    expect(progress.response.status).toBe(200);
    expect(progress.data.subscription.tier).toBe("plus");
    expect(progress.data.subscription.source).toBe("owner");
    expect(progress.data.daily.message_cap).toBe(1500);
    await webhook(71000003101, 1, partnerId, chatId, "hello");
    const daily = await env.DB.prepare("SELECT tier_key FROM daily_progress WHERE pair_id=(SELECT pair_id FROM pair_members WHERE telegram_user_id=?)").bind(String(ownerId)).first<{tier_key:string}>();
    expect(daily?.tier_key).toBe("plus");
  });

});
