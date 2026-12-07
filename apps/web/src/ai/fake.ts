/**
 * A fake responder for the harness and tests: a `fetch` that answers Messages API requests the
 * way the model might, built from the entries in the request, so the panel can be tried without
 * a key or a network. It cites some real quotes (which check out) and one made-up quote (which
 * does not), so both outcomes show. Keys "bad", "rate" and "busy" give the matching errors.
 * Not used by the app.
 */

interface Req {
  model: string;
  system: { text: string }[] | string;
  messages: { role: string; content: string }[];
  output_config?: { format?: { schema: unknown } };
}

const pickSentence = (text: string, n = 0): string => {
  const s = (text.match(/[^.!?\n]{20,160}[.!?]/g) ?? []).map((x) => x.trim());
  return s.length ? s[n % s.length] : text.slice(0, 60);
};

function entriesOf(user: string): { id: string; text: string; title: string }[] {
  // Each entry's text, as the request gave it.
  return [...user.matchAll(/<entry id="([^"]+)">\n([\s\S]*?)\n<\/entry>/g)].map((m) => ({ id: m[1], text: m[2], title: /Title: (.*)/.exec(m[2])?.[1] ?? m[1] }));
}

/** The JSON (or text) the fake model replies with, by task. */
function reply(task: string, system: string, user: string): unknown {
  const es = entriesOf(user);
  const summary = (e: { text: string; title: string }) => /Summary: (.*)/.exec(e.text)?.[1] ?? /Article:\n([^\n]*)/.exec(e.text)?.[1] ?? e.title;
  const quote = (e: { text: string; title: string }, n = 0) => pickSentence(summary(e), n).replace(/[.!?]$/, '');
  const a = es[0], b = es[1] ?? es[0];
  switch (task) {
    case 'ask':
      if (!a) return { parts: [{ kind: 'opinion', text: 'The entries do not say.', sources: [] }] };
      return {
        parts: [
          { kind: 'lore', text: `${a.title}: ${summary(a)}`, sources: [{ entry_id: a.id, quote: quote(a) }] },
          ...(b !== a ? [{ kind: 'lore', text: `It is tied to ${b.title}.`, sources: [{ entry_id: b.id, quote: quote(b) }] }] : []),
          { kind: 'lore', text: `${a.title} was once ruled by a council of nine.`, sources: [{ entry_id: a.id, quote: 'ruled by a council of nine elders' }] },
          { kind: 'opinion', text: `The two seem to have grown up together, judging by their dates.`, sources: [] },
          { kind: 'improvised', text: `A rivalry over the salt trade could explain why they drifted apart.`, sources: [] },
        ],
      };
    case 'review': {
      const id = /entry under review \(id ([^)]+)\)/.exec(system)?.[1] ?? a?.id ?? '';
      const own = es.find((e) => e.id === id) ?? a;
      const other = es.find((e) => e.id !== id) ?? b;
      const article = /Article:\n([\s\S]*?)(?:\nChronicle:|$)/.exec(own?.text ?? '')?.[1] ?? summary(own ?? { text: '', title: '' });
      return {
        notes: [
          { kind: 'contradiction', text: `This may not fit what ${other?.title} says.`, passage: pickSentence(article, 0).replace(/[.!?]$/, ''), sources: other ? [{ entry_id: other.id, quote: quote(other) }] : [] },
          { kind: 'contradiction', text: 'It says the road closed for good, but another entry has it open later.', passage: 'the road closed for good', sources: [{ entry_id: other?.id ?? '', quote: 'the road was opened again in spring' }] },
          { kind: 'gap', text: 'It does not say who built it, or when it began.', passage: '', sources: [] },
          { kind: 'style', text: 'The second paragraph repeats the first. One sentence would do.', passage: pickSentence(article, 1).replace(/[.!?]$/, ''), sources: [] },
        ],
      };
    }
    case 'rewrite': {
      const p = /<passage>\n([\s\S]*?)\n<\/passage>/.exec(user)?.[1] ?? '';
      if (/Task: rewrite\. Make it shorter/.test(system)) return p.split(/(?<=[.!?])\s+/).slice(0, Math.max(1, Math.ceil(p.split(/(?<=[.!?])\s+/).length / 2))).join(' ');
      if (/Task: rewrite\. Fix/.test(system)) return p.replace(/\s+/g, ' ').replace(/ ,/g, ',');
      if (/Task: rewrite\. Make it fuller/.test(system)) return `${p} In the long winters, travellers from Harrowmere spoke of it with awe.`;
      return `It is said that ${p.charAt(0).toLowerCase()}${p.slice(1)}`;
    }
    case 'draft': {
      const notes = /<notes>\n([\s\S]*?)\n<\/notes>/.exec(user)?.[1] ?? '';
      const about = /about the entry with id [^ ]+ \("([^"]+)"\)/.exec(system)?.[1];
      const title = about ?? (notes.split(/[.\n]/)[0].trim().slice(0, 40) || 'New entry');
      return {
        title, kind: 'note', summary: `${title} is a matter of the ${a?.title ?? 'world'}.`,
        body: `${title} is known chiefly from the records of [[${a?.title ?? title}]].\n\n## History\n${a ? summary(a) : notes}\n\n## Legacy\nIts memory lives on in [[${b?.title ?? title}]] and in the songs of [[Nowhere Hall]].`,
        sources: a ? [{ entry_id: a.id, quote: quote(a) }] : [],
        invented: ['The songs about it.', 'Nowhere Hall.'],
      };
    }
    case 'names': {
      const roots = [...(/Roots \(meaning=word\): (.*)/.exec(system)?.[1] ?? '').matchAll(/(\w+)=/g)].map((m) => m[1]);
      const n = Number(/Suggest (\d+) names/.exec(system)?.[1] ?? 6);
      const pick = (i: number) => roots[(i * 37 + 11) % roots.length];
      return { names: Array.from({ length: n }, (_, i) => ({ roots: i % 3 === 0 ? [pick(i)] : [pick(i), pick(i + 5)], why: `${pick(i)} suits the brief.` })) };
    }
    case 'fields': {
      const art = /<article[^>]*>\n([\s\S]*?)\n<\/article>/.exec(user)?.[1] ?? '';
      const sentences = art.match(/[^.!?\n]+[.!?]/g)?.map((s) => s.trim()) ?? [];
      const withYear = sentences.find((s) => /\b\d{2,4}\b/.test(s));
      const links = [...art.matchAll(/\[\[([^\]|]+)\]\]/g)].map((m) => m[1]);
      return {
        kind: { value: 'note', sentence: sentences[0] ?? '' },
        dates: withYear ? [{ which: 'from', year: Number(/\b(\d{2,4})\b/.exec(withYear)![1]), sentence: withYear }] : [],
        fields: [{ name: 'members wear', value: 'grey', sentence: sentences.find((s) => /grey/.test(s)) ?? 'They dress in grey.' }],
        relations: links.slice(0, 3).map((t) => ({ label: 'at', target: t, sentence: sentences.find((s) => s.includes(t)) ?? `It stood near ${t}.` })),
      };
    }
    default:
      return 'I am a fake responder.';
  }
}

