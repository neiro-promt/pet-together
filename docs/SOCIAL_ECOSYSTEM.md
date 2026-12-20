# Pet Together — social ecosystem architecture

## Product model

The social identity belongs to the **pet**, not to an individual Telegram account. Today one pet is shared by a pair, so that pair owns one social pet identity. Friends, rooms, parties and clubs refer to the stable internal `pet_id`; Telegram user IDs are never exposed in public social responses.

The social system is a separate layer from the private pair/group activity loop. Group messages are not copied into social rooms and are never exposed to other players.

## Player journeys

1. **First visit:** after a pair's pet is created, the API provisions a social profile with a public handle. The owner can change the display name. Public profile discovery is opt-in via visibility: public, friends-only or private.
2. **Find a friend:** search a public handle, send a pet-to-pet request, accept or decline an incoming request. Accepted friendship is stored in both directions.
3. **Visit a room:** browse public rooms, join a public room or use an invite code for a private room. The room snapshot lists active pet sprites, display names, current stage and a limited action state.
4. **Room actions:** wave, dance, sit, sleep, play or cheer. Actions are persisted as small typed events; no arbitrary user-supplied executable content is accepted.
5. **Create a party:** a Plus pair creates a themed private room and scheduled party. Invitees enter using the room invite code.
6. **Create a club:** Plus users can create a public community. Club membership moderation and posts are a later delivery phase.

## Current API implemented

All Mini App routes require valid Telegram Mini App `initData` and an existing pair membership. A pet must already exist.

| Route | Method | Purpose |
|---|---|---|
| `/api/social/profile` | GET/PATCH | Read and update pet display name, bio, visibility |
| `/api/social/discover?q=` | GET | Search public handles |
| `/api/social/friends` | GET | List friends and incoming/outgoing requests |
| `/api/social/friends/request` | POST | Send a seven-day pet-to-pet friend request |
| `/api/social/friends/cancel` | POST | Sender cancels a pending friend request |
| `/api/social/friends/respond` | POST | Accept/decline incoming request |
| `/api/social/rooms` | GET/POST | Browse public rooms and create rooms |
| `/api/social/rooms/join` | POST | Join public room or invite-code room |
| `/api/social/rooms/session` | POST | Issue a one-use, room-scoped 60-second WebSocket ticket |
| `/api/social/rooms/live` | WebSocket | Live room presence, movement, action and emote fan-out |
| `/api/social/rooms/heartbeat` | POST | Refresh room presence while the Mini App is active |
| `/api/social/rooms/leave` | POST | Leave room |
| `/api/social/rooms/action` | POST | Set an allow-listed emote/action |
| `/api/social/rooms/{id}` | GET | Read room snapshot, occupants and recent events |
| `/api/social/parties` | GET/POST | List and create Premium parties |
| `/api/social/party-invitations` | GET | Read incoming and outgoing party invitations |
| `/api/social/parties/invite` | POST | Invite an existing unblocked friend to an owned party; invitations expire seven days after the scheduled start |
| `/api/social/parties/revoke` | POST | Party owner revokes a pending invitation |
| `/api/social/parties/respond` | POST | Accept (joining the party room) or decline an invitation |
| `/api/social/clubs` | GET/POST | List public clubs and create a Premium club |
| `/api/social/clubs/join` | POST | Join a public club |
| `/api/social/clubs/leave` | POST | Leave a club unless you are its owner |
| `/api/social/clubs/members?club_id=` | GET | List members and roles for club members |
| `/api/social/clubs/moderate` | POST | Owner manages roles; owner/moderator can remove permitted members |
| `/api/social/safety/blocks` | GET | List pets blocked by the current pet |
| `/api/social/safety/block` and `/unblock` | POST | Block/unblock a pet; blocking removes reciprocal friendship and pending requests |
| `/api/social/safety/mutes` | GET | List muted pets |
| `/api/social/safety/mute` and `/unmute` | POST | Hide/show a pet in the local friends list |
| `/api/social/safety/report` | POST | Submit a bounded abuse report for a pet or room |
| `/api/federation/authorize` | POST | Owner-approved one-time code for a registered app |
| `/api/federation/token` | POST | Exchange code with client credentials |
| `/api/federation/pet` | GET | Read only the granted pet profile scope |
| `/api/federation/revoke` | POST | Revoke this pet's app tokens |

