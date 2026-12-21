# Telegram Mini App authentication investigation

Date: 2026-12-21

## Scope and safety

This investigation is confined to GitHub source and synthetic tests. No Production Worker, Cloudflare setting, secret, GitHub Environment, Telegram bot, webhook, or D1 resource was changed. No deployment or `workflow_dispatch` was run. The report contains no initData, Bot Token, HMAC value, signature, or user data.

## Source comparison

Compared `main` with `deployment-gate/manual-production-only`.

- `main` uses the HMAC countercheck revision and does not import the token-whitespace diagnostic helper.
- The diagnostic branch imports `src/telegram-token-diagnostics.ts` and uses revision `auth-token-whitespace-hmac-2026-12-20-09`.
- Both branches use the same Telegram HMAC derivation and the same Ed25519 verification construction. The diagnostic branch exports `verifyTelegramInitData` for direct Worker-runtime tests and wraps HMAC calculation failures in a non-secret `hmac_calculation_failed` stage; neither changes the verification algorithm.
- Both branches configure `TELEGRAM_BOT_ID=9005472389`; the user independently confirmed that this is their bot ID.
- The diagnostic branch only checks the original token for authorization. `trim()` and initial-BOM-stripped HMAC candidates are diagnostic-only; they cannot authorize a request.

## Algorithm review

### HMAC

The implementation follows Telegram's documented two-stage HMAC:

1. `secret_key = HMAC_SHA256(key="WebAppData", message=bot_token)`
2. `calculated_hash = HMAC_SHA256(key=secret_key, message=data_check_string)`

The WebCrypto wrapper imports the first argument as the HMAC key and signs the second argument as the message. The current call order is therefore correct.

The HMAC data-check-string is built from all URLSearchParams entries except `hash`, sorted lexicographically by parameter name, rendered as `key=value`, and joined with LF. `signature` is intentionally included for the HMAC path. Values are decoded by URLSearchParams and then encoded as UTF-8 by TextEncoder. No Unicode normalization is applied (correct: normalization would change signed bytes).

### Ed25519

The Ed25519 data-check-string is `<bot_id>:WebAppData\\n` followed by sorted fields excluding both `hash` and `signature`. The signature is decoded as Base64URL and checked against Telegram's published production public key. The Bot ID is part of the signed message, so a wrong ID makes this check fail independently of HMAC.

### Serialization

URLSearchParams correctly decodes percent-encoded UTF-8 and re-encodes values when serialized. A raw unescaped plus sign in form-style query data is interpreted as a space; callers must preserve Telegram's original URL-encoded initData rather than decode/re-encode it incorrectly before passing it to the Worker. Existing event evidence reported zero raw plus signs, no duplicate parameter names, and `url_params_roundtrip_changed=false`; this reduces, but does not eliminate, serialization hypotheses.

## What the real Production event proves

For request `100d431f-9ea4-47d8-b73f-1207ad368bdb` the logged event reported:

- 5 fields: `auth_date`, `hash`, `query_id`, `signature`, `user`
- no duplicate names
- no raw plus signs or spaces
- 60 percent-escapes
- URLSearchParams round-trip unchanged
- HMAC calculated, but hash mismatch
- Ed25519 invalid for the configured Bot ID
- Bot ID configured
- fresh auth_date

This does **not** prove one root cause. Both checks failing can result from:
- initData being signed by a different bot (Ed25519 ID mismatch and HMAC token mismatch);
- the initData being modified or reconstructed before reaching the Worker (both signatures cover overlapping fields);
- the configured Worker Bot Token not being the token belonging to the bot that issued the initData;
- a mismatch in the actual deployed source/configuration versus the source inspected in GitHub.

The user's Bot ID confirmation rules out only the simple hypothesis that the intended ID `9005472389` is numerically wrong. It does not prove that the running Mini App is opened by that bot, that the runtime binding has the expected value, or that the Worker token belongs to it. A wrong Bot ID by itself explains Ed25519 failure, not HMAC failure. A wrong token by itself explains HMAC failure, not Ed25519 failure. Both checks failing therefore require two independent configuration mismatches or a shared cause such as a different issuing bot, altered/reconstructed initData, or source/runtime drift.

## Token normalization review

The diagnostic helper checks exactly three HMAC candidates: the original token (the only authorization candidate), JavaScript `trim()` and removal of one initial U+FEFF BOM. It separately reports safe shape metadata for CR, LF, TAB, Unicode whitespace, BOM anywhere, non-ASCII, UTF-8 byte length and UTF-16 code-unit length. It does not test every imaginable transformation (for example NFC/NFD Unicode normalization, percent/base64 decoding, removal of zero-width characters, or internal whitespace rewriting); those transformations are intentionally not applied because a Bot API token is an opaque secret and rewriting it could mask a wrong credential. There is no evidence supporting any such normalization. No token contents, derived keys or HMAC values are logged or returned.

