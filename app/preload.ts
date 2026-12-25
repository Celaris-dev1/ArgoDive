import { contextBridge, ipcRenderer } from 'electron';
import type { AiBridge, BarBridge, BarState, Drawing, PhoneNow, Settings, SettingsBridge, Spot, WelcomeBridge } from './state.ts';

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
  chooseAi: send('choose-ai'),
  reading: send('reading'),
  drag: send('drag'),
  stop: send('stop'),
  close: send('close'),
  sound: send('sound'),
  area: send('area'),
};
const think =
  (name: keyof AiBridge) =>
  (...args: unknown[]) =>
    ipcRenderer.invoke('ai', name, ...args);
const ai: AiBridge = {
  find: think('find') as AiBridge['find'],
  local: think('local') as AiBridge['local'],
  use: think('use') as AiBridge['use'],
  letIn: think('letIn') as AiBridge['letIn'],
  getCode: think('getCode'),
};
const settings: SettingsBridge = {
  ai,
  load: () => ipcRenderer.invoke('settings'),
  save: (change) => ipcRenderer.invoke('save', change),
  onLoading: (listener) => void ipcRenderer.on('loading', (_, part: number | undefined) => listener(part)),
  phone: () => ipcRenderer.invoke('phone'),
  onPhone: (listener) => void ipcRenderer.on('phone', (_, now: PhoneNow) => listener(now)),
  forgetPhones: send('forget-phones'),
};
const ask =
  (name: keyof WelcomeBridge) =>
  (...args: unknown[]) =>
    ipcRenderer.invoke('welcome', name, ...args);
const welcome: WelcomeBridge = {
  ai,
  load: ask('load') as WelcomeBridge['load'],
  access: ask('access') as WelcomeBridge['access'],
  allow: ask('allow'),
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
  sight: { started: send('sight-started'), seen: send('sight-seen') },
  bar,
  settings,
  welcome,
  mac: process.platform === 'darwin',
  grab: send('grab'),
  onDraw: (listener: (drawing: Drawing) => void) => void ipcRenderer.on('draw', (_, drawing: Drawing) => listener(drawing)),
  ready: send('ready'),
});
