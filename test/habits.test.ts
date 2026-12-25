import { describe, expect, test } from 'bun:test';
import { dive } from '../src/engine.ts';
import { asBefore, learn, learnable, memory, plainAnswer, recall } from '../src/habits.ts';
import type { Habits } from '../src/habits.ts';
import type { Ask } from '../src/model.ts';
import { Screen } from '../src/screen.ts';
import type { Look } from '../src/screen.ts';
import { fakeComputer } from './fakes.ts';

const look = (tree: string, app = 'Settings', id = 1): Look => {
  const window = { app, title: 'x', pid: 1, id, area: 9 };
  return { windows: [window], window, tree };
};
/** Answers with the moves in turn, and counts how often it was asked. */
function model(...moves: [string, unknown][]) {
  const asked = { times: 0 };
  const ask: Ask = async () => {
    asked.times += 1;
    const [name, input] = moves.shift() ?? ['give_up', { text: 'out of moves' }];
    return { text: '', call: { id: 'c', type: 'function', function: { name, arguments: JSON.stringify(input) } } };
  };
  return { ask, asked };
}
const write = (text: string): [string, unknown] => ['act', { saying: 'Writing', actions: [{ do: 'set', n: 0, text }], finish: 'Written.' }];
const good: [string, unknown] = ['verdict', { finished: true, missing: '' }];
const people = { confirm: async () => true, question: async () => '' };

describe('habits', () => {
  test('a request done once needs no AI the next time', async () => {
    const kept: Habits = {};
    const mind = memory(kept, () => {});
    const first = model(write('hi'), good);
    await dive('write hi', new Screen(fakeComputer().driver), first.ask, { ...people, memory: mind });
    expect(first.asked.times).toBe(2);
    expect(Object.keys(kept)).toEqual(['write hi']);
    const pc = fakeComputer();
    const second = model();
    expect(await dive('Write hi!', new Screen(pc.driver), second.ask, { ...people, memory: mind })).toEqual({ ok: true, text: 'Written.', steps: 0, wrote: ['hi'] });
    expect(second.asked.times).toBe(0);
    expect(pc.state.value).toBe('hi');
    expect(Object.keys(kept)).toEqual(['write hi']);
  });

  test('the AI takes over when the screen is not the same, and the old way is forgotten', async () => {
    const kept: Habits = {};
    const mind = memory(kept, () => {});
    await dive('write hi', new Screen(fakeComputer().driver), model(write('hi'), good).ask, { ...people, memory: mind });
    const step = kept['write hi']?.steps[0];
    if (step?.moves[0]) step.moves[0].target = 'text "Elsewhere"';
    const again = model(['give_up', { text: 'x' }]);
    await dive('write hi', new Screen(fakeComputer().driver), again.ask, { ...people, memory: mind });
    expect(again.asked.times).toBe(1);
    expect(kept).toEqual({});
  });

  test('is forgotten when the person says it was wrong', async () => {
    const kept: Habits = {};
    const mind = memory(kept, () => {});
    await dive('write hi', new Screen(fakeComputer().driver), model(write('hi'), good).ask, { ...people, memory: mind });
    await dive('no, not there', new Screen(fakeComputer().driver), model().ask, { ...people, memory: mind }, undefined, [{ asked: 'write hi', did: '', answer: 'Written.' }]);
    expect(kept).toEqual({});
  });

  test('a step that needed a yes is never learned', async () => {
    const kept: Habits = {};
    const send: [string, unknown] = ['act', { saying: 'Sending', actions: [{ do: 'click', n: 2 }] }];
    await dive('press the second button', new Screen(fakeComputer().driver), model(send, ['done', { text: 'Pressed.' }], good).ask, { ...people, memory: memory(kept, () => {}) });
    expect(kept).toEqual({});
  });

  test('only what is the same every time is learned', () => {
    for (const task of ['turn on dark mode', 'write hello in the editor', 'open the display settings']) expect(learnable(task)).toBe(true);
    for (const task of ['what is the total', 'find the cheapest laptop', 'send it', 'open the latest file', 'type my password', 'make it shorter']) expect(learnable(task)).toBe(false);
    expect(plainAnswer('set the volume to 40', 'The volume is 40.')).toBe(true);
    expect(plainAnswer('open the shop', 'The total is 540.')).toBe(false);
    const before = look('- [0] button "Dark" (off)\n- [1] list item "Ada"\n- [2] edit "Name" value="old"');
    const after = look('- [0] button "Dark" (on)\n- [1] list item "Ada"\n- [2] edit "Name" value="old"');
    expect(learn('turn on dark mode', '', [{ do: 'click', n: 0 }], before, after)).toMatchObject({ came: ['button "Dark" (on)'] });
    // A row that happens to be in a list, words nobody said, a spot in the picture, and a press without a trace.
    expect(learn('open the first one', '', [{ do: 'click', n: 1 }], before, after)).toBeNull();
    expect(learn('write something nice', '', [{ do: 'set', n: 2, text: 'Dear Ada' }], before, after)).toBeNull();
    expect(learn('turn on dark mode', '', [{ do: 'click', x: 5, y: 5 }], before, after)).toBeNull();
    expect(learn('turn on dark mode', '', [{ do: 'click', n: 0 }], before, before)).toBeNull();
  });

  test('things are found by name, with whatever number they have now, as each system lists them', () => {
    const rows = [
      ['   - [0] Edit "Text Editor" [value="old words" id=15 actions=[set_value,scroll]]', '   - [7] Edit "Text Editor" [value="other" id=99 actions=[set_value,scroll]]'],
      ['   - [1] AXTextArea = "old words" [id=First Text View]', '   - [7] AXTextArea [id=Second Text View]'],
      ['- [0] text "" value="old"', '- [7] text "" value=""'],
    ];
    for (const [before = '', now = ''] of rows) {
      const n = Number(/\[(\d+)\]/.exec(before)?.[1]);
      const step = learn('write hello', '', [{ do: 'type', n, text: 'hello' }], look(before), look(`${before} hello`));
      expect(step && recall(step, look(now))).toEqual([{ do: 'type', n: 7, text: 'hello' }]);
      expect(step && recall(step, look(`${now}\n${now.replace('[7]', '[8]')}`))).toBeNull();
      expect(step && recall(step, look(now, 'Another app'))).toBeNull();
      expect(step && asBefore(step, look('nothing here'))).toBe(false);
    }
  });
});
