import assert from "node:assert/strict";
import {
  createHmac, createPrivateKey, createPublicKey, generateKeyPairSync,
  timingSafeEqual, verify, sign
} from "node:crypto";

const utf8 = value => Buffer.from(value, "utf8");
const hmac = (key, message) => createHmac("sha256", key).update(message, "utf8").digest();
const sortFields = entries => [...entries].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
const buildHmacString = params => sortFields([...params.entries()]
  .filter(([key]) => key !== "hash")
  .map(([key, value]) => [key, value]))
  .map(([key, value]) => key + "=" + value).join("\n");
const buildEd25519String = (params, botId) =>
  botId + ":WebAppData\n" + sortFields([...params.entries()]
    .filter(([key]) => key !== "hash" && key !== "signature"))
    .map(([key, value]) => key + "=" + value).join("\n");
const safeEqualHex = (left, right) => {
  if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) return false;
  const a = Buffer.from(left, "hex"), b = Buffer.from(right, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
};
const decodeBase64Url = value => Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");

// 1) Telegram's published HMAC test vector (official Bot API documentation).
const officialBotToken = "5768337691:AAH5YkoiEuPk8-FZa32hStHTqXiLPtAEhx8";
const officialHmacData = [
  "auth_date=1662771648",
  "query_id=AAHdF6IQAAAAAN0XohDhrOrc",
  'user={"id":279058397,"first_name":"Vladislav","last_name":"Kibenko","username":"vdkfrost","language_code":"ru","is_premium":true}'
].join("\n");
const officialSecret = hmac(utf8("WebAppData"), officialBotToken);
assert.equal(officialSecret.toString("hex"), "a5c609aa52f63cb5e6d8ceb6e4138726ea82bbc36bb786d64482d445ea38ee5f");
assert.equal(hmac(officialSecret, officialHmacData).toString("hex"),
  "c501b71e775f74ce10e377dea85a7ea24ecd640b223ea86dfe453e0eaed2e2b2");

// 2) Telegram's published production Ed25519 test vector.
const telegramPublicHex = "e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d";
const telegramSignature = "zL-ucjNyREiHDE8aihFwpfR9aggP2xiAo3NSpfe-p7IbCisNlDKlo7Kb6G4D0Ao2mBrSgEk4maLSdv6MLIlADQ";
const edVector = [
  "7342037359:WebAppData",
  "auth_date=1733584787",
  "chat_instance=8134722200314281151",
  "chat_type=private",
  'user={"id":279058397,"first_name":"Vladislav + - ? \\/","last_name":"Kibenko","username":"vdkfrost","language_code":"ru","is_premium":true,"allows_write_to_pm":true,"photo_url":"https:\\/\\/t.me\\/i\\/userpic\\/320\\/4FPEE4tmP3ATHa57u6MqTDih13LTOiMoKoLDRG4PnSA.svg"}'
].join("\n");
const telegramPublicKey = createPublicKey({
  key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(telegramPublicHex, "hex")]),
  format: "der", type: "spki"
});
assert.equal(verify(null, utf8(edVector), telegramPublicKey, decodeBase64Url(telegramSignature)), true);

// 3) Independent synthetic initData: BOTH mechanisms validate the SAME fields.
// A generated Ed25519 keypair is used because Telegram does not publish private signing keys.
const { publicKey: syntheticPublicKey, privateKey: syntheticPrivateKey } =
  generateKeyPairSync("ed25519");
const syntheticBotId = "900000001";
const syntheticToken = "synthetic-test-token-never-used-in-production";
const syntheticParams = new URLSearchParams();
syntheticParams.set("auth_date", "1760000000");
syntheticParams.set("query_id", "AAHsynthetic");
syntheticParams.set("user", JSON.stringify({ id: 123456789, first_name: "Test + café 🐾" }));
syntheticParams.set("signature", "placeholder");
const syntheticEdString = buildEd25519String(syntheticParams, syntheticBotId);
syntheticParams.set("signature", sign(null, utf8(syntheticEdString), syntheticPrivateKey).toString("base64url"));
const syntheticHmacString = buildHmacString(syntheticParams);
const syntheticDerivedKey = hmac(utf8("WebAppData"), syntheticToken);
syntheticParams.set("hash", hmac(syntheticDerivedKey, syntheticHmacString).toString("hex"));
const syntheticInitData = syntheticParams.toString();
const parsedSynthetic = new URLSearchParams(syntheticInitData);
const syntheticEdValid = verify(null, utf8(buildEd25519String(parsedSynthetic, syntheticBotId)),
  syntheticPublicKey, decodeBase64Url(parsedSynthetic.get("signature")));