Friend online status is an activity indicator derived from the social profile's `updated_at` timestamp and refreshed by the Mini App while open. Room membership uses a 90-second heartbeat window, refreshed by an authenticated 30-second Mini App heartbeat while a player is connected. Room capacity is enforced inside the membership INSERT statement to avoid overbooking races. Realtime room sessions are now implemented in source with one Cloudflare Durable Object per social room and the WebSocket Hibernation API. Movement, allow-listed actions and emotes are broadcast live; the Mini App reconnects with a fresh ticket and redraws a server snapshot. This is realtime social presence and avatar movement, not a full authoritative physics/game simulation.

## Premium rules and Telegram Stars

The existing pair-wide **Plus subscription is the single Premium entitlement**. It remains 200 Telegram Stars per 30 days; this does not create a second subscription or charge. One pair member pays and both shared-pet owners receive the entitlement.

- Free: public profile, public discovery, friend requests, view/join public rooms, basic room actions, one public room.
- Plus: create private rooms, up to five owned rooms, themed parties, clubs and larger room capacity.
- A server-side D1 entitlement check gates private-room, party and club creation. The client cannot grant Premium.
- The current Plus invoice, pre-checkout and successful-payment handlers remain the only path to activation. The social endpoints do not trust a client-supplied Premium flag.
- Exclusive furniture, emotes and accessory SKUs still need catalogue and Stars purchase/fulfillment work. They are not granted by this phase.

## D1 data model

Migration `0016_social_ecosystem.sql` adds:

- `social_pet_profiles`: one stable public handle, name, bio and visibility per pet.
- `social_friend_requests` and `social_friendships`: request state and reciprocal friendship edges. Migration `0022_friendship_progress.sql` adds shared-minute counters; each five-minute interval of verified simultaneous room presence advances both reciprocal edges, with levels capped at 10.
- `social_rooms`, `social_room_members`, `social_room_events`: room settings, expiring presence and allow-listed typed actions.
- `social_parties`: party theme, room, schedule and lifecycle.
- `social_party_invitations`: owner-issued, friend-only invitations with pending/accepted/declined/revoked states, seven-day post-start expiry, sender revocation, unique pending invite per party and guest, inbox/outbox indexes, and guarded atomic RSVP room entry. Friend requests also expire after seven days and can be cancelled by their sender.
- `social_clubs`, `social_club_members`: community identity and membership roles.
- `federation_apps`, `federation_authorization_codes`, `federation_access_tokens`: opt-in external bot authorization foundation.

Foreign keys, unique handles, unique pet-room membership, bounded room capacity and allow-listed state values are enforced in SQLite.


Migration `0020_social_safety_controls.sql` adds player-to-player blocks, local mutes, and a bounded report queue with category/status constraints. Blocking removes reciprocal friendship edges and pending friend requests, hides both profiles from discovery/friend lists, removes both pets from rooms they currently share, and prevents new friend requests or room entry while blocked. Live sockets re-check membership before each broadcast and incoming message, and a 30-second Durable Object alarm sweeps quiet rooms so revoked members are disconnected even when no new room event occurs. Reports are limited to five per reporter per rolling 24-hour window. Mute is a local presentation preference and does not notify the muted player. Operator-facing report triage is not yet implemented.

## Live room authorization and API throttling

Room WebSocket sessions use a short-lived, one-use signed ticket and re-check current D1 membership before accepting the upgrade. Once connected, each incoming message and every broadcast re-validates membership and room status; revoked sockets are closed. A 30-second Durable Object alarm sweeps quiet rooms to ensure blocks, room leaves and room closure are reflected without waiting for another player event.

