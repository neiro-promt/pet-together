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

The schema is committed, but the pair creation, invitation acceptance, consent UI, and group-link verification endpoints are not implemented yet. Do not treat the onboarding flow as live.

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

The current Worker has pair-scoped routes, but does not yet create pairs or invitations. The schema and API notes describe the next implementation milestone, not a deployed feature.