const syntheticHmacValid = safeEqualHex(
  hmac(hmac(utf8("WebAppData"), syntheticToken), buildHmacString(parsedSynthetic)).toString("hex"),
  parsedSynthetic.get("hash")
);
assert.equal(syntheticEdValid, true);
assert.equal(syntheticHmacValid, true);
const tampered = new URLSearchParams(syntheticInitData);
tampered.set("user", JSON.stringify({ id: 123456789, first_name: "tampered" }));
assert.equal(verify(null, utf8(buildEd25519String(tampered, syntheticBotId)),
  syntheticPublicKey, decodeBase64Url(tampered.get("signature"))), false);
assert.equal(safeEqualHex(
  hmac(hmac(utf8("WebAppData"), syntheticToken), buildHmacString(tampered)).toString("hex"),
  tampered.get("hash")
), false);

// 4) Optional real initData check. Supply both values locally through environment variables.
// Never prints initData, token, hash, signature, user data, or derived key.
let realResult = { supplied: false };
const realInitData = process.env.TELEGRAM_INIT_DATA || "";
const realBotToken = process.env.TELEGRAM_BOT_TOKEN || "";
const realBotId = process.env.TELEGRAM_BOT_ID || "";
if (realInitData || realBotToken || realBotId) {
  assert.ok(realInitData && realBotToken && /^\d+$/.test(realBotId),
    "Set TELEGRAM_INIT_DATA, TELEGRAM_BOT_TOKEN, and TELEGRAM_BOT_ID together.");
  const params = new URLSearchParams(realInitData);
  const names = [...params.keys()];
  const duplicates = names.filter((name, index) => names.indexOf(name) !== index);
  assert.equal(duplicates.length, 0, "Duplicate initData parameter names are not accepted.");
  const receivedHash = params.get("hash") || "";
  const derivedKey = hmac(utf8("WebAppData"), realBotToken);
  const hmacStringWithSignature = buildHmacString(params);
  const hmacStringWithoutSignature = sortFields([...params.entries()]
    .filter(([key]) => key !== "hash" && key !== "signature"))
    .map(([key, value]) => key + "=" + value).join("\n");
  const actualHmac = safeEqualHex(hmac(derivedKey, hmacStringWithSignature).toString("hex"), receivedHash);
  const withoutSignatureMatch = safeEqualHex(hmac(derivedKey, hmacStringWithoutSignature).toString("hex"), receivedHash);
  const actualEdString = buildEd25519String(params, realBotId);
  const actualSignature = decodeBase64Url(params.get("signature") || "");
  const actualEdValid = actualSignature.length === 64 &&
    verify(null, utf8(actualEdString), telegramPublicKey, actualSignature);
  realResult = {
    supplied: true,
    hmac_valid_with_signature: actualHmac,
    hmac_valid_without_signature: withoutSignatureMatch,
    ed25519_valid: actualEdValid,
    parameter_count: names.length,
    field_names: [...new Set(names)].sort(),
    hmac_data_check_string_bytes: Buffer.byteLength(hmacStringWithSignature, "utf8"),
    ed25519_data_check_string_bytes: Buffer.byteLength(actualEdString, "utf8")
  };
  if (!actualHmac && !withoutSignatureMatch && actualEdValid) {
    console.error("Ed25519 validates the Telegram-signed non-hash fields, but neither HMAC candidate matches. Investigate token identity/secret binding or the exact raw query serialization; do not change production verification.");
    process.exitCode = 2;
  }
}
console.log(JSON.stringify({
  official_hmac_vector: "PASS",
  official_ed25519_vector: "PASS",
  same_initdata_synthetic_both_schemes: "PASS",
  tampering_rejected_by_both: "PASS",
  real_production_initdata: realResult
}, null, 2));
