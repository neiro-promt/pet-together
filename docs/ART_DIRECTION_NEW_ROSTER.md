# New roster visual production guide

## Shared visual language
- 2D 16-bit pixel-art game sprites; side/soft 3/4 view, no painted illustration or 3D rendering.
- Pixel grid: 32×32 atlas cells for the current creature prototypes. Keep integer pixel clusters and crisp edges; no antialiasing.
- Shared camera, baseline, head-to-body ratio and ground contact across all ten species. Silhouettes and species markings must remain recognizable at 1× mobile scale.
- Palette: warm dark plum outline, limited species-specific ramps, restrained highlights. Legendary forms may add restrained glows/sparkles but must retain the base silhouette.
- New roster order is fixed: foxling, owlcat, mossbun, shadowwolf, deerling, drakepup, raccoonix, axolup, penguinny, turtlizard.

## Evolution atlas
`assets/creatures/evolution-sprites.svg` is 10 columns × 6 rows, 32×32 cells:
1. baby
2. grown_baby
3. young
4. teen
5. adult
6. legendary

The egg remains a neutral separate pre-hatch state. Visual evolution row thresholds are 3,000, 8,100, 13,200, 23,400, 33,600 and 43,800 points. Full journey target remains 54,000 points.

## Wardrobe layer contract
- Creature body sprite remains an independent base layer.
- Wardrobe pieces are transparent overlays, never baked into the creature sprite.
- Current server slots: head, neck, body, back, face, effect.
- Every production item asset must include: stable item ID, category, transparent PNG/WebP, pixel dimensions, pivot, slot anchor, per-stage offset overrides, species compatibility, rarity and alt text.
- The six-stage system requires anchor metadata for each stage. If an item has no stage override, use the normalized shared anchor and clamp it inside the sprite bounds.
- Face items must avoid eyes/muzzle; hats must not obscure ear/antler/horn identity; back items render behind the body; effects render above all layers.
- Current Mini App preview includes starter crown, scarf and firefly effect. These are preview glyphs, not final independent sprite files. Full clothing catalog and per-stage anchor editor remain unimplemented.

## Current wardrobe sprite atlas
`assets/wardrobe/wardrobe-sprites.svg` is a 12-cell horizontal 32×32 atlas (11 current items plus one reserved cell): star crown, sky scarf, fireflies, red tee, blue jeans, white sneakers, navy cap, round glasses, travel backpack, headphones and sky wings. Item IDs and slot assignments are mapped in the Mini App and validated server-side. The current CSS anchors are shared across the roster; before shipping a larger wardrobe, replace the shared offsets with per-species/per-stage anchor metadata and verify the eye line, muzzle, ears, horns, wings and tail remain unobstructed.

## Room visual contract
- Room camera and baseline match the creature sprite scale. The pet should occupy approximately 30–40% of room height.
- Starter Room and Cloud Nook share the same scene geometry, window/shelf/plant anchors and UI labels; only palette, background and owned furniture change.
- Furniture is independent from room backgrounds. The server validates room theme and placed item ownership before persisting a layout.
- Next room art pack should provide floor/wall tiles, window, shelf, plant, lamp, rug, bed and furniture as separate crisp pixel sprites.

## Quality gates
- Verify every creature stage at 1×, 2× and 3× scale on a mobile viewport.
- Verify wardrobe overlays on all six rows and at least three contrasting species before approving an item.
- Verify no accessory covers eye line, muzzle, ears, horns, wings or tail signature.
- Verify room scene remains legible behind both small and legendary forms.
- Do not call prototype SVGs final production art.
