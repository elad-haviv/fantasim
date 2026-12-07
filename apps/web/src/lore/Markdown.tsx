/**
 * A small Markdown reader for articles: headings, paragraphs, lists, quotes, rules, bold, italic, code and
 * [[wikilinks]]. It builds React elements, never HTML from text, so an article cannot put anything into the page.
 */
import type { ReactNode } from 'react';
import type { LoreEntry } from './types';

export interface LinkTarget {
  resolve: (target: string) => LoreEntry | undefined;
  onOpen: (id: string) => void;
  /** The year in view: a link to something not yet in the world is shown as such. */
  year: number;
}

const INLINE = /(\[\[[^[\]\n]+?\]\])|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*|_[^_\n]+_)|(`[^`\n]+`)/g;

function inline(text: string, link: LinkTarget, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0, n = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    const k = `${key}-${n++}`;
    if (m[1]) {
      const inner = t.slice(2, -2);
      const bar = inner.indexOf('|');
      const target = (bar < 0 ? inner : inner.slice(0, bar)).trim();
      const shown = (bar < 0 ? inner : inner.slice(bar + 1)).trim() || target;
      const e = link.resolve(target);
      if (e) {
        const later = e.exists === false;
        out.push(
          <button key={k} type="button" className={'link wikilink' + (later ? ' later' : '')} onClick={() => link.onOpen(e.id)} title={later ? `${e.title}: not yet in the world in year ${link.year}` : `Open ${e.title}`}>
            {shown}
          </button>,
        );
      } else {
        out.push(
          <span key={k} className="wikilink missing" title={`No entry is called “${target}” yet`}>
            {shown}
          </span>,
        );
      }
    } else if (m[2]) out.push(<strong key={k}>{inline(t.slice(2, -2), link, k)}</strong>);
    else if (m[3]) out.push(<em key={k}>{inline(t.slice(1, -1), link, k)}</em>);
    else out.push(<code key={k}>{t.slice(1, -1)}</code>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** An article as elements. */
export function Markdown({ text, link }: { text: string; link: LinkTarget }) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0, b = 0;
  while (i < lines.length) {
    const line = lines[i];
    const key = `b${b++}`;
    if (!line.trim()) {
      i++;
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      const level = h[1].length;
      const content = inline(h[2], link, key);
      blocks.push(level === 1 ? <h3 key={key}>{content}</h3> : level === 2 ? <h4 key={key}>{content}</h4> : <h5 key={key}>{content}</h5>);
      i++;
      continue;
    }
    if (/^(-{3,}|\*{3,})\s*$/.test(line)) {
      blocks.push(<hr key={key} />);
      i++;
      continue;
    }
    if (/^\s*[-*]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items: ReactNode[] = [];
      while (i < lines.length && (ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*]\s+/).test(lines[i])) {
        items.push(<li key={i}>{inline(lines[i].replace(/^\s*(?:[-*]|\d+[.)])\s+/, ''), link, `${key}-${i}`)}</li>);
        i++;
      }
      blocks.push(ordered ? <ol key={key}>{items}</ol> : <ul key={key}>{items}</ul>);
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) quote.push(lines[i++].replace(/^>\s?/, ''));
      blocks.push(<blockquote key={key}>{inline(quote.join(' '), link, key)}</blockquote>);
      continue;
    }
    // A paragraph runs to a blank line or to the start of another kind of block.
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|>|\s*[-*]\s+|\s*\d+[.)]\s+|-{3,}\s*$)/.test(lines[i])) para.push(lines[i++]);
    if (!para.length) para.push(lines[i++]);
    blocks.push(<p key={key}>{inline(para.join(' '), link, key)}</p>);
  }
  return <div className="lore-prose">{blocks}</div>;
}
