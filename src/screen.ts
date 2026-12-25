/** Looks at one window at a time: its picture plus the numbered list of everything that can be used. */
import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { promisify } from 'node:util';
import { DriverError, resultText } from './driver.ts';
import { MADE, SAVED } from './folders.ts';
import { isTerminal } from './safety.ts';
import type { Driver, DriverResult } from './driver.ts';
import { slid, turn } from './aim.ts';
import type { Pixels } from './aim.ts';
import { canHold } from './hands.ts';
import type { Button, Hands } from './hands.ts';

export interface Window {
  app: string;
  title: string;
  pid: number;
  id: number;
  /** How much of the screen it takes; small ones are pop-ups. */
  area: number;
  /** Put away to the taskbar. */
  away?: true;
}

export interface Picture {
  mimeType: string;
  data: string;
  width: number;
  height: number;
}

/** Makes a picture lighter to send without changing its size. */
export type Lighten = (picture: Picture) => Picture;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Look {
  windows: Window[];
  /** The window being worked in, or null when nothing is open. */
  window: Window | null;
  /** Rows such as `[12] button "Save"`; the number is how an action names its target. */
  tree: string;
  /** The picture is of the whole screen, not of one window. */
  whole?: true;
  /** Only there once it was asked for: taking it is most of what a look costs on Windows. */
  picture?: Picture;
}

/**
 * Follows a spot of the screen live, and says how often it changed; `react` is called each time.
 * With `within`, it follows the thing at that spot instead: `react` gets every place it moves to, until it says true.
 */
export type Watch = (at: Rect, react: (to?: { x: number; y: number }) => Promise<unknown>, until: { times: number; ms: number; within?: Rect }, signal?: AbortSignal) => Promise<number>;

export type Action =
  | { do: 'click'; n?: number; x?: number; y?: number; button?: 'left' | 'right'; count?: number }
  | { do: 'type'; text: string; n?: number }
  | { do: 'set'; n: number; text: string }
  | { do: 'keys'; keys: string }
  | { do: 'menu'; path: string[] }
  | { do: 'scroll'; direction: 'up' | 'down' | 'left' | 'right'; amount?: number; n?: number }
  | { do: 'open'; name: string }
  | { do: 'window'; title: string }
  | { do: 'folder'; path: string }
  /** Saves a new document as this file, in one go. */
  | { do: 'save'; path: string }
  /** Presses keys the moment a spot changes, far quicker than looking again would be. */
  | { do: 'react'; n?: number; x?: number; y?: number; w?: number; h?: number; keys?: string; times: number; seconds: number }
  /** Keeps the pointer on something that moves, and clicks it when `clicks` is not 0. */
  | { do: 'follow'; n?: number; x?: number; y?: number; w?: number; h?: number; along?: 'x' | 'y'; clicks: number; seconds: number }
  /** Keeps keys and a mouse button down for a while, and turns the view meanwhile, first to what is at x and y when they are given: walking, digging and looking around in a game. */
  | { do: 'hold'; x?: number; y?: number; keys: string[]; button?: Button; dx: number; dy: number; ms: number }
  | { do: 'screen' }
  | { do: 'see' }
  | { do: 'wait'; ms?: number };

/** Keys that act on the cursor or the selection must be real ones; quiet typing inserts beside a selection. */
const REAL_KEYS = { delivery_mode: 'foreground' };
/** What the driver says when a Windows app, such as Notepad, takes neither quiet keys nor a direct text change. */
const NO_QUIET_KEYS = /ignored by this target's input pipeline/;
const NOT_KEPT = /did not confirm the value/;
const NO_DIRECT_TEXT = /does not implement ValuePattern/;
/** The driver rests after every letter, which a Mac does not need. */
const TYPING = process.platform === 'darwin' ? { delay_ms: 0 } : {};
/** Whose the windows for opening and saving are on a Mac. */
const PANELS = 'Open and Save Panel Service';
const TEXT_AREA = /^(document|edit|text)\b/i;

/** Windows lends a window the keyboard for one key in no time; elsewhere that takes most of a second each. */
const BORROWS = process.platform === 'win32';

interface Step {
  tool: string;
  args: Record<string, unknown>;
}
const isReal = (step: Step) => step.args.delivery_mode === REAL_KEYS.delivery_mode;

/** Windows keeps a window that was put away far outside every screen. */
const FAR_AWAY = -30_000;
const MAX_ELEMENTS = 400;
const MAX_TREE_CHARS = 30_000;
const MAX_PICTURE_SIDE = 1280;
/** An app that has not redrawn yet gets one more moment before we say nothing changed. */
const SETTLE_MS = 350;
const FRONT_WAIT_MS = 900;
const OPEN_WAIT_MS = 8_000;
const DRAW_WAIT_MS = 3_000;
/** How long the save window gets to come up, and the file to be written. */
/** A press this short is seen by everything that looks for one. */
const TAP_MS = 12;
/** After this long a game shows what was done. */
const DRAWN_MS = 70;
/** Fewer pixels than this say too little about how far a view turns. */
const MOVED = 25;
/** A click needs a moment to do something before it is worth another one. */
const CLICK_AGAIN_MS = 120;
const FIRST_CLICK_AGAIN_MS = 600;
const SAVE_WAIT_MS = 2_500;
const NAMED_MS = 700;
const PAGE_WAIT_MS = 6_000;
const LINK = /^https?:\/\//i;
/** An address said or written without its beginning. */
const BARE_LINK = /^(?:[\w-]+\.)+(?:com|org|net|edu|gov|io|dev|ai|app|co|me|info|tv|ng|uk|in|ke|gh|za|de|fr|eu|top)(?:\/\S*)?$/i;
const BROWSER = /\b(edge|chrome|chromium|firefox|brave|opera|vivaldi|safari)\b/i;
/** A browser that is already on the page asked for shows no change, so this is how long one is waited for. */
const SAME_PAGE_MS = 1_500;
/** Keys that can take the person's work away, so they never run on a window that has not been looked at. */
const CLOSE = /^(?:alt\+f4|cmd\+q)$/i;
const LOSES = /^(?:(?:ctrl|control|cmd)\+[axwzq]|alt\+f4|delete|del|backspace)$/i;
/** How a browser lists the page itself on Windows, Linux and Mac, once it has something in it. */
const PAGE = /^(\s*)- (?:\[\d+\] )?(?:document|web ?area|axwebarea)\b.*\n\1\s+- /im;

