/**
 * Everything the app keeps about your marks while you work: the tool in hand, what is selected, the shape being
 * drawn and the group new marks go into. The marks themselves live in the world, on the body, and every change goes
 * through `changeBody`, so it lands in the undo history like any other change.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_GROUP, addAnnotation, annotationCentre, annotationsOf, deleteAnnotation, deletePoint, findAnnotation,
  minPoints, setGroupHidden, withAnnotations,
  type Annotation, type Annotations, type Body, type LonLat,
} from '@fantasim/core';
import type { View } from '@fantasim/render';
import type { MapMarks } from '../MapView';
import type { Draft, Tool } from './draw';
import { TOOLS } from './ToolStrip';

/** The lines the Keys sheet gets for the map tools. */
export const MARK_KEYS: [string, string][] = [
  ['V  M  P  Z  L', 'Map tools: Select, Marker, Path, Zone, Label'],
  ['Click', 'With a tool: place a marker or label, or add a point. With Select: pick a mark'],
  ['Drag a mark', 'Move a marker, a label, a whole path or zone, or one of its points'],
  ['Enter', 'Finish the path or zone being drawn; place a marker or label at the middle of the map'],
  ['Backspace', 'Take back the last point while drawing'],
  ['Delete', 'Delete the selected mark, or its chosen point'],
];

const RAD = Math.PI / 180;
/** The corners of a path or zone, or null for anything else. */
const pointsOf = (a: Annotations, id: string): LonLat[] | null => {
  const item = findAnnotation(a, id);
  return item && (item.kind === 'path' || item.kind === 'zone') ? item.points : null;
};