Authenticated Mini App `/api/*` requests are protected by atomic per-user D1 fixed-minute buckets: 120 reads and 60 writes per minute. Exceeding either limit returns HTTP 429 with a `Retry-After` header. This is separate from the per-room WebSocket message quota.

## Cross-bot federation — target protocol

A bot from another developer is **not** trusted with direct database access and cannot query our Telegram bot's initData. The federation protocol is OAuth-style, user-authorized and scoped:

1. Developer registers an application and provides a verified HTTPS redirect URI. We issue a client ID and store only a hash of the client secret.
2. The external bot sends the user to our official Pet Together connect page.
3. The player opens that page in our own Telegram Mini App, authenticates with our bot's signed initData, selects the pet, reviews the requesting app and explicitly approves scopes.
4. We issue a one-time random authorization code bound to app + pet + scopes, with a short expiry. Only the SHA-256 hash is stored.
5. The external backend exchanges the code over HTTPS using its client credentials. We verify redirect URI, secret hash, expiry and single-use state, then issue a short-lived access token. Store only its hash.
6. API calls use bearer tokens and scopes such as `pet.profile.read`, `pet.presence.read`, `social.invite.create`. Tokens can be revoked by the player.
7. Only allow-listed profile fields are returned. No Telegram user IDs, pair chat IDs, message history, private pair progress or hidden pre-hatch species are disclosed.

**Important:** this migration establishes the federation data model only. An initial OAuth-style exchange is now implemented in source: `/api/federation/authorize` requires signed Mini App auth and an explicit `approve: true`; `/api/federation/token` verifies the app secret, exact redirect URI and single-use five-minute code; `/api/federation/pet` returns only the approved profile scope; `/api/federation/revoke` lets the owner revoke app tokens. App registration is still operator-provisioned in D1, and developer onboarding, consent screens, additional scopes, webhook delivery and production partner testing remain outstanding. Cross-bot federation is not live until deployment and partner validation.

## Real-time architecture

Use Cloudflare Durable Objects as room coordinators, one object per room (or a shard for very large events), with WebSocket Hibernation API:

- D1 remains durable source of truth for room config, memberships, friendship, event history and entitlement.
- Durable Object owns connected sockets, transient positions, animation state and room event fan-out.
- Client connects with a short-lived, room-scoped ticket issued by the Worker after membership/visibility checks. Never put Telegram initData or long-lived federation tokens in a room URL.
- Server validates every action, clamps movement to room bounds, rate-limits actions and broadcasts normalized events.
- On reconnect, client receives a snapshot plus events since its last sequence number. Stale presence expires automatically.
- Persist important actions, not every animation frame. Coalesce movement and keep ephemeral coordinates in the Durable Object.
- Use Workers Rate Limiting for coarse abuse controls and a Durable Object per-room limiter for exact room action quotas.

Implemented in source: `src/social-room-session.ts` exports `SocialRoomSession`, bound as `SOCIAL_ROOMS` in `wrangler.toml`. The Worker issues HMAC-signed 60-second tickets bound to room + pet + nonce. A D1 nonce ledger makes each ticket single-use before the Worker proxies the upgrade to the room Durable Object. The Durable Object verifies the signature again, accepts hibernatable WebSockets, stores per-connection participant state with `serializeAttachment`, and broadcasts snapshots/presence/movement/actions/emotes. Messages are capped at 1 KiB, actions/emotes are allow-listed, movement is clamped to the room bounds and each pet is limited to two simultaneous sockets and 12 messages per five-second window shared across its connections. The client refreshes the D1 presence heartbeat every 30 seconds, supports reconnect with a newly issued ticket, and lets the player move the pet by tapping the room stage. This is now a working source implementation; production still requires the `ROOM_SESSION_SECRET` Worker secret, deployment, mobile Telegram testing and load testing.

