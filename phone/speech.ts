/** Hearing and speaking, which Android does for its apps. */
import type { Mic } from '../app/mic.ts';
import type { Voice } from '../app/voice.ts';
import type { BarState } from '../app/state.ts';
import { native, on, tell } from './native.ts';

export interface Ears {
  open(sound: unknown, level: (level: number) => void): Promise<Mic>;
}
/** `words` gets everything heard so far, `over` comes after a pause. */
export function ears(hear: { words(words: string): void; over(): void; deaf(why: BarState['deaf']): void }): Ears {
  let level: ((level: number) => void) | undefined;
  /** Not every phone says that it is ready, but then it says how loud it is. */
  let ready = () => {};
  for (const sign of ['ready', 'level', 'words']) on(sign, () => ready());
  on<string>('words', hear.words);
  on('over', hear.over);
  on<number>('level', (now) => level?.(now));
  on<BarState['deaf']>('deaf', hear.deaf);
  return {
    async open(_, onLevel) {
      level = onLevel;
      const opened = new Promise<void>((resolve) => (ready = resolve));
      const why = await native<BarState['deaf'] | null>('listen');
      if (why) throw Object.assign(new Error('Not heard.'), { name: why === 'blocked' ? 'NotAllowedError' : 'NotFoundError' });
      await opened;
      return {
        stop() {
          level = undefined;
          tell('unlisten');
        },
      };
    },
  };
}

export function mouth(): Voice {
  let talking = false;
  on('said', () => {
    talking = false;
  });
  return {
    say(text) {
      talking = true;
      tell('say', { text });
    },
    hush() {
      if (talking) tell('hush');
      talking = false;
    },
    talking: () => talking,
  };
}
