# Cloudflare Pages deployment

The Mini App is a static Telegram Web App. Its isolated deployable files live in `public/` so Pages does not publish repository documentation, migrations, or Worker source as website assets.

## Create the Pages project

In the Cloudflare dashboard:

1. Open **Workers & Pages**.
2. Select **Create application** and continue to **Pages**.
3. Choose **Import an existing Git repository** and connect GitHub if asked.
4. Select `neiro-promt/pet-together` and begin setup.
5. Use these settings:
   - Project name: `pet-together` (if unavailable, use `pet-together-app`)
   - Production branch: `main`
   - Framework preset: **None**
   - Build command: leave blank
   - Build output directory: `public`
   - Root directory: repository root (default)
6. Select **Save and Deploy**.

Cloudflare Pages will deploy `public/index.html` and the two sprite assets under `public/assets/`. The frontend is already configured to call the Worker API at `https://pet-together-api.yar-kry888.workers.dev`.

## Important

- The Pages URL is a web preview/host for the Mini App. It is not yet a Telegram launch button.
- Do not add Telegram bot tokens or webhook secrets to Pages environment variables. They belong only in the Worker secrets.
- After deployment, open the `*.pages.dev` URL in a normal browser to confirm that the page loads. Telegram authentication and game actions must be tested from inside Telegram.
- The Telegram bot's Mini App URL / menu button still needs to be configured after the Pages URL is known.
