import { fileNameFor, type WorldFile } from '@fantasim/core';

export type RecordFormat = 'webm' | 'mp4' | 'gif';

/** The longest name offered before the extension, the same bound a world file keeps to. */
const MAX_NAME = 80;

/**
 * The name a recording is saved under: the world, the planet and the years, such as
 * `continents-tessaly-years-0-200.webm`. A clip of one year is `...-year-120`; one with no history has no years.
 */
export function recordingName(world: WorldFile, bodyName: string, years: { from: number; to: number } | null, format: RecordFormat): string {
  // The world-file helper makes the safe slug; its extension is dropped.
  const slug = (name: string) => fileNameFor({ ...world, name }).replace(/\.[^.]+$/, '');
  const w = slug(world.name);
  const b = bodyName.trim() ? slug(bodyName) : '';
  const year = (y: number) => (y < 0 ? `minus-${-y}` : String(y));
  const when = !years ? '' : years.from === years.to ? `year-${year(years.from)}` : `years-${year(years.from)}-${year(years.to)}`;
  const tail = when ? `-${when}` : '';
  // "The World of Veseth" already names the planet Veseth: it is not said twice.
  const said = `-${w}-`.includes(`-${b}-`);
  let head = [w, b && !said && b !== 'world' ? b : ''].filter(Boolean).join('-');
  if (head.length + tail.length > MAX_NAME) head = [...head].slice(0, Math.max(8, MAX_NAME - tail.length)).join('').replace(/-+$/, '');
  return `${head}${tail}.${format}`;
}
