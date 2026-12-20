# Testing Pet Together

The repository has three automated test layers:

1. `node --test tests/guardrails.test.mjs` — fast source-level regression and privacy checks.
2. `python tests/migrations.test.py` — applies all SQL migrations to an in-memory SQLite database and checks schema constraints, seed data, foreign keys, explicit cosmetic-gift eligibility, the 34-migration chain, safe remapping of existing pets by original egg without losing progress, and both creature SVG atlases (XML validity, 60 stage/species cells, ten distinct adult silhouettes, and sprite bounds).
3. `npm run test:worker` — runs the Worker inside Cloudflare's local Workers runtime with a simulated local D1 database. It signs synthetic Telegram Mini App init data and exercises pair creation, invitation acceptance, consent, two-person group linking, egg proposal/confirmation, webhook activity, duplicate-update protection, hatch reveal, social discovery/friendship, room capacity and heartbeat, one-use signed WebSocket tickets, Durable Object upgrade routing, ticket replay rejection, immediate closure of a live socket after membership revocation, wardrobe equip/unequip, room-theme ownership, club member role management, friend-only cosmetic gift transfers (including replay, ownership, block and equipped-item rejection), cancellable seven-day friend requests, expiring/revocable party invitations, 20-per-24-hour friend/party invitation quotas, operator report triage with authentication and audit logging, owner-only room lock/kick/temporary mute controls (including live socket closure), owner-only party cancellation/ending, OWNER identity enforcement, gift Premium grants and revocation, categorized invitation creation and one-time claims, usage-cap and replay protection, pair-wide OWNER entitlements, and atomic per-user API throttling.

## Safety boundaries

- Integration tests use only synthetic Telegram IDs, a synthetic bot token, a synthetic webhook secret, a synthetic room-session signing secret, a synthetic configured OWNER Telegram ID, local Miniflare D1 storage and a local Durable Object namespace.
- The tests do not connect to a real Telegram bot, Cloudflare account, remote D1 database, or payment provider.
- No production credentials are required in GitHub Actions.
- A passing local-runtime test suite is not a production deployment check. Before launch, configure the real D1 database binding and Worker secrets, apply migrations to the intended database, deploy the Worker, register the Telegram webhook, and run a controlled end-to-end Telegram test.

## Run locally

Install dependencies and run the Worker suite:

```sh
npm install
npm run test:worker
```

Run the source and schema checks:

```sh
node --test tests/guardrails.test.mjs
python tests/migrations.test.py
```

The Worker suite uses the Cloudflare Workers Vitest integration, local D1 migration helpers and a local Durable Object binding. Plus billing tests cover pre-checkout approval, invoice locking while payment is in flight, 24-hour stale-invoice recovery, delayed successful-payment reconciliation after local invoice revocation, rejection of revoked invoices without approval, recurring renewals, payer-only cancellation, older-charge refund safety, current-charge refunds, rejection of mismatched refund data, refunded-charge replay protection, stale subscription-state replay protection, refund-before-payment ordering and repurchase after refund. The social-room tests verify the WebSocket handshake through the Worker proxy and verify that an already-open socket is closed when its membership is revoked; they do not simulate large concurrent player populations or production network conditions. See the official [Workers Vitest integration documentation](https://developers.cloudflare.com/workers/testing/vitest-integration/) and [D1 database documentation](https://developers.cloudflare.com/d1/worker-api/d1-database/).


## Six-stage server progression

The server stores all six post-hatch stages independently: baby (3,000), grown_baby (8,100), young (13,200), teen (23,400), adult (33,600), and ancient/legendary (43,800). Integration tests cover the 8,100 and 13,200 transitions; the 54,000-point cap remains unchanged. Quest rewards and Telegram activity updates must use the same thresholds.

## Creature atlas validation

The creature sprite checks parse both SVG files as XML, verify the 10-species × 6-stage row/column order, and compare adult geometry after removing palette attributes. This catches accidental palette-only variants, missing stages, malformed SVG, and out-of-cell negative path coordinates. The Mini App source checks also verify the matching species keys and six-row CSS atlas sizing.


## OWNER and free Premium tests

The owner ID is injected only into the local test Worker binding. Tests verify that non-owner Telegram IDs cannot access owner routes, direct gift grants and revocation are audited, invite codes are hashed and only redeemable once per user, usage limits and invite revocation are enforced, and OWNER grants Plus activity limits to the shared pair without a Stars payment. Production must separately set the real `OWNER_TELEGRAM_ID` Worker secret and apply migration `0034_premium_entitlements.sql`; CI never receives the production owner ID.
