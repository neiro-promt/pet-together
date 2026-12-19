# Activity, economy and Telegram Stars implementation contract

This document defines the server-side rules before the bot webhook and payment flow are enabled.

## Group activity

- Only messages from the pair's linked Telegram group count.
- Resolve a group using `pairs.telegram_chat_id`; resolve the sender using `pair_members`.
- Never store message text, captions, media, usernames, or message contents.
- Store only Telegram update/message identifiers, chat ID, sender ID, UTC event day and timestamps.
- `telegram_update_receipts.update_id` and the unique key on `activity_events(telegram_chat_id, telegram_message_id)` are independent idempotency barriers.
- Ignore service messages, bot messages, messages from users outside the pair, private chats and updates without a usable message ID.
- The bot webhook must validate Telegram's configured secret-token header before parsing or writing updates.

## Daily economy (first pet)

| Rule | Free | Plus |
|---|---:|---:|
| Counted group messages per pair/day | 1,000 | 1,500 |
| Points per 10 counted messages | 1 | 1 |
| Maximum points per day | 100 | 150 |
| First pet target | 54,000 | 54,000 |

The 540-day target means 540 active days at the Free daily maximum. It is not a calendar deadline: inactivity pauses progress without penalties. Plus reaches the same target in 360 active days at its maximum.

A pair-wide daily counter is authoritative. Never create separate quotas per participant. The counter and point award must be committed atomically with the idempotency receipt so concurrent webhook deliveries cannot exceed the cap or award points twice. Messages beyond the cap are ignored for progress.

For the second pet, the approved design note specifies a x2 point multiplier without increasing the message cap. Its separate pacing and unlock rules must be finalized before enabling it in production.

## Plus entitlement

- Plus is one entitlement on `pair_subscriptions`, shared by both members.
- The server determines active status from a verified successful Telegram Stars payment and the subscription period; never trust a client-supplied tier.
- Expiration falls back to Free without deleting points, pets, room layout or acquired items.
- The proposed test price is 200 Stars per 30-day Telegram Stars subscription and must remain configurable. Telegram currently requires a 2,592,000-second period for recurring Stars invoices. Plus is pair-wide: one member pays, both members receive the entitlement; only the paying member is charged on renewals. The payer can stop auto-renewal while both members keep Plus through the paid-through date.
- A successful charge ID is unique. Telegram may reuse the same invoice payload on recurring charges, so payload hashes are indexed but not unique across payment transaction rows. Invoice payloads must be opaque, signed or random, and bound server-side to one pair, one product and one expected amount. Store payer Telegram ID, recurring-payment flag and subscription expiry with each charge.
- Handle successful-payment updates idempotently. Persist charge IDs and transaction state before granting Plus.
- Refund processing must be idempotent and revoke only the entitlement covered by the refunded transaction, not unrelated purchases.
- Do not issue live invoices or activate real charges until the owner explicitly approves launch.

## Add-ons and collections

- Cosmetics, room décor, visual effects and seasonal collection items do not change pet stats or stage speed.
- Quest rewards and monthly Plus gifts use stable item IDs and a unique pair/month key to prevent duplicate claims.
- Gifts between the two members require explicit acceptance and must not create duplicate inventory entries.
- Seasonal availability is determined by server timestamps, not the device clock.
- Expired Plus does not remove previously acquired cosmetics.

## Required tests before deployment

1. Duplicate Telegram update ID awards zero additional progress.
2. Duplicate chat/message ID awards zero additional progress.
3. Two concurrent messages at the final daily slot never exceed the cap.
4. Two users share one daily quota and one Plus entitlement.
5. The proposer cannot confirm their own egg selection.
6. A second member can confirm once; concurrent confirmations create only one pet.
7. Invalid/expired Telegram init data is rejected.
8. Forged webhook secret is rejected.
9. Replayed successful-payment update does not extend Plus twice.
10. A repeated refund update does not mutate balances twice.
11. Inactivity never subtracts points or resets a stage.
12. Client responses never contain `species_key` before the hatch reveal endpoint is authorized.
