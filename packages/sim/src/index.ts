/**
 * @fantasim/sim: the history simulator for a planet's surface.
 *
 * It turns a built planet (`Terrain` from `@fantasim/terrain`) and the history settings kept in
 * the world file (`SimSettings` from `@fantasim/core`: a seed, the starting peoples, rule
 * switches, pins and locks) into a `History`: one typed chronicle of events, plus enough about
 * every settlement, state, culture, faith, person, house, discovery, war and landmark to show the world as it
 * stood in any year. It is pure: no DOM, no clock, no `Math.random`. The same inputs give the
 * same history, byte for byte.
 *
 * ## The four calls
 *
 * - `createHistory(terrain, settings)` places the starting peoples and returns a history at its start year.
 * - `runTo(history, terrain, year, { chunk, onProgress })` runs it on, in place. It can be called
 *   again later to run further; nothing is redone. `runToAsync` does the same and lets the
 *   thread breathe between chunks.
 * - `viewAt(history, year)` gives one year: lists of settlements, states (with ruler and capital),
 *   cultures, faiths, landmarks, routes, the living notable people and the discoveries, and typed arrays per cell for the overlays. It costs
 *   a few milliseconds, so it can be called on every step of a scrub.
 * - `eventText(history, event)` / `eventParts(history, event)` turn an event into a sentence, or
 *   into pieces whose names carry ids for linking.
 *
 * ## In a worker
 *
 * Keep the `History` inside the worker and send the main thread only what it draws:
 *
 * ```ts
 * // history.worker.ts
 * import { cleanSim, simOf, type Body } from '@fantasim/core';
 * import { buildTerrain } from '@fantasim/terrain';
 * import { createHistory, runToAsync, viewAt, viewTransferables, eventText, type History } from '@fantasim/sim';
 *
 * let terrain: ReturnType<typeof buildTerrain>, history: History, sent = 0, job = 0;
 *
 * self.onmessage = async (e) => {
 *   const m = e.data;
 *   if (m.type === 'start') {                      // a new world, or any change to the inputs
 *     const mine = ++job;
 *     terrain = buildTerrain(m.body as Body);
 *     history = createHistory(terrain, cleanSim(simOf(m.body), m.body.seed));
 *     sent = 0;
 *     await runToAsync(history, terrain, history.settings.runTo, {
 *       chunk: 25,
 *       onProgress: (h) => {
 *         if (mine !== job) return false;          // a newer start arrived: stop this run
 *         const fresh = h.events.slice(sent).map((ev) => ({ ...ev, text: eventText(h, ev) }));
 *         sent = h.events.length;
 *         self.postMessage({ type: 'progress', year: h.year, events: fresh, stats: h.stats, pins: h.pins });
 *       },
 *     });
 *   } else if (m.type === 'view') {                // the time bar moved
 *     const view = viewAt(history, m.year);
 *     self.postMessage({ type: 'view', view }, viewTransferables(view));
 *   } else if (m.type === 'more') {                // "run another 200 years"
 *     await runToAsync(history, terrain, m.year, { onProgress: ... });
 *   }
 * };
 * ```
 *
 * A `History` is plain data too (objects, arrays, typed arrays), so it can be posted whole if
 * the main thread should hold it; `viewAt` and the other readers work on the copy.
 *
 * ## Drawing overlays
 *
 * `view.cells.state`, `.culture` and `.faith` hold, per cell, a position in `history.states`
 * (or cultures, faiths) plus one, and 0 for none; the same number minus one is `idx` in
 * `view.states`. Upload them as 16-bit textures, or colour cells directly, with a palette built
 * from each entry's `hue` (a stable number from its id, so a colour survives a rerun).
 * `view.cells.density` is people per cell (scale by `view.densityMax`), `view.cells.life` is
 * wild life from 0 to 1. The resources do not change with time: they are `history.fields.food`,
 * `.timber`, `.ore` and `.fish`, with `.hab` and `.capacity` beside them.
 *
 * ## Identity
 *
 * Every id comes from where and when the thing began, never from the order it was made in, so
 * an edit early in history does not hand an id to something else:
 *
 * | Kind | Id | Keeps its id through | Gets a new id when |
 * | --- | --- | --- | --- |
 * | Settlement | `s:<cell>:<year founded>` | renames, conquest, sack, change of state, culture or faith | abandoned and later resettled: the new town is a new entity whose `refounds` names the old one, and the old one keeps its chronicle (and a ruin landmark) |
 * | State | `st:<founding capital's cell>:<year>` | renames, a change of rank (chiefdom to kingdom), moving its capital, conquering or uniting with others, losing provinces | it breaks away from another (the parent keeps its id; `parent` links them), or rises from a collapse (the collapsed state ends; each successor is new) |
 * | Culture | `c:<cell>:<year>` | spreading, shrinking, losing a daughter culture | it splits off (the daughter is new; `parent` links them) |
 * | Faith | `f:<cell>:<year>` | spreading, losing a schism | it breaks away in a schism |
 * | Person | `p:<cell of birth>:<year of birth>:<tag>`; the tag is a hash of who bore them (mother and birth order) or what raised them up (the town and year) | a crown, a regnal number, an epithet, moving, marrying into another house | never |
 * | House | `h:<founder's id without its p:>` | renames, its people moving or ruling elsewhere | a passed-over heir goes their own way: the cadet house is new and `parent` links them |
 * | Discovery | `d:<kind>` | being lost and worked out again (`finds` lists each time) | never |
 * | War | `w:<attacker's state id>:<year declared>` | | |
 * | Landmark | `lm:<kind>:<cell>` (natural), `lm:<kind>:<cell>:<year>` (made by history) | renames | |
 *
 * In a union or a conquest the larger or winning state keeps its id and the other ends, with
 * `heir` naming the state that took it over. `idx` fields are positions in this history's
 * lists: fast for the per-cell layers, but they do change between runs, so store ids.
 *
 * ## People
 *
 * `history.people` holds everyone ever tracked by name and `history.families` their houses.
 * A ruler is a person: `state.rulerT` is a timeline of positions in `history.people`. Read one
 * with `roleAt(person, year)` and `titleAt(history, person, year)` (what they were then),
 * `traitWords(person.traits)` (the traits that stand out, as words), `kinOf(history, id)`
 * (parents, brothers and sisters, spouses, children) and `familyOf(history, id)`. `father` and
 * `mother` always name people on record, so a tree walks up to a founder and stops. The living
 * are capped by `settings.notables` (`perState`, `total`); someone dropped keeps their record
 * and gets a `faded` year.
 *
 * ## Edits
 *
 * Pins and locks live in `settings.authored` (see `Authored` in `@fantasim/core`). After any
 * change to them, make the history again with `createHistory` and run it; `history.pins` then
 * says how each pin fared (`honoured`, `pending` or `broken` with a reason). The exception is a
 * rename: names never steer the simulation, so `setRenames(history, authored)` applies new
 * locked names at once.
 */
export * from './types';
export { createHistory, runTo, runToAsync, setRenames, type RunOptions } from './engine';
export {
  claimsAt, entityOf, eventParts, eventText, eventsUpTo, familyOf, hashEvents, hashHistory, hashView, historySize, kinOf, nameOf, popAt, roleAt, titleAt,
  traitWords, valueAt, viewAt, viewTransferables,
} from './view';
export { cellAngle, cellLonLat } from './fields';
export { makeSound, driftSound, placeName, personName, peopleName } from './names';
export {
  CONCEPT_IDS, composeName, describeLanguage, driftLanguage, holyWord, houseName, makeLanguage, realmName, spell, wildWord, wordFor, type LanguageSummary,
} from './language';
export { languageOf, meaningOf, type LanguageEntry } from './meaning';
