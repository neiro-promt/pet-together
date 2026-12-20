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
- Current SVG sprites are first-pass prototype art, not final production animation assets. The six post-hatch stages are now server-backed: baby (3,000), grown_baby (8,100), young (13,200), teen (23,400), adult (33,600) and legendary/ancient (43,800). The 54,000-point target remains the completion cap. The final progress target remains 54,000 points.

## Wardrobe integration
Clothing and accessories must remain independent layers over the base pet sprite. Each item needs transparent background, category, pivot, per-stage anchor offsets and compatibility metadata. The pair-shared wardrobe now has ten server-backed equip/unequip slots (`head`, `neck`, `body`, `legs`, `feet`, `back`, `face`, `ears`, `effect`, `hand`). Equip requests verify both pair ownership and the exact slot assigned to each item. The Mini App renders independent overlays from `assets/wardrobe/wardrobe-sprites.svg`: crown, scarf, fireflies, red tee, blue jeans, sneakers, cap, glasses, travel backpack, headphones and wings. Migration `0018_extended_wardrobe_catalog.sql` seeds the new apparel catalogue and expands the slot constraint. This is a functional first outfit layer system, not a finished production wardrobe: item anchor positions are shared across species/stages, and the atlas still needs refined transparent pixel art and per-stage/per-species offsets.

## Room customization
The starter room and Cloud Nook theme share the same pixel-art palette and scene framing. `POST /api/pair/room` validates room-theme ownership and every placed room item against the pair inventory, then stores a bounded layout. The pair's starter room supports the Cloud Nook background treatment. Social rooms have separate theme backgrounds for cozy, beach, disco, space, forest, winter, Halloween, birthday, picnic and party themes. The social-room Mini App renders each connected pet with its correct six-stage atlas row, themed background, live position, action animation and emote bubble. A full drag-and-drop furniture editor and room-specific furniture sprite pack remain future work.

## Animation and quests
Existing client-side idle, blink, happy and sleepy reactions do not modify game progress. Pair quest progress is derived from accepted, deduplicated group activity; claims are authenticated and single-use.

## Social room runtime
Social room multiplayer uses `src/social-room-session.ts` and the `SOCIAL_ROOMS` Durable Object namespace. Each room has a dedicated hibernatable WebSocket coordinator. The Worker issues signed 60-second tickets bound to a pet and room; migration `0019_social_room_session_tickets.sql` stores hashed nonces and the Worker consumes each ticket exactly once before proxying the upgrade. Movement is clamped to the room floor area; emotes and actions use allow-lists; payloads are capped at 1 KiB and each socket is limited to 12 messages per five seconds. The client refreshes presence every 30 seconds and reconnects with a new ticket. Production still requires the `ROOM_SESSION_SECRET` secret, deployment, mobile Telegram testing and load testing.
