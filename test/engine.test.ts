import { describe, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SAVED } from '../src/folders.ts';
import { dive, headStart, toAction } from '../src/engine.ts';
import type { Driver } from '../src/driver.ts';
import type { Ask, Message } from '../src/model.ts';
import { judge, overwrites, replaces, unsaves } from '../src/safety.ts';
import { Screen } from '../src/screen.ts';
import type { Action } from '../src/screen.ts';
import { fakeComputer } from './fakes.ts';

type Move = [name: string, input: unknown];

function script(...moves: Move[]) {
  const seen: Message[][] = [];
  const ask: Ask = async (messages) => {
    seen.push(messages);
    const [name, input] = moves.shift() ?? ['give_up', { text: 'out of moves' }];
    return { text: '', call: { id: `c${seen.length}`, type: 'function', function: { name, arguments: JSON.stringify(input) } } };
  };
  return { ask, seen };
}
const people = (yes = true) => {
  const asked: string[] = [];
  return {
    asked,
    confirm: async (about: string) => (asked.push(about), yes),
    question: async (text: string) => (asked.push(text), 'ok'),
  };
};
const act = (...actions: unknown[]): Move => ['act', { saying: 'working', actions }];
const yes: Move = ['verdict', { finished: true, missing: '' }];

describe('dive', () => {
  test('acts, checks the screen and finishes', async () => {
    const pc = fakeComputer();
    const model = script(act({ do: 'set', n: 0, text: 'hi' }, { do: 'click', n: 1 }), ['done', { text: 'Saved.' }], yes);
    const outcome = await dive('write hi and save', new Screen(pc.driver), model.ask, people());
    expect(outcome).toEqual({ ok: true, text: 'Saved.', steps: 2, wrote: ['hi'] });
    expect(pc.state).toMatchObject({ value: 'hi', saved: true });
    // The window that opened is the one shown next.
    expect(JSON.stringify(model.seen[1])).toContain('* Saved');
  });

  test('a follow-up is understood from what was asked and answered before', async () => {
    const model = script(act({ do: 'set', n: 0, text: 'hi' }), ['done', { text: 'Shorter now.' }], yes);
    const past = [{ asked: 'write a note to Ada', did: 'Writing the note', answer: 'The note is ready.' }];
    await dive('make it shorter', new Screen(fakeComputer().driver), model.ask, people(), undefined, past);
    expect(model.seen[0]?.slice(1, 4)).toEqual([
      { role: 'user', content: 'write a note to Ada' },
      { role: 'assistant', content: '(Done: Writing the note)\nThe note is ready.' },
      { role: 'user', content: 'make it shorter' },
    ]);
    // The check has to know what "it" is too.
    expect(JSON.stringify(model.seen[2])).toContain('write a note to Ada');
  });

  test('an answer to a question needs no check, but a claim of work always does', async () => {
    const answer: Move = ['done', { text: 'It was 540.', answered: true }];
    const asked = script(answer);
    expect(await dive('what was it?', new Screen(fakeComputer().driver), asked.ask, people())).toEqual({ ok: true, text: 'It was 540.', steps: 1 });
    expect(asked.seen.length).toBe(1);
    const worked = script(act({ do: 'set', n: 0, text: 'hi' }), answer, yes);
    await dive('write hi', new Screen(fakeComputer().driver), worked.ask, people());
    expect(worked.seen.length).toBe(3);
  });

  test('ends with the last action when the screen backs it up, and goes on when it does not', async () => {
    const last: Move = ['act', { saying: 'Writing', actions: [{ do: 'set', n: 0, text: 'hi' }], finish: 'Written.' }];
    const good = script(last, yes);
    expect(await dive('write hi', new Screen(fakeComputer().driver), good.ask, people())).toEqual({ ok: true, text: 'Written.', steps: 1, wrote: ['hi'] });
    const bad = script(last, ['verdict', { finished: false, missing: 'It is not saved.' }], ['give_up', { text: 'x' }]);
    await dive('write hi and save', new Screen(fakeComputer().driver), bad.ask, people());
    expect(JSON.stringify(bad.seen[2])).toContain('Not finished yet: It is not saved.');
  });

  test('switching to the window already in use does not cost another look', async () => {
    const pc = fakeComputer();
    const model = script(act({ do: 'window', title: 'Note' }, { do: 'set', n: 0, text: 'hi' }), ['done', { text: 'x' }], yes);
    expect(await dive('write hi', new Screen(pc.driver), model.ask, people())).toMatchObject({ ok: true, steps: 2 });
    expect(pc.state.value).toBe('hi');
    const alone = script(act({ do: 'window', title: 'Note' }), ['give_up', { text: 'x' }]);
    await dive('go to the note', new Screen(fakeComputer().driver), alone.ask, people());
    expect(JSON.stringify(alone.seen[1])).toContain('already the one in use');
  });

  test("the person's own text is never replaced without a yes, and Dive's own text is", async () => {
    const wipe = act({ do: 'set', n: 0, text: 'new' });
    const run = async (yes: boolean, moves: Move[], wrote?: string[]) => {
      const pc = fakeComputer({ document: true });
      pc.state.value = 'Dear Ada';
      const person = people(yes);
      const model = script(...moves);
      const past = wrote ? [{ asked: 'write', did: '', answer: '', wrote }] : [];
      await dive('write a note', new Screen(pc.driver), model.ask, person, undefined, past);
      return { value: pc.state.value, asked: person.asked, told: JSON.stringify(model.seen[1]) };
    };
    const give: Move = ['give_up', { text: 'x' }];
    const first = await run(true, [wipe, give]);
    expect(first).toMatchObject({ value: 'Dear Ada', asked: [] });
    expect(first.told).toContain('Add below it');
    expect(await run(false, [wipe, wipe, give])).toMatchObject({ value: 'Dear Ada', asked: ['Replace the text that is already there'] });
    expect(await run(true, [wipe, wipe, give])).toMatchObject({ value: 'new' });
    expect(await run(false, [wipe, give], ['Dear Ada'])).toMatchObject({ value: 'new', asked: [] });
    // Added to the person's words, Dive's own do not make the whole document Dive's.
    expect(await run(false, [wipe, give], ['Ada'])).toMatchObject({ value: 'Dear Ada' });
    // What is kept in the new text is not lost, however many lines there are.
    const lines = async (text: string) => {
      const pc = fakeComputer({ document: true });
      pc.state.value = 'Shopping\nThank you, Ada, for everything.';
      const past = [{ asked: '', did: '', answer: '', wrote: ['Thank you, Ada, for everything.'] }];
      await dive('shorter', new Screen(pc.driver), script(act({ do: 'set', n: 0, text }), give).ask, people(false), undefined, past);
      return pc.state.value;
    };
    expect(await lines('Shopping\nThanks, Ada.')).toBe('Shopping\nThanks, Ada.');
    expect(await lines('Thanks, Ada.')).toStartWith('Shopping');
    const all = act({ do: 'keys', keys: 'ctrl+a' }, { do: 'type', text: 'new' });
    expect(await run(true, [all, give])).toMatchObject({ value: 'Dear Ada' });
  });

  test('a clear request is done without the AI, and the rules still hold', async () => {
    const run = async (task: string, yes = true, ...moves: Move[]) => {
      const pc = fakeComputer();
      const person = people(yes);
      const model = script(...moves);
      const outcome = await dive(task, new Screen(pc.driver), model.ask, person);
      return { outcome, saved: pc.state.saved, asked: person.asked, seen: model.seen };
    };
    const quick = await run('Click save');
    expect(quick).toMatchObject({ outcome: { ok: true, text: 'Clicked.', steps: 0 }, saved: true });
    expect(quick.seen.length).toBe(0);
    // Sending is never instant: the AI takes over and the person is asked.
    const send = await run('Click send', false, act({ do: 'click', n: 2 }), ['give_up', { text: 'x' }]);
    expect(send.asked).toEqual(['Press "Send"']);
    // The part that needs thinking goes on from what was done.
    const half = await run('Click save and then scroll down', true, ['give_up', { text: 'x' }]);
    expect(JSON.stringify(half.seen[0])).toContain('Already done for this');
  });

  test('the picture is sent when the list says too little, and when it is asked for', async () => {
    const has = (messages?: Message[]) => JSON.stringify(messages).includes('image_url');
    const rich = fakeComputer({ rich: true });
    const model = script(act({ do: 'see' }), ['done', { text: 'x' }], yes);
    await dive('write hi', new Screen(rich.driver), model.ask, people());
    expect(model.seen.map(has)).toEqual([false, true, true]);
    const poor = script(['give_up', { text: 'x' }]);
    await dive('write hi', new Screen(fakeComputer().driver), poor.ask, people());
    expect(poor.seen.map(has)).toEqual([true]);
    const blind = script(act({ do: 'click', x: 5, y: 5 }), ['give_up', { text: 'x' }]);
    await dive('write hi', new Screen(fakeComputer({ rich: true }).driver), blind.ask, people());
    expect(JSON.stringify(blind.seen[1])).toContain('x and y need a picture');
  });

  test('a head start is used when it was for these words, and thrown away otherwise', async () => {
    const begin = async (heard: string, said: string) => {
      const pc = fakeComputer();
      const model = script(act({ do: 'set', n: 0, text: 'hi' }), ['done', { text: 'Written.' }], yes);
      const screen = new Screen(pc.driver);
      const head = headStart(heard, screen, model.ask, { mark: false }, new AbortController().signal);
      await head.first;
      const looks = pc.state.looks;
      const outcome = await dive(said, screen, model.ask, people(), undefined, [], head);
      // The second question is either the next step or the first one again.
      return { outcome, asked: model.seen.length, looks, again: !JSON.stringify(model.seen[1]).includes('"tool"') };
    };
    expect(await begin('write hi', 'write hi')).toMatchObject({ outcome: { ok: true, text: 'Written.' }, asked: 3, looks: 1, again: false });
    expect(await begin('write', 'write hi')).toMatchObject({ again: true });
  });

  test('typing goes on in a window that was switched to, but anything risky waits for a look', async () => {
    const run = async (...then: unknown[]) => {
      const pc = fakeComputer();
      pc.state.front = 9;
      const model = script(act({ do: 'window', title: 'Note' }, ...then), ['give_up', { text: 'x' }]);
      await dive('write hi in the note', new Screen(pc.driver), model.ask, people());
      return { value: pc.state.value, told: JSON.stringify(model.seen[1]) };
    };
    expect(await run({ do: 'type', text: 'hi' })).toMatchObject({ value: 'hi' });
    const wipe = await run({ do: 'keys', keys: 'ctrl+a' }, { do: 'type', text: 'hi' });
    expect(wipe.value).toBe('');
    expect(wipe.told).toContain('look first');
  });

  test('says yes to replacing a file only when the person does', () => {
    const label = () => 'Button "Yes"';
    const box = 'plan.txt already exists.\nDo you want to replace it?\n- [2] Button "Yes"';
    expect(replaces([{ do: 'click', n: 2 }], box, label)).toBe(true);
    expect(replaces([{ do: 'keys', keys: 'enter' }], box, label)).toBe(true);
    expect(replaces([{ do: 'click', n: 2 }], box, () => 'Button "No"')).toBe(false);
    expect(replaces([{ do: 'click', n: 2 }], '- [2] Button "Yes"', label)).toBe(false);
  });

  test('keeps only the newest screen in what it sends', async () => {
    const pc = fakeComputer();
    const model = script(act({ do: 'set', n: 0, text: 'one' }), act({ do: 'set', n: 0, text: 'two' }), ['give_up', { text: 'x' }]);
    await dive('write', new Screen(pc.driver), model.ask, people());
    expect(JSON.stringify(model.seen[2]).split('Open windows').length - 1).toBe(1);
  });

  test('a failed check sends it back to work, and it never claims success it cannot show', async () => {
    const no: Move = ['verdict', { finished: false, missing: 'The note is not saved.' }];
    const done: Move = ['done', { text: 'Saved.' }];
    const model = script(done, no, done, no, done, no);
    const outcome = await dive('save', new Screen(fakeComputer().driver), model.ask, people());
    expect(outcome.ok).toBe(false);
    expect(outcome.text).toContain('The note is not saved.');
  });

  test('asks before pressing Send even when the model does not say so', async () => {
    const pc = fakeComputer();
    const person = people(false);
    const model = script(act({ do: 'click', n: 2 }), ['give_up', { text: 'You said no.' }]);
    await dive('reply', new Screen(pc.driver), model.ask, person);
    expect(person.asked).toEqual(['Press "Send"']);
    expect(pc.ran()).toBe(0);
  });

  test('points things out on the screen without touching the app', async () => {
    const pc = fakeComputer();
    const drawn: unknown[] = [];
    const model = script(['mark', { marks: [{ kind: 'circle', n: 1, text: 'Saves your note' }] }], ['done', { text: 'It is here.' }], ['verdict', { missing: '', finished: true }]);
    await dive('where do I save this?', new Screen(pc.driver), model.ask, { ...people(true), mark: (marks) => drawn.push(...marks) });
    expect(drawn).toEqual([{ kind: 'circle', at: { x: 10, y: 60, w: 80, h: 30 }, text: 'Saves your note' }]);
    expect(pc.calls.some((c) => c.tool === 'run_steps')).toBe(false);
  });
  test('ends as soon as the drawing and its words answer the person', async () => {
    const pc = fakeComputer();
    const model = script(['mark', { marks: [{ kind: 'circle', x: 100, y: 80, text: 'Saves your note' }, { kind: 'circle', n: 1, text: 'This one' }], say: 'Press Save when you are done.' }]);
    const out = await dive('where do I save this?', new Screen(pc.driver), model.ask, { ...people(true), mark: () => {} });
    expect(out).toMatchObject({ ok: true, text: 'Press Save when you are done.', steps: 1 });
  });


  test('thinks again when the person adds something while it is deciding', async () => {
    const pc = fakeComputer();
    const added: string[][] = [[], ['use Send instead'], []];
    const model = script(act({ do: 'click', n: 1 }), ['give_up', { text: 'x' }]);
    await dive('keep my note', new Screen(pc.driver), model.ask, { ...people(true), notes: () => added.shift() ?? [] });
    expect(pc.calls.some((c) => c.tool === 'run_steps')).toBe(false);
  });

  test('asks before a menu item that deletes', async () => {
    const pc = fakeComputer();
    const person = people(false);
    const model = script(act({ do: 'menu', path: ['File', 'Delete'] }), ['give_up', { text: 'x' }]);
    await dive('tidy up', new Screen(pc.driver), model.ask, person);
    expect(person.asked).toEqual(['Use the menu File > Delete']);
    expect(pc.calls.some((c) => c.tool === 'invoke_menu')).toBe(false);
  });

  test('never types into a password field', async () => {
    const pc = fakeComputer();
    const person = people();
    const model = script(act({ do: 'type', n: 3, text: 'hunter2' }), ['give_up', { text: 'x' }]);
    await dive('log in', new Screen(pc.driver), model.ask, person);
    expect(pc.ran()).toBe(0);
    expect(person.asked[0]).toContain('"Password"');
  });

  test('says so when nothing changed', async () => {
    const model = script(act({ do: 'keys', keys: 'escape' }), ['give_up', { text: 'x' }]);
    await dive('close it', new Screen(fakeComputer().driver), model.ask, people());
    expect(JSON.stringify(model.seen[1])).toContain('Nothing changed on the screen.');
  });

  test('typing that never arrived is sent again with the window in front', async () => {
    const pc = fakeComputer();
    pc.state.ignoresQuietTyping = true;
    const model = script(act({ do: 'type', n: 0, text: 'hello' }), ['give_up', { text: 'x' }]);
    await dive('write hello', new Screen(pc.driver), model.ask, people());
    expect(pc.state.value).toBe('hello');
    expect(pc.ran()).toBe(2);
  });

  test('a click that changed nothing is not repeated behind the model’s back', async () => {
    const pc = fakeComputer();
    const model = script(act({ do: 'click', n: 0 }), ['give_up', { text: 'x' }]);
    await dive('click', new Screen(pc.driver), model.ask, people());
    expect(pc.ran()).toBe(1);
  });

  test('an app that refuses direct text and quiet keys is typed into the way a person would', async () => {
    const pc = fakeComputer();
    Object.assign(pc.state, { likeNotepad: true, value: 'old' });
    const model = script(act({ do: 'set', n: 0, text: 'new' }, { do: 'type', n: 0, text: '!' }), ['give_up', { text: 'x' }]);
    await dive('replace it', new Screen(pc.driver), model.ask, people());
    expect(pc.state.value).toBe('new!');
  });

  test('never replaces text by hand while another window is in front', async () => {
    const pc = fakeComputer();
    const screen = new Screen(pc.driver);
    await screen.look();
    Object.assign(pc.state, { likeNotepad: true, value: 'old', front: 9 });
    const { report } = await screen.act([{ do: 'set', n: 0, text: 'new' }]);
    expect(report).toContain('Another window is in front');
    expect(pc.state.value).toBe('old');
  });

  test('a button is never treated as a text field', async () => {
    const pc = fakeComputer();
    pc.state.likeNotepad = true;
    await new Screen(pc.driver).act([{ do: 'set', n: 1, text: 'new' }]);
    expect(pc.state).toMatchObject({ saved: false, value: '' });
  });

  test('a step that keeps failing is run twice at most, and then the work ends', async () => {
    const pc = fakeComputer();
    pc.state.likeNotepad = true;
    const again = act({ do: 'set', n: 1, text: 'new' });
    const model = script(...Array.from({ length: 20 }, () => again));
    const outcome = await dive('write', new Screen(pc.driver), model.ask, people());
    expect(pc.ran()).toBe(2);
    expect(model.seen.length).toBe(8);
    expect(outcome).toMatchObject({ ok: false, text: 'I got stuck, so I stopped.' });
    expect(JSON.stringify(model.seen[3])).toContain('another way');
  });

  test('the same thing is not opened again and again', async () => {
    const pc = fakeComputer();
    const real = pc.driver.call;
    let launches = 0;
    pc.driver.call = async (tool, args) => (tool === 'launch_app' ? (launches++, { isError: true }) : real(tool, args));
    const open = act({ do: 'open', name: 'notes' });
    const wait = act({ do: 'wait', ms: 0 });
    const model = script(open, wait, open, wait, open, ['give_up', { text: 'x' }]);
    await dive('open notes', new Screen(pc.driver), model.ask, people());
    expect(launches).toBe(2);
    expect(JSON.stringify(model.seen[5])).toContain('already opened 2 times');
  });

  test('a small pop-up beside an app that just opened does not take its place', async () => {
    const pc = fakeComputer();
    const list = pc.driver.call;
    let open = false;
    pc.driver.call = async (tool, args) => {
      if (tool === 'launch_app') open = true;
      const result = await list(tool, args);
      if (tool !== 'list_windows' || !open) return result;
      const row = (id: number, title: string, side: number) => ({ app_name: 'Browser', title, pid: 8, window_id: id, z_index: id, is_on_screen: true, bounds: { width: side, height: side } });
      return { structuredContent: { windows: [...(result.structuredContent?.windows as unknown[]), row(5, 'Page', 900), row(6, 'Translate', 200)] } };
    };
    const { look } = await new Screen(pc.driver).act([{ do: 'open', name: 'browser' }]);
    expect(look.window?.title).toBe('Page');
  });

  test('refuses a number that is not on the screen', async () => {
    const pc = fakeComputer();
    const model = script(act({ do: 'click', n: 99 }), ['give_up', { text: 'x' }]);
    await dive('click', new Screen(pc.driver), model.ask, people());
    expect(pc.ran()).toBe(0);
    expect(JSON.stringify(model.seen[1])).toContain('There is no [99]');
  });

  test('stops as soon as the person stops it', async () => {
    const stop = new AbortController();
    const pc = fakeComputer();
    const ask: Ask = async () => {
      stop.abort(new Error('Stopped.'));
      return { text: '', call: { id: 'c', type: 'function', function: { name: 'act', arguments: JSON.stringify(act({ do: 'click', n: 1 })[1]) } } };
    };
    await expect(dive('save', new Screen(pc.driver), ask, people(), stop.signal)).rejects.toThrow('Stopped.');
    expect(pc.state.saved).toBe(false);
  });
});

