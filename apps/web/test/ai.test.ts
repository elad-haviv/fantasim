import { describe, expect, it } from 'vitest';
import { cleanSim, newBody } from '@fantasim/core';
import { createHistory, runTo, type History } from '@fantasim/sim';
import { buildTerrain } from '@fantasim/terrain';
import { callClaude } from '../src/ai/client';
import { fakeFetch } from '../src/ai/fake';
import { costOf } from '../src/ai/models';
import { entryText, normalise, quoteFound, retrieve } from '../src/ai/retrieve';
import { askLore, draftEntry, namesWithoutModel, proposeFields, reviewEntry, rewritePassage, suggestNames } from '../src/ai/tasks';
import { fakeIndex } from '../src/graph/fake';

const terrain = buildTerrain({ ...newBody('Continents', 7341), cells: 4000 });
const h: History = runTo(createHistory(terrain, cleanSim({ seed: 11, peoples: 3, runTo: 400 })), terrain, 400);
const index = fakeIndex(h, 400);
const town = [...index.entries.values()].find((e) => e.kind === 'settlement' && e.to === null)!;

/** A fetch that records the request and answers with a canned message. */
function recorder(reply: unknown, status = 200) {
  const seen: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({ url: String(input), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
    const text = typeof reply === 'string' ? reply : JSON.stringify(reply);
    const body = status === 200
      ? { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }
      : { type: 'error', error: { type: 'x', message: 'nope' } };
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'retry-after-ms': '1' } });
  }) as typeof fetch;
  return { f, seen };
}

