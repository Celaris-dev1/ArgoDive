import { app } from 'electron';
import { start } from './desktop.ts';

// Electron is only ready once this file has finished loading, so nothing here may wait for it.
if (app.requestSingleInstanceLock()) void app.whenReady().then(start);
else app.quit();
