# Telegram group activity webhook

## Implemented endpoint

The Worker accepts Telegram updates at:

`POST /telegram/webhook`

It validates the `X-Telegram-Bot-Api-Secret-Token` header against the Worker secret `TELEGRAM_WEBHOOK_SECRET`. Do not put this value in frontend code or commit it to Git.

## What the handler counts

- Only regular messages in a linked, active pair group.
- The sender must already be a member of that pair.
- Bot messages and unlinked messages are ignored.
- Message bodies are never read or stored.
- Only IDs, sender/chat identifiers, UTC day and timestamps are persisted.
- The first 1,000 valid messages/day count for Free; 1,500 for an active Plus pair.
- Every 10 counted messages award one point.
- The pair shares one daily cap.
- Duplicate Telegram update IDs and duplicate chat/message IDs cannot award progress twice.
- Points are added to the pet only when a new counted event reaches each tenth-message boundary.

## Required database setup

Apply migrations in order, including 0001 through 0005. Seed the egg/catalog migration as part of the same sequence.

A pair must exist in `pairs` with `status = 'active'` and its actual Telegram group ID in `telegram_chat_id`. Both Telegram user IDs must be present in `pair_members`. The current project does not yet include the onboarding flow that creates and links these records; do not manually expose a public endpoint to set them.

## Telegram bot configuration

1. Create/configure the bot using BotFather.
2. Add the bot to the intended private group.
3. Configure group privacy so the bot can receive ordinary group messages. Telegram's privacy mode may need to be disabled, or the bot must be granted administrator access. Use only a group where both participants understand the bot's role.
4. Configure the webhook URL as `https://<worker-host>/telegram/webhook` and set Telegram's `secret_token` to a newly generated random value.
5. Store that same value as the Worker secret `TELEGRAM_WEBHOOK_SECRET`.
6. Store the bot token as the Worker secret `TELEGRAM_BOT_TOKEN`; never commit either secret.
7. Test with a private test group and inspect only aggregate counters.

## Important deployment gates

- This code is committed but not deployed.
- No live bot webhook has been registered.
- No user messages are being collected by this repository yet.
- Do not use a production group until the privacy notice and consent/onboarding screen exist.
- The webhook currently awards progress to an already-created pet. Pair creation, invitation/acceptance, and the complete onboarding flow remain to be implemented.
- The current schema supports one active pet per pair. The second-pet unlock and its x2 progression need a dedicated migration and product decision before implementation.
- Plus is read from the server-side subscription record. Real Telegram Stars invoices and payment callbacks are not enabled.
