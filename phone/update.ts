/** Keeps the app on the phone up to date from Dive's public releases. */
import { NEWEST, newer } from '../src/release.ts';
import type { Release } from '../src/release.ts';
import { native, send } from './native.ts';

const FILE = 'Argo-Dive.apk';
const LOOK_EVERY_MS = 6 * 3_600_000;

export interface Newer {
  version: string;
  url: string;
}

/** The newer version that is out, if there is one for phones. */
export async function lookForNewer(): Promise<Newer | undefined> {
  const answer = await send(NEWEST, { headers: { accept: 'application/vnd.github+json' } });
  if (!answer.ok) return undefined;
  const found = newer((await answer.json()) as Release[], await native<string>('version'));
  const url = found?.assets?.find(({ name }) => name === FILE)?.browser_download_url;
  return found && url ? { version: String(found.tag_name).slice(1), url } : undefined;
}

export const update = ({ url }: Newer, asked: boolean) => native('update', { url, asked });

/** Brings new versions by itself while nobody uses Dive, once the person has let it. */
export function keepUpdated() {
  const look = () => void lookForNewer().then((found) => found && update(found, false)).catch(() => {});
  look();
  setInterval(look, LOOK_EVERY_MS);
}
