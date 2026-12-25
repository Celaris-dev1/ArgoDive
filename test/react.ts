/** How long it takes from a change on the screen to the key arriving, with the real screen and real keys: `electron build/react.js`. */
import { app, BrowserWindow, ipcMain } from 'electron';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { toLayout, watcher } from '../app/watch.ts';
import { startDriver } from '../src/driver.ts';
import { ensureDriver } from '../src/install.ts';
import { Screen } from '../src/screen.ts';

const TIMES = 30;
/** Quicker than most people, with room for a slow test machine. */
const GOOD_MS = 200;
const PAGE = `<title>Reaction test</title><body style="margin:0;background:#fff"><script>
const { ipcRenderer } = require('electron'); let at = 0;
ipcRenderer.on('go', () => requestAnimationFrame(() => { document.body.style.background = '#d00'; at = performance.now(); }));
addEventListener('keydown', (event) => { ipcRenderer.send('arrived', event.key + (event.repeat ? ' (repeat)' : '') + ' at ' + Math.round(performance.now())); ipcRenderer.send('key', at ? performance.now() - at : -1); at = 0; document.body.style.background = '#fff'; });
</script>`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function run(): Promise<string> {
  const target = new BrowserWindow({ x: 150, y: 120, width: 600, height: 400, webPreferences: { nodeIntegration: true, contextIsolation: false } });
  await target.loadURL(`data:text/html,${encodeURIComponent(PAGE)}`);
  const driver = await startDriver(process.env.DIVE_DRIVER ?? (await ensureDriver(homedir())), join(tmpdir(), 'dive-react'));
  const times: number[] = [];
  ipcMain.on('key', (_, ms: number) => times.push(ms));
  try {
    const screen = new Screen(driver, undefined, { watch: watcher(import.meta.dirname, toLayout) });
    await screen.look();
    const { look } = await screen.act([{ do: 'window', title: 'Reaction test' }]);
    await screen.see();
    const { picture } = look;
    if (!picture) throw new Error('There is no picture of the window.');
    const { width, height } = picture;
    const done = screen.act([{ do: 'react', x: width * 0.3, y: height * 0.4, w: width * 0.3, h: height * 0.3, keys: 'space', times: TIMES, seconds: 40 }]);
    let over = false;
    void done.finally(() => (over = true)).catch(() => {});
    await sleep(2500);
    // Not in step with anything, so it cannot be guessed.
    for (let i = 0; i < TIMES && !over; i++) {
      target.webContents.send('go');
      await sleep(400 + Math.random() * 250);
    }
    console.log((await done).report);
    ipcMain.removeAllListeners('key');
    // Each way of pressing has to arrive once.
    const arrived: string[] = [];
    ipcMain.on('arrived', (_, key: string) => arrived.push(key));
    const { structuredContent } = await driver.call('list_windows');
    const own = (structuredContent?.windows as Record<string, unknown>[]).find((row) => row.title === 'Reaction test');
    const id = { pid: own?.pid, window_id: own?.window_id };
    for (const [name, tool, args] of [
      ['on the screen', 'press_key', { key: 'a', scope: 'desktop' }],
      ['on the screen, in steps', 'run_steps', { steps: [{ tool: 'press_key', args: { key: 'a', scope: 'desktop' } }] }],
      ['in the window, borrowed focus', 'run_steps', { ...id, foreground_fallback: true, steps: [{ tool: 'press_key', args: { key: 'a', delivery_mode: 'foreground' } }] }],
      ['in the window, quietly', 'run_steps', { ...id, steps: [{ tool: 'press_key', args: { key: 'a' } }] }],
      ['letter typed on the screen', 'type_text', { text: 'a', scope: 'desktop' }],
    ] as const) {
      arrived.length = 0;
      const result = await driver.call(tool, args);
      await sleep(400);
      console.log(`KEY ${name}: ${arrived.join(', ') || 'nothing'} | ${JSON.stringify(result.structuredContent ?? result.content).slice(0, 400)}`);
    }
  } finally {
    driver.close();
  }
  const early = times.filter((ms) => ms < 0).length;
  const sorted = times.filter((ms) => ms >= 0).sort((a, b) => a - b);
  const at = (part: number) => Math.round(sorted[Math.floor(sorted.length * part)] ?? Number.NaN);
  console.log(`TIME from change to key: best ${at(0)}, middle ${at(0.5)}, slowest tenth ${at(0.9)} ms; ${sorted.length} of ${TIMES} caught, ${early} pressed for nothing`);
  if (sorted.length < TIMES - 1 || early > 0) return 'Some changes were missed, or keys were pressed for nothing.';
  return at(0.5) <= GOOD_MS ? '' : 'It reacted too slowly.';
}

void app.whenReady().then(async () => {
  const failed = await run().catch((error: unknown) => String(error));
  console.log(failed ? `FAILED: ${failed}` : 'PASSED');
  app.exit(failed ? 1 : 0);
});
