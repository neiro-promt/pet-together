import assert from "node:assert/strict";
import { createHmac, timingSafeEqual } from "node:crypto";

// Independent Node.js implementation of Telegram published bot-token HMAC example.
// This does not import or call the Cloudflare Worker implementation.
const botToken = "5768337691:AAH5YkoiEuPk8-FZa32hStHTqXiLPtAEhx8";
const dataCheckString = [
  "auth_date=1662771648",
  "query_id=AAHdF6IQAAAAAN0XohDhrOrc",
  'user={"id":279058397,"first_name":"Vladislav","last_name":"Kibenko","username":"vdkfrost","language_code":"ru","is_premium":true}'
].join("\n");

const secretKey = createHmac("sha256", "WebAppData").update(botToken, "utf8").digest();
assert.equal(secretKey.toString("hex"), "a5c609aa52f63cb5e6d8ceb6e4138726ea82bbc36bb786d64482d445ea38ee5f");
const calculatedHash = createHmac("sha256", secretKey).update(dataCheckString, "utf8").digest();
const expectedHash = Buffer.from("c501b71e775f74ce10e377dea85a7ea24ecd640b223ea86dfe453e0eaed2e2b2", "hex");
assert.equal(calculatedHash.length, expectedHash.length);
assert.equal(timingSafeEqual(calculatedHash, expectedHash), true);

// The signature parameter remains in the bot-token data-check-string.
const withSignature = dataCheckString + "\nsignature=synthetic-signature";
const signedWithSignature = createHmac("sha256", secretKey).update(withSignature, "utf8").digest();
const alteredSignature = createHmac("sha256", secretKey).update(dataCheckString + "\nsignature=altered-signature", "utf8").digest();
assert.equal(timingSafeEqual(signedWithSignature, alteredSignature), false);
console.log("Independent Telegram HMAC fixture: PASS; signature-field tampering: PASS.");
