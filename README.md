# Pet Together

> **One pet. Two people. One story.**  
> Один питомец. Два человека. Одна общая история.

Pet Together is a Telegram Mini App and companion bot about two people raising one shared creature in a richly detailed pixel-art world.

## Project status
The repository contains a mobile Mini App prototype, a Cloudflare Worker API, D1 migrations, and automated local tests. The project is not deployed to production; bot credentials, production D1, webhook registration, and payments are not configured.

## Core principles
- One shared pet for two people.
- Ten distinct animal companions: fox, cat, rabbit, wolf, deer, dragon, raccoon, axolotl, penguin and turtle.
- Five server progression stages after hatch, presented in a six-form visual evolution collection.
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

The mobile onboarding and shared egg-selection interface is in `index.html`. It uses Telegram Mini App `initData` and the Worker routes documented in [docs/MINI_APP_ONBOARDING_UI.md](docs/MINI_APP_ONBOARDING_UI.md). The page assumes the API is same-origin unless `window.PET_API_BASE` is configured before the app script. It must be hosted over HTTPS and opened inside Telegram.

The shared pet room, daily progress dashboard, inventory/quest summaries and 3,000-point hatch reveal UI are documented in [docs/PET_ROOM_DASHBOARD.md](docs/PET_ROOM_DASHBOARD.md). The current creature roster and sprite atlas use the new ten-animal lineup; atlas art is a prototype and requires final production animation and wardrobe work.


## Engineering checks

Automated local Worker/D1 integration tests and migration checks are documented in [docs/TESTING.md](docs/TESTING.md). Current security controls and outstanding production gates are tracked in [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md).
