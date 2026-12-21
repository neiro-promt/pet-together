# Owner checklist: read-only Cloudflare Builds audit

## Purpose and safety

Use this checklist to inspect the Cloudflare Dashboard without changing the project. It is an observation procedure only. Do not click controls that save, enable, disable, reconnect, trigger, create, edit, or delete anything.

Audit the two Production Workers independently:

1. `pet-together-api`
2. `pet-together-web`

Do not copy a setting from one Worker to the other. Record each Worker from its own dashboard page.

## Where to inspect

1. Sign in to the Cloudflare Dashboard using an account that can view Workers & Pages.
2. Open **Workers & Pages**.
3. Select **pet-together-api** by its exact name.
4. Open **Settings → Builds** (the exact tab label may vary slightly).
5. Inspect the **Production** section and the **Previews** section separately.
6. Inspect **Deploy Hooks** in the same Builds settings page.
7. Repeat steps 3–6 from the **pet-together-web** Worker page. Do not assume either Worker shares the other's Git connection or settings.

## Record these four facts for each Worker

### A. Automatic Builds / Deployments

In the Production Builds section, record whether builds are enabled or disabled. A visible **Disable builds** action generally indicates that builds are currently enabled; a visible **Enable builds** action generally indicates disabled. Treat this as a visual reading only—do not click it. If the state is not explicit or the page is inaccessible, record **not verified**.

Also record the connected Git repository and production branch as displayed. If there is no Git repository connected, write that explicitly rather than inferring a branch.

### B. Production branch

Copy the exact branch name displayed under **Production branch** for that Worker. If no branch is displayed or it cannot be read, record **not verified**. Do not infer it from GitHub Actions, Wrangler configuration, or the other Worker.

### C. Preview Builds

Inspect the **Previews** section independently from Production. Record whether Preview Builds are enabled or disabled only if the dashboard makes that state explicit. If the section is absent, ambiguous, or inaccessible, record **not verified**. Do not enable or disable previews.

### D. Deploy Hooks

Read the Deploy Hooks list only. Record **present** if one or more hooks are listed, or **absent** if the dashboard explicitly says no deploy hooks are defined. Do not reveal, copy, or share hook URLs or tokens. Do not create, trigger, edit, or delete a hook.

## Reporting template

Fill this out separately for each Worker:

| Field | pet-together-api | pet-together-web |
|---|---|---|
| Automatic Builds / Deployments | enabled / disabled / not verified | enabled / disabled / not verified |
| Production branch | exact branch / not verified | exact branch / not verified |
| Preview Builds | enabled / disabled / not verified | enabled / disabled / not verified |
| Deploy Hooks | present / absent / not verified | present / absent / not verified |

If a field cannot be read, use **not verified**. Do not guess, and do not transfer a result from one Worker to the other.

## Strict read-only boundary

Do not change the Git repository connection, branch, build command, deploy command, root directory, watch paths, API token, variables, secrets, or any other setting. Do not run a build or deployment. Do not invoke a Deploy Hook. Do not create, rotate, copy, or delete credentials. Simply leave the page after recording the visible statuses.

This checklist does not authorize or initiate Production publication.
