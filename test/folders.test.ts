import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dive } from '../src/engine.ts';
import { makeFolder } from '../src/folders.ts';
import type { Places } from '../src/folders.ts';
import { instant } from '../src/instant.ts';
import { judge } from '../src/safety.ts';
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