test('actions missing what they need are refused', () => {
  expect(toAction({ do: 'click' })).toBeNull();
  expect(toAction({ do: 'set', text: 'a' })).toBeNull();
  expect(toAction({ do: 'explode' })).toBeNull();
  expect(toAction({ do: 'click', x: 4, y: 5, count: 9 })).toEqual({ do: 'click', x: 4, y: 5, count: 3 });
});

test('ctrl+a in the address bar is not about the page under it', () => {
  const page = { label: 'document "News" value="Long story"', height: 600 };
  const bar = { label: 'edit "Address and search bar" value="old.com"', height: 30 };
  const actions = [{ do: 'click' as const, n: 4 }, { do: 'keys' as const, keys: 'ctrl+a' }, { do: 'type' as const, text: 'example.com' }];
  expect(overwrites(actions, [page, bar], (n) => (n === 4 ? bar : page), [])).toBe(false);
  expect(overwrites([{ do: 'click', n: 5 }, ...actions.slice(1)], [page, bar], () => page, [])).toBe(true);
  expect(overwrites(actions.slice(1), [page, bar], () => bar, [])).toBe(true);
});

test('a spot in the picture on a button is that button, with its rules', async () => {
  const pc = fakeComputer();
  const person = people(false);
  // [1] "Save" is drawn at 10, 60 on a screen as big as its picture.
  await dive('look', new Screen(pc.driver), script(act({ do: 'click', x: 40, y: 70 }), ['give_up', { text: 'x' }]).ask, person);
  expect(pc.state.saved).toBe(true);
  await dive('look', new Screen(fakeComputer().driver), script(act({ do: 'click', x: 120, y: 70 }), ['give_up', { text: 'x' }]).ask, person);
  expect(person.asked).toEqual(['Press "Send"']);
});

