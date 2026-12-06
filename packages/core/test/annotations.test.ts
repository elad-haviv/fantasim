import { describe, expect, it } from 'vitest';
import {
  ANNOTATION_LIMITS, DEFAULT_GROUP, FORMAT_VERSION, MARK_DEFAULTS, addAnnotation, addGroup, addMoon, addPlane,
  angleBetween, annotationCentre, annotationName, annotationsOf, cleanAnnotations, cleanColour, cleanTags, currentBody,
  deleteAnnotation, deleteGroup, deletePoint, duplicateNode, emptyAnnotations, findAnnotation, findBody, freshName,
  greatCircleLine, groupItems, insertPoint, interpolate, lonLatToXYZ, moveAnnotation, movePoint, newWorld, parseWorld,
  renameGroup, serializeWorld, setGroupHidden, updateAnnotation, visibleAnnotations, withAnnotations, withBody, wrapLon,
  xyzToLonLat, type Annotations, type LonLat, type Marker, type Path, type Zone,
} from '../src';

/** One of each kind, in two groups. */
function sample(): Annotations {
  let a = emptyAnnotations();
  const g = addGroup(a, 'Roads');
  a = g.annotations;
  a = addAnnotation(a, { kind: 'marker', lon: 12.5, lat: 40, icon: 'castle', name: 'Highkeep', tags: ['fort', 'north'] }).annotations;
  a = addAnnotation(a, { kind: 'path', points: [[0, 0], [10, 5], [20, 0]], group: g.id!, style: 'dashed', width: 4 }).annotations;
  a = addAnnotation(a, { kind: 'zone', points: [[-10, -10], [10, -10], [0, 10]], name: 'The Haunted Forest', fill: 0.4 }).annotations;
  a = addAnnotation(a, { kind: 'label', lon: -30, lat: 15, text: 'The Sunless Sea', style: 'caps', size: 30 }).annotations;
  return a;
}

describe('adding and changing marks', () => {
  it('starts with one group and nothing in it', () => {
    const a = emptyAnnotations();
    expect(a.groups).toEqual([{ id: DEFAULT_GROUP, name: 'General', hidden: false }]);
    expect(a.items).toEqual([]);
  });
  it('gives each mark its own id, a name and the defaults', () => {
    const a = sample();
    expect(new Set(a.items.map((x) => x.id)).size).toBe(4);
    const m = a.items[0] as Marker;
    expect(m).toMatchObject({ kind: 'marker', name: 'Highkeep', icon: 'castle', colour: MARK_DEFAULTS.marker.colour, group: DEFAULT_GROUP, note: '' });
    expect((a.items[1] as Path).name).toBe('Path 1');
    expect(a.items[1].group).toBe('group-2');
    const b = addAnnotation(a, { kind: 'marker', lon: 0, lat: 0 });
    expect(findAnnotation(b.annotations, b.id)).toMatchObject({ name: 'Marker 2', icon: 'pin' });
    expect(freshName(b.annotations, 'zone')).toBe('Zone 2');
  });
  it('leaves the old marks alone', () => {
    const a = sample();
    const frozen = JSON.stringify(a);
    updateAnnotation(a, a.items[0].id, { name: 'x' });
    deleteAnnotation(a, a.items[0].id);
    movePoint(a, a.items[1].id, 0, 5, 5);
    deleteGroup(a, 'group-2');
    expect(JSON.stringify(a)).toBe(frozen);
  });
  it('refuses a path or zone with too few points, and an unknown group', () => {
    const a = emptyAnnotations();
    expect(addAnnotation(a, { kind: 'path', points: [[0, 0]] }).id).toBeNull();
    expect(addAnnotation(a, { kind: 'zone', points: [[0, 0], [1, 1]] }).id).toBeNull();
    const m = addAnnotation(a, { kind: 'marker', lon: 0, lat: 0, group: 'nowhere' });
    expect(findAnnotation(m.annotations, m.id)!.group).toBe(DEFAULT_GROUP);
  });
  it('stops at the limit', () => {
    let a = emptyAnnotations();
    a = { ...a, items: Array.from({ length: ANNOTATION_LIMITS.items }, (_, i) => ({ ...(sample().items[0] as Marker), id: `m${i}` })) };
    const more = addAnnotation(a, { kind: 'marker', lon: 0, lat: 0 });
    expect(more.id).toBeNull();
    expect(more.annotations).toBe(a);
  });
  it('updates with the same checks as a file', () => {
    let a = sample();
    const id = a.items[0].id;
    a = updateAnnotation(a, id, { name: 'Lowkeep', colour: 'red', icon: 'dragon' as never, lon: 200, lat: 95, tags: [' a ', 'A', '', 'b'] });
    expect(findAnnotation(a, id)).toMatchObject({ name: 'Lowkeep', colour: MARK_DEFAULTS.marker.colour, icon: 'pin', lon: -160, lat: 90, tags: ['a', 'b'] });
    a = updateAnnotation(a, id, { colour: '#ABC', group: 'nowhere' });
    expect(findAnnotation(a, id)).toMatchObject({ colour: '#aabbcc', group: DEFAULT_GROUP });
    const path = a.items[1].id;
    expect(updateAnnotation(a, path, { points: [[0, 0]] })).toBe(a);
    expect((findAnnotation(updateAnnotation(a, path, { width: 99 }), path) as Path).width).toBe(ANNOTATION_LIMITS.width[1]);
    expect(updateAnnotation(a, 'missing', { name: 'x' })).toBe(a);
  });
  it('moves markers and labels, not shapes', () => {
    let a = sample();
    a = moveAnnotation(a, a.items[0].id, -75, -20);
    expect(a.items[0]).toMatchObject({ lon: -75, lat: -20 });
    a = moveAnnotation(a, a.items[3].id, 5, 6);
    expect(a.items[3]).toMatchObject({ lon: 5, lat: 6, text: 'The Sunless Sea' });
    expect(moveAnnotation(a, a.items[1].id, 1, 1)).toBe(a);
  });
  it('deletes', () => {
    const a = sample();
    const b = deleteAnnotation(a, a.items[2].id);
    expect(b.items.map((x) => x.kind)).toEqual(['marker', 'path', 'label']);
    expect(deleteAnnotation(b, 'missing')).toBe(b);
  });
  it('names a mark for lists', () => {
    const a = sample();
    expect(a.items.map(annotationName)).toEqual(['Highkeep', 'Path 1', 'The Haunted Forest', 'The Sunless Sea']);
    expect(annotationName({ ...(a.items[0] as Marker), name: '  ' })).toBe('Unnamed marker');
  });
});

