# Telegram group activity webhook

## Implemented endpoint

The Worker accepts Telegram updates at:

`POST /telegram/webhook`

It validates the `X-Telegram-Bot-Api-Secret-Token` header against the Worker secret `TELEGRAM_WEBHOOK_SECRET`. Do not put this value in frontend code or commit it to Git.

## What the handler counts

- Only regular messages in a linked, active pair group.
- The sender must already be a member of that pair.
- Bot messages and unlinked messages are ignored.
- Ordinary message text and media content are not persisted. The handler inspects text only to recognize the `/link` command.
- Only IDs, sender/chat identifiers, UTC day and timestamps are persisted.
- The first 1,000 valid messages/day count for Free; 1,500 for an active Plus pair.
- Every 10 counted messages award one point.
- The pair shares one daily cap.
- Duplicate Telegram update IDs and duplicate chat/message IDs cannot award progress twice.
- Points are added to the pet only when a new counted event reaches each tenth-message boundary.

## Required database setup

Apply all D1 migrations `0001` through `0034` in order. The production D1 database has been checked by the project owner and reports the latest migration `0034_premium_entitlements.sql`. Migration `0019` adds the one-use nonce ledger for social-room WebSocket tickets; `0026` switches hidden egg mappings to the approved ten-creature roster while preserving existing pet progress; `0027` records Telegram pre-checkout approval so delayed paid webhooks can be reconciled safely; `0028` prevents replacement invoices while an approved payment is unresolved and releases stale approvals after a 24-hour recovery window.

The Worker includes pair creation, one-time invite acceptance, versioned consent, and a two-person group-link handshake. After both members join and each has accepted `activity-v1` consent, both must send `/link` in the same group. The Worker then links the group and marks the pair active. Do not manually expose a public endpoint to set `telegram_chat_id`.

## Telegram bot configuration

1. Create/configure the bot using BotFather.
2. Add the bot to the intended private group.
3. Configure group privacy so the bot can receive ordinary group messages. Telegram's privacy mode may need to be disabled, or the bot must be granted administrator access. Use only a group where both participants understand the bot's role.
4. Configure the webhook URL as `https://<worker-host>/telegram/webhook` and set Telegram's `secret_token` to a newly generated random value.
5. Store that same value as the Worker secret `TELEGRAM_WEBHOOK_SECRET`.
6. Store the bot token as the Worker secret `TELEGRAM_BOT_TOKEN`; never commit either secret.
7. Generate at least 32 cryptographically random bytes and store them as `ROOM_SESSION_SECRET`. The Worker signs 60-second social-room tickets with this secret; the Durable Object verifies them before accepting a WebSocket. Realtime room sessions intentionally return `realtime_not_configured` until this secret is present.
7. Test with a private test group and inspect only aggregate counters.

## Current deployment status (2026-12-20)

- The Worker is deployed at `https://pet-together-api.yar-kry888.workers.dev` and its public `/health` endpoint has returned `ok: true` in a browser check.
- Production D1 migrations have been confirmed through `0034_premium_entitlements.sql`.
- The Worker secrets have been added by the project owner. Secret values must never be copied into Git or chat.
- The live Telegram webhook has **not yet been registered or verified**. Until that is done, do not assume the bot is receiving updates or counting activity.
- No user messages should be collected before the user-facing privacy notice and consent flow are reviewed and tested.
- Do not use a production group until the privacy notice and consent/onboarding screen exist. The consent API is not a substitute for a clear user-facing explanation.
- Pair creation, invite acceptance, consent recording, and group-link confirmation routes have a Mini App onboarding UI. The deployment and migrations are in place, but the live Telegram webhook and end-to-end onboarding flow still require verification.
- The current schema supports one active pet per pair. The second-pet unlock and its x2 progression need a dedicated migration and product decision before implementation.
- Social room WebSockets use the `SOCIAL_ROOMS` Durable Object namespace declared in `wrangler.toml`. Deploy the Worker with the Durable Object migration and configure `ROOM_SESSION_SECRET` before testing realtime rooms.
- Plus is read from the server-side subscription record. Real Telegram Stars invoices and payment callbacks are not enabled.