test('the picture is only taken when it is needed, and what is unchanged is still noticed', async () => {
  const pc = fakeComputer({ rich: true });
  const model = script(act({ do: 'scroll', direction: 'down' }), ['give_up', { text: 'x' }]);
  await dive('write hi', new Screen(pc.driver), model.ask, people());
  expect(JSON.stringify(model.seen[0])).not.toContain('image_url');
  expect(JSON.stringify(model.seen[1])).toContain('Nothing changed on the screen.');
  expect(pc.calls.filter(({ tool, args }) => tool === 'get_window_state' && args.include_accessibility_tree !== false).every(({ args }) => args.include_screenshot === false)).toBe(true);
});

test('numbers on the screen can be said, and a stale one presses nothing', async () => {
  const pc = fakeComputer();
  const none = script();
  const drawn: number[] = [];
  const person = { ...people(), numbers: (items: unknown[]) => void drawn.push(items.length) };
  const first = await dive('show numbers', new Screen(pc.driver), none.ask, person);
  expect(first).toMatchObject({ ok: true, text: 'Say a number.' });
  expect(first.numbers?.map(({ n, label }) => [n, label])).toEqual([[1, 'push button "Save"'], [2, 'push button "Send"']]);
  const past = [{ asked: 'show numbers', did: '', answer: '', numbers: first.numbers }];
  expect(await dive('click one', new Screen(pc.driver), none.ask, person, undefined, past)).toMatchObject({ ok: true, text: 'Pressed.' });
  expect(pc.state.saved).toBe(true);
  // "Send" keeps its rule, and what is no longer there is not guessed at.
  await dive('2', new Screen(fakeComputer().driver), none.ask, person, undefined, past);
  expect(person.asked).toEqual(['Press "Send"']);
  const gone = past.map((turn) => ({ ...turn, numbers: [{ n: 1, label: 'push button "Old"', at: { x: 0, y: 0, w: 9, h: 9 } }] }));
  expect(await dive('press 1', new Screen(fakeComputer().driver), none.ask, person, undefined, gone)).toMatchObject({ ok: false, text: 'That one is gone. These are the numbers now.' });
  expect(none.seen.length).toBe(0);
  expect(drawn.length).toBe(4);
});

