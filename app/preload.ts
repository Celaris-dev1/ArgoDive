import { contextBridge, ipcRenderer } from 'electron';
import type { BarBridge, BarState, Drawing, Settings, SettingsBridge, Spot, WelcomeBridge } from './state.ts';

const send =
  (name: string) =>
  (...args: unknown[]) =>
    ipcRenderer.send(name, ...args);
const bar: BarBridge = {
  onState: (listener) => void ipcRenderer.on('state', (_, state: BarState) => listener(state)),
  onLook: (listener) => void ipcRenderer.on('look', (_, x: number, y: number) => listener(x, y)),
  onSettings: (listener) => void ipcRenderer.on('settings', (_, settings: Settings) => listener(settings)),
  onSpot: (listener) => void ipcRenderer.on('spot', (_, spot: Spot) => listener(spot)),
  onOver: (listener) => void ipcRenderer.on('over', () => listener()),
  open: send('open'),
  submit: send('submit'),
  confirm: send('confirm'),
  mic: send('mic'),
  deaf: send('deaf'),
  allowMic: send('allow-mic'),
  typing: send('typing'),
  again: send('again'),
  reading: send('reading'),
  drag: send('drag'),
  stop: send('stop'),
  close: send('close'),
  sound: send('sound'),
  area: send('area'),
};
const settings: SettingsBridge = {
  load: () => ipcRenderer.invoke('settings'),
  save: (change) => ipcRenderer.invoke('save', change),
  onLoading: (listener) => void ipcRenderer.on('loading', (_, part: number | undefined) => listener(part)),
};
const ask =
  (name: keyof WelcomeBridge) =>
  (...args: unknown[]) =>
    ipcRenderer.invoke('welcome', name, ...args);
const welcome: WelcomeBridge = {
  load: ask('load') as WelcomeBridge['load'],
  letIn: ask('letIn') as WelcomeBridge['letIn'],
  getCode: ask('getCode'),
  talk: ask('talk') as WelcomeBridge['talk'],
  sound: ask('sound'),
  heard: ask('heard') as WelcomeBridge['heard'],
  allowMic: ask('allowMic'),
  voice: ask('voice') as WelcomeBridge['voice'],
  onWords: (listener) => void ipcRenderer.on('words', (_, words: string) => listener(words)),
  onOver: bar.onOver,
  onLoading: settings.onLoading,
  onCalled: (listener) => void ipcRenderer.on('called', () => listener()),
  finish: ask('finish'),
};
contextBridge.exposeInMainWorld('dive', {
  bar,
  settings,
  welcome,
  mac: process.platform === 'darwin',
  grab: send('grab'),
  onDraw: (listener: (drawing: Drawing) => void) => void ipcRenderer.on('draw', (_, drawing: Drawing) => listener(drawing)),
  ready: send('ready'),
});
