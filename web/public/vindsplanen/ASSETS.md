# Vindsplanen texture assets

All sets are CC0 (public domain) from Poly Haven, downloaded 2026-11-25 as the
1k and 2k JPG variants and repacked by us into `tex/<set>/{1k,2k}/`:

- `color.jpg` — sRGB diffuse (JPEG q82)
- `normal.jpg` — OpenGL-convention normal map (q90)
- `orm.jpg` — R = ambient occlusion, G = roughness, B = 0 (q88)

All images in those sets are resized to square 1024 or 2048 px (the fabric source is
~1:1.002 and was squashed to square; its repeat is unaffected in practice).

| Set | Source | Asset slug | Page | Author(s) | Licence | Downloaded | Real-world size (m) | Mean albedo (1k `color.jpg`) |
|---|---|---|---|---|---|---|---|---|
| `floor-oak` | Poly Haven | `laminate_floor_02` | https://polyhaven.com/a/laminate_floor_02 | Dario Barresi (processing), Charlotte Baglioni (photography) | CC0 | 2026-11-25 | 1.70 x 1.70 | `#9c8063` |
| `floor-pine` | Poly Haven | `wood_planks` | https://polyhaven.com/a/wood_planks | Amal Kumar | CC0 | 2026-11-25 | 1.50 x 1.50 | `#795839` |
| `panel` | Poly Haven | `white_planks_clean` | https://polyhaven.com/a/white_planks_clean | Rob Tuytel | CC0 | 2026-11-25 | 1.80 x 1.80 | `#b5a69d` |
| `plaster` | Poly Haven | `white_plaster_02` | https://polyhaven.com/a/white_plaster_02 | Rob Tuytel | CC0 | 2026-11-25 | 1.00 x 1.00 | `#8e877b` |
| `chipboard` | Poly Haven | `oriented_strand_board` | https://polyhaven.com/a/oriented_strand_board | Dimitrios Savva | CC0 | 2026-11-25 | 2.51 x 2.51 | `#bb9771` |
| `fabric` | Poly Haven | `rough_linen` | https://polyhaven.com/a/rough_linen | colormass (photography), Rico Cilliers (processing) | CC0 | 2026-11-25 | 0.27 x 0.27 | `#91abce` |

Notes for tinting and repeat (Stage 2):

- Texture repeat = 1 / real-world size per metre (for example `floor-oak`
  `repeat = 1 / 1.7` per metre).
- Mean albedo is the sRGB mean of the 1k colour map. `fabric` is blue and
  `plaster` is a mid grey-beige, so tint by `target / meanAlbedo` in linear
  space, or use normal and orm only (map = null) for painted options.
- `panel` boards run vertically (tongue and groove).

## Window panorama (plans 176 and 189)

