import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Driver } from '../src/driver.ts';
import { dive } from '../src/engine.ts';
import { makeFolder, rightPath } from '../src/folders.ts';
import type { Places } from '../src/folders.ts';
import { instant } from '../src/instant.ts';
import { judge, unsaves } from '../src/safety.ts';
import { Screen } from '../src/screen.ts';
import { fakeComputer } from './fakes.ts';

let home = '';
let places: Places;
beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'dive-folders-'));
  places = { desktop: join(home, 'Desktop'), documents: join(home, 'Documents'), downloads: join(home, 'Downloads') };
  for (const place of Object.values(places)) await mkdir(place);
});
afterAll(() => rm(home, { recursive: true, force: true }));

test('folders are made only in the places the person keeps things, and nothing is replaced', async () => {
  await makeFolder('Desktop/Trip', places, home);
  await makeFolder('%USERPROFILE%\\Documents\\Bills', places, home);
  await makeFolder(join(places.desktop, 'Trip', 'Photos'), places, home);
  for (const path of ['Desktop/Trip/Photos', 'Documents/Bills']) expect(existsSync(join(home, path))).toBe(true);
  for (const path of ['Desktop/Trip', 'Desktop', 'Desktop/../secret', 'Trip', join(home, 'other'), '~/other', 'Desktop/a:b', 'Desktop/none/here'])
    expect(makeFolder(path, places, home), path).rejects.toThrow();
});

test('a clear request for a folder needs no AI and no window', async () => {
  const path = (words: string) => instant(words, [])?.flatMap(({ actions }) => actions);
  expect(path('Please make a new folder on my desktop called Holiday and work')).toEqual([{ do: 'folder', path: 'Desktop/Holiday and work' }]);
  expect(path('create a folder in Documents named "Bills"')).toEqual([{ do: 'folder', path: 'Documents/Bills' }]);
  expect(path('Make a folder on the desktop called Trip and put my photos in it')).toBeUndefined();
  expect(path('Make a folder called Trip')).toBeUndefined();

  const { driver } = fakeComputer();
  const screen = new Screen(driver, undefined, { makeFolder: (each) => makeFolder(each, places, home) });
  const ask = () => Promise.reject(new Error('The AI was asked.'));
  const outcome = await dive('Make a new folder on the desktop called Dive test', screen, ask, { confirm: async () => true, question: async () => '' });
  expect(outcome).toMatchObject({ ok: true, steps: 0, text: 'Made the folder "Dive test" in Desktop.' });
  expect(existsSync(join(places.desktop, 'Dive test'))).toBe(true);
  expect(judge([{ do: 'folder', path: 'Desktop/Install' }], 'Notes', () => '').kind).toBe('ok');
});

test('a window that was put away comes back before anything is done in it', async () => {
  const { driver, state, ran } = fakeComputer();
  const screen = new Screen(driver);
  await screen.look();
  state.away = true;
  await screen.look();
  const clicked = await screen.act([{ do: 'click', n: 1 }]);
  expect(clicked.report).toContain('put away');
  expect([state.away, ran()]).toEqual([false, 0]);
  state.away = true;
  await screen.look();
  expect((await screen.act([{ do: 'type', text: 'hello' }])).report).toBe('Done.');
  expect(state.value).toBe('hello');
});

test('closing an app by name is done at once, and only counts when its window is gone', async () => {
  const people = { confirm: async () => true, question: async () => '' };
  const ask = () => Promise.reject(new Error('The AI was asked.'));
  const { driver, state } = fakeComputer();
  state.chat = true;
  expect(await dive('Close the chat', new Screen(driver), ask, people)).toMatchObject({ ok: true, steps: 0, text: 'Chat is closed.' });
  expect(state.chat).toBe(false);
  // Not open: the AI looks at what was meant.
  expect(dive('Close the chat', new Screen(driver), ask, people)).rejects.toThrow('The AI was asked.');
  for (const words of ['Close it', 'Close that tab for good', 'Close everything', 'Close the window', 'Close my work']) expect(instant(words, []), words).toBeNull();
});

