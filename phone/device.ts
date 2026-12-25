/** Lets the engine use an Android phone the way it uses a computer: the same tools, on top of what Android offers. */
import { DriverError } from '../src/driver.ts';
import type { Driver, DriverResult } from '../src/driver.ts';

/** One thing on the screen, as Android lists it: a parent comes before what is in it, one deeper. */
export interface Thing {
  /** What Android's side knows it by; never used twice. */
  i: number;
  deep: number;
  /** `android.widget.Button`, or what the app calls it. */
  kind: string;
  text?: string;
  /** What it is called when it shows no text. */
  about?: string;
  at: [x: number, y: number, w: number, h: number];
  can?: ('press' | 'write' | 'scroll' | 'check')[];
  is?: ('checked' | 'focused' | 'selected' | 'off' | 'secret')[];
}
export interface Shown {
  /** The app in front; the same number each time it comes back. */
  id: number;
  app: string;
  title: string;
  w: number;
  h: number;
  things: Thing[];
}
/** The hands and eyes on the Android side. */
export interface Body {
  look(): Promise<Shown>;
  /** What is in front, made smaller; the rest is where it really is on the screen. */
  picture(): Promise<{ data: string; width: number; height: number; x: number; y: number; w: number; h: number }>;
  /** Does one thing; throws in words when it did not work. */
  act(what: Act): Promise<void>;
  open(what: { name: string } | { url: string }): Promise<{ id: number }>;
  /** Waits until the screen has stopped moving. */
  settle(): Promise<void>;
}
export type Act =
  | { do: 'press'; i: number; long: boolean; times: number }
  | { do: 'tap'; x: number; y: number; long: boolean; times: number }
  | { do: 'write'; i?: number; text: string; add: boolean }
  | { do: 'scroll'; i?: number; to: string; pages: number }
  | { do: 'key'; key: Key };
export type Key = 'back' | 'home' | 'recents' | 'notifications' | 'quicksettings' | 'enter' | 'backspace' | 'copy' | 'cut' | 'paste' | 'all';

/** Longer than this is a text, not a name. */
const NAME = 160;
const VALUE = 2_000;
/** Everything there is to press on a phone, by the names a computer has for it. */
const KEYS: Record<string, Key> = {
  back: 'back', escape: 'back', esc: 'back', 'alt+left': 'back', home: 'home', 'win': 'home', recents: 'recents', 'alt+tab': 'recents',
  notifications: 'notifications', quicksettings: 'quicksettings', enter: 'enter', return: 'enter', backspace: 'backspace', delete: 'backspace',
  'ctrl+c': 'copy', 'ctrl+x': 'cut', 'ctrl+v': 'paste', 'ctrl+a': 'all',
};

const quoted = (text: string) => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\s+/g, ' ')}"`;
function role({ kind, can = [] }: Thing): string {
  const name = kind.split('.').at(-1)?.toLowerCase() ?? '';
  if (can.includes('write') || name.endsWith('edittext')) return 'edit';
  if (name.includes('webview')) return 'document';
  if (name.includes('switch') || name.includes('togglebutton')) return 'toggle button';
  if (name.includes('checkbox')) return 'checkbox';
  if (name.includes('radiobutton')) return 'radio button';
  if (name.includes('seekbar') || name.includes('slider')) return 'slider';
  if (/^(?:link|tab)$/.test(name)) return name;
  if (can.includes('press') || can.includes('check')) return 'button';
  if (can.includes('scroll')) return 'list';
  return name.includes('image') ? 'image' : 'label';
}

/** The numbered list, and which of Android's things each number means. */
export function listed(things: readonly Thing[]): { tree: string; numbers: Map<number, Thing> } {
  const numbers = new Map<number, Thing>();
  const rows: string[] = [];
  /** How far in the row above each depth stands, so what is left out does not leave a gap. */
  const inside: { deep: number; row: number }[] = [];
  /** A thing deeper than this has already lent its words to the one it is in. */
  let told = Number.POSITIVE_INFINITY;
  for (const [index, thing] of things.entries()) {
    const { deep, can = [], is = [] } = thing;
    if (deep <= told) told = Number.POSITIVE_INFINITY;
    while ((inside.at(-1)?.deep ?? -1) >= deep) inside.pop();
    const what = role(thing);
    const writes = what === 'edit';
    let name = (writes ? thing.about : (thing.about ?? thing.text)) ?? '';
    const usable = can.length > 0;
    if (!usable && (told < deep || (!name && what !== 'document'))) continue;
    // A row of a list is one thing to press, and what it is called stands in the words inside it.
    if (!name && usable && (can.includes('press') || can.includes('check')) && !writes) {
      const words: string[] = [];
      for (const inner of things.slice(index + 1)) {
        if (inner.deep <= deep) break;
        if (inner.can?.length) continue;
        const word = inner.about ?? inner.text;
        if (word && !words.includes(word)) words.push(word);
      }
      name = words.join(', ');
      told = deep;
    }
    const row = (inside.at(-1)?.row ?? -1) + 1;
    inside.push({ deep, row });
    let line = `${'  '.repeat(row)}- `;
    if (usable) {
      const n = numbers.size + 1;
      numbers.set(n, thing);
      line += `[${n}] `;
    }
    line += what;
    if (name) line += ` ${quoted(name.slice(0, NAME))}`;
    if (writes) line += is.includes('secret') ? ' (password)' : ` value=${quoted((thing.text ?? '').slice(0, VALUE))}`;
    const states = is.filter((state) => state !== 'secret').map((state) => (state === 'off' ? 'disabled' : state));
    if (states.length > 0) line += ` (${states.join(', ')})`;
    rows.push(line);
  }
  return { tree: rows.join('\n'), numbers };
}

