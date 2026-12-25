import { expect, test } from 'bun:test';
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
    close() {},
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
  const invitation = { name: "Zoë's computer", at: ['192.168.1.7:41000', 'zoe.local:41000'], secret: secret() };
  expect(fromCode(toCode(invitation))).toEqual(invitation);
  for (const wrong of ['', 'https://example.com', 'argodive:1.', `argodive:1.${btoa('[]')}`, toCode({ ...invitation, at: ['http://evil/'] }), toCode({ ...invitation, secret: new Uint8Array(5) })]) expect(fromCode(wrong)).toBeUndefined();
});
