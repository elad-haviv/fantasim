/**
 * Wikilinks in an article: `[[Name]]` and `[[Name|shown text]]`. The target is an entry's title, one of its
 * other names, or its id (`[[st:120:40]]`), so a link written to a name keeps working after a rename.
 */

export interface Wikilink {
  /** What the link points at, trimmed: a title, an alias or an id. */
  target: string;
  /** The text shown for it. */
  shown: string;
  /** Where the whole `[[…]]` starts and ends in the text. */
  start: number;
  end: number;
}

const LINK = /\[\[([^[\]|\n]+?)(?:\|([^[\]\n]*))?\]\]/g;

/** Every wikilink in a text, in order. Broken ones (`[[`, `[[]]`, across a line) are left as they are. */
export function parseWikilinks(text: string): Wikilink[] {
  const out: Wikilink[] = [];
  if (!text.includes('[[')) return out;
  for (const m of text.matchAll(LINK)) {
    const target = m[1].trim();
    if (!target) continue;
    const shown = m[2] !== undefined && m[2].trim() ? m[2].trim() : target;
    out.push({ target, shown, start: m.index, end: m.index + m[0].length });
  }
  return out;
}

/**
 * The half-typed link the caret is in, for autocomplete: the text typed since `[[`, and where it starts.
 * Null when the caret is not inside an open `[[`.
 */
export function openLinkAt(text: string, caret: number): { query: string; from: number } | null {
  const before = text.slice(0, caret);
  const open = before.lastIndexOf('[[');
  if (open < 0) return null;
  const typed = before.slice(open + 2);
  if (/[\]\n|]/.test(typed) || typed.length > 80) return null;
  return { query: typed, from: open };
}

/** The text with the half-typed link from `from` to `caret` replaced by a whole one. Returns the new text and caret. */
export function completeLink(text: string, from: number, caret: number, title: string): { text: string; caret: number } {
  // A `]]` already typed after the caret is used rather than doubled.
  const after = text.slice(caret);
  const closes = after.startsWith(']]') ? 2 : 0;
  const link = `[[${title}]]`;
  return { text: text.slice(0, from) + link + after.slice(closes), caret: from + link.length };
}

/** Case and spacing folded, for matching names. */
export const fold = (s: string): string => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The text with every link to one name pointed at another: `[[Old]]` becomes `[[New]]` and `[[Old|shown]]`
 * becomes `[[New|shown]]`. Links by id, and links to other names, are left as they are.
 */
export function renameLinks(text: string, from: string, to: string): string {
  const k = fold(from);
  if (!k || !text.includes('[[')) return text;
  let out = '', at = 0;
  for (const w of parseWikilinks(text)) {
    if (fold(w.target) !== k) continue;
    const raw = text.slice(w.start, w.end);
    const pipe = raw.indexOf('|');
    out += text.slice(at, w.start) + `[[${to}${pipe >= 0 ? raw.slice(pipe, -2) : ''}]]`;
    at = w.end;
  }
  return at ? out + text.slice(at) : text;
}
