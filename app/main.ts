import { app } from 'electron';
import { start } from './desktop.ts';

// Windows groups the app's windows and its start entry by this name.
app.setAppUserModelId('top.argoai.dive');

// Electron is only ready once this file has finished loading, so nothing here may wait for it.
if (app.requestSingleInstanceLock()) void app.whenReady().then(start);
else app.quit();
