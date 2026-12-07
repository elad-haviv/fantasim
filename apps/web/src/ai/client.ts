/**
 * One call to Claude, straight from the browser with the user's own key (the official SDK, with
 * `dangerouslyAllowBrowser`, which sends the `anthropic-dangerous-direct-browser-access` header). No other
 * credential is ever used: `authToken` is set to null so nothing from an environment can slip in.
 * The SDK is loaded only when a call is made, so the app does not carry it until the AI is used.
 *
 * With a JSON schema the reply is structured output (`output_config.format`) and comes back
 * parsed. Errors come back as plain sentences, never with the key in them.
 */
import { costOf, type Usage } from './models';

export interface CallOptions {
  key: string;
  model: string;
  system: string;
  user: string;
  /** JSON schema for a structured reply. Without it the reply is plain text. */
  schema?: Record<string, unknown>;
  effort?: 'low' | 'medium' | 'high';
  maxTokens?: number;
  signal?: AbortSignal;
  /** For tests and the harness's fake responder. */
  fetch?: typeof globalThis.fetch;
}

export interface CallResult<T = unknown> {
  text: string;
  json: T | null;
  usage: Usage;
  cost: number;
  model: string;
}

export class AiError extends Error {
  constructor(message: string, readonly kind: 'no-key' | 'bad-key' | 'rate' | 'busy' | 'network' | 'refused' | 'cut-off' | 'bad-reply' | 'other') {
    super(message);
  }
}

/** Models that take the server-side refusal fallback (a declined request is re-run on another model). */
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2']);

export async function callClaude<T = unknown>(o: CallOptions): Promise<CallResult<T>> {
  if (!o.key.trim()) throw new AiError('Add your Anthropic key in the settings first.', 'no-key');
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey: o.key.trim(), authToken: null, dangerouslyAllowBrowser: true, maxRetries: 1, ...(o.fetch ? { fetch: o.fetch } : {}) });
  try {
    const res = await client.beta.messages.create(
      {
        model: o.model,
        max_tokens: o.maxTokens ?? 16000,
        system: [{ type: 'text', text: o.system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: o.user }],
        output_config: { effort: o.effort ?? 'medium', ...(o.schema ? { format: { type: 'json_schema', schema: o.schema } } : {}) },
        ...(FALLBACK_MODELS.has(o.model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
      },
      { signal: o.signal },
    );
    const u = res.usage;
    const usage: Usage = { input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 };
    if (res.stop_reason === 'refusal') throw new AiError('The model declined this request. Try asking in a different way.', 'refused');
    const text = res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    if (res.stop_reason === 'max_tokens') throw new AiError('The answer was too long and was cut off. Ask for less at a time.', 'cut-off');
    let json: T | null = null;
    if (o.schema) {
      try {
        json = JSON.parse(text) as T;
      } catch {
        throw new AiError('The reply could not be read. Try again.', 'bad-reply');
      }
    }
    return { text, json, usage, cost: costOf(usage, res.model ?? o.model), model: res.model ?? o.model };
  } catch (e) {
    throw plainError(e, Anthropic);
  }
}

/** A plain sentence for any failure, by the SDK's error classes. */
function plainError(e: unknown, A: typeof import('@anthropic-ai/sdk').default): Error {
  if (e instanceof AiError) return e;
  if (e instanceof A.APIUserAbortError) return new AiError('Stopped.', 'other');
  if (e instanceof A.AuthenticationError) return new AiError('The key was not accepted. Check it in the settings.', 'bad-key');
  if (e instanceof A.PermissionDeniedError) return new AiError('This key may not use that model. Pick another model in the settings.', 'bad-key');
  if (e instanceof A.RateLimitError) return new AiError('Too many requests just now. Wait a minute and try again.', 'rate');
  if (e instanceof A.OverloadedError || e instanceof A.InternalServerError) return new AiError('The service is busy. Try again in a little while.', 'busy');
  if (e instanceof A.APIConnectionError) return new AiError('Could not reach the service. Check your connection.', 'network');
  if (e instanceof A.BadRequestError) return new AiError(`The request was refused: ${scrub(e.message)}`, 'other');
  if (e instanceof A.APIError) return new AiError(`Something went wrong (${e.status ?? 'no status'}). Try again.`, 'other');
  return new AiError('Something went wrong. Try again.', 'other');
}

/** Never echo anything that looks like a key. */
const scrub = (s: string): string => s.replace(/sk-ant-[\w-]+/g, '[key]').slice(0, 240);
