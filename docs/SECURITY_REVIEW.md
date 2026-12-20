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
- Plus invoice intents are bound to one pair and one payer by an opaque payload hash; pending invoice links expire after 15 minutes, approved checkouts remain pair-locked until Telegram resolves them, and stale unresolved approvals are released after a 24-hour recovery window.
- Telegram Stars pre-checkout validates the payer, payload, XTR currency, configured amount and invoice-intent lifetime. Plus is granted only from a verified `successful_payment` update.
- Each Telegram charge ID is unique in the transaction ledger; repeated invoice payload hashes are permitted for recurring renewals.
- The payer can cancel future renewals through Telegram's subscription API; both pair members retain Plus through the paid-through expiry.
- Telegram subscription-state and refund updates are handled idempotently; refunds are matched to the stored invoice payload and amount, an older charge cannot revoke a newer entitlement, and replaying a refunded successful-payment update cannot restore Plus. Stale `active` subscription-state updates also cannot revive a refunded or expired entitlement. A refund tombstone is recorded even when the refund webhook arrives before the successful-payment webhook, closing the out-of-order delivery race.
- Social pet identities are pair-owned; profile visibility is enforced by discovery and friend-request routes.
- Friendship acceptance creates reciprocal unique edges; room membership and action states are constrained by D1 and allow-listed values.
- Social room presence expires after a short heartbeat window; room snapshots expose no Telegram IDs or pre-hatch species.
- Premium-only private rooms, parties and club creation check the active pair subscription in D1.
- Federation uses owner-approved short-lived authorization codes, exact registered redirect URI matching, client-secret hash verification, hashed 30-day bearer tokens, a narrow profile-read scope and owner token revocation.

- Social room WebSocket upgrades are proxied only through the Worker route. The Worker verifies HMAC-signed 60-second tickets and consumes a nonce from the D1 ledger; tickets are bound to room + pet and are single-use.
- The room Durable Object verifies the signature again and re-checks live room membership, pair ownership and open-room status immediately before accepting a WebSocket. It stores participant identity in hibernation-safe attachments, caps frames at 1 KiB, allow-lists actions/emotes, validates movement bounds, limits each pet to two simultaneous sockets, and applies a 12-message/5-second quota shared across that pet's sockets within the same room. It also revalidates membership before broadcasts and uses a 30-second alarm to close revoked sockets in quiet rooms.
- Social room joins use a conditional D1 INSERT with an active-occupant capacity check, avoiding a count-then-insert race. Room presence is refreshed by an authenticated heartbeat.

## Remaining production work

1. Configure Cloudflare secrets for the bot token, webhook secret, `ROOM_SESSION_SECRET` (at least 32 random bytes), and `MODERATION_API_TOKEN` (at least 32 random bytes) if operator report triage is to be enabled. Never commit these values to Git.
2. Replace the placeholder D1 database ID, create the production D1 database, and apply migrations in order.
3. Deploy the Worker and Pages app, configure the correct API origin, and register the Telegram webhook.
4. Extend rate limiting to unauthenticated webhook and federation endpoints, and consider Cloudflare edge-level controls as a second layer. Authenticated Mini App routes already have D1-backed per-user limits (120 reads and 60 writes per fixed minute); this is abuse control, not a globally exact economy counter.
5. Add production monitoring for D1 errors, webhook failures, Telegram Bot API non-2xx responses, and unexpected 5xx responses.
6. Review CORS origins when the final Pages and Worker hostnames are known. The current wildcard origin is paired with explicit Telegram initData authentication and no cookie credentials, but should be narrowed once deployment domains are fixed.
7. Perform a production smoke test with a private test group before inviting real users.
8. Before enabling broad social discovery, build a user-facing operator moderation console and add stronger friendship abuse prevention plus additional party/club moderation workflows. The authenticated operator report-triage API, room host lock/kick/temporary mute controls, party owner cancellation/ending, expiring/cancellable invitations, player block/mute and report submission (five per day) are implemented; their deployment and live operational procedures remain outstanding.
9. Load-test and smoke-test the implemented Cloudflare Durable Object room coordinators, hibernatable WebSockets, one-use signed tickets, movement validation, heartbeat and reconnect snapshots.
10. Complete third-party developer registration/onboarding and partner security review. Federation app records are operator-provisioned; only profile-read scope is currently implemented.

## Explicitly not active

- Production deployment and production migrations.
- Durable Object/WebSocket real-time room source code is implemented but not deployed; `ROOM_SESSION_SECRET` is not configured.
- Third-party app self-service registration and production partner federation.
- Telegram webhook registration.
- Live Telegram Stars charges, refunds, or subscription fulfillment. The invoice, webhook and cancellation code exists but is not activated against a deployed production bot.
- Any use of message contents for analytics or storage.


- Pet-to-pet gifts are limited to explicitly giftable cosmetic catalog items and accepted friends. Transfers reject blocked pairs, unowned/equipped items and duplicate recipient ownership; the D1 ledger and inventory move are committed in one batch with sender-scoped idempotency. The first release does not transfer currency, points, room decor or equipped items. Add abuse monitoring and recipient-facing gift notifications before broad production rollout.


## Egg confirmation race hardening

The second participant's egg confirmation now inserts the pet first from a guarded pending selection and only then marks that selection confirmed if the exact inserted pet exists. The two writes are batched atomically, and both affected-row counts are checked explicitly. A no-op SQL statement does not itself roll back a D1 batch, so the handler does not assume that batch success means every conditional write changed a row. A concurrent duplicate-confirmation integration test asserts one pet and one confirmed selection.


