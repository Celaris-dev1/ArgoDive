/** Drives the bar of a running app from outside, and takes pictures of the whole screen. */
import { join } from 'node:path';

const windows = process.platform === 'win32';
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A picture of the whole screen, to look at afterwards. */
export async function shoot(name: string) {
  const to = join(process.cwd(), 'shots', `${name}.png`);
  const command = windows
    ? ['powershell', '-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${to}')`]
    : ['scrot', '-o', to];
  await Bun.spawn(command, { stdout: 'ignore', stderr: 'inherit' }).exited;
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
  const type = (typed: string) => run(`document.querySelector('#code').value=${JSON.stringify(typed)};document.querySelector('.next').click()`);
  await title("Hi, I'm Dive");
  if (wrong) {
    await type(wrong);
    await until('wrong code is refused', async () => (await text('.wrong')).includes("didn't work"));
  }
  await look('1-code');
  await type(code);
  await title('What I can do');
  await look('2-skills');
  await next();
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
  } else await run(`document.querySelector('.more button').click()`);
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
