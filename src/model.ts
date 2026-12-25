/** One question to any OpenAI-compatible model that can see pictures and call tools. */

export type Part = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

export type Message =
  | { role: 'system' | 'user'; content: string | Part[] }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface Tool {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface ModelConfig {
  baseUrl: string;
  /** Left out for a model on this computer, which needs none. */
  apiKey?: string;
  /** Tried in order: the next one answers when the one before is busy or slow. */
  models: string[];
  /** How much to think before acting. A quick look at the screen needs none, and every thought is a wait. */
  effort?: 'none' | 'low';
  timeoutMs?: number;
  /** The app has a quicker way to the internet that keeps connections open. */
  send?: (url: string, init: RequestInit) => Promise<Response>;
}

export interface Answer {
  text: string;
  call?: ToolCall;
}

export type Ask = (messages: Message[], tools: Tool[], signal?: AbortSignal) => Promise<Answer>;

/** A refusal another model would not change, such as a bad key or a used-up limit. */
export class ModelError extends Error {}

/** There is no AI to ask; simple requests still work. */
export class NoAI extends ModelError {}
export const noAI: Ask = () => Promise.reject(new NoAI('I need an AI for that.'));

const TIMEOUT_MS = 30_000;
/** Most answers take about a second. After this long the next model is asked too, and the first answer wins. */
const IMPATIENT_MS = 1_500;
/** A service that says it is busy gets this long before it is asked again. */
const BUSY_MS = 600;

type Body = { messages: Message[]; [setting: string]: unknown };
type Change = (body: Body) => Body;

const without = (name: string): Change => ({ [name]: _, ...body }) => body as Body;
/** What to change when a service does not know a setting, in the order that costs least. */
const CHANGES: { named: RegExp; has: (body: Body) => boolean; change: Change }[] = [
  { named: /image|vision|multi-?modal|picture/i, has: ({ messages }) => messages.some(pictured), change: (body) => ({ ...body, messages: body.messages.map(blind) }) },
  { named: /reasoning|thinking|effort/i, has: (body) => body.reasoning_effort === 'none', change: (body) => ({ ...body, reasoning_effort: 'low' }) },
  { named: /reasoning|thinking|effort/i, has: (body) => 'reasoning_effort' in body, change: without('reasoning_effort') },
  { named: /max_(?:completion_)?tokens/i, has: (body) => 'max_tokens' in body, change: ({ max_tokens, ...body }) => ({ ...body, max_completion_tokens: max_tokens }) as Body },
  { named: /temperature/i, has: (body) => 'temperature' in body, change: without('temperature') },
  { named: /tool_choice|tool choice/i, has: (body) => body.tool_choice === 'required', change: (body) => ({ ...body, tool_choice: 'auto' }) },
];

const pictured = ({ content }: Message) => Array.isArray(content) && content.some((part) => part.type === 'image_url');
/** The same message for a model that only reads. */
const blind = (message: Message): Message =>
  Array.isArray(message.content) && message.role !== 'assistant' && message.role !== 'tool'
    ? { ...message, content: message.content.map((part): Part => (part.type === 'image_url' ? { type: 'text', text: '(You cannot see pictures. Use the numbered list and the keyboard.)' } : part)) }
    : message;

export function connect(config: ModelConfig, impatientMs = IMPATIENT_MS): Ask {
  const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const send = config.send ?? fetch;
  /** What each model turned out to need, so it refuses only once. */
  const learned = new Map<string, Change[]>();
  const worked = new Set<string>();

  async function askOne(model: string, messages: Message[], tools: Tool[], signal: AbortSignal): Promise<Answer> {
    const changes = learned.get(model) ?? [];
    for (;;) {
      const plain: Body = { model, messages, tools, tool_choice: 'required', reasoning_effort: config.effort ?? 'none', temperature: 0, max_tokens: 4000 };
      const sent = changes.reduce((body, change) => change(body), plain);
      const response = await send(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}) },
        body: JSON.stringify(sent),
        signal: AbortSignal.any([signal, AbortSignal.timeout(config.timeoutMs ?? TIMEOUT_MS)]),
      });
      const body = await response.text();
      if (response.ok) {
        worked.add(model);
        learned.set(model, changes);
        return read(body, tools);
      }
      const problem = errorMessage(body) ?? NO_ANSWER;
      if ([400, 404, 422].includes(response.status)) {
        const open = CHANGES.filter(({ has }) => has(sent));
        // Some services only say that something is wrong. Until a model has answered once, the settings are tried in turn.
        const next = open.find(({ named }) => named.test(problem)) ?? (worked.has(model) || response.status === 404 ? undefined : open.find(({ change }) => change !== CHANGES[0]?.change));
        if (next) {
          changes.push(next.change);
          continue;
        }
      }
      const busy = response.status >= 500 || response.status === 408 || response.status === 429;
      throw busy ? new Error(problem) : new ModelError(problem);
    }
  }

  return (messages, tools, signal) => {
    signal?.throwIfAborted();
    return new Promise<Answer>((resolve, reject) => {
      const losers = new AbortController();
      const either = signal ? AbortSignal.any([signal, losers.signal]) : losers.signal;
      let started = 0;
      let running = 0;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (end: () => void) => {
        clearTimeout(timer);
        end();
        losers.abort();
      };
      const startNext = () => {
        clearTimeout(timer);
        const model = config.models[started];
        if (model === undefined) return;
        started += 1;
        running += 1;
        timer = setTimeout(startNext, impatientMs);
        askOne(model, messages, tools, either).then(
          (answer) => finish(() => resolve(answer)),
          (error: unknown) => {
            running -= 1;
            if (signal?.aborted) finish(() => reject(signal.reason));
            else if (error instanceof ModelError) finish(() => reject(error));
            else if (started < config.models.length) {
              // The same service would still be busy a moment later.
              if (config.models[started] !== model || running > 0) startNext();
              else {
                clearTimeout(timer);
                timer = setTimeout(startNext, Math.min(BUSY_MS, impatientMs));
              }
            }
            else if (running === 0) finish(() => reject(new ModelError(plain(error))));
          },
        );
      };
      startNext();
    });
  };
}

