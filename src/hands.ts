/**
 * Holds keys and mouse buttons down and turns the view, which games need and the driver cannot do, and moves the pointer without the
 * driver's pauses. It asks the computer itself, so there is one small part for each system. The library behind it is only loaded when it
 * is first used.
 */
import { DriverError } from './driver.ts';

export type Button = 'left' | 'right';
export interface Hands {
  key(name: string, down: boolean): void;
  button(which: Button, down: boolean): void;
  /** Moves the mouse by this much from wherever it is. */
  move(dx: number, dy: number): void;
  /** Puts the pointer on this spot, counted the way the driver counts windows. */
  to(x: number, y: number): void;
  /** Types at once, where the driver would take its time for every letter. */
  type?(text: string): Promise<void>;
  /** Puts a program in front, where the driver's word for it cannot be relied on. */
  front?(pid: number): void;
}

/** Every key that can be held: its scan code on Windows, its code on a Mac, and its name on Linux. */
const KEYS: Record<string, [windows: number, mac: number, linux: number]> = {
  space: [0x39, 49, 0x20], shift: [0x2a, 56, 0xffe1], ctrl: [0x1d, 59, 0xffe3], tab: [0x0f, 48, 0xff09], escape: [0x01, 53, 0xff1b],
  up: [0x148, 126, 0xff52], down: [0x150, 125, 0xff54], left: [0x14b, 123, 0xff51], right: [0x14d, 124, 0xff53],
};
const LETTERS: [string, number[], number[]][] = [
  ['abcdefghijklmnopqrstuvwxyz', [0x1e, 0x30, 0x2e, 0x20, 0x12, 0x21, 0x22, 0x23, 0x17, 0x24, 0x25, 0x26, 0x32, 0x31, 0x18, 0x19, 0x10, 0x13, 0x1f, 0x14, 0x16, 0x2f, 0x11, 0x2d, 0x15, 0x2c], [0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32, 9, 13, 7, 16, 6]],
  ['1234567890', [2, 3, 4, 5, 6, 7, 8, 9, 10, 11], [18, 19, 20, 21, 23, 22, 26, 28, 25, 29]],
];
for (const [names, windows, mac] of LETTERS) for (const [i, name] of [...names].entries()) KEYS[name] = [windows[i] ?? 0, mac[i] ?? 0, name.charCodeAt(0)];
export const canHold = (name: string) => Object.hasOwn(KEYS, name);

const UTF8 = 0x08000100;
const ARRIVES_MS = 100;

let ready: Promise<Hands> | undefined;
export const hands = () => (ready ??= open());