/** A fetch that answers like the Messages API after `delay` ms. */
export function fakeFetch(delay = 500): typeof fetch {
  return async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    await new Promise((r) => setTimeout(r, delay));
    const headers = new Headers(init?.headers);
    const key = headers.get('x-api-key') ?? (headers.get('authorization') ?? '').replace(/^Bearer /, '');
    const err = (status: number, type: string, message: string) =>
      new Response(JSON.stringify({ type: 'error', error: { type, message } }), { status, headers: { 'content-type': 'application/json', 'retry-after-ms': '5' } });
    if (key === 'bad') return err(401, 'authentication_error', 'invalid x-api-key');
    if (key === 'rate') return err(429, 'rate_limit_error', 'Number of request tokens has exceeded your per-minute rate limit');
    if (key === 'busy') return err(529, 'overloaded_error', 'Overloaded');
    if (key === 'offline') throw new TypeError('Failed to fetch');
    const body = JSON.parse(String(init?.body ?? '{}')) as Req;
    const system = typeof body.system === 'string' ? body.system : body.system.map((s) => s.text).join('\n');
    const user = body.messages.map((m) => m.content).join('\n');
    const task = /Task: (\w+)\./.exec(system)?.[1] ?? '';
    const out = reply(task, system, user);
    const text = typeof out === 'string' ? out : JSON.stringify(out);
    const message = {
      id: 'msg_fake', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text }],
      stop_reason: 'end_turn', stop_sequence: null, stop_details: null,
      usage: { input_tokens: Math.ceil((system.length + user.length) / 4), output_tokens: Math.ceil(text.length / 4), cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    };
    return new Response(JSON.stringify(message), { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_fake' } });
  };
}
