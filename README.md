# Pet Together

> **One pet. Two people. One story.**  
> Один питомец. Два человека. Одна общая история.

Pet Together is a Telegram Mini App and companion bot about two people raising one shared creature in a richly detailed pixel-art world.

## Project status
The repository contains a mobile Mini App prototype, a Cloudflare Worker API, D1 migrations, and automated local tests. The Worker has been deployed and its public health endpoint has been checked; D1 migrations through 0034 have been confirmed. The static Mini App still needs its first Cloudflare Pages deployment. Telegram webhook registration, end-to-end onboarding, and real payments are not yet verified/configured.

## Core principles
- One shared pet for two people.
- Ten distinct animal companions: fox, cat, rabbit, wolf, deer, dragon, raccoon, axolotl, penguin and turtle.
- Six server-backed evolution stages per animal: baby (3,000 points), grown baby (8,100), young (13,200), teen (23,400), adult (33,600) and legendary (43,800). The egg is a separate pre-hatch state; the overall completion cap remains 54,000 points.
- A 540-day intended free-path journey at the maximum free earning rate.
- Shared pair-wide message limits: Free 1,000/day; Plus 1,500/day.
- One point per ten eligible messages. A second pet after completing the first, with 2× points, is a planned feature and is not implemented yet.
- The pet never dies and never loses earned progress due to inactivity.
- Privacy-first bot design: do not store message text.
- Free-to-play core with cosmetic purchases and shared Plus; real payments require explicit approval.

## Planned architecture
- Telegram Mini App frontend
- Telegram Bot API webhook
- Cloudflare Pages
- Cloudflare Workers
- Cloudflare D1
- GitHub source control

## Quality bar
Mobile-first, high-detail pixel-art direction; distinct creature silhouettes; polished animations and interaction states; reliable shared progression; secure server-side validation; and thorough testing. A feature is not complete just because it appears on screen.

## Development
The initial prototype is available in index.html. The full product baseline and delivery sequence are in docs/GAME_DESIGN.md.

## Mini App onboarding

The mobile onboarding and shared egg-selection interface is in `index.html`. It uses Telegram Mini App `initData` and the Worker routes documented in [docs/MINI_APP_ONBOARDING_UI.md](docs/MINI_APP_ONBOARDING_UI.md). The page is configured to call the deployed Worker API at `https://pet-together-api.yar-kry888.workers.dev`. It must be hosted over HTTPS and opened inside Telegram.

The shared pet room, daily progress dashboard, inventory/quest summaries, six-stage evolution atlas and 3,000-point hatch reveal are documented in [docs/PET_ROOM_DASHBOARD.md](docs/PET_ROOM_DASHBOARD.md). The current creature roster uses the new ten-animal lineup; atlas art is a prototype and requires final production animation and per-stage wardrobe anchor polish.

## Social world and customization
The Mini App includes a social hub for pet profiles, friend discovery, room lists, parties with expiring, revocable friend invitations and guarded RSVP, cancellable seven-day friend requests, clubs with owner/moderator controls, friend-only cosmetic gifts, player blocking, local muting and abuse-report submission. Social rooms now have a source-level Cloudflare Durable Object WebSocket implementation with one-use signed room tickets, live movement/emotes, reconnect handling and authenticated presence heartbeats. The pair-shared wardrobe uses separate transparent pixel-art overlay sprites and independently equipped clothing slots; the starter room supports a validated theme change. See [docs/SOCIAL_ECOSYSTEM.md](docs/SOCIAL_ECOSYSTEM.md) and [docs/ART_DIRECTION_NEW_ROSTER.md](docs/ART_DIRECTION_NEW_ROSTER.md).

These features are committed to GitHub and covered by local CI. They are not live until the Worker, Pages app and production D1 are deployed; configure `ROOM_SESSION_SECRET` before enabling realtime rooms.


## Engineering checks

Automated local Worker/D1 integration tests and migration checks are documented in [docs/TESTING.md](docs/TESTING.md). Current security controls and outstanding production gates are tracked in [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md). Subscription pricing, recurring Telegram Stars billing, cancellation and payment safety are specified in [docs/PLUS_PAYMENTS.md](docs/PLUS_PAYMENTS.md); live billing is not enabled.


Social room safety now includes owner-only room lock/kick/temporary mute controls and owner-only party cancellation/ending. The 33-migration chain adds persisted room lock and mute state.


## OWNER and free Premium invitations

The project includes server-authoritative OWNER access and gift Premium grants/invites, with an owner-only Mini App management panel, expiry options, usage limits, revocation, audit history, and a unified OWNER/GIFT/PAID entitlement resolver. See [`docs/PREMIUM_GIFTS_AND_OWNER.md`](docs/PREMIUM_GIFTS_AND_OWNER.md). Apply migration `0034_premium_entitlements.sql` and configure the Cloudflare Worker secret `OWNER_TELEGRAM_ID` with the owner's numeric Telegram ID before enabling the owner panel.
