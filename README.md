# Fantasim

A procedural fantasy universe simulator. This is milestone 1a, "a planet worth looking at": a planet generated from a
visible stack of noise layers, drawn as a globe or a flat map in a parchment atlas style, with rivers and biomes worked
out on a spherical cell mesh.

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
| `packages/core` | Keyed randomness, the `.fantasim` world file (read, write, versions), presets. |
| `packages/terrain` | The noise stack on the CPU, the spherical cell mesh, climate, biomes, rivers. Runs in Node and in a worker. |
| `packages/render` | The WebGL2 map shader and renderer, and the projection maths. |
| `apps/web` | The React app: map, planet settings, noise layers, overlays, save and load. |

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

## Not in this milestone

Image and paint layers, lakes, the sky and calendar card, history, the encyclopaedia
and settlements all come in later milestones. See the design document for the plan.

## Deploying

The app is a static site. `Dockerfile` builds it and serves it with nginx on port 80.
