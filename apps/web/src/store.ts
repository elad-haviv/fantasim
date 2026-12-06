import { useCallback, useReducer, useRef } from 'react';
import type { Body, WorldFile } from '@fantasim/core';

interface History {
  past: WorldFile[];
  present: WorldFile;
  future: WorldFile[];
}

type Action =
  | { kind: 'set'; world: WorldFile; merge: boolean }
  | { kind: 'replace'; world: WorldFile }
  | { kind: 'undo' }
  | { kind: 'redo' };

const LIMIT = 100;

function reduce(h: History, a: Action): History {
  switch (a.kind) {
    case 'set':
      if (a.world === h.present) return h;
      // A merged step (the same slider still being dragged) updates the present without a new undo step.
      return a.merge
        ? { ...h, present: a.world, future: [] }
        : { past: [...h.past.slice(-LIMIT + 1), h.present], present: a.world, future: [] };
    case 'replace':
      return { past: [], present: a.world, future: [] };
    case 'undo':
      if (!h.past.length) return h;
      return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] };
    case 'redo':
      if (!h.future.length) return h;
      return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) };
  }
}

/**
 * The open world with undo and redo. `tag` names what is being changed: quick
 * repeated changes with the same tag (a slider drag) count as one undo step.
 */
export function useWorld(initial: WorldFile) {
  const [h, dispatch] = useReducer(reduce, { past: [], present: initial, future: [] });
  const last = useRef({ tag: '', at: 0 });

  const setWorld = useCallback((world: WorldFile, tag = '') => {
    const now = Date.now();
    const merge = tag !== '' && tag === last.current.tag && now - last.current.at < 900;
    last.current = { tag, at: now };
    dispatch({ kind: 'set', world, merge });
  }, []);
  const replaceWorld = useCallback((world: WorldFile) => {
    last.current = { tag: '', at: 0 };
    dispatch({ kind: 'replace', world });
  }, []);
  const undo = useCallback(() => {
    last.current = { tag: '', at: 0 };
    dispatch({ kind: 'undo' });
  }, []);
  const redo = useCallback(() => {
    last.current = { tag: '', at: 0 };
    dispatch({ kind: 'redo' });
  }, []);

  return { world: h.present, canUndo: h.past.length > 0, canRedo: h.future.length > 0, setWorld, replaceWorld, undo, redo };
}

export function currentBody(world: WorldFile): Body {
  return world.bodies[world.current] ?? world.bodies[0];
}

export function withBody(world: WorldFile, body: Body): WorldFile {
  const bodies = world.bodies.slice();
  bodies[world.current] = body;
  return { ...world, bodies };
}
