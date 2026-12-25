import { expect, test } from 'bun:test';
import jsqr from 'jsqr';
import qrcode from 'qrcode-generator';
import { cutter, framed, fromCode, line, toCode } from '../src/link.ts';
import type { Line, Pipe } from '../src/link.ts';

type Bytes = Uint8Array<ArrayBuffer>;
const secret = () => crypto.getRandomValues(new Uint8Array(32));
/** Until both sides have heard this much, however busy the machine is. */
async function settled(heard: { computer: unknown[]; phone: unknown[] }, computer: number, phone: number) {
  while (heard.computer.length < computer || heard.phone.length < phone) await Bun.sleep(5);
}

/** Both ends, with somebody in the middle who sees and may change everything. */
async function pair(one: Bytes, two: Bytes, between = (bytes: Bytes): Bytes[] => [bytes]) {
  const heard: { computer: unknown[]; phone: unknown[] } = { computer: [], phone: [] };
  const carried: Bytes[] = [];
  const ends: Partial<Record<'computer' | 'phone', Line>> = {};
  const waiting: (() => void)[] = [];
  const pipe = (to: 'computer' | 'phone'): Pipe => ({
    send(bytes) {
      carried.push(bytes);
      const give = () => between(bytes).forEach((each) => ends[to]?.take(each));
      ends[to] ? give() : waiting.push(give);
    },
    // As with a real connection, the other end hears of it.
    close: () => queueMicrotask(() => ends[to]?.close()),
  });
  const on = (side: 'computer' | 'phone') => ({ open: () => heard[side].push('open'), message: (message: unknown) => heard[side].push(message), close: () => heard[side].push('closed') });
  ends.computer = line('computer', one, pipe('phone'), on('computer'));
  ends.phone = line('phone', two, pipe('computer'), on('phone'));
  for (const give of waiting) give();
  await settled(heard, 1, 1);
  return { heard, carried, computer: ends.computer, phone: ends.phone };
}

test('a phone with the key is let in, and nobody in between can read what is said', async () => {
  const key = secret();
  const { heard, carried, computer, phone } = await pair(key, key);
  phone.send({ type: 'submit', text: 'open my notes' });
  phone.send({ type: 'stop' });
  computer.send({ type: 'state', state: { text: 'Looking' } });
  await settled(heard, 3, 2);
  expect(heard).toEqual({ computer: ['open', { type: 'submit', text: 'open my notes' }, { type: 'stop' }], phone: ['open', { type: 'state', state: { text: 'Looking' } }] });
  expect(carried.map((bytes) => new TextDecoder().decode(bytes)).join()).not.toMatch(/notes|Looking|here/);
});

test('without the key nothing is said and nothing is heard', async () => {
  const { heard, computer, phone } = await pair(secret(), secret());
  phone.send({ type: 'submit', text: 'let me in' });
  computer.send({ type: 'state', state: 'private' });
  expect(heard).toEqual({ computer: ['closed'], phone: ['closed'] });
});

test('a message that was changed, repeated or kept back ends the line', async () => {
  const key = secret();
  const tricks: ((bytes: Bytes) => Bytes[])[] = [(bytes) => [bytes.map((byte, i) => (i === 3 ? byte ^ 1 : byte))], (bytes) => [bytes, bytes], () => []];
  for (const trick of tricks) {
    let on = false;
    const { heard, carried, phone } = await pair(key, key, (bytes) => (on ? trick(bytes) : [bytes]));
    on = true;
    const before = carried.length;
    phone.send('first');
    while (carried.length === before) await Bun.sleep(5);
    on = false;
    phone.send('second');
    while (heard.computer.at(-1) !== 'closed') await Bun.sleep(5);
    expect(heard.computer).not.toContain('second');
    expect(heard.computer.at(-1)).toBe('closed');
  }
});

test('messages come out of a stream whole, however it was cut, and never too long', () => {
  const got: number[][] = [];
  const take = cutter((bytes) => got.push([...bytes]), () => 10);
  const stream = [...framed(new Uint8Array([1, 2, 3])), ...framed(new Uint8Array([])), ...framed(new Uint8Array([4]))];
  for (const byte of stream) take(new Uint8Array([byte]));
  take(new Uint8Array(stream));
  expect(got).toEqual([[1, 2, 3], [], [4], [1, 2, 3], [], [4]]);
  expect(() => take(framed(new Uint8Array(11)))).toThrow();
});

test('what is in the picture comes back as it was, and nothing else is taken for it', () => {
  const invitation = { at: ['192.168.1.7:41000', 'zoe.local:41000'], secret: secret() };
  expect(fromCode(toCode(invitation))).toEqual(invitation);
  for (const wrong of ['', 'https://example.com', 'argodive:1.', `argodive:1.${btoa('too short')}`, toCode({ ...invitation, at: ['http://evil/'] })]) expect(fromCode(wrong)).toBeUndefined();
});

test('the code can be read from a grey, grainy picture it fills less than half of', () => {
  const code = toCode({ at: ['192.168.178.123:41000', '10.20.30.140:41000', 'somebodys-long-computer-name.local:41000'], secret: secret() });
  const drawn = qrcode(0, 'L');
  drawn.addData(code);
  drawn.make();
  const [width, height, side, count] = [480, 640, 290, drawn.getModuleCount()];
  const [left, top] = [103.4, 170.7];
  const picture = new Uint8ClampedArray(width * height * 4);
  let grain = 7;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [row, column] = [Math.floor(((y - top) / side) * count), Math.floor(((x - left) / side) * count)];
      const dark = row >= 0 && column >= 0 && row < count && column < count && drawn.isDark(row, column);
      grain = (grain * 48271) % 2147483647;
      picture.fill((dark ? 60 : 190) + (grain % 40) - 20 + x / 16, (y * width + x) * 4, (y * width + x) * 4 + 3);
      picture[(y * width + x) * 4 + 3] = 255;
    }
  expect(jsqr(picture, width, height, { inversionAttempts: 'dontInvert' })?.data).toBe(code);
});
