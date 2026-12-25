/** Drives the bar of a running app from outside, and takes pictures of the whole screen. */
import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const windows = process.platform === 'win32';
const mac = process.platform === 'darwin';
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Puts this test's own window in front on a Mac, whatever was left open before. Dive does that for other programs;
 * here it runs inside the very program that owns the window, and a Mac lets no program do it to itself.
 */
export async function comeForward() {
  if (mac) await promisify(execFile)('osascript', ['-e', `tell application "System Events" to set frontmost of (first process whose unix id is ${process.pid}) to true`]).catch((error: Error) => console.log(error.message));
}

/** A picture of the whole screen, to look at afterwards. */
export async function shoot(name: string) {
  mkdirSync('shots', { recursive: true });
  const to = join(process.cwd(), 'shots', `${name}.png`);
  const command = windows
    ? ['powershell', '-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${to}')`]
    : mac
      ? ['screencapture', '-x', to]
      : ['scrot', '-o', to];
  const [program = '', ...rest] = command;
  // Some of these tests run inside Electron.
  await promisify(execFile)(program, rest).catch((error: Error) => console.log(error.message));
}

export async function until<T>(what: string, look: () => Promise<T | false | null | undefined>, ms = 30_000): Promise<T> {
  const from = performance.now();
  for (;;) {
    const found = await look().catch(() => null);
    if (found) {
      console.log(`${what}: ${Math.round(performance.now() - from)}ms`);
      return found;
    }
    if (performance.now() - from > ms) throw new Error(`Waited too long for: ${what}`);
    await sleep(60);
  }
}

/** Finds a window of an app started with --remote-debugging-port=9333. */
async function attach(page: string) {
  const address = await until(`${page} opens`, async () => {
    const pages = (await (await fetch('http://127.0.0.1:9333/json/list')).json()) as { url: string; webSocketDebuggerUrl: string }[];
    return pages.find(({ url }) => url.endsWith(page))?.webSocketDebuggerUrl;
  });
  const socket = new WebSocket(address);
  await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));
  let id = 0;
  const run = (expression: string) =>
    new Promise<unknown>((resolve) => {
      const mine = ++id;
      const hear = ({ data }: MessageEvent) => {
        const answer = JSON.parse(String(data)) as { id: number; result?: { result?: { value?: unknown } } };
        if (answer.id !== mine) return;
        socket.removeEventListener('message', hear);
        resolve(answer.result?.result?.value);
      };
      socket.addEventListener('message', hear);
      socket.send(JSON.stringify({ id: mine, method: 'Runtime.evaluate', params: { expression, userGesture: true } }));
    });
  return run;
}

/** Goes through the introduction with a code, saying the line in it when there is a recording to say. */
export async function meet(code: string, { wrong = '', talks = false, look = async (_: string) => {} } = {}) {
  const run = await attach('#welcome');
  const text = async (at: string) => String(await run(`document.querySelector('${at}')?.textContent ?? ''`));
  const next = () => run(`document.querySelector('.next').click()`);
  const title = (words: string) => until(words, async () => (await text('h1')) === words);
  const type = (typed: string) =>
    run(`{const radio=document.querySelector('[value=argo]');if(!radio.checked)radio.click();const code=document.querySelector('#code');code.value=${JSON.stringify(typed)};code.form.requestSubmit()}`);
  const told = () => text('[data-way=argo] .wrong');
  await title("Hi, I'm Dive");
  await look('1-hello');
  await next();
  await title('Choose my AI');
  if (wrong) {
    await type(wrong);
    await until('wrong code is refused', async () => (await told()).includes("didn't work"));
  }
  await look('2-ai');
  await type(code);
  await until('the code is taken', async () => (await told()) === 'Ready.');
  await next();
  if (mac) {
    await title('Let me see and click');
    await look('2-access');
    await next();
  }
  await title('You stay in charge');
  await look('3-safety');
  await next();
  await title('Can I hear you?');
  let heard = '';
  if (talks) {
    await next();
    await until('hears the voice', async () => (await text('.status')) === 'Did I get that right?', 60_000);
    heard = await text('.heard');
    await look('4-voice');
    await next();
  } else await run(`document.querySelector('.others button').click()`);
  await title('Call me any time');
  await look('5-shortcut');
  await next();
  return heard;
}

/** Finds the bar. */
export async function openBar() {
  const run = await attach('/page.html');
  const mode = (wanted: string, ms?: number) => until(wanted, async () => (await run(`document.querySelector('.bar').dataset.mode`)) === wanted, ms);
  const enter = (text: string) =>
    run(`{const t=document.querySelector('textarea');t.value=${JSON.stringify(text)};t.dispatchEvent(new Event('input'));document.querySelector('form').requestSubmit()}`);
  /** How the work ended: done, failed, or waiting for the person. */
  const settled = (ms: number) =>
    until('ends', async () => {
      const now = String(await run(`document.querySelector('.bar').dataset.mode`));
      return ['done', 'failed', 'asking', 'confirm'].includes(now) && now;
    }, ms);
  return { run, mode, enter, settled };
}
