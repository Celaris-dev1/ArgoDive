/** The introduction: what Dive can do, what it may touch, whether it hears the person, and how to call it. */
import { createEyes } from './eyes.ts';
import type { Mood } from './eyes.ts';
import { startMic } from './mic.ts';
import type { Mic } from './mic.ts';
import { keyNames } from './state.ts';
import type { WelcomeBridge } from './state.ts';

const LINE = 'Open the calculator and work out 18 times 24';
/** First things to try; each shows a different side of Dive. */
const IDEAS = ['Work out 18 times 24 in the calculator', 'Write a thank-you note in Notepad', 'Show me around this app'];

const SKILLS = [
  ['I do it for you', 'Write a thank-you note to Ada'],
  ['I show you how', 'Show me how to change the font'],
  ['I find the answer', 'What does this error mean?'],
  ['I remember what we just did', 'Now make it shorter'],
];
const RULES = [
  ['I can use any app you have open', 'I click, type and open things, as if I sat at your keyboard.'],
  ['I ask before I send, pay, delete or install', 'I wait for your yes. I can still make mistakes, so keep an eye on me.'],
  ['Passwords and card numbers are yours', 'I stop and let you type them.'],
  ['You can stop me at any moment', 'Press Esc. Moving your mouse makes me wait.'],
  ['My AI sees pictures of your screen', "Mostly the app I'm in, and only while I work. Recordings of your voice stay on this computer."],
];
const rows = (items: string[][], quote: boolean) =>
  items.map(([title, text]) => `<li><b>${title}</b><span class="${quote ? 'quote' : ''}">${text}</span></li>`).join('');

const STEPS: { mood: Mood; html: string }[] = [
  {
    mood: 'ready',
    html: `<h1>Hi, I'm Dive</h1>
      <p class="lead">Tell me what you want done, and I do it on your computer, in the apps you already use.</p>
      <form class="enter"><label for="code">Invite code</label>
        <input id="code" autocomplete="off" spellcheck="false" placeholder="DIVE-XXXX-XXXX-XXXX">
        <p class="wrong" role="alert"></p><button class="link code" type="button">I need a code</button></form>`,
  },
  {
    mood: 'done',
    html: `<h1>What I can do</h1><ul class="skills">${rows(SKILLS, true)}</ul>
      <p class="honest">I'm new, and I can get things wrong. Short jobs in one app go best, and I only speak English so far.</p>`,
  },
  { mood: 'asking', html: `<h1>You stay in charge</h1><ul class="rules">${rows(RULES, false)}</ul>` },
  {
    mood: 'ready',
    html: `<h1>Can I hear you?</h1><p class="lead">Say this out loud:</p><p class="line">${LINE}</p>
      <div class="hearing" aria-live="polite"><p class="heard"></p><p class="status"></p></div>
      <div class="more"></div>`,
  },
  {
    mood: 'ready',
    html: `<h1>Call me any time</h1><p class="lead">Press these keys together, then talk. Try it now.</p>
      <p class="keys"></p><p class="status" role="status"></p>
      <div class="ideas"><p>Something to start with:</p>${IDEAS.map((idea) => `<button type="button">${idea}</button>`).join('')}</div>`,
  },
];
const [CODE, HEAR, CALL] = [0, 3, 4];
type Choice = [label: string, does: () => void];

