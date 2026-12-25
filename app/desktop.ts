/** The desktop app: a small bar at the bottom of the screen and a see-through layer for drawing. */
import { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, screen as displays, session as web, shell, Tray, utilityProcess } from 'electron';
import type { UtilityProcess } from 'electron';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { startDriver } from '../src/driver.ts';
import type { Driver } from '../src/driver.ts';
import { dive, headStart } from '../src/engine.ts';
import type { Head } from '../src/engine.ts';
import { makeFolder, rightPath } from '../src/folders.ts';
import { ensureDriver } from '../src/install.ts';
import { complete } from '../src/instant.ts';
import { connect } from '../src/model.ts';
import { Screen } from '../src/screen.ts';
import type { Action, Picture, Rect } from '../src/screen.ts';
import { ensureSpeech } from '../src/speech.ts';
import type { FromEars, ToEars } from './ears.ts';
import { checkInvite, forgetInvite, loadInvite, saveInvite, tidy } from './invite.ts';
import { Session } from './session.ts';
import { SETTINGS, SPOTS } from './state.ts';
import type { Drawing, Settings, Spot, Voice, WelcomeBridge } from './state.ts';
import { keepUpdated } from './update.ts';

const GATEWAY = process.env.DIVE_BASE_URL || 'https://argoai.top/dive/v1';
const PAGE = 'https://argoai.top/dive';
const FEEDBACK = `${PAGE}#feedback`;
const BAR = { width: 580, height: 420 };
/** The work goes on once the mouse has been still this long. */
const STILL_MS = 1_400;
/** An answer usually takes a second or two; after this long the connection is taken for lost. */
const LOST_MS = 9_000;
/** A screen looked at longer ago than this may have changed. */
const STALE_MS = 4_000;
/** How long the robot takes to slide off the edge. */
const LEAVE_MS = 450;
const MIC_PAGE: Partial<Record<NodeJS.Platform, string>> = {
  win32: 'ms-settings:privacy-microphone',
  darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
};
const here = import.meta.dirname;
const home = process.env.DIVE_HOME || join(homedir(), '.argo-dive');
/** A screen full of photos is several times lighter this way, which is most of the wait on slow internet. */
function lighten(full: Picture): Picture {
  const data = nativeImage.createFromBuffer(Buffer.from(full.data, 'base64')).toJPEG(80).toString('base64');
  return data && data.length < full.data.length ? { ...full, mimeType: 'image/jpeg', data } : full;
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function loadSettings(): Settings {
  try {
    const saved = { ...SETTINGS, ...(JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8')) as Partial<Settings>) };
    return SPOTS.includes(saved.spot) ? saved : { ...saved, spot: SETTINGS.spot };
  } catch {
    return SETTINGS;
  }
}

export async function start() {
  let settings = loadSettings();
  let key = process.env.DIVE_API_KEY || (await loadInvite(home));
  function keep(change: Partial<Settings>) {
    settings = { ...settings, ...change };
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, 'settings.json'), JSON.stringify(settings, null, 2));
    bar.webContents.send('settings', settings);
  }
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
  for (const window of [bar, overlay]) {
    window.setAlwaysOnTop(true, 'screen-saver');
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
  }
  web.defaultSession.setPermissionRequestHandler((_, permission, answer) => answer(permission === 'media'));

  let display = displays.getDisplayNearestPoint(displays.getCursorScreenPoint());
  let spot: Spot = settings.spot;
  const corner = (at: Spot) => {
    const { x, y, width, height } = display.workArea;
    const left = at.endsWith('left') ? 0 : at.endsWith('right') ? width - BAR.width : (width - BAR.width) / 2;
    return { x: Math.round(x + left), y: at.startsWith('top') ? y : y + height - BAR.height };
  };
  function put(at: Spot) {
    spot = at;
    bar.setBounds({ ...corner(at), ...BAR });
    bar.webContents.send('spot', at);
  }
  function settle() {
    display = displays.getDisplayNearestPoint(displays.getCursorScreenPoint());
    put(settings.spot);
    overlay.setBounds(display.bounds);
  }

  let drawn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  /** The bar never covers what it is about to press: it crosses to the other edge. */
  function dodge(at: Rect) {
    const [box, origin] = [bar.getBounds(), overlay.getBounds()];
    const [x, y] = [box.x + drawn.x - origin.x, box.y + drawn.y - origin.y];
    if (at.x > x + drawn.w || at.x + at.w < x || at.y > y + drawn.h || at.y + at.h < y) return;
    put((spot.startsWith('top') ? spot.replace('top', 'bottom') : spot.replace('bottom', 'top')) as Spot);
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

  let guide: BrowserWindow | null = null;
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

  function point(screen: Screen, action: Action, hold = false) {
    if (action.do !== 'click' && action.do !== 'type' && action.do !== 'set' && action.do !== 'scroll') return;
    const at = screen.place(action);
    if (!at) return;
    const spot = onOverlay(at);
    dodge(spot);
    draw({ type: 'cursor', at: spot, press: !hold && action.do === 'click', hold });
    const { width, height } = overlay.getBounds();
    bar.webContents.send('look', ((spot.x + spot.w / 2) / width) * 2 - 1, (spot.y + spot.h / 2) / height - 1);
  }

  /** The mouse belongs to the person: moving it during work makes Dive wait. */
  function yieldMouse(signal: AbortSignal) {
    let last = displays.getCursorScreenPoint();
    let moved = 0;
    let acting = 0;
    const watch = setInterval(() => {
      const now = displays.getCursorScreenPoint();
      const far = Math.hypot(now.x - last.x, now.y - last.y) > 4;
      last = now;
      if (Date.now() < acting) return;
      if (far) moved = Date.now();
      session.hold(Date.now() - moved < STILL_MS);
    }, 120);
    signal.addEventListener('abort', () => clearInterval(watch), { once: true });
    return {
      /** Some actions move the real pointer; those are not the person. */
      act: (on: boolean) => {
        acting = on ? Number.POSITIVE_INFINITY : Date.now() + 300;
      },
      stop: () => clearInterval(watch),
    };
  }

  /** Esc stops the work from any app, not only while the bar is in use. */
  function stopKey(on: boolean) {
    globalShortcut.unregister('Escape');
    if (on) globalShortcut.register('Escape', () => session.escape());
  }

  const view = (driver: Driver) => new Screen(driver, undefined, { pid: process.pid, aside, lighten, about: folders, rightPath: (text) => rightPath(text, at, existsSync), makeFolder: (path) => makeFolder(path, places, app.getPath('home')) });
  const model = () =>
    connect(
      // The gateway picks the quickest AI itself; asking again is only for a connection that got lost.
      { baseUrl: GATEWAY, apiKey: key, models: process.env.DIVE_MODEL?.split(',') ?? ['argo-dive', 'argo-dive'] },
      process.env.DIVE_MODEL ? undefined : LOST_MS,
    );
  /** Without the person's name in it: Windows fills that in itself. */
  const at = (name: 'desktop' | 'documents' | 'downloads') => app.getPath(name).replace(app.getPath('home'), process.platform === 'win32' ? '%USERPROFILE%' : '~');
  const places = { desktop: app.getPath('desktop'), documents: app.getPath('documents'), downloads: app.getPath('downloads') };
  const folders = `The person's folders: Desktop is ${at('desktop')}, Documents is ${at('documents')}, Downloads is ${at('downloads')}. When saving or opening a file, put the whole path in the file name box, and press enter.`;
  /** What was begun while the person was still finishing the sentence. */
  let head: (Head & { stop: AbortController; at: number }) | null = null;
  let current: Screen | null = null;
  let leaving: ReturnType<typeof setTimeout> | undefined;
  const session: Session = new Session(
    async (task, hooks, signal, past) => {
      // Keys typed for the person must reach their app, not this bar.
      bar.blur();
      draw({ type: 'clear' });
      const begun = head?.task === task && Date.now() - head.at < STALE_MS ? head : undefined;
      if (!begun) head?.stop.abort();
      head = null;
      signal.addEventListener('abort', () => begun?.stop.abort(), { once: true });
      const screen = begun?.screen ?? view(await control());
      current = screen;
      const mouse = yieldMouse(signal);
      stopKey(true);
      try {
        return await dive(
          task,
          screen,
          model(),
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
              if (event.type === 'acted') {
                mouse.act(false);
                stopKey(true);
              }
              if (event.type === 'step') {
                mouse.act(true);
                // Dive's own Esc is for the app it works in.
                if (event.actions.some((action) => action.do === 'keys' && /esc/i.test(action.keys))) stopKey(false);
                draw({ type: 'clear' });
                for (const action of event.actions) point(screen, action);
              }
              if (process.env.DIVE_DEBUG) console.error(JSON.stringify(event));
            },
          },
          signal,
          past,
          begun,
        );
      } finally {
        mouse.stop();
        stopKey(false);
        current = null;
        if (signal.aborted) draw({ type: 'clear' });
        draw({ type: 'hide' });
      }
    },
    (state) => {
      if (state.mode === 'rest') draw({ type: 'clear' });
      bar.webContents.send('state', state);
      clearTimeout(leaving);
      if (state.away) leaving = setTimeout(() => bar.hide(), LEAVE_MS);
    },
    (action) => {
      if (current) point(current, action, true);
    },
  );

  /** A short pause is enough to begin looking and thinking; only a longer one ends the request. */
  function paused(words: string, over: boolean) {
    if (guide) return over && guide.webContents.send('over');
    const past = session.ahead();
    if (over || (past && complete(words))) return bar.webContents.send('over');
    if (!past || !settings.autoSend || head?.task === words) return;
    void control().then((driver) => {
      if (!session.ahead()) return;
      const stop = new AbortController();
      head?.stop.abort();
      head = { ...headStart(words, view(driver), model(), { mark: true }, stop.signal, past), stop, at: Date.now() };
    }).catch(() => {});
  }

  let ears: Promise<UtilityProcess> | null = null;
  let final: ((words: string) => void) | null = null;
  function listen(): Promise<UtilityProcess> {
    const loading = (part: number | undefined) => {
      session.loading(part);
      guide?.webContents.send('loading', part);
    };
    ears ??= ensureSpeech(home, loading, settings.voice)
      .then((files) => {
        const child = utilityProcess.fork(join(here, 'ears.js'), [], { serviceName: 'Argo Dive voice' });
        child.on('message', (heard: FromEars) => {
          if (heard.type === 'pause') return paused(heard.words, heard.over);
          if (heard.final) final?.(heard.words);
          else if (guide) guide.webContents.send('words', heard.words);
          else session.heard(heard.words);
        });
        child.on('exit', () => {
          ears = null;
          final?.('');
        });
        child.postMessage({ type: 'load', files } satisfies ToEars);
        loading(undefined);
        return child;
      })
      .catch((error) => {
        ears = null;
        loading(undefined);
        final?.('');
        throw error;
      });
    return ears;
  }
  const tell = (message: ToEars) => void ears?.then((child) => child.postMessage(message)).catch(() => {});

  function talk() {
    void listen().catch(() => session.mic(false));
    tell({ type: 'start' });
  }
  /** Everything heard so far, once the last of it has been worked out. */
  async function heard(quiet: boolean): Promise<string> {
    if (!ears) return '';
    const words = await new Promise<string>((resolve) => {
      final = resolve;
      tell({ type: 'finish', quiet });
    });
    final = null;
    return words;
  }
  /** Changes how well Dive hears. The voice in use stays until the new one is ready. */
  async function useVoice(voice: Voice, progress: (part: number | undefined) => void): Promise<boolean> {
    try {
      const files = await ensureSpeech(home, progress, voice);
      keep({ voice });
      tell({ type: 'load', files });
      return true;
    } catch {
      return false;
    } finally {
      progress(undefined);
    }
  }
  function open() {
    if (guide) {
      guide.focus();
      guide.webContents.send('called');
      return;
    }
    if (!key || !settings.welcomed) return welcome();
    if (!current) settle();
    bar.show();
    bar.focus();
    talk();
    session.open(true);
  }

  /** The last words are worked out from everything that was said before they are used. */
  async function submit(text: string, quiet: boolean) {
    if (!text) {
      const words = await heard(quiet);
      if (words) session.heard(words);
    }
    session.submit(text);
  }

  function allowMic() {
    const page = MIC_PAGE[process.platform];
    if (page) void shell.openExternal(page);
  }

  const fromBar = (name: string, act: (...args: never[]) => void) =>
    ipcMain.on(name, (event, ...args) => {
      if (event.sender === bar.webContents) act(...(args as never[]));
    });
  fromBar('open', open);
  fromBar('submit', (text: string, quiet: unknown) => void submit(String(text), quiet === true));
  fromBar('confirm', (yes: boolean) => session.confirm(yes === true));
  fromBar('mic', (on: boolean) => {
    if (on) talk();
    session.mic(on === true);
  });
  fromBar('typing', () => session.typing());
  fromBar('stop', () => session.stop());
  fromBar('close', () => {
    session.close();
  });
  fromBar('again', () => session.again());
  fromBar('reading', (on: boolean) => session.reading(on === true));
  fromBar('deaf', (why: unknown) => session.deaf(why === 'blocked' ? 'blocked' : 'missing'));
  fromBar('allow-mic', allowMic);
  fromBar('drag', (dx: number, dy: number, drop: boolean) => {
    const from = corner(spot);
    const [x, y] = [Math.round(from.x + Number(dx)), Math.round(from.y + Number(dy))];
    if (!drop) return bar.setPosition(x, y);
    const area = display.workArea;
    const [cx, cy] = [x + drawn.x + drawn.w / 2 - area.x, y + drawn.y + drawn.h / 2 - area.y];
    const side = cx < area.width / 3 ? ' left' : cx > (area.width * 2) / 3 ? ' right' : '';
    const next = `${cy < area.height / 2 ? 'top' : 'bottom'}${side}` as Spot;
    keep({ spot: next });
    put(next);
  });
  fromBar('sound', (samples: Float32Array) => tell({ type: 'sound', samples }));
  fromBar('area', ({ x, y, w, h }: Rect) => {
    const area = { x: Math.max(0, Math.floor(x)), y: Math.max(0, Math.floor(y)), width: Math.ceil(w), height: Math.ceil(h) };
    drawn = { x: area.x, y: area.y, w: area.width, h: area.height };
    if (process.platform !== 'darwin') bar.setShape([area]);
  });
  ipcMain.on('ready', (event) => {
    // One Dive at a time: the small one waits while the introduction is open.
    if (!guide || event.sender !== bar.webContents) BrowserWindow.fromWebContents(event.sender)?.showInactive();
  });
  // On Linux the pointer cannot be seen through a layer that lets clicks pass, so notes there are put away from the bar.
  overlay.setIgnoreMouseEvents(true, { forward: true });
  ipcMain.on('grab', (event, on: unknown) => {
    if (event.sender === overlay.webContents) overlay.setIgnoreMouseEvents(on !== true, { forward: true });
  });

  /** The introduction, and the only way in: nothing runs until it has been through. */
  function welcome() {
    if (guide) return guide.focus();
    session.close();
    const window = new BrowserWindow({
      width: 780,
      height: 540,
      useContentSize: true,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      autoHideMenuBar: true,
      title: 'Argo Dive',
      backgroundColor: '#fffaf4',
      webPreferences: { preload: join(here, 'preload.cjs') },
    });
    guide = window;
    bar.hide();
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.on('closed', () => {
      guide = null;
      if (key) bar.showInactive();
      // Closed early by someone who is already let in: they have seen enough.
      if (key && !settings.welcomed) keep({ welcomed: true });
    });
    void window.loadFile(join(here, 'page.html'), { hash: 'welcome' });
  }
  const guided: { [K in keyof WelcomeBridge]?: (...args: never[]) => unknown } = {
    load: () => ({ letIn: Boolean(key), settings }),
    letIn: async (typed: string) => {
      const code = tidy(String(typed));
      const answer = await checkInvite(GATEWAY, code);
      if (answer !== 'good') return answer;
      key = code;
      await saveInvite(home, code).catch(() => {});
      void listen().catch(() => {});
      return answer;
    },
    getCode: () => void shell.openExternal(PAGE),
    talk: () => {
      talk();
      return listen().then(() => true, () => false);
    },
    sound: (samples: Float32Array) => tell({ type: 'sound', samples }),
    heard: (quiet: unknown) => heard(quiet === true),
    allowMic,
    voice: (voice: unknown) => useVoice(voice === 'large' ? 'large' : 'small', (part) => guide?.webContents.send('loading', part)),
    finish: (task: string) => {
      if (!key) return;
      keep({ welcomed: true });
      guide?.close();
      settle();
      if (task) session.submit(String(task));
      else session.close();
    },
  };
  ipcMain.handle('welcome', (event, name: keyof WelcomeBridge, ...args) =>
    event.sender === guide?.webContents ? guided[name]?.(...(args as never[])) : undefined,
  );

  let panel: BrowserWindow | null = null;
  function openSettings() {
    if (panel) return panel.focus();
    panel = new BrowserWindow({
      width: 420,
      height: 527,
      useContentSize: true,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      autoHideMenuBar: true,
      title: 'Argo Dive',
      backgroundColor: '#15151c',
      webPreferences: { preload: join(here, 'preload.cjs') },
    });
    panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    panel.on('closed', () => {
      panel = null;
    });
    void panel.loadFile(join(here, 'page.html'), { hash: 'settings' });
  }
  ipcMain.handle('settings', (event) =>
    event.sender === panel?.webContents ? { ...settings, atLogin: app.getLoginItemSettings().openAtLogin } : null,
  );
  ipcMain.handle('save', (event, change: Partial<Settings & { atLogin: boolean }>) => {
    if (event.sender !== panel?.webContents) return false;
    if (typeof change.atLogin === 'boolean') app.setLoginItemSettings({ openAtLogin: change.atLogin });
    if (typeof change.autoSend === 'boolean') keep({ autoSend: change.autoSend });
    if (change.voice === 'small' || change.voice === 'large') return useVoice(change.voice, (part) => panel?.webContents.send('loading', part));
    if (typeof change.microphone === 'string') keep({ microphone: change.microphone });
    if (typeof change.shortcut !== 'string') return true;
    const before = settings.shortcut;
    globalShortcut.unregister(before);
    if (shortcut(change.shortcut)) {
      keep({ shortcut: change.shortcut });
      menu();
      return true;
    }
    shortcut(before);
    return false;
  });

  settle();
  displays.on('display-metrics-changed', settle);
  await Promise.all([bar.loadFile(join(here, 'page.html')), overlay.loadFile(join(here, 'page.html'), { hash: 'overlay' })]);

  const tray = new Tray(nativeImage.createFromPath(join(here, 'tray.png')));
  tray.setToolTip('Argo Dive');
  let newer = false;
  const restart = keepUpdated(
    () => {
      newer = true;
      menu();
    },
    () => !session.resting || guide !== null,
  );
  const menu = () =>
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Talk to Dive', accelerator: settings.shortcut, click: open },
        { label: 'How Dive works', click: welcome },
        { label: 'Settings', click: openSettings },
        { label: 'Give feedback', click: () => void shell.openExternal(FEEDBACK) },
        { type: 'separator' },
        ...(newer ? [{ label: 'Restart to update', click: restart }] : []),
        { label: 'Quit', role: 'quit' as const },
      ]),
    );
  menu();
  tray.on('click', open);
  /** False when another program holds the keys, or they are not keys at all. */
  function shortcut(keys: string): boolean {
    try {
      return globalShortcut.register(keys, open);
    } catch {
      return false;
    }
  }
  shortcut(settings.shortcut);
  bar.webContents.send('settings', settings);
  put(settings.spot);
  session.close();
  if (!key || !settings.welcomed) welcome();
  app.on('second-instance', open);
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    void driver?.then((running) => running.close()).catch(() => {});
  });
  // Ready before the first request, so it does not wait for this.
  void control().catch(() => {});
  if (key) void listen().catch(() => {});
  // A code that was taken back is asked for again.
  if (key && !process.env.DIVE_API_KEY && (await checkInvite(GATEWAY, key)) === 'bad') {
    key = '';
    forgetInvite(home);
    welcome();
  }
}
