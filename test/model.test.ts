import { afterEach, expect, test } from 'bun:test';
import { connect, ModelError } from '../src/model.ts';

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