async function open(): Promise<Hands> {
  const { default: koffi } = await import('koffi');
  const code = (name: string, system: 0 | 1 | 2) => {
    const codes = KEYS[name];
    if (!codes) throw new DriverError(`${name} cannot be held.`);
    return codes[system];
  };
  if (process.platform === 'win32') {
    const user = koffi.load('user32.dll');
    const keybd = user.func('void __stdcall keybd_event(uint8_t vk, uint8_t scan, uint32_t flags, uintptr_t extra)');
    const mouse = user.func('void __stdcall mouse_event(uint32_t flags, int32_t dx, int32_t dy, uint32_t data, uintptr_t extra)');
    const place = user.func('bool __stdcall SetCursorPos(int32_t x, int32_t y)');
    return {
      // Games read where a key is and not what it means, so it goes by scan code.
      key: (name, down) => keybd(0, code(name, 0) & 0xff, 8 | (code(name, 0) > 0xff ? 1 : 0) | (down ? 0 : 2), 0),
      button: (which, down) => mouse({ left: down ? 2 : 4, right: down ? 8 : 16 }[which], 0, 0, 0, 0),
      move: (dx, dy) => mouse(1, dx, dy, 0, 0),
      to: (x, y) => void place(x, y),
    };
  }
  if (process.platform === 'darwin') {
    const graphics = koffi.load('/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices');
    const foundation = koffi.load('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation');
    koffi.struct('CGPoint', { x: 'double', y: 'double' });
    const event = graphics.func('void *CGEventCreate(void *source)');
    const where = graphics.func('CGPoint CGEventGetLocation(void *event)');
    const keyed = graphics.func('void *CGEventCreateKeyboardEvent(void *source, uint16_t key, bool down)');
    const moused = graphics.func('void *CGEventCreateMouseEvent(void *source, uint32_t type, CGPoint at, uint32_t button)');
    const set = graphics.func('void CGEventSetIntegerValueField(void *event, uint32_t field, int64_t value)');
    const post = graphics.func('void CGEventPost(uint32_t tap, void *event)');
    const free = foundation.func('void CFRelease(void *thing)');
    const application = graphics.func('void *AXUIElementCreateApplication(int32_t pid)');
    const change = graphics.func('int32_t AXUIElementSetAttributeValue(void *element, void *name, void *value)');
    const string = foundation.func('void *CFStringCreateWithCString(void *allocator, const char *text, uint32_t encoding)');
    const yes = koffi.decode(foundation.symbol('kCFBooleanTrue'), 'void *') as unknown;
    const send = (made: unknown) => {
      post(0, made);
      free(made);
    };
    /** Where the pointer was just sent. A Mac takes a moment to say so itself, and a click must not land where it was before. */
    let to = { x: 0, y: 0, at: 0 };
    const here = () => {
      if (Date.now() - to.at < ARRIVES_MS) return { x: to.x, y: to.y };
      const made = event(null);
      const at = where(made) as { x: number; y: number };
      free(made);
      return at;
    };
    let held: Button | undefined;
    const drag = () => (held === 'left' ? 6 : held === 'right' ? 7 : 5);
    const other = () => (held === 'right' ? 1 : 0);
    const write = graphics.func('void CGEventKeyboardSetUnicodeString(void *event, unsigned long length, const uint16_t *text)');
    const flags = graphics.func('void CGEventSetFlags(void *event, uint64_t flags)');
    const press = (key: number, text = '') => {
      for (const down of [true, false]) {
        const made = keyed(null, key, down);
        flags(made, 0);
        if (text) write(made, text.length, Array.from({ length: text.length }, (_, i) => text.charCodeAt(i)));
        send(made);
      }
    };
    return {
      front(pid) {
        const [program, name] = [application(pid), string(null, 'AXFrontmost', UTF8)];
        change(program, name, yes);
        free(name);
        free(program);
      },
      to(x, y) {
        to = { x, y, at: Date.now() };
        send(moused(null, drag(), { x, y }, other()));
      },
      async type(text) {
        // A Mac takes about twenty letters at a time; a new line is a key of its own.
        for (const part of text.match(/\n|[^\n]{1,20}/gu) ?? []) {
          if (part === '\n') press(36);
          else press(0, part);
          await new Promise((resolve) => setTimeout(resolve, 4));
        }
      },
      key: (name, down) => send(keyed(null, code(name, 1), down)),
      button(which, down) {
        held = down ? which : undefined;
        send(moused(null, { left: down ? 1 : 2, right: down ? 3 : 4 }[which], here(), which === 'left' ? 0 : 1));
      },
      move(dx, dy) {
        const at = here();
        const next = { x: at.x + dx, y: at.y + dy };
        to = { ...to, ...next };
        const made = moused(null, drag(), next, other());
        // A game that has caught the pointer only reads by how much it moved.
        set(made, 4, dx);
        set(made, 5, dy);
        send(made);
      },
    };
  }
  const x11 = koffi.load('libX11.so.6');
  const test = koffi.load('libXtst.so.6');
  const display = x11.func('void *XOpenDisplay(const char *name)')(null) as unknown;
  if (!display) throw new DriverError('Keys cannot be held on this desktop.');
  const keycode = x11.func('uint8_t XKeysymToKeycode(void *display, unsigned long sym)');
  const flush = x11.func('int XFlush(void *display)');
  const key = test.func('int XTestFakeKeyEvent(void *display, unsigned int code, int down, unsigned long delay)');
  const button = test.func('int XTestFakeButtonEvent(void *display, unsigned int button, int down, unsigned long delay)');
  const place = test.func('int XTestFakeMotionEvent(void *display, int screen, int x, int y, unsigned long delay)');
  const move = test.func('int XTestFakeRelativeMotionEvent(void *display, int dx, int dy, unsigned long delay)');
  return {
    key(name, down) {
      key(display, keycode(display, code(name, 2)), down ? 1 : 0, 0);
      flush(display);
    },
    button(which, down) {
      button(display, which === 'left' ? 1 : 3, down ? 1 : 0, 0);
      flush(display);
    },
    to(x, y) {
      place(display, -1, x, y, 0);
      flush(display);
    },
    move(dx, dy) {
      move(display, dx, dy, 0);
      flush(display);
    },
  };
}
