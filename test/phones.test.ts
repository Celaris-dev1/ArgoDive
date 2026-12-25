import { afterEach, expect, test } from 'bun:test';
import { connect } from 'node:net';
import { letPhonesIn, places } from '../app/phones.ts';
import type { Phones } from '../app/phones.ts';
import { REST } from '../app/state.ts';
import { cutter, framed, fromCode, line } from '../src/link.ts';

let open: Phones | undefined;
afterEach(() => open?.close());
/** Waits for what must happen; the test runs out of time when it does not. */
async function until(so: () => boolean) {
  while (!so()) await Bun.sleep(5);
}
const secret = () => crypto.getRandomValues(new Uint8Array(32));

function phone(port: number, key: Uint8Array<ArrayBuffer>) {
  const heard: unknown[] = [];
  const socket = connect(port, '127.0.0.1');
  const talk = line('phone', key, { send: (bytes) => void socket.write(framed(bytes)), close: () => socket.destroy() }, { open: () => heard.push('open'), message: (message) => heard.push(message), close: () => heard.push('closed') });
  socket.on('data', cutter(talk.take, () => 1e7)).on('error', () => {}).on('close', talk.close);
  return { heard, talk, socket };
}

test('a phone with the code is greeted, follows along and gives orders; one without it gets nothing', async () => {
  const [key, got] = [secret(), [] as unknown[]];
  let changes = 0;
  const here = await letPhonesIn({ secret: key, port: 0, name: 'Study' }, { change: () => (changes += 1), message: (message) => got.push(message) });
  open = here;
  expect(fromCode(here.code())).toMatchObject({ name: 'Study', secret: key });
  const [mine, strange] = [phone(here.port, key), phone(here.port, secret())];
  await until(() => here.connected === 1 && mine.heard.length === 2 && strange.heard.length === 1);
  here.send({ type: 'state', state: { ...REST, mode: 'working', text: 'Looking' } });
  mine.talk.send({ type: 'submit', text: 'open my notes' });
  await until(() => mine.heard.length === 3 && got.length === 1);
  expect(mine.heard).toMatchObject(['open', { type: 'hello', name: 'Study' }, { type: 'state', state: { text: 'Looking' } }]);
  expect(strange.heard).toEqual(['closed']);
  expect(got).toEqual([{ type: 'submit', text: 'open my notes' }]);
  mine.socket.destroy();
  await until(() => here.connected === 0);
  expect([here.connected, changes]).toEqual([0, 2]);
});

test('somebody who sends rubbish is shown out, and the port can be used again', async () => {
  const here = await letPhonesIn({ secret: secret(), port: 0 }, { change() {}, message() {} });
  open = here;
  const socket = connect(here.port, '127.0.0.1').on('error', () => {}).resume();
  const gone = new Promise((resolve) => socket.on('close', resolve));
  socket.write('GET / HTTP/1.1\r\nHost: somewhere\r\n\r\n');
  await gone;
  const other = await letPhonesIn({ secret: secret(), port: here.port }, { change() {}, message() {} });
  expect(other.port).not.toBe(here.port);
  other.close();
});

test('the phone is told where the computer is, without networks that only exist inside it', () => {
  const at = (address: string, internal = false) => [{ address, internal, family: 'IPv4' as const, netmask: '', mac: '', cidr: null }];
  expect(places(4100, { lo: at('127.0.0.1', true), en0: at('192.168.1.7'), docker0: at('172.17.0.1'), 'vEthernet (WSL)': at('172.20.0.1'), en1: at('169.254.3.4') }, 'Study.lan')).toEqual(['192.168.1.7:4100', 'Study.local:4100']);
});
