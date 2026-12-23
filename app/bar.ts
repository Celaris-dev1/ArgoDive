import { createDiver } from './diver.ts';
import { createWater } from './water.ts';
import { startMic } from './mic.ts';
import type { Mic } from './mic.ts';
import type { BarBridge, BarState } from './state.ts';

const ICONS = {
  mic: '<path d="M12 4a3 3 0 0 0-3 3v4a3 3 0 0 0 6 0V7a3 3 0 0 0-3-3Z"/><path d="M6 11a6 6 0 0 0 12 0M12 17v3"/>',
  send: '<path d="M12 19V6M6.5 11.5 12 6l5.5 5.5"/>',
  close: '<path d="m7 7 10 10M17 7 7 17"/>',
};
const icon = (name: keyof typeof ICONS) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

export interface BarOptions {
  bridge: BarBridge;
  /** Replaced in the preview, where there is no microphone. */
  mic?: (onSound: (samples: Float32Array) => void, onLevel: (level: number) => void, onQuiet: () => void) => Promise<Mic>;
}

export function mountBar(host: HTMLElement, { bridge, mic: openMic = startMic }: BarOptions) {
  host.innerHTML = `
    <div class="bar" data-mode="rest">
      <button class="face" type="button" aria-label="Open Argo Dive"></button>
      <form class="tank">
        <canvas aria-hidden="true"></canvas>
        <p class="text" role="status"></p>
        <div class="line">
          <textarea rows="1" aria-label="What do you want done?" autocomplete="off" spellcheck="false"></textarea>
          <button class="round mic" type="button" aria-label="Talk">${icon('mic')}</button>
          <button class="round send" type="submit" aria-label="Send">${icon('send')}</button>
        </div>
        <div class="choice"><button class="no" type="button">Don't</button><button class="yes" type="button">Go ahead</button></div>
        <button class="round stop" type="button" aria-label="Stop"><i></i></button>
        <button class="round close" type="button" aria-label="Close">${icon('close')}</button>
      </form>
    </div>`;
  const $ = <T extends HTMLElement>(selector: string) => host.querySelector(selector) as T;
  const bar = $('.bar');
  const tank = $<HTMLFormElement>('.tank');
  const text = $('.text');
  const input = $<HTMLTextAreaElement>('textarea');
  const diver = createDiver($('.face'));
  const water = createWater($<HTMLCanvasElement>('canvas'));
  let state: BarState = { mode: 'rest', text: '', mic: false, input: false, words: '' };
  let mic: Mic | null = null;
  let wantsMic = false;
  let heldSince = 0;

  const typing = () => input.value.trim() !== '' && !state.mic;

  async function setMic(on: boolean) {
    wantsMic = on;
    if (!on) {
      mic?.stop();
      mic = null;
      water.voice(0);
      return;
    }
    if (mic) return;
    try {
      const opened = await openMic(
        (samples) => bridge.sound(samples),
        (level) => water.voice(level),
        () => {
          // Silence ends a tapped request; a held key ends it by letting go.
          if (state.mic && state.words && !heldSince) bridge.submit('');
        },
      );
      if (wantsMic && !mic) mic = opened;
      else opened.stop();
    } catch {
      bridge.mic(false);
    }
  }

  /** The tank grows and shrinks to what it holds instead of jumping. */
  function fit(change: () => void) {
    const from = tank.getBoundingClientRect();
    tank.style.transition = 'none';
    tank.style.width = tank.style.height = '';
    change();
    const to = tank.getBoundingClientRect();
    if (from.width && to.width && (Math.abs(from.width - to.width) > 1 || Math.abs(from.height - to.height) > 1)) {
      tank.style.width = `${from.width}px`;
      tank.style.height = `${from.height}px`;
      void tank.offsetWidth;
      tank.style.transition = '';
      tank.style.width = `${to.width}px`;
      tank.style.height = `${to.height}px`;
    }
    void tank.offsetWidth;
    tank.style.transition = '';
    const box = bar.getBoundingClientRect();
    if (state.mode === 'rest') {
      // The tank sinks out of sight first; then only the robot can be clicked.
      setTimeout(() => {
        const face = $('.face').getBoundingClientRect();
        if (state.mode === 'rest') bridge.area({ x: face.x - 6, y: face.y - 16, w: face.width + 12, h: face.height + 16 });
      }, 420);
      return;
    }
    const width = Math.max(from.width, to.width) + 40;
    bridge.area({
      x: box.left + box.width / 2 - width / 2 - 24,
      y: box.bottom - Math.max(from.height, to.height) - 52,
      w: width + 48,
      h: Math.max(from.height, to.height) + 76,
    });
  }

  function show(next: BarState) {
    const before = state;
    state = next;
    const listening = next.mic;
    fit(() => {
      bar.dataset.mode = next.mode;
      bar.classList.toggle('listening', listening);
      bar.classList.toggle('open', next.input);
      text.textContent = next.text;
      if (listening) input.value = next.words;
      else if (!next.input || (before.mode !== next.mode && next.mode !== 'ready')) input.value = '';
      input.placeholder =
        next.loading !== undefined
          ? `Getting voice ready, ${Math.round(next.loading * 100)}%`
          : listening
            ? 'Listening'
            : next.mode === 'asking'
              ? 'Your answer'
              : next.mode === 'working'
                ? 'What should change?'
                : 'What do you want done?';
      bar.classList.toggle('typing', typing());
    });
    if (listening) input.scrollTop = input.scrollHeight;
    diver.mood(next.mode, listening);
    if (next.mode !== 'working') diver.look(0, 0);
    if (listening) water.fill(0.3, 0.4);
    else if (next.mode === 'working') water.fill(0.34, 1);
    else if (next.mode === 'ready' || next.mode === 'asking' || next.mode === 'confirm') water.fill(0.16, 0);
    else water.fill(0, 0);
    if (listening !== before.mic) void setMic(listening);
    if (next.input && (!before.input || before.mode !== next.mode)) input.focus();
    if (next.mode === 'confirm' && before.mode !== 'confirm') $('.yes').focus();
  }

  const submit = () => {
    const value = input.value.trim();
    if (value || state.words) bridge.submit(value);
  };
  tank.addEventListener('submit', (event) => {
    event.preventDefault();
    submit();
  });
  input.addEventListener('keydown', (event) => {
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
      bridge.typing();
    }
    fit(() => bar.classList.toggle('typing', typing()));
  });
  $('.face').addEventListener('click', () => bridge.open());
  $('.mic').addEventListener('click', () => bridge.mic(!state.mic));
  $('.stop').addEventListener('click', () => bridge.stop());
  $('.close').addEventListener('click', () => bridge.close());
  $('.yes').addEventListener('click', () => bridge.confirm(true));
  $('.no').addEventListener('click', () => bridge.confirm(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if ((state.mode === 'working' && !state.input) || state.mode === 'asking' || state.mode === 'confirm') bridge.stop();
      else bridge.close();
    }
    // The shortcut's own key keeps repeating while it is held.
    if (event.code === 'Space' && event.ctrlKey) {
      event.preventDefault();
      if (!heldSince && event.repeat && state.mic) heldSince = performance.now();
    }
  });
  document.addEventListener('keyup', (event) => {
    if (event.code !== 'Space' || !heldSince) return;
    heldSince = 0;
    if (state.mic) bridge.submit('');
  });

  bridge.onLook(diver.look);
  bridge.onState(show);
  show(state);
}
