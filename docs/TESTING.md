# Testing Pet Together

The repository has three automated test layers:

1. `node --test tests/guardrails.test.mjs` — fast source-level regression and privacy checks.
2. `python tests/migrations.test.py` — applies all SQL migrations to an in-memory SQLite database and checks schema constraints, seed data, and foreign keys.
3. `npm run test:worker` — runs the Worker inside Cloudflare's local Workers runtime with a simulated local D1 database. It signs synthetic Telegram Mini App init data and exercises pair creation, invitation acceptance, consent, two-person group linking, egg proposal/confirmation, webhook activity, duplicate-update protection, and the hatch reveal gate.

## Safety boundaries

- Integration tests use only synthetic Telegram IDs, a synthetic bot token, a synthetic webhook secret, and local Miniflare D1 storage.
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

The Worker suite uses the Cloudflare Workers Vitest integration and local D1 migration helpers. See the official [Workers Vitest integration documentation](https://developers.cloudflare.com/workers/testing/vitest-integration/) and [D1 database documentation](https://developers.cloudflare.com/d1/worker-api/d1-database/).
