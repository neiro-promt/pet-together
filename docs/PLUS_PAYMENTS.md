# Pet Together Plus — Telegram Stars billing

## Product rule

- Plus costs 200 Telegram Stars for one 30-day period.
- The entitlement belongs to the pair, not to an individual account.
- One member pays; both members receive Plus.
- Only the paying Telegram account owns the recurring billing relationship.
- The payer can cancel renewal. Both members retain Plus until Telegram's paid-through expiry.
- When the period expires, the pair falls back to Free without losing progress or inventory.

## Implemented API flow

1. An authenticated Mini App member requests `POST /api/pair/plus/invoice`.
2. The Worker verifies the pair has two members and is not closed.
3. It creates a cryptographically random opaque payload, stores only its SHA-256 hash, binds it to the pair and payer, and asks Telegram `createInvoiceLink` for an XTR recurring invoice.
4. The invoice is 200 Stars by default (configurable via `PLUS_MONTHLY_STARS`, within Telegram's 1–10,000 Stars limit) and uses Telegram's required 2,592,000-second period.
5. The Mini App opens the returned invoice using Telegram WebApp `openInvoice`.
6. Telegram sends `pre_checkout_query`. The Worker checks payload hash, payer ID, currency, amount and pending-intent expiry, persists `precheckout_approved_at`, then answers the query.
7. Only `successful_payment` grants Plus. The Worker verifies the server-side invoice intent, records the unique charge ID, stores the payer and paid-through expiry, and activates the pair entitlement in a D1 batch. A delayed paid webhook is still reconciled if the Mini App locally revoked the invoice after Telegram had already approved pre-checkout.
8. Recurring payments use the same invoice payload but create a new transaction row for each unique Telegram charge ID.
9. Telegram subscription-state updates keep the auto-renew flag in sync. Refund updates mark the charge refunded and revoke Plus only when that charge is the current entitlement charge.

## Invoice safety

- An invoice payload is never trusted by itself; its hash must match a server-side intent.
- The intent is bound to the exact payer, pair, amount and XTR currency.
- Unpaid invoice intents expire after 15 minutes.
- Pre-checkout approval is persisted before answering Telegram. A locally revoked intent can be fulfilled only if that approval marker exists; a revoked invoice that never passed pre-checkout cannot grant Plus.
- An approved invoice remains pair-locked until Telegram resolves it. The Mini App cannot revoke it or create a replacement while payment is in flight, preventing two simultaneous invoices from charging the same pair.
- If Telegram never reports an outcome, an approved pending invoice is released after a 24-hour recovery window; expired paid subscriptions are also cleaned up when the payer requests a new invoice.
- Refunding an older charge does not revoke a newer paid entitlement. Refunding the current entitlement revokes Plus and releases its invoice intent.
- Only one pending or active recurring Plus invoice intent is allowed per pair.
- A new invoice cannot be created while the pair already has an unexpired Plus entitlement.
- Replayed charge IDs do not create a second transaction or extend access.
- A replayed successful-payment update for an already-refunded charge is acknowledged without restoring Plus. Refund notifications are matched against the stored payer (when present), XTR amount and invoice payload hash. If a refund arrives before its successful-payment webhook, a server-verified refund tombstone reserves the charge ID so the delayed payment cannot grant Plus.
- A Telegram `active` subscription-state update cannot restore a refunded entitlement unless a paid transaction and an unexpired active pair subscription still exist.
- The first charge ID remains the cancellation root for renewals using the same invoice payload; a new invoice payload starts a new root charge.
- A partner cannot cancel the payer's Telegram renewal.
- API access still requires validated Telegram Mini App initData; webhook updates require the configured Telegram secret header.

## API endpoints

- `POST /api/pair/plus/invoice` — create a recurring invoice link for the current member.
- `POST /api/pair/plus/cancel` — payer-only cancellation of future renewal.
- `GET /api/pair/progress` — returns pair-wide Plus status, expiry, payer flag and auto-renew state.

## Launch gates still outstanding

- Production Cloudflare Worker and D1 database are not deployed.
- All migration files 0001–0028 must be applied to the production D1 database in order.
- Telegram bot token and webhook secret must be configured as Cloudflare secrets.
- The webhook must be registered with Telegram and include payment/subscription updates.
- Cloudflare Pages must be configured to call the deployed Worker origin.
- End-to-end test payments must be run in Telegram's test environment before any live billing.
- Refund and renewal behaviour must be smoke-tested against actual Telegram updates.
- Do not enable live invoices until the owner explicitly approves launch.

## Telegram requirements

Telegram Stars digital goods use currency `XTR`. Recurring Stars invoices are created with `createInvoiceLink` and `subscription_period: 2592000`. Telegram requires a response to `pre_checkout_query` within 10 seconds. A successful payment update, not pre-checkout approval, is the source of truth for granting the entitlement.
