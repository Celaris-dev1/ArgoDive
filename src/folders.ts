/** Where the person keeps their things: said to the model without their name in it, and made real again here. */
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DriverError } from './driver.ts';

export type Places = Record<'desktop' | 'documents' | 'downloads', string>;

const HOME = process.platform === 'win32' ? '%USERPROFILE%' : '~';

/** What Dive needs to know to save, open and make things in the right place. */
export function keeping(places?: Places, home = homedir()) {
  const real = places ?? { desktop: join(home, 'Desktop'), documents: join(home, 'Documents'), downloads: join(home, 'Downloads') };
  const at = (place: keyof Places) => real[place].replace(home, HOME);
  return {
    about: `The person's folders: Desktop is ${at('desktop')}, Documents is ${at('documents')}, Downloads is ${at('downloads')}. To save a new document, use save with its whole path instead of clicking through the save window. To open a file, put the whole path in the file name box, and press enter.`,
    rightPath: (text: string) => rightPath(text, at, existsSync),
    makeFolder: (path: string) => makeFolder(path, real, home),
    whole: (path: string) => wholePath(rightPath(path.trim(), at, existsSync), real, home),
  };
}

/** `~/Desktop/plan.txt`, or `Desktop/plan.txt`, as the computer knows it. */
export function wholePath(path: string, places: Places, home: string): string {
  const [first = '', ...rest] = path.split(/[\\/]+/);
  const start = first.toLowerCase();
  if (/^(?:%userprofile%|~)$/.test(start)) {
    // The desktop may live somewhere else than in the home folder, such as in OneDrive.
    const next = (rest[0] ?? '').toLowerCase();
    return next in places ? join(places[next as keyof Places], ...rest.slice(1)) : join(home, ...rest);
  }
  if (start in places) return join(places[start as keyof Places], ...rest);
  return isAbsolute(path) ? path : join(places.documents, path);
}

/** A path the model guessed, such as `C:\\Users\\Someone\\Desktop\\plan.txt`, put where that folder really is. */
export function rightPath(text: string, at: (place: keyof Places) => string, exists: (path: string) => boolean): string {
  const guess = /^([a-z]:\\users\\[^\\\r\n]+\\(?:onedrive[^\\\r\n]*\\)?|%userprofile%\\)(desktop|documents|downloads)(?=\\|$)/i.exec(text);
  if (!guess || text.includes('\n') || (/^[a-z]:/i.test(text) && exists(guess[0]))) return text;
  return at((guess[2] ?? '').toLowerCase() as keyof Places) + text.slice(guess[0].length);
}

/** What Windows does not allow in a name. */
const BAD_NAME = /[<>:"|?*]|[. ]$/;

/** `path` is whole, or starts with one of the places: `Desktop/Trip`. */
export async function makeFolder(path: string, places: Places, home: string): Promise<string> {
  const parts = path.trim().split(/[\\/]+/);
  const start = (parts[0] ?? '').toLowerCase();
  const root = start in places ? places[start as keyof Places] : /^(?:%userprofile%|~)$/.test(start) ? home : null;
  const target = root ? join(root, ...parts.slice(1)) : resolve(path.trim());
  const place = Object.values(places).find((each) => {
    const inside = relative(each, target);
    return inside !== '' && !isAbsolute(inside) && inside.split(sep)[0] !== '..';
  });
  if (!place || (!root && !isAbsolute(path.trim()))) throw new DriverError('A folder can only be made in Desktop, Documents or Downloads.');
  if (relative(place, target).split(sep).some((name) => BAD_NAME.test(name))) throw new DriverError('That name cannot be used for a folder.');
  try {
    await mkdir(target);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'EEXIST') throw new DriverError('There is already something with that name there. Nothing was changed.');
    if (code === 'ENOENT') throw new DriverError('The folder it should go in does not exist.');
    throw new DriverError('The computer did not allow a folder there.');
  }
  return MADE;
}

export const MADE = 'The folder is made; the computer confirmed it.';
export const SAVED = 'Saved; the computer confirmed the file is there.';
