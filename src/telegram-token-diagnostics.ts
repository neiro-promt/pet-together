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
  original_utf8_bytes: number;
  original_code_units: number;
  original_code_points: number;
  normalized_utf8_bytes: number;
  normalized_code_units: number;
  normalized_code_points: number;
  trimmed_utf8_bytes: number;
  trimmed_code_units: number;
  trimmed_code_points: number;
  trim_changes_token: boolean;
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

const encoder = new TextEncoder();

function utf8Bytes(value: string): number {
  return encoder.encode(value).byteLength;
}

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

function decodePercent(value: string): string | null {
  try {
    const decoded = decodeURIComponent(value);
    return decoded === value ? null : decoded;
  } catch {
    return null;
  }
}

function decodeBase64Utf8(value: string): string | null {
  if (!value || !/^(?:[A-Za-z0-9+/_-]{4})*(?:[A-Za-z0-9+/_-]{2}==|[A-Za-z0-9+/_-]{3}=)?$/.test(value)) return null;
  try {
    const standard = value.replaceAll("-", "+").replaceAll("_", "/");
    const binary = atob(standard + "=".repeat((4 - standard.length % 4) % 4));
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Diagnostic-only token candidates. Every candidate is checked against the
 * exact same Telegram data_check_string (including signature). The caller
 * supplies the actual primary comparison result; no candidate authorizes.
 */
export async function inspectTelegramTokenWhitespaceHmac(
  originalToken: string,
  dataCheckString: string,
  receivedHash: string,
  originalHmacMatch: boolean
): Promise<TelegramTokenWhitespaceHmac> {
  const trimmedToken = originalToken.trim();
  const normalizedToken = originalToken
    .replace(/^\uFEFF/u, "")
    .replace(/\p{White_Space}/gu, "")
    .normalize("NFC");
  const bomStrippedToken = originalToken.startsWith("\uFEFF")
    ? originalToken.slice(1)
    : null;
  const unicodeWhitespaceRemovedToken = originalToken.replace(/\p{White_Space}/gu, "");
  const nfcToken = originalToken.normalize("NFC");
  const percentOnce = decodePercent(originalToken);
  const percentTwice = percentOnce === null ? null : decodePercent(percentOnce);
  const base64Once = decodeBase64Utf8(originalToken);
  const base64Twice = base64Once === null ? null : decodeBase64Utf8(base64Once);

  const candidates: Array<[keyof Pick<TelegramTokenWhitespaceHmac,
    "normalized_hmac_match" | "trimmed_hmac_match" | "bom_stripped_hmac_match" |
    "unicode_whitespace_removed_hmac_match" | "nfc_hmac_match" |
    "percent_decoded_once_hmac_match" | "percent_decoded_twice_hmac_match" |
    "base64_decoded_once_hmac_match" | "base64_decoded_twice_hmac_match">, string | null]> = [
      ["normalized_hmac_match", normalizedToken],
      ["trimmed_hmac_match", trimmedToken],
      ["bom_stripped_hmac_match", bomStrippedToken],
      ["unicode_whitespace_removed_hmac_match", unicodeWhitespaceRemovedToken],
      ["nfc_hmac_match", nfcToken],
      ["percent_decoded_once_hmac_match", percentOnce],
      ["percent_decoded_twice_hmac_match", percentTwice],
      ["base64_decoded_once_hmac_match", base64Once],
      ["base64_decoded_twice_hmac_match", base64Twice]
    ];

  const matches: Record<string, boolean | null> = {};
  for (const [field, candidate] of candidates) {
    if (candidate === null || candidate === originalToken) {
      matches[field] = null;
      continue;
    }
    try {
      matches[field] = safeHexEqual(await hmacForToken(candidate, dataCheckString), receivedHash);
    } catch {
      matches[field] = null;
    }
  }

  const unicodeWhitespace = [...originalToken].some(character =>
    /\p{White_Space}/u.test(character) && !/[ \t\r\n\f\v]/u.test(character)
  );
  const transformedMatch = Object.values(matches).some(value => value === true);

  return {
    token_has_bom_prefix: originalToken.startsWith("\uFEFF"),
    token_has_bom_anywhere: originalToken.includes("\uFEFF"),
    token_has_cr: originalToken.includes("\r"),
    token_has_lf: originalToken.includes("\n"),
    token_has_tab: originalToken.includes("\t"),
    token_has_leading_unicode_whitespace: /^\p{White_Space}/u.test(originalToken),
    token_has_trailing_unicode_whitespace: /\p{White_Space}$/u.test(originalToken),
    token_has_unicode_whitespace: unicodeWhitespace,
    token_has_non_ascii: /[^\x00-\x7F]/u.test(originalToken),
    original_utf8_bytes: utf8Bytes(originalToken),
    original_code_units: originalToken.length,
    original_code_points: [...originalToken].length,
    normalized_utf8_bytes: utf8Bytes(normalizedToken),
    normalized_code_units: normalizedToken.length,
    normalized_code_points: [...normalizedToken].length,
    trimmed_utf8_bytes: utf8Bytes(trimmedToken),
    trimmed_code_units: trimmedToken.length,
    trimmed_code_points: [...trimmedToken].length,
    trim_changes_token: trimmedToken !== originalToken,
    original_hmac_match: originalHmacMatch,
    normalized_hmac_match: matches.normalized_hmac_match,
    trimmed_hmac_match: matches.trimmed_hmac_match,
    bom_stripped_hmac_match: matches.bom_stripped_hmac_match,
    unicode_whitespace_removed_hmac_match: matches.unicode_whitespace_removed_hmac_match,
    nfc_hmac_match: matches.nfc_hmac_match,
    percent_decoded_once_hmac_match: matches.percent_decoded_once_hmac_match,
    percent_decoded_twice_hmac_match: matches.percent_decoded_twice_hmac_match,
    base64_decoded_once_hmac_match: matches.base64_decoded_once_hmac_match,
    base64_decoded_twice_hmac_match: matches.base64_decoded_twice_hmac_match,
    candidate_stage: originalHmacMatch
      ? "original_token_matches"
      : transformedMatch
        ? "transformed_candidate_matches"
        : "no_candidate_matches"
  };
}
