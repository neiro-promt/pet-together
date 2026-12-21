# Telegram Mini App authentication investigation

Date: 2026-12-21

## Scope and safety

This investigation is confined to GitHub source and synthetic tests. No Production Worker, Cloudflare setting, secret, GitHub Environment, Telegram bot, webhook, or D1 resource was changed. No deployment or `workflow_dispatch` was run. The report contains no initData, Bot Token, HMAC value, signature, or user data.

## Source comparison

Compared `main` with `deployment-gate/manual-production-only`.

- The working branch no longer imports or contains src/telegram-token-diagnostics.ts; the token-shape helper and counterfactual HMAC candidate comparisons were deleted.
- The current working branch revision string is telegram-auth-strict-input-matrix-2026-12-21-10 (a source-defined label, not a Cloudflare deployment/version ID).
- The HMAC derivation and Ed25519 construction remain unchanged. The verifier validates raw query encoding before URLSearchParams, rejects duplicate names and malformed hash formats, and distinguishes Ed25519 input failures from WebCrypto import/verify exceptions.
- The working branch configures TELEGRAM_BOT_ID=9005472389; this is source configuration, not proof of the live runtime binding.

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

## Token diagnostic minimization

The token-shape helper and all counterfactual HMAC checks (original/trimmed/BOM-stripped match booleans) have been removed from the working branch. Authentication uses only the exact configured token; no token normalization is attempted. Auth diagnostics now contain only a source revision label, request ID, coarse failure stage, HMAC result/stage, Ed25519 result/stage, and raw-input format classification. They contain no token shape, token bytes, hash values, signature values, initData, user fields, derived keys, or candidate-match oracle. The remaining HMAC boolean is false on failed authentication; successful HMAC requests proceed and are not logged as authentication failures.

TELEGRAM_BOT_TOKEN remains an opaque secret. No token value or transformed token is read, returned, or logged by this code path.


## Tests and runtime

The repository's vitest.config.ts uses @cloudflare/vitest-plugin and Miniflare, so Worker integration tests execute in a Cloudflare Workers-compatible runtime. The standalone tests/telegram-auth-stand.mjs remains an independent Node crypto cross-check, not proof of Workers runtime behavior.

The new Worker-runtime suite covers:
- all four HMAC/Ed25519 outcomes using Telegram's published valid Ed25519 signature fixture, with independent correct/wrong token and Bot ID inputs;
- altered data causing simultaneous failure;
- missing, malformed, non-hex, and wrong-length HMAC hash values;
- duplicate hash and user parameters;
- malformed percent escapes versus valid percent syntax carrying invalid UTF-8;
- missing initData, token, hash, and auth_date;
- missing, malformed, and wrong-length Ed25519 signatures;
- a mocked WebCrypto verification exception distinct from a cryptographically invalid signature;
- absence of token shape, candidate-HMAC, hash, signature, initData, and user values in diagnostics;
- UTF-8 and URLSearchParams serialization semantics.

The full Worker/D1 integration suite also retains existing business-flow regression coverage. The first run of the strict-validation changes (intermediate commit 02b2d178e441cf96407baaef01ac939d10d606a0) exposed three test assertion mismatches: one test still expected a removed diagnostic field, and two matrix cases expected stale-date precedence rather than the implemented HMAC-failure precedence. Those assertions were corrected in subsequent commits; two additional tests for missing inputs and the fetch deny stub were added after that run. The latest PR #2 head at the time of this report is c1ecb19777bd6e749defff43c939187052b45691; a fresh CI run on that exact SHA has not yet been observed. The earlier failed run is not presented as passing evidence.

A local checkout/test run could not be completed because the execution environment could not resolve github.com during checkout. No local npm/Vitest success is claimed.


## Logging and network-isolation review

The current auth diagnostics no longer include token-shape flags or counterfactual HMAC match booleans. Source review confirms no token, initData, hash, signature, user payload, or derived key is placed in the auth diagnostic object. This is a source/test review, not a live Production log audit.

The test harness installs a deny-by-default global fetch stub in tests/apply-migrations.ts, before Worker test modules are evaluated, and reinstalls it in each test's beforeEach. A regression test asserts that global fetch is mocked and returns the synthetic local 503 response. Purpose-built Telegram mocks are restored in finally blocks, and subsequent tests reinstall the deny stub. Vitest has fileParallelism=false. This prevents normal Worker global-fetch calls in the suite from reaching Telegram or third parties, including calls during test setup after the stub is installed.

This is not an absolute process-wide network sandbox: the guard intercepts global fetch, not every possible transport (for example raw sockets or a separately imported networking client). Tests can call vi.unstubAllGlobals(); the per-test hook reinstalls the fetch guard before the next test, but it does not prove that no asynchronous operation could escape during the same test after a deliberate un-stub. The CI offline credential harness separately blocks fetch and shims common command-line network tools. The report makes no broader isolation claim.

