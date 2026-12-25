/** Uses a real text editor on this computer through the real driver. The moves are fixed, so no model is needed. */
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { resultText, startDriver } from '../src/driver.ts';
import type { Driver } from '../src/driver.ts';
import { keeping, SAVED } from '../src/folders.ts';
import { hands } from '../src/hands.ts';
import { ensureDriver } from '../src/install.ts';
import { Screen } from '../src/screen.ts';
import type { Look } from '../src/screen.ts';

const home = process.env.DIVE_HOME ?? (await mkdtemp(join(tmpdir(), 'dive-')));
const mac = process.platform === 'darwin';
const editor = process.platform === 'win32' ? 'notepad' : mac ? 'TextEdit' : 'mousepad';
/** How each system lists the place to write in. */
const AREA = /\[(\d+)\] (?:document|edit|text|axtextarea)\b/i;
const timed = async <T>(what: string, work: () => Promise<T>): Promise<T> => {
  const from = performance.now();
  const value = await work();
  console.log(`${what}: ${Math.round(performance.now() - from)}ms`);
  return value;
};
const describe = (look: Look) =>
  `${look.window?.app} "${look.window?.title}", picture ${look.picture ? `${look.picture.width}x${look.picture.height}, ${Math.round(look.picture.data.length / 1365)}KB` : 'none'}\n${look.tree.slice(0, 2500)}`;

