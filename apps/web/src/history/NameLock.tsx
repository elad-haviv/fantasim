import { useEffect, useState } from 'react';
import { SIM_LIMITS } from '@fantasim/core';
import { nameOf } from '@fantasim/sim';
import { canLockName } from './peoples';
import { useHistory } from './useHistory';

/**
 * Rename and Lock name, for anything the history names. A locked name is the user's own: the entity
 * carries it in every year and in every sentence, whatever the history would have called it. Names never
 * steer the history, so nothing is run again. The lock is kept in the world file and can be undone.
 */
export function NameLock({ id, name, className = 'name-lock' }: { id: string; name: string; className?: string }) {
  const H = useHistory();
  const [text, setText] = useState<string | null>(null);
  useEffect(() => setText(null), [id]);
  if (!H.canRename || !canLockName(id)) return null;
  const locked = H.lockedName(id);
  // The name as the history writes it in the year on show (not the card's title, which may begin with a capital).
  const h = H.history ?? H.kept;
  const own = h && h.index[id] ? nameOf(h, id, H.year) : name;
  if (text !== null) {
    const clean = text.trim();
    return (
      <form
        className={className + ' editing'}
        onSubmit={(e) => {
          e.preventDefault();
          if (clean) H.rename(id, clean);
          setText(null);
        }}
      >
        <input
          type="text"
          autoFocus
          value={text}
          maxLength={SIM_LIMITS.name}
          aria-label={`New name for ${name}`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // The map and time bar keys are not for a name being typed.
            e.stopPropagation();
            if (e.key === 'Escape') setText(null);
          }}
        />
        <button type="submit" className="primary" disabled={!clean} title="Use this name in every year">
          Save
        </button>
        <button type="button" onClick={() => setText(null)}>
          Cancel
        </button>
      </form>
    );
  }
  return (
    <div className={className}>
      <button type="button" onClick={() => setText(own)} title="Give this a name of your own. It is used in every year and every sentence.">
        Rename
      </button>
      {locked === null ? (
        <button type="button" aria-pressed="false" onClick={() => H.rename(id, own)} title="Keep this name in every year, whatever the history would call it later">
          Lock name
        </button>
      ) : (
        <button type="button" className="on" aria-pressed="true" onClick={() => H.rename(id, '')} title="Let the history name it again">
          Unlock name
        </button>
      )}
      {locked !== null && <span className="name-locked">Name locked</span>}
    </div>
  );
}
