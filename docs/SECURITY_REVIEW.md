# Backend Security Review

This document records the current security controls and the remaining production gates. It is not a penetration-test certification.

## Controls implemented

- Mini App requests authenticate Telegram `initData` with Telegram's HMAC-SHA-256 procedure and reject future timestamps or data older than 24 hours.
- Authenticated API JSON bodies are streamed and capped at 8 KiB. Telegram webhook bodies are streamed and capped at 64 KiB.
- Telegram webhook requests require the configured `X-Telegram-Bot-Api-Secret-Token`.
- Webhook update identifiers must be non-negative safe integers.
- Group activity is accepted only from a linked active group, a known pair member, a pair with both current activity consents, and a pair whose shared pet has been created.
- Telegram service messages are ignored. Message text and captions are not persisted.
- Duplicate Telegram updates are protected by update receipts; duplicate chat/message IDs are protected by the activity-event uniqueness constraint.
- Free and Plus message caps are enforced in the D1 write path. Activity event, daily progress, pet progress, and update receipt transitions are performed in one D1 batch.
- Pair membership is unique per Telegram user. Invitations store only a SHA-256 token hash, expire after 24 hours, and can be accepted once.
- A pair can have only one pet and only one pending egg proposal. Database unique indexes backstop concurrent API requests.
- Egg species mappings remain server-side and are returned only after the pet reaches the hatch threshold.
- Plus invoice intents are bound to one pair and one payer by an opaque payload hash; pending invoice links expire after 15 minutes and only one open Plus intent is allowed per pair.
- Telegram Stars pre-checkout validates the payer, payload, XTR currency, configured amount and invoice-intent lifetime. Plus is granted only from a verified `successful_payment` update.
- Each Telegram charge ID is unique in the transaction ledger; repeated invoice payload hashes are permitted for recurring renewals.
- The payer can cancel future renewals through Telegram's subscription API; both pair members retain Plus through the paid-through expiry.
- Telegram subscription-state and refund updates are handled idempotently; refunding an older charge does not revoke a newer paid entitlement.

## Remaining production work

1. Configure Cloudflare secrets for the bot token and webhook secret. Never commit these values to Git.
2. Replace the placeholder D1 database ID, create the production D1 database, and apply migrations in order.
3. Deploy the Worker and Pages app, configure the correct API origin, and register the Telegram webhook.
4. Configure an operational rate limit for authenticated API routes and webhook traffic. No application-level rate limiter is currently configured. Cloudflare's built-in Workers Rate Limiting binding is approximate and location-local, so it should be treated as an abuse-control layer rather than a globally exact game-economy counter.
5. Add production monitoring for D1 errors, webhook failures, Telegram Bot API non-2xx responses, and unexpected 5xx responses.
6. Review CORS origins when the final Pages and Worker hostnames are known. The current wildcard origin is paired with explicit Telegram initData authentication and no cookie credentials, but should be narrowed once deployment domains are fixed.
7. Perform a production smoke test with a private test group before inviting real users.

## Explicitly not active

- Production deployment and production migrations.
- Telegram webhook registration.
- Live Telegram Stars charges, refunds, or subscription fulfillment. The invoice, webhook and cancellation code exists but is not activated against a deployed production bot.
- Any use of message contents for analytics or storage.
