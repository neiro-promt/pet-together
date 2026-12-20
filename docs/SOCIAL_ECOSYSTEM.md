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
| `/api/social/friends/request` | POST | Send pet-to-pet friend request |
| `/api/social/friends/respond` | POST | Accept/decline incoming request |
| `/api/social/rooms` | GET/POST | Browse public rooms and create rooms |
| `/api/social/rooms/join` | POST | Join public room or invite-code room |
| `/api/social/rooms/leave` | POST | Leave room |
| `/api/social/rooms/action` | POST | Set an allow-listed emote/action |
| `/api/social/rooms/{id}` | GET | Read room snapshot, occupants and recent events |
| `/api/social/parties` | GET/POST | List and create Premium parties |
| `/api/social/clubs` | GET/POST | List public clubs and create a Premium club |
| `/api/social/clubs/join` | POST | Join a public club |
| `/api/social/clubs/leave` | POST | Leave a club unless you are its owner |
| `/api/federation/authorize` | POST | Owner-approved one-time code for a registered app |
| `/api/federation/token` | POST | Exchange code with client credentials |
| `/api/federation/pet` | GET | Read only the granted pet profile scope |
| `/api/federation/revoke` | POST | Revoke this pet's app tokens |

Room presence currently uses a 90-second heartbeat window, refreshed when the room snapshot is fetched. The current client refreshes social data on opening and after actions. This is a working REST foundation, **not yet continuous multiplayer**: WebSocket movement, reconnect replay and server-authoritative game simulation are a subsequent phase.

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
- `social_friend_requests` and `social_friendships`: request state and reciprocal friendship edges.
- `social_rooms`, `social_room_members`, `social_room_events`: room settings, expiring presence and allow-listed typed actions.
- `social_parties`: party theme, room, schedule and lifecycle.
- `social_clubs`, `social_club_members`: community identity and membership roles.
- `federation_apps`, `federation_authorization_codes`, `federation_access_tokens`: opt-in external bot authorization foundation.

Foreign keys, unique handles, unique pet-room membership, bounded room capacity and allow-listed state values are enforced in SQLite.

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

## Real-time architecture target

Use Cloudflare Durable Objects as room coordinators, one object per room (or a shard for very large events), with WebSocket Hibernation API:

- D1 remains durable source of truth for room config, memberships, friendship, event history and entitlement.
- Durable Object owns connected sockets, transient positions, animation state and room event fan-out.
- Client connects with a short-lived, room-scoped ticket issued by the Worker after membership/visibility checks. Never put Telegram initData or long-lived federation tokens in a room URL.
- Server validates every action, clamps movement to room bounds, rate-limits actions and broadcasts normalized events.
- On reconnect, client receives a snapshot plus events since its last sequence number. Stale presence expires automatically.
- Persist important actions, not every animation frame. Coalesce movement and keep ephemeral coordinates in the Durable Object.
- Use Workers Rate Limiting for coarse abuse controls and a Durable Object per-room limiter for exact room action quotas.

WebSocket/Durable Object implementation and bindings are not part of this phase yet. Current room position is static; action state changes are persisted and visible in REST snapshots.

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
Durable Object room coordinator, WebSocket ticket exchange, movement and animation events, reconnect snapshots, capacity races and load tests.

### Phase 4 — cross-bot federation
Developer app registration, consent screen, authorization-code exchange, scoped tokens, revocation, partner sandbox and signed webhook/event delivery.

### Phase 5 — monetized social cosmetics
Premium room themes, furniture, emotes and accessory catalogue; Telegram Stars invoices; idempotent fulfillment from verified `successful_payment`; refund and ownership ledger.

## Launch status

The source code and migrations are in GitHub only. The Worker, D1 database, Telegram webhook and Pages app are not deployed. Migration 0016 has not been applied to production. No WebSocket service or external bot federation is live. Do not collect production bot secrets or enable real payments until the owner explicitly approves deployment.