/** A click in the picture this close to a numbered thing of a usual size means that thing. */
const SNAP = { w: 420, h: 90 };

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const stop = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });

export class Screen {
  private current: Window | null = null;
  private popup: number | null = null;
  private whole = false;
  private snapshot = '';
  private last: Look | null = null;
  /** Where the numbered things are on the screen, and how the picture maps onto it. */
  private frames = new Map<number, Rect>();
  private view: (Rect & { scale: number }) | null = null;
  private seeing: { look: Look; done: Promise<void> } | null = null;
  /** An app the person keeps private is showing. */
  private covered = '';
  /** By how many pixels each game's view turns for one step of the mouse. */
  private turns = new Map<number, number>();
  private readonly needsFront: Set<string>;

  constructor(
    private readonly driver: Driver,
    /** Windows Dive must not use, such as the terminal it was started from. */
    private hidden: ReadonlySet<number> = new Set(),
    readonly own: { /** Programs that ignored quiet input; their windows are brought to the front from then on. */ needsFront?: Set<string>; /** What the model should always know: where the person keeps things, and what they asked to be kept in mind. */ about?: string; /** Apps Dive never looks at. */ isPrivate?: (app: string) => boolean; /** Corrects a guessed path. */ rightPath?: (text: string) => string; makeFolder?: (path: string) => Promise<string>; watch?: Watch; hands?: () => Promise<Hands>; pixels?: (picture: Picture) => Pixels; /** The real path behind one such as `~/Desktop/plan.txt`. */ whole?: (path: string) => string; pid?: number; lighten?: Lighten; aside?: <T>(look: () => Promise<T>) => Promise<T> } = {},
  ) {
    this.needsFront = own.needsFront ?? new Set();
  }

