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

The token-shape helper and all counterfactual HMAC checks (original/trimmed/BOM-stripped match booleans) have been removed from the working branch. Authentication uses only the exact configured token; no token normalization is attempted. Auth diagnostics contain no token shape, token bytes, hash values, signature values, initData, user fields, derived keys, or candidate-match oracle. In addition, every failed-auth response and log is HMAC-agnostic: auth_reason and failure_stage are the generic authentication_failed value, hash_match is null, and hmac_check_stage is not_disclosed (except that a crypto calculation failure retains its non-secret environment-error stage). This prevents both a positive HMAC result and the reason ordering from becoming a token-match oracle. Exact HMAC outcomes remain available only in the internal verifier result used by synthetic tests, not in failed-auth API responses or logs.

TELEGRAM_BOT_TOKEN remains an opaque secret. No token value or transformed token is read, returned, or logged by this code path.


## Tests and runtime

The repository's vitest.config.ts uses @cloudflare/vitest-plugin and Miniflare, so Worker integration tests execute in a Cloudflare Workers-compatible runtime. The standalone tests/telegram-auth-stand.mjs is an independent Node crypto cross-check, not proof of Workers runtime behavior.

The Worker-runtime suite covers:
- all four HMAC/Ed25519 outcomes using Telegram's published valid Ed25519 signature fixture, with independent correct/wrong token and Bot ID inputs;
- simultaneous HMAC and Ed25519 failure after tampering with a validly signed user field;
- missing, malformed, non-hex, and wrong-length HMAC hash values;
- duplicate hash and user parameters;
- malformed percent escapes versus valid percent syntax carrying invalid UTF-8;
- missing initData, token, hash, and auth_date;
- malformed and future auth_date values;
- missing, malformed, and wrong-length Ed25519 signatures;
- a missing Bot Token while independently verifying a valid Ed25519 signature;
- mocked WebCrypto public-key import and signature-verification exceptions, distinct from a cryptographically invalid signature;
- absence of token shape, candidate-HMAC, hash, signature, initData, and user values in diagnostics;
- UTF-8 and URLSearchParams serialization semantics;
- Mini App CORS preflight for content-type and x-telegram-init-data before authenticated routes;
- redaction of positive HMAC outcomes from both failed-auth responses and logs, including a valid-HMAC but expired-auth_date request.

The full Worker/D1 suite retains existing business-flow regression coverage. On the current PR #2 head 45f87d9f98c7f768ce7cb36383ae1774a0f61b04, both CI workflows passed: diagnostic run 50768282668 and guardrails run 50768282673. The Worker/D1 suite passed 60/60, the unconditional TypeScript check passed, the independent Telegram HMAC/Ed25519 vectors passed, the offline credential harness passed, and static regression checks passed. The same head includes the gated manual-check procedure.

A local checkout/test run could not be completed because the execution environment could not resolve github.com during checkout. No local npm/Vitest success is claimed.

## Logging and network-isolation review

The current auth diagnostics no longer include token-shape flags or counterfactual HMAC match booleans. Source review confirms no token, initData, hash, signature, user payload, or derived key is placed in the auth diagnostic object. This is a source/test review, not a live Production log audit.

The test harness installs a deny-by-default global fetch stub in tests/apply-migrations.ts, before Worker test modules are evaluated, and reinstalls it in each test's beforeEach. A regression test asserts that global fetch is mocked and returns the synthetic local 503 response. Purpose-built Telegram mocks are restored in finally blocks, and subsequent tests reinstall the deny stub. Vitest has fileParallelism=false. This prevents normal Worker global-fetch calls in the suite from reaching Telegram or third parties, including calls during test setup after the stub is installed.

This is not an absolute process-wide network sandbox: the guard intercepts global fetch, not every possible transport (for example raw sockets or a separately imported networking client). Tests can call vi.unstubAllGlobals(); the per-test hook reinstalls the fetch guard before the next test, but it does not prove that no asynchronous operation could escape during the same test after a deliberate un-stub. The CI offline credential harness separately blocks fetch and shims common command-line network tools. The report makes no broader isolation claim.

