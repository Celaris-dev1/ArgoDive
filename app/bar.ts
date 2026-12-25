import { createEyes } from './eyes.ts';
import type { Mood } from './eyes.ts';
import { startMic } from './mic.ts';
import type { Mic } from './mic.ts';
import { REST, SETTINGS } from './state.ts';
import type { BarBridge, BarState, Settings, Spot } from './state.ts';
import { createVoice } from './voice.ts';
import type { Voice } from './voice.ts';

const ICONS = {
  mic: '<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.8 11.5a6.2 6.2 0 0 0 12.4 0M12 17.7v3"/>',
  send: '<path d="M12 19V5.5M6 11.5l6-6 6 6"/>',
  close: '<path d="m7 7 10 10M17 7 7 17"/>',
};
const icon = (name: keyof typeof ICONS) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

/** As many steps as can be taken in at a glance. */
const MOST_STEPS = 6;

export interface BarOptions {
  bridge: BarBridge;
  /** Replaced in the preview, where there is no microphone. */
  mic?: (...args: [...Required<Parameters<typeof startMic>>, signal: AbortSignal]) => Promise<Mic>;
  /** Replaced on a phone, where a page cannot speak. */
  voice?: Voice;
  /** What a press on the eyes does. On a phone it also puts Dive away, because there is no key for that. */
  eyes?: () => void;
}

/** The label of the button that agrees: "Send the email to Ada" is agreed to with "Send". */
export function agreeLabel(about: string): string {
  const verb = /^[A-Z][a-z]+/.exec(about)?.[0];
  return verb && !['Do', 'Are', 'Is', 'The', 'This', 'I', 'It', 'You', 'Your', 'Should', 'Can'].includes(verb) ? verb : 'Go ahead';
}

function hint(state: BarState): string {
  if (state.loading !== undefined) return `Getting voice ready, ${Math.round(state.loading * 100)}%`;
  if (state.mic) return state.numbers ? 'Say a number' : 'Listening';
  if (state.mode === 'asking') return 'Your answer';
  if (state.mode === 'working') return 'What should change?';
  if (state.numbers) return 'Which number?';
  return 'What do you want done?';
}

