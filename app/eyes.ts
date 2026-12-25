/** Dive's two eyes. They split into a voice meter while someone talks, and say how things are going the rest of the time. */
export type Mood = 'rest' | 'ready' | 'listening' | 'working' | 'asking' | 'done' | 'failed' | 'held';

export interface Eyes {
  mood(mood: Mood): void;
  /** Each value runs from -1 to 1. */
  look(x: number, y: number): void;
  /** Follows the pointer on the page. */
  follow(x: number, y: number): void;
  /** How loud the person is, 0 to 1. */
  voice(level: number): void;
}

/** The middle bars answer the voice most, the outer ones follow. */
const SHARE = [0.5, 0.85, 1, 0.75, 0.45];

export function createEyes(host: HTMLElement): Eyes {
  host.classList.add('eyes');
  host.innerHTML = `<span class="gaze" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><svg viewBox="0 0 44 24"><path d="M5 15.5 10 9.5l5 6M29 15.5l5-6 5 6"/></svg></span>`;
  const gaze = host.querySelector('.gaze') as HTMLElement;
  const bars = [...host.querySelectorAll('i')];
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let [now, heard, loud, running] = ['rest' as Mood, 0, 0, false];

  function move(time: number) {
    running = now === 'listening';
    if (!running) {
      for (const bar of bars) bar.style.height = '';
      return;
    }
    loud += (heard - loud) * (heard > loud ? 0.45 : 0.16);
    for (const [i, bar] of bars.entries()) {
      const sway = still.matches ? 0 : Math.sin(time / (96 + i * 17) + i * 1.9);
      const height = 5 + loud * 27 * (SHARE[i] ?? 1) * (0.8 + sway * 0.2) + (1 - loud) * (sway + 1);
      bar.style.height = `${height.toFixed(1)}px`;
    }
    requestAnimationFrame(move);
  }

  return {
    mood(mood) {
      now = mood;
      host.dataset.mood = mood;
      if (mood !== 'working') gaze.style.transform = '';
      if (mood === 'listening' && !running) {
        running = true;
        loud = 0;
        requestAnimationFrame(move);
      }
    },
    look(x, y) {
      if (now === 'working') gaze.style.transform = `translate(${x * 6}px, ${y * 3}px)`;
    },
    follow(x, y) {
      if (now === 'listening' || still.matches) return;
      const { left, top, width, height } = host.getBoundingClientRect();
      const lean = (by: number, most: number) => (Math.max(-1, Math.min(by / 400, 1)) * most).toFixed(1);
      gaze.style.transform = `translate(${lean(x - left - width / 2, 6)}px, ${lean(y - top - height / 2, 4)}px)`;
    },
    voice(level) {
      heard = level;
    },
  };
}
