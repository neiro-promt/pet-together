# Rinumi Cloudflare Worker API

This repository is a TypeScript Cloudflare Workers application. It does **not** use a Python Telegram client, MTProto user authorization, Telegram API ID/API HASH credentials, or local Telegram `.session` files. Telegram Mini App users authenticate through the signed `Telegram.WebApp.initData` query string.

## Project layout

- `src/index.ts` — API Worker, Telegram Mini App HMAC validation, Bot API calls, webhook handling and application routes.
- `src/social-room-session.ts` — Durable Object for authenticated social-room WebSocket sessions.
- `public/index.html` — static Mini App served by the separate `pet-together-web` Worker.
- `index.html` — matching root copy of the Mini App.
- `migrations/` — ordered D1 SQL migrations.
- `wrangler.toml` — API Worker, D1 and Durable Object configuration.
- `wrangler.site.toml` — static frontend Worker configuration.

## Required Worker secrets

Configure secrets in the Cloudflare dashboard or with Wrangler; never commit their values:

- `TELEGRAM_BOT_TOKEN` — token for the bot that launches this Mini App. The Worker uses it to validate Mini App initData and call the Telegram Bot API.
- `TELEGRAM_WEBHOOK_SECRET` — secret token used to authenticate incoming Telegram webhook requests.
- `ROOM_SESSION_SECRET` — at least 32 random bytes for short-lived social-room tickets and internal Durable Object authorization.
- `OWNER_TELEGRAM_ID` — optional numeric Telegram user ID for the project owner.
- `MODERATION_API_TOKEN` — optional operator credential for report triage.

The Mini App API validates the raw `Telegram.WebApp.initData` using Telegram's documented HMAC-SHA-256 procedure. It does not accept `initDataUnsafe` or a client-supplied Telegram user ID as proof of identity.

## Database and deployment

The API uses the D1 database binding `DB` configured in `wrangler.toml` (database name `pet_together_db`). Apply the numbered migrations in order before deploying code that depends on them. Deploy the API with:

```sh
npx wrangler deploy --config wrangler.toml
```

Deploy the static Mini App separately:

```sh
npx wrangler deploy --config wrangler.site.toml
```

Do not use the API configuration to deploy the static site or the site configuration to deploy the API. Do not place bot credentials in frontend assets or static-site variables.

## Tests

- `node --test tests/guardrails.test.mjs` — static and security regression checks.
- `python tests/migrations.test.py` — validates the complete SQL migration chain and schema invariants.
- `npm run test:worker` — Worker integration tests with synthetic Telegram initData, local D1 and local Durable Objects.

The tests do not authenticate a real Telegram account or contact the production bot. A passing CI run is not a substitute for a controlled end-to-end Mini App launch inside Telegram.

## Product configuration

The current API Worker configuration sets `PLUS_MONTHLY_STARS = "200"`. Payment fulfillment remains dependent on correctly configured Telegram webhook delivery and production smoke testing.