test('asks for nothing when the person wants that', async () => {
  const pc = fakeComputer();
  const person = { ...people(false), care: 'none' as const };
  const model = script(['act', { saying: 'Sending', confirm: 'Send it to Ada.', actions: [{ do: 'click', n: 1 }] }], ['done', { text: 'Sent.' }], yes);
  expect(await dive('send this to Ada', new Screen(pc.driver), model.ask, person)).toMatchObject({ ok: true, text: 'Sent.' });
  expect(person.asked).toEqual([]);
  expect(pc.ran()).toBeGreaterThan(0);
  expect(JSON.stringify(model.seen[0])).toContain('does not want to be asked for permission');
});

test('asks before every step, or only shows, when the person wants that', async () => {
  const all = fakeComputer();
  const person = { ...people(false), care: 'all' as const };
  await dive('write hi', new Screen(all.driver), script(act({ do: 'set', n: 0, text: 'hi' }), ['give_up', { text: 'x' }]).ask, person);
  await dive('click save', new Screen(all.driver), script().ask, person);
  expect(person.asked).toEqual(['working', 'Clicking save']);
  expect(all.ran()).toBe(0);
  const show = fakeComputer();
  const model = script(act({ do: 'click', n: 1 }), ['done', { text: 'Press Save.' }]);
  expect(await dive('click save', new Screen(show.driver), model.ask, { ...people(), care: 'show' })).toMatchObject({ ok: true, text: 'Press Save.' });
  expect(show.ran()).toBe(0);
});