Historical side-effect disclosure remains important: before the fetch guard was added, four CI jobs each attempted 60 Telegram API calls with a synthetic invalid test token (240 total); those returned HTTP 404. This was an unintended earlier test side effect. Later CI logs showed local stubbed 503 responses, not successful outbound Telegram requests. The current strict-validation CI run also showed the local stub's 503 responses; no Production token or bot configuration was used.


## Exact diagnostic interpretation and limits

- In internal verifier/test results, HMAC false with Ed25519 true means the HMAC check failed while the Ed25519 signature and configured Bot ID validated. HMAC true with Ed25519 false means the HMAC check passed while the Ed25519 stage failed; inspect ed25519_check_stage to distinguish missing/malformed signature, invalid Bot ID, crypto import/verify exception, and a completed invalid signature. Both false remains consistent with a different issuing bot, changed/reconstructed initData, independent token/Bot ID mismatches, or deployed-source/configuration drift. These combinations do not identify a unique live root cause.

The production API deliberately does not expose these HMAC outcomes on failed requests: all failed-auth responses/logs use authentication_failed, hash_match=null, and hmac_check_stage=not_disclosed (except a non-secret crypto calculation error). Thus a request with a correct HMAC but expired auth_date is indistinguishable from an HMAC mismatch at the failed-auth API/log boundary. A null result is not a negative cryptographic result.

HMAC is the authorization check in the current implementation; Ed25519 remains an independent verification signal and is not an additional authorization requirement. On any failed-auth response/log, a positive HMAC result is redacted so an expired or otherwise invalid request cannot be used to query whether a guessed token matched. The historical Production event only proves that both checks failed in the then-running Worker. The synthetic Worker tests now cover the full four-way matrix, but they cannot prove the live Cloudflare secret, bot-launch origin, or deployed source.

## Adversarial review and remediation status

The initial adversarial review identified six defects/gaps. The current PR #2 working branch has source changes and regression coverage for each:

1. HMAC hash format: rejects any value that is not exactly 64 hexadecimal characters as malformed_hash before comparing digests. Both non-hex and wrong-length values are covered.
2. Duplicate parameters: rejects any repeated decoded parameter name as duplicate_parameters before cryptographic checks. This includes duplicate hash, user, and signature fields.
3. Ed25519 classification: distinguishes missing signature, malformed Base64URL, wrong signature byte length, unconfigured Bot ID, public-key import failure, verification API exception, and a completed verification returning false. A thrown crypto.subtle.verify is no longer reported as a signature mismatch.
4. Missing/invalid data: missing initData, token, hash, and auth_date have explicit input failure reasons. HMAC and Ed25519 results use null/stage labels when checks were not run; null is not treated as a negative cryptographic result. Auth-date validation occurs after available crypto checks, and HMAC mismatch is reported before stale-date classification.
5. Percent-encoding and UTF-8: raw query components are strictly decoded before URLSearchParams. Malformed percent escapes and invalid UTF-8 have separate failure stages.
6. Independent test matrix: all four HMAC/Ed25519 combinations use a valid Telegram production Ed25519 fixture; wrong-token-only and wrong-Bot-ID-only cases are independent. Additional negative cases cover malformed input and a WebCrypto verification exception.

The token-candidate HMAC oracle and token-shape metadata were removed entirely rather than gated. The HMAC algorithm, signature inclusion for HMAC, and signature exclusion for Ed25519 were not changed.

A second review found one additional oracle risk after the initial fixes: if a request had a correct HMAC but failed a later check (for example an expired auth_date), the raw verifier result and reason precedence could reveal a positive token match without granting a session. The Worker now returns/logs only the generic authentication_failed stage for every failed-auth request, with hash_match=null and hmac_check_stage=not_disclosed (except a non-secret crypto calculation failure). A regression test verifies that neither response nor log contains a positive HMAC result for a valid-HMAC/expired-date request.

### Network mock boundary

The fetch guard is installed from the Vitest setup file before test modules and reinstalled before each test. It is intentionally described as a global-fetch guard, not a universal network sandbox. fileParallelism=false reduces cross-file interference; tests using vi.unstubAllGlobals() do so in finally, and the next test reinstalls the deny stub. The explicit test confirms the guard's synthetic 503 behavior.

### Follow-up review

