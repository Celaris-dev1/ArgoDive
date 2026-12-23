/** Argo's robot in a diving mask. Its eyes carry the state, so it reads at 40 pixels. */
import type { Mode } from './state.ts';

const ART = `
<svg viewBox="0 0 68 64" aria-hidden="true">
  <defs>
    <linearGradient id="dv-body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff9a52"/><stop offset="1" stop-color="#ff6a1f"/></linearGradient>
    <linearGradient id="dv-glass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0c3a45"/><stop offset="1" stop-color="#04161c"/></linearGradient>
  </defs>
  <path d="M61 41V13" stroke="#0f4653" stroke-width="6" stroke-linecap="round" fill="none"/>
  <path d="M61 14V9" stroke="#ff7a2f" stroke-width="6" stroke-linecap="round" fill="none"/>
  <path d="M61 40c0 7-5 9-11 9" stroke="#0f4653" stroke-width="6" stroke-linecap="round" fill="none"/>
  <rect x="3" y="8" width="54" height="50" rx="18" fill="url(#dv-body)"/>
  <rect x="7" y="19" width="46" height="26" rx="13" fill="#0f4653"/>
  <rect x="10" y="22" width="40" height="20" rx="10" fill="url(#dv-glass)"/>
  <g class="dv-look">
    <g class="dv-open" fill="#7cffb2"><rect x="20" y="26" width="6" height="12" rx="3"/><rect x="34" y="26" width="6" height="12" rx="3"/></g>
    <g class="dv-happy" fill="none" stroke="#7cffb2" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><path d="M18.5 34.5 23 29.5l4.5 5"/><path d="M32.5 34.5 37 29.5l4.5 5"/></g>
  </g>
  <path d="M17 26.5c1.5-1.7 3-2.2 5-2.2" stroke="#fff" stroke-opacity=".45" stroke-width="1.8" stroke-linecap="round" fill="none"/>
</svg>`;

export interface Diver {
  mood(mode: Mode, listening: boolean): void;
  /** Turns the eyes; each value runs from -1 to 1. */
  look(x: number, y: number): void;
}

export function createDiver(host: HTMLElement): Diver {
  host.classList.add('diver');
  host.innerHTML = ART;
  const eyes = host.querySelector<SVGGElement>('.dv-look');
  return {
    mood(mode, listening) {
      host.dataset.mood = listening ? 'listening' : mode;
    },
    look(x, y) {
      if (eyes) eyes.style.transform = `translate(${x * 4}px, ${y * 2}px)`;
    },
  };
}