describe('points of paths and zones', () => {
  it('moves, inserts and deletes a point', () => {
    let a = sample();
    const id = a.items[1].id;
    a = movePoint(a, id, 1, 190, 100);
    expect((a.items[1] as Path).points).toEqual([[0, 0], [-170, 90], [20, 0]]);
    a = insertPoint(a, id, 1, 5, 5);
    expect((a.items[1] as Path).points).toEqual([[0, 0], [5, 5], [-170, 90], [20, 0]]);
    a = insertPoint(a, id, 4, 30, 0);
    expect((a.items[1] as Path).points.length).toBe(5);
    a = deletePoint(a, id, 2);
    expect((a.items[1] as Path).points).toEqual([[0, 0], [5, 5], [20, 0], [30, 0]]);
  });
  it('ignores a bad index, a marker and a number that is not one', () => {
    const a = sample();
    const id = a.items[1].id;
    expect(movePoint(a, id, 3, 0, 0)).toBe(a);
    expect(movePoint(a, id, -1, 0, 0)).toBe(a);
    expect(movePoint(a, id, 0, NaN, 0)).toBe(a);
    expect(insertPoint(a, id, 9, 0, 0)).toBe(a);
    expect(deletePoint(a, id, 7)).toBe(a);
    expect(movePoint(a, a.items[0].id, 0, 0, 0)).toBe(a);
  });
  it('keeps at least two points in a path and three in a zone', () => {
    let a = sample();
    const path = a.items[1].id, zone = a.items[2].id;
    a = deletePoint(a, path, 0);
    expect((a.items[1] as Path).points.length).toBe(2);
    expect(deletePoint(a, path, 0)).toBe(a);
    expect(deletePoint(a, zone, 0)).toBe(a);
  });
  it('stops at the point limit', () => {
    let a = emptyAnnotations();
    const points: LonLat[] = Array.from({ length: ANNOTATION_LIMITS.points }, (_, i) => [i / 10, 0]);
    const added = addAnnotation(a, { kind: 'path', points });
    a = added.annotations;
    expect(insertPoint(a, added.id!, 0, 1, 1)).toBe(a);
  });
});

