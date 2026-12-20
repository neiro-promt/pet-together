# Fox evolution atlas manifest

Status: first hand-built SVG production candidate; not yet approved as final pixel-art production art.

File: `assets/creatures/fox-evolution.svg`
Public copy: `public/assets/creatures/fox-evolution.svg`
Canvas: 768×128 px; transparent background; six horizontal frames of 128×128 px.

| Frame | x | y | width | height | stage | Russian label |
|---:|---:|---:|---:|---:|---|---|
| 0 | 0 | 0 | 128 | 128 | baby | Малыш |
| 1 | 128 | 0 | 128 | 128 | grown_baby | Подросший малыш |
| 2 | 256 | 0 | 128 | 128 | young | Юный |
| 3 | 384 | 0 | 128 | 128 | teen | Подросток |
| 4 | 512 | 0 | 128 | 128 | adult | Взрослый |
| 5 | 640 | 0 | 128 | 128 | ancient | Легендарная форма |

## Visual invariants
- Copper-orange coat and cream muzzle/belly/tail accents remain consistent.
- Pointed fox ears, fox muzzle and bushy tail remain recognizable in all six frames.
- Frame 5 alone has nine individually drawn tails and a flame aura.
- No grey/husky palette or dog/wolf anatomy is used.

## Integration notes
- This is a separate family atlas. Do not alter the legacy 10×6 prototype atlas until the client renderer is migrated to manifest-based frame selection.
- Frame selection must use the exact stage keys above, not CSS percentage guessing.
- Verify at 1× mobile display, transparent background, and dark/light room backgrounds before replacing the current emoji/prototype renderer.
- The artwork is a first authored SVG candidate, not a claim of final polished pixel-art quality. It still needs visual QA and a mobile render check.
