/** Plays small games with the real screen and the real pointer, to see how well Dive aims: `electron build/play.js`. */
import { app, BrowserWindow, ipcMain } from 'electron';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { toLayout, watcher } from '../app/watch.ts';
import { startDriver } from '../src/driver.ts';
import { hands } from '../src/hands.ts';
import { ensureDriver } from '../src/install.ts';
import { Screen } from '../src/screen.ts';
import { comeForward, shoot } from './bar.ts';
import type { Action } from '../src/screen.ts';

const PAGE = `<title>Aiming test</title><body style="margin:0;background:#f4f4f4;overflow:hidden"><canvas></canvas><script>
const { ipcRenderer } = require('electron'); const c = document.querySelector('canvas'), g = c.getContext('2d');
let W = 0, H = 0; const R = 16;
let game = '', x = -99, y = -99, vx = 0, vy = 0, mouse = { x: 0, y: 0 }, since = 0, times = [], off = [], behind = [], far = [], hits = 0, misses = 0, stray = 0, last = 0, begun = 0;
const jump = () => { let a, b; do { a = R + Math.random() * (W - 2 * R); b = R + Math.random() * (H - 2 * R); } while (Math.hypot(a - x, b - y) < 80); x = a; y = b; since = performance.now(); };
addEventListener('mousemove', (e) => mouse = { x: e.clientX, y: e.clientY });
addEventListener('mousedown', (e) => { if (game !== 'aim') return; if (Math.hypot(e.clientX - x, e.clientY - y) <= R) { if (since) times.push(performance.now() - since); jump(); } else stray++; });
ipcRenderer.on('game', (_, name) => { W = c.width = innerWidth; H = c.height = innerHeight; game = name; x = W / 2; y = H / 3; times = []; off = []; behind = []; far = []; hits = misses = stray = since = begun = 0; vx = 0.42; vy = 0.36; });
let ends = 0;
ipcRenderer.on('go', (_, ms) => { begun = performance.now(); ends = begun + ms; });
ipcRenderer.on('stop', () => ipcRenderer.send('score', { times, off, behind, far, hits, misses, stray }));
const BAT = 80;
(function draw(now) { const dt = Math.min(now - last || 0, 50); last = now;
  if (begun && game === 'curve') { const t = (now - begun) / 1000; x = W / 2 + Math.sin(t * 1.7) * (W / 2 - 40); y = H / 2 + Math.sin(t * 2.3) * (H / 2 - 40); const sx = 1.7 * Math.cos(t * 1.7) * (W / 2 - 40) / 1000, sy = 2.3 * Math.cos(t * 2.3) * (H / 2 - 40) / 1000; if (Math.hypot(mouse.x - x, mouse.y - y) > 100) far.push(t.toFixed(1)); if (t > 1 && now < ends) { off.push(Math.hypot(mouse.x - x, mouse.y - y)); behind.push(((x - mouse.x) * sx + (y - mouse.y) * sy) / (sx * sx + sy * sy)); } }
  if (begun && game === 'bat') { x += vx * dt; y += vy * dt; if (x < R || x > W - R) { vx = -vx; x = Math.min(Math.max(x, R), W - R); } if (y < R) { vy = -vy; y = R; } if (y > H - 24 - R) { if (now < ends) Math.abs(mouse.x - x) <= BAT / 2 + 4 ? hits++ : misses++; vy = -vy; y = H - 24 - R; vx = (0.25 + Math.random() * 0.35) * (Math.random() < 0.5 ? -1 : 1); } }
  g.fillStyle = '#f4f4f4'; g.fillRect(0, 0, W, H); if (game === 'bat') { g.fillStyle = '#333'; g.fillRect(mouse.x - BAT / 2, H - 20, BAT, 10); }
  g.fillStyle = '#d22'; g.beginPath(); g.arc(x, y, R, 0, 7); g.fill(); requestAnimationFrame(draw); })(performance.now());
</script>`;
interface Score {
  times: number[];
  off: number[];
  /** How long ago the thing was where the pointer is, in ms. */
  behind: number[];
  /** When the pointer was nowhere near it, in seconds. */
  far: string[];
  hits: number;
  misses: number;
  stray: number;
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function run(): Promise<string> {
  const page = new BrowserWindow({ x: 150, y: 120, width: 800, height: 560, webPreferences: { nodeIntegration: true, contextIsolation: false } });
  await page.loadURL(`data:text/html,${encodeURIComponent(PAGE)}`);
  app.focus({ steal: true });
  await comeForward();
  const driver = await startDriver(process.env.DIVE_DRIVER ?? (await ensureDriver(homedir())), join(tmpdir(), 'dive-play'));
  try {
    const screen = new Screen(driver, undefined, { watch: watcher(import.meta.dirname, toLayout), hands });
    async function play(game: string, more: Partial<Extract<Action, { do: 'follow' }>>, seconds: number): Promise<Score & { report: string }> {
      page.webContents.send('game', game);
      await sleep(200);
      await screen.look();
      const { look } = await screen.act([{ do: 'window', title: 'Aiming test' }]);
      await screen.see();
      if (!look.picture) throw new Error('There is no picture of the window.');
      // Where the red ball is in the picture: the inside of the window, plus what is around it.
      const [outer, inner, box] = [page.getBounds(), page.getContentBounds(), (await screen.place({ x: 0, y: 0 })) ?? { x: 0, y: 0, w: 0, h: 0 }];
      const scale = look.picture.width / outer.width;
      const [cx, cy] = [(inner.x - outer.x + inner.width / 2) * scale, (inner.y - outer.y + inner.height / 3) * scale];
      const side = 38 * scale;
      if (process.env.DIVE_DEBUG) console.log(JSON.stringify({ outer, inner, box, picture: [look.picture.width, look.picture.height] }));
      const following = new Promise<number>((resolve) => ipcMain.once('sight-started', () => resolve(performance.now())));
      const done = screen.act([{ do: 'follow', x: cx - side / 2, y: cy - side / 2, w: side, h: side, clicks: 0, seconds, ...more }]);
      const began = (await Promise.race([following, done.then(() => 0)])) || performance.now();
      await sleep(500);
      if (process.platform === 'darwin') await shoot(`play-${game}`);
      // Once Dive has let go of it, there is nothing left to measure.
      page.webContents.send('go', seconds * 1000 - (performance.now() - began));
      const { report } = await done;
      const score = new Promise<Score>((resolve) => ipcMain.once('score', (_, all: Score) => resolve(all)));
      page.webContents.send('stop');
      return { report, ...(await score) };
    }
    const at = (list: number[], part: number) => Math.round([...list].sort((a, b) => a - b)[Math.floor(list.length * part)] ?? Number.NaN);
    const aim = await play('aim', { clicks: 25 }, 30);
    console.log(`${aim.report} TIME per target: best ${at(aim.times, 0)}, middle ${at(aim.times, 0.5)}, slowest tenth ${at(aim.times, 0.9)} ms; ${aim.times.length} hit, ${aim.stray} beside it`);
    const curve = await play('curve', {}, 10);
    console.log(`${curve.report} OFF by: middle ${at(curve.off, 0.5)}, worst tenth ${at(curve.off, 0.9)} pixels, ${at(curve.behind, 0.5)} ms behind; far from it at ${[...new Set(curve.far)].join(' ')} s`);
    const bat = await play('bat', { along: 'x' }, 20);
    console.log(`${bat.report} BALLS: ${bat.hits} caught, ${bat.misses} missed`);
    if (aim.times.length < 20) return 'Too few targets were hit.';
    if (at(curve.off, 0.5) > 16) return 'The pointer was beside the target.';
    return bat.hits > 5 && bat.misses <= 1 ? '' : 'Balls were missed.';
  } finally {
    driver.close();
  }
}

void app.whenReady().then(async () => {
  const failed = await run().catch((error: unknown) => String(error));
  console.log(failed ? `FAILED: ${failed}` : 'PASSED');
  app.exit(failed ? 1 : 0);
});
