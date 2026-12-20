# OWNER and free Premium invitations

## Unified entitlement order

The Worker resolves pair Premium as a server-side entitlement union:

1. **OWNER** — the exact Telegram user ID in the server-only `OWNER_TELEGRAM_ID` binding. The owner row is stored in `project_owners`; the configured binding remains the authority and a database row alone cannot grant OWNER.
2. **GIFT PREMIUM** — an active row in `premium_user_grants` for either member of the pair. A gift can expire or be revoked by the configured owner.
3. **PAID PREMIUM** — the existing `pair_subscriptions` entitlement from a verified Telegram Stars payment (200 XTR/Stars per 30-day recurring period by default).

The first two sources do not create or alter a Telegram Stars charge, payment transaction, payer, root charge ID, or recurring billing state. Paid renewals and refunds continue to use the existing billing path. If a gift expires or is revoked while a paid period remains active, paid Premium continues. If a paid charge is refunded while a gift is active, the gift remains effective.

All pair Premium feature gates and activity caps use the unified entitlement resolver. OWNER and GIFT receive the Plus limits and premium feature access, including private rooms, premium room themes/capacity, parties, clubs and Plus-only quests. Existing pair-wide sharing rules remain unchanged.

## Configure the project owner

Do not hard-code the owner ID in source code or commit it to Git. In the Cloudflare Worker environment, set the server-side secret:

```sh
npx wrangler secret put OWNER_TELEGRAM_ID
```

Enter the numeric Telegram ID of the one project owner. Do not enter a username. Only an authenticated Telegram `initData` user whose exact ID equals this binding can use the owner routes. No API accepts a request parameter that assigns OWNER.

Optional deep links require the bot username (without or with `@`) as a Worker variable named `TELEGRAM_BOT_USERNAME`. If it is not configured, the panel still creates a one-time displayable invitation code; the owner can copy and share it.

## Direct free grants

Owner Mini App panel: **Управление Premium**.

Supported durations: 7, 14, 30, 90, 180, 365 days and forever. Categories: friends, testers, moderators, partners, bloggers, developers and custom. Grants are per Telegram user. A user receives Premium for a pair if either pair member has a currently valid gift. The owner can search by numeric Telegram ID, inspect the user's gift history and revoke an active gift grant.

Gift grants are additive: claiming a second invitation does not silently shorten or replace an earlier grant. Each grant has its own expiry and audit record.

## Invitation codes and links

The owner can create a code with:
- Premium duration (including forever);
- category;
- maximum uses (1–500);
- invitation-code lifetime (1–365 days);
- an optional note/campaign label.

The raw random code is shown only in the creation response and is never stored in plaintext; the database stores its SHA-256 hash. If the bot username is configured, the Worker also returns a Telegram Mini App deep link using the `startapp=premium_<code>` parameter. Opening that link in the Mini App attempts to redeem the invitation. Otherwise the recipient can paste the code into a supported redemption flow.

Authenticated status checks distinguish available, revoked, expired, exhausted and unknown invitations. Claiming is protected by a unique (invite, Telegram user) constraint and a conditional capacity check. The claim row, usage counter trigger, grant and audit event are committed together in one D1 batch. Replays by the same user and concurrent claims beyond the use limit cannot create another grant.

## Owner panel and audit

The panel shows active gift grants, paid Premium users and the configured OWNER account, invite use counts, active invite counts, total claims, and the latest audit events. It supports direct grants, Telegram-ID lookup, invitation creation/revocation, and gift-grant revocation.

Every grant, invite creation, invite claim, invite revocation and grant revocation is written to `premium_audit_log`. The owner can revoke gift grants only; paid Telegram subscriptions are managed through the existing payer-only Telegram subscription cancellation/refund flow.

## Data model

Migration `0034_premium_entitlements.sql` creates:
- `project_owners`;
- `premium_user_grants`;
- `premium_invites`;
- `premium_invite_claims` and an atomic usage-count trigger;
- `premium_audit_log`.

## Production setup and limitations

- Apply migration 0034 to the production D1 database before deploying this Worker version.
- Set `OWNER_TELEGRAM_ID` as a Cloudflare Worker secret. Until configured, no account has OWNER access and the owner panel remains hidden.
- Set `TELEGRAM_BOT_USERNAME` if personalized Mini App invite links are required.
- Deploy the Worker and Mini App together.
- Existing paid Premium is unchanged; do not activate live payments or modify bot secrets as part of this feature rollout.
- The current panel is an owner-only Mini App section, not a separate public admin website.
