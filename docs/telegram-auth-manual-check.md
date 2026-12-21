# Manual Telegram Mini App authentication check

## When to perform this check

Do not perform this check against Production until the user has separately approved publication and the updated static Mini App and API Worker are confirmed deployed. This document does not authorize or initiate a deployment.

## Before opening Telegram

- Confirm the deployed Mini App is the updated static build whose API base is the pet-together-api Worker.
- Confirm the API Worker is the updated source containing strict initData validation and failed-auth HMAC redaction.
- Use the normal Mini App launch button/menu in the RinumiBot chat. Do not use a Premium invitation/deep link with a start parameter for this authentication-only check.
- Do not share a Bot Token, initData, request headers, cookies, browser storage, or network-request screenshots.

## Manual check

1. Open Telegram on a device where you are signed in.
2. Open the chat with @RinumiBot.
3. Launch the Mini App using the bot's normal Mini App button/menu.
4. Wait for the first screen and initial pair/session state to load. Do not make a payment or press buttons that create a pair, accept an invitation, change consent, or mutate pet state.
5. Confirm whether the app opens without a Telegram-session/authentication error.

## What to report

- If successful: report only that the Mini App opened and the initial screen loaded.
- If it fails: copy only the visible safe error text, including request_id and worker_revision if present, plus the time of the attempt and whether the app opened. Do not copy or send initData or any request/secret values.
- Do not attempt repeated logins rapidly. One clean attempt is enough; a second attempt should be made only after the reported event is reviewed.

## Interpretation

- A successful initial load confirms that the deployed Mini App can obtain Telegram WebApp initData, send it in X-Telegram-Init-Data, pass the Worker HMAC check, and reach the authenticated API route for that attempt.
- A failed attempt with a generic authentication_failed response does not expose whether HMAC matched. Use the safe request_id to correlate the Worker log, and review only the redacted input/Ed25519 stages.
- This manual check cannot by itself prove every Mini App route or every pair/Telegram webhook flow.

## Safety boundary

No Production deployment, Telegram login, Bot API call, webhook change, secret read/change, or D1 operation was performed while preparing this procedure.