test('a private app is never looked at', async () => {
  const pc = fakeComputer();
  const screen = new Screen(pc.driver, undefined, { isPrivate: (app) => /notes/i.test(app) });
  await expect(dive('what does it say?', screen, script().ask, people())).rejects.toThrow('Notes is private');
  expect(pc.calls.some(({ tool }) => tool === 'get_window_state')).toBe(false);
  await expect(screen.act([{ do: 'open', name: 'x' }])).rejects.toThrow('private');
});

test('putting letters right in the person\'s own text is not losing it', () => {
  const doc = (value: string) => ({ label: `Document "" value="${value}"`, height: 300 });
  const lost = (from: string, to: string) => overwrites([{ do: 'set', n: 0, text: to }], [doc(from)], () => doc(from), []);
  expect(lost('We recieve the parcel tommorow.', 'We receive the parcel tomorrow.')).toBe(false);
  expect(lost('We recieve the parcel tommorow.\\nCall Ada', 'We receive the parcel tomorrow.')).toBe(true);
  expect(lost('We receive the parcel tomorrow.', 'Thanks!')).toBe(true);
});

test('keys that send are asked about', () => {
  const asks = (keys: string, app: string, title = '') => judge([{ do: 'keys', keys }], app, () => '', title).kind;
  expect([asks('ctrl+enter', 'Outlook'), asks('enter', 'Slack'), asks('enter', 'chrome.exe', '(2) WhatsApp - Google Chrome'), asks('enter', 'Notepad')]).toEqual(['ask', 'ask', 'ask', 'ok']);
});