The code changes are committed to PR #2. Intermediate CI runs on 02b2d178e441cf96407baaef01ac939d10d606a0 and c8ec567f9f91a40713966bfe6773bf2f6b237393 failed only on stale test assertions; the assertions were corrected in later commits. The current PR #2 head 45f87d9f98c7f768ce7cb36383ae1774a0f61b04 passed both CI workflows (diagnostic 50768282668 and guardrails 50768282673), with 60/60 Worker/D1 tests and the unconditional TypeScript check successful. The earlier failed runs remain documented rather than hidden.



### Follow-up regression strengthening (2026-12-21)

The first matrix implementation had a test-design flaw: the Ed25519-only failure case used a different configured Bot ID against a fixture signature that was already synthetic/invalid for the intended identity. That did not prove that a valid HMAC can coexist with a genuinely invalid Ed25519 signature. The matrix was corrected using Telegram's published valid Ed25519 fixture and a test-only HMAC re-signing helper:

- both pass: untouched published fixture;
- HMAC only fails: valid published Ed25519 signature, deliberately wrong synthetic Bot Token;
- Ed25519 only fails: flip one signature bit, then recompute HMAC over the altered signature using the correct synthetic test Bot Token;
- both fail: tamper a signed user field while retaining both original authenticators.

The test asserts the two booleans and the Ed25519 stage for each row. The re-signing helper uses only a synthetic test token and never prints or logs key material. Both CI workflows passed on PR #2 SHA `45f87d9f98c7f768ce7cb36383ae1774a0f61b04`: diagnostic run `50768282668` and guardrails run `50768282673`. The Worker/D1 integration suite passed 60/60, and the unconditional TypeScript check, official Telegram vectors, offline credential harness, static guardrails and D1 migration validation passed.


The Ed25519 signature parser was also tightened to reject non-canonical base64url encodings (including non-zero unused trailing bits), rather than accepting multiple textual encodings for the same signature bytes. A regression test constructs such a non-canonical encoding and verifies it is classified as malformed. A separate Worker-level safe-diagnostics fixture now uses a canonical base64url string of 63 bytes to continue exercising the distinct wrong-length stage. The first CI attempt after this change exposed that stale fixture assumption; the fixture was corrected and the final exact-head CI passed.

Network guard coverage was also extended. The test module captures and invokes the deny-by-default fetch installed by Vitest `setupFiles` at module-evaluation time (before Worker test module imports), then an `afterAll` assertion invokes the guard after all per-test mocks and teardown. Per-test `beforeEach`/`afterEach` still reinstall the guard. This proves global-fetch denial at those lifecycle points, not isolation of non-fetch transports, Node native sockets, or any code that deliberately replaces the global fetch outside the guarded hooks.

## Remaining unknowns

- Whether the current Cloudflare Worker secret is the new token and belongs to Bot ID `9005472389` (secret values are intentionally inaccessible).
- Whether the live Mini App is currently launched by that same bot.
- Whether the Production Worker source matches the GitHub branch inspected here.
- Source review and a static regression test confirm that the Mini App reads Telegram.WebApp.initData and places that exact string into X-Telegram-Init-Data without decode/re-encode; actual live Telegram-to-Worker transmission remains unverified until a manual login check.
- Whether the current live Worker has the diagnostic source revision; the `worker_revision` string is source-defined metadata, not a Cloudflare deployment/version identifier.

## Safety boundary

This work stops before Production. No main merge, deployment, workflow_dispatch, Cloudflare mutation, secret/variable change, webhook change, or Production D1 operation was performed. Historical pre-guard CI had 240 outbound Telegram API attempts using only a synthetic invalid test token; current CI runs show local stubbed 503 responses from the deny-by-default fetch mock.


## Cloudflare Builds owner checklist

A separate read-only owner procedure is available in [docs/cloudflare-builds-manual-audit.md](https://github.com/neiro-promt/pet-together/blob/deployment-gate/manual-production-only/docs/cloudflare-builds-manual-audit.md). It requires independent inspection of `pet-together-api` and `pet-together-web`; no settings are inferred or copied between Workers. The checklist explicitly prohibits changing settings, invoking hooks, or starting builds/deployments. Cloudflare Dashboard/API access was not available during this review, so both Workers' current settings remain unverified.
