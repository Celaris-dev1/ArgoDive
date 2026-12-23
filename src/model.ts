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
  apiKey: string;
  /** Tried in order: the next one answers when the one before is busy or slow. */
  models: string[];
}

export interface Answer {
  text: string;
  call?: ToolCall;
}

export type Ask = (messages: Message[], tools: Tool[], signal?: AbortSignal) => Promise<Answer>;

/** A refusal another model would not change, such as a bad key or a used-up limit. */
export class ModelError extends Error {}

const TIMEOUT_MS = 15_000;
/** Most answers take about a second. After this long the next model is asked too, and the first answer wins. */
const IMPATIENT_MS = 1_500;

export function connect(config: ModelConfig, impatientMs = IMPATIENT_MS): Ask {
  const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;

  async function askOne(model: string, messages: Message[], tools: Tool[], signal: AbortSignal): Promise<Answer> {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({
        model,
        messages,
        tools,
        tool_choice: 'required',
        reasoning_effort: 'low',
        temperature: 0,
        max_tokens: 1500,
      }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
    const body = await response.text();
    if (!response.ok) {
      const problem = errorMessage(body) ?? NO_ANSWER;
      const busy = response.status >= 500 || response.status === 408 || response.status === 429;
      throw busy ? new Error(problem) : new ModelError(problem);
    }
    const message = (JSON.parse(body) as { choices?: { message?: { content?: string; tool_calls?: ToolCall[] } }[] })
      .choices?.[0]?.message;
    const call = message?.tool_calls?.[0];
    if (!call && !message?.content) throw new Error(NO_ANSWER);
    return { text: message?.content ?? '', ...(call ? { call } : {}) };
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
            else if (started < config.models.length) startNext();
            else if (running === 0) finish(() => reject(new ModelError(plain(error))));
          },
        );
      };
      startNext();
    });
  };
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
