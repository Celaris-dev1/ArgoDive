/**
 * The line between Dive on a computer and Dive on a phone. The key is in the picture the phone scans and never travels, so whoever carries
 * the messages can neither read nor change them, and nobody without it gets an answer. Both sides run this same code.
 */

/** Carries whole messages. What it is made of does not matter here. */
export interface Pipe {
  send(bytes: Bytes): void;
  close(): void;
}
type Bytes = Uint8Array<ArrayBuffer>;
type Side = 'computer' | 'phone';

const NONCE = 16;
/** More than any picture needs, and little enough that nobody can fill the memory with it. */
export const MOST = 4 * 1024 * 1024;
const encoder = new TextEncoder();

async function keyTo(side: Side, secret: Bytes, salt: Bytes): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  const how = { name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode(`argo dive 1 to ${side}`) };
  return crypto.subtle.deriveKey(how, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
/** Every message has its own number, so one that is repeated, left out or moved does not open. */
function numbered(count: number): Bytes {
  const bytes = new Uint8Array(12);
  new DataView(bytes.buffer).setBigUint64(4, BigInt(count));
  return bytes;
}

export interface Line {
  send(message: unknown): void;
  /** What came in through the pipe. */
  take(bytes: Bytes): void;
  close(): void;
}

/** `open` is called once the other side has shown that it has the key; nothing it says counts before that. */
export function line(side: Side, secret: Bytes, pipe: Pipe, on: { open(): void; message(message: unknown): void; close(): void }): Line {
  const mine = crypto.getRandomValues(new Uint8Array(NONCE));
  const other: Side = side === 'computer' ? 'phone' : 'computer';
  let keys: { out: CryptoKey; in: CryptoKey } | undefined;
  let [sent, taken, open, over] = [0, 0, false, false];
  // One after the other, in the order they came.
  let sending: Promise<unknown> = Promise.resolve();
  let taking: Promise<unknown> = Promise.resolve();
  function end() {
    if (over) return;
    over = true;
    pipe.close();
    on.close();
  }
  function send(message: unknown) {
    sending = sending
      .then(async () => {
        if (!keys || over) return;
        const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: numbered(sent++) }, keys.out, encoder.encode(JSON.stringify(message)));
        if (!over) pipe.send(new Uint8Array(sealed));
      })
      .catch(end);
  }
  pipe.send(mine);
  return {
    send(message) {
      if (open) send(message);
    },
    take(bytes) {
      taking = taking
        .then(async () => {
          if (over) return;
          if (!keys) {
            if (bytes.length !== NONCE) throw new Error('Not a greeting.');
            const [phone, computer] = side === 'phone' ? [mine, bytes] : [bytes, mine];
            const salt = new Uint8Array([...phone, ...computer]);
            keys = { out: await keyTo(other, secret, salt), in: await keyTo(side, secret, salt) };
            return send('here');
          }
          const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: numbered(taken++) }, keys.in, bytes);
          const message = JSON.parse(new TextDecoder().decode(plain)) as unknown;
          if (open) return on.message(message);
          open = true;
          on.open();
        })
        .catch(end);
    },
    close: end,
  };
}

/** Puts the length in front of every message, for a pipe that only carries a stream of bytes. */
export function framed(bytes: Bytes): Bytes {
  const whole = new Uint8Array(4 + bytes.length);
  new DataView(whole.buffer).setUint32(0, bytes.length);
  whole.set(bytes, 4);
  return whole;
}
/** Cuts a stream back into messages. Throws when one is longer than `most` allows. */
export function cutter(take: (bytes: Bytes) => void, most: () => number): (bytes: Uint8Array) => void {
  let rest: Bytes = new Uint8Array(0);
  return (more) => {
    const all = new Uint8Array(rest.length + more.length);
    all.set(rest);
    all.set(more, rest.length);
    rest = all;
    while (rest.length >= 4) {
      const length = new DataView(rest.buffer, rest.byteOffset).getUint32(0);
      if (length > most()) throw new Error('Too long.');
      if (rest.length < 4 + length) return;
      take(rest.slice(4, 4 + length));
      rest = rest.slice(4 + length);
    }
  };
}

/** What the phone needs to find the computer and be let in. */
export interface Invitation {
  name: string;
  /** Where the computer may be found, the likeliest first. */
  at: string[];
  secret: Bytes;
}
const START = 'argodive:1.';
export const toCode = ({ name, at, secret }: Invitation) => START + btoa(String.fromCharCode(...encoder.encode(JSON.stringify([name, at, btoa(String.fromCharCode(...secret))])))).replace(/=+$/, '');
export function fromCode(code: string): Invitation | undefined {
  if (!code.startsWith(START)) return undefined;
  try {
    const bytes = (text: string) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
    const [name, at, key] = JSON.parse(new TextDecoder().decode(bytes(code.slice(START.length)))) as [string, string[], string];
    const secret = bytes(key);
    return typeof name === 'string' && Array.isArray(at) && at.every((each) => /^[\w.-]+:\d{1,5}$/.test(each)) && secret.length === 32 ? { name, at, secret } : undefined;
  } catch {
    return undefined;
  }
}

/** What they tell each other. */
export type ToPhone<State> = { type: 'state'; state: State } | { type: 'picture'; data: string; mimeType: string } | { type: 'hello'; name: string };
export type ToComputer =
  | { type: 'submit'; text: string }
  /** The question comes along, so a late yes never answers the next one. */
  | { type: 'confirm'; yes: boolean; about: string }
  | { type: 'stop' | 'again' | 'look' };
