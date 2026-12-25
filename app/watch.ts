/** The live view of the screen, for reacting quicker than any AI can look. It is only on while something is being watched, and stays on this computer. */
import { BrowserWindow, desktopCapturer, ipcMain, screen as displays, session } from 'electron';
import { join } from 'node:path';
import { DriverError } from '../src/driver.ts';
import type { Rect, Watch } from '../src/screen.ts';
import type { Clock } from './sight.ts';

const START_MS = 5_000;
/** Windows puts a picture together and hands it on one screen refresh after the other, and only then says when it was. */
const WINDOWS_HID_MS = 32;

/** `place` turns the driver's pixels into the ones windows are laid out in. */
export function watcher(here: string, place: (at: Rect) => Rect): Watch {
  return async (at, react, { times, ms, within }, signal) => {
    signal?.throwIfAborted();
    const spot = place(at);
    const display = displays.getDisplayMatching({ x: Math.round(spot.x), y: Math.round(spot.y), width: Math.max(Math.round(spot.w), 1), height: Math.max(Math.round(spot.h), 1) });
    const { bounds } = display;
    const own = session.fromPartition('sight');
    own.setPermissionRequestHandler((_, permission, answer) => answer(permission === 'display-capture'));
    own.setDisplayMediaRequestHandler((_, answer) => {
      desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).then(
        (screens) => answer({ video: screens.find((each) => each.display_id === String(display.id)) ?? screens[0] }),
        () => answer({}),
      );
    });
    const page = new BrowserWindow({ show: false, webPreferences: { preload: join(here, 'preload.cjs'), session: own, backgroundThrottling: false } });
    const { webContents } = page;
    if (process.env.DIVE_DEBUG) webContents.on('console-message', ({ message }) => console.log(message));
    let count = 0;
    let end: (error?: unknown) => void = () => {};
    const over = new Promise<void>((resolve, reject) => (end = (error) => (error === undefined ? resolve() : reject(error as Error))));
    let timer = setTimeout(() => end(new DriverError('The screen cannot be watched on this computer.')), START_MS);
    const started = (event: Electron.IpcMainEvent) => {
      if (event.sender !== webContents) return;
      clearTimeout(timer);
      timer = setTimeout(() => end(), ms);
    };
    // Following only ever needs the newest place, so one is done before the next is looked at.
    let busy = false;
    let newest: { x: number; y: number } | null = null;
    const go = () => {
      const spot = newest;
      newest = null;
      if (!spot || signal?.aborted) return void (busy = false);
      busy = true;
      react(onScreen({ x: bounds.x + spot.x * bounds.width, y: bounds.y + spot.y * bounds.height })).then((over) => (over === true ? end() : go()), end);
    };
    const seen = (event: Electron.IpcMainEvent, spot?: { x: number; y: number }) => {
      if (event.sender !== webContents || count >= times || signal?.aborted) return;
      count += 1;
      if (spot) {
        newest = spot;
        if (!busy) go();
        return;
      }
      const last = count >= times;
      react().then(() => last && end(), end);
    };
    const abort = () => end(signal?.reason);
    ipcMain.on('sight-started', started);
    ipcMain.on('sight-seen', seen);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      await page.loadFile(join(here, 'page.html'), { hash: 'sight' });
      const part = ({ x, y, w, h }: Rect) => ({ x: (x - bounds.x) / bounds.width, y: (y - bounds.y) / bounds.height, w: w / bounds.width, h: h / bounds.height });
      const clock: Clock = { ran: Number(process.hrtime.bigint()) / 1e6, at: performance.timeOrigin + performance.now(), hid: process.platform === 'win32' ? WINDOWS_HID_MS : 0 };
      const watched = [part(spot), clock, ...(within ? [part(place(within))] : [])].map((each) => JSON.stringify(each)).join();
      // Asking for the screen has to look like a click to the page.
      webContents.executeJavaScript(`watchSpot(${watched})`, true).catch(() => end(new DriverError('The screen cannot be watched on this computer.')));
      await over;
      return count;
    } finally {
      clearTimeout(timer);
      ipcMain.off('sight-started', started);
      ipcMain.off('sight-seen', seen);
      signal?.removeEventListener('abort', abort);
      page.destroy();
    }
  };
}

const onScreen = (at: { x: number; y: number }) => (process.platform === 'win32' ? displays.dipToScreenPoint({ x: Math.round(at.x), y: Math.round(at.y) }) : { x: Math.round(at.x), y: Math.round(at.y) });

/** The driver speaks in real pixels; windows are laid out in scaled ones. */
export function toLayout(at: Rect): Rect {
  if (process.platform !== 'win32') return at;
  const start = displays.screenToDipPoint({ x: at.x, y: at.y });
  const end = displays.screenToDipPoint({ x: at.x + at.w, y: at.y + at.h });
  return { x: start.x, y: start.y, w: end.x - start.x, h: end.y - start.y };
}
