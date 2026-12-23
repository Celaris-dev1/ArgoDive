/**
 * Asks the installed app for real work through the real gateway: `DIVE_TEST_CODE=... bun test/live.ts <path to the app>`.
 * It costs a fraction of a cent and is only run by hand.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDriver } from '../src/driver.ts';
import { ensureDriver } from '../src/install.ts';
import { meet, openBar, shoot, until } from './bar.ts';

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
const desktop = join(homedir(), 'Desktop');
const file = (name: string) => readFile(join(desktop, name), 'utf8').catch(() => '');
const shell = async (command: string) => (await new Response(Bun.spawn(['powershell', '-NoProfile', '-Command', command], { stdout: 'pipe' }).stdout).text()).trim();
const titles = () => shell('(Get-Process | Where-Object MainWindowTitle).MainWindowTitle -join "|"');
/** Everything that is written in open Notepad windows, read from the windows themselves. */
const notepad = async () => {
  const { structuredContent } = await eyes.call('list_windows');
  const rows = (structuredContent?.windows ?? []) as { app_name?: string; title?: string; pid: number; window_id: number }[];
  const read = rows
    .filter((row) => /notepad/i.test(`${row.app_name} ${row.title}`))
    .map((row) => eyes.call('get_window_state', { pid: row.pid, window_id: row.window_id, include_screenshot: false }).then((state) => String(state.structuredContent?.tree_markdown ?? '')));
  return (await Promise.all(read)).join('\n');
};
const eyes = await startDriver(await ensureDriver(homedir()), join(home, 'eyes'));
const theme = () => shell('(Get-ItemProperty HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize -ErrorAction SilentlyContinue).AppsUseLightTheme');

/** What to ask, and how to tell that it really happened: from the answer, or from the computer itself. */
type Job = [ask: string, proof?: RegExp | (() => Promise<boolean>)];
const EXAM: Job[] = [
  ['Open Notepad and write a two sentence thank-you note to Ada', async () => /ada|notepad/i.test(await titles())],
  ['Make it shorter'],
  ['Show me how to change the font in Notepad', /font/i],
  ['Open example.com in the browser and tell me the heading on the page', /example domain/i],
  ['Go to wikipedia.org', async () => /wikipedia/i.test(await titles())],
  ['Search Wikipedia for Lagos', async () => /lagos/i.test(await titles())],
  ['Scroll down'],
  ['Which country is it in?', /nigeria/i],
  ['Work out 45 times 12 in the calculator', /540/],
  ['Now divide that by 5', /108/],
  ['What was the first sum I asked for?', /45/],
  ['Close the calculator', async () => !/calculator/i.test(await titles())],
  ['Make a new folder on the desktop called Dive test', async () => existsSync(join(desktop, 'Dive test'))],
  ['Use Notepad to save a file called plan.txt on the desktop with the words milk, eggs and bread', async () => /milk[\s\S]*bread/i.test(await file('plan.txt'))],
  ['Add butter to the end of that list and save it', async () => /milk[\s\S]*bread[\s\S]*butter/i.test(await file('plan.txt'))],
  ['How much free space is left on drive C?', /\d.*(gb|gigabyte)/i],
  ['Turn on dark mode for apps in Windows settings', async () => (await theme()) === '0'],
  ['Open Paint', async () => /paint/i.test(await titles())],
  ['Go to example.com, then write its heading in a new Notepad document', async () => {
    const written = await notepad();
    console.log(`In Notepad: ${written.slice(0, 600)}`);
    return /example domain/i.test(written);
  }],
  ['Press control and N'],
];
const jobs: Job[] = process.env.DIVE_TEST_JOBS ? process.env.DIVE_TEST_JOBS.split('|').map((ask) => [ask]) : EXAM;
let failed = 0;
let total = 0;
const bar = await openBar();
await meet(code);
await bar.mode('rest');
for (const [i, [job, proof]] of jobs.entries()) {
  await bar.run(`document.querySelector('.face').click()`);
  await bar.mode('ready');
  const from = performance.now();
  await bar.enter(job);
  // Some are over before "working" could be seen.
  await until('starts', async () => (await bar.run(`document.querySelector('.bar').dataset.mode`)) !== 'ready', 5_000);
  let end = await bar.settled(90_000).catch(() => 'too slow');
  for (let times = 0; end === 'confirm' && times < 3; times++) {
    console.log(`ASKED ${await bar.run(`document.querySelector('.text').textContent`)}`);
    await bar.run(`document.querySelector('.yes').click()`);
    await bar.mode('working', 5_000).catch(() => {});
    end = await bar.settled(75_000).catch(() => 'too slow');
  }
  const took = (performance.now() - from) / 1000;
  total += took;
  await shoot(`live-${String(i + 1).padStart(2, '0')}`);
  const said = String(await bar.run(`document.querySelector('.text').textContent`));
  const proven = !proof || (proof instanceof RegExp ? proof.test(said) : await proof());
  if (end !== 'done' || !proven) failed += 1;
  console.log(`JOB ${end === 'done' && proven ? 'ok ' : 'BAD'} ${took.toFixed(1)}s ${job} -> ${end}${proven ? '' : ', but it did not happen'}: ${said}`);
  if (end !== 'done') await bar.run(`document.querySelector('.stop')?.click()`);
}
console.log(`TOTAL ${jobs.length - failed} of ${jobs.length} right in ${total.toFixed(0)}s`);
child.kill();
eyes.close();
console.log(failed ? `FAILED: ${failed}` : 'PASSED');
process.exit(failed ? 1 : 0);