Historical side-effect disclosure remains important: before the fetch guard was added, four CI jobs each attempted 60 Telegram API calls with a synthetic invalid test token (240 total); those returned HTTP 404. This was an unintended earlier test side effect. Later CI logs showed local stubbed 503 responses, not successful outbound Telegram requests. The current strict-validation CI run also showed the local stub's 503 responses; no Production token or bot configuration was used.


## Exact diagnostic interpretation and limits

- `hash_match=false`, `ed25519_signature_valid=true` is only evidence that the Ed25519 check passed while the HMAC comparison did not. It does **not** isolate the token until `hash_is_hex`, hash length, duplicate fields, and input-format checks are also known to be valid.
- `hash_match=true`, `ed25519_signature_valid=false` means the HMAC check passed but Ed25519 did not. Inspect `ed25519_check_stage`: a missing/malformed signature, invalid Bot ID, unavailable crypto implementation, and a well-formed signature that verifies false are materially different causes. The current code does not distinguish all of these reliably (see adversarial findings below).
- both false: this is not enough to name a unique cause. Check same-bot launch identity first, then whether initData was altered in transit and whether the live Worker source matches the inspected branch. A token mismatch plus an independent Bot ID mismatch also produces this pattern.
- `hash_match=null` or `ed25519_signature_valid=null` is not a negative cryptographic result. It can mean the check was not reached, the field was absent/malformed, or verification was unavailable; inspect the corresponding stage and early-return reason.

The current production event proves only that both checks failed for that request. It cannot distinguish these causes without another safe observation from the running deployment. The synthetic Worker regression tests demonstrate the failure combinations and guard the expected algorithm boundaries, but they cannot prove the live Cloudflare secret, bot-launch origin, or deployed source.


## Adversarial review and remediation status

The initial adversarial review identified six defects/gaps. The current PR #2 working branch has source changes and regression coverage for each:

1. HMAC hash format: rejects any value that is not exactly 64 hexadecimal characters as malformed_hash before comparing digests. Both non-hex and wrong-length values are covered.
2. Duplicate parameters: rejects any repeated decoded parameter name as duplicate_parameters before cryptographic checks. This includes duplicate hash, user, and signature fields.
3. Ed25519 classification: distinguishes missing signature, malformed Base64URL, wrong signature byte length, unconfigured Bot ID, public-key import failure, verification API exception, and a completed verification returning false. A thrown crypto.subtle.verify is no longer reported as a signature mismatch.
4. Missing/invalid data: missing initData, token, hash, and auth_date have explicit input failure reasons. HMAC and Ed25519 results use null/stage labels when checks were not run; null is not treated as a negative cryptographic result. Auth-date validation occurs after available crypto checks, and HMAC mismatch is reported before stale-date classification.
5. Percent-encoding and UTF-8: raw query components are strictly decoded before URLSearchParams. Malformed percent escapes and invalid UTF-8 have separate failure stages.
6. Independent test matrix: all four HMAC/Ed25519 combinations use a valid Telegram production Ed25519 fixture; wrong-token-only and wrong-Bot-ID-only cases are independent. Additional negative cases cover malformed input and a WebCrypto verification exception.

The token-candidate HMAC oracle and token-shape metadata were removed entirely rather than gated. The HMAC algorithm, signature inclusion for HMAC, and signature exclusion for Ed25519 were not changed.

### Network mock boundary

The fetch guard is installed from the Vitest setup file before test modules and reinstalled before each test. It is intentionally described as a global-fetch guard, not a universal network sandbox. fileParallelism=false reduces cross-file interference; tests using vi.unstubAllGlobals() do so in finally, and the next test reinstalls the deny stub. The explicit test confirms the guard's synthetic 503 behavior.

### Follow-up review

The code changes are committed to PR #2. The latest observed CI run on intermediate SHA 02b2d178e441cf96407baaef01ac939d10d606a0 failed three tests due to stale assertions, not a cryptographic-vector failure: the removed has_signature field was still expected, and two matrix cases expected expired-date precedence despite the new HMAC-first failure classification. Those assertions were corrected; the current PR #2 head is c1ecb19777bd6e749defff43c939187052b45691. No passing CI evidence for that exact SHA is available yet, so the implementation must not yet be described as fully validated.

## Remaining unknowns

- Whether the current Cloudflare Worker secret is the new token and belongs to Bot ID `9005472389` (secret values are intentionally inaccessible).
- Whether the live Mini App is currently launched by that same bot.
- Whether the Production Worker source matches the GitHub branch inspected here.
- Whether initData is forwarded byte-for-byte from Telegram WebApp `initData` into `X-Telegram-Init-Data`.
- Whether the current live Worker has the diagnostic source revision; the `worker_revision` string is source-defined metadata, not a Cloudflare deployment/version identifier.

## Safety boundary

This work stops before Production. No main merge, deployment, workflow_dispatch, Cloudflare mutation, secret/variable change, Telegram request, webhook change, or D1 operation was performed.
