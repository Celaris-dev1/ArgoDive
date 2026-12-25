/** Keeps the installed app up to date from its public releases on GitHub. Each file is checked against the hash its release lists. */
import { app, net, powerMonitor, shell } from 'electron';
import updater from 'electron-updater';
import { NEWEST, RELEASES, newer } from '../src/release.ts';
import type { Release } from '../src/release.ts';

const LOOK_EVERY_MS = 6 * 3_600_000;
const TRY_EVERY_MS = 60_000;
/** Dive restarts by itself only when nobody has touched the computer for this long. */
const AWAY_S = 15 * 60;

/** A Mac only lets a signed app replace itself, so there Dive says that a new version is out and opens its page. */
async function newerForMac(): Promise<boolean> {
  const response = await net.fetch(NEWEST);
  return newer((await response.json()) as Release[], app.getVersion()) !== undefined;
}

/** `ready` is told when a newer version has arrived; `busy` holds the restart back. Returns what brings the new version now. */
export function keepUpdated(ready: () => void, busy: () => boolean): () => void {
  const mac = process.platform === 'darwin';
  const restart = () => (mac ? void shell.openExternal(`https://github.com/${RELEASES}`) : updater.autoUpdater.quitAndInstall(true, true));
  if (!app.isPackaged || process.env.DIVE_BASE_URL) return restart;
  if (mac) {
    const look = () => void newerForMac().then((newer) => newer && ready(), () => {});
    look();
    setInterval(look, LOOK_EVERY_MS);
    return restart;
  }
  if (process.platform !== 'win32') return restart;
  const { autoUpdater } = updater;
  // Every release is a beta for now.
  autoUpdater.allowPrerelease = true;
  autoUpdater.logger = null;
  autoUpdater.on('error', () => {});
  autoUpdater.on('update-downloaded', () => {
    ready();
    setInterval(() => {
      if (!busy() && powerMonitor.getSystemIdleTime() > AWAY_S) restart();
    }, TRY_EVERY_MS);
  });
  // Without internet it simply looks again later.
  const look = () => void autoUpdater.checkForUpdates().catch(() => {});
  look();
  setInterval(look, LOOK_EVERY_MS);
  return restart;
}
