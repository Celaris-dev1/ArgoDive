/** The desktop app: a small bar at the bottom of the screen and a see-through layer for drawing. */
import { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, net, screen as displays, session as web, shell, systemPreferences, Tray, utilityProcess } from 'electron';
import type { BrowserWindowConstructorOptions, UtilityProcess } from 'electron';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { startDriver } from '../src/driver.ts';
import type { Driver } from '../src/driver.ts';
import { dive, headStart } from '../src/engine.ts';
import type { Head } from '../src/engine.ts';
import { keeping } from '../src/folders.ts';
import { memory } from '../src/habits.ts';
import type { Habits, Memory } from '../src/habits.ts';
import type { Pixels } from '../src/aim.ts';
import { hands } from '../src/hands.ts';
import type { ToComputer, ToPhone } from '../src/link.ts';
import { ensureDriver } from '../src/install.ts';
import { complete } from '../src/instant.ts';
import { numberSaid, wantsNumbers } from '../src/numbers.ts';
import { Screen } from '../src/screen.ts';
import type { Action, Picture, Rect } from '../src/screen.ts';
import { ensureSpeech } from '../src/speech.ts';
import type { FromEars, ToEars } from './ears.ts';
import { letPhonesIn } from './phones.ts';
import type { Phones } from './phones.ts';
import { forgetSecret, loadSecret, saveSecret } from './secrets.ts';
import { Session } from './session.ts';
import { REST, SETTINGS, SPOTS } from './state.ts';
import type { Access, AiBridge, BarState, Care, Drawing, PhoneNow, Settings, Spot, Voice, WelcomeBridge } from './state.ts';
import { checkInvite, GATEWAY as ARGO, PAGE, thinking } from './think.ts';
import { keepUpdated } from './update.ts';
import { toLayout, watcher } from './watch.ts';

