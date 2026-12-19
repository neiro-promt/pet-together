# Shared pet room and progress dashboard

## Added to the Mini App

After a pair is fully connected (two members, both activity consents, Telegram group linked), `index.html` displays a shared pet dashboard with:

- a starter-room scene and animated pet/egg placeholder;
- current stage and total progress toward 54,000 points;
- today's pair-wide points and counted-message totals;
- current Free/Plus tier and daily limits;
- shared inventory from `GET /api/pair/inventory`;
- pair quests from `GET /api/pair/quests`;
- room theme from `GET /api/pair/room`;
- hatch reveal scene after the 3,000-point threshold, using `GET /api/pair/pet/reveal`.

The reveal is requested only after the progress endpoint reports that the hatch threshold has been reached. The client then displays the creature mapping returned by the server. No species name or species key is added to the egg-selection screen.

## Visual asset status

The room is currently a CSS concept scene with placeholder emoji creatures and simple motion. These are not final pixel-art sprite assets. Each creature still needs production pixel-art sprites for all six states (egg plus five evolution stages), plus idle and interaction animations.

## Data and deployment status

The dashboard uses existing Worker read endpoints and does not add schema migrations. It expects migrations 0001–0008 to be applied and the Worker to be deployed. It has not been tested against a live D1 database or a real Telegram Mini App session.

The hatch reveal is presented once per pet on the current browser using local storage. This is a presentation convenience, not a server-side reward or progression event.

## First pixel-style creature sprites

A first 10-creature sprite strip now lives at `assets/creatures/creature-roster.svg`. The Mini App selects the corresponding sprite only after the reveal endpoint returns the hidden species key. The same sprite is used in the room and reveal scene.

This is an initial 32×32-style pixel-block concept sheet, not final production art. It currently contains one representative sprite per species. The five post-egg evolution stages, multiple animation frames, transparent export variants, and detailed animation states still need to be created.

## Five-stage evolution sprite sheet

Added `assets/creatures/evolution-sprites.svg`: a 10-column by 5-row sheet containing 50 distinct pixel-art-style creature sprites. Each species occupies one column; rows map to baby, young, teen, adult, and ancient. The Mini App selects the row using the server-returned `stage_key` and the column using the species mapping, which is only requested after the 3,000-point hatch threshold. Before hatching, the client continues to render a neutral egg and does not request or expose the species key.

The sheet is a first-pass compact pixel-art set built from SVG shapes. It is not yet a polished animation set: individual animation frames, movement states, transparent export variants, and detailed production sprite art remain future art tasks.

## Creature idle and reaction animations

The Mini App now animates the revealed creature in the shared room: a subtle idle breathing loop, occasional eye blink, a short happy hop with sparkle when a new counted group message is detected, and a sleepy idle look after three minutes without a newly counted group message while the dashboard is open. Tapping the creature also triggers the happy reaction. These are client-side visual effects only; they do not award points or change game state. Animations respect the operating system's reduced-motion preference.

## Pair quests and reward claims

Counted group activity now updates two shared quests server-side: the first eligible message completes the welcome quest, and 100 eligible messages complete the pair's cumulative message milestone. Quest progress is derived only from accepted, deduplicated activity events; uncounted or replayed Telegram updates do not advance it.

Completed rewards are claimed through the authenticated `POST /api/pair/quests/claim` endpoint. A conditional single-use claim records the claim before granting the configured inventory item and/or points. Duplicate claims return a conflict and cannot grant rewards twice. Plus-only claims require an active pair subscription. The Mini App exposes completed quest rewards through a shared claim button. Broader daily/weekly quest rotation remains future work.
