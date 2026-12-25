import { expect, test } from 'bun:test';
import { listed, phone } from '../phone/device.ts';
import type { Act, Body, Shown, Thing } from '../phone/device.ts';
import { Screen } from '../src/screen.ts';

let next = 0;
const thing = (deep: number, kind: string, more: Partial<Thing> = {}): Thing => ({ i: ++next, deep, kind: `android.widget.${kind}`, at: [0, deep * 100, 1080, 100], ...more });
const press = { can: ['press'] as Thing['can'] };

/** A phone with a home screen and a chat, that keeps what is done to it. */
function fake() {
  const did: Act[] = [];
  let app = 'Launcher';
  let draft = '';
  const apps: Record<string, () => Thing[]> = {
    Launcher: () => [thing(0, 'FrameLayout'), thing(1, 'TextView', { text: 'Chat', ...press })],
    Chat: () => [thing(0, 'FrameLayout'), thing(1, 'TextView', { text: 'Ada' }), thing(1, 'EditText', { about: 'Message', text: draft, can: ['press', 'write'], is: ['focused'] }), thing(1, 'ImageButton', { about: 'Send', ...press })],
  };
  let now: Shown;
  const body: Body = {
    look: async () => (now = { id: Object.keys(apps).indexOf(app) + 1, app, title: '', w: 1080, h: 2400, things: apps[app]?.() ?? [] }),
    picture: async () => ({ data: btoa(app + draft), width: 540, height: 1200, x: 0, y: 0, w: 1080, h: 2400 }),
    async act(what) {
      did.push(what);
      if (what.do === 'write') draft = what.add ? draft + what.text : what.text;
      if (what.do === 'key' && what.key === 'home') app = 'Launcher';
      if (what.do === 'press' && !now.things.some(({ i }) => i === what.i)) throw new Error('It is gone.');
    },
    async open(what) {
      if (!('name' in what) || !apps[what.name]) throw new Error('There is no such app on this phone.');
      app = what.name;
      return { id: Object.keys(apps).indexOf(app) + 1 };
    },
    settle: async () => {},
  };
  return { did, screen: new Screen(phone(body)) };
}

test('the list says what a row of a phone is called, once', () => {
  const { tree, numbers } = listed([
    thing(0, 'FrameLayout'),
    thing(1, 'RecyclerView', { can: ['scroll'] }),
    thing(2, 'LinearLayout', press),
    thing(3, 'TextView', { text: 'Ada' }),
    thing(3, 'TextView', { text: 'See you "soon"' }),
    thing(3, 'Switch', { about: 'Mute', can: ['press', 'check'], is: ['checked'] }),
    thing(1, 'EditText', { about: 'Password', text: 'secret', can: ['press', 'write'], is: ['secret'] }),
    thing(1, 'TextView', { text: 'Version 3' }),
  ]);
  expect(tree.split('\n')).toEqual(['- [1] list', '  - [2] button "Ada, See you \\"soon\\""', '    - [3] toggle button "Mute" (checked)', '- [4] edit "Password" (password)', '- label "Version 3"']);
  expect(numbers.size).toBe(4);
});

test('the engine opens an app, writes in it and presses by number', async () => {
  const { screen, did } = fake();
  await screen.look();
  const opened = await screen.act([{ do: 'open', name: 'Chat' }]);
  expect(opened.look.window?.app).toBe('Chat');
  expect(opened.look.tree).toContain('- [1] edit "Message" value=""');
  const wrote = await screen.act([{ do: 'set', n: 1, text: 'Hello Ada' }]);
  expect(wrote.report).toBe('Done.');
  expect(wrote.look.tree).toContain('value="Hello Ada"');
  await screen.act([{ do: 'click', n: 2 }]);
  expect(did.map((each) => each.do)).toEqual(['write', 'press']);
});

test('a spot in the picture is found on the real screen, and what a phone lacks is said', async () => {
  const { screen, did } = fake();
  await screen.look();
  await screen.act([{ do: 'click', x: 100, y: 300 }]);
  expect(did).toEqual([{ do: 'tap', x: 200, y: 600, long: false, times: 1 }]);
  expect((await screen.act([{ do: 'keys', keys: 'ctrl+t' }])).report).toContain('A phone has no ctrl+t');
  expect((await screen.act([{ do: 'menu', path: ['File'] }])).report).toContain('no menu bar');
  expect((await screen.act([{ do: 'open', name: 'Nothing' }])).report).toContain('no such app');
});