test('one yes is for one time: sending is not repeated because the screen says nothing', async () => {
  const pc = fakeComputer();
  const person = people();
  const send = act({ do: 'click', n: 2 });
  const model = script(send, send, send, send);
  const outcome = await dive('answer Ada', new Screen(pc.driver), model.ask, person);
  expect(outcome).toMatchObject({ ok: false, text: expect.stringContaining('check whether it went through') });
  expect(JSON.stringify(model.seen[2])).toContain('agreed to this once');
  expect(person.asked).toEqual(['Press "Send"', 'Press "Send" again']);
  expect(pc.ran()).toBe(2);
});

test('work asked for in an app is done there, even when the answer is known', async () => {
  const model = script(['done', { text: '540', answered: true }], ['give_up', { text: 'x' }]);
  await dive('work out 45 times 12 in the calculator', new Screen(fakeComputer().driver), model.ask, people());
  expect(JSON.stringify(model.seen[1])).toContain('they named an app');
});

test('the check is told what an edit replaced', async () => {
  const pc = fakeComputer();
  pc.state.value = 'Helo';
  const model = script(act({ do: 'set', n: 0, text: 'Hello' }), ['done', { text: 'Fixed.' }], yes);
  await dive('fix the spelling', new Screen(pc.driver), model.ask, people());
  expect(JSON.stringify(model.seen[2])).toContain('before, it said: Helo');
});

test('work an app offers to bring back is not thrown away without a yes', () => {
  const tree = 'It seems that the previous session did not end normally. Do you want to restore the available data? If not, all this data will be lost.';
  const label = (n: number | undefined) => ['push button "No"', 'push button "Yes"'][n ?? 0] ?? '';
  expect(unsaves([{ do: 'click', n: 0 }], tree, label)).toBe(true);
  expect(unsaves([{ do: 'click', n: 1 }], tree, label)).toBe(false);
  expect(unsaves([{ do: 'click', n: 0 }], 'Do you want to open the page?', label)).toBe(false);
});

