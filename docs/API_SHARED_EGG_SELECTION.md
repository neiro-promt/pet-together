# Shared egg selection — API contract

This defines the first multiplayer backend contract. It is a contract, not a claim that the Worker is deployed or multiplayer is live.

## Security boundary
- Validate Telegram Mini App initData on the Worker for every authenticated request. Never trust initDataUnsafe or a client-supplied Telegram user ID.
- Resolve the authenticated user to a pair through server-side membership.
- The client may receive public egg fields only: egg_id, neutral display_name, neutral description, visual_asset_key, and sort_order.
- Never return egg_species_secret, species_key, future creature names, silhouettes, evolution data, or secret asset keys before the hatch transaction.
- Never store message text. Activity ingestion stores message/chat/user identifiers, timestamps, and aggregate counters only.

## Endpoints

### GET /api/eggs
Returns the 10 available public egg cards in display order. No creature identity or species hints.

### GET /api/pair/egg-selection
Returns the latest selection for the authenticated user's pair:
{ status: "none" | "pending" | "confirmed", selection: { id, egg_id, proposed_by_me, created_at } | null }.
For pending proposals, both members see the same selected egg and who proposed it.

### POST /api/pair/egg-selection
Body: { egg_id }.
Requires pair membership, an available public egg, and no existing pet. Creates a pending proposal. A second pending proposal is not allowed. The proposer cannot self-confirm.

### POST /api/pair/egg-selection/confirm
Body: { selection_id }.
Requires the other pair member, the same still-pending selection, and no existing pet. In one D1 batch/transaction, mark the selection confirmed and create the pet using the server-only egg-to-species mapping. The species is not returned by this endpoint.

### POST /api/pair/egg-selection/cancel
Body: { selection_id }.
Only the proposer may cancel a pending proposal. A replacement proposal may then be created.

## State rules
- One pending proposal per pair.
- The same user cannot propose and confirm their own selection.
- A confirmed selection is immutable; changing it requires a separately designed reset flow.
- A pet is created only after the second member confirms.
- Hatch reveal is a separate server-authorized event after the egg reaches 3,000 points. Before that threshold, responses remain species-blind.
- Every mutation must be idempotent where retries are possible and must verify pair membership server-side.

## Progression invariants
- First pet target: 54,000 points.
- Egg stage: 0–2,999; hatch at 3,000.
- Free: at most 1,000 counted group messages/day; 1 point per 10 counted messages; at most 100 points/day.
- Plus: at most 1,500 counted group messages/day; 1 point per 10 counted messages; at most 150 points/day.
- The cap is shared by the pair, not per member. Messages beyond the cap earn no points.
- Inactivity pauses progress; it never removes points or harms the pet.
- Stage thresholds are 3,000 / 13,200 / 23,400 / 33,600 / 43,800 / 54,000.
- The 540-day free route assumes the pair reaches the 100-point daily cap on 540 active days. Plus can reach the same target in 360 maximum-cap active days.
- A second pet's x2 multiplier must not increase the message cap.

## D1 notes
Migration: migrations/0001_initial.sql. Apply only after a Cloudflare D1 database and Worker binding exist. Keep schema migrations versioned; do not apply against a production database without an explicit deployment/review step.