## Security and privacy

- Authenticate first-party endpoints with signed Telegram Mini App initData; check pair membership and pet ownership server-side.
- Never accept pet ownership, friendship, room role or Premium status from request bodies.
- Use opaque random invite codes; production hardening should store invite-code hashes and support revocation/expiry.
- Public discovery returns only public profiles. Friends-only profiles are not discoverable; private profiles cannot receive requests.
- Before hatch, species remains hidden in profile, friends and room snapshots.
- Room action vocabulary is allow-listed. Limit payload sizes and apply per-pet rate limits before public launch.
- Add abuse reporting, blocking, mute, room host moderation, age-appropriate safety rules and audit trails before opening public discovery widely.
- Third-party integrations require explicit owner consent, scopes, token expiry and revocation. Never share raw Telegram identifiers.

## Delivery plan

### Phase 1 — implemented in source
Social profile, public discovery, friend requests/acceptance, public/private room REST flows, presence heartbeat, emote events, Premium-gated private rooms, themed party records, club creation/listing, D1 schema and initial Mini App social hub.

### Phase 2 — next
Automated Worker/D1 integration tests for all social endpoints; abuse rate limits; block/report/mute; room ownership controls; invite expiry and revocation; party invite management; club join/moderation; friendship-level progression based on verified room co-presence.

### Phase 3 — realtime multiplayer
Implemented in source: Durable Object room coordinator, signed one-use WebSocket ticket exchange, movement and animation events, reconnect snapshots, rate limits and atomic capacity checks. Remaining: mobile Telegram smoke tests, load testing, production monitoring and richer movement/animation interpolation.

### Phase 4 — cross-bot federation
Developer app registration, consent screen, authorization-code exchange, scoped tokens, revocation, partner sandbox and signed webhook/event delivery.

### Phase 5 — monetized social cosmetics
Premium room themes, furniture, emotes and accessory catalogue; Telegram Stars invoices; idempotent fulfillment from verified `successful_payment`; refund and ownership ledger.

## Launch status

Migration `0021_social_party_invitations.sql` adds explicit friend invitations and RSVP flow for parties. Party owners can invite accepted friends; invitees can accept and enter the private party room in one guarded D1 batch, or decline. Pending invitations are unique per party/guest and exposed in the Mini App inbox.

The source code and migrations are in GitHub only. The Worker, D1 database, Telegram webhook and Pages app are not deployed. Migrations 0016–0030 have not been applied to production. The WebSocket/Durable Object source is implemented but not deployed; the room-session secret is not configured. External bot federation is not live. Do not collect production bot secrets or enable real payments until the owner explicitly approves deployment.


## Club moderation

Club membership roles are enforced server-side. Owners can promote members to moderator, demote moderators to member, and remove non-owner members. Moderators can remove regular members only; they cannot change roles, remove other moderators, or affect the owner. Club member lists are visible only to current members. The owner role is protected from API moderation actions.


## Pet-to-pet cosmetic gifts

Migration `0024_social_pet_gifts.sql` adds explicit catalog giftability and an immutable transfer ledger. The API exposes:

- `GET /api/social/gifts` — the authenticated pet's latest sent and received gifts.
- `POST /api/social/gifts` — transfers one owned cosmetic item to an accepted friend. Body: `recipient_pet_id`, `item_id`, and a caller-generated `idempotency_key`.

