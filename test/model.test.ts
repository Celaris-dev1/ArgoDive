import { afterEach, expect, test } from 'bun:test';
import { connect, ModelError } from '../src/model.ts';
import type { Message, Tool } from '../src/model.ts';

let server: ReturnType<typeof Bun.serve> | undefined;
afterEach(() => server?.stop(true));

function serve(reply: (model: string) => Response | Promise<Response>) {
  const asked: string[] = [];
  server = Bun.serve({
    port: 0,
    async fetch(request) {
      const { model } = (await request.json()) as { model: string };
      asked.push(model);
      return reply(model);
    },
  });
  return { asked, ask: connect({ baseUrl: `http://127.0.0.1:${server.port}`, apiKey: 'k', models: ['a', 'b'] }, 40) };
}
const says = (content: string) => Response.json({ choices: [{ message: { content } }] });

test('a quick first model is the only one asked', async () => {
  const { asked, ask } = serve((model) => says(model));
  expect((await ask([], [])).text).toBe('a');
  expect(asked).toEqual(['a']);
});

test('a slow first model loses to the second', async () => {
  const { ask } = serve(async (model) => (model === 'a' ? (await Bun.sleep(600), says('a')) : says('b')));
  expect((await ask([], [])).text).toBe('b');
});

test('a busy first model moves on at once', async () => {
  const { ask } = serve((model) => (model === 'a' ? new Response('', { status: 503 }) : says('b')));
  expect((await ask([], [])).text).toBe('b');
});

test('a refusal is shown in the service’s words and not retried', async () => {
  const { asked, ask } = serve(() => Response.json({ error: { message: "Argo Dive isn't open yet." } }, { status: 403 }));
  const error = await ask([], []).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ModelError);
  expect((error as Error).message).toBe("Argo Dive isn't open yet.");
  expect(asked).toEqual(['a']);
});

const act: Tool = { type: 'function', function: { name: 'act', description: '', parameters: { type: 'object', required: ['saying', 'actions'] } } };
/** A service that refuses until `fits`, and says why with `why`. */
function picky(fits: (body: Record<string, unknown>) => boolean, why: (body: Record<string, unknown>) => string, content = 'ok') {
  const bodies: Record<string, unknown>[] = [];
  server = Bun.serve({
    port: 0,
    async fetch(request) {
      const body = (await request.json()) as Record<string, unknown>;
      bodies.push(body);
      return fits(body) ? says(content) : Response.json({ error: { message: why(body) } }, { status: 400 });
    },
  });
  return { bodies, ask: connect({ baseUrl: `http://127.0.0.1:${server.port}`, models: ['m'] }) };
}

test('no time is spent on reasoning, unless the model insists, and it is only told once', async () => {
  const { bodies, ask } = picky((body) => body.reasoning_effort === 'low', () => 'reasoning_effort must be one of low, high');
  await ask([], []);
  await ask([], []);
  expect(bodies.map((body) => body.reasoning_effort)).toEqual(['none', 'low', 'low']);
});

test('settings a service does not know are left out, even when it does not say which', async () => {
  const { bodies, ask } = picky((body) => !('max_tokens' in body) && !('temperature' in body), () => 'Invalid request.');
  expect((await ask([], [])).text).toBe('ok');
  expect(bodies.at(-1)).toMatchObject({ max_completion_tokens: 4000 });
});

test('a model that cannot see gets the words alone', async () => {
  const { bodies, ask } = picky((body) => !JSON.stringify(body).includes('image_url'), () => 'This model does not support image input');
  const messages: Message[] = [{ role: 'user', content: [{ type: 'text', text: 'the list' }, { type: 'image_url', image_url: { url: 'data:' } }] }];
  await ask(messages, []);
  expect(JSON.stringify(bodies[1])).toContain('You cannot see pictures');
  expect(bodies.length).toBe(2);
});

test('a call that was written down instead of made still counts', async () => {
  const written = picky(() => true, () => '', '```json\n{"name":"act","arguments":{"saying":"x","actions":[]}}\n```');
  expect((await written.ask([], [act])).call?.function).toEqual({ name: 'act', arguments: '{"saying":"x","actions":[]}' });
  server?.stop(true);
  const bare = picky(() => true, () => '', '{"saying":"x","actions":[{"do":"wait"}]}');
  expect((await bare.ask([], [act])).call?.function.name).toBe('act');
});