const GATEWAY = process.env.DIVE_BASE_URL || ARGO;
const FEEDBACK = `${PAGE}#feedback`;
const BAR = { width: 580, height: 420 };
/** The work goes on once the mouse has been still this long. */
const STILL_MS = 1_400;
const CARES: Care[] = ['risky', 'all', 'none', 'show'];
/** A screen looked at longer ago than this may have changed. */
const STALE_MS = 4_000;
/** How long the robot takes to slide off the edge. */
const LEAVE_MS = 450;
const MIC_PAGE: Partial<Record<NodeJS.Platform, string>> = {
  win32: 'ms-settings:privacy-microphone',
  darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
};
const ACCESS_PAGE: Record<keyof Access, string> = {
  see: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  use: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
};
/** The browser's own way to the internet: it keeps connections open and follows the computer's proxy settings. */
const send = (url: string, init: RequestInit) => net.fetch(url, init);
const here = import.meta.dirname;
const home = process.env.DIVE_HOME || join(homedir(), '.argo-dive');
/** A screen full of photos is several times lighter this way, which is most of the wait on slow internet. */
function lighten(full: Picture): Picture {
  const data = nativeImage.createFromBuffer(Buffer.from(full.data, 'base64')).toJPEG(80).toString('base64');
  return data && data.length < full.data.length ? { ...full, mimeType: 'image/jpeg', data } : full;
}
function pixels(full: Picture): Pixels {
  const image = nativeImage.createFromBuffer(Buffer.from(full.data, 'base64'));
  return { ...image.getSize(), data: image.toBitmap() };
}
const HABITS = join(home, 'habits.json');
function loadHabits(): Memory {
  let habits: Habits = {};
  try {
    habits = JSON.parse(readFileSync(HABITS, 'utf8')) as Habits;
  } catch {
    // Nothing has been learned yet.
  }
  return memory(habits, (now) => writeFileSync(HABITS, JSON.stringify(now), { mode: 0o600 }));
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function loadSettings(): Partial<Settings> {
  try {
    const { spot, ...saved } = JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8')) as Partial<Settings>;
    return spot && SPOTS.includes(spot) ? { ...saved, spot } : saved;
  } catch {
    return {};
  }
}

export async function start() {
  nativeTheme.themeSource = 'light';
  const kept = { invite: process.env.DIVE_API_KEY || (await loadSecret(home, 'invite')), key: await loadSecret(home, 'key') };
  // People who came in with a code before there was a choice keep Argo's AI.
  let settings: Settings = { ...SETTINGS, ...(kept.invite ? { ai: { from: 'argo' } } : {}), ...loadSettings() };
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
    // On a Mac this lets the person type to Dive while their own app stays the one in use.
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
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

  /** Where that is on the drawing. */
  function onOverlay(at: Rect): Rect {
    const origin = overlay.getBounds();
    const { x, y, w, h } = toLayout(at);
    return { x: x - origin.x, y: y - origin.y, w, h };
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

  let habits = loadHabits();
  const remembered = () => (settings.learn ? habits : undefined);
  const watch = watcher(here, toLayout);
  const places = keeping({ desktop: app.getPath('desktop'), documents: app.getPath('documents'), downloads: app.getPath('downloads') }, app.getPath('home'));
  const needsFront = new Set<string>();
  const view = (driver: Driver) => new Screen(driver, undefined, { needsFront, hands, pid: process.pid, aside, lighten, pixels, isPrivate, ...places, watch: (...what) => aside(() => watch(...what)), about: settings.notes ? `${places.about}\nThe person asked you to always keep this in mind: ${settings.notes}` : places.about });
  const isPrivate = (name: string) => {
    const app = name.toLowerCase();
    return settings.hidden.toLowerCase().split(',').some((each) => each.trim() !== '' && app.includes(each.trim()));
  };
  const mind = thinking({
    gateway: GATEWAY,
    send,
    kept,
    ai: () => settings.ai,
    choose(ai) {
      keep({ ai });
      warm();
      void listen().catch(() => {});
    },
    keep: async (name, value) => (value ? saveSecret(home, name, value).catch(() => {}) : forgetSecret(home, name)),
    getCode: () => void shell.openExternal(PAGE),
    ...(process.env.DIVE_MODEL ? { models: process.env.DIVE_MODEL.split(',') } : {}),
  });
  /** Shaking hands with the service takes a few round trips, so that happens while the person is still talking. */
  function warm() {
    const { ai } = settings;
    if (ai.from !== 'none') web.defaultSession.preconnect({ url: ai.from === 'own' ? ai.baseUrl : GATEWAY, numSockets: 2 });
  }
  /** What was begun while the person was still finishing the sentence. */
  let head: (Head & { stop: AbortController; at: number }) | null = null;
  let current: Screen | null = null;
  let phones: Phones | null = null;
  let now: BarState = REST;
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
          mind.model(),
          {
            ...hooks,
            care: settings.care,
            memory: remembered(),
            numbers(items) {
              hooks.numbers?.(items);
              draw({ type: 'numbers', items: items.map(({ n, at }) => ({ n, at: onOverlay(at) })) });
            },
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
                if (phones?.connected) void screen.shown().then((picture) => picture && phones?.send({ type: 'picture', ...picture }), () => {});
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
      now = state;
      phones?.send({ type: 'state', state });
      if (state.mode === 'rest') draw({ type: 'clear' });
      bar.webContents.send('state', state);
      clearTimeout(leaving);
      if (state.away) leaving = setTimeout(() => bar.hide(), LEAVE_MS);
    },
    (action) => {
      if (current) point(current, action, true);
    },
    () => settings.stay,
  );

  /** A short pause is enough to begin looking and thinking; only a longer one ends the request. */
  function paused(words: string, over: boolean) {
    if (guide) return over && guide.webContents.send('over');
    const past = session.ahead();
    const number = past?.at(-1)?.numbers && numberSaid(words) !== undefined;
    if (over || (past && (complete(words) || wantsNumbers(words) || number))) return bar.webContents.send('over');
    if (!past || !settings.autoSend || head?.task === words) return;
    void control().then((driver) => {
      if (!session.ahead()) return;
      const stop = new AbortController();
      head?.stop.abort();
      head = { ...headStart(words, view(driver), mind.model(), { mark: true, care: settings.care, memory: remembered() }, stop.signal, past), stop, at: Date.now() };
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
    if (!settings.welcomed) return welcome();
    warm();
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
  fromBar('reading', (on: boolean) => {
    session.reading(on === true);
    if (process.platform === 'darwin') bar.setIgnoreMouseEvents(on !== true, { forward: true });
  });
  // Elsewhere the window is cut to what is drawn; on a Mac clicks pass through until the pointer is on the bar.
  if (process.platform === 'darwin') bar.setIgnoreMouseEvents(true, { forward: true });
  fromBar('deaf', (why: unknown) => session.deaf(why === 'blocked' ? 'blocked' : 'missing'));
  fromBar('allow-mic', allowMic);
  fromBar('choose-ai', openSettings);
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

  /** The windows that open are one white page: only the buttons that close them belong to the computer. */
  const page = {
    useContentSize: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    autoHideMenuBar: true,
    title: 'Argo Dive',
    backgroundColor: '#ffffff',
    titleBarStyle: 'hidden',
    titleBarOverlay: process.platform === 'darwin' ? true : { color: '#ffffff', symbolColor: '#525252', height: 40 },
    webPreferences: { preload: join(here, 'preload.cjs') },
  } satisfies BrowserWindowConstructorOptions;
  function openPage(size: { width: number; height: number }, hash: string): BrowserWindow {
    const window = new BrowserWindow({ ...page, ...size, show: false });
    window.once('ready-to-show', () => window.show());
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    void window.loadFile(join(here, 'page.html'), { hash });
    return window;
  }

  /** The introduction, and the only way in: nothing runs until it has been through. */
  function welcome() {
    if (guide) return guide.focus();
    session.close();
    const window = openPage({ width: 780, height: 560 }, 'welcome');
    guide = window;
    bar.hide();
    window.on('closed', () => {
      guide = null;
      if (settings.welcomed) bar.showInactive();
    });
  }
  const guided: { [K in keyof WelcomeBridge]?: (...args: never[]) => unknown } = {
    load: () => ({ ai: settings.ai, invited: Boolean(kept.invite), settings }),
    access: () => access(),
    allow: (what: unknown) => allow(what === 'see' ? 'see' : 'use'),
    talk: () => {
      talk();
      return listen().then(() => true, () => false);
    },
    sound: (samples: Float32Array) => tell({ type: 'sound', samples }),
    heard: (quiet: unknown) => heard(quiet === true),
    allowMic,
    voice: (voice: unknown) => useVoice(voice === 'large' ? 'large' : 'small', (part) => guide?.webContents.send('loading', part)),
    finish: (task: string) => {
      keep({ welcomed: true });
      void phoneLine();
      guide?.close();
      settle();
      if (task) session.submit(String(task));
      else session.close();
    },
  };
  ipcMain.handle('welcome', (event, name: keyof WelcomeBridge, ...args) =>
    event.sender === guide?.webContents ? guided[name]?.(...(args as never[])) : undefined,
  );

  /** What a Mac lets Dive do. Other computers do not ask. */
  function access(): Access {
    if (process.platform !== 'darwin') return { see: true, use: true };
    return { see: systemPreferences.getMediaAccessStatus('screen') === 'granted', use: systemPreferences.isTrustedAccessibilityClient(false) };
  }
  /** Asking puts Dive on the Mac's list; the person turns it on there. */
  async function allow(what: keyof Access) {
    if (process.platform !== 'darwin') return;
    if (what === 'use') systemPreferences.isTrustedAccessibilityClient(true);
    else await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } }).catch(() => {});
    await shell.openExternal(ACCESS_PAGE[what]);
  }

  ipcMain.handle('ai', (event, name: keyof AiBridge, ...args) =>
    event.sender === guide?.webContents || event.sender === panel?.webContents ? (mind.bridge[name] as ((...all: unknown[]) => unknown) | undefined)?.(...args) : undefined,
  );

  let panel: BrowserWindow | null = null;
  function openSettings() {
    if (panel) return panel.focus();
    panel = openPage({ width: 720, height: 540 }, 'settings');
    panel.on('closed', () => {
      panel = null;
    });
  }
  ipcMain.handle('settings', (event) =>
    event.sender === panel?.webContents ? { ...settings, invited: Boolean(kept.invite), atLogin: app.getLoginItemSettings().openAtLogin } : null,
  );
  ipcMain.handle('save', async (event, change: Partial<Settings & { atLogin: boolean }>) => {
    if (event.sender !== panel?.webContents) return false;
    if (typeof change.atLogin === 'boolean') app.setLoginItemSettings({ openAtLogin: change.atLogin });
    for (const name of ['autoSend', 'stay', 'speak', 'learn', 'phone'] as const) if (typeof change[name] === 'boolean') keep({ [name]: change[name] });
    if (typeof change.phone === 'boolean') await phoneLine();
    if (change.learn === false) {
      rmSync(HABITS, { force: true });
      habits = loadHabits();
    }
    for (const name of ['hidden', 'notes'] as const) if (typeof change[name] === 'string') keep({ [name]: change[name].trim().slice(0, 2000) });
    if (change.care && CARES.includes(change.care)) keep({ care: change.care });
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

  /** Opens or closes the way in for phones. */
  async function phoneLine() {
    phones?.close();
    phones = null;
    if (settings.phone && settings.welcomed) {
      let secret = await loadSecret(home, 'phone');
      if (!secret) {
        secret = randomBytes(32).toString('base64');
        await saveSecret(home, 'phone', secret).catch(() => {});
      }
      const open = await letPhonesIn({ secret: new Uint8Array(Buffer.from(secret, 'base64')), port: settings.phonePort }, { change: tellPhone, message: fromPhone }).catch(() => null);
      phones = open;
      if (open && open.port !== settings.phonePort) keep({ phonePort: open.port });
    }
    tellPhone();
  }
  const phoneNow = (): PhoneNow => ({ code: phones?.code() ?? '', connected: Boolean(phones?.connected) });
  function tellPhone() {
    panel?.webContents.send('phone', phoneNow());
    // Whoever just came in sees at once what is going on.
    phones?.send({ type: 'state', state: now });
  }
  function fromPhone(message: ToComputer, answer: (message: ToPhone<BarState>) => void) {
    if (message.type === 'submit') session.submit(String(message.text).slice(0, 4000));
    else if (message.type === 'confirm' && now.mode === 'confirm' && message.about === now.text) session.confirm(message.yes === true);
    else if (message.type === 'stop') session.stop();
    else if (message.type === 'again') session.again();
    else if (message.type === 'look' && !current) {
      void control()
        .then(async (driver) => {
          const screen = view(driver);
          await screen.look();
          const picture = await screen.shown();
          if (picture) answer({ type: 'picture', ...picture });
        })
        .catch(() => {});
    }
  }
  ipcMain.handle('phone', (event) => (event.sender === panel?.webContents ? phoneNow() : null));
  ipcMain.on('forget-phones', (event) => {
    if (event.sender !== panel?.webContents) return;
    forgetSecret(home, 'phone');
    void phoneLine();
  });

  settle();
  displays.on('display-metrics-changed', settle);
  await Promise.all([bar.loadFile(join(here, 'page.html')), overlay.loadFile(join(here, 'page.html'), { hash: 'overlay' })]);

  const tray = new Tray(nativeImage.createFromPath(join(here, process.platform === 'darwin' ? 'trayTemplate.png' : 'tray.png')));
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
        ...(newer ? [{ label: process.platform === 'darwin' ? 'Get the new version' : 'Restart to update', click: restart }] : []),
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
  void phoneLine();
  if (!settings.welcomed) welcome();
  app.on('second-instance', open);
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    phones?.close();
    void driver?.then((running) => running.close()).catch(() => {});
  });
  // Ready before the first request, so it does not wait for this.
  void control().catch(() => {});
  if (settings.welcomed) void listen().catch(() => {});
  // A code that was taken back is asked for again.
  if (settings.ai.from === 'argo' && kept.invite && !process.env.DIVE_API_KEY && (await checkInvite(GATEWAY, kept.invite)) === 'bad') {
    kept.invite = '';
    forgetSecret(home, 'invite');
    keep({ ai: { from: 'none' } });
    if (settings.welcomed) openSettings();
  }
}
