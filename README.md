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
node checks/recorder-fallback.cjs   # browser check of the recorder fallback; needs Playwright and a preview on port 4188 (see the file)
```

Node 20 or newer. The app needs a browser with WebGL2.

## What is here

| Package | What it does |
| --- | --- |
| `packages/core` | Keyed randomness, the `.fantasim` world file (read, write, versions), the universe tree, the sky and calendar, your marks on the map, the history settings, presets. |
| `packages/terrain` | The noise stack on the CPU, the spherical cell mesh, climate, biomes, rivers. Runs in Node and in a worker. |
| `packages/sim` | The history simulator: peoples, settlements, cultures, faiths, states, named people and their houses, discoveries, wars and landmarks over the years, as one chronicle and a view of any year. Runs in Node and in a worker. |
| `packages/render` | The WebGL2 map shader and renderer, and the projection maths. |
| `apps/web` | The React app: map, map tools and map layers, universe browser, breadcrumbs, planet settings, the layer stack, overlays, save and load. |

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

## The layer stack

A body's surface is a list of layers, applied from top to bottom. Each layer has a pattern (a noise, a gradient, a
flat value or a height image), and does one of three things:

- **Shapes the land.** Its pattern is blended into the height so far with one of thirteen blend modes, through an
  optional mask: a part of the world, inland only, or wherever another layer's pattern is bright.
- **Bends other layers (a distorter).** It adds no height. It moves the place the layers below it are read at, by up
  to half the planet's radius at full strength, along its own pattern. It can bend every layer below it or only the
  next one.
- **Colours the map.** One colour, a two or three colour gradient (by height, latitude, temperature, rainfall or the
  layer's own pattern) or a picture, laid over the map's colours with an opacity and a blend. Colour layers never
  change the height, so they exist only in the shader.

Gradients come in three kinds: equator to poles, round a chosen point, and across the world towards a chosen point.

Pictures are equirectangular (the whole world, twice as wide as tall, north at the top). They are scaled down when
loaded and kept inside the world file as data URLs: a height image as raw 8-bit grey, at most 1024 by 512 (about
700 KB in the file), so the worker and the shader read the very same numbers; a colour picture as a JPEG or PNG, at
most 2048 by 1024. A body can use four different pictures at once and twelve layers.

The height is worked out twice, in `packages/render/src/shader.ts` and in `packages/terrain/src/noise.ts`, and the two
must be changed together. `packages/terrain/test/golden-terrain-2.json` holds heights of every preset as generator
`terrain-2` makes them, and the tests check the CPU still gives exactly those. A change that moves them needs a new
`GENERATOR_VERSION` and a new golden file under that name.

## How history is simulated

`packages/sim` turns a built planet and a handful of settings into a history you can scrub: a chronicle of dated
events, and the state of the world in any year. It is the engine only; the app's time bar, overlays and chronicle are
built on it.

**In the app.** History runs when you ask for it (Run history, in the time bar or the Planet panel), in a worker of its
own (`apps/web/src/history/`). The time bar along the bottom scrubs, plays and steps through the years run so far, and
the map follows: settlements, capitals, landmarks and routes in ink, and overlays for states, cultures, faiths,
population, wild life and resources. The overlays are painted by the map shader from two textures: which cell lies
under each texel of the map (built once with the terrain), and one colour for each cell for the year on show, which is
all that is sent again as the year changes. Only the settings are saved; a changed land or changed settings mark the
history as out of date until it is run again.

**Inputs.** The settings live in the world file, per body, as `Body.sim` (read with `simOf`, cleaned by `cleanSim` in
`packages/core/src/simulation.ts`): the history's own seed, the start year, how far to run, how many starting peoples
and optionally who they are (a name, a starting place, and three numbers: how fast they grow, the climate they like,
how well they sail), switches for whole mechanics (wars, faiths, disasters, trade, culture drift, breakaways), and
your own edits. The file records `simulator: "history-2"` next to the generator version; `simulatorChanged` says when
a file was made by another version.

**One tick is one year.** Running a decade or a century is many ticks. Each year:

1. Every settlement grows or shrinks towards what its land can feed. That depends on the farmland round it, rivers
   and coast, how well the climate suits its people, roads, good and bad decades, and how far the world's crafts have
   come (slow at first, quicker after a few centuries). A crowded settlement sends settlers to the best free site
   within a few cells, or across the sea if its people sail; inside its realm's borders the new town belongs to the
   realm, beyond them it may go its own way. A village that stays tiny is abandoned, and a later one may be built on
   its ruins.
2. Faith and culture pass between neighbours. A faith arises in a town, spreads to towns that have none (and, slowly,
   to those that have another), and follows a realm's capital. A town takes its capital's culture over generations.
3. A free town of a thousand people raises a ruler and becomes a state; smaller free towns drift into a neighbouring
   realm. States rise in rank with their size (chiefdom, principality, kingdom, empire, in each culture's own words).
4. States go to war with neighbours they think they can beat. Each year of a war the stronger side takes border
   towns; a state that loses its last towns is conquered. Big realms are weaker than their numbers (they are spread
   thin), lose far provinces, see conquered peoples revolt, and may fall apart into successor states. Two small
   realms of one culture and faith may unite.
5. Disasters: famine round a town, plague that travels along roads, and eruptions of the planet's volcanoes.
6. Every tenth year the map of who holds which cell is redrawn (each settlement holds the land it can reach before a
   neighbour does), roads open between neighbouring towns, a culture spread too far from its hearth may split, a
   wide faith may suffer a schism, and a very great city may raise a wonder.

**People.** The notable are tracked by name; everyone else is counted in their town. A person has a sex, a birth
and a death with its cause, a home over time, the culture and faith they were born into, parents, spouses and
children, and eight inborn traits from 0 to 100 (courage, cunning, ambition, piety, greed, mercy, curiosity,
charisma), each drawn partly from the parents. They hold roles over time: ruler, regent, heir, consort, leader of a
camp, general, preacher, founder, rebel, inventor, explorer, claimant. Each of the first camps is led by the head of
a family, and a rival family lives beside it. Rulers are people: a throne passes to the eldest child, a brother or a
sister, or nearer kin of the house; a child on the throne has a regent; two heirs may both claim it; a house may die out; an
ambitious captain may take the hall by night. Traits decide. An ambitious and brave ruler goes to war sooner, a
merciful one sues for peace, a cruel one is hated in conquered towns and they rise, a pious one's seat is where a
faith is proclaimed, a curious mind is who works out something new. A passed-over heir may lead settlers out and
found a rival town, or raise a province in revolt. A house that was wronged keeps the grudge after everyone who saw
it is dead: its heirs go to war over it, or come back generations later to take the seat again. Deeds earn names
("the Cruel", "Chainbreaker", "the Navigator") that the chronicle uses from the next year on. `SimSettings.notables`
caps how many living people are tracked, in one state and in all; the least important lines pass out of the record,
and every tree still reaches its founder.

**Discoveries.** Ten rungs, lowest first: farming, pottery, herding, sailing, bronze-working, writing, masonry,
ironworking, coinage, medicine. Each is worked out by a named person in a named town that is big enough and knows
what it builds on, then spreads from neighbour to neighbour (faster along roads). A people far away may work the
same thing out for themselves. A craft can be lost when a town falls or shrinks. What a town knows changes how many
it can feed, how hard it fights and whether its people cross open water.

Landmarks come from both the land (the highest peak, the greatest river mouth, volcanoes, the widest desert and
forest, the named seas) and the history (battlefields, ruins, holy sites, wonders). The chronicle marks firsts: the
first town, city, state, war, empire, schism and so on, and the small ones too: the first grave, the first wedding
between two houses, the first time a leader was challenged at the fire, each discovery.

**Languages.** Each first people has a generated language (`language.ts`): a set of consonants and vowels, a
syllable shape, a few spelling habits (k written c, sh written sch, a final i written y), and 128 root words
with English meanings (water, hill, iron, king, wolf, old, holy...). Every town, person, people, realm, house, faith
and natural landmark is named by putting roots together, so each name means something: `meaningOf(history, id)` gives
the word, its meaning and its roots ("Finifo", 'green wall'). A daughter people keeps its parent's words through two
or three sound changes of its own (t between vowels becomes d, a final vowel is lost, th becomes t) and a few new
coinages, so related peoples sound related. `languageOf(history, cultureId)` describes a language for its
encyclopaedia entry: how it sounds, its letters, syllable shape, spelling, sound changes, sample words and names. The
land's own seas, peaks and forests are named in an older tongue that belongs to no people. A long name keeps the front of both its roots rather than drop one. Simulator `history-5`.

**Keyed randomness.** No draw comes from a running sequence. Each is a hash of the seed and what the draw is about
(the entity's id, the year, the question), so the same inputs give the same history byte for byte, running to 600 at
once equals running to 300 and then to 600, and an edit in one place leaves far-off places alone until its effects
really reach them.

**Identity.** Ids come from where and when a thing began, not from the order it was made in: a settlement is
`s:<cell>:<year>`, a state `st:<founding capital's cell>:<year>`, a person `p:<cell of birth>:<year of birth>:<tag>` (the tag is a hash of who
bore them or what raised them up), a house `h:<its founder>`, and so on. A rename, a
conquest, a change of rank or a moved capital keeps the id. A breakaway or a daughter culture is new and names its
parent; in a conquest or a union the larger state lives on and the other ends, naming its heir; a collapsed state
ends and its successors are new; a town abandoned and later resettled is a new town that names the ruin it stands on.
The table is in `packages/sim/src/index.ts`.

