# Mini App onboarding UI

## Implemented in `index.html`

The mobile-first page now includes:
- Telegram Web App SDK initialization and `initData` forwarding;
- pair status loading via `GET /api/pair/me`;
- pair creation via `POST /api/pair/create`;
- 24-hour invitation creation and one-time token copying via `POST /api/pair/invite`;
- invitation acceptance via `POST /api/pair/join`;
- explicit activity consent and revocation via `POST /api/pair/consent`;
- instructions for both participants to send `/link` in the same group;
- egg selection availability only after two members, two active consents and a linked group;
- shared egg proposal and confirmation using the pair egg-selection endpoints.

The UI never asks for a Telegram user ID. The Worker derives identity from validated Telegram Mini App init data.

## API origin configuration

The page uses `window.PET_API_BASE` if configured; otherwise it calls the API on the same origin. If Cloudflare Pages and the Worker use different hostnames, configure `window.PET_API_BASE` to the Worker origin before the page script executes. The Worker returns permissive CORS headers; authorization still depends on validated Telegram init data, not cookies.

## Current limitations

- The bot username and deployed Mini App URL are not configured in the repository, so the page provides a copyable invite token rather than constructing a Telegram deep link.
- The invite token must be shared privately. Treat it as a bearer secret until accepted or expired.
- This is the onboarding and egg-selection flow only. It does not yet include a polished room/pet dashboard, hatching animation, or complete accessibility/localization review.
- The page must be hosted over HTTPS and opened inside Telegram to receive valid Mini App init data.
- No deployment, database migration, bot webhook registration, or production group setup has been performed.