export function mountBar(host: HTMLElement, { bridge, mic: openMic = startMic, voice = createVoice(), eyes: faced = bridge.open }: BarOptions) {
  host.innerHTML = `
    <div class="bar" data-mode="rest" data-spot="bottom">
      <form class="head">
        <div class="visor">
          <button class="face" type="button"></button>
          <div class="body">
            <ol class="steps"></ol>
            <p class="text" role="status"></p>
            <p class="deaf"><span></span><button class="link allow" type="button">Allow it</button></p>
            <textarea rows="1" autocomplete="off" spellcheck="false"></textarea>
            <div class="choice"><button class="soft no" type="button">Don't</button><button class="strong yes" type="button"></button></div>
          </div>
          <div class="tools">
            <button class="soft again" type="button">Try again</button>
            <button class="strong choose" type="button">Choose an AI</button>
            <button class="round mic" type="button" aria-label="Talk">${icon('mic')}</button>
            <button class="round send" type="submit" aria-label="Send">${icon('send')}</button>
            <button class="round stop" type="button" aria-label="Stop"><i></i></button>
            <button class="round close" type="button" aria-label="Close">${icon('close')}</button>
          </div>
          <span class="load" aria-hidden="true"></span>
        </div>
      </form>
    </div>`;
  const $ = <T extends HTMLElement>(selector: string) => host.querySelector(selector) as T;
  const bar = $('.bar');
  const head = $<HTMLFormElement>('.head');
  const visor = $('.visor');
  const face = $<HTMLButtonElement>('.face');
  const text = $('.text');
  const input = $<HTMLTextAreaElement>('textarea');
  const steps = $('.steps');
  const eyes = createEyes(face);
  let state: BarState = REST;
  let settings: Settings = SETTINGS;
  let mic: Mic | null = null;
  /** The microphone takes a moment to open, and the person may change their mind meanwhile. */
  let opening: AbortController | null = null;
  let holding = false;

  // Silence ends a tapped request; a held key ends it by letting go.
  bridge.onOver(() => {
    if (settings.autoSend && state.mic && state.words && !holding) bridge.submit('', true);
  });

  async function setMic(on: boolean) {
    if (!on) {
      opening?.abort();
      opening = null;
      mic?.stop();
      mic = null;
      eyes.voice(0);
      return;
    }
    if (mic || opening) return;
    const { signal } = (opening = new AbortController());
    try {
      const opened = await openMic(
        // Dive does not listen to itself.
        (samples) => voice.talking() || bridge.sound(samples),
        (level) => eyes.voice(level),
        settings.microphone,
        signal,
      );
      if (signal.aborted) return opened.stop();
      opening = null;
      mic = opened;
      // Only from now on is anything heard.
      input.placeholder = hint(state);
      eyes.mood(mood(state));
    } catch (error) {
      if (signal.aborted) return;
      opening = null;
      bridge.deaf((error as Error).name === 'NotAllowedError' ? 'blocked' : 'missing');
    }
  }

  /** The head stretches to what it holds instead of jumping, and its contents keep their final shape meanwhile. */
  function fit(change: () => void) {
    const from = head.getBoundingClientRect();
    head.style.transition = 'none';
    head.style.width = head.style.height = visor.style.width = visor.style.height = '';
    change();
    const to = head.getBoundingClientRect();
    const inner = visor.getBoundingClientRect();
    visor.style.width = `${inner.width}px`;
    visor.style.height = `${inner.height}px`;
    head.style.width = `${from.width}px`;
    head.style.height = `${from.height}px`;
    void head.offsetWidth;
    head.style.transition = '';
    head.style.width = `${to.width}px`;
    head.style.height = `${to.height}px`;
    report(from, to);
  }
  let shrink: ReturnType<typeof setTimeout> | undefined;
  /** Only the head can be clicked. It gives up the space it leaves once it has left it. */
  function report(from: DOMRect, to: DOMRect) {
    clearTimeout(shrink);
    const area = ({ x, y, width, height }: DOMRect) => bridge.area({ x: x - 32, y: y - 32, w: width + 64, h: height + 64 });
    if (!head.getAnimations().some((each) => each instanceof CSSTransition)) return area(to);
    const [left, top] = [Math.min(from.left, to.left), Math.min(from.top, to.top)];
    area(new DOMRect(left, top, Math.max(from.right, to.right) - left, Math.max(from.bottom, to.bottom) - top));
    const timer = (shrink = setTimeout(async () => {
      // A slow machine may still be moving it.
      await Promise.allSettled(document.getAnimations().flatMap((each) => (each instanceof CSSTransition ? [each.finished] : [])));
      if (shrink === timer) area(head.getBoundingClientRect());
    }, 480));
  }

  const mood = (s: BarState): Mood => {
    if (s.mic && mic) return 'listening';
    if (s.mic) return 'ready';
    if (s.held && s.mode === 'working') return 'held';
    return s.mode === 'confirm' ? 'asking' : s.mode;
  };

  function show(next: BarState) {
    const before = state;
    state = next;
    const entered = before.mode !== next.mode || before.input !== next.input;
    fit(() => {
      bar.dataset.mode = next.mode;
      bar.classList.toggle('listening', next.mic);
      bar.classList.toggle('open', next.input);
      bar.classList.toggle('away', next.away === true);
      bar.classList.toggle('loading', next.loading !== undefined && next.input);
      bar.classList.toggle('deafened', Boolean(next.deaf) && next.input);
      bar.classList.toggle('blocked', next.deaf === 'blocked');
      bar.classList.toggle('unwise', next.fix === 'ai');
      // The newest one is what the bar already says while it works.
      const did = (next.steps ?? []).slice(0, next.mode === 'working' ? -1 : undefined);
      steps.replaceChildren(...did.slice(-MOST_STEPS).map((step) => Object.assign(document.createElement('li'), { textContent: step })));
      bar.style.setProperty('--loaded', String(next.loading ?? 0));
      text.textContent = next.held && next.mode === 'working' ? 'Paused while you use the mouse' : next.text;
      $('.deaf span').textContent = next.deaf === 'blocked' ? 'Your microphone is blocked.' : 'No microphone was found.';
      $('.yes').textContent = agreeLabel(next.text);
      if (next.mic) input.value = next.words;
      else if (!next.input || (entered && next.mode !== 'ready')) input.value = '';
      input.ariaLabel = hint(next);
      input.placeholder = next.mic && !mic && next.loading === undefined ? '' : input.ariaLabel;
      face.ariaLabel = next.mode === 'working' ? 'Change something' : 'Talk to Dive';
      bar.classList.toggle('typing', !next.mic && input.value.trim() !== '');
      if (entered) {
        visor.classList.remove('enter');
        void visor.offsetWidth;
        visor.classList.add('enter');
      }
    });
    if (next.mic) input.scrollTop = input.scrollHeight;
    eyes.mood(mood(next));
    if (next.mode === 'rest' || next.mode === 'ready') voice.hush();
    else if (settings.speak && before.mode !== next.mode && next.mode !== 'working') voice.say(next.text);
    if (next.mic !== before.mic) void setMic(next.mic);
    if (next.input && entered) input.focus();
    if (next.mode === 'confirm' && before.mode !== 'confirm') $('.yes').focus();
  }

  /** How far the up key has gone back, counted from the newest request. */
  let back = 0;
  function recall(by: number) {
    const all = state.recent ?? [];
    const to = Math.min(Math.max(back + by, 0), all.length);
    if (to === back) return;
    back = to;
    input.value = all[all.length - back] ?? '';
    input.dispatchEvent(new Event('input'));
  }
  const submit = () => {
    back = 0;
    const value = input.value.trim();
    if (value || state.words) bridge.submit(value);
  };
  head.addEventListener('submit', (event) => {
    event.preventDefault();
    submit();
  });
  input.addEventListener('keydown', (event) => {
    const older = event.key === 'ArrowUp' && (back > 0 || !input.value.trim());
    if (state.mode === 'ready' && (older || (event.key === 'ArrowDown' && back > 0))) {
      event.preventDefault();
      return recall(older ? 1 : -1);
    }
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    submit();
  });
  input.addEventListener('input', () => {
    // Typing takes over from talking.
    if (state.mic) {
      state = { ...state, mic: false };
      void setMic(false);
      bar.classList.remove('listening');
      eyes.mood(mood(state));
      bridge.typing();
    }
    fit(() => bar.classList.toggle('typing', input.value.trim() !== ''));
  });

  // The face opens Dive when it is clicked and carries the bar along when it is dragged.
  let grab: { x: number; y: number; moved: boolean } | null = null;
  face.addEventListener('pointerdown', (event) => {
    grab = { x: event.screenX, y: event.screenY, moved: false };
    face.setPointerCapture(event.pointerId);
  });
  face.addEventListener('pointermove', (event) => {
    if (!grab) return;
    const [x, y] = [event.screenX - grab.x, event.screenY - grab.y];
    // A finger is never quite still.
    if (!grab.moved && Math.hypot(x, y) < (event.pointerType === 'touch' ? 24 : 5)) return;
    grab.moved = true;
    bridge.drag(x, y, false);
  });
  const drop = (event: PointerEvent) => {
    if (grab?.moved) bridge.drag(event.screenX - grab.x, event.screenY - grab.y, true);
  };
  face.addEventListener('pointerup', drop);
  face.addEventListener('pointercancel', drop);
  face.addEventListener('click', () => {
    const moved = grab?.moved;
    grab = null;
    if (!moved) faced();
  });

  const press = (selector: string, act: () => void) => $(selector).addEventListener('click', act);
  press('.mic', () => (state.mode === 'done' || state.mode === 'failed' ? bridge.open() : bridge.mic(!state.mic)));
  press('.stop', bridge.stop);
  press('.close', bridge.close);
  press('.again', bridge.again);
  press('.choose', bridge.chooseAi);
  press('.allow', bridge.allowMic);
  press('.yes', () => bridge.confirm(true));
  press('.no', () => bridge.confirm(false));
  const near = (on: boolean) => {
    bridge.reading(on);
    fit(() => bar.classList.toggle('near', on));
  };
  head.addEventListener('pointerenter', () => near(true));
  head.addEventListener('pointerleave', () => near(false));

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if ((state.mode === 'working' && !state.input) || state.mode === 'asking' || state.mode === 'confirm') bridge.stop();
      else bridge.close();
    }
    // The shortcut's own key keeps repeating while it is held.
    if (event.repeat && state.mic && (event.ctrlKey || event.altKey || event.metaKey)) {
      event.preventDefault();
      holding = true;
    }
  });
  document.addEventListener('keyup', () => {
    if (!holding) return;
    holding = false;
    if (state.mic) bridge.submit('');
  });

  bridge.onLook(eyes.look);
  bridge.onState(show);
  bridge.onSpot((spot: Spot) => {
    bar.dataset.spot = spot;
    fit(() => {});
  });
  bridge.onSettings((next) => {
    settings = next;
  });
  show(state);
}
