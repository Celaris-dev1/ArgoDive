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

/** Finds the bar of an app started with --remote-debugging-port=9333. */
export async function openBar() {
  const address = await until('app opens', async () => {
    const pages = (await (await fetch('http://127.0.0.1:9333/json/list')).json()) as { url: string; webSocketDebuggerUrl: string }[];
    return pages.find((page) => page.url.endsWith('/page.html'))?.webSocketDebuggerUrl;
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