describe('groups', () => {
  it('adds, renames, hides and shows', () => {
    let a = sample();
    const g = addGroup(a);
    a = g.annotations;
    expect(a.groups.map((x) => x.name)).toEqual(['General', 'Roads', 'Group 3']);
    a = renameGroup(a, g.id!, '  Faiths ');
    expect(a.groups[2].name).toBe('Faiths');
    expect(renameGroup(a, g.id!, '   ')).toBe(a);
    a = setGroupHidden(a, 'group-2', true);
    expect(visibleAnnotations(a).map((x) => x.kind)).toEqual(['marker', 'zone', 'label']);
    expect(setGroupHidden(a, 'group-2', true)).toBe(a);
    a = setGroupHidden(a, 'group-2', false);
    expect(visibleAnnotations(a)).toBe(a.items);
  });
  it('moves the marks of a deleted group to the default group, which stays', () => {
    let a = sample();
    a = deleteGroup(a, 'group-2');
    expect(a.groups.map((x) => x.id)).toEqual([DEFAULT_GROUP]);
    expect(groupItems(a, DEFAULT_GROUP).length).toBe(4);
    expect(deleteGroup(a, DEFAULT_GROUP)).toBe(a);
  });
  it('stops at the group limit', () => {
    let a = emptyAnnotations();
    for (let i = 0; i < 50; i++) a = addGroup(a).annotations;
    expect(a.groups.length).toBe(ANNOTATION_LIMITS.groups);
    expect(new Set(a.groups.map((g) => g.id)).size).toBe(ANNOTATION_LIMITS.groups);
  });
});

describe('cleaning', () => {
  it('checks colours, tags and longitudes', () => {
    expect(cleanColour('#A1b2C3', '#000000')).toBe('#a1b2c3');
    expect(cleanColour('#fff', '#000000')).toBe('#ffffff');
    for (const bad of ['red', '#12345', 'url(x)', '#1234567', 7, null]) expect(cleanColour(bad, '#123456')).toBe('#123456');
    expect(cleanTags('war,  holy  site ,,War, x')).toEqual(['war', 'holy site', 'x']);
    expect(cleanTags(['a', 3, 'b'.repeat(99)])).toEqual(['a', 'b'.repeat(ANNOTATION_LIMITS.tag)]);
    expect(cleanTags(Array.from({ length: 40 }, (_, i) => `t${i}`)).length).toBe(ANNOTATION_LIMITS.tags);
    expect(wrapLon(190)).toBe(-170);
    expect(wrapLon(-190)).toBe(170);
    expect(wrapLon(180)).toBe(180);
    expect(wrapLon(-180)).toBe(-180);
    expect(wrapLon(NaN)).toBe(0);
  });
  it('makes anything safe', () => {
    for (const junk of [null, 7, 'x', [], { groups: 'no', items: 5 }, { items: [null, 3, {}, { kind: 'dragon' }] }]) {
      expect(cleanAnnotations(junk)).toEqual(emptyAnnotations());
    }
  });
  it('clamps and repairs a hand-edited set', () => {
    const a = cleanAnnotations({
      groups: [{ id: 'g', name: '', hidden: 'yes' }, { id: 'g', name: 'Twice' }, { id: 'h', name: 'Hidden', hidden: true }, 4],
      items: [
        { kind: 'marker', id: 'a', lon: 540, lat: -999, icon: 'dragon', colour: 'javascript:1', name: 7, note: 'n'.repeat(5000), tags: 'x', group: 'gone' },
        { kind: 'marker', id: 'a', lon: 'east', lat: null, group: 'h', from: 12, to: Infinity, entryId: 'entry-9', extra: true },
        { kind: 'path', id: 'p', points: [[0, 0], 'x', [NaN, 1], [1], [999, 99]], width: -3, style: 'wavy' },
        { kind: 'path', id: 'short', points: [[0, 0]] },
        { kind: 'zone', id: 'z', points: [[0, 0], [1, 0]], fill: 5 },
        { kind: 'zone', id: 'z2', points: [[0, 0], [1, 0], [0, 1]], fill: 5 },
        { kind: 'label', id: 'l', text: 't'.repeat(999), size: 1000, style: 'comic', colour: '#0F0' },
      ],
    });
    expect(a.groups).toEqual([
      { id: DEFAULT_GROUP, name: 'General', hidden: false },
      { id: 'g', name: 'Group', hidden: false },
      { id: 'h', name: 'Hidden', hidden: true },
    ]);
    expect(a.items.map((x) => x.kind)).toEqual(['marker', 'marker', 'path', 'zone', 'label']);
    expect(new Set(a.items.map((x) => x.id)).size).toBe(5);
    expect(a.items[0]).toEqual({
      kind: 'marker', id: 'a', group: DEFAULT_GROUP, name: '', lon: 180, lat: -90, icon: 'pin',
      colour: MARK_DEFAULTS.marker.colour, note: 'n'.repeat(ANNOTATION_LIMITS.note), tags: ['x'],
    });
    expect(a.items[1]).toMatchObject({ lon: 0, lat: 0, group: 'h', from: 12, entryId: 'entry-9' });
    expect(a.items[1]).not.toHaveProperty('to');
    expect(a.items[1]).not.toHaveProperty('extra');
    expect(a.items[2]).toMatchObject({ points: [[0, 0], [-81, 90]], width: ANNOTATION_LIMITS.width[0], style: 'solid' });
    expect(a.items[3]).toMatchObject({ id: 'z2', fill: ANNOTATION_LIMITS.fill[1] });
    expect(a.items[4]).toMatchObject({ text: 't'.repeat(ANNOTATION_LIMITS.text), size: ANNOTATION_LIMITS.size[1], style: 'regular', colour: '#00ff00' });
  });
  it('caps the counts', () => {
    const marker = { kind: 'marker', lon: 1, lat: 1 };
    const a = cleanAnnotations({
      groups: Array.from({ length: 100 }, (_, i) => ({ id: `g${i}`, name: `G${i}` })),
      items: [
        { kind: 'path', points: Array.from({ length: 5000 }, (_, i) => [i % 360, 0]) },
        ...Array.from({ length: 5000 }, () => marker),
      ],
    });
    expect(a.groups.length).toBe(ANNOTATION_LIMITS.groups);
    expect(a.groups[0].id).toBe(DEFAULT_GROUP);
    expect(a.items.length).toBe(ANNOTATION_LIMITS.items);
    expect((a.items[0] as Path).points.length).toBe(ANNOTATION_LIMITS.points);
    expect(new Set(a.items.map((x) => x.id)).size).toBe(ANNOTATION_LIMITS.items);
  });
});

