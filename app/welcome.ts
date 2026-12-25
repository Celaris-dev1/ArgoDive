/** The introduction: what Dive is for, whose AI thinks, what it may touch, whether it hears the person, and how to call it. */
import { mountAi } from './ai.ts';
import { createEyes } from './eyes.ts';
import type { Mood } from './eyes.ts';
import { startMic } from './mic.ts';
import type { Mic } from './mic.ts';
import { keyNames } from './state.ts';
import type { Access, WelcomeBridge } from './state.ts';

const LINE = 'Open the calculator and work out 18 times 24';
/** First things to try; each shows a different side of Dive. */
const IDEAS = ['Work out 18 times 24 in the calculator', 'Show me around this app', 'Show numbers'];
/** Without an AI, only simple requests work. */
const SIMPLE = ['Open the calculator', 'What time is it?', 'Show numbers'];

const SKILLS = ['Write a thank-you note to Ada', 'Show me how to change the font', 'What does this error mean?', 'Now make it shorter'];
const RULES = [
  ['I ask before I send, pay, delete or install', "I still make mistakes, so watch me."],
  ['Passwords and card numbers stay yours', 'I stop, and you type them.'],
  ['You can stop me at any moment', 'Press Esc. Moving your mouse makes me wait.'],
  ['My AI sees the window I work in', 'Only while I work. Your voice never leaves this computer.'],
];

type Name = 'hello' | 'ai' | 'access' | 'safety' | 'hear' | 'call';
const STEPS: Record<Name, { mood: Mood; html: string }> = {
  hello: {
    mood: 'ready',
    html: `<h1>Hi, I'm Dive</h1><p class="lead">Tell me what you want done, and I do it in the apps you already use.</p>
      <ul class="skills">${SKILLS.map((each) => `<li>${each}</li>`).join('')}</ul>`,
  },
  ai: { mood: 'ready', html: '<h1>Choose my AI</h1><p class="lead">It does the thinking. You can change it later.</p><div class="choose"></div>' },
  access: {
    mood: 'asking',
    html: `<h1>Let me see and click</h1><p class="lead">Your Mac wants you to turn these on for Argo Dive.</p>
      <ul class="access"><li data-need="see"><span>Screen Recording</span><button class="soft" type="button">Open</button></li>
      <li data-need="use"><span>Accessibility</span><button class="soft" type="button">Open</button></li></ul>`,
  },
  safety: { mood: 'asking', html: `<h1>You stay in charge</h1><ul class="rules">${RULES.map(([title, text]) => `<li><b>${title}</b><span>${text}</span></li>`).join('')}</ul>` },
  hear: {
    mood: 'ready',
    html: `<h1>Can I hear you?</h1><p class="lead">Say this out loud:</p><p class="line">${LINE}</p>
      <div class="hearing" aria-live="polite"><p class="heard"></p><p class="status"></p></div>
      <div class="others"></div>`,
  },
  call: {
    mood: 'ready',
    html: `<h1>Call me any time</h1><p class="lead">Press these keys together, then talk. Try it now.</p>
      <p class="keys"></p><p class="status" role="status"></p>
      <div class="ideas"><p>Something to start with</p></div>`,
  },
};
type Choice = [label: string, does: () => void];

