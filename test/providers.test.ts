import { afterEach, expect, test } from 'bun:test';
import { address, models, own, tryOut, whose } from '../src/providers.ts';

let server: ReturnType<typeof Bun.serve> | undefined;
afterEach(() => server?.stop(true));
const serve = (reply: (path: string, request: Request) => Response | Promise<Response>) => {
  server = Bun.serve({ port: 0, fetch: (request) => reply(new URL(request.url).pathname, request) });
  return `http://127.0.0.1:${server.port}/v1`;
};

test('a key says where it belongs', () => {
  expect(['sk-ant-1', 'sk-or-v1-1', 'sk-proj-1', 'AIza1', 'gsk_1', 'rv_1'].map((key) => whose(key)?.name)).toEqual(['Anthropic', 'OpenRouter', 'OpenAI', 'Google', 'Groq', 'River']);
  // Many services give out plain "sk-" keys, and a key is never sent to a guess.
  expect(whose('sk-1234')).toBeUndefined();
});

test('a key only travels encrypted, or inside this computer', () => {
  expect(address('api.example.com/v1/')).toBe('https://api.example.com/v1');
  expect(address('https://api.example.com/v1/chat/completions')).toBe('https://api.example.com/v1');
  expect(address('http://localhost:8080/v1')).toBe('http://localhost:8080/v1');
  expect(address('http://api.example.com/v1')).toBeUndefined();
  expect(address('http://localhost.example.com/v1')).toBeUndefined();
  expect(address('https://me:secret@example.com')).toBeUndefined();
  expect(address('not an address')).toBeUndefined();
});

test('quick models come first, and those for other things are left out', async () => {
  const at = serve(() => Response.json({ data: ['gpt-6', 'text-embedding-3', 'deepseek-ai/DeepSeek-V4.1-Flash', 'zai-org/GLM-5.3-Flash', 'whisper-1'].map((id) => ({ id })) }));
  expect(await models(at, 'k')).toEqual(['zai-org/GLM-5.3-Flash', 'deepseek-ai/DeepSeek-V4.1-Flash', 'gpt-6']);
});

test('a refused key is said plainly', async () => {
  const at = serve(() => new Response('', { status: 401 }));
  await expect(models(at, 'k')).rejects.toThrow("That key didn't work.");
});

test('a model has to really use a tool to be taken', async () => {
  const answer = (message: object) => serve(() => Response.json({ choices: [{ message }] }));
  const good = answer({ tool_calls: [{ id: '1', type: 'function', function: { name: 'ready', arguments: '{"number":7}' } }] });
  expect(await tryOut(own(good, 'k', 'm'))).toBeLessThan(1000);
  server?.stop(true);
  await expect(tryOut(own(answer({ content: 'I am ready!' }), 'k', 'm'))).rejects.toThrow("can't use tools");
});
