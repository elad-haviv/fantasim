# Fantasim

A procedural fantasy universe simulator. Milestone 1a, "a planet worth looking at", gave a planet generated from a
visible stack of noise layers, drawn as a globe or a flat map in a parchment atlas style, with rivers and biomes worked
out on a spherical cell mesh. Milestone 1b adds the universe around it: star systems, planets, moons and mythic planes,
each with its own map, and a sky and calendar card per body.

## Run it

```
npm install
npm run dev        # the app, at http://localhost:5173
npm test           # unit tests
npm run typecheck
npm run build      # static site in apps/web/dist
```

Node 20 or newer. The app needs a browser with WebGL2.

## What is here

| Package | What it does |
| --- | --- |
| `packages/core` | Keyed randomness, the `.fantasim` world file (read, write, versions), the universe tree, the sky and calendar, your marks on the map, presets. |
| `packages/terrain` | The noise stack on the CPU, the spherical cell mesh, climate, biomes, rivers. Runs in Node and in a worker. |
| `packages/render` | The WebGL2 map shader and renderer, and the projection maths. |
| `apps/web` | The React app: map, map tools and map layers, universe browser, breadcrumbs, planet settings, noise layers, overlays, save and load. |

## How a planet is made

1. **Inputs only.** A world file holds a seed, a few settings and the list of noise layers. Everything else is
   recomputed, so the same file gives the same planet. The file records the app and generator versions that wrote it.
2. **Live preview on the GPU.** One fragment shader undoes the projection for each pixel, runs the noise stack at that
   point on the sphere and inks the result. Because the land is a function and not a picture, it follows a slider as you
   drag it, adds finer detail as you zoom, and the coast stays a crisp line.
3. **The real planet on cells.** A worker runs the same noise (ported line for line to TypeScript) on a spherical mesh
   of 10,000 to 80,000 cells, then works out temperature, moisture, biomes and rivers there. The biome overlay, the
   rivers and the readout under the cursor come from the cells.

The map can be drawn as a globe, a flat grid, a Mollweide oval, Equal Earth or an equal-area disc, each centred
anywhere, and in two styles: the parchment atlas or satellite colours with optional cloud. Shape and style are
preferences of the browser, not part of the world file.

The GPU works in 32-bit floats and the worker in 64-bit, so the two agree closely but not bit for bit. The cells are the
truth; the shader is the preview.

## The universe

A world is a simple tree: star systems hold planets, planets hold moons, and mythic planes sit at world level outside
any system. Every planet, moon and plane is a body with its own seed, noise stack and map. The Universe list (the
button in the top bar, or U) shows the tree; there you add, duplicate, rename, reorder and delete, and click a body to
open its map. The breadcrumbs in the top bar say where you are. Star-system and galaxy maps come later, so the levels
above a body open the list, not a map.

Each body has sky settings: day length, year length, axial tilt and sunlight. The "Sky and calendar" card works out the
year, the months (counted by the planet's first moon), the seasons and a line about the sky. Tilt and sunlight feed the
climate: `climateInputs` in `packages/core` turns them into the two numbers the generator already read, so an
Earth-like sky gives exactly the planet it gave before. A moon shares its planet's year and sunlight. Planes can be
joined to other bodies by named portals, which are stored with the world but not drawn yet.

World files are format version 1. Version 0 files (a flat list of planets) still open: their planets become one star
system.

## Your own marks

Every body's map can carry your own markers (a point with one of fourteen icons and a colour), paths (lines such as a
road or a frontier), zones (areas such as a haunted forest) and text labels. The strip at the left edge of the map
holds the tools: Select, Marker, Path, Zone and Label (V, M, P, Z, L). Click to place; for a path or zone click point
after point and finish with a double-click or Enter. With Select, click a mark to change it in the card that opens,
drag a marker, a label or one point of a shape to move it, and press Delete to remove it. Dragging anywhere else still
moves the map.

Marks belong to groups, listed under "Map layers" in the left panel: each group can be hidden, renamed and deleted
(its marks move to the first group), and clicking a mark in the list selects it and turns the map to it.

Marks are inputs like everything else: they are stored per body in the world file (`Body.annotations`, positions in
degrees) and every change is one step in the undo history. The model and its pure helpers are in
`packages/core/src/annotations.ts`; each mark also has optional `entryId`, `from` and `to` fields for linking to
encyclopaedia entries and dating, which later milestones will use. Lines and zone edges follow great circles and are
drawn on the 2D canvas over the map in every projection (`apps/web/src/marks/draw.ts`).

## Not in this milestone

Star-system and galaxy maps, flat and disc worlds for planes, curved and angled labels, marks linked to entries or
shown only in some years, the sky seen from the ground, image and paint layers,
lakes, history, the encyclopaedia and settlements all come later. See the design document for the plan.

## Deploying

The app is a static site. `Dockerfile` builds it and serves it with nginx on port 80.