## Atomic abuse-report quota

The five-reports-per-rolling-24-hour limit is enforced by a single conditional `INSERT ... SELECT` statement. It does not rely on a separate count-then-insert sequence, which could be exceeded by concurrent requests. Worker integration coverage submits six reports concurrently after four existing reports and asserts that exactly one succeeds.


## Room emote cooldown

Room emotes are limited to one per pet per room per second. The cooldown is enforced by a conditional event insert inside a D1 batch, rather than a separate read-before-write check, so concurrent taps cannot bypass it. Presence state is updated only when that event insert succeeds. Worker integration coverage verifies the immediate second action receives HTTP 429.


## Block action room semantics and join race

Blocking a pet now removes only the blocked pet from rooms shared with the blocker; it does not unexpectedly eject the player who initiated the block from unrelated rooms. Room join repeats the two-way block check inside the conditional membership INSERT, closing the race between the preliminary user-friendly check and the write. The integration test verifies the blocker remains in the shared room while the blocked pet is removed.


## Social invitation lifecycle

Friend requests expire after seven days. The sender can cancel a pending request; expired requests are lazily marked cancelled when either participant opens the friend list or when a new request is sent. Expired requests cannot be accepted.

Party invitations expire seven days after the scheduled start (and never sooner than 24 hours after issue). The party owner can revoke a pending invitation. Expired invitations are lazily marked revoked when either side opens the invitation list; expired or revoked invitations cannot be accepted. RSVP uses a guarded D1 batch: the invitation is marked accepted only while it is still pending, unexpired, the party and room remain open, capacity is available, and no block exists; room membership is inserted in the same transaction.

## Private room invitation revocation

Private room owners can rotate the room invite code through the authenticated room invite-rotation endpoint. Rotation replaces the previous unique code immediately; a former code can no longer join the room. Only the owning pet can rotate an open private room's code. Integration coverage verifies old-code rejection, new-code acceptance, and non-owner denial.


## Live room socket revocation

Durable Object room sessions re-check D1 membership before every broadcast and close sockets whose membership was removed or whose room is no longer open. A 30-second alarm also sweeps quiet rooms, so block/leave/room-close revocation does not depend on the disconnected player sending another message. Incoming messages independently re-check membership before processing.

## Authenticated API rate limits

All authenticated `/api/*` Mini App requests are counted atomically in per-user fixed-minute D1 buckets: 120 GET requests and 60 non-GET requests per minute. Over-limit requests return HTTP 429 with a `Retry-After` header. Read and write buckets are independent. This is an application abuse-control layer, not a global rate limit for unauthenticated webhook/federation routes or for each Telegram user across multiple accounts.

## Private room invite-code visibility

The current private-room invite code is returned in the authenticated room list only to the room owner. Other members can use their existing membership but cannot retrieve or redistribute the owner's invitation code through the room-list API. The Mini App hides invite-code controls when no code is returned; the owner can still rotate the code to revoke a leaked invitation.


## Invitation anti-spam quotas

Friend requests and party invitations are separately limited to 20 per pet per rolling 24 hours. Counts include all statuses, preventing cancellation/revocation from resetting the allowance. Each limit is part of the conditional INSERT statement, so parallel requests cannot exceed it.

## Operator-only report triage

Report review routes are separated from Telegram-authenticated player APIs and require a configured `MODERATION_API_TOKEN` Bearer secret of at least 32 characters. Missing configuration fails closed with 503; invalid credentials receive 401. Operators can filter the queue and transition reports among open/reviewing/resolved/dismissed with a mandatory note. Every transition is recorded in `social_moderation_audit`. The API does not expose a public moderation dashboard, and the secret must be stored as a Worker secret rather than committed to source.


## Room and party host controls

Room moderation is owner-only. Lock state is enforced by the join and WebSocket ticket routes; active guests are not disconnected merely because a room is locked. Kick removes the membership and asks the Durable Object to close matching live sockets using the internal room-session secret. Temporary mute state is stored in D1 with an expiry, and the Durable Object checks it before accepting state-changing movement/action/emote events. Party cancel/end is owner-only and revokes pending invitations, closes the party room and removes room memberships. The internal Durable Object moderation path is protected by the same 32+ character room-session secret and is not a public player API.


## OWNER and gift Premium controls

- OWNER is resolved only from the server-side `OWNER_TELEGRAM_ID` Worker secret. On authenticated requests, the Worker persists that exact configured ID in `project_owners`; OWNER checks require both the configured ID and the stored row. A database role or client-supplied value cannot independently grant OWNER.
- Gift Premium is stored per Telegram user with optional expiry and revocation timestamps. Pair-level access is resolved from the active paid pair subscription, an OWNER member, or an active gift held by either pair member.
- Invitation codes are generated from cryptographically random bytes. Only a SHA-256 hash is persisted; the raw code is returned at creation time only. Invitation claims have a unique invite/user key and a conditional capacity check. A database trigger increments the use counter when a claim row is inserted.
- Claim, grant, revoke, invite creation and invite revocation actions are recorded in `premium_audit_log`.
- Gift/OWNER entitlements do not mutate Telegram Stars transaction rows, payer IDs, recurring charge IDs, or subscription state. Existing payment and refund processing remains separate and can continue to provide PAID PREMIUM if a gift expires or is revoked.
- Remaining production gates: set `OWNER_TELEGRAM_ID`, optionally set `TELEGRAM_BOT_USERNAME` for deep links, apply migration 0034, deploy Worker and Mini App. CI coverage does not replace a production security review or end-to-end Telegram validation.