**Edits.** `Body.sim.authored` holds pins and locks. A pin is hard: "a settlement stands here from year N" or "this
state is not conquered before year N". The engine makes it true, and when it cannot (the site is under the sea), the
run goes on and `history.pins` reports the pin as broken with the reason. A lock fixes a fact: a rename, which reaches
every sentence because the chronicle writes names as ids, or a note of your own in the chronicle. After an edit the
history is made again from the start (a rename needs no rerun). `history.pins` also lists every starting people with
the culture it became.

**In the app.** The History section of the Planet panel lists the starting peoples: name each one, add or remove
them, and use Place on map to click where one starts (the sea, and a spot beside another people, are refused; a small
flag marks each start). Advanced mode adds each people's growth, climate and seafaring, the caps on people tracked
by name, and a Pins and locks list with Remove, with a line for each pin the last run could not keep. There you add a
settlement pin (a name and a year, then Place on map), protect a state until a year, or write a chronicle note for a
year; each takes effect on the next run. Rename and Lock name are on the map card, the Narrative entry and the Lore
entry of anything the history names (settlements, states, people, peoples, faiths, houses, discoveries, wars and
landmarks), and take effect without a rerun. A person's locked name still takes the epithet they earn, from the year
after.
A world saved by an older simulator says so when opened and in the History section, and is never run again by
itself; the autosave keeps its simulator version until its history is run again, so the notice survives a reload. The finished histories of the last four planets visited are kept in memory, so switching planets in the
Universe browser and back does not lose one.