  private async call(tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<DriverResult> {
    const result = await this.driver.call(tool, args, signal);
    if (result.isError) throw new DriverError(resultText(result) || `${tool} failed.`);
    return result;
  }

  /** Hides whatever window is in front right now: the terminal, when Dive was started from one. */
  async hideFront(signal?: AbortSignal): Promise<void> {
    const front = (await this.windows(signal))[0];
    if (front) this.hidden = new Set([...this.hidden, front.id]);
  }

  /** Front window first. */
  async windows(signal?: AbortSignal): Promise<Window[]> {
    // A Mac only keeps to the real order when it is asked for nothing but what shows.
    const [result, showing] = await Promise.all([this.call('list_windows', {}, signal), process.platform === 'darwin' ? this.call('list_windows', { on_screen_only: true }, signal) : undefined]);
    const rows = result.structuredContent?.windows;
    const order = new Map(((showing?.structuredContent?.windows ?? []) as Record<string, unknown>[]).map((row) => [row.window_id, row.z_index]));
    const height = (row: Record<string, unknown>) => Number(order.get(row.window_id) ?? (order.size > 0 ? 0 : row.z_index) ?? 0);
    if (!Array.isArray(rows)) return [];
    const isPrivate = (row: Record<string, unknown>) => this.own.isPrivate?.(String(row.app_name ?? '')) ?? false;
    const open = (rows as Record<string, unknown>[]).filter((row) => Number(row.layer ?? 0) === 0 && Number(row.pid) > 0 && !this.hidden.has(Number(row.window_id)) && Number(row.pid) !== this.own.pid);
    this.covered = String(open.find((row) => isPrivate(row) && row.is_on_screen !== false && !isAway(row.bounds))?.app_name ?? '');
    return open
      .filter((row) => !isPrivate(row) && !(row.app_name === PANELS && row.is_on_screen === false))
      .sort(
        (a, b) =>
          Number(isAway(a.bounds)) - Number(isAway(b.bounds)) ||
          Number(Boolean(b.is_on_screen)) - Number(Boolean(a.is_on_screen)) ||
          height(b) - height(a),
      )
      .map((row) => ({
        app: String(row.app_name ?? ''),
        title: String(row.title ?? ''),
        pid: Number(row.pid),
        id: Number(row.window_id),
        area: size(row.bounds),
        ...(isAway(row.bounds) ? { away: true as const } : {}),
      }));
  }

  async look(signal?: AbortSignal): Promise<Look> {
    const windows = await this.windows(signal);
    if (this.whole) return this.lookWhole(windows, signal);
    this.current = windows.find((w) => w.id === this.current?.id) ?? windows[0] ?? null;
    if (!this.current) {
      if (this.covered) throw new DriverError(`${this.covered} is private, so I don't look at it.`);
      this.snapshot = '';
      this.last = { windows, window: null, tree: '' };
      return this.last;
    }
    const target = { pid: this.current.pid, max_elements: MAX_ELEMENTS, tree_format: 'both', include_screenshot: false };
    let result: DriverResult;
    try {
      result = await this.call('get_window_state', { ...target, window_id: this.popup ?? this.current.id }, signal);
    } catch (error) {
      if (signal?.aborted || this.popup === null) throw error;
      // The menu closed by itself; look at the window under it.
      this.popup = null;
      result = await this.call('get_window_state', { ...target, window_id: this.current.id }, signal);
    }
    const state = result.structuredContent ?? {};
    this.snapshot = typeof state.snapshot_id === 'string' ? state.snapshot_id : '';
    let tree = typeof state.tree_markdown === 'string' ? state.tree_markdown : resultText(result);
    // Its items can be run by their path, which is one step instead of two.
    tree = tree.replaceAll('; click it to open)', ')');
    if (tree.length > MAX_TREE_CHARS) tree = `${tree.slice(0, MAX_TREE_CHARS)}\n(list cut short)`;
    this.last = { windows, window: this.current, tree };
    this.locate(state);
    return this.last;
  }

  /** The same window once more, without asking for parts that a game does not have, which takes the longest. */
  private async again(signal?: AbortSignal): Promise<Look> {
    const windows = await this.windows(signal);
    const window = windows.find(({ id }) => id === this.current?.id);
    if (!window || !this.last || window.title !== this.last.window?.title) return this.look(signal);
    this.current = window;
    this.last = { windows, window, tree: this.last.tree };
    return this.last;
  }

  /** Adds the picture to the newest look. The numbers in its list stay good. */
  see(signal?: AbortSignal): Promise<void> {
    const { last: look, current } = this;
    if (!look || !current || look.picture || look.whole) return Promise.resolve();
    if (this.seeing?.look === look) return this.seeing.done;
    const take = async () => {
      const args = { pid: current.pid, window_id: this.popup ?? current.id, include_accessibility_tree: false, max_image_dimension: MAX_PICTURE_SIDE };
      const result = await this.call('get_window_state', args, signal);
      look.picture = picture(result);
      const box = rect(result.structuredContent?.window_bounds);
      if (this.last === look) this.view = box && look.picture ? { ...box, scale: box.w / look.picture.width } : null;
    };
    // A window without a picture can still be used by its list.
    const done = take().catch((error: unknown) => {
      if (signal?.aborted || !(error instanceof DriverError)) throw error;
    });
    this.seeing = { look, done };
    return done;
  }

  /** What the window in use looks like now, for somebody who is not in front of it. */
  async shown(signal?: AbortSignal): Promise<Picture | undefined> {
    await this.see(signal);
    return this.last ? this.light(this.last) : undefined;
  }

  /** The picture of the newest look, made light to send. */
  light(look: Look): Picture | undefined {
    return look.picture && (this.own.lighten?.(look.picture) ?? look.picture);
  }

  /** Only which windows are open: much quicker, and enough to open something. */
  async glance(signal?: AbortSignal): Promise<Look> {
    const windows = await this.windows(signal);
    this.current = windows.find((w) => w.id === this.current?.id) ?? windows[0] ?? null;
    this.snapshot = '';
    this.last = { windows, window: this.current, tree: '' };
    return this.last;
  }

  /** Everything the person sees: menus, pop-ups and the taskbar are outside any one window. */
  private async lookWhole(windows: Window[], signal?: AbortSignal): Promise<Look> {
    const take = () => this.call('get_desktop_state', { max_image_dimension: MAX_PICTURE_SIDE }, signal);
    // Dive's own bar and drawings step aside, so the picture shows what is under them.
    const result = await (this.own.aside ? this.own.aside(take) : take());
    this.snapshot = '';
    this.last = { windows, window: null, tree: '', whole: true, picture: picture(result) };
    this.frames.clear();
    const full = Number(result.structuredContent?.screen_width);
    this.view = this.last.picture && full > 0 ? { x: 0, y: 0, w: full, h: 0, scale: full / this.last.picture.width } : null;
    return this.last;
  }

  private locate(state: Record<string, unknown>) {
    this.frames.clear();
    for (const row of Array.isArray(state.elements) ? (state.elements as Record<string, unknown>[]) : []) {
      const at = rect(row.frame);
      if (at && typeof row.element_index === 'number') this.frames.set(row.element_index, at);
    }
    this.view = null;
  }

  /** Everything with a number, so labels can keep clear of it. */
  places(): Rect[] {
    return [...this.frames.values()];
  }

  /** Where something is on the screen, for pointing at it. */
  place(target: { n?: number; x?: number; y?: number; w?: number; h?: number }): Rect | null {
    if (target.n !== undefined) return this.frames.get(target.n) ?? null;
    if (target.x === undefined || target.y === undefined || !this.view) return null;
    const { x, y, scale } = this.view;
    return { x: x + target.x * scale, y: y + target.y * scale, w: (target.w ?? 0) * scale, h: (target.h ?? 0) * scale };
  }

  /** The numbered thing at a spot in the picture: the smallest one of a usual size. Its number is surer than the spot, and says what would be pressed. */
  under(x: number, y: number): number | undefined {
    const at = this.place({ x, y });
    if (!at) return undefined;
    let best: { n: number; size: number } | undefined;
    for (const [n, box] of this.frames) {
      const inside = at.x >= box.x && at.x <= box.x + box.w && at.y >= box.y && at.y <= box.y + box.h;
      if (!inside || box.w > SNAP.w || box.h > SNAP.h || !NAMED.test(this.label(n))) continue;
      if (!best || box.w * box.h < best.size) best = { n, size: box.w * box.h };
    }
    return best?.n;
  }

  /** The text of row `[n]` in the latest look. */
  label(n: number | undefined): string {
    if (n === undefined) return '';
    const mark = `[${n}] `;
    const row = this.last?.tree.split('\n').find((line) => line.includes(mark));
    return row ? row.slice(row.indexOf(mark) + mark.length).trim() : '';
  }

  /** All of a row: what is written in a document can run over many lines. */
  row(n: number): { label: string; height: number } {
    const [, rest = ''] = this.last?.tree.split(`[${n}] `, 2) ?? [];
    return { label: rest.split(/\n\s*- \[/, 1)[0] ?? '', height: this.frames.get(n)?.h ?? 0 };
  }

  rows(): { n: number; label: string; height: number }[] {
    return [...(this.last?.tree ?? '').matchAll(/\[(\d+)\] /g)].map((found) => ({ n: Number(found[1]), ...this.row(Number(found[1])) }));
  }

  /** Runs the actions in order, stops at the first that fails, then looks again. */
  async act(actions: readonly Action[], signal?: AbortSignal): Promise<{ report: string; look: Look; stuck: boolean }> {
    const before = this.last ?? (await this.look(signal));
    // How it looked before, for things that change without a word changing. It is ready long before the model has answered.
    if (actions.some((action) => !['open', 'folder', 'save', 'react', 'follow', 'hold', 'screen', 'see', 'wait'].includes(action.do))) await this.see(signal);
    const known = new Set(before.windows.map((w) => w.id));
    const notes: string[] = [];
    let steps: Step[] = [];
    let stopped = false;
    let there = false;
    let sent: Step[] = [];

    const flush = async () => {
      if (steps.length === 0) return;
      if (this.whole) {
        const batch = steps;
        steps = [];
        for (const { tool, args } of batch) await this.call(tool, { ...args, scope: 'desktop' }, signal);
        return;
      }
      if (!this.current) throw new DriverError('No window is open.');
      if (this.current.away) {
        await this.toFront(signal);
        this.current = { ...this.current, away: undefined };
        // Everything in it has moved, so only keys and typing can go ahead without another look.
        if (steps.some(({ args }) => 'element_token' in args || 'x' in args)) throw new DriverError(WAS_AWAY);
      }
      const batch = steps;
      steps = [];
      sent = batch;
      let ran = 0;
      while (ran < batch.length) {
        const left = batch.slice(ran);
        const turn = left.findIndex((step) => isReal(step) !== isReal(left[0] as Step));
        const result = await this.run(BORROWS || turn < 0 ? left : left.slice(0, turn), signal);
        const done = result.structuredContent?.steps;
        const rows = Array.isArray(done) ? (done as { ok?: boolean; message?: string; popup?: unknown }[]) : [];
        this.popup = findPopup(result.structuredContent) ?? null;
        ran += rows.filter((row) => row.ok).length;
        // Safari, for one, takes a new value for a field and does nothing with it.
        for (const [i, row] of rows.entries()) {
          const one = left[i];
          if (row.ok && one?.tool === 'set_value' && NOT_KEPT.test(row.message ?? '')) await this.retype(one, signal);
        }
        const failed = rows.find((row) => row.ok === false);
        const step = batch[ran];
        if (failed && step && (await this.byHand(step, failed.message ?? '', signal))) {
          ran += 1;
          continue;
        }
        if (failed || result.isError || rows.length === 0) {
          stopped = true;
          notes.push(`${ran} of ${batch.length} actions worked, then: ${plain(failed?.message ?? resultText(result))}`);
          return;
        }
      }
    };

    for (const [index, action] of actions.entries()) {
      if (stopped) break;
      try {
        // The engine sends the picture with the next look; nothing happens on the screen.
        if (action.do === 'see') continue;
        if (action.do === 'folder') {
          await flush();
          if (stopped) break;
          if (!this.own.makeFolder) throw new DriverError('Folders cannot be made that way here.');
          notes.push(await this.own.makeFolder(action.path));
          continue;
        }
        if (action.do === 'save') {
          await flush();
          if (!stopped) notes.push(await this.save(action.path, signal));
          continue;
        }
        if (action.do === 'menu') {
          await flush();
          if (!stopped) await this.menu(action.path, signal);
          continue;
        }
        if (action.do === 'open') {
          await flush();
          if (!stopped) await this.open(action.name, known, signal);
        } else if (action.do === 'window') {
          await flush();
          const from = this.whole ? undefined : this.current?.id;
          if (!stopped) await this.switchTo(action.title, signal);
          // Already there: the numbers still hold, so the rest can run without another look.
          if (!stopped && from !== undefined && from === this.current?.id) {
            there = actions.length === 1;
            continue;
          }
        } else if (action.do === 'hold') {
          await flush();
          // The picture that x and y were read from is gone once the view has moved.
          if (action.x !== undefined && actions.slice(0, index).some((each) => each.do === 'hold')) {
            notes.push('The actions after that were not run; look first.');
            break;
          }
          if (!stopped) await this.hold(action, signal);
          continue;
        } else if (action.do === 'react' || action.do === 'follow') {
          await flush();
          if (!stopped) notes.push(await (action.do === 'react' ? this.react(action, signal) : this.follow(action, signal)));
        } else if (action.do === 'screen') {
          await flush();
          if (!stopped) await this.showWhole(signal);
        } else if (action.do === 'wait') {
          await flush();
          if (!stopped) await sleep(Math.min(Math.max(action.ms ?? 1000, 0), 5000), signal);
          continue;
        } else {
          steps.push(this.step(action));
          continue;
        }
      } catch (error) {
        if (signal?.aborted || !(error instanceof DriverError)) throw error;
        notes.push(error.message);
        stopped = true;
      }
      // The numbers belong to the old window, so only typing and harmless keys can go on in the new one.
      const rest = actions.slice(index + 1);
      if (!stopped && rest.length > 0 && rest.every((each) => needsNoLook(each) || (action.do === 'window' && CLOSE.test(each.do === 'keys' ? each.keys.replace(/\s/g, '') : '')))) {
        const now = await this.look(signal);
        const ready = action.do === 'open' ? await this.drawn(now, LINK.test(link(action.name)), signal) : now;
        // Apps can open with an older document in them, and that one must not be saved over.
        if (ready.window && !isTerminal(ready.window.app) && !(rest.some((each) => each.do === 'save') && this.holdsText())) continue;
      }
      if (rest.length > 0) notes.push('The actions after that were not run; look first.');
      break;
    }
    try {
      if (!stopped) await flush();
    } catch (error) {
      if (signal?.aborted || !(error instanceof DriverError)) throw error;
      notes.push(error.message);
      stopped = true;
    }

    if (actions.every((action) => action.do === 'folder')) return { report: notes.join(' '), look: before, stuck: stopped };
    let look = await (!stopped && actions.every(isPlay) && this.game() ? this.again(signal) : this.look(signal)).catch((error: unknown) => {
      if (signal?.aborted || !this.whole || !(error instanceof DriverError)) throw error;
      this.whole = false;
      stopped = true;
      notes.push('The whole screen could not be shown.');
      return this.look(signal);
    });
    // A Mac keeps its save window in the list after it has closed.
    const opened = notes.includes(SAVED) ? undefined : main(look.windows, known);
    // Next to an app that was just opened, a smaller new window is only a pop-up of it.
    const beside = opened && this.current && !known.has(this.current.id) && opened.area <= this.current.area;
    if (opened && !beside && opened.id !== this.current?.id) {
      this.whole = false;
      this.current = opened;
      this.popup = null;
      look = await this.look(signal);
    }
    const page = !stopped && actions.some((action) => action.do === 'open' && LINK.test(link(action.name)));
    if (look.window && (page || !known.has(look.window.id))) look = await this.drawn(look, page, signal);
    if (actions.every((action) => action.do === 'see')) return { report: 'Here is the picture.', look, stuck: false };
    if (there) return { report: 'That window is already the one in use.', look, stuck: false };
    let still = await this.same(before, look, signal);
    if (still) {
      await sleep(SETTLE_MS, signal);
      look = await this.look(signal);
      still = await this.same(before, look, signal);
    }
    if (still && !stopped && sent.length > 0 && this.current && !this.needsFront.has(this.current.app)) {
      this.needsFront.add(this.current.app);
      // Typing that left no trace never arrived, so it is safe to send again. A click may have worked unseen.
      if (sent.every((step) => step.tool === 'type_text')) {
        await this.run(sent.map((step) => this.renew(step)), signal);
        look = await this.look(signal);
        still = await this.same(before, look, signal);
        if (still) {
          await sleep(SETTLE_MS, signal);
          look = await this.look(signal);
          still = await this.same(before, look, signal);
        }
      }
    }
    // These say themselves how they went; the screen may well look as it did before.
    if (notes.includes(MADE) || notes.includes(SAVED) || actions.some((action) => action.do === 'react' || action.do === 'follow')) still = false;
    if (still) notes.push('Nothing changed on the screen.');
    return { report: notes.filter(Boolean).join(' ') || 'Done.', look, stuck: still || stopped };
  }

  /** Whether nothing at all changed. The list settles it when it differs; only otherwise are the pictures compared. */
  private async same(a: Look, b: Look, signal?: AbortSignal): Promise<boolean> {
    if (a.windows.length !== b.windows.length || a.window?.id !== b.window?.id || a.tree !== b.tree) return false;
    await this.see(signal);
    return a.picture?.data === b.picture?.data;
  }

  /** A new window shows up before its contents do; waits until two looks in a row agree, and a web page is really there. */
  private async drawn(look: Look, page: boolean, signal?: AbortSignal): Promise<Look> {
    const deadline = Date.now() + (page ? PAGE_WAIT_MS : DRAW_WAIT_MS);
    let latest = look;
    while (Date.now() < deadline) {
      await sleep(120, signal);
      const next = await this.look(signal);
      if (/\[\d+\] /.test(next.tree) && next.tree === latest.tree && (!page || PAGE.test(next.tree))) return next;
      latest = next;
    }
    return latest;
  }

  private async run(steps: readonly Step[], signal?: AbortSignal): Promise<DriverResult> {
    if (!this.current) throw new DriverError('No window is open.');
    if (!BORROWS && steps.every(isReal)) {
      // The window comes to the front once and stays, instead of once for every key.
      const front = await this.toFront(signal).then(() => true, (error: unknown) => {
        if (signal?.aborted || !(error instanceof DriverError)) throw error;
        return false;
      });
      const typed = steps.at(-1);
      // On a Mac the driver takes a while for every letter.
      if (front && process.platform === 'darwin' && this.own.hands && typed?.tool === 'type_text' && !('element_token' in typed.args)) {
        const before = steps.length > 1 ? await this.run(steps.slice(0, -1), signal) : undefined;
        const done = (before?.structuredContent?.steps ?? []) as { ok?: boolean }[];
        if (before?.isError || done.some(({ ok }) => ok === false)) return before as DriverResult;
        await this.write(String(typed.args.text), signal);
        return { structuredContent: { steps: [...done, { ok: true }] } };
      }
      if (front) return this.driver.call('run_steps', { steps: steps.map(({ tool, args: { delivery_mode: _, ...args } }) => ({ tool, args: { ...args, scope: 'desktop' } })) }, signal);
    }
    return this.driver.call(
      'run_steps',
      {
        pid: this.current.pid,
        window_id: this.popup ?? this.current.id,
        steps,
        ...(this.needsFront.has(this.current.app) ? { delivery_mode: 'foreground' } : { foreground_fallback: true }),
      },
      signal,
    );
  }

  /** Presses keys in whatever is in front. */
  private press(keys: string[], signal?: AbortSignal): Promise<DriverResult> {
    return keys.length > 1 ? this.call('hotkey', { keys, scope: 'desktop' }, signal) : this.call('press_key', { key: keys[0], scope: 'desktop' }, signal);
  }

  /** Types into whatever is in front. */
  private async write(text: string, signal?: AbortSignal): Promise<void> {
    const hands = process.platform === 'darwin' ? await this.own.hands?.() : undefined;
    if (hands?.type) await hands.type(text);
    else await this.call('type_text', { text, scope: 'desktop', ...TYPING }, signal);
  }

  /** Does a step the app refused the way a person would, with the window in front; false when that would not help. */
  private async byHand(step: Step, refusal: string, signal?: AbortSignal): Promise<boolean> {
    if (/window_minimized/.test(refusal)) {
      await this.toFront(signal);
      throw new DriverError(WAS_AWAY);
    }
    if (NO_QUIET_KEYS.test(refusal) && (step.tool === 'hotkey' || step.tool === 'press_key')) {
      await this.toFront(signal);
      await this.press(Array.isArray(step.args.keys) ? (step.args.keys as string[]) : [String(step.args.key)], signal);
      return true;
    }
    const target = step.args.element_token;
    if (!NO_DIRECT_TEXT.test(refusal) || step.tool !== 'set_value' || typeof target !== 'string') return false;
    return TEXT_AREA.test(this.label(Number(target.split(':')[1]))) && this.retype(step, signal);
  }

  /** Replaces what is in a field the way a person would. */
  private async retype(step: Step, signal?: AbortSignal): Promise<boolean> {
    const target = step.args.element_token;
    const clicked = await this.run([{ tool: 'click', args: { element_token: target, count: 1, ...REAL_KEYS } }], signal);
    if (clicked.isError) return false;
    // Everything in the field is about to be replaced, so make sure the keys go to this window.
    await this.toFront(signal);
    await this.press([process.platform === 'darwin' ? 'cmd' : 'ctrl', 'a'], signal);
    const text = String(step.args.value);
    if (text) await this.write(text, signal);
    else await this.press(['delete'], signal);
    return true;
  }

  /** Keys sent to the screen go to whatever is in front, so this fails when another window took that place. */
  private async toFront(signal?: AbortSignal): Promise<void> {
    if (!this.current) throw new DriverError('No window is open.');
    if (this.popup !== null) return;
    const { pid, id } = this.current;
    // A Mac says yes before the window is really there, and sometimes only does it when asked again.
    for (const until = Date.now() + FRONT_WAIT_MS; ; ) {
      await this.call('bring_to_front', { pid, window_id: id }, signal);
      for (let i = 0; i < 5; i++) {
        if ((await this.windows(signal))[0]?.id === id) return;
        if (Date.now() > until) throw new DriverError('Another window is in front.');
        await sleep(40, signal);
      }
      (await this.own.hands?.())?.front?.(pid);
    }
  }

  /** The same step aimed with the newest look; its old numbers stopped working when we looked again. */
  private renew(step: Step): Step {
    const old = step.args.element_token;
    if (typeof old !== 'string') return step;
    return { ...step, args: { ...step.args, element_token: `${this.snapshot}:${old.split(':')[1]}` } };
  }

  private token(n: number): string {
    if (!/\[\d+\] /.test(this.last?.tree ?? '')) throw new DriverError(NO_NUMBERS);
    if (!this.snapshot || !this.label(n)) throw new DriverError(`There is no [${n}] on the screen now.`);
    return `${this.snapshot}:${n}`;
  }

  private step(action: Exclude<Action, { do: 'folder' | 'save' | 'react' | 'follow' | 'hold' | 'menu' | 'open' | 'window' | 'screen' | 'see' | 'wait' }>): Step {
    switch (action.do) {
      case 'click': {
        const at =
          action.n !== undefined
            ? { element_token: this.token(action.n) }
            : action.x !== undefined && action.y !== undefined
              ? { x: action.x, y: action.y }
              : null;
        if (!at) throw new DriverError('A click needs a number, or both x and y.');
        return {
          tool: 'click',
          args: { ...at, ...(action.button === 'right' ? { button: 'right' } : {}), count: action.count ?? 1 },
        };
      }
      case 'type':
        return {
          tool: 'type_text',
          args: { text: action.text, ...TYPING, ...(action.n !== undefined ? { element_token: this.token(action.n) } : REAL_KEYS) },
        };
      case 'set':
        return { tool: 'set_value', args: { element_token: this.token(action.n), value: action.text } };
      case 'keys': {
        const keys = action.keys.split('+').map((key) => key.trim().toLowerCase()).filter(Boolean);
        return keys.length > 1
          ? { tool: 'hotkey', args: { keys, ...REAL_KEYS } }
          : { tool: 'press_key', args: { key: keys[0] ?? action.keys, ...REAL_KEYS } };
      }
      case 'scroll':
        return {
          tool: 'scroll',
          args: {
            direction: action.direction,
            amount: action.amount ?? 5,
            ...(action.n !== undefined ? { element_token: this.token(action.n) } : {}),
          },
        };
    }
  }

  private async react(action: Extract<Action, { do: 'react' }>, signal?: AbortSignal): Promise<string> {
    if (!this.own.watch) throw new DriverError('Reacting only works in the app.');
    const at = this.place(action.n === undefined && !action.w ? { ...action, x: (action.x ?? 0) - 10, y: (action.y ?? 0) - 10, w: 20, h: 20 } : action);
    if (!at) throw new DriverError('That spot is not known. Use see first, then give x and y.');
    if (!this.whole) await this.toFront(signal);
    const keys = action.keys?.split('+').map((key) => key.trim().toLowerCase()).filter(Boolean) ?? [];
    const hands = keys.length === 1 && canHold(keys[0] ?? '') && !/^[a-z0-9]$/.test(keys[0] ?? '') ? await this.own.hands?.() : undefined;
    const press = async () => {
      if (hands) {
        hands.key(keys[0] ?? '', true);
        await sleep(TAP_MS);
        hands.key(keys[0] ?? '', false);
      } else if (keys.length > 0) await this.press(keys, signal);
    };
    const count = await this.own.watch(at, press, { times: action.times, ms: action.seconds * 1000 }, signal);
    return `It changed ${count} of ${action.times} times${keys.length > 0 ? `; ${action.keys} was pressed at once each time` : ''}.`;
  }

  private async follow(action: Extract<Action, { do: 'follow' }>, signal?: AbortSignal): Promise<string> {
    if (!this.own.watch || !this.own.hands) throw new DriverError('Following only works in the app.');
    const at = this.place(action);
    if (!at || at.w < 2 || at.h < 2 || !this.view) throw new DriverError('That spot is not known. Use see first, then give x, y, w and h of the thing.');
    // Never outside the window that was looked at.
    const within = this.whole ? { ...this.view, h: this.view.h || (this.last?.picture?.height ?? 0) * this.view.scale } : this.view;
    if (!this.whole) await this.toFront(signal);
    const hands = await this.own.hands();
    let clicks = 0;
    let clicked = 0;
    // The picture comes a little late, and until it does a target that has gone still seems to be there.
    let patience = FIRST_CLICK_AGAIN_MS;
    let hit = { x: Number.NEGATIVE_INFINITY, y: 0 };
    let line: number | undefined;
    const go = async (to = { x: 0, y: 0 }) => {
      const spot = { ...to };
      if (action.along) {
        line ??= action.along === 'x' ? spot.y : spot.x;
        spot[action.along === 'x' ? 'y' : 'x'] = line;
      }
      // One that has jumped away was hit; the same one gets a moment to do something first.
      const away = Math.hypot(spot.x - hit.x, spot.y - hit.y) > Math.max(at.w, at.h) * 1.5;
      const after = Date.now() - clicked;
      if (action.clicks > 0 && (away || after > patience)) {
        // Learned from how long this one took to jump away, or that it stays where it is.
        if (clicks > 0) patience = away && after < FIRST_CLICK_AGAIN_MS ? Math.max(CLICK_AGAIN_MS, after * 2.5) : CLICK_AGAIN_MS;
        clicked = Date.now();
        hit = spot;
        clicks += 1;
        hands.to(spot.x, spot.y);
        hands.button('left', true);
        await sleep(TAP_MS);
        hands.button('left', false);
        return clicks >= action.clicks;
      }
      hands.to(spot.x, spot.y);
      return false;
    };
    const seen = await this.own.watch(at, go, { times: Number.POSITIVE_INFINITY, ms: action.seconds * 1000, within }, signal);
    if (seen === 0) return 'It was not seen again after the start.';
    return `Followed it${action.clicks > 0 ? ` and clicked it ${clicks} times` : ''}.`;
  }

  /** Turns the view until what is at this spot of the picture is in the middle. */
  private async aim(x: number, y: number, hands: Hands, signal?: AbortSignal): Promise<void> {
    const { current } = this;
    const seen = this.last?.picture;
    const { pixels } = this.own;
    if (!current || !seen || !pixels) throw new DriverError('x and y need a picture.');
    // Which way and how far the picture went, so what is still missing can be told.
    let done = 0;
    let each = this.turns.get(current.id);
    for (let nudge = 12; each === undefined && nudge < 500; nudge *= 3) {
      const before = await this.shot(signal);
      await sweep(hands, nudge, 0, signal);
      done += nudge;
      await sleep(DRAWN_MS, signal);
      const after = await this.shot(signal);
      const by = before && after ? slid(pixels(before), pixels(after)) : undefined;
      // A nudge that moved it less than this says too little.
      if (by !== undefined && by <= -MOVED) each = -by / nudge;
    }
    if (each === undefined) throw new DriverError('This view does not turn with the mouse, or shows too little to tell. Use dx and dy.');
    this.turns.set(current.id, each);
    await sweep(hands, Math.round(turn(x - seen.width / 2, each, seen.height)) - done, Math.round(turn(y - seen.height / 2, each, seen.height)), signal);
  }

  private async shot(signal?: AbortSignal): Promise<Picture | undefined> {
    if (!this.current) return undefined;
    const { pid, id } = this.current;
    return picture(await this.call('get_window_state', { pid, window_id: id, include_accessibility_tree: false, max_image_dimension: MAX_PICTURE_SIDE }, signal));
  }

  private async hold({ x, y, keys, button, dx, dy, ms }: Extract<Action, { do: 'hold' }>, signal?: AbortSignal): Promise<void> {
    if (!this.own.hands) throw new DriverError('Holding keys only works in the app.');
    // A window that lists its parts is not a game, and there the button would press whatever is under the pointer.
    if (button && !this.game()) throw new DriverError('Holding a mouse button is only for games. Use click here.');
    // The person may have gone to another window, and a held key must not land there.
    if (!this.whole && (await this.windows(signal))[0]?.id !== this.current?.id) await this.toFront(signal);
    const hands = await this.own.hands();
    if (x !== undefined && y !== undefined) await this.aim(x, y, hands, signal);
    const down: (() => void)[] = [];
    try {
      for (const key of keys) {
        down.push(() => hands.key(key, false));
        hands.key(key, true);
      }
      if (button) {
        down.push(() => hands.button(button, false));
        hands.button(button, true);
      }
      const from = performance.now();
      await sweep(hands, dx, dy, signal);
      await sleep(Math.max(ms - (performance.now() - from), 0), signal);
    } finally {
      // Whatever happens, nothing stays down.
      for (const up of down.reverse()) up();
    }
  }

  /** Whether this window is only a picture, with nothing in it that has a name, as games are. */
  game(): boolean {
    const { current } = this;
    return Boolean(this.own.hands && current && !this.whole && !isTerminal(current.app)) && !this.rows().some(({ label }) => (NAMED.test(label) && !FRAME.test(label)) || WRITING.test(label));
  }

  private holdsText(): boolean {
    return this.rows().some(({ label, height }) => (/^document\b/i.test(label) || (height >= 80 && /^(?:edit|text|ax ?text)/i.test(label))) && /value="[^"]*\S[^"]*"/.test(label));
  }

  /** The save window works the same in every app, so no model has to find its way through it. */
  private async save(path: string, signal?: AbortSignal): Promise<string> {
    if (!this.current || this.whole) throw new DriverError('Switch to the window of the document first.');
    const document = this.current;
    const target = this.own.whole?.(path) ?? path;
    const written = () => stat(target).then(({ mtimeMs }) => mtimeMs, () => 0);
    const before = await written();
    const mac = process.platform === 'darwin';
    const press = (...keys: string[]) => this.press(keys, signal);
    const type = (text: string) => this.write(text, signal);
    const open = new Set((await this.windows(signal)).map(({ id }) => id));
    const wait = async <T>(find: () => Promise<T | undefined>, ms = SAVE_WAIT_MS): Promise<T | undefined> => {
      for (const until = Date.now() + ms; ; ) {
        const found = await find();
        if (found || Date.now() > until) return found;
        await sleep(60, signal);
      }
    };
    await this.toFront(signal);
    await press(mac ? 'cmd' : 'ctrl', 's');
    // On a Mac it slides out of the document's own window.
    const box = await wait(async () => {
      const found = (await this.windows(signal)).find(({ id }) => !open.has(id));
      return found ?? (mac && /\bsave as\b|axsheet/i.test((await this.look(signal)).tree) ? document : undefined);
    });
    if (!box) return (await written()) > before ? SAVED : 'No save window came up. The document may already have a place, and was saved there.';
    // It is on the screen a moment before it takes any keys.
    await sleep(150, signal);
    if (mac) {
      // It has the keyboard as soon as it slides out, and cannot be brought forward by itself.
      const [front] = await this.windows(signal);
      if (front && front.pid !== document.pid && front.app !== PANELS) throw new DriverError('Another window is in front.');
    } else {
      this.use(box);
      await this.toFront(signal);
    }
    if (mac) {
      await type(basename(target));
      await press('cmd', 'shift', 'g');
      await sleep(SETTLE_MS, signal);
      await type(dirname(target));
      await press('return');
      await sleep(SETTLE_MS, signal);
    } else {
      await press('ctrl', 'a');
      await type(target);
      await sleep(150, signal);
    }
    const enter = mac ? 'return' : 'enter';
    await press(enter);
    const done = async () => (await written()) > before || undefined;
    // The first one may only have taken the name from a list of suggestions. A question about an older file is left alone.
    if (!(await wait(done, 500)) && !mac && (await this.windows(signal))[0]?.id === box.id) await press(enter);
    if (!(await wait(done))) throw new DriverError('The file is not there yet. See what the save window says.');
    this.use(document);
    // On a Mac the window goes by its old name for a moment.
    if (mac && !document.title.includes(basename(target)))
      await wait(async () => (await this.windows(signal)).some(({ id, title }) => id === document.id && title !== document.title) || undefined, NAMED_MS);
    return SAVED;
  }

  private async menu(path: string[], signal?: AbortSignal): Promise<void> {
    if (!this.current) throw new DriverError('No window is open.');
    await this.call('invoke_menu', { pid: this.current.pid, window_id: this.current.id, path }, signal);
  }

  private async switchTo(title: string, signal?: AbortSignal): Promise<void> {
    const wanted = title.trim().toLowerCase();
    const windows = await this.windows(signal);
    const found =
      windows.find((w) => w.title.toLowerCase() === wanted) ??
      windows.find((w) => w.title.toLowerCase().includes(wanted) || w.app.toLowerCase().includes(wanted)) ??
      // Models often repeat the whole row they were shown: "title (app)".
      windows.find((w) => `${w.title || w.app} (${w.app})`.toLowerCase() === wanted);
    // On a phone every other app is out of sight, and opening it is how one goes there.
    if (!found && process.platform === 'android') return this.open(title, new Set(windows.map(({ id }) => id)), signal);
    if (!found) throw new DriverError(`No open window matches "${title}"; it may be closed already.`);
    this.use(found);
  }

  private use(window: Window) {
    this.current = window;
    this.popup = null;
    this.whole = false;
  }

  /** The window in use comes to the front first, or the picture would show whatever covers it. */
  private async showWhole(signal?: AbortSignal): Promise<void> {
    await this.windows(signal);
    if (this.covered) throw new DriverError(`${this.covered} is private and on the screen, so the whole screen cannot be shown.`);
    if (this.current && !this.whole)
      await this.call('bring_to_front', { pid: this.current.pid, window_id: this.current.id }, signal);
    this.whole = true;
  }

  private async open(wanted: string, known: ReadonlySet<number>, signal?: AbortSignal): Promise<void> {
    const name = link(wanted);
    const web = LINK.test(name);
    const titles = new Map((this.last?.windows ?? []).map((w) => [w.id, w.title]));
    const from = Date.now();
    // The driver can keep waiting after the window is already there, so watch for it ourselves meanwhile.
    let launched: DriverResult | undefined;
    let broke: unknown;
    // The driver cannot open an address on a Mac without knowing the browser; the Mac itself knows the person's own.
    const launch = web && process.platform === 'darwin' ? promisify(execFile)('/usr/bin/open', [name]).then((): DriverResult => ({}), () => ({ isError: true })) : this.driver.call('launch_app', web ? { urls: [name] } : { name }, signal);
    launch.then(
      (result) => (launched = result),
      (error: unknown) => (broke = error),
    );
    const deadline = Date.now() + OPEN_WAIT_MS;
    while (Date.now() < deadline) {
      if (broke) throw broke;
      if (launched?.isError) throw new DriverError(resultText(launched) || `${name} did not open.`);
      const pid = Number(launched?.structuredContent?.pid) || 0;
      const windows = await this.windows(signal);
      // A browser that is already open shows the page in a window we know.
      const browser = web ? windows.find((w) => BROWSER.test(`${w.app} ${w.title}`)) : undefined;
      const turned = browser && (titles.get(browser.id) !== browser.title || (launched !== undefined && Date.now() - from > SAME_PAGE_MS));
      // Some apps answer by showing the window they already had.
      const had = !web && launched && Date.now() - from > SAME_PAGE_MS ? windows.find((w) => `${w.app} ${w.title}`.toLowerCase().includes(name.toLowerCase())) : undefined;
      const found = main(windows, known) ?? windows.find((w) => pid > 0 && w.pid === pid) ?? (turned ? browser : undefined) ?? had;
      if (found) {
        this.use(found);
        return;
      }
      await sleep(100, signal);
    }
    throw new DriverError(`${name} was started but showed no new window yet.`);
  }
}


const link = (name: string) => (BARE_LINK.test(name) ? `https://${name}` : name);

/** Whether an action is as right in a window that has just come up as in the one before. */
function needsNoLook(action: Action): boolean {
  if (action.do === 'keys') return !LOSES.test(action.keys.replace(/\s/g, ''));
  return (action.do === 'type' && action.n === undefined) || action.do === 'wait' || action.do === 'see' || action.do === 'save';
}

/** Some apps show their picture but do not say what is in it. */
const NAMED = /^(?:push |toggle |radio |split )?(?:button|link|hyperlink|menu item|menuitem|tab|tab item|check ?box|radio|list item|ax(?:button|link|checkbox|radiobutton|menuitem))\b.*"[^"]+"/i;
/** The buttons every window has on Windows. */
const WRITING = /^(?:document|edit|text|entry|ax ?text)/i;
const FRAME = /"(?:minimize|maximize|restore|close|system)"/i;
const NO_NUMBERS = 'This window gives no numbers. Point with x and y from the picture, or press keys.';
const WAS_AWAY = 'That window had been put away. It is open again now; use the newest list.';
const plain = (message: string) => (message.includes('has no rows') ? NO_NUMBERS : message);

function rect(value: unknown): Rect | null {
  const v = (value ?? {}) as Record<string, unknown>;
  const [x, y, w, h] = [v.x, v.y, v.w ?? v.width, v.h ?? v.height].map(Number) as [number, number, number, number];
  return [x, y, w, h].every(Number.isFinite) && w > 0 && h > 0 ? { x, y, w, h } : null;
}

const isAway = (bounds: unknown) => Number((bounds as Record<string, unknown> | undefined)?.x) <= FAR_AWAY;

function size(bounds: unknown): number {
  const box = rect({ x: 0, y: 0, ...(bounds as object) });
  return box ? box.w * box.h : 0;
}

/** The biggest window that was not there before. */
function main(windows: Window[], known: ReadonlySet<number>): Window | undefined {
  return windows.filter((w) => !known.has(w.id)).sort((a, b) => b.area - a.area)[0];
}

function picture(result: DriverResult): Picture | undefined {
  const image = result.content?.find((part) => part.type === 'image' && part.data);
  const width = Number(result.structuredContent?.screenshot_width);
  const height = Number(result.structuredContent?.screenshot_height);
  return image?.data && width > 0 && height > 0 ? { mimeType: image.mimeType ?? 'image/png', data: image.data, width, height } : undefined;
}

function findPopup(value: unknown): number | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const popup = (value as { popup?: { window_id?: unknown } }).popup;
  if (popup && typeof popup.window_id === 'number') return popup.window_id;
  for (const child of Object.values(value)) {
    const found = findPopup(child);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** What is done over and over in a game, and does not open anything. */
const isPlay = ({ do: what }: Action) => what === 'hold' || what === 'react' || what === 'follow' || what === 'wait' || what === 'see';

/** Moves the mouse this far, quickly but never in one big jump, which games may ignore. */
async function sweep(hands: Hands, dx: number, dy: number, signal?: AbortSignal): Promise<void> {
  const parts = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 24);
  const at = (part: number, all: number) => Math.round((all * part) / parts);
  for (let part = 1; part <= parts; part++) {
    hands.move(at(part, dx) - at(part - 1, dx), at(part, dy) - at(part - 1, dy));
    await sleep(8, signal);
  }
}
