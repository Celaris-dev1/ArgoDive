/** The person's own AI: from a pasted key to a model that is known to work, without asking them what a base URL is. */
import { connect } from './model.ts';
import type { ModelConfig, Tool } from './model.ts';

type Send = NonNullable<ModelConfig['send']>;

/** Who gives out keys that start like this. The longer beginnings come first. */
const KEYS: [start: RegExp, name: string, baseUrl: string][] = [
  [/^sk-ant-/, 'Anthropic', 'https://api.anthropic.com/v1'],
  [/^sk-or-/, 'OpenRouter', 'https://openrouter.ai/api/v1'],
  [/^gsk_/, 'Groq', 'https://api.groq.com/openai/v1'],
  [/^AIza/, 'Google', 'https://generativelanguage.googleapis.com/v1beta/openai'],
  [/^xai-/, 'xAI', 'https://api.x.ai/v1'],
  [/^nvapi-/, 'NVIDIA', 'https://integrate.api.nvidia.com/v1'],
  [/^rv_/, 'River', 'https://api.river.ai/v1'],
  [/^sk-(?:proj-|svcacct-)/, 'OpenAI', 'https://api.openai.com/v1'],
];
const LOCAL: [name: string, baseUrl: string][] = [
  ['Ollama', 'http://127.0.0.1:11434/v1'],
  ['LM Studio', 'http://127.0.0.1:1234/v1'],
];
/** Quick models that use tools well, best first. Speed is most of how Dive feels. */
const GOOD = [
  /deepseek-v4\.1-flash-1017/i,
  /glm-5\.3-flash/i,
  /deepseek-v4\.1-flash/i,
  /gemini-[\d.]+-flash$/i,
  /gemini-[\d.]+-flash/i,
  /claude-haiku/i,
  /gpt-[\d.]+-(?:luna|mini)\b/i,
  /claude-sonnet/i,
  /gpt-[\d.]+/i,
  /qwen3[\w.-]*(?:vl|omni)/i,
  /qwen3/i,
  /gemma-?[34]/i,
];
/** Models for something other than talking. */
const NOT_FOR_THIS = /embed|whisper|tts|audio|speech|image|dall|moderation|rerank|guard|ocr|transcri|realtime|video|search|:free$/i;

export interface Service {
  name: string;
  baseUrl: string;
}

export function whose(key: string): Service | undefined {
  const found = KEYS.find(([start]) => start.test(key.trim()));
  return found && { name: found[1], baseUrl: found[2] };
}

/** A web address that can be asked, or nothing. A key only travels encrypted, except inside this computer. */
export function address(typed: string): string | undefined {
  try {
    const url = new URL(/^https?:\/\//i.test(typed.trim()) ? typed.trim() : `https://${typed.trim()}`);
    if (url.username || url.password || (url.protocol !== 'https:' && !isHere(url.href))) return undefined;
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  } catch {
    return undefined;
  }
}

export const isHere = (baseUrl: string) => /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(baseUrl);

/** Every model a service offers, the ones worth trying first. */
export async function models(baseUrl: string, apiKey: string, send: Send = fetch): Promise<string[]> {
  const response = await send(`${baseUrl}/models`, {
    headers: { ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}), ...(baseUrl.startsWith('https://api.anthropic.com') ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' } : {}) },
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 401 || response.status === 403) throw new Error("That key didn't work.");
  if (!response.ok) throw new Error('It did not say which models it has.');
  const { data } = (await response.json()) as { data?: { id?: unknown }[] };
  const names = (data ?? []).flatMap(({ id }) => (typeof id === 'string' && !NOT_FOR_THIS.test(id) ? [id.replace(/^models\//, '')] : []));
  const rank = (name: string) => GOOD.findIndex((good) => good.test(name)) + 1 || GOOD.length + 1;
  return names.sort((a, b) => rank(a) - rank(b) || b.localeCompare(a, undefined, { numeric: true }));
}

/** Programs on this computer that run a model themselves. */
export async function local(send: Send = fetch): Promise<(Service & { models: string[] })[]> {
  const found = await Promise.all(
    LOCAL.map(async ([name, baseUrl]) => {
      const names = await models(baseUrl, '', (url, init) => send(url, { ...init, signal: AbortSignal.timeout(1_500) })).catch(() => []);
      return { name, baseUrl, models: names };
    }),
  );
  return found.filter(({ models: names }) => names.length > 0);
}

const READY: Tool = {
  type: 'function',
  function: { name: 'ready', description: 'Say that you are ready.', parameters: { type: 'object', properties: { number: { type: 'integer' } }, required: ['number'] } },
};

/** Whether a model really answers with a tool, and how long that takes. Throws in words for the person. */
export async function tryOut(config: ModelConfig): Promise<number> {
  const ask = connect(config);
  const question = [{ role: 'user' as const, content: 'Call ready with the number 7.' }];
  let best = Number.POSITIVE_INFINITY;
  // The first answer pays for the connection, and for what the service had to be asked twice.
  for (let i = 0; i < 2; i++) {
    const from = performance.now();
    const { call } = await ask(question, [READY]);
    if (call?.function.name !== 'ready' || !call.function.arguments.includes('7')) throw new Error("That model can't use tools, so it can't work your computer.");
    best = Math.min(best, performance.now() - from);
  }
  return Math.round(best);
}

/** How to reach the person's own AI. */
export function own(baseUrl: string, apiKey: string, model: string, send?: Send): ModelConfig {
  const here = isHere(baseUrl);
  // A lost request is asked again; a computer that runs its own model has only one to give.
  return { baseUrl, apiKey, models: here ? [model] : [model, model], ...(here ? { timeoutMs: 180_000 } : {}), ...(send ? { send } : {}) };
}
