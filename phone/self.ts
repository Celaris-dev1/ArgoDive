/** Dive on top of every other app, using this phone itself. */
import { mountBar } from '../app/bar.ts';
import { Session } from '../app/session.ts';
import { REST, SETTINGS } from '../app/state.ts';
import type { BarBridge, BarState, Settings } from '../app/state.ts';
import { dive } from '../src/engine.ts';
import { Screen } from '../src/screen.ts';
import { phone } from './device.ts';
import type { Body } from './device.ts';
import { keeper } from './kept.ts';
import { native, on, tell } from './native.ts';
import { ears, mouth } from './speech.ts';
import { keepUpdated } from './update.ts';

const body: Body = {
  look: () => native('look'),
  picture: () => native('picture'),
  act: (what) => native('act', what),
  open: (what) => native('open', what),
  settle: () => native('settle'),
};

export async function mountSelf(host: HTMLElement) {
  let tune = () => {};
  const { kept, mind } = await keeper(() => tune());
  let show: (state: BarState) => void = () => {};
  let settings: (settings: Settings) => void = () => {};
  let over: () => void = () => {};
  const own = (name: string) => SETTINGS.hidden.toLowerCase().split(', ').some((each) => name.toLowerCase().includes(each));
  let now = REST;
  const session: Session = new Session(
    (task, hooks, signal, past) => {
      const screen = new Screen(phone(body), undefined, { isPrivate: own });
      return dive(task, screen, mind.model(), { ...hooks, care: kept.care, mark: undefined, numbers: undefined }, signal, past);
    },
    (state) => {
      // The robot waits at the edge: on a phone there is no key to call it back with.
      now = state;
      tell('mode', { mode: state.mode, typing: state.input && !state.mic });
      show({ ...state, away: false });
    },
  );
  const hearing = ears({ words: (words) => session.heard(words), over: () => over(), deaf: (why) => session.deaf(why) });
  const bridge: BarBridge = {
    onState: (listener) => (show = listener),
    onSettings: (listener) => (settings = listener),
    onOver: (listener) => (over = listener),
    onLook() {},
    onSpot() {},
    open: () => session.open(true),
    submit: (text) => session.submit(text),
    confirm: (yes) => session.confirm(yes),
    mic: (on) => session.mic(on),
    deaf: (why) => session.deaf(why),
    allowMic: () => tell('allow', { what: 'mic' }),
    typing: () => session.typing(),
    again: () => session.again(),
    chooseAi: () => tell('home'),
    stop: () => session.stop(),
    close: () => session.quit(),
    reading() {},
    drag() {},
    sound() {},
    area: (at) => tell('area', at),
  };
  const eyes = () => (now.mode === 'rest' || (now.mode === 'working' && !now.input) ? session.open(true) : session.quit());
  mountBar(host, { bridge, mic: hearing.open, voice: mouth(), eyes });
  tune = () => settings({ ...SETTINGS, speak: kept.speak });
  tune();
  // Touching the field asks for the keyboard, which only then may take over from the app below.
  host.querySelector('textarea')?.addEventListener('pointerdown', () => tell('typing'));
  // Android's own way back.
  on('close', () => session.quit());
  on<string>('ask', (text) => session.submit(text));
  session.close();
  keepUpdated();
}
