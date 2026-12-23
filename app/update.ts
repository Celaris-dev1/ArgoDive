/** Keeps the installed app up to date from its public releases on GitHub. Each file is checked against the hash its release lists. */
import { app, powerMonitor } from 'electron';
import updater from 'electron-updater';

const LOOK_EVERY_MS = 6 * 3_600_000;
const TRY_EVERY_MS = 60_000;
/** Dive restarts by itself only when nobody has touched the computer for this long. */
const AWAY_S = 15 * 60;

/** `ready` is told when a newer version has arrived; `busy` holds the restart back. Returns what restarts Dive now. */
export function keepUpdated(ready: () => void, busy: () => boolean): () => void {
  const restart = () => updater.autoUpdater.quitAndInstall(true, true);
  if (!app.isPackaged || process.env.DIVE_BASE_URL || process.platform !== 'win32') return restart;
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
