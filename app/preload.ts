import { contextBridge, ipcRenderer } from 'electron';
import type { BarBridge, BarState, Drawing } from './state.ts';

const send =
  (name: string) =>
  (...args: unknown[]) =>
    ipcRenderer.send(name, ...args);
const bar: BarBridge = {
  onState: (listener) => void ipcRenderer.on('state', (_, state: BarState) => listener(state)),
  onLook: (listener) => void ipcRenderer.on('look', (_, x: number, y: number) => listener(x, y)),
  open: send('open'),
  submit: send('submit'),
  confirm: send('confirm'),
  mic: send('mic'),
  typing: send('typing'),
  stop: send('stop'),
  close: send('close'),
  sound: send('sound'),
  area: send('area'),
};
contextBridge.exposeInMainWorld('dive', {
  bar,
  onDraw: (listener: (drawing: Drawing) => void) => void ipcRenderer.on('draw', (_, drawing: Drawing) => listener(drawing)),
  ready: send('ready'),
});
