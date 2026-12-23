# Photoreal attic

Turns a saved Husplanen plan into Cycles stills, and into the walkable
"Realistic" room in the app. Dimensions come from the app's own geometry
functions, never from the Blender scripts.

Private inputs and all output live in a folder **outside this public
repository** (`~/Hemma-Photoreal/` below): the plan, the bedroom pack, scans,
`.blend` files and renders. Never commit them.

| Path in the private folder | What |
|---|---|
| `ref/plan-snapshot.json`, `moves.json` | saved plan, and approved furniture moves by item id |
| `fittings.json` | optional: `heater` and its `control` unit, `split` (each x0, x1, bottom, top above the hallway floor), the height of a `banister` on the open side of the new stairs, and how far `beyond` the plan the ground floor runs |
| `export/studio.glb`, `export/attic-processed.glb` | bedroom pack; the scene as the app shows it (chests) |
| `assets/` | CC0 scans and models, with `asset-log.json` |
| `build/`, `renders/` | generated |

Written for Blender 5.3.1 on Apple Metal. From `web/`:

```sh
P=~/Hemma-Photoreal; T=tools/husplanen/photoreal
B=/Applications/Blender.app/Contents/MacOS/Blender
python3 -I $T/fetch_assets.py $P
node $T/extract.mjs $P/ref/plan-snapshot.json $P/build/attic.json $P/moves.json
$B -b --factory-startup -P $T/textiles.py -- $P/export/studio.glb $P/build/textiles.blend
$B -b --factory-startup -P $T/build.py -- $P midday $P/build/midday.blend detail
$B -b $P/build/midday.blend -P $T/check.py -- $P/build/attic.json
$B -b $P/build/midday.blend -P $T/render.py -- $P/renders ABCDE final w=2560 spp=224
```

## The walkable room

The browser cannot trace light at walking speed, so Cycles does it in advance
and the browser adds what depends on where you stand: reflections, weave and
pile. One bake shows one layout; moved furniture needs a new bake.

```sh
$B -b $P/build/midday.blend -P $T/web_export.py -- $P $P/build/web.blend
for L in midday overcast golden night; do   # midday first: it finds the hidden wall
  $B -b $P/build/$L.blend -P $T/web_bake.py -- $P $P/build/web.blend spp=96
done
node $T/pack.mjs $P $P/attic.hemroom
```

### The landing and the hallway

The landing with its stairs, storage and closet is a second room, and the
hallway below, with the old stairs down to the ground floor, a third. Each has
its own files under `web/<zone>/` and its own bakes, so a change to one leaves
the light of the others. The furniture must match the bedroom's bake, or the
light through the door is wrong.

```sh
node $T/extract.mjs $P/plan.json $P/build/house.json
$B -b --factory-startup -P $T/build.py -- $P midday $P/build/house-midday.blend detail landing plan=house.json
$B -b $P/build/house-midday.blend -P $T/check.py -- $P/build/house.json
for Z in landing hallway; do
  $B -b $P/build/house-midday.blend -P $T/web_export.py -- $P $P/build/web-$Z.blend zone=$Z plan=house.json
  for L in midday overcast golden night; do   # any scene of that time of day will do for its light
    $B -b $P/build/$L.blend -P $T/web_bake.py -- $P $P/build/web-$Z.blend zone=$Z plan=house.json
  done
done
```

`landing.py` and `hallway.py` build only what the plan holds, plus what such
things cannot do without: strings, risers, linings, newels, hinges and handles,
sockets beside doors. `joiner.py` holds the joinery they share. The hallway's
electric radiator and air conditioner are not in the plan format: it gets them
only if `fittings.json` says where they hang. What the plan does not know stays shut away or bare: the rooms behind the hallway's
doors are closed, and at the foot of the old stairs the floor runs on into an
empty room, with a window nobody can see to light it. `places.py` says where on
the lower floors people can stand, for the export and the bake. The browser joins the rooms at the door and the stair
opening, draws only those in view, swings the bedroom's door for someone
walking up to it, and offers a time of day once every room has it.
`cpu=6 scale=.25 spp=4` makes a draft on the processor beside other work, given
memory to spare.

Import `attic.hemroom` in House plan → Materials. It is kept in that browser's
IndexedDB under the signed-in user, is never uploaded, and is not part of the
plan. `web/src/routes/husplanen/realistic/` holds the format and the viewer.

`node $T/viewer/serve.mjs $P` shows the loose files with the same engine, on
this machine only: `?light=night`, `?cam=A` for a still's exact view, and
`&debug=light|normal|shine|probe`. `viewer/shots.mjs` photographs those views.
Export and bakes belong together: re-exporting makes every older bake wrong.

Walls, floors, steps, the larger doors and textiles keep their light in pictures (`atlas.py`). Everything
else keeps it per corner of a fine mesh, read from denoised photographs of the
room (`views.py`, `views=40`); corners no photograph shows are baked directly.
`only=room,verts` bakes a part, `spp=32` is enough to judge a change, and
`raw=<dir>` keeps the undenoised pictures there and starts from them next time.
`known=<dir>` is for a small change after a bake: `<dir>/<preset>-corners.npz` (`P`
and `N` of every corner, its light `a` and `found`) lends its light to all corners
that did not move, and only the rest are baked.
Run one bake at a time: each rewrites its `light.json`. While baking, a lampshade is
itself a lamp as bright as the light it lets through, or dark rooms stay grainy.

To compare the browser with Cycles, `render.py` also takes a free view:
`at=x,y,z to=x,y,z lens=50`, in the plan's axes. Scenes link to their textures
by relative path, so save a scene where it will stay; the scripts stop if a
texture is missing.

- Presets: `overcast`, `midday`, `golden`, `night` (`light.py`). The sun follows
  the plan's site and the dates in `src/lib/husplanen/resolve.ts`.
- Cameras: `A` doorway, `B` bedside, `C` roof window, `D` floor detail, `E` reverse.
- `clay` instead of `detail` renders one grey material, for judging form and light.
- `check.py` fails if key points are more than 5 mm from the plan.
- `resolve.ts` is tested by `src/lib/husplanen/resolve.test.ts`.
