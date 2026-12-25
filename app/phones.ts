/** Lets phones that scanned the code use Dive on this computer, over the network both are on. */
import { createServer } from 'node:net';
import type { Server, Socket } from 'node:net';
import { hostname, networkInterfaces } from 'node:os';
import { cutter, framed, line, MOST, toCode } from '../src/link.ts';
import type { Line, ToComputer, ToPhone } from '../src/link.ts';
import type { BarState } from './state.ts';

type Bytes = Uint8Array<ArrayBuffer>;
/** Longer than a greeting takes, and too short to wait around in. */
const GREET_MS = 5_000;
/** Before a phone has shown the key, this is all it may send, and only a few may try at once. */
const GREETING = 64;
const MOST_STRANGERS = 8;
const MOST_PLACES = 3;
/** Networks that only exist inside the computer. */
const INSIDE = /docker|veth|vethernet|virtual|vmware|vbox|wsl|bridge|utun|tailscale|zerotier/i;

/** Where this computer can be reached: its own number first, then its name, which stays the same when the number changes. */
export function places(port: number, networks = networkInterfaces(), name = hostname()): string[] {
  const own = Object.entries(networks).flatMap(([card, at]) => (INSIDE.test(card) ? [] : (at ?? []).filter(({ family, internal }) => family === 'IPv4' && !internal).map(({ address }) => address)));
  const short = name.replace(/\..*$/, '');
  return [...own.filter((at) => !at.startsWith('169.254.')), ...(/^[\w-]+$/.test(short) ? [`${short}.local`] : [])].map((at) => `${at}:${port}`);
}

export interface Phones {
  /** What the phone scans. */
  code(): string;
  send(message: ToPhone<BarState>): void;
  readonly connected: number;
  close(): void;
}

export async function letPhonesIn(
  { secret, port, name = hostname().replace(/\.local$/, '') }: { secret: Bytes; port: number; name?: string },
  on: { change(): void; message(message: ToComputer, answer: (message: ToPhone<BarState>) => void): void },
): Promise<Phones & { port: number }> {
  const inside = new Set<Line>();
  const sockets = new Set<Socket>();
  let strangers = 0;
  function meet(socket: Socket) {
    if (strangers >= MOST_STRANGERS) return socket.destroy();
    strangers += 1;
    sockets.add(socket);
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 10_000);
    let stranger = true;
    const known = () => {
      if (stranger) strangers -= 1;
      stranger = false;
      clearTimeout(patience);
    };
    const patience = setTimeout(() => socket.destroy(), GREET_MS);
    const talk: Line = line('computer', secret, { send: (bytes) => void socket.write(framed(bytes)), close: () => socket.destroy() }, {
      open() {
        known();
        inside.add(talk);
        talk.send({ type: 'hello', name } satisfies ToPhone<BarState>);
        on.change();
      },
      message: (message) => {
        if (message && typeof message === 'object' && 'type' in message) on.message(message as ToComputer, talk.send);
      },
      close() {
        known();
        if (inside.delete(talk)) on.change();
      },
    });
    const cut = cutter(talk.take, () => (stranger ? GREETING : MOST));
    socket.on('data', (bytes) => {
      try {
        cut(bytes);
      } catch {
        socket.destroy();
      }
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      sockets.delete(socket);
      talk.close();
    });
  }
  const listen = (at: number) =>
    new Promise<Server>((resolve, reject) => {
      const server = createServer(meet);
      server.once('error', reject);
      server.listen(at, '0.0.0.0', () => resolve(server));
    });
  // The same port again keeps phones that already know it; any other when it is taken.
  const server = await listen(port).catch(() => listen(0));
  const at = server.address();
  const now = typeof at === 'object' && at ? at.port : port;
  return {
    port: now,
    code: () => toCode({ at: places(now).slice(0, MOST_PLACES), secret }),
    send: (message) => inside.forEach((each) => each.send(message)),
    get connected() {
      return inside.size;
    },
    close() {
      server.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}
