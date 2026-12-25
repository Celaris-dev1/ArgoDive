import { describe, expect, jest, test } from 'bun:test';
import { IDLE_MS, Session } from '../app/session.ts';
import { NoAI } from '../src/model.ts';
import type { Run } from '../app/session.ts';
import type { BarState } from '../app/state.ts';

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

function talk(run: Run) {
  const seen: BarState[] = [];
  const session = new Session(run, (state) => seen.push(state));
  return { session, now: () => seen.at(-1) as BarState, seen };
}
const say = (session: Session, words: string) => {
  session.mic(true);
  session.heard(words);
  session.submit('');
};

describe('session', () => {
  test('runs what was said and shows the result', async () => {
    const { session, now } = talk(async (task) => ({ ok: true, text: `Did: ${task}`, steps: 1 }));
    session.open(true);
    expect(now()).toMatchObject({ mode: 'ready', mic: true });
    say(session, 'open my email');
    expect(now()).toMatchObject({ mode: 'working', mic: false });
    await tick();
    expect(now()).toMatchObject({ mode: 'done', text: 'Did: open my email' });
  });

  test('remembers the last requests, and forgets them after a long break', async () => {
    const past: unknown[] = [];
    const { session } = talk(async (task, hooks, _, before) => {
      past.push(before);
      hooks.event?.({ type: 'step', saying: 'Writing', actions: [], thinkMs: 0 });
      return { ok: true, text: `Did: ${task}`, steps: 1 };
    });
    const clock = jest.spyOn(Date, 'now');
    session.submit('write a note');
    await tick();
    session.submit('make it shorter');
    await tick();
    clock.mockReturnValue(performance.timeOrigin + performance.now() + 60 * 60_000);
    session.submit('open my email');
    await tick();
    clock.mockRestore();
    expect(past).toEqual([[], [{ asked: 'write a note', did: 'Writing', answer: 'Did: write a note' }], []]);
  });

  test('Esc puts a correction away first, then stops the work', async () => {
    let stopped = false;
    const { session, now } = talk(async (_, __, signal) => {
      await new Promise((resolve) => signal.addEventListener('abort', resolve));
      stopped = true;
      return { ok: true, text: '', steps: 1 };
    });
    session.submit('book a table');
    session.open(true);
    session.escape();
    expect(now()).toMatchObject({ mode: 'working', input: false });
    session.escape();
    await tick();
    expect(stopped).toBe(true);
  });

  test('takes a spoken yes, and treats an unclear answer as a no that Dive still hears', async () => {
    const answers: unknown[] = [];
    const { session, now } = talk(async (_, hooks) => {
      answers.push(await hooks.confirm('Send the email.'));
      answers.push(await hooks.confirm('Send another'), hooks.notes?.());
      return { ok: true, text: '', steps: 1 };
    });
    say(session, 'write to Adam');
    await tick();
    expect(now()).toMatchObject({ mode: 'confirm', text: 'Send the email?', mic: true });
    say(session, 'Yes, go ahead.');
    await tick();
    say(session, 'make it shorter first');
    await tick();
    expect(answers).toEqual([true, false, ['make it shorter first']]);
  });

  test('passes on what is added during work', async () => {
    let finish = () => {};
    let heard: string[] | undefined;
    const { session } = talk(async (_, hooks) => {
      await new Promise<void>((resolve) => (finish = resolve));
      heard = hooks.notes?.();
      return { ok: true, text: '', steps: 1 };
    });
    session.submit('book the cheaper one');
    say(session, 'no, the morning one');
    finish();
    await tick();
    expect(heard).toEqual(['no, the morning one']);
  });

  test('holds the work while the person is still talking', async () => {
    let went = false;
    const { session } = talk(async (_, hooks) => {
      await tick();
      await hooks.quiet?.();
      went = true;
      return { ok: true, text: '', steps: 1 };
    });
    session.submit('close the window');
    session.open(true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(went).toBe(false);
    say(session, 'keep the other one');
    await tick();
    expect(went).toBe(true);
  });

  test('stops on the word stop, even while a question is open', async () => {
    const { session, now } = talk(async (_, hooks) => {
      await hooks.question('Which one?');
      return { ok: true, text: 'should not get here', steps: 1 };
    });
    session.submit('do something');
    await tick();
    say(session, 'Stop.');
    await tick();
    expect(now()).toMatchObject({ mode: 'done', text: 'Stopped' });
  });

  test('waits while the person has the mouse, and points at what a yes would press', async () => {
    const pointed: unknown[] = [];
    let went = false;
    const seen: BarState[] = [];
    const session = new Session(
      async (_, hooks) => {
        await tick();
        await hooks.quiet?.();
        went = true;
        await hooks.confirm('Send it', { do: 'click', n: 4 });
        return { ok: true, text: '', steps: 1 };
      },
      (state) => seen.push(state),
      (action) => pointed.push(action),
    );
    session.submit('send the note');
    session.hold(true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect([went, seen.at(-1)?.held]).toEqual([false, true]);
    session.hold(false);
    await tick();
    expect(went).toBe(true);
    expect(pointed).toEqual([{ do: 'click', n: 4 }]);
  });

  test('tries the same request again, and goes back to typing when nothing can be heard', async () => {
    const tasks: string[] = [];
    const { session, now } = talk(async (task) => {
      tasks.push(task);
      return { ok: false, text: 'The page did not load.', steps: 1 };
    });
    session.open(true);
    session.deaf('blocked');
    expect(now()).toMatchObject({ mode: 'ready', mic: false, input: true, deaf: 'blocked' });
    session.submit('open the news');
    await tick();
    expect(now()).toMatchObject({ mode: 'failed', deaf: undefined });
    session.again();
    await tick();
    expect(tasks).toEqual(['open the news', 'open the news']);
  });

  test('leaves the screen when it is not used, and comes back when called', () => {
    jest.useFakeTimers();
    try {
      const { session, now } = talk(async () => ({ ok: true, text: '', steps: 1 }));
      session.close();
      session.reading(true);
      jest.advanceTimersByTime(IDLE_MS);
      expect(now().away).toBe(false);
      session.reading(false);
      jest.advanceTimersByTime(IDLE_MS - 1);
      expect(now().away).toBe(false);
      jest.advanceTimersByTime(1);
      expect(now()).toMatchObject({ mode: 'rest', away: true });
      session.open(true);
      expect(now()).toMatchObject({ mode: 'ready', away: false, mic: true });
      // Called but not spoken to: the microphone does not stay on.
      jest.advanceTimersByTime(IDLE_MS);
      expect(now()).toMatchObject({ mode: 'rest', mic: false });
    } finally {
      jest.useRealTimers();
    }
  });

  test('keeps listening during work when asked to, and waits only while something is being said', async () => {
    const seen: BarState[] = [];
    const steps: string[] = [];
    const session = new Session(
      async (_, hooks, signal) => {
        for (const step of ['one', 'two']) {
          await tick();
          await hooks.quiet?.();
          signal.throwIfAborted();
          steps.push(step);
        }
        return { ok: true, text: '', steps: 2 };
      },
      (state) => seen.push(state),
      undefined,
      () => true,
    );
    say(session, 'tidy the desktop');
    expect(seen.at(-1)).toMatchObject({ mode: 'working', mic: true });
    session.heard('st');
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(steps).toEqual([]);
    session.heard('stop');
    session.submit('');
    await tick();
    expect(steps).toEqual([]);
    expect(seen.at(-1)).toMatchObject({ mode: 'done', text: 'Stopped', mic: false });
  });

  test('quitting puts everything away at once, and nothing of it comes back', async () => {
    const past: number[] = [];
    let late: (() => void) | undefined;
    const { session, now, seen } = talk(async (_, hooks, signal, before) => {
      past.push(before.length);
      if (before.length > 0) return { ok: true, text: 'Second', steps: 0 };
      late = () => hooks.event?.({ type: 'step', saying: 'Too late', actions: [], thinkMs: 0 });
      await hooks.confirm('Send it');
      signal.throwIfAborted();
      return { ok: true, text: 'First', steps: 1 };
    });
    say(session, 'send it');
    await tick();
    expect(now().mode).toBe('confirm');
    const shown = seen.length;
    session.quit();
    late?.();
    await tick();
    expect(seen.slice(shown).map(({ mode }) => mode)).toEqual(['rest']);
    session.open(true);
    session.quit();
    expect(now()).toMatchObject({ mode: 'rest', mic: false, input: false });
    // What was asked for is still known.
    say(session, 'and now this');
    await tick();
    expect(now()).toMatchObject({ mode: 'done', text: 'Second' });
    expect(past).toEqual([0, 1]);
  });

  test('after numbers are shown, the next thing said is one of them', async () => {
    const past: unknown[] = [];
    const numbers = [{ n: 1, label: 'button "Save"', at: { x: 0, y: 0, w: 9, h: 9 } }];
    const { session, now } = talk(async (_, __, ___, before) => {
      past.push(before.at(-1)?.numbers);
      return { ok: true, text: 'Say a number.', steps: 0, numbers };
    });
    say(session, 'show numbers');
    await tick();
    expect(now()).toMatchObject({ mode: 'ready', mic: true, numbers: true });
    say(session, 'one');
    await tick();
    expect(past).toEqual([undefined, numbers]);
  });

  test('says how to put it right when there is no AI, and brings back what was asked', async () => {
    const { session, now } = talk(async () => {
      throw new NoAI('I need an AI for that.');
    });
    session.submit('write a poem');
    await tick();
    expect(now()).toMatchObject({ mode: 'failed', fix: 'ai' });
    session.open(false);
    expect(now()).toMatchObject({ fix: undefined, recent: ['write a poem'] });
  });
});