export function phone(body: Body): Driver {
  let looks = 0;
  let shown: Shown | undefined;
  let numbers = new Map<number, Thing>();
  /** Where the picture begins, and how many points of the screen one of it stands for. */
  let view = { x: 0, y: 0, scale: 1 };

  const target = (args: Record<string, unknown>): Thing | undefined => {
    if (typeof args.element_token !== 'string') return undefined;
    const [look, n] = args.element_token.split(':').map(Number);
    const thing = look === looks ? numbers.get(n ?? 0) : undefined;
    if (!thing) throw new DriverError('That number is from an older list.');
    return thing;
  };
  async function step(tool: string, args: Record<string, unknown>): Promise<void> {
    const thing = target(args);
    switch (tool) {
      case 'click': {
        const how = { long: args.button === 'right', times: Math.min(Number(args.count) || 1, 3) };
        return body.act(thing ? { do: 'press', i: thing.i, ...how } : { do: 'tap', x: view.x + Number(args.x) * view.scale, y: view.y + Number(args.y) * view.scale, ...how });
      }
      case 'set_value':
      case 'type_text':
        if (thing && role(thing) !== 'edit') throw new DriverError('That is not a field to write in.');
        return body.act({ do: 'write', ...(thing ? { i: thing.i } : {}), text: String(args.text ?? args.value ?? ''), add: tool === 'type_text' });
      case 'press_key':
      case 'hotkey': {
        const keys = (Array.isArray(args.keys) ? args.keys.join('+') : String(args.key)).toLowerCase().replaceAll('control', 'ctrl');
        const paging = { pageup: 'up', pagedown: 'down' }[keys];
        if (paging) return body.act({ do: 'scroll', to: paging, pages: 1 });
        const key = KEYS[keys];
        if (!key) throw new DriverError(`A phone has no ${keys}. There are back, home, recents, notifications, quicksettings, enter and backspace.`);
        return body.act({ do: 'key', key });
      }
      case 'scroll':
        return body.act({ do: 'scroll', ...(thing ? { i: thing.i } : {}), to: String(args.direction), pages: Math.max(1, Math.round((Number(args.amount) || 5) / 5)) });
      default:
        throw new DriverError(tool === 'invoke_menu' ? 'A phone has no menu bar.' : `A phone cannot do ${tool}.`);
    }
  }
  const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

  const tools: Record<string, (args: Record<string, unknown>) => Promise<DriverResult>> = {
    async list_windows() {
      shown = await body.look();
      const { id, app, title, w, h } = shown;
      return { structuredContent: { windows: id ? [{ window_id: id, pid: id, app_name: app, title, layer: 0, is_on_screen: true, z_index: 1, bounds: { x: 0, y: 0, width: w, height: h } }] : [] } };
    },
    async get_window_state(args) {
      if (args.include_accessibility_tree === false) return tools.get_desktop_state?.(args) ?? {};
      // What was in front a moment ago is what is asked about.
      const now = shown ?? (await body.look());
      shown = undefined;
      const { tree, numbers: next } = listed(now.things);
      numbers = next;
      looks += 1;
      const elements = [...next].map(([n, { at }]) => ({ element_index: n, frame: { x: at[0], y: at[1], w: at[2], h: at[3] } }));
      return { structuredContent: { snapshot_id: String(looks), tree_markdown: tree, elements } };
    },
    async get_desktop_state() {
      const { data, width, height, x, y, w, h } = await body.picture();
      view = { x, y, scale: w / width };
      return { content: [{ type: 'image', data, mimeType: 'image/jpeg' }], structuredContent: { screenshot_width: width, screenshot_height: height, screen_width: w, window_bounds: { x, y, width: w, height: h } } };
    },
    async run_steps(args) {
      const done: { ok: boolean; message?: string }[] = [];
      for (const { tool, args: what } of args.steps as { tool: string; args: Record<string, unknown> }[]) {
        try {
          await step(tool, what);
          done.push({ ok: true });
        } catch (error) {
          done.push({ ok: false, message: said(error) });
          break;
        }
      }
      await body.settle();
      return { structuredContent: { steps: done } };
    },
    async launch_app(args) {
      const { id } = await body.open(Array.isArray(args.urls) ? { url: String(args.urls[0]) } : { name: String(args.name) });
      await body.settle();
      return { structuredContent: { pid: id } };
    },
    bring_to_front: async () => ({}),
  };
  return {
    async call(tool, args = {}, signal) {
      signal?.throwIfAborted();
      try {
        const known = tools[tool];
        if (known) return await known(args);
        await step(tool, args);
        await body.settle();
        return {};
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: said(error) }] };
      } finally {
        signal?.throwIfAborted();
      }
    },
    close() {},
  };
}