export function useMarks(opts: {
  body: Body;
  /** Which map the tool, the shape being drawn and the selection belong to: the world and the body. Another world's body with the same id is another map. */
  scope: string;
  changeBody: (b: Body, tag?: string, held?: boolean) => void;
  view: View;
  setView: (v: View) => void;
  say: (text: string, bad?: boolean) => void;
}) {
  const { body, changeBody, say, scope } = opts;
  const data = annotationsOf(body);
  const [tool, setToolState] = useState<Tool>('select');
  // What is selected, drawn and aimed at belongs to one body's map: on another body it simply does not apply.
  // `pts` is the list of corners the chosen corner was counted in. Undo and redo put another list in its place, and
  // the corner with that number may then be a different one, so the choice only holds while the list is the same.
  const [sel, setSel] = useState<{ body: string; id: string; vertex: number | null; pts: LonLat[] | null } | null>(null);
  const [draftState, setDraft] = useState<{ body: string; draft: Draft } | null>(null);
  const [groupState, setGroupState] = useState<{ body: string; group: string }>({ body: scope, group: DEFAULT_GROUP });

  /** Put the tool down and let go of the shape being drawn and of the selection: for a world that has just been opened. */
  const reset = useCallback(() => {
    setToolState('select');
    setDraft(null);
    setSel(null);
  }, []);
  // Another world or another body: nothing of the last map's drawing carries over, the tool included.
  const lastScope = useRef(scope);
  useEffect(() => {
    if (lastScope.current === scope) return;
    lastScope.current = scope;
    reset();
  }, [scope, reset]);

  const selected = sel && sel.body === scope ? findAnnotation(data, sel.id) : null;
  const vertex = selected && sel && (selected.kind === 'path' || selected.kind === 'zone') && sel.vertex !== null && sel.pts === selected.points && sel.vertex < selected.points.length ? sel.vertex : null;
  // The marks as of the newest change made here, which can be ahead of the last render within one pointer event.
  const dataNow = useRef(data);
  dataNow.current = data;
  const draft = draftState && draftState.body === scope && draftState.draft.kind === tool ? draftState.draft : null;
  const group = groupState.body === scope && data.groups.some((g) => g.id === groupState.group) ? groupState.group : DEFAULT_GROUP;

  const change = useCallback(
    (a: Annotations, tag?: string, held?: boolean) => {
      dataNow.current = a;
      // A change made here (a corner dragged, the shape moved, a setting) keeps the chosen corner chosen.
      setSel((s) => (s && s.body === scope && s.vertex !== null ? { ...s, pts: pointsOf(a, s.id) } : s));
      changeBody(withAnnotations(body, a), tag, held);
    },
    [body, changeBody],
  );
  /** A change made by dragging on the map: one undo step for the whole drag. */
  const drag = useCallback((a: Annotations, tag: string) => change(a, tag, true), [change]);
  const select = useCallback(
    (id: string | null, v: number | null = null) => setSel(id ? { body: scope, id, vertex: v, pts: v === null ? null : pointsOf(dataNow.current, id) } : null),
    [scope],
  );
  const deselect = useCallback(() => setSel(null), []);
  const setVertex = useCallback((v: number | null) => setSel((s) => (s ? { ...s, vertex: v, pts: v === null ? null : pointsOf(dataNow.current, s.id) } : s)), []);
  const setGroup = useCallback((g: string) => setGroupState({ body: scope, group: g }), [scope]);
  const setTool = useCallback((t: Tool) => {
    setToolState(t);
    setDraft(null);
    if (t !== 'select') setSel(null);
  }, []);
  const cancel = useCallback(() => setTool('select'), [setTool]);

  /** Add a mark to the group new marks go into, select it and go back to the Select tool. */
  const add = useCallback(
    (draftMark: Parameters<typeof addAnnotation>[1]) => {
      // A mark placed into a hidden group would vanish as it lands, so the group is shown.
      const shown = setGroupHidden(data, group, false);
      const added = addAnnotation(shown, { ...draftMark, group });
      if (!added.id) return say('This map is full: it cannot hold more marks.', true);
      change(added.annotations);
      setToolState('select');
      setDraft(null);
      setSel({ body: scope, id: added.id, vertex: null, pts: null });
    },
    [data, group, change, say, scope],
  );
  const finish = useCallback(() => {
    if (!draft) return;
    const need = minPoints(draft.kind);
    if (draft.points.length < need) {
      return say(draft.kind === 'zone' ? 'A zone needs at least three corners. Click the map to add more.' : 'A path needs at least two points. Click the map to add more.');
    }
    add({ kind: draft.kind, points: draft.points });
  }, [draft, add, say]);
  const place = useCallback(
    (lon: number, lat: number) => {
      if (tool === 'marker' || tool === 'label') add({ kind: tool, lon, lat });
      else if (tool === 'path' || tool === 'zone') {
        setDraft({ body: scope, draft: { kind: tool, points: [...(draft?.points ?? []), [lon, lat] as LonLat] } });
      }
    },
    [tool, draft, add, scope],
  );
  /** Delete the chosen point of the selected shape, or the selected mark itself. */
  const remove = useCallback(() => {
    if (!selected) return;
    if (vertex !== null && (selected.kind === 'path' || selected.kind === 'zone') && selected.points.length > minPoints(selected.kind)) {
      change(deletePoint(data, selected.id, vertex));
      return setVertex(null);
    }
    change(deleteAnnotation(data, selected.id));
    setSel(null);
  }, [selected, vertex, data, change, setVertex]);

  // Flying the map to a mark: a short glide the short way round, or a jump when motion is not wanted.
  const fly = useRef(0);
  const live = useRef(opts);
  live.current = opts;
  const stopFly = useCallback(() => {
    cancelAnimationFrame(fly.current);
    fly.current = 0;
  }, []);
  useEffect(() => stopFly, [stopFly]);
  const flyTo = useCallback(
    (to: LonLat) => {
      stopFly();
      const from = live.current.view;
      const lon = to[0] * RAD, lat = to[1] * RAD;
      const dLon = Math.atan2(Math.sin(lon - from.lon), Math.cos(lon - from.lon));
      const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      const start = performance.now();
      const step = (now: number) => {
        const t = still ? 1 : Math.min(1, (now - start) / 420);
        const k = t * t * (3 - 2 * t);
        const v = live.current.view;
        live.current.setView({ ...v, lon: from.lon + dLon * k, lat: from.lat + (lat - from.lat) * k });
        fly.current = t < 1 ? requestAnimationFrame(step) : 0;
      };
      fly.current = requestAnimationFrame(step);
    },
    [stopFly],
  );
  /** From the list: select a mark, show its group if it is hidden, and go to it. */
  const open = useCallback(
    (item: Annotation) => {
      const shown = setGroupHidden(data, item.group, false);
      if (shown !== data) change(shown);
      setToolState('select');
      setDraft(null);
      setSel({ body: scope, id: item.id, vertex: null, pts: null });
      flyTo(annotationCentre(item));
    },
    [data, change, scope, flyTo],
  );

  /** One step back for Esc: stop drawing, then put the tool down, then let go of the selection. False when there was nothing to step back from. */
  const escape = useCallback((): boolean => {
    if (tool !== 'select') return setTool('select'), true;
    if (selected && vertex !== null) return setVertex(null), true;
    if (selected) return setSel(null), true;
    return false;
  }, [tool, selected, vertex, setTool, setVertex]);

  /** The keys of the map tools. True when the key was one of them. */
  const key = useCallback(
    (e: KeyboardEvent): boolean => {
      const k = e.key.toLowerCase();
      const picked = TOOLS.find((t) => t.key.toLowerCase() === k);
      if (picked) return setTool(picked.value), true;
      if (e.key === 'Enter') {
        // On a button, Enter presses the button.
        if ((e.target as HTMLElement | null)?.tagName === 'BUTTON') return false;
        if (tool === 'path' || tool === 'zone') return finish(), true;
        if (tool === 'marker' || tool === 'label') return place(live.current.view.lon / RAD, live.current.view.lat / RAD), true;
        return false;
      }
      if (e.key === 'Backspace' && draft) {
        setDraft(draft.points.length > 1 ? { body: scope, draft: { ...draft, points: draft.points.slice(0, -1) } } : null);
        return true;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected) return remove(), true;
      return false;
    },
    [tool, draft, selected, setTool, finish, place, remove, scope],
  );

  const selectedId = selected?.id ?? null;
  const map: MapMarks = useMemo(
    () => ({ data, tool, selected: selectedId, vertex, draft, onChange: drag, onSelect: select, onPlace: place, onFinish: finish }),
    [data, tool, selectedId, vertex, draft, drag, select, place, finish],
  );

  return {
    data, tool, selected, vertex, draft, group, map,
    setTool, setGroup, setVertex, change, open, finish, cancel, remove, deselect, escape, key, stopFly, reset,
  };
}