**Output.** A `History` is plain data: the event log (year, kind, the ids involved, place, a sentence, an importance
from 0 to 100), a record for every settlement, state, culture, faith, person, house, discovery, war and landmark with compact timelines
(who held a town when, its people every five years), and the claims map as a full copy every hundred years with the
changes in between. `viewAt(history, year)` puts one year together from those: lists for the map and the panels (among them `view.people`, the living notable, and `view.discoveries`), and
typed arrays per cell (state, culture, faith, people, wild life) for the overlays. Farmland, timber, ore and fishing
do not change with time and sit in `history.fields`.

```ts
import { cleanSim, simOf } from '@fantasim/core';
import { buildTerrain } from '@fantasim/terrain';
import { createHistory, runTo, viewAt, eventText } from '@fantasim/sim';

const terrain = buildTerrain(body);
const history = createHistory(terrain, cleanSim(simOf(body), body.seed));
runTo(history, terrain, 500, { chunk: 25, onProgress: (h) => console.log(h.year) });
runTo(history, terrain, 800);                      // later: carries on, redoes nothing
const view = viewAt(history, 340);                 // a few milliseconds
view.settlements;                                  // name, place, people, culture, faith, state
view.cells.state;                                  // Uint16Array, one entry per cell, for a texture
history.events.slice(0, view.eventCount).map((e) => eventText(history, e));
```