export async function mountWelcome(host: HTMLElement, bridge: WelcomeBridge, mac: boolean, openMic: typeof startMic = startMic) {
  const { settings, ...now } = await bridge.load();
  host.innerHTML = `
    <main class="welcome">
      <aside><div class="face"></div></aside>
      <section></section>
      <footer><button class="back" type="button">Back</button><ol aria-hidden="true">${STEPS.map(() => '<li></li>').join('')}</ol><button class="next" type="button"></button></footer>
    </main>`;
  const $ = <T extends HTMLElement>(selector: string) => host.querySelector(selector) as T;
  const eyes = createEyes($('.face'));
  const [page, back, next] = [$('section'), $<HTMLButtonElement>('.back'), $<HTMLButtonElement>('.next')];
  let step = 0;
  let mic: Mic | null = null;
  let letIn = now.letIn;
  let act: () => void = () => {};

  const say = (selector: string, words: string) => {
    const at = page.querySelector(selector);
    if (at) at.textContent = words;
  };
  const primary = (label: string, does: () => void) => {
    next.textContent = label;
    act = does;
  };
  /** Smaller choices beside the main one. */
  const choices = (...items: Choice[]) => {
    const more = $('.more');
    more.replaceChildren(
      ...items.map(([label, does]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'soft';
        button.textContent = label;
        button.addEventListener('click', does);
        return button;
      }),
    );
  };
  const quiet = () => {
    mic?.stop();
    mic = null;
  };

  function go(to: number) {
    quiet();
    step = to;
    const now = STEPS[to] as (typeof STEPS)[number];
    page.innerHTML = now.html;
    page.classList.remove('in');
    void page.offsetWidth;
    page.classList.add('in');
    eyes.mood(now.mood);
    back.hidden = to === 0;
    for (const [i, dot] of [...host.querySelectorAll('footer li')].entries()) dot.classList.toggle('on', i === to);
    primary('Continue', () => go(step + 1));
    if (to === CODE) code();
    if (to === HEAR) ready();
    if (to === CALL) call();
    if (to !== CODE || letIn) next.focus();
  }

  function code() {
    const form = $<HTMLFormElement>('.enter');
    if (letIn) return form.remove();
    const field = $<HTMLInputElement>('#code');
    field.focus();
    const enter = async () => {
      if (!field.value.trim()) return field.focus();
      next.disabled = true;
      const answer = await bridge.letIn(field.value);
      next.disabled = false;
      letIn = answer === 'good';
      if (letIn) return go(1);
      eyes.mood('failed');
      say('.wrong', answer === 'bad' ? "That code didn't work." : "Argo Dive can't be reached. Check your internet.");
      field.select();
    };
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void enter();
    });
    $('.code').addEventListener('click', bridge.getCode);
    primary('Continue', () => void enter());
  }

  function ready() {
    eyes.mood('ready');
    say('.heard', '');
    say('.status', '');
    primary('Start listening', () => void listen());
    choices(["I'd rather type", () => go(CALL)]);
  }

  async function listen() {
    say('.heard', '');
    say('.status', 'Listening');
    choices();
    primary('Done talking', () => void finish(false));
    let spoke = false;
    words = (text) => {
      spoke ||= text !== '';
      say('.heard', text);
    };
    void bridge.talk().then((ready) => {
      if (ready || step !== HEAR || !mic) return;
      quiet();
      stuck('Voice could not be downloaded. Check your internet.');
    });
    try {
      const opened = await openMic(bridge.sound, eyes.voice, () => spoke && void finish(true), settings.microphone);
      if (step !== HEAR) return opened.stop();
      mic = opened;
      eyes.mood('listening');
    } catch (error) {
      const blocked = (error as Error).name === 'NotAllowedError';
      stuck(blocked ? 'Your microphone is blocked.' : 'No microphone was found.', ...(blocked ? ([['Allow it', bridge.allowMic]] as Choice[]) : []));
    }
  }
  function stuck(why: string, ...fixes: Choice[]) {
    eyes.mood('failed');
    say('.status', why);
    primary('Try again', () => void listen());
    choices(...fixes, ["I'd rather type", () => go(CALL)]);
  }
  let words: (text: string) => void = () => {};
  bridge.onWords((text) => words(text));

  async function finish(paused: boolean) {
    if (!mic) return;
    quiet();
    words = () => {};
    const text = await bridge.heard(paused);
    if (step !== HEAR) return;
    if (!text) return stuck("I didn't hear anything.");
    eyes.mood('asking');
    say('.heard', text);
    say('.status', 'Did I get that right?');
    primary("Yes, that's it", () => go(CALL));
    choices(['Try again', () => void listen()], ...(settings.voice === 'small' ? ([['Not quite', offer]] as Choice[]) : []));
  }

  function offer() {
    eyes.mood('ready');
    say('.status', 'I can learn more accents with one 490 MB download. It works best on a fairly quick computer.');
    primary('Download it', () => void better());
    choices(['Keep this one', () => go(CALL)]);
  }
  async function better() {
    eyes.mood('working');
    next.disabled = true;
    choices();
    loading = (part) => part !== undefined && say('.status', `Downloading, ${Math.round(part * 100)}%`);
    say('.status', 'Downloading');
    const good = await bridge.voice('large');
    loading = () => {};
    next.disabled = false;
    if (step !== HEAR) return;
    if (good) {
      settings.voice = 'large';
      return ready();
    }
    eyes.mood('failed');
    say('.status', 'The download failed. Check your internet.');
    primary('Try again', () => void better());
    choices(['Keep this one', () => go(CALL)]);
  }
  /** The first voice arrives by itself while the person reads. */
  let loading: (part: number | undefined) => void = () => {};
  bridge.onLoading((part) => {
    loading(part);
    if (step === HEAR && mic) say('.status', part === undefined ? 'Listening' : `Getting voice ready, ${Math.round(part * 100)}%`);
  });

  let called = () => {};
  bridge.onCalled(() => called());
  function call() {
    const keys = $('.keys');
    keys.innerHTML = keyNames(settings.shortcut, mac)
      .map((key) => `<kbd>${key}</kbd>`)
      .join('');
    called = () => {
      if (step !== CALL) return;
      keys.classList.add('down');
      eyes.mood('done');
      say('.status', "That's it. I hide when you don't need me, and those keys bring me back.");
    };
    primary('Finish', () => bridge.finish(''));
    for (const idea of page.querySelectorAll('.ideas button')) idea.addEventListener('click', () => bridge.finish(idea.textContent ?? ''));
  }

  back.addEventListener('click', () => go(step - 1));
  next.addEventListener('click', () => act());
  go(0);
}
