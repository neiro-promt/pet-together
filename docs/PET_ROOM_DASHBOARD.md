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
- Current SVG sprites are first-pass prototype art, not final production animation assets. The six rows are baby, grown baby, young, teen and adult and legendary; the visual thresholds are 3,000 / 8,100 / 13,200 / 23,400 / 33,600 / 43,800 points. The final progress target remains 54,000 points.

## Wardrobe integration
Clothing and accessories must remain independent layers over the base pet sprite. Each item needs transparent background, category, pivot, per-stage anchor offsets and compatibility metadata. The pair-shared wardrobe now has server-backed equip/unequip slots (`head`, `neck`, `body`, `back`, `face`, `effect`). Equip requests verify the item is owned by the pair and is an accessory/effect before writing `pair_equipped_items`. The Mini App renders equipped layers over the creature atlas and provides a starter preview for the seeded crown, scarf and firefly effect. This is a working first slice, not a full clothing collection: most garment categories, per-species/per-stage anchor offsets and final transparent PNG item sprites are still outstanding.

## Room customization
The starter room and Cloud Nook theme share the same pixel-art palette and scene framing. `POST /api/pair/room` validates room-theme ownership and every placed room item against the pair inventory, then stores a bounded layout. The current client applies the Cloud Nook background treatment; a full drag-and-drop furniture editor and room-specific sprite pack remain future work.

## Animation and quests
Existing client-side idle, blink, happy and sleepy reactions do not modify game progress. Pair quest progress is derived from accepted, deduplicated group activity; claims are authenticated and single-use.