/** The answer, also from smaller models that write their call down instead of making it. */
function read(body: string, tools: Tool[]): Answer {
  const message = (JSON.parse(body) as { choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[] }).choices?.[0]?.message;
  const text = message?.content ?? '';
  const call = message?.tool_calls?.[0] ?? written(text, tools);
  if (!call && !text) throw new Error(NO_ANSWER);
  return { text, ...(call ? { call } : {}) };
}

function written(text: string, tools: Tool[]): ToolCall | undefined {
  const [json] = /\{[\s\S]*\}/.exec(text) ?? [];
  if (!json) return undefined;
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(json) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const named = tools.find(({ function: { name } }) => name === value.name);
  const input = named ? (value.arguments ?? value.parameters ?? {}) : value;
  const tool = named ?? tools.find(({ function: { parameters } }) => (parameters.required as string[]).every((key) => key in value));
  return tool && { id: 'written', type: 'function', function: { name: tool.function.name, arguments: typeof input === 'string' ? input : JSON.stringify(input) } };
}

const NO_ANSWER = 'The model is not answering. Check your internet and try again.';

/** The service's own words when it gave any; network errors are not worth showing as they are. */
function plain(error: unknown): string {
  const known = error instanceof Error && error.name === 'Error' ? error.message : '';
  return known && !/fetch|connect|socket|network|json/i.test(known) ? known : NO_ANSWER;
}

function errorMessage(body: string): string | undefined {
  try {
    const { error } = JSON.parse(body) as { error?: { message?: unknown } | string };
    if (typeof error === 'string') return error;
    return typeof error?.message === 'string' ? error.message : undefined;
  } catch {
    return undefined;
  }
}
