import assert from "node:assert/strict";
import { createHmac, createPublicKey, timingSafeEqual, verify } from "node:crypto";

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
// Independent verification of Telegram's published production Ed25519 sample.
const telegramPublicKey = "e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d";
const telegramSignature = "zL-ucjNyREiHDE8aihFwpfR9aggP2xiAo3NSpfe-p7IbCisNlDKlo7Kb6G4D0Ao2mBrSgEk4maLSdv6MLIlADQ";
const ed25519DataCheckString = [
  "7342037359:WebAppData",
  "auth_date=1733584787",
  "chat_instance=8134722200314281151",
  "chat_type=private",
  'user={"id":279058397,"first_name":"Vladislav + - ? \\/","last_name":"Kibenko","username":"vdkfrost","language_code":"ru","is_premium":true,"allows_write_to_pm":true,"photo_url":"https:\\/\\/t.me\\/i\\/userpic\\/320\\/4FPEE4tmP3ATHa57u6MqTDih13LTOiMoKoLDRG4PnSA.svg"}'
].join("\\n");
const ed25519PublicKey = createPublicKey({
  key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(telegramPublicKey, "hex")]),
  format: "der",
  type: "spki"
});
const signatureBytes = Buffer.from(telegramSignature.replace(/-/g, "+").replace(/_/g, "/"), "base64");
assert.equal(signatureBytes.length, 64);
assert.equal(verify(null, Buffer.from(ed25519DataCheckString, "utf8"), ed25519PublicKey, signatureBytes), true);
console.log("Independent Telegram HMAC fixture: PASS; signature tampering: PASS; Telegram Ed25519 sample: PASS.");