test('a new document is saved in one go, and only counts when the file is there', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'dive-save-'));
  const pc = fakeComputer();
  const typed: string[] = [];
  const driver = {
    ...pc.driver,
    async call(tool: string, args: Record<string, unknown> = {}) {
      if (tool === 'hotkey' && /^(?:ctrl|cmd),s$/.test(String(args.keys))) pc.state.extraWindow = true;
      else if (tool === 'type_text') typed.push(String(args.text));
      else if (tool === 'press_key' && /enter|return/.test(String(args.key))) await writeFile(join(folder, 'plan.txt'), pc.state.value);
      else return pc.driver.call(tool, args);
      return {};
    },
  };
  const screen = new Screen(driver, undefined, { whole: (path) => join(folder, path) });
  await screen.look();
  expect((await screen.act([{ do: 'save', path: 'plan.txt' }])).report).toBe(SAVED);
  expect(typed.join('')).toContain('plan.txt');
  await rm(folder, { recursive: true });
});

test('a file is only put among the documents without asking', () => {
  const save = (path: string) => judge([{ do: 'save', path }], 'Notepad', () => '').kind;
  expect(['~/Desktop/plan.txt', '%USERPROFILE%\\Documents\\a.txt', 'Desktop/plan.txt'].map(save)).toEqual(['ok', 'ok', 'ok']);
  expect(['~/.bashrc', 'C:\\Windows\\a.txt', '~/Desktop/../.profile'].map(save)).toEqual(['ask', 'ask', 'ask']);
});

test('asked to be shown the way, words alone are sent back once', async () => {
  const model = script(['done', { text: 'It is under Statistics.', answered: true }], ['mark', { marks: [{ kind: 'circle', n: 2, text: 'Here' }], say: 'Press this.' }]);
  const drawn: unknown[] = [];
  const outcome = await dive('show me how to send it', new Screen(fakeComputer().driver), model.ask, { ...people(), mark: (marks) => void drawn.push(...marks) });
  expect(JSON.stringify(model.seen[1])).toContain('they want to be shown');
  expect(drawn).toHaveLength(1);
  expect(outcome).toMatchObject({ ok: true, text: 'Press this.' });
});

test('a second message is not mistaken for sending the first one again', async () => {
  const pc = fakeComputer();
  const person = people();
  const send = (text: string) => act({ do: 'type', text }, { do: 'click', n: 2 });
  const model = script(send('Hi Ada'), send('Hi Ben'), send('Hi Cem'), ['give_up', { text: 'x' }]);
  await dive('greet Ada, Ben and Cem', new Screen(pc.driver), model.ask, person);
  expect(person.asked).toEqual(['Press "Send"', 'Press "Send"', 'Press "Send"']);
});

test('reacting follows the spot live and presses the key each time it changes', async () => {
  const pc = fakeComputer();
  const watched: unknown[] = [];
  const screen = new Screen(pc.driver, undefined, {
    watch: async (at, react, until) => {
      watched.push(at, until);
      await react();
      await react();
      return 2;
    },
  });
  await screen.look();
  const { report, stuck } = await screen.act([toAction({ do: 'react', n: 1, keys: 'space', times: 2 }) as Action]);
  expect(watched).toEqual([{ x: 10, y: 60, w: 80, h: 30 }, { times: 2, ms: 30_000 }]);
  expect(pc.calls.filter(({ tool }) => tool === 'press_key').map(({ args }) => args)).toEqual([{ key: 'space', scope: 'desktop' }, { key: 'space', scope: 'desktop' }]);
  expect({ report, stuck }).toEqual({ report: 'It changed 2 of 2 times; space was pressed at once each time.', stuck: false });
});

test('only harmless keys are pressed over and over without asking', () => {
  const press = (keys: string, app = 'Game') => judge([{ do: 'react', n: 1, keys, times: 5, seconds: 5 }], app, () => '').kind;
  expect(['space', 'w', 'left', 'F5'].map((keys) => press(keys))).toEqual(['ok', 'ok', 'ok', 'ok']);
  expect(['enter', 'delete', 'ctrl+w', 'alt+f4'].map((keys) => press(keys))).toEqual(['ask', 'ask', 'ask', 'ask']);
  expect([press('y', 'Terminal'), press('a', 'WhatsApp')]).toEqual(['ask', 'ask']);
  expect(judge([{ do: 'react', n: 1, times: 1, seconds: 5 }], 'Notes', () => '').kind).toBe('ok');
});

