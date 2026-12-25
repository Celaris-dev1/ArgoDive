/** `dive mcp`: lets another assistant use this computer through Dive, with Dive's own care. It speaks MCP over stdio. */
import type { Hooks, Outcome } from './engine.ts';

export type Run = (task: string, hooks: Hooks, signal: AbortSignal) => Promise<Outcome>;

type Id = string | number;
interface Message {
  id?: Id;
  method?: string;
  params?: Record<string, unknown>;
  result?: { action?: string; content?: Record<string, unknown> };
  error?: { message?: string };
}

const TOOL = {
  name: 'use_computer',
  description:
    "Does one job on the person's own computer, in the apps they have, and checks that it worked. Say the whole job in plain words, such as \"open the calculator and work out 18 times 24\". The person is asked before anything is sent, paid, deleted or installed.",
  inputSchema: { type: 'object', properties: { task: { type: 'string', description: 'What should be done, in plain words.' } }, required: ['task'] },
};
const VERSION = '2025-06-18';

/** Answers one line at a time. `write` gets each answer as one line of JSON. */
export function serve(run: Run, write: (line: string) => void) {
  const working = new Map<Id, AbortController>();
  const asked = new Map<Id, (message: Message) => void>();
  let canAsk = false;
  let next = 1;
  /** There is one screen, so jobs wait for each other. */
  let before: Promise<unknown> = Promise.resolve();
  const send = (message: object) => write(JSON.stringify({ jsonrpc: '2.0', ...message }));

  /** Asks the person through the assistant's own window. Nothing, when they did not answer or it cannot ask. */
  function ask(message: string, name: string, type: 'boolean' | 'string', signal: AbortSignal): Promise<unknown> {
    if (!canAsk) return Promise.resolve(undefined);
    const id = `dive-${next++}`;
    return new Promise((resolve, reject) => {
      const stop = () => {
        asked.delete(id);
        reject(signal.reason);
      };
      signal.addEventListener('abort', stop, { once: true });
      asked.set(id, ({ result }) => {
        asked.delete(id);
        signal.removeEventListener('abort', stop);
        resolve(result?.action === 'accept' ? result.content?.[name] : undefined);
      });
      send({ id, method: 'elicitation/create', params: { message, requestedSchema: { type: 'object', properties: { [name]: { type } }, required: [name] } } });
    });
  }

  async function work(id: Id, task: string, token: unknown, signal: AbortSignal) {
    let steps = 0;
    /** What could not be asked, so the assistant can ask the person itself. */
    const unasked: string[] = [];
    try {
      const outcome = await run(
        task,
        {
          confirm: async (about) => {
            if (!canAsk) unasked.push(about);
            // Only a clear yes from the person counts; the assistant cannot give it for them.
            return (await ask(`${about}?`, 'yes', 'boolean', signal)) === true;
          },
          question: async (text) => {
            if (!canAsk) unasked.push(text);
            return String((await ask(text, 'answer', 'string', signal)) ?? 'The person is not here to answer. Do what you can without it.');
          },
          event: (event) => {
            if (event.type === 'step' && token !== undefined) send({ method: 'notifications/progress', params: { progressToken: token, progress: ++steps, message: event.saying } });
          },
        },
        signal,
      );
      const left = unasked.length > 0 ? `\nLeft for the person, who could not be asked: ${unasked.join('; ')}` : '';
      send({ id, result: { content: [{ type: 'text', text: outcome.text + left }], isError: !outcome.ok } });
    } catch (error) {
      if (!signal.aborted) send({ id, result: { content: [{ type: 'text', text: error instanceof Error ? error.message : 'Something went wrong.' }], isError: true } });
    } finally {
      working.delete(id);
    }
  }

  return {
    line(text: string) {
      let message: Message;
      try {
        message = JSON.parse(text) as Message;
      } catch {
        return;
      }
      const { id, method, params = {} } = message;
      if (!method) return void (id !== undefined && asked.get(id)?.(message));
      if (method === 'notifications/cancelled') return working.get(params.requestId as Id)?.abort(new Error('Stopped.'));
      if (id === undefined) return;
      if (method === 'initialize') {
        canAsk = Boolean((params.capabilities as { elicitation?: unknown } | undefined)?.elicitation);
        return send({ id, result: { protocolVersion: VERSION, capabilities: { tools: {} }, serverInfo: { name: 'argo-dive', version: '1' } } });
      }
      if (method === 'ping') return send({ id, result: {} });
      if (method === 'tools/list') return send({ id, result: { tools: [TOOL] } });
      const task = (params.arguments as { task?: unknown } | undefined)?.task;
      if (method !== 'tools/call' || params.name !== TOOL.name || typeof task !== 'string' || !task.trim()) {
        return send({ id, error: { code: method === 'tools/call' ? -32602 : -32601, message: 'Dive does not know that.' } });
      }
      const stop = new AbortController();
      working.set(id, stop);
      const token = (params._meta as { progressToken?: unknown } | undefined)?.progressToken;
      before = before.then(() => (stop.signal.aborted ? undefined : work(id, task.trim(), token, stop.signal)));
    },
    /** The assistant has gone, so nothing may go on by itself. */
    end() {
      for (const stop of working.values()) stop.abort(new Error('Stopped.'));
    },
    /** Resolves when all jobs are over. */
    done: () => before,
  };
}