Only catalog entries marked `giftable = 1` in the accessory, effect, skin, or seasonal categories can be transferred. Room decor is excluded. Sender and recipient must be distinct pets in distinct pairs with an accepted friendship; either-direction blocks prevent transfers. The sender must own the item, it must not be equipped, and the recipient must not already own the unique item. Transfers move the item between pair inventories (the inventory remains shared by the recipient's pair). The ledger, sender inventory removal, and recipient inventory credit execute in one D1 batch. Replaying the same idempotency key and payload returns the original gift; reusing the key for a different payload is rejected.

The first version deliberately transfers only unique cosmetic catalog items, not currency, points, progress, room placement, or equipped items. The Mini App presents a separate sender confirmation step before committing a gift. Recipient accept/reject, gift moderation, and production abuse monitoring remain launch follow-ups.


## Abuse report quota concurrency

The per-pet limit of five reports per rolling 24-hour window is enforced atomically in the report insert statement. Concurrent requests cannot all pass a stale pre-insert count and exceed the quota; requests after the fifth accepted report receive HTTP 429.


## Room action pacing

To keep shared room feeds responsive and prevent event spam, each pet can publish at most one emote/action event per room per second. The write-side conditional insert enforces the cooldown atomically; rejected rapid repeats receive HTTP 429 and do not change the pet's presence state.


## Blocked-player room access

When a player blocks another pet, only the blocked pet is removed from rooms currently shared with the blocker. The blocker stays in those rooms and keeps their other room memberships. Room joining also enforces the two-way block condition in the write statement itself, so a concurrent block cannot slip between a separate pre-check and membership insert.


## Invitation expiry, cancellation and revocation

Friend requests expire seven days after creation. Senders can cancel pending requests through `POST /api/social/friends/cancel`; expired requests are lazily closed and cannot be accepted. Party invitations expire seven days after the scheduled party start, with a minimum 24-hour validity window after issue. Party owners can revoke pending invitations through `POST /api/social/parties/revoke`. Expired party invitations are closed as revoked and cannot be accepted. The Mini App displays expiry dates and provides sender-side cancel/revoke controls. Party RSVP reserves the invitation and checks party status, room status, capacity and block state in a single D1 transaction before admitting the guest.

## Private room invite rotation

`POST /api/social/rooms/invite/rotate` accepts `{ room_id }` from the owning pet of an open private room and returns a replacement invite code. The previous code is invalid immediately, so owners can revoke a leaked invitation without closing the room. Public rooms and rooms owned by another pet cannot be rotated.


## Private room invitation privacy

The active invite code for a private room is returned by the room-list API only to its owner. Other members can use their room membership but do not receive the invite code and cannot distribute additional invitations through the room-list response. The owner can rotate the code to revoke a leaked invitation; the Mini App displays the invite controls only when the authenticated response includes the code.


## Social invitation quotas

Each pet may create at most 20 friend requests and 20 party invitations in any rolling 24-hour window. The count includes requests later cancelled, declined, revoked or expired, so cycling statuses cannot reset the quota. Limits are applied inside the INSERT statement, making concurrent attempts safe. The existing per-user API minute limit remains an additional outer layer.

## Operator report triage

The private operator API exposes `GET /api/moderation/reports?status=open` (also `reviewing`, `resolved`, `dismissed`, or `all`) and `POST /api/moderation/reports/update` with `report_id`, a new status and a required note. Requests require a Bearer token from the `MODERATION_API_TOKEN` Worker secret (minimum 32 characters). Without a configured secret, the route returns 503; an invalid token receives 401. Every status change writes an audit record. This is an operator-only API, not a player-facing moderation console; configure the secret only in Cloudflare and never commit it.


## Room host moderation and party lifecycle

The owner of an open room can use `POST /api/social/rooms/moderate` with `room_id` and action `lock`, `unlock`, `kick`, `mute`, or `unmute`. A lock prevents new joins and new WebSocket sessions while existing guests remain connected. Kicks remove membership and close the guest's active room sockets. Mutes suppress movement, actions and emotes through both the REST API and WebSocket path for 30 seconds to 24 hours; pings remain available and mute expiry is enforced server-side. Guests cannot moderate, and the host cannot target their own pet.

Party owners can use `POST /api/social/parties/manage` with `cancel` or `end`. This revokes pending invitations, closes the party room, removes its memberships, and closes active sockets. Only the party owner can perform this operation.
