/**
 * Uses the app on a virtual Android phone, the way a person would: `bun test/phone.ts app.apk`.
 * The AI is played by this program, so nothing leaves the machine; the rest is the real thing.
 */
import { mkdirSync } from 'node:fs';
import { connect } from 'node:http2';
import { letPhonesIn } from '../app/phones.ts';
import type { Phones } from '../app/phones.ts';
import { Session } from '../app/session.ts';
import { REST } from '../app/state.ts';
import { toCode } from '../src/link.ts';
import type { ToComputer } from '../src/link.ts';
import { sleep, until } from './bar.ts';

const APP = 'top.argoai.dive';
const AI = 8765;
const LINK = 41_000;
const PAGES = 9334;
const ANSWER_MS = 15_000;
/** How long the AI takes over something slow. */
const SLOW_MS = 20_000;
/** The same app with a higher version. */
const NEWER = process.argv[3] ?? 'newer.apk';
mkdirSync('shots', { recursive: true });

async function adb(...args: string[]): Promise<string> {
  const run = Bun.spawn(['adb', ...args], { stdout: 'pipe', stderr: 'pipe' });
  const [said, wrong] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()]);
  if ((await run.exited) !== 0) throw new Error(`adb ${args[0]}: ${wrong || said}`);
  return said;
}
const shell = (command: string) => adb('shell', command);
async function shoot(name: string) {
  const run = Bun.spawn(['adb', 'exec-out', 'screencap', '-p'], { stdout: 'pipe' });
  await Bun.write(`shots/phone-${name}.png`, await new Response(run.stdout).arrayBuffer());
}
function check(what: string, good: unknown, more: unknown = '') {
  console.log(`${good ? 'ok  ' : 'FAIL'} ${what}${good ? '' : ` ${typeof more === 'string' ? more : JSON.stringify(more)}`}`);
  if (!good) process.exitCode = 1;
}

const startApp = () => shell(`am start -W -n ${APP}/.Home`);

/** Runs code in one of the app's pages, once that page answers: one that is only just being made may never do so. */
const page = (part: string) =>
  until(`the ${part} page is ready`, async () => {
    const found = await attach(part);
    if (await found.run('typeof window.fromAndroid === "function"', 2_000).catch(() => false)) return found;
    found.leave();
    return null;
  });
async function attach(part: string) {
  const pid = (await shell(`pidof ${APP}`)).trim();
  await adb('forward', `tcp:${PAGES}`, `localabstract:webview_devtools_remote_${pid}`);
  const pages = (await (await fetch(`http://127.0.0.1:${PAGES}/json/list`)).json()) as { url: string; webSocketDebuggerUrl: string }[];
  const address = pages.find(({ url }) => url.endsWith(`#${part}`))?.webSocketDebuggerUrl;
  if (!address) throw new Error(`There is no ${part} page.`);
  const socket = new WebSocket(address);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('close', () => reject(new Error('It closed.')), { once: true });
  });
  let last = 0;
  const waiting = new Map<number, (value: unknown) => void>();
  socket.addEventListener('message', ({ data }) => {
    const news = JSON.parse(String(data)) as { id?: number; result?: { result?: { value?: unknown }; exceptionDetails?: unknown }; method?: string; params?: unknown };
    if (news.method === 'Runtime.exceptionThrown') console.log('page error:', JSON.stringify(news.params).slice(0, 600));
    if (news.id) waiting.get(news.id)?.(news.result?.exceptionDetails ? undefined : news.result?.result?.value);
  });
  const send = (method: string, params: object, ms: number) =>
    new Promise<unknown>((resolve, reject) => {
      const id = ++last;
      const late = setTimeout(() => reject(new Error(`The ${part} page did not answer: ${JSON.stringify(params).slice(0, 300)}`)), ms);
      waiting.set(id, (value) => (clearTimeout(late), resolve(value)));
      socket.send(JSON.stringify({ id, method, params }));
    });
  void send('Runtime.enable', {}, ANSWER_MS).catch(() => {});
  const run = (expression: string, ms = ANSWER_MS) => send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, ms);
  /** Asks the Android side directly, next to what the page itself asks. */
  const ask = async <T>(name: string, args: object = {}): Promise<T> => {
    const answer = (await run(`new Promise((resolve) => {
      const id = 1e9 + Math.floor(Math.random() * 1e6), usual = window.fromAndroid;
      window.fromAndroid = (news) => { if (news.id !== id) return usual(news); window.fromAndroid = usual; resolve(JSON.stringify(news)); };
      android.call(id, ${JSON.stringify(name)}, ${JSON.stringify(JSON.stringify(args))});
    })`)) as string;
    const { ok, value } = JSON.parse(answer) as { ok: boolean; value: T };
    if (!ok) throw new Error(String(value));
    return value;
  };
  const read = (at: string) => run(`document.querySelector(${JSON.stringify(at)})?.textContent ?? ''`) as Promise<string>;
  const mode = () => run(`document.querySelector('.bar')?.dataset.mode`) as Promise<string>;
  const click = (at: string) => run(`document.querySelector(${JSON.stringify(at)}).click()`);
  return { run, ask, read, mode, click, leave: () => socket.close() };
}
type Page = Awaited<ReturnType<typeof attach>>;