describe('marks in the world file', () => {
  it('a new body has none, and an old file without the field opens', () => {
    const w = newWorld();
    expect(annotationsOf(currentBody(w))).toEqual(emptyAnnotations());
    const raw = JSON.parse(serializeWorld(w));
    delete raw.systems[0].bodies[0].annotations;
    const back = parseWorld(JSON.stringify(raw));
    expect(back.formatVersion).toBe(FORMAT_VERSION);
    expect(annotationsOf(currentBody(back))).toEqual(emptyAnnotations());
    expect(annotationsOf({})).toEqual(emptyAnnotations());
  });
  it('round trips through a file, each body with its own', () => {
    let w = newWorld('Continents', 7341);
    const home = w.current;
    w = addMoon(w, home, 11).world;
    const moon = w.current;
    const plane = addPlane(w, 15);
    w = plane.world;
    const mine = setGroupHidden(sample(), 'group-2', true);
    w = withBody(w, withAnnotations(findBody(w, home)!.body, mine));
    const moonMarks = addAnnotation(emptyAnnotations(), { kind: 'marker', lon: 1, lat: 2, name: 'Crater', icon: 'cave', from: -200, to: 1450, entryId: 'e1' }).annotations;
    w = withBody(w, withAnnotations(findBody(w, moon)!.body, moonMarks));
    const back = parseWorld(serializeWorld(w));
    expect(annotationsOf(findBody(back, home)!.body)).toEqual(mine);
    expect(annotationsOf(findBody(back, moon)!.body)).toEqual(moonMarks);
    expect(annotationsOf(findBody(back, plane.id!)!.body)).toEqual(emptyAnnotations());
    expect(back.systems).toEqual(w.systems);
    // Changing the planet through withBody keeps its moon's marks.
    const again = withBody(back, { ...findBody(back, home)!.body, name: 'Renamed' });
    expect(annotationsOf(findBody(again, moon)!.body)).toEqual(moonMarks);
  });
  it('a copied body takes its marks along and then goes its own way', () => {
    let w = newWorld();
    const home = w.current;
    w = withBody(w, withAnnotations(findBody(w, home)!.body, sample()));
    const copy = duplicateNode(w, home);
    w = copy.world;
    expect(annotationsOf(findBody(w, copy.id!)!.body)).toEqual(sample());
    const body = findBody(w, copy.id!)!.body;
    w = withBody(w, withAnnotations(body, deleteAnnotation(annotationsOf(body), annotationsOf(body).items[0].id)));
    expect(annotationsOf(findBody(w, home)!.body).items.length).toBe(4);
    expect(annotationsOf(findBody(w, copy.id!)!.body).items.length).toBe(3);
  });
  it('a broken annotations field does not stop the file opening', () => {
    const raw = JSON.parse(serializeWorld(newWorld()));
    raw.systems[0].bodies[0].annotations = { groups: [{ id: 5 }], items: [{ kind: 'zone', points: 'everywhere' }, { kind: 'label', lon: 1e99, lat: -1e99, text: 'Edge' }] };
    const a = annotationsOf(currentBody(parseWorld(JSON.stringify(raw))));
    expect(a.groups.length).toBe(1);
    expect(a.items).toEqual([{ kind: 'label', id: 'mark-1', group: DEFAULT_GROUP, text: 'Edge', lon: expect.any(Number), lat: -90, size: 20, colour: '#2b2118', style: 'regular' }]);
    expect(Math.abs((a.items[0] as Marker).lon)).toBeLessThanOrEqual(180);
  });
});

