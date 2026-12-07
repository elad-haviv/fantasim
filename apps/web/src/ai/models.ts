/**
 * Models the AI help can use, with their prices, and the settings kept in this browser only.
 * The key lives in localStorage under its own name: never in the world file, never in a log.
 */

export interface ModelInfo {
  id: string;
  label: string;
  /** Dollars per million tokens, in and out. */
  inPrice: number;
  outPrice: number;
  note: string;
}

/** Prices as published for the Claude API (first-party), late 2026. */
export const MODELS: ModelInfo[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', inPrice: 4, outPrice: 20, note: 'Best for most work.' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', inPrice: 2, outPrice: 10, note: 'Quicker and cheaper.' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', inPrice: 0.1, outPrice: 0.5, note: 'Fastest and cheapest. Good for names and small edits.' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', inPrice: 8, outPrice: 40, note: 'Most capable. Slower and dearer.' },
];
export const DEFAULT_MODEL = MODELS[0].id;

export const modelInfo = (id: string): ModelInfo => MODELS.find((m) => m.id === id) ?? MODELS[0];

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** Estimated cost in dollars. Cache reads cost a tenth of input; cache writes a quarter more. */
export function costOf(u: Usage, model: string): number {
  const m = modelInfo(model);
  return ((u.input + u.cacheWrite * 1.25 + u.cacheRead * 0.1) * m.inPrice + u.output * m.outPrice) / 1e6;
}

export function formatCost(dollars: number): string {
  if (dollars < 0.01) return `under 1 cent`;
  return `about $${dollars.toFixed(dollars < 1 ? 3 : 2)}`;
}

// ---- settings in this browser ----

const KEY = 'fantasim.ai.key';
const MODEL = 'fantasim.ai.model';
const store = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

export function loadKey(): string {
  return store()?.getItem(KEY) ?? '';
}
export function saveKey(key: string): void {
  const s = store();
  if (!s) return;
  if (key.trim()) s.setItem(KEY, key.trim());
  else s.removeItem(KEY);
}
export function loadModel(): string {
  const m = store()?.getItem(MODEL);
  return m && MODELS.some((x) => x.id === m) ? m : DEFAULT_MODEL;
}
export function saveModel(id: string): void {
  store()?.setItem(MODEL, id);
}

/** A key shown with all but its last four characters hidden. */
export const maskKey = (key: string): string => (key.length > 8 ? `••••••••${key.slice(-4)}` : key ? '••••' : '');