test('nothing is typed when the window it was meant for is not there', async () => {
  const { driver, state } = fakeComputer();
  const screen = new Screen(driver);
  await screen.look();
  const result = await screen.act([{ do: 'window', title: 'Budget' }, { do: 'type', text: 'hello' }]);
  expect(result.report).toContain('may be closed already');
  expect([result.stuck, state.value]).toEqual([true, '']);
});

test('a guessed folder is put right, and a real one is left alone', () => {
  const at = (place: string) => ({ desktop: '%OneDrive%\\Desktop', documents: '%USERPROFILE%\\Documents', downloads: '%USERPROFILE%\\Downloads' })[place] ?? '';
  const fix = (text: string, real = '') => rightPath(text, at, (path) => path === real);
  expect(fix('C:\\Users\\Dive\\Desktop\\plan.txt')).toBe('%OneDrive%\\Desktop\\plan.txt');
  expect(fix('C:\\Users\\%USERNAME%\\Documents\\a\\b.txt')).toBe('%USERPROFILE%\\Documents\\a\\b.txt');
  expect(fix('%USERPROFILE%\\Desktop\\plan.txt')).toBe('%OneDrive%\\Desktop\\plan.txt');
  expect(fix('C:\\Users\\Mum\\Desktop\\plan.txt', 'C:\\Users\\Mum\\Desktop')).toBe('C:\\Users\\Mum\\Desktop\\plan.txt');
  for (const text of ['Desktop is full', 'C:\\Users\\Dive\\Desktops', 'C:\\Users\\Dive\\Desktop\\a\nb']) expect(fix(text)).toBe(text);
});

test('closing without saving is always asked first', () => {
  const says = (text: string) => () => `Button "${text}"`;
  const box = 'Do you want to save changes to Untitled?';
  for (const text of ["Don't Save", 'Don’t save', 'Do not save', 'Discard']) expect(unsaves([{ do: 'click', n: 1 }], '', says(text)), text).toBe(true);
  expect(unsaves([{ do: 'click', n: 1 }], box, says('No'))).toBe(true);
  expect(unsaves([{ do: 'keys', keys: 'alt+n' }], box, says(''))).toBe(true);
  expect(unsaves([{ do: 'click', n: 1 }], box, says('Save'))).toBe(false);
  expect(unsaves([{ do: 'click', n: 1 }], 'Notes', says('No'))).toBe(false);
});

test('an error box that keeps coming back is noticed, although each one is a new window', async () => {
  let id = 1;
  let error = false;
  const driver: Driver = {
    async call(tool) {
      if (tool === 'list_windows')
        return { structuredContent: { windows: [{ app_name: 'Notes', title: error ? 'Error' : 'Save As', pid: 7, window_id: id, z_index: id, is_on_screen: true, bounds: { x: 0, y: 0, width: 400, height: 300 } }] } };
      if (tool === 'run_steps') {
        error = !error;
        id += 1;
        return { structuredContent: { steps: [{ ok: true }] } };
      }
      if (tool !== 'get_window_state') return {};
      return { structuredContent: { snapshot_id: `s${id}`, tree_markdown: `- [0] button "${error ? 'OK' : 'Save'}"`, elements: [] } };
    },
    close() {},
  };
  let asked = 0;
  const ask = async () => ({ text: '', call: { id: `c${++asked}`, type: 'function' as const, function: { name: 'act', arguments: '{"saying":"Trying","actions":[{"do":"click","n":0}]}' } } });
  const result = await dive('Save it', new Screen(driver), ask, { confirm: async () => true, question: async () => '' });
  expect(result).toMatchObject({ ok: false, text: 'I got stuck, so I stopped.' });
  expect(asked).toBeLessThan(15);
});