interface Asked {
  messages: { role: string; content: unknown }[];
  tools: { function: { name: string } }[];
}
/** What a model would answer. Each part of the screen is found by its words, as a model would. */
function think({ messages, tools }: Asked): [name: string, args: object] {
  if (tools.some(({ function: { name } }) => name === 'ready')) return ['ready', { number: 7 }];
  const words = ({ content }: Asked['messages'][number]) =>
    typeof content === 'string' ? content : Array.isArray(content) ? (content as { text?: string }[]).map(({ text = '' }) => text).join('\n') : '';
  const all = messages.map(words);
  const task = all.findLast((text) => /^(?:search the settings|text ada)/i.test(text)) ?? '';
  const screen = all.at(-1) ?? '';
  if (tools.some(({ function: { name } }) => name === 'verdict')) return ['verdict', { missing: '', finished: true }];
  const number = (label: RegExp) => Number(screen.split('\n').find((row) => label.test(row))?.match(/\[(\d+)\]/)?.[1]);
  if (/^text/i.test(task)) {
    if (/The person said no/.test(JSON.stringify(messages))) return ['give_up', { text: 'I left it.' }];
    return ['act', { saying: 'Going home', confirm: 'Send "Hello" to Ada', actions: [{ do: 'keys', keys: 'home' }], finish: 'Sent to Ada.' }];
  }
  if (!/Settings/.test(screen.split('\n').slice(0, 6).join('\n'))) return ['act', { saying: 'Opening Settings', actions: [{ do: 'open', name: 'Settings' }] }];
  const field = number(/\] edit /);
  if (field) return /value="battery/i.test(screen) ? ['done', { text: 'Here is what I found.' }] : ['act', { saying: 'Typing battery', actions: [{ do: 'set', n: field, text: 'battery' }] }];
  const open = number(/\] \w[\w ]* "[^"]*search/i);
  return open ? ['act', { saying: 'Opening the search', actions: [{ do: 'click', n: open }] }] : ['give_up', { text: `No search here: ${screen.slice(0, 1500)}` }];
}
const asked: Asked[] = [];
const ai = Bun.serve({
  port: AI,
  hostname: '127.0.0.1',
  async fetch(request) {
    if (request.url.endsWith('/newer.apk')) return new Response(Bun.file(NEWER));
    if (request.url.endsWith('/models')) return Response.json({ data: [{ id: 'played' }] });
    const body = (await request.json()) as Asked;
    asked.push(body);
    if (/take your time/.test(JSON.stringify(body.messages))) await sleep(SLOW_MS);
    const [name, args] = think(body);
    return Response.json({ choices: [{ message: { content: null, tool_calls: [{ id: 'one', type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });
  },
});

/** Asks for something in the bar and waits for what comes of it. */
async function want(bar: Page, words: string, ends = ['done', 'failed'], ms = 40_000) {
  const from = performance.now();
  await bar.run(`window.fromAndroid({ event: 'ask', value: ${JSON.stringify(words)} })`);
  await sleep(50);
  const mode = await until(`"${words}"`, async () => {
    const now = await bar.mode();
    return ends.includes(now) && now;
  }, ms);
  return { mode, text: await bar.read('.text'), ms: Math.round(performance.now() - from) };
}
const front = async () => /topResumedActivity=.*? ([\w.]+)\//.exec(await shell('dumpsys activity activities'))?.[1] ?? '';

async function useThePhone() {
  const settings = { ai: { from: 'own', name: 'Test', baseUrl: `http://127.0.0.1:${AI}`, model: 'played' }, key: 'placeholder' };
  const home = await page('home');
  await sleep(1_000);
  await shoot('first');
  await home.ask('save', { text: JSON.stringify(settings) });
  check('what is kept comes back', (await home.ask<string>('load')) === JSON.stringify(settings));
  await shell(`settings put secure enabled_accessibility_services ${APP}/${APP}.Hands && settings put secure accessibility_enabled 1`);
  const bar = await page('bar');
  await sleep(1_000);
  await shoot('eyes');
  // The first time it listens, Android gets what it needs to do so by itself.
  console.log('speech:', (await bar.ask('listen')) ?? 'there');
  await sleep(6_000);
  await bar.ask('unlisten');

  const opened = await want(bar, 'open settings');
  check('opens an app without any AI', opened.mode === 'done' && /settings/.test(await front()), opened);
  check('without asking the AI', asked.length === 0, asked.length);
  await shoot('opened');
  const scrolled = await want(bar, 'scroll down');
  check('scrolls', scrolled.mode === 'done', scrolled);

  // Straight to Android, to see what it says and how long that takes
  const time = async <T>(what: string, job: () => Promise<T>) => {
    const all: number[] = [];
    let result: T | undefined;
    for (let i = 0; i < 5; i++) {
      const from = performance.now();
      result = await job();
      all.push(performance.now() - from);
      await sleep(400);
    }
    console.log(`TIME ${what}: ${Math.round(all.sort((a, b) => a - b)[2] ?? 0)} ms`);
    return result as T;
  };
  const list = await time('list', () => bar.ask<{ app: string; things: { kind: string; text?: string }[] }>('look'));
  await Bun.write('shots/phone-list.json', JSON.stringify(list));
  check('lists what is there', list.app === 'Settings' && list.things.length > 10, list.app);
  const picture = await time('picture', () => bar.ask<{ width: number; height: number; w: number; data: string }>('picture'));
  check('takes a picture', picture.width > 300 && Math.max(picture.width, picture.height) <= 1280 && picture.data.length > 5_000, [picture.width, picture.height]);
  await Bun.write('shots/phone-seen.jpg', Buffer.from(picture.data, 'base64'));

  await want(bar, 'go home');
  check('goes home', !/settings|argoai/.test(await front()), await front());
  await sleep(1_500);
  await shoot('home');

  const found = await want(bar, 'search the settings for battery and tell me what is there');
  check('does a task with the AI: opens, presses, types', found.mode === 'done' && /found/.test(found.text), found);
  check('what was typed is really there', /battery/i.test(JSON.stringify(await bar.ask('look'))));
  await sleep(1_000);
  await shoot('typed');

  const about = await want(bar, 'text Ada hello', ['confirm', 'done', 'failed']);
  check('asks before it sends', about.mode === 'confirm' && /Send "Hello" to Ada\?/.test(about.text), about);
  await sleep(1_500);
  await shoot('asks');
  await fits(bar, 'a question');
  const before = await front();
  await bar.click('.no');
  await until('it leaves that', async () => ['done', 'failed'].includes(await bar.mode()));
  check('a no is a no', (await front()) === before, await front());

  await bar.click('.close');
  await home.ask('save', { text: JSON.stringify({ ...settings, care: 'none' }) });
  await sleep(500);
  const sent = await want(bar, 'text Ada hello', ['confirm', 'done', 'failed']);
  check('asks nothing when the person wants that', sent.mode === 'done' && /Sent to Ada/.test(sent.text), sent);
  await bar.click('.close');
  await sleep(800);
  await putAway(bar);
  await sayIt(bar);
}

/** What is really on the screen in a part of the bar where nothing is written: white is the bar. */
const white = async (rest: boolean) => {
  const { right, bottom } = await room();
  const run = Bun.spawn(['adb', 'exec-out', 'screencap'], { stdout: 'pipe' });
  const shot = Buffer.from(await new Response(run.stdout).arrayBuffer());
  const [x, y] = rest ? [right - 8, bottom - 90] : [right - 540, bottom - 42];
  const at = 16 + (y * shot.readUInt32LE(0) + x) * 4;
  return shot.length > at + 2 && shot[at]! > 245 && shot[at + 1]! > 245 && shot[at + 2]! > 245;
};
const seen = async (rest: boolean) => {
  const from = performance.now();
  while (performance.now() - from < 6_000) {
    if (await white(rest)) return Math.round(performance.now() - from);
    console.log(`not seen yet after ${Math.round(performance.now() - from)} ms`);
  }
  return null;
};

/** One touch has to be enough, whatever Dive is doing. */
async function putAway(bar: Page) {
  const tap = async (at: string) => {
    const { right, bottom } = await room();
    const { x, y } = (await bar.run(`(() => { const { left, top, width, height } = document.querySelector('${at}').getBoundingClientRect(); return { x: (innerWidth - left - width / 2) * devicePixelRatio, y: (innerHeight - top - height / 2) * devicePixelRatio }; })()`)) as { x: number; y: number };
    await shell(`input tap ${Math.round(right - x)} ${Math.round(bottom - y)}`);
  };
  await sleep(1_000);
  check('the eyes can be seen', (await seen(true)) !== null);
  await tap('.face');
  const shown = await seen(false);
  await shoot('open');
  check('the bar can be seen', shown !== null);
  await tap('.close');
  const gone = await seen(true);
  await shoot('closed');
  check('the eyes can be seen again', gone !== null);
  console.log(`TIME until it is seen: open ${shown} ms, closed ${gone} ms`);
  const becomes = (rest: boolean) => until(rest ? 'it is away' : 'it is there', async () => ((await bar.mode()) === 'rest') === rest, 1_500).then(() => true, () => false);
  for (const at of ['.face', '.close']) {
    let good = 0;
    for (let i = 0; i < 5; i++) {
      await tap('.face');
      if (!(await becomes(false))) {
        console.log('a touch on the eyes was missed', JSON.stringify(await room()));
        continue;
      }
      // A finger aims at what has come to rest.
      await sleep(350 + i * 100);
      await tap(at);
      if (await becomes(true)) good++;
      else await bar.click('.close');
      await sleep(400);
    }
    check(`one touch on ${at} puts it away`, good === 5, `${good} of 5`);
  }
  // Away again before the microphone was open, and back at once
  for (let i = 0; i < 4; i++) {
    await bar.click('.face');
    await sleep(60);
    await bar.click(i % 2 ? '.close' : '.face');
    await sleep(60);
  }
  await bar.click('.face');
  check('it listens after a change of mind', await until('it listens', async () => (await bar.run(`document.querySelector('textarea').placeholder`)) === 'Listening', 10_000).then(() => true, () => false), await bar.mode());
  await bar.click('.close');
  await bar.run(`window.fromAndroid({ event: 'ask', value: 'take your time' })`);
  await until('it works', async () => (await bar.mode()) === 'working');
  await seen(false);
  await shoot('works');
  await tap('.close');
  check('one touch ends the work', await becomes(true), await bar.mode());
  await sleep(SLOW_MS);
  check('and it stays away', (await bar.mode()) === 'rest', await bar.mode());
}

/** Brings a higher version onto the phone the way the app itself does. */
async function updateItself() {
  const version = async () => /versionName=(\S+)/.exec(await shell(`dumpsys package ${APP}`))?.[1];
  const old = await version();
  await shell(`settings put secure enabled_accessibility_services ${APP}/${APP}.Hands && settings put secure accessibility_enabled 1`);
  await shell('input keyevent HOME');
  const bar = await page('bar');
  await sleep(1_500);
  const url = `http://127.0.0.1:${AI}/newer.apk`;
  const refused = await bar.ask('update', { url, asked: false }).then(() => '', (error: Error) => error.message);
  check('it installs nothing before the person lets it', refused === 'blocked' && (await version()) === old, refused);
  await shell(`appops set ${APP} REQUEST_INSTALL_PACKAGES allow`);
  await sleep(1_000);
  const from = performance.now();
  await (await page('bar')).run(`android.call(5e8, 'update', ${JSON.stringify(JSON.stringify({ url, asked: false }))})`);
  await until('the new version is there', async () => (await version()) !== old, 40_000);
  console.log(`TIME update: ${Math.round(performance.now() - from)} ms, from ${old} to ${await version()}`);
  const after = await until('the eyes are back', async () => (await page('bar')).mode(), 30_000);
  check('it updates itself and is back without anyone touching the phone', after === 'rest', after);
  check('and they can be seen', (await seen(true)) !== null);
  await shoot('updated');
}

/** Where the bar's window is. */
async function room() {
  const [left = 0, top = 0, right = 0, bottom = 0] = /Argo Dive, frame=\[Rect\((\d+), (\d+) - (\d+), (\d+)\)\]/.exec(await shell('dumpsys window windows'))?.slice(1).map(Number) ?? [];
  if (right === 0) throw new Error('The bar is not on the screen.');
  return { left, top, right, bottom };
}
/** Nothing of the bar may be cut off. */
async function fits(bar: Page, what: string) {
  const { left, top, right, bottom } = await room();
  const head = (await bar.run(`(() => { const { left, top, right, bottom } = document.querySelector('.head').getBoundingClientRect(); return { w: (Math.min(right, innerWidth) - Math.max(left, 0)) * devicePixelRatio, h: (Math.min(bottom, innerHeight) - Math.max(top, 0)) * devicePixelRatio }; })()`)) as { w: number; h: number };
  check(`there is room for ${what}`, right - left >= head.w && bottom - top >= head.h, [left, top, right, bottom, head]);
}

/** Presses the eyes with a finger while another app is in front, and says something out loud. */
async function sayIt(bar: Page) {
  await shell('input keyevent HOME');
  await sleep(1_500);
  await shoot('eyes-again');
  await fits(bar, 'the eyes');
  await bar.run(`(() => { const usual = window.fromAndroid; window.heard = []; window.loudest = 0; window.fromAndroid = (news) => { if (news.event === 'level') loudest = Math.max(loudest, news.value); else if (news.event) heard.push(news); usual(news); }; })()`);
  const { left, top, right, bottom } = await room();
  await shell(`input tap ${Math.round((left + right) / 2)} ${Math.round((top + bottom) / 2)}`);
  await until('a finger on the eyes makes it listen', async () => !['rest', undefined].includes(await bar.mode()));
  await until('it says that it is listening', async () => (await bar.run(`document.querySelector('textarea').placeholder`)) === 'Listening');
  let done = false;
  for (let i = 0; i < 3 && !done; i++) {
    if (i > 0) await sleep(1_500);
    await speak('open settings');
    done = await until('what was said happens', async () => /settings/.test(await front()), 8_000).then(() => true, () => false);
  }
  await shoot('heard');
  check('does what was said out loud', done, await bar.run('({ heard, loudest })'));
}

/** Puts a voice into the microphone of the virtual phone, through the door its maker left for that. */
async function speak(words: string) {
  await Bun.spawn(['pico2wave', '-l', 'en-US', '-w', 'said.wav', words]).exited;
  const wav = Buffer.from(await Bun.file('said.wav').arrayBuffer());
  // The virtual microphone works at this rate.
  const rate = 44_100;
  const [given, points] = [wav.readUInt32LE(24), (wav.length - 44) >> 1];
  const point = (i: number) => (i < points ? wav.readInt16LE(44 + i * 2) : 0);
  const voice = Buffer.alloc(Math.floor((points / given) * rate) * 2);
  for (let i = 0; i < voice.length / 2; i++) {
    const at = (i * given) / rate;
    const [before, part] = [Math.floor(at), at % 1];
    voice.writeInt16LE(Math.round(point(before) * (1 - part) + point(before + 1) * part), i * 2);
  }
  console.log(`said "${words}": ${(points / given).toFixed(1)} s`);
  // Some silence before and after it, as there always is.
  const sound = Buffer.concat([Buffer.alloc(rate), voice, Buffer.alloc(rate * 4)]);
  const number = (value: number) => {
    const bytes: number[] = [];
    for (; value > 127; value = Math.floor(value / 128)) bytes.push((value % 128) | 128);
    return Buffer.from([...bytes, value]);
  };
  const field = (tag: number, bytes: Buffer) => Buffer.concat([Buffer.from([(tag << 3) | 2]), number(bytes.length), bytes]);
  // Its rate, one channel, and 16 bits for each point.
  const format = field(1, Buffer.concat([Buffer.from([0x08]), number(rate), Buffer.from([0x18, 1])]));
  const line = connect('http://127.0.0.1:8556');
  const stream = line.request({ ':method': 'POST', ':path': '/android.emulation.control.EmulatorController/injectAudio', 'content-type': 'application/grpc', te: 'trailers' });
  const over = new Promise<void>((resolve) => {
    stream.on('trailers', (end) => end['grpc-status'] !== '0' && console.log('microphone:', end['grpc-status'], end['grpc-message']));
    stream.on('response', (begin) => begin['grpc-status'] && console.log('microphone:', begin['grpc-status'], begin['grpc-message']));
    stream.on('error', (error) => (console.log('microphone:', error.message), resolve()));
    stream.on('close', resolve);
  });
  stream.resume();
  const part = Math.round(rate * 0.03) * 2;
  const from = performance.now();
  for (let i = 0; i * part < sound.length && !stream.destroyed; i++) {
    const packet = Buffer.concat([format, field(3, sound.subarray(i * part, (i + 1) * part))]);
    const head = Buffer.alloc(5);
    head.writeUInt32BE(packet.length, 1);
    stream.write(Buffer.concat([head, packet]));
    await sleep(Math.max(0, from + (i + 1) * 30 - performance.now()));
  }
  // What it has not played yet is lost when this ends.
  await Promise.race([over, sleep(1_000)]);
  stream.end();
  await Promise.race([over, sleep(3_000)]);
  line.close();
}

async function useTheComputer() {
  const heard: ToComputer[] = [];
  let now = REST;
  let phones: Phones | undefined;
  const session = new Session(
    async (_, hooks) => {
      hooks.event?.({ type: 'step', saying: 'Opening Mail', actions: [], thinkMs: 0 });
      await sleep(1_500);
      return { ok: true, text: (await hooks.confirm('Send the email to Ada')) ? 'It is on its way.' : 'I left it.', steps: 1 };
    },
    (state) => {
      now = state;
      phones?.send({ type: 'state', state });
    },
  );
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const open = await letPhonesIn({ secret, port: LINK, name: 'Study' }, {
    change: () => phones?.send({ type: 'state', state: now }),
    message(message) {
      heard.push(message);
      if (message.type === 'submit') session.submit(message.text);
      if (message.type === 'confirm' && message.about === now.text) session.confirm(message.yes);
    },
  });
  phones = open;
  // A virtual phone knows the machine it runs on by this number.
  const code = toCode({ at: [`10.0.2.2:${open.port}`], secret });
  await startApp();
  await (await page('home')).ask('save', { text: JSON.stringify({ computer: code }) });
  // What is kept has to be there again after the app was stopped.
  await shell(`am force-stop ${APP}`);
  await startApp();
  const home = await page('home');
  await until('the phone finds the computer', async () => open.connected === 1);
  await until('the page says so', async () => (await home.run(`document.querySelector('.home').dataset.link`)) === 'near');
  await sleep(500);
  await shoot('computer');
  await home.run(`(() => { const field = document.querySelector('textarea'); field.value = 'email Ada that I am late'; field.dispatchEvent(new Event('input')); document.querySelector('.send').click(); })()`);
  await until('the computer asks through the phone', async () => (await home.mode()) === 'confirm');
  await sleep(1_500);
  await shoot('computer-asks');
  await home.click('.yes');
  await until('the computer has done it', async () => (await home.mode()) === 'done');
  check('the computer was told what was said and agreed', JSON.stringify(heard.filter(({ type }) => type !== 'look')) === JSON.stringify([{ type: 'submit', text: 'email Ada that I am late' }, { type: 'confirm', yes: true, about: 'Send the email to Ada?' }]), heard);
  await sleep(1_500);
  await shoot('computer-done');
  open.close();
  await until('the phone notices that the computer has gone', async () => (await home.run(`document.querySelector('.home').dataset.link`)) === 'far');
}

await adb('install', '-r', '-g', process.argv[2] ?? 'android/app/build/outputs/apk/debug/app-debug.apk');
// A slow machine's own home screen can stop answering, and the notice about it would cover everything.
await shell('settings put global hide_error_dialogs 1');
await adb('reverse', `tcp:${AI}`, `tcp:${AI}`);
await startApp();
for (const [name, part] of [['phone', useThePhone], ['computer', useTheComputer], ['update', updateItself]] as const) {
  try {
    await part();
  } catch (error) {
    check(name, false, (error as Error).message);
    await shoot(`${name}-wrong`).catch(() => {});
  }
}
await Bun.write('shots/phone-log.txt', await adb('logcat', '-d'));
void ai.stop(true);
console.log(process.exitCode ? 'FAILED' : 'PASSED');
process.exit();
