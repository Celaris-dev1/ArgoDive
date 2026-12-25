/** The computer, seen from the phone: finding it, staying in touch, and what the bar shows of it. */
import { cutter, framed, line, MOST } from '../src/link.ts';
import type { Invitation, Line, ToComputer, ToPhone } from '../src/link.ts';
import type { BarState } from '../app/state.ts';
import { REST } from '../app/state.ts';
import { bytesOf, native, on, tell, textOf } from './native.ts';

/** Between tries; the last one goes on until the computer is back. */
const TRIES_MS = [0, 500, 1_000, 2_000, 4_000];
/** A computer on the same network answers well within this. */
const REACH_MS = 5_000;

export interface Computer {
  send(message: ToComputer): void;
  /** Tries again at once. */
  again(): void;
  close(): void;
}

/** Stays connected to the computer in the code for as long as the page is open. */
export function connect(to: Invitation, hear: { near(on: boolean): void; message(message: ToPhone<BarState>): void }): Computer {
  let now: Line | undefined;
  let over = false;
  let tries = 0;
  let next: ReturnType<typeof setTimeout> | undefined;
  /** One try at every place at once; the first that has the key wins. */
  async function reach() {
    const attempts: Line[] = [];
    const won = await new Promise<Line | undefined>((resolve) => {
      setTimeout(() => resolve(undefined), REACH_MS);
      let left = to.at.length;
      const lost = () => {
        left -= 1;
        if (left === 0) resolve(undefined);
      };
      for (const at of to.at) {
        const talk = dial(at, to.secret, {
          open: () => resolve(talk),
          message: (message) => talk === now && hear.message(message as ToPhone<BarState>),
          close: () => {
            lost();
            if (talk !== now) return;
            now = undefined;
            hear.near(false);
            retry();
          },
        });
        attempts.push(talk);
      }
    });
    for (const talk of attempts) if (talk !== won) talk.close();
    if (over) return won?.close();
    if (!won) return retry();
    now = won;
    tries = 0;
    hear.near(true);
  }
  function retry() {
    if (over) return;
    clearTimeout(next);
    next = setTimeout(() => void reach(), TRIES_MS[Math.min(tries++, TRIES_MS.length - 1)]);
  }
  retry();
  return {
    send: (message) => now?.send(message),
    again() {
      if (now) return;
      tries = 0;
      retry();
    },
    close() {
      over = true;
      clearTimeout(next);
      const last = now;
      now = undefined;
      last?.close();
    },
  };
}

const sockets = new Map<number, { take(bytes: Uint8Array): void; gone(): void }>();
let last = 0;
/** Android carries the bytes; what is in them is only known here. */
export function carry() {
  on<{ key: number; data: string }>('came', ({ key, data }) => sockets.get(key)?.take(bytesOf(data)));
  on<{ key: number }>('gone', ({ key }) => sockets.get(key)?.gone());
}
function dial(at: string, secret: Invitation['secret'], hear: Parameters<typeof line>[3]): Line {
  const key = ++last;
  const [host = '', port] = at.split(':');
  // Android keeps what is written until the computer has answered.
  const dialled = native('dial', { key, host, port: Number(port) });
  const talk = line('phone', secret, { send: (bytes) => tell('write', { key, data: textOf(framed(bytes)) }), close: () => tell('hang', { key }) }, {
    ...hear,
    close() {
      sockets.delete(key);
      hear.close();
    },
  });
  const cut = cutter(talk.take, () => MOST);
  sockets.set(key, {
    take(bytes) {
      try {
        cut(bytes);
      } catch {
        talk.close();
      }
    },
    gone: talk.close,
  });
  dialled.catch(talk.close);
  return talk;
}

/** What only this phone knows: whether it listens, what it heard, and what was put away. */
export interface Here {
  mic: boolean;
  words: string;
  deaf?: BarState['deaf'];
  /** The answer has been read, or a correction is being given. */
  aside: boolean;
  recent: string[];
}

/** The computer's state as the bar on the phone shows it: its microphone is not ours, and here the bar never rests. */
export function together(there: BarState, here: Here): BarState {
  const { mic, words, deaf, aside, recent } = here;
  const talk = { mic, words, deaf, loading: undefined, away: false };
  const ready: BarState = { ...REST, ...talk, mode: 'ready', input: true, recent };
  switch (there.mode) {
    case 'rest':
    case 'ready':
      return ready;
    case 'working':
      return { ...there, ...talk, input: aside };
    case 'asking':
      return { ...there, ...talk, input: true };
    case 'confirm':
      return { ...there, ...talk, mic: false, input: false };
    default:
      return aside ? ready : { ...there, ...talk, mic: false, input: false, fix: undefined };
  }
}