Measured in Node on a 40,000-cell Continents planet with four peoples: 2,000 years in about 1.3 to 1.7 seconds (it
was 0.7 to 1.0 before people were tracked), and a year's view in about 1.6 ms once warm.

Not in this engine yet: soft pins, baking an era, and reruns that start from the year
of the edit instead of from the start.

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

## The encyclopaedia (Lore)

The Lore workspace (2, or / to search from anywhere) is a wiki of the world: folders and search on the left, the
entry in the middle with three tabs (its article, its Chronicle of events and its Relations, as family trees, lists of
rulers or grouped links), and its facts, tags, pictures, backlinks and a small map of where it is on the right. [ and ]
fold the two side columns. Every settlement, state, people, faith, person, house, war, discovery and landmark of the
history has an entry, and so do the star systems, planets, moons, planes and your map marks; New note adds entries of
your own. It follows the time bar: titles, facts and relations are those of the year on show, and what begins later is
greyed or hidden, with nothing from later given away. Open in Map shows an entry on the map; Open in Lore on the map's
card and in the Narrative entry opens it here. Search takes plain words and `tag:x`, `type:person`, `year:300` and
`<field>:<value>` (such as `born:120`).

Articles are Markdown with `[[Name]]` and `[[Name|shown text]]` links (typing `[[` suggests entries; a name that more
than one entry has is linked by id). What you write is kept in the world file as `WorldFile.lore`
(`packages/core/src/lore.ts`): records by key (the entry id, or `<body id>/<entry id>` for things of one body's history
or map) with the article, tags, your own fields, the folder and pictures, plus your folders and a picture store.
Simulated ids survive a rerun, so what you wrote stays with its entry; an entry whose thing is not in the history on
hand is listed under "Not in this history". Every edit is a step in the undo history; typing in one article is one
step. `buildLoreIndex(world, history, year)` in `apps/web/src/lore` gives the whole encyclopaedia as a `LoreIndex`
(entries, links with the years they hold, chronicles, backlinks); the year-independent part is kept per history, so a
rebuild while scrubbing takes about 10 ms for a 500-year history.

## Not in this milestone

Star-system and galaxy maps, flat and disc worlds for planes, curved and angled labels, marks linked to entries or
shown only in some years, the sky seen from the ground, paint layers, gradients along a drawn path, lakes, the
history on screen (the engine is in `packages/sim`; the time bar, overlays and chronicle come next) all come later. See the design document for the plan.

## Deploying

The app is a static site. `Dockerfile` builds it and serves it with nginx on port 80.

## Recording an animation

Record, on the time bar (Shift R), makes a video (WebM, or MP4 where the browser can encode H.264) or a GIF of any
stretch of years, with the camera held still, turning slowly, or moving between two saved positions.

A recording is not a capture of the screen. `apps/web/src/record` works out which year and which camera each frame
has (`schedule.ts`, `camera.ts`), waits for that year's view from the history worker, and asks the map to draw the
frame at the chosen size with its own renderer and ink code (`FrameHost` in `MapView.tsx`), so the frames are the same
on a slow machine as on a fast one. While a clip is made the live map's canvas is lent to the recording and the app is
locked; nothing of the app's state (year, camera, playing) is changed. Video goes through WebCodecs and a muxer
(`webm-muxer`, `mp4-muxer`), or through the browser's own recorder where WebCodecs is missing (it films a canvas at
the clip's frame rate and holds each frame for one frame's length, so the timing is close, not exact); GIFs are made in a worker with `gifenc`. All three are loaded only when the panel is opened.