describe('geometry on the sphere', () => {
  it('turns longitude and latitude into a unit vector and back', () => {
    expect(lonLatToXYZ(0, 0)).toEqual([1, 0, 0]);
    expect(lonLatToXYZ(0, 90)[2]).toBeCloseTo(1, 12);
    for (const p of [[12, 34], [-170, -80], [179, 0.5]] as LonLat[]) {
      const back = xyzToLonLat(lonLatToXYZ(p[0], p[1]));
      expect(back[0]).toBeCloseTo(p[0], 9);
      expect(back[1]).toBeCloseTo(p[1], 9);
    }
  });
  it('measures along the great circle', () => {
    expect(angleBetween([0, 0], [90, 0])).toBeCloseTo(90, 9);
    expect(angleBetween([170, 0], [-170, 0])).toBeCloseTo(20, 9);
    expect(angleBetween([0, 80], [180, 80])).toBeCloseTo(20, 9);
  });
  it('interpolates the short way, over the pole and across the date line', () => {
    expect(interpolate([170, 0], [-170, 0], 0.5)[0]).toBeCloseTo(180, 6);
    const top = interpolate([0, 60], [180, 60], 0.5);
    expect(top[1]).toBeCloseTo(90, 6);
    // Half way from London to Tokyo is far north of both: the line curves.
    expect(interpolate([0, 51.5], [139.7, 35.7], 0.5)[1]).toBeGreaterThan(65);
  });
  it('draws a line with every corner in it and no step longer than asked', () => {
    const pts: LonLat[] = [[-100, 40], [100, 50], [170, -30]];
    const line = greatCircleLine(pts, false, 2);
    const corners = pts.map((p) => lonLatToXYZ(p[0], p[1]));
    for (const c of corners) expect(line.some((v) => Math.hypot(v[0] - c[0], v[1] - c[1], v[2] - c[2]) < 1e-12)).toBe(true);
    for (let i = 1; i < line.length; i++) {
      expect(Math.hypot(...line[i])).toBeCloseTo(1, 9);
      expect(angleBetween(xyzToLonLat(line[i - 1]), xyzToLonLat(line[i]))).toBeLessThanOrEqual(2 + 1e-6);
    }
    const ring = greatCircleLine(pts, true, 2);
    expect(ring[ring.length - 1]).toEqual(ring[0]);
    expect(ring.length).toBeGreaterThan(line.length);
    expect(greatCircleLine([], true)).toEqual([]);
    expect(greatCircleLine([[5, 5]], true)).toEqual([lonLatToXYZ(5, 5)]);
    // Opposite places have no single shortest way: the line just jumps, without NaN.
    for (const v of greatCircleLine([[0, 0], [180, 0]])) expect(v.every(Number.isFinite)).toBe(true);
  });
  it('finds the middle of a mark', () => {
    const a = sample();
    expect(annotationCentre(a.items[0])).toEqual([12.5, 40]);
    const z = annotationCentre(a.items[2] as Zone);
    expect(z[0]).toBeCloseTo(0, 6);
    expect(Math.abs(z[1])).toBeLessThan(10);
    const across = annotationCentre({ ...(a.items[1] as Path), points: [[170, 0], [-170, 0]] });
    expect(Math.abs(across[0])).toBeCloseTo(180, 6);
  });
});