test('following keeps the pointer on the thing, and clicks again as soon as it is somewhere else', async () => {
  const pc = fakeComputer();
  const asked: unknown[] = [];
  const did: string[] = [];
  const screen = new Screen(pc.driver, undefined, {
    hands: async () => ({ key() {}, move() {}, to: (x) => did.push(`to ${x}`), button: (which, down) => did.push(`${which} ${down}`) }),
    watch: async (at, go, until) => {
      asked.push(at, until);
      const over: unknown[] = [];
      for (const x of [100, 100, 500]) over.push(await go({ x, y: 50 }));
      asked.push(over);
      return 3;
    },
  });
  await screen.look();
  await screen.see();
  const follow = toAction({ do: 'follow', x: 10, y: 20, w: 8, h: 8, clicks: 2, seconds: 5 }) as Action;
  const { report } = await screen.act([follow]);
  expect(asked).toEqual([{ x: 10, y: 20, w: 8, h: 8 }, { times: Number.POSITIVE_INFINITY, ms: 5000, within: { x: 0, y: 0, w: 100, h: 80, scale: 1 } }, [false, false, true]]);
  expect(did).toEqual(['to 100', 'left true', 'left false', 'to 100', 'to 500', 'left true', 'left false']);
  expect(report).toBe('Followed it and clicked it 2 times.');
  // Nobody sees where it goes, so clicking along needs a yes, and a spot without a size is nothing to follow.
  expect([judge([follow], 'Game', () => '').kind, judge([{ ...follow, clicks: 0 } as Action], 'Game', () => '').kind]).toEqual(['ask', 'ok']);
  expect(toAction({ do: 'follow', x: 10, y: 20 })).toBeNull();
});

test('what is held is always let go, and only games have a mouse button held', async () => {
  const did: string[] = [];
  const own = { hands: async () => ({ to() {}, move: (dx: number, dy: number) => did.push(`move ${dx} ${dy}`), key: (name: string, down: boolean) => did.push(`${name} ${down}`), button: (which: string, down: boolean) => did.push(`${which} ${down}`) }) };
  const screen = new Screen(fakeComputer().driver, undefined, own);
  await screen.look();
  const walk = toAction({ do: 'hold', keys: 'W+space', ms: 30 }) as Action;
  expect((await screen.act([walk])).report).toBe('Done.');
  expect(did).toEqual(['w true', 'space true', 'space false', 'w false']);
  did.length = 0;
  const stop = AbortSignal.timeout(20);
  await screen.act([{ do: 'hold', keys: ['w'], dx: 0, dy: 0, ms: 5000 }], stop).catch(() => {});
  expect(did).toEqual(['w true', 'w false']);
  expect((await screen.act([{ do: 'hold', keys: [], button: 'left', dx: 0, dy: 0, ms: 10 }])).report).toContain('Use click here');
  did.length = 0;
  await screen.act([{ do: 'hold', keys: [], dx: 30, dy: -9, ms: 0 }]);
  const moves = did.map((each) => each.split(' ').slice(1).map(Number));
  expect([0, 1].map((i) => moves.reduce((sum, move) => sum + (move[i] ?? 0), 0))).toEqual([30, -9]);
  expect(toAction({ do: 'hold', keys: 'enter' })).toBeNull();
  expect([judge([walk], 'Game', () => '').kind, judge([walk], 'Slack', () => '').kind, judge([{ do: 'hold', keys: ['ctrl', 'w'], dx: 0, dy: 0, ms: 9 }], 'Game', () => '').kind]).toEqual(['ok', 'ask', 'ask']);
});

test('long work forgets its old steps, but never its notes or what the person said', async () => {
  const steps = Array.from({ length: 90 }, (_, i): Move => ['act', { saying: 'working', actions: [{ do: 'set', n: 0, text: `line ${i}` }], ...(i === 3 ? { notes: 'Ada lives in Lagos' } : {}) }]);
  const model = script(...steps, ['done', { text: 'All written.' }], yes);
  let turn = 0;
  const notes = () => (++turn === 5 ? ['keep it polite'] : []);
  const outcome = await dive('write ninety lines', new Screen(fakeComputer().driver), model.ask, { ...people(), notes });
  expect(outcome).toMatchObject({ ok: true, steps: 91 });
  const late = model.seen[89] ?? [];
  const words = JSON.stringify(late);
  expect(late.length).toBeLessThan(90);
  expect(words).toContain('keep it polite');
  expect(words).toContain('Your notes: Ada lives in Lagos');
  expect(words).not.toContain('line 10\\"');
  // Every answer still belongs to a step that is there.
  const calls = late.flatMap((message) => (message.role === 'assistant' ? (message.tool_calls ?? []).map(({ id }) => id) : []));
  expect(late.flatMap((message) => (message.role === 'tool' ? [message.tool_call_id] : []))).toEqual(calls);
});

test('goes by the order of what shows, where a Mac lists everything in no order', async () => {
  const { platform } = process;
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  try {
    const row = (id: number, z: number, shows = true) => ({ app_name: `App ${id}`, title: '', pid: id, window_id: id, z_index: z, is_on_screen: shows, bounds: { x: 0, y: 0, width: 400, height: 300 } });
    const driver: Driver = {
      call: async (_, args = {}) => ({ structuredContent: { windows: args.on_screen_only ? [row(3, 2), row(1, 1)] : [row(1, 9), row(2, 8, false), row(3, 7)] } }),
      close() {},
    };
    expect((await new Screen(driver).windows()).map(({ id }) => id)).toEqual([3, 1, 2]);
  } finally {
    Object.defineProperty(process, 'platform', { value: platform });
  }
});
