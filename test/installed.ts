/**
 * Uses the finished app the way a person does: lets it in with a code, speaks a request, and watches a real text editor.
 * `bun test/installed.ts <path to the app>`. Speech, screen control and the windows are real; only the model's moves are fixed.
 */
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureSpeech } from '../src/speech.ts';
import { openBar, shoot, sleep, until } from './bar.ts';

const program = process.argv[2];
if (!program) throw new Error('Which app?');
const windows = process.platform === 'win32';
const CODE = 'DIVE-TEST-TEST-TEST';
const home = process.env.DIVE_TEST_HOME ?? (await mkdtemp(join(tmpdir(), 'dive-app-')));
await mkdir('shots', { recursive: true });

let request = '';
let written = false;
let turn = 0;
type Body = { tools: { function: { name: string } }[]; messages: { content: unknown }[] };
function move({ tools, messages }: Body): [string, unknown] {
  if (tools[0]?.function.name === 'verdict') return ['verdict', { finished: true, missing: '' }];
  const screen = JSON.stringify(messages.at(-1)?.content);
  request = String(messages[1]?.content);
  turn += 1;
  if (turn === 1) return ['act', { saying: 'Opening a text editor', actions: [{ do: 'open', name: windows ? 'notepad' : 'mousepad' }] }];
  const field = /\[(\d+)\] (?:document|edit|text)\b/i.exec(screen)?.[1];
  if (turn === 2) return ['act', { saying: 'Writing a line', actions: [{ do: 'type', n: Number(field ?? 0), text: 'Argo Dive was here' }] }];
  written = screen.includes('Argo Dive was here') || /\* \*/.test(screen);
  return ['done', { text: 'Your line is in the editor.' }];
}
const gateway = Bun.serve({
  port: 0,
  async fetch(req) {
    if (req.headers.get('authorization') !== `Bearer ${CODE}`) return Response.json({ error: { message: 'no' } }, { status: 403 });
    if (new URL(req.url).pathname.endsWith('/me')) return Response.json({ ok: true });
    const [name, input] = move((await req.json()) as Body);
    return Response.json({ choices: [{ message: { tool_calls: [{ id: `c${turn}`, type: 'function', function: { name, arguments: JSON.stringify(input) } }] } }] });
  },
});

const { tokens } = await ensureSpeech(home);
const voice = join(tokens, '..', 'test_wavs', 'en-english.wav');
const { DIVE_API_KEY: _key, ...env } = process.env;
const child = spawn(
  program,
  [
    '--remote-debugging-port=9333',
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${voice}%noloop`,
    ...(windows ? [] : ['--no-sandbox']),
  ],
  { env: { ...env, DIVE_HOME: home, DIVE_BASE_URL: `http://127.0.0.1:${gateway.port}/dive/v1`, DIVE_DEBUG: '1' }, stdio: 'inherit' },
);

let failed = '';
try {
  const { run, mode, enter } = await openBar();

  await mode('invite');
  await sleep(900);
  await shoot('1-invite');
  await enter('dive test test nope');
  await until('wrong code is refused', async () => String(await run(`document.querySelector('.text').textContent`)).includes("didn't work"));
  await enter('dive test test test');
  await mode('hello');
  await sleep(900);
  await shoot('2-hello');
  await run(`document.querySelector('.face').click()`);
  await until('hears the voice', async () => String(await run(`document.querySelector('textarea').value`)).length > 3, 40_000);
  await shoot('3-listening');
  await mode('working', 20_000);
  await until('types', async () => turn >= 2);
  await shoot('4-working');
  await mode('done');
  await sleep(500);
  await shoot('5-done');
  console.log(`heard: ${request}`);
  if (!written) failed = 'The line did not show up in the editor.';
  if (windows && !existsSync(join(home, 'invite'))) failed = 'The invite code was not kept.';
  if (request.split(' ').length < 3) failed = 'The spoken request was not understood.';
} catch (error) {
  failed = error instanceof Error ? error.message : String(error);
  await shoot('failed');
}
child.kill();
await gateway.stop(true);
await writeFile(join('shots', 'result.txt'), failed || 'PASSED');
console.log(failed ? `FAILED: ${failed}` : 'PASSED');
process.exit(failed ? 1 : 0);