describe('the API call', () => {
  it('sends the key, the browser header and structured output, and reads the usage', async () => {
    const r = recorder({ ok: true });
    const res = await callClaude<{ ok: boolean }>({ key: 'sk-test', model: 'claude-opus-5-5', system: 'S', user: 'U', schema: { type: 'object' }, fetch: r.f });
    const req = r.seen[0];
    expect(req.url).toBe('https://api.anthropic.com/v1/messages');
    // SDK 1.x sends the key as a bearer token.
    expect(req.headers.get('authorization')).toBe('Bearer sk-test');
    expect(req.headers.get('anthropic-dangerous-direct-browser-access')).toBe('true');
    expect(req.headers.get('anthropic-version')).toBeTruthy();
    expect(req.headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    expect(req.body.model).toBe('claude-opus-5-5');
    expect(req.body.fallbacks).toBe('default');
    expect(req.body.output_config).toEqual({ effort: 'medium', format: { type: 'json_schema', schema: { type: 'object' } } });
    expect(req.body.messages).toEqual([{ role: 'user', content: 'U' }]);
    expect(req.body).not.toHaveProperty('thinking');
    expect(res.json).toEqual({ ok: true });
    expect(res.usage).toEqual({ input: 1000, output: 200, cacheRead: 0, cacheWrite: 0 });
    expect(res.cost).toBeCloseTo((1000 * 4 + 200 * 20) / 1e6);
  });

  it('leaves the fallback off for models that do not take it', async () => {
    const r = recorder('hi');
    await callClaude({ key: 'k', model: 'claude-haiku-5-5', system: 'S', user: 'U', fetch: r.f });
    expect(r.seen[0].headers.get('anthropic-beta')).toBeNull();
    expect(r.seen[0].body).not.toHaveProperty('fallbacks');
  });

  it('says what went wrong in plain words, and never asks without a key', async () => {
    await expect(callClaude({ key: '', model: 'm', system: '', user: '' })).rejects.toThrow(/Add your Anthropic key/);
    const cases: [number, RegExp][] = [[401, /key was not accepted/], [429, /Too many requests/], [529, /busy/], [403, /may not use that model/]];
    for (const [status, msg] of cases) {
      await expect(callClaude({ key: 'sk-ant-secret123', model: 'claude-haiku-5-5', system: '', user: '', fetch: recorder({}, status).f })).rejects.toThrow(msg);
    }
    await expect(callClaude({ key: 'offline', model: 'claude-haiku-5-5', system: '', user: '', fetch: fakeFetch(0) })).rejects.toThrow(/Could not reach/);
  });

  it('prices calls by model', () => {
    expect(costOf({ input: 1e6, output: 1e6, cacheRead: 0, cacheWrite: 0 }, 'claude-haiku-5-5')).toBeCloseTo(0.6);
    expect(costOf({ input: 0, output: 0, cacheRead: 1e6, cacheWrite: 0 }, 'claude-opus-5-5')).toBeCloseTo(0.4);
  });
});

describe('quotes', () => {
  it('match word for word after white space is evened out, and nothing looser', () => {
    const src = 'The Salt Road ran from A to B.\n\nMerchants   carried “salt” and iron along it every spring.';
    expect(quoteFound('Merchants carried "salt" and iron along it', src)).toBe(true);
    expect(quoteFound('merchants carried "salt" and iron', src)).toBe(false); // case counts
    expect(quoteFound('Merchants carried salt and iron', src)).toBe(false);
    expect(quoteFound('ran from', src)).toBe(false); // too short to count
    expect(normalise('a—b  c')).toBe('a-b c');
  });

  it('picks entries the question names, their neighbours, and stays in budget', () => {
    const r = retrieve(index, `What happened in ${town.title}?`, { budget: 3000 });
    expect(r.entries[0].id).toBe(town.id);
    expect(r.tokens).toBeLessThanOrEqual(3000);
    expect(r.entries.length).toBeGreaterThan(1);
    expect(r.context).toContain(`<entry id="${town.id}">`);
    expect(r.texts.get(town.id)).toBe(entryText(index, town));
  });
});

describe('tasks, against the fake responder', () => {
  const c = { key: 'k', model: 'claude-opus-5-5', fetch: fakeFetch(0) };

  it('ask: real quotes are lore, a made-up one is shown as opinion, and the rest keep their kind', async () => {
    const { result, call } = await askLore(index, `Tell me about ${town.title}`, c);
    expect(result.find((p) => p.status === 'quoted')!.sources[0].verified).toBe(true);
    const made = result.find((p) => p.text.includes('council of nine'))!;
    expect(made.status).toBe('unsupported');
    expect(made.sources[0].verified).toBe(false);
    expect(result.some((p) => p.status === 'opinion')).toBe(true);
    expect(result.some((p) => p.status === 'improvised')).toBe(true);
    expect(call!.usage.input).toBeGreaterThan(100);
  });

  it('review: a contradiction stands only if both sides are found', async () => {
    const note = [...index.entries.values()].find((e) => e.kind === 'note' && e.body)!;
    const { result } = await reviewEntry(index, note.id, c);
    const [first, second] = result.filter((n) => n.kind === 'contradiction');
    expect(first.backed).toBe(true);
    expect(second.backed).toBe(false);
  });

  it('rewrite: returns text and flags names that are new', async () => {
    const { result } = await rewritePassage(index, 'The road was long. It was cold. Snow fell often. Few travelled.', 'expand', c);
    expect(result.text).toContain('The road was long.');
    expect(result.newNames).toContain('Harrowmere');
  });

  it('draft: marked as a draft, with broken links and inventions listed', async () => {
    const { result } = await draftEntry(index, { notes: 'The Great Fair. Held each autumn.', fromId: town.id }, c);
    expect(result.draft).toBe(true);
    expect(result.title).toBe(town.title);
    expect(result.brokenLinks).toContain('Nowhere Hall');
    expect(result.sources[0].verified).toBe(true);
    expect(result.invented.length).toBeGreaterThan(0);
  });

  it('fields: each proposal is checked against its sentence', async () => {
    const note = [...index.entries.values()].find((e) => e.id === 'note:order-of-the-ash')!;
    const { result } = await proposeFields(index, note.id, c);
    expect(result.find((p) => p.what === 'field')!.found).toBe(true);
    const rel = result.filter((p) => p.what === 'relation');
    expect(rel.length).toBeGreaterThan(0);
    for (const r of rel) expect(r.target).not.toBeNull();
  });

  it('names: built by the language from the roots the model picks, or by the language alone', async () => {
    const lang = h.cultures[0].lang;
    const { result } = await suggestNames(lang, 'Velari', 'place', 6, 'river towns', c);
    expect(result.length).toBeGreaterThan(3);
    for (const n of result) {
      expect(n.meaning.length).toBeGreaterThan(2);
      expect(n.parts.length).toBeGreaterThan(0);
    }
    const plain = namesWithoutModel(lang, 'person-female', 8, 'x');
    expect(plain.length).toBe(8);
    expect(new Set(plain.map((n) => n.name)).size).toBe(8);
    expect(namesWithoutModel(lang, 'ship', 3, 'x')[0].name.startsWith('the ')).toBe(true);
    // Peoples get people names ("people of the hill"), not place names.
    for (const n of namesWithoutModel(lang, 'people', 6, 'x')) expect(n.meaning).toMatch(/people/);
  });
});