Both textures use [Meadow](https://polyhaven.com/a/meadow) by Sergej
Majboroda, Poly Haven, CC0. The source is the 8K tonemapped panorama
downloaded 2026-12-13. Both sizes were encoded directly from that source
with macOS sips.

| Texture | Pixels | JPEG quality |
| --- | --- | --- |
| `tex/meadow.jpg` | 1536 × 768 | 72 |
| `tex/meadow-3k.jpg` | 3072 × 1536 | 75 |

The larger texture is for the interactive High setting on capable
fine-pointer devices. The viewer fetches the panorama from this site only
when inside the attic in daylight. The trees are illustrative and contain
no location or household data from the planner.

## Furniture models (plan 142)

CC0 1.0 from Poly Haven, packed from the 1k glTF variant into self-contained
`.glb` files under `models/` (embedded JPEG textures ≤ 1024 px, no
Draco/meshopt/KTX2 — the CSP blocks their WASM decoders). Normalised: Y-up,
metres, origin at the floor centre of the footprint, front facing +z.
Downloaded 2026-11-25. Wardrobes, rugs and unsupported bed sizes stay procedural.

| File | Slug / page | Author | Licence | w × h × d (m) | Look |
|---|---|---|---|---|---|
| `sofa-classic.glb` | `Sofa_01` — https://polyhaven.com/a/Sofa_01 | Kirill Sannikov | CC0 | 1.571 × 0.797 × 0.658 | Cream fabric 2-seat sofa, dark wooden legs |
| `desk.glb` | `wooden_table_02` — https://polyhaven.com/a/wooden_table_02 | Serhii Khromov | CC0 | 1.134 × 0.800 × 0.706 | Simple wood slab table on tapered legs |
| `dresser-painted.glb` | `painted_wooden_cabinet` — https://polyhaven.com/a/painted_wooden_cabinet | Kirill Sannikov | CC0 | 1.195 × 1.182 × 0.617 | White painted sideboard, 2 drawers over 2 doors |
| `nightstand.glb` | `painted_wooden_nightstand` — https://polyhaven.com/a/painted_wooden_nightstand | Kirill Sannikov | CC0 | 0.505 × 0.616 × 0.509 | Blue painted bedside table, one drawer |
| `nightstand-light.glb` | `side_table_01` — https://polyhaven.com/a/side_table_01 | James Ray Cock | CC0 | 0.550 × 0.551 × 0.450 | Light-oak open two-shelf side table |

## Bedroom furniture (plans 173–175, 177 and 179)

The two original models were generated with `web/tools/husplanen/bedroom.py`
on 2026-12-13. Their oak and linen textures are derived
from the CC0 Poly Haven `floor-oak` and `fabric` scans credited above.
The oak colour and pore relief follow the long edge of each panel, with
offsets between drawer fronts. The woven throw and lumbar cushion share generated herringbone colour and
normal maps. The duvet and pillows use a 768 px colour and normal pair
combining the scanned linen threads with seeded irregular folds. The
upholstery has a separate colour and normal pair for its tight weave,
eight padded channels and a continuous cord over both upper corners.
The pillow piping follows the rounded case perimeter.

The Blender generator settles the duvet offline using a seeded NumPy
position-based cloth solver. It constrains stretch, shear and bending,
projects the cloth against a padded mattress and the frame, and tapers
the foot corners. The turned edge and woven throw follow that surface.
The hem has 98 small yarn loops. The GLB contains the finished mesh, so
moving the bed never runs the solver in the browser.

The generator bakes local ambient occlusion into textile vertex colours
using rays against the bed geometry within 18 cm. The room, floor shadows
and sunlight stay dynamic. Both GLBs are self-contained,
Y up in metres with the footprint centred on the floor, front at +Z.

| Model | Size W × H × D (m) | Triangles | Bytes | Details |
|---|---|---:|---:|---|
| `models/bed-160.glb` | 1.60 × 1.00 × 2.00 | 50,568 | 1,667,504 | Only the 160 × 200 cm bed. Body height 0.56 m, headboard at −Z, linen pillows, lumbar cushion, folded duvet and woven throw. |
| `models/dresser-oak.glb` | 0.80 × 0.80 × 0.45 | 6,392 | 421,140 | Three oak drawers and turned brass pulls, included in the footprint. |

To regenerate from the repository root in an isolated Python 3.11 environment
with Blender `bpy==4.5.17` and `numpy==1.26.4`, run
`python web/tools/husplanen/bedroom.py`. This replaces both GLBs. Append
`--bed-only` to regenerate just the bed. Use a
fresh process as the generator starts with an empty Blender scene. The app
and its build use the checked-in GLBs and need no Python or Blender install.
From `web/`, run `npm run test -- modelFit.test.ts furnitureModels.test.ts`
to check size selection and the exported geometry in Three.js.

## Finish samples

`swatch/{oak,pine,panel,chip}.jpg` (264 × 174) are the pictures on the samples
in the Finishes tray: a window of the `tex/{floor-oak,floor-pine,panel,chipboard}/1k`
colour map in grey, its mean moved to mid-grey (128) so that the CSS `overlay`
blend keeps the option's own colour. Same sources and licence as those sets.
