export type TelegramTokenWhitespaceHmac = {
  token_has_bom_prefix: boolean;
  token_has_bom_anywhere: boolean;
  token_has_cr: boolean;
  token_has_lf: boolean;
  token_has_tab: boolean;
  token_has_leading_unicode_whitespace: boolean;
  token_has_trailing_unicode_whitespace: boolean;
  token_has_unicode_whitespace: boolean;
  token_has_non_ascii: boolean;
    token_has_zero_width: /[\u200B-\u200D\u2060\uFEFF]/u.test(originalToken),
    token_has_control_chars: /[\u0000-\u001F\u007F-\u009F]/u.test(originalToken),
    token_has_internal_whitespace: /\S\p{White_Space}+\S/u.test(originalToken),
    token_matches_expected_shape: /^[0-9]+:[A-Za-z0-9_-]+$/.test(originalToken),
  token_has_zero_width: boolean;
  token_has_control_chars: boolean;
  token_has_internal_whitespace: boolean;
  token_matches_expected_shape: boolean;
  original_utf8_bytes: number;
  trimmed_utf8_bytes: number;
  original_code_units: number;
  trimmed_code_units: number;
  trim_changes_token: boolean;
  original_hmac_match: boolean;
  trimmed_hmac_match: boolean | null;
  bom_stripped_hmac_match: boolean | null;
};

const encoder = new TextEncoder();

function safeHexEqual(left: string, right: string): boolean {
  if (!/^[a-fA-F0-9]{64}$/.test(left) || !/^[a-fA-F0-9]{64}$/.test(right)) return false;
  const a = Uint8Array.from(left.match(/.{2}/g) || [], byte => parseInt(byte, 16));
  const b = Uint8Array.from(right.match(/.{2}/g) || [], byte => parseInt(byte, 16));
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a[index] ^ b[index];
  return difference === 0;
}

async function hmacForToken(token: string, dataCheckString: string): Promise<string> {
  const webAppDataKey = await crypto.subtle.importKey(
    "raw", encoder.encode("WebAppData"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const derivedKey = await crypto.subtle.sign("HMAC", webAppDataKey, encoder.encode(token));
  const signingKey = await crypto.subtle.importKey(
    "raw", derivedKey, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const result = await crypto.subtle.sign("HMAC", signingKey, encoder.encode(dataCheckString));
  return [...new Uint8Array(result)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Checks only trim() and, when present, removal of an initial BOM.
 * originalHmacMatch is passed from the primary authorization comparison;
 * this function never recomputes or overrides that result.
 */
export async function inspectTelegramTokenWhitespaceHmac(
  originalToken: string,
  dataCheckString: string,
  receivedHash: string,
  originalHmacMatch: boolean
): Promise<TelegramTokenWhitespaceHmac> {
  const trimmedToken = originalToken.trim();
  const trimChangesToken = trimmedToken !== originalToken;
  const hasBomPrefix = originalToken.startsWith("\uFEFF");
  const bomStrippedToken = hasBomPrefix ? originalToken.slice(1) : null;

  let trimmedHmacMatch: boolean | null = null;
  if (trimChangesToken) {
    try {
      trimmedHmacMatch = safeHexEqual(await hmacForToken(trimmedToken, dataCheckString), receivedHash);
    } catch {
      trimmedHmacMatch = null;
    }
  }

  let bomStrippedHmacMatch: boolean | null = null;
  if (bomStrippedToken !== null) {
    try {
      bomStrippedHmacMatch = safeHexEqual(await hmacForToken(bomStrippedToken, dataCheckString), receivedHash);
    } catch {
      bomStrippedHmacMatch = null;
    }
  }

  const unicodeWhitespace = [...originalToken].some(character =>
    /\p{White_Space}/u.test(character) && !/[ \t\r\n\f\v]/u.test(character)
  );

  return {
    token_has_bom_prefix: hasBomPrefix,
    token_has_bom_anywhere: originalToken.includes("\uFEFF"),
    token_has_cr: originalToken.includes("\r"),
    token_has_lf: originalToken.includes("\n"),
    token_has_tab: originalToken.includes("\t"),
    token_has_leading_unicode_whitespace: /^\p{White_Space}/u.test(originalToken),
    token_has_trailing_unicode_whitespace: /\p{White_Space}$/u.test(originalToken),
    token_has_unicode_whitespace: unicodeWhitespace,
    token_has_non_ascii: /[^\x00-\x7F]/u.test(originalToken),
    original_utf8_bytes: encoder.encode(originalToken).byteLength,
    trimmed_utf8_bytes: encoder.encode(trimmedToken).byteLength,
    original_code_units: originalToken.length,
    trimmed_code_units: trimmedToken.length,
    trim_changes_token: trimChangesToken,
    original_hmac_match: originalHmacMatch,
    trimmed_hmac_match: trimmedHmacMatch,
    bom_stripped_hmac_match: bomStrippedHmacMatch
  };
}
