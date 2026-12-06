import { useCallback, useReducer, useRef } from 'react';
import type { WorldFile } from '@fantasim/core';

export interface History {
  past: WorldFile[];
  present: WorldFile;
  future: WorldFile[];
}

export type Action =
  | { kind: 'set'; world: WorldFile; merge: boolean }
  | { kind: 'quiet'; world: WorldFile }
  | { kind: 'replace'; world: WorldFile }
  | { kind: 'undo' }
  | { kind: 'redo' };

const LIMIT = 100;

/** The undo history as a pure step, so it can be tested without a browser. */
export function reduce(h: History, a: Action): History {
  switch (a.kind) {
    case 'set':
      if (a.world === h.present) return h;
      // A merged step (the same slider still being dragged) updates the present without a new undo step.
      return a.merge
        ? { ...h, present: a.world, future: [] }
        : { past: [...h.past.slice(-LIMIT + 1), h.present], present: a.world, future: [] };
    case 'quiet':
      // A change that is not worth an undo step, such as which map is open.
      return { ...h, present: a.world };
    case 'replace':
      // Only for the world picked up at the start of a visit, when there is nothing yet to go back to.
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

  const setWorld = useCallback((world: WorldFile, tag = '', held = false) => {
    const now = Date.now();
    // `held` is for a drag with the pointer down: its tag is its own, so it stays one step however slowly it goes.
    const merge = tag !== '' && tag === last.current.tag && (held || now - last.current.at < 900);
    last.current = { tag, at: now };
    dispatch({ kind: 'set', world, merge });
  }, []);
  const nudgeWorld = useCallback((world: WorldFile) => {
    last.current = { tag: '', at: 0 };
    dispatch({ kind: 'quiet', world });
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

  return { world: h.present, canUndo: h.past.length > 0, canRedo: h.future.length > 0, setWorld, nudgeWorld, replaceWorld, undo, redo };
}