export async function mountWelcome(host: HTMLElement, bridge: WelcomeBridge, mac: boolean, openMic: typeof startMic = startMic) {
  const { settings, ...now } = await bridge.load();
  const steps: Name[] = ['hello', 'ai', ...(mac ? (['access'] as const) : []), 'safety', 'hear', 'call'];
  host.innerHTML = `
    <main class="page welcome">
      <aside><div class="head"><div class="face"></div></div></aside>
      <section></section>
      <footer><button class="back soft" type="button">Back</button><ol aria-hidden="true">${steps.map(() => '<li></li>').join('')}</ol><button class="next strong" type="button"></button></footer>
    </main>`;
  const $ = <T extends HTMLElement>(selector: string) => host.querySelector(selector) as T;
  const eyes = createEyes($('.face'));
  const [page, back, next] = [$('section'), $<HTMLButtonElement>('.back'), $<HTMLButtonElement>('.next')];
  let step: Name = 'hello';
  let mic: Mic | null = null;
  let works = now.ai.from !== 'none';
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
    const more = $('.others');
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

  const by = (way: number) => go(steps[steps.indexOf(step) + way] ?? 'call');
  function go(to: Name) {
    quiet();
    clearInterval(watch);
    step = to;
    page.innerHTML = STEPS[to].html;
    page.classList.remove('in');
    void page.offsetWidth;
    page.classList.add('in');
    eyes.mood(STEPS[to].mood);
    back.hidden = to === 'hello';
    for (const [i, dot] of [...host.querySelectorAll('footer li')].entries()) dot.classList.toggle('on', steps[i] === to);
    primary('Continue', () => by(1));
    if (to === 'ai') think();
    if (to === 'access') allow();
    if (to === 'hear') ready();
    if (to === 'call') call();
    if (to !== 'hello') next.focus();
  }

  function think() {
    mountAi($('.choose'), bridge.ai, now, (good) => {
      const first = good && !works;
      works = good;
      if (step !== 'ai') return;
      if (first) eyes.mood('done');
      next.textContent = works ? 'Continue' : 'Decide later';
      next.classList.toggle('strong', works);
      next.classList.toggle('soft', !works);
    });
  }

  let watch: ReturnType<typeof setInterval> | undefined;
  function allow() {
    const look = async () => {
      const has = await bridge.access();
      if (step !== 'access') return;
      for (const row of page.querySelectorAll<HTMLElement>('.access li')) row.classList.toggle('on', has[row.dataset.need as keyof Access]);
      eyes.mood(has.see && has.use ? 'done' : 'asking');
    };
    for (const row of page.querySelectorAll<HTMLElement>('.access li')) row.querySelector('button')?.addEventListener('click', () => bridge.allow(row.dataset.need as keyof Access));
    void look();
    watch = setInterval(() => void look(), 1_000);
  }

  function ready() {
    eyes.mood('ready');
    say('.heard', '');
    say('.status', '');
    primary('Start listening', () => void listen());
    choices(["I'd rather type", () => go('call')]);
  }

  async function listen() {
    say('.heard', '');
    say('.status', 'Listening');
    choices();
    primary('Done talking', () => void finish(false));
    words = (text) => say('.heard', text);
    void bridge.talk().then((ready) => {
      if (ready || step !== 'hear' || !mic) return;
      quiet();
      stuck('Voice could not be downloaded. Check your internet.');
    });
    try {
      const opened = await openMic(bridge.sound, eyes.voice, settings.microphone);
      if (step !== 'hear') return opened.stop();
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
    choices(...fixes, ["I'd rather type", () => go('call')]);
  }
  let words: (text: string) => void = () => {};
  bridge.onWords((text) => words(text));
  bridge.onOver(() => void finish(true));

  async function finish(paused: boolean) {
    if (!mic) return;
    quiet();
    words = () => {};
    const text = await bridge.heard(paused);
    if (step !== 'hear') return;
    if (!text) return stuck("I didn't hear anything.");
    eyes.mood('asking');
    say('.heard', text);
    say('.status', 'Did I get that right?');
    primary("Yes, that's it", () => go('call'));
    choices(['Try again', () => void listen()], ...(settings.voice === 'small' ? ([['Not quite', offer]] as Choice[]) : []));
  }

  function offer() {
    eyes.mood('ready');
    say('.status', 'A 490 MB download makes me better with accents, and with 24 more languages. It needs a fairly quick computer.');
    primary('Download it', () => void better());
    choices(['Keep this one', () => go('call')]);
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
    if (step !== 'hear') return;
    if (good) {
      settings.voice = 'large';
      return ready();
    }
    eyes.mood('failed');
    say('.status', 'The download failed. Check your internet.');
    primary('Try again', () => void better());
    choices(['Keep this one', () => go('call')]);
  }
  /** The first voice arrives by itself while the person reads. */
  let loading: (part: number | undefined) => void = () => {};
  bridge.onLoading((part) => {
    loading(part);
    if (step === 'hear' && mic) say('.status', part === undefined ? 'Listening' : `Getting voice ready, ${Math.round(part * 100)}%`);
  });

  let called = () => {};
  bridge.onCalled(() => called());
  function call() {
    const keys = $('.keys');
    keys.innerHTML = keyNames(settings.shortcut, mac)
      .map((key) => `<kbd>${key}</kbd>`)
      .join('');
    called = () => {
      if (step !== 'call') return;
      keys.classList.add('down');
      eyes.mood('done');
      say('.status', "That's it. I hide when you don't need me, and those keys bring me back.");
    };
    primary('Finish', () => bridge.finish(''));
    for (const idea of works ? IDEAS : SIMPLE) {
      const button = Object.assign(document.createElement('button'), { type: 'button', className: 'soft', textContent: idea });
      button.addEventListener('click', () => bridge.finish(idea));
      $('.ideas').append(button);
    }
  }

  back.addEventListener('click', () => by(-1));
  next.addEventListener('click', () => act());
  document.addEventListener('pointermove', ({ clientX, clientY }) => eyes.follow(clientX, clientY));
  go('hello');
}
