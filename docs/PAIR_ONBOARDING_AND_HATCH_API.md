# Shared pair onboarding and hatch API

## Pair onboarding data model

Migration `0006_pair_onboarding.sql` adds:
- `pair_invites`: one-time, expiring invitation records. Store only a SHA-256 hash of a high-entropy invite token.
- `member_privacy_consents`: versioned consent for the group-activity feature.

The intended flow is:
1. First participant authenticates through validated Telegram Mini App init data.
2. They create a pair and receive a one-time invitation link/code.
3. The second participant opens the Mini App, authenticates, and explicitly accepts.
4. Only after both participants have joined and consented does the pair become eligible to link a private Telegram group.
5. The group ID is linked only after a bot-admin/group verification handshake.
6. Egg selection becomes available to both participants.

The schema, Worker endpoints and Mini App onboarding UI are implemented in source. They are not usable by players until the Worker is deployed, the D1 migrations are applied, Telegram secrets are configured and the bot webhook is registered.

## Implemented pair onboarding endpoints

All routes require validated Telegram Mini App init data.

- `POST /api/pair/create` — creates a forming pair and adds the authenticated user as owner. A Telegram user may belong to only one pair in v1.
- `POST /api/pair/invite` — creates a cryptographically random, 24-hour invitation token. Only its SHA-256 hash is stored; the raw token is returned once.
- `POST /api/pair/join` — accepts an invitation using JSON body `{"token":"..."}`. The invite must be valid, unused, unexpired, and created by another user. Pair capacity is two.
- `POST /api/pair/consent` — accepts JSON body `{"consent":true}` or `{"consent":false}`. Consent is versioned as `activity-v1`; revocation immediately pauses activity counting for the pair until both members have active consent again.

Migration `0007_one_pair_per_user.sql` enforces one pair membership per Telegram user. A leave/re-pair workflow is not implemented.

The activity webhook accepts only group/supergroup messages. After both members have joined and consented, each member must send `/link` in the same Telegram group. Only after both confirmations does the Worker set that group as the pair's active chat. The webhook then counts eligible group messages only while both members retain active `activity-v1` consent. The bot must be present in the group and receive command updates.

## Implemented read endpoints

All endpoints below require valid, unexpired Telegram Mini App init data in `X-Telegram-Init-Data`.

### `GET /api/pair/progress`

Returns:
- pet points, target and stage;
- whether the 3,000-point hatch threshold has been reached;
- today's pair-wide counted message and point totals;
- current effective Free/Plus daily caps;
- effective subscription status and expiry.

Does not return the hidden species key.

### `GET /api/pair/pet/reveal`

Returns the species key only after the pet reaches 3,000 points. Before that, responds with `403 not_hatched_yet` and the remaining points. The endpoint must be called only as part of the hatch reveal scene.

## Privacy and consent requirements

- The bot only counts activity in the explicitly linked group.
- The app must explain that group message activity is counted before requesting consent.
- Message text, captions, media and contact lists are not stored.
- Either participant can revoke consent; revocation should pause further activity counting until the pair resolves the shared setting.
- Keep consent version and timestamp for auditability.
- Never accept a client-supplied Telegram user ID as identity; derive it from verified init data.

## Important implementation boundary

The Worker creates the pet record atomically as part of the second participant's egg confirmation. The insert is guarded by the pending selection, pair membership and absence of an existing pet; the selection is marked confirmed only after that exact pet row exists. Duplicate or concurrent confirmation requests cannot create a second pet.


Activity messages are counted only after the pair has confirmed its shared egg and the pet record exists. Messages sent in the linked group before egg confirmation are ignored and do not consume the daily pair cap.


## Egg confirmation concurrency

The confirmation route inserts the pair's pet from the still-pending selection before transitioning that selection to confirmed. Both writes run in one D1 batch. Because D1 treats a statement matching zero rows as a successful no-op rather than a transaction failure, the Worker checks both result change counts and only reports success when the pet insert and selection transition both occurred. A concurrent duplicate confirmation returns a conflict/not-found response and leaves exactly one pet.
