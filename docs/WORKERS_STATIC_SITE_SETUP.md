# Cloudflare Workers Static Assets deployment

The public Telegram Mini App frontend is deployed as a separate Worker named `pet-together-web`.
The API Worker remains `pet-together-api` and is not modified by this deployment.

## Cloudflare Workers Builds

Connect the same GitHub repository, `neiro-promt/pet-together`, branch `main`.

Use:
- Worker/project name: `pet-together-web`
- Root directory / Path: `/`
- Build command: leave empty
- Deploy command: `npx wrangler deploy --config wrangler.site.toml`
- Preview command: leave empty unless Cloudflare requires a value

Do not use the root `wrangler.toml` for the frontend deployment. It configures the API Worker and its D1/Durable Objects bindings. The separate `wrangler.site.toml` is intentionally isolated and deploys only `public/` static assets.

No API token value should be pasted into source files or shared in chat. If Cloudflare has already created a build token for this project, leave its generated credential handling unchanged.

## Expected result

After deployment, the frontend should be available at the Worker URL shown by Cloudflare, normally:
`https://pet-together-web.<account-subdomain>.workers.dev`

The page uses the API base URL configured in `public/index.html`, which points to `https://pet-together-api.yar-kry888.workers.dev`.

After each commit to `main`, Workers Builds should deploy the frontend again.

## Verification

Open the deployed Worker URL in a browser. Confirm the egg selection page loads and that the browser can retrieve:
- `/assets/creatures/evolution-sprites.svg`
- `/assets/wardrobe/wardrobe-sprites.svg`

This only verifies static hosting. Telegram Mini App authentication, webhook registration, and full onboarding still require separate end-to-end checks.
