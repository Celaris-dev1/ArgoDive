/** The desktop app: a small bar at the bottom of the screen and a see-through layer for drawing. */
import { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, screen as displays, session as web, Tray, utilityProcess } from 'electron';
import type { UtilityProcess } from 'electron';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { startDriver } from '../src/driver.ts';
import type { Driver } from '../src/driver.ts';
import { dive } from '../src/engine.ts';
import { ensureDriver } from '../src/install.ts';
import { connect } from '../src/model.ts';
import { Screen } from '../src/screen.ts';
import type { Action, Rect } from '../src/screen.ts';
import { ensureSpeech } from '../src/speech.ts';
import type { FromEars, ToEars } from './ears.ts';
import { Session } from './session.ts';
import type { Drawing } from './state.ts';

const SHORTCUT = 'Control+Shift+Space';
const BAR = { width: 580, height: 360 };
const here = import.meta.dirname;
const home = process.env.DIVE_HOME || join(homedir(), '.argo-dive');
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function start() {
  const look = {
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    show: false,
    webPreferences: { preload: join(here, 'preload.cjs'), backgroundThrottling: false },
  } as const;
  const bar = new BrowserWindow({ ...look, ...BAR, title: 'Argo Dive' });
  const overlay = new BrowserWindow({ ...look, focusable: false, title: 'Argo Dive' });
  overlay.setIgnoreMouseEvents(true);
  for (const window of [bar, overlay]) {
    window.setAlwaysOnTop(true, 'screen-saver');
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
  }
  web.defaultSession.setPermissionRequestHandler((_, permission, answer) => answer(permission === 'media'));

  function settle() {
    const display = displays.getDisplayNearestPoint(displays.getCursorScreenPoint());
    const area = display.workArea;
    bar.setBounds({ x: Math.round(area.x + (area.width - BAR.width) / 2), y: area.y + area.height - BAR.height, ...BAR });
    overlay.setBounds(display.bounds);
  }

  /** The driver speaks in real pixels; windows are laid out in scaled ones. */
  function onOverlay(at: Rect): Rect {
    const origin = overlay.getBounds();
    if (process.platform !== 'win32') return { ...at, x: at.x - origin.x, y: at.y - origin.y };
    const start = displays.screenToDipPoint({ x: at.x, y: at.y });
    const end = displays.screenToDipPoint({ x: at.x + at.w, y: at.y + at.h });
    return { x: start.x - origin.x, y: start.y - origin.y, w: end.x - start.x, h: end.y - start.y };
  }
  const draw = (drawing: Drawing) => overlay.webContents.send('draw', drawing);

  /** Keeps the bar and the drawings out of a picture of the whole screen. */
  async function aside<T>(take: () => Promise<T>): Promise<T> {
    const windows = [bar, overlay];
    const protect = process.platform === 'win32' || process.platform === 'darwin';
    for (const window of windows) protect ? window.setContentProtection(true) : window.hide();
    await sleep(40);
    try {
      return await take();
    } finally {
      for (const window of windows) protect ? window.setContentProtection(false) : window.showInactive();
    }
  }

  let driver: Promise<Driver> | null = null;
  function control(): Promise<Driver> {
    driver ??= ensureDriver(home)
      .then((binary) => startDriver(process.env.DIVE_DRIVER || binary, join(home, 'driver-data')))
      .catch((error) => {
        driver = null;
        throw error;
      });
    return driver;
  }

  function point(screen: Screen, action: Action) {
    if (action.do !== 'click' && action.do !== 'type' && action.do !== 'set' && action.do !== 'scroll') return;
    const at = screen.place(action);
    if (!at) return;
    const spot = onOverlay(at);
    draw({ type: 'cursor', at: spot, press: action.do === 'click' });
    const { width, height } = overlay.getBounds();
    bar.webContents.send('look', ((spot.x + spot.w / 2) / width) * 2 - 1, (spot.y + spot.h / 2) / height - 1);
  }

  const session = new Session(
    async (task, hooks, signal) => {
      const apiKey = process.env.DIVE_API_KEY;
      if (!apiKey) return { ok: false, text: "Argo Dive isn't open yet.", steps: 0 };
      // Keys typed for the person must reach their app, not this bar.
      bar.blur();
      draw({ type: 'clear' });
      const screen = new Screen(await control(), undefined, { pid: process.pid, aside });
      try {
        return await dive(
          task,
          screen,
          connect({
            baseUrl: process.env.DIVE_BASE_URL || 'https://argoai.top/dive/v1',
            apiKey,
            models: process.env.DIVE_MODEL?.split(',') ?? ['glm-5.3-flash', 'deepseek-v4.1-flash'],
          }),
          {
            ...hooks,
            mark(marks) {
              hooks.mark?.(marks);
              draw({
                type: 'marks',
                marks: marks.map((mark) => ({ ...mark, at: onOverlay(mark.at) })),
                avoid: screen.places().map(onOverlay),
              });
            },
            event(event) {
              hooks.event?.(event);
              if (event.type === 'step') {
                for (const action of event.actions) point(screen, action);
              }
              if (process.env.DIVE_DEBUG) console.error(JSON.stringify(event));
            },
          },
          signal,
        );
      } finally {
        draw({ type: 'hide' });
      }
    },
    (state) => {
      if (state.mode === 'rest') draw({ type: 'clear' });
      bar.webContents.send('state', state);
    },
  );

  let ears: Promise<UtilityProcess> | null = null;
  let final: ((words: string) => void) | null = null;
  function listen(): Promise<UtilityProcess> {
    ears ??= ensureSpeech(home, (part) => session.loading(part))
      .then((files) => {
        const child = utilityProcess.fork(join(here, 'ears.js'), [], { serviceName: 'Argo Dive voice' });
        child.on('message', ({ words, final: last }: FromEars) => {
          if (last) final?.(words);
          else session.heard(words);
        });
        child.on('exit', () => {
          ears = null;
          final?.('');
        });
        child.postMessage({ type: 'load', files } satisfies ToEars);
        session.loading(undefined);
        return child;
      })
      .catch((error) => {
        ears = null;
        session.loading(undefined);
        throw error;
      });
    return ears;
  }
  const tell = (message: ToEars) => void ears?.then((child) => child.postMessage(message)).catch(() => {});

  function talk() {
    void listen().catch(() => session.mic(false));
    tell({ type: 'start' });
  }
  function open() {
    settle();
    bar.show();
    bar.focus();
    talk();
    session.open(true);
  }

  /** The last words are worked out from everything that was said before they are used. */
  async function submit(text: string) {
    if (!text && ears) {
      const words = await new Promise<string>((resolve) => {
        final = resolve;
        tell({ type: 'finish' });
      });
      final = null;
      if (words) session.heard(words);
    }
    session.submit(text);
  }

  const fromBar = (name: string, act: (...args: never[]) => void) =>
    ipcMain.on(name, (event, ...args) => {
      if (event.sender === bar.webContents) act(...(args as never[]));
    });
  fromBar('open', open);
  fromBar('submit', (text: string) => void submit(String(text)));
  fromBar('confirm', (yes: boolean) => session.confirm(yes === true));
  fromBar('mic', (on: boolean) => {
    if (on) talk();
    session.mic(on === true);
  });
  fromBar('typing', () => session.typing());
  fromBar('stop', () => session.stop());
  fromBar('close', () => session.close());
  fromBar('sound', (samples: Float32Array) => tell({ type: 'sound', samples }));
  fromBar('area', ({ x, y, w, h }: Rect) => {
    const area = { x: Math.max(0, Math.floor(x)), y: Math.max(0, Math.floor(y)), width: Math.ceil(w), height: Math.ceil(h) };
    if (process.platform !== 'darwin') bar.setShape([area]);
  });
  ipcMain.on('ready', (event) => BrowserWindow.fromWebContents(event.sender)?.showInactive());

  settle();
  displays.on('display-metrics-changed', settle);
  await Promise.all([bar.loadFile(join(here, 'page.html')), overlay.loadFile(join(here, 'page.html'), { hash: 'overlay' })]);

  const tray = new Tray(nativeImage.createFromPath(join(here, 'tray.png')));
  tray.setToolTip('Argo Dive');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Talk to Dive', accelerator: SHORTCUT, click: open },
      { type: 'separator' },
      { label: 'Quit', role: 'quit' },
    ]),
  );
  tray.on('click', open);
  globalShortcut.register(SHORTCUT, open);
  app.on('second-instance', open);
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    void driver?.then((running) => running.close()).catch(() => {});
  });
  // Ready before the first request, so it does not wait for this.
  void control().catch(() => {});
}