No additional normalization is recommended for authorization. Removing zero-width characters, internal whitespace, or other bytes could silently turn a wrong secret into a different secret and mask configuration errors. A token must be used exactly as provisioned; normalization candidates, if ever added, must remain diagnostic-only.

## Tests and runtime

The repository's `vitest.config.ts` uses `@cloudflare/vitest-plugin` and Miniflare, so Worker integration tests execute against a Cloudflare Workers-compatible runtime rather than only Node.js. The standalone `tests/telegram-auth-stand.mjs` is an independent Node crypto cross-check and should not be treated as proof of Workers runtime behavior.

Added Worker-runtime regression cases cover:
- wrong Bot Token versus wrong Bot ID as separate failure dimensions;
- tampering that makes HMAC and Ed25519 both fail;
- UTF-8 text and URLSearchParams encoding of plus, percent, and non-ASCII values;
- HMAC inclusion of `signature` and Ed25519 exclusion of `signature`.

These tests use synthetic credentials only. A local checkout/test run was attempted but could not start because this execution environment could not resolve github.com; therefore local npm/Vitest execution is not claimed. GitHub Actions provides the completed Worker-compatible test evidence below. The first run exposed one test-construction issue: the test joined fields with a literal backslash-n instead of LF. That regression test was corrected; the corrected run passed the full Worker/D1 suite (56/56). After adding the outbound-network guard, both the diagnostic workflow and guardrails workflow passed on commit `d87bcccc48c6d5bd410bce06a76187973860c84e`; the Worker/D1 suite again passed 56/56. The final branch head `f7074f0e76964ec6e4264b860438ff6fe810e50c` also passed both workflows (diagnostic run `50761324448`, guardrails run `50761324348`); the Worker-compatible integration suite and TypeScript check passed.

## Logging review

The auth diagnostics are metadata-only: field names, lengths, booleans, byte counts, stage labels, and safe token-shape flags. Existing tests assert that auth diagnostics and auth log output do not contain synthetic token, hash, signature, or user-data markers. The new tests add further negative-path coverage. This is source/test review, not a live Production log audit. Important test-harness issue: before the network guard was added, Worker/D1 CI integration tests made outbound Telegram API calls using only the synthetic test token; four pre-guard CI jobs each contained 60 `telegram_send_message_failed 404` entries (240 attempted requests in total). This was an unintended test side effect and violated the intended no-Telegram-request boundary, although it did not use the Production token or change bot configuration. A global synthetic `fetch` stub has now been added before each Worker test. The follow-up CI logs show 503 responses from the local stub and no outbound Telegram API calls; both workflows passed.

## Exact diagnostic interpretation and limits

- `hash_match=false`, `ed25519_signature_valid=true` is only evidence that the Ed25519 check passed while the HMAC comparison did not. It does **not** isolate the token until `hash_is_hex`, hash length, duplicate fields, and input-format checks are also known to be valid.
- `hash_match=true`, `ed25519_signature_valid=false` means the HMAC check passed but Ed25519 did not. Inspect `ed25519_check_stage`: a missing/malformed signature, invalid Bot ID, unavailable crypto implementation, and a well-formed signature that verifies false are materially different causes. The current code does not distinguish all of these reliably (see adversarial findings below).
- both false: this is not enough to name a unique cause. Check same-bot launch identity first, then whether initData was altered in transit and whether the live Worker source matches the inspected branch. A token mismatch plus an independent Bot ID mismatch also produces this pattern.
- `hash_match=null` or `ed25519_signature_valid=null` is not a negative cryptographic result. It can mean the check was not reached, the field was absent/malformed, or verification was unavailable; inspect the corresponding stage and early-return reason.

The current production event proves only that both checks failed for that request. It cannot distinguish these causes without another safe observation from the running deployment. The synthetic Worker regression tests demonstrate the failure combinations and guard the expected algorithm boundaries, but they cannot prove the live Cloudflare secret, bot-launch origin, or deployed source.


## Adversarial review findings (current diagnostic branch)

The review found several classification gaps. These are not evidence that the HMAC or Ed25519 cryptographic primitives are wrong, but they prevent the current diagnostics from assigning every failure to a unique cause:

1. **Malformed HMAC hash is not rejected as a format error.** `hash_is_hex` is recorded, but the verifier proceeds to compare the calculated hexadecimal digest with any non-empty string. A 64-character non-hex value is reported as `hash_mismatch`, and a wrong-length value as `hash_length_mismatch`. This can be mistaken for a token mismatch if the caller ignores the format flag.
2. **Duplicate parameter names are recorded but not rejected.** `URLSearchParams.get('hash')` selects the first hash, then `params.delete('hash')` removes all hash entries from the signed string. Duplicate `user` or `signature` values also have ambiguous downstream semantics. A diagnostic that reports duplicates without making the input invalid is incomplete.
3. **Ed25519 error stages are coarse.** Missing and malformed signatures are combined into `signature_missing_or_malformed`. A `crypto.subtle.verify` exception is caught and reported as `signature_invalid_for_configured_bot` rather than a crypto/runtime failure. The code therefore can mislabel malformed signature length or runtime verification exceptions as an identity/data mismatch.
4. **Early returns hide the second check.** Missing hash, invalid/future/expired `auth_date`, and missing token return before both checks or before a complete result is available. The resulting `null` values must not be interpreted as cryptographic failures.
5. **Percent-encoding errors are observed, not classified.** `URLSearchParams` is intentionally tolerant: malformed percent escapes and invalid UTF-8 sequences may be preserved or decoded with replacement characters. `url_params_roundtrip_changed` is only a signal; it is not a reliable validator and does not identify which field was altered.
6. **The test matrix is incomplete.** Existing tests cover a tampered `user` causing both checks to fail and separate token/Bot-ID dimensions, but they do not exercise all four boolean combinations with valid production-format Ed25519 signatures, absent/malformed signatures, malformed hash encodings, duplicate fields, or malformed percent/UTF-8 input. The test called “distinguishes a wrong Bot Token from a Bot ID mismatch” uses a synthetic non-Ed25519 signature, so its Ed25519=false result does not prove a wrong-token-only case with a valid Ed25519 signature.

### Token diagnostic metadata

The helper returns a fixed set of shape flags, byte/code-unit lengths, and three candidate-match booleans. These fields do not contain token substrings, hashes, or derived keys, and no direct reconstruction path was found in the helper. However, the candidate booleans are a limited HMAC-verification oracle over attacker-supplied `initData`/`hash` data, and repeated logs reveal stable token-shape metadata. They are not sufficient by themselves to recover a high-entropy Bot Token, but they are more information than is necessary for routine auth logs. Treat access to these logs as sensitive; prefer removing the counterfactual candidate checks after the current investigation or restricting them to a short-lived, explicitly gated diagnostic mode. This is a source review, not a proof against every side channel or privileged log-access scenario.

### Fetch-mock boundary

The suite-level `beforeEach` stub replaces global `fetch` for each test. The tests that install purpose-built Telegram mocks restore globals in `finally` blocks, and the current Vitest config sets `fileParallelism: false`. This is good coverage for Worker code that uses global `fetch`, but it is not an absolute process-wide network sandbox: the mock is installed after setup/module initialization, tests can call `vi.unstubAllGlobals()`, and non-fetch transports are not intercepted by this hook. The report therefore does not claim that every possible network transport is blocked. The offline credential harness separately blocks `fetch` and shims common command-line network tools.

## Minimal remediation

Do not change the HMAC algorithm or strip signature from the HMAC data string: both would be unjustified and could break valid Telegram verification. Before treating PR #2 diagnostics as complete, add explicit input-format rejection for malformed/duplicate parameters, distinguish Ed25519 malformed-input and runtime-error stages, and add Worker-runtime tests for the missing matrix cases. Reduce or gate the token-candidate HMAC oracle once it is no longer needed.

The next safe discriminator is a diagnostic run on a verified deployment of the diagnostic source, followed by checking only booleans and metadata:
- if Ed25519 passes and HMAC fails, focus on Bot Token binding/identity;
- if HMAC passes and Ed25519 fails, focus on Bot ID and Ed25519 input construction;
- if both fail, first verify the Mini App is opened from the same bot whose ID/token are configured, then investigate data mutation or a deployed-source mismatch;
- if both pass, auth is sound and investigate downstream request handling.

A diagnostic run against the current Production Worker was intentionally not performed because Production activity is prohibited.

## Remaining unknowns

- Whether the current Cloudflare Worker secret is the new token and belongs to Bot ID `9005472389` (secret values are intentionally inaccessible).
- Whether the live Mini App is currently launched by that same bot.
- Whether the Production Worker source matches the GitHub branch inspected here.
- Whether initData is forwarded byte-for-byte from Telegram WebApp `initData` into `X-Telegram-Init-Data`.
- Whether the current live Worker has the diagnostic source revision; the `worker_revision` string is source-defined metadata, not a Cloudflare deployment/version identifier.

## Safety boundary

This work stops before Production. No main merge, deployment, workflow_dispatch, Cloudflare mutation, secret/variable change, Telegram request, webhook change, or D1 operation was performed.
