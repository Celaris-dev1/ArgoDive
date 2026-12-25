/** What the phone remembers between uses. Android keeps all of it encrypted. */
import { GATEWAY, PAGE, thinking } from '../app/think.ts';
import type { AI, Care } from '../app/state.ts';
import { native, on, send, tell } from './native.ts';

export interface Kept {
  ai: AI;
  care: Care;
  speak: boolean;
  invite: string;
  key: string;
  /** The code of the computer it belongs to. */
  computer: string;
  /** What that computer calls itself. */
  name: string;
}
const FIRST: Kept = { ai: { from: 'none' }, care: 'risky', speak: false, invite: '', key: '', computer: '', name: 'Your computer' };

export async function keeper(changed: () => void = () => {}) {
  const kept = { ...FIRST };
  const load = async () => Object.assign(kept, JSON.parse((await native<string>('load')) || '{}') as Partial<Kept>);
  await load();
  // The other page of the app may have changed something.
  on('changed', () => void load().then(changed));
  const save = (change: Partial<Kept>) => {
    Object.assign(kept, change);
    return native('save', { text: JSON.stringify(kept) });
  };
  const mind = thinking({
    gateway: GATEWAY,
    send,
    kept,
    ai: () => kept.ai,
    choose: (ai) => void save({ ai }),
    keep: (name, value) => save({ [name]: value }),
    getCode: () => tell('browse', { url: PAGE }),
  });
  return { kept, save, mind };
}
