/**
 * Asks the installed app for real work through the real gateway: `DIVE_TEST_CODE=... bun test/live.ts <path to the app>`.
 * It costs a fraction of a cent and is only run by hand.
 */
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { meet, openBar, shoot } from './bar.ts';

const program = process.argv[2];
const code = process.env.DIVE_TEST_CODE;
if (!program || !code) throw new Error('Which app, and which code?');
await mkdir('shots', { recursive: true });
const home = await mkdtemp(join(tmpdir(), 'dive-live-'));
const { DIVE_API_KEY: _key, DIVE_TEST_CODE: _code, ...env } = process.env;
const child = spawn(program, ['--remote-debugging-port=9333', ...(process.platform === 'win32' ? [] : ['--no-sandbox'])], {
  env: { ...env, DIVE_HOME: home, DIVE_DEBUG: '1' },
  stdio: 'inherit',
});
const jobs = (process.env.DIVE_TEST_JOBS ?? 'Open Notepad and write a two sentence thank-you note to Ada|Make it shorter|Show me how to change the font in Notepad|Open example.com in the browser and tell me the heading on the page|Work out 45 times 12 in the calculator|Now divide that by 5|What was the first sum I asked for?').split('|');
let failed = 0;
const bar = await openBar();
await meet(code);
await bar.mode('rest');
for (const [i, job] of jobs.entries()) {
  const from = performance.now();
  await bar.run(`document.querySelector('.face').click()`);
  await bar.mode('ready');
  await bar.enter(job);
  await bar.mode('working', 5_000);
  const end = await bar.settled(75_000).catch(() => 'too slow');
  await shoot(`live-${i + 1}`);
  const said = await bar.run(`document.querySelector('.text').textContent`);
  console.log(`JOB ${job} -> ${end} in ${((performance.now() - from) / 1000).toFixed(1)}s: ${said}`);
  if (end !== 'done') failed += 1;
}
child.kill();
console.log(failed ? `FAILED: ${failed}` : 'PASSED');
process.exit(failed ? 1 : 0);
