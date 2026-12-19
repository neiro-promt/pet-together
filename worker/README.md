# Pet Together Worker API

Cloudflare Worker + D1 backend foundation.

## Setup
1. Create a D1 database named `pet-together-db` in your Cloudflare account.
2. Replace the placeholder `database_id` in `wrangler.toml` with its database UUID.
3. Set the Telegram bot token as a Worker secret named `TELEGRAM_BOT_TOKEN` (never commit it).
4. Apply migrations with `wrangler d1 migrations apply pet-together-db --remote`.
5. Deploy with `wrangler deploy`.

Do not apply remote migrations or deploy until the database ID and secrets are configured and reviewed. D1 migration commands and configuration are documented by Cloudflare.

## Current scope
The Worker provides Telegram initData verification and a species-blind public egg catalog. Pair linking, proposal confirmation, message activity ingestion, Telegram Stars payment callbacks, and hatch reveal are specified but not activated until their security and bot webhook flows are implemented.

Plus is designed as a pair-wide entitlement at a configurable 150 Telegram Stars/month test price. No real charge is initiated by this repository scaffold.
