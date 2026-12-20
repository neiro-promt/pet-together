# Shared pet room and evolution dashboard

## Current creature collection
The approved roster is the new ten-animal set: fox, cat, rabbit, wolf, deer, dragon, raccoon, axolotl, penguin and turtle. Species keys and sprite column order are defined in `docs/CREATURE_ROSTER.md` and mirrored in `index.html`.

## Dashboard
The shared Mini App dashboard displays the pet, current stage, progress toward 54,000 points, pair-wide daily activity, Free/Plus tier, inventory, quests and room theme. Species reveal is requested only after the server reports at least 3,000 points. Before that threshold the client renders a neutral egg and does not request the hidden species key.

## Evolution sprite atlas
- `assets/creatures/evolution-sprites.svg` is a 10-column × 6-row atlas (320 × 192 viewBox; 32 × 32 cell).
- Columns: 0=foxling, 1=owlcat, 2=mossbun, 3=shadowwolf, 4=deerling, 5=drakepup, 6=raccoonix, 7=axolup, 8=penguinny, 9=turtlizard.
- Rows: baby, grown_baby, young, teen, adult, legendary. `grown_baby` is a visual substage within the server-side baby stage; `legendary` maps to the existing `ancient` server key. Egg is rendered separately and remains species-neutral.
- `assets/creatures/creature-roster.svg` contains one representative sprite per species.
- Current SVG sprites are first-pass prototype art, not final production animation assets.

## Wardrobe integration
Clothing and accessories must remain independent layers over the base pet sprite. Each item needs transparent background, category, pivot, per-stage anchor offsets and compatibility metadata. Current inventory and room UI do not yet constitute a complete dress-up renderer.

## Animation and quests
Existing client-side idle, blink, happy and sleepy reactions do not modify game progress. Pair quest progress is derived from accepted, deduplicated group activity; claims are authenticated and single-use.