const real = await startDriver(
  process.env.DIVE_DRIVER ?? (await timed('download', () => ensureDriver(home))),
  join(home, 'driver-data'),
);
// Shows what each driver call took and said.
const driver: Driver = {
  ...real,
  async call(tool, args, signal) {
    const from = performance.now();
    const result = await real.call(tool, args, signal);
    const mode = args?.delivery_mode ? ` ${args.delivery_mode}` : '';
    console.log(`  > ${tool}${mode} ${Math.round(performance.now() - from)}ms ${tool === 'run_steps' || result.isError ? JSON.stringify(result.structuredContent?.steps ?? resultText(result)).slice(0, 700) : ''}`);
    return result;
  },
};
let failed = '';
try {
  const screen = new Screen(driver, undefined, { ...keeping(), hands });
  if (mac) console.log('permissions', JSON.stringify((await real.call('check_permissions')).structuredContent));
  console.log('windows', (await screen.windows()).map((w) => `${w.title} (${w.app})`));
  await timed('first look', () => screen.look());
  let { report, look } = await timed('open', () => screen.act([{ do: 'open', name: editor }]));
  console.log(report, describe(look));
  const field = AREA.exec(look.tree)?.[1];
  if (!field) throw new Error('No text area found.');
  ({ report, look } = await timed('type', () =>
    screen.act([{ do: 'type', n: Number(field), text: 'Argo Dive was here' }]),
  ));
  // The picture is only taken when it is asked for.
  await timed('picture', () => screen.see());
  console.log(report, describe(look));
  const written = look;
  if (process.platform === 'win32') {
    // Notepad's menus open outside its window, so this goes through the whole screen.
    await timed('whole screen', () => screen.act([{ do: 'screen' }]));
    ({ report, look } = await timed('open menu', () => screen.act([{ do: 'keys', keys: 'alt+e' }])));
    console.log(report, `whole=${look.whole}`, `${look.picture?.width}x${look.picture?.height}`);
    if (look.picture) await Bun.write('whole-screen.png', Buffer.from(look.picture.data, 'base64'));
    ({ report } = await timed('menu key', () => screen.act([{ do: 'keys', keys: 'a' }, { do: 'type', text: 'Typed over it' }])));
    console.log(report);
    ({ report, look } = await timed('back', () => screen.act([{ do: 'window', title: 'Notepad' }])));
  } else {
    ({ report, look } = await timed('menu', () =>
      screen.act([{ do: 'menu', path: ['Edit', 'Select All'] }, { do: 'type', text: 'Typed over it, and every letter of it arrives, 1234567890' }]),
    ));
  }
  console.log(report, describe(look));
  if (!look.tree.includes('Typed over it') || look.tree.includes('was here')) failed = 'The menu did not select the text.';
  if (process.platform === 'win32') {
    // Notepad takes neither a direct text change nor quiet shortcuts.
    const area = () => Number(AREA.exec(look.tree)?.[1]);
    ({ report, look } = await timed('replace', () => screen.act([{ do: 'set', n: area(), text: 'Replaced once' }])));
    console.log(report, describe(look));
    if (!look.tree.includes('Replaced once') || look.tree.includes('Typed over')) failed ||= 'The text was not replaced.';
    ({ report, look } = await timed('shortcut', () => screen.act([{ do: 'click', n: area() }, { do: 'keys', keys: 'ctrl+a' }, { do: 'type', text: 'Replaced twice' }])));
    console.log(report, describe(look));
    if (!look.tree.includes('Replaced twice') || look.tree.includes('once')) failed ||= 'The shortcut did not work.';
  }
  // A new document gets its place in one go, whatever the save window looks like here.
  const name = `Argo Dive ${Date.now()}.${mac ? 'rtf' : 'txt'}`;
  const file = join(homedir(), 'Desktop', name);
  await mkdir(join(homedir(), 'Desktop'), { recursive: true });
  ({ report, look } = await timed('save', () => screen.act([{ do: 'save', path: `~/Desktop/${name}` }])));
  console.log(report, describe(look));
  if (mac) console.log('windows after saving', JSON.stringify((await real.call('list_windows')).structuredContent?.windows));
  if (!look.window?.title.includes('Argo Dive')) failed ||= 'After saving, the document was not the window in use.';
  const kept = await readFile(file, 'utf8').catch(() => '');
  if (report !== SAVED || !kept.includes(process.platform === 'win32' ? 'Replaced twice' : 'Typed over it, and every letter of it arrives, 1234567890')) {
    failed ||= `The document was not saved: ${report} ${kept.slice(0, 80)}`;
    await screen.act([{ do: 'keys', keys: 'escape' }]);
  }
  await rm(file, { force: true });
  {
    const site = Bun.serve({ port: 0, fetch: () => new Response('<title>Dive test page</title><h1>A page made for Dive</h1><p><label>Full name <input></label><p><label>Email <input></label><p><label><input type=checkbox> Newsletter</label>', { headers: { 'content-type': 'text/html' } }) });
    ({ report, look } = await timed('browser', () => screen.act([{ do: 'open', name: `http://127.0.0.1:${site.port}/` }])));
    console.log(report, describe(look));
    console.log(JSON.stringify((await real.call('list_windows')).structuredContent?.windows, null, 1));
    if (!look.tree.includes('A page made for Dive')) failed ||= 'The web page was not the window in use.';
    const at = (what: RegExp) => Number(look.tree.split('\n').find((row) => what.test(row))?.match(/\[(\d+)\]/)?.[1]);
    const [name, email, tick] = [/(?:edit|entry|axtextfield).*full name/i, /(?:edit|entry|axtextfield).*email/i, /check ?box.*newsletter/i].map(at);
    if (name && email && tick) {
      ({ report, look } = await timed('form', () => screen.act([{ do: 'set', n: name, text: 'Ada Lovelace' }, { do: 'set', n: email, text: 'ada@example.com' }, { do: 'click', n: tick }])));
      console.log(report, describe(look));
      if (!look.tree.includes('Ada Lovelace') || !look.tree.includes('ada@example.com')) failed ||= 'The form was not filled in.';
    } else failed ||= 'The form was not listed.';
    await site.stop(true);
  }
  look = written;
  if (!look.picture) failed = 'There was no picture of the window.';
  // Notepad does not list its text, but marks its title once there is some.
  if (!look.tree.includes('Argo Dive was here') && !look.window?.title.startsWith('*')) failed = 'The typed text did not show up.';
} catch (error) {
  failed = error instanceof Error ? error.message : String(error);
} finally {
  driver.close();
}
console.log(failed ? `FAILED: ${failed}` : 'PASSED');
process.exit(failed ? 1 : 0);
