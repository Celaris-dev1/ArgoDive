/** What Dive draws over the screen: its own cursor, and marks that point things out. */
import type { Drawing, Mark, Rect } from './state.ts';

const SVG = 'http://www.w3.org/2000/svg';
const CURSOR = `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M5.8 3.6 27 12.7c2.3 1 2.1 4.3-.3 5l-7.2 2.1c-.8.2-1.4.8-1.7 1.6l-2.7 7c-.9 2.3-4.2 2.2-4.9-.2L3.1 6.5c-.5-1.9 1-3.7 2.7-2.9Z" fill="#ff7a2f" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/></svg>`;
/** Long enough to follow with the eye; the work underneath never waits for it. */
const GLIDE_MS = 230;

export function mountOverlay(host: HTMLElement) {
  host.innerHTML = `<svg class="marks" aria-hidden="true"></svg><div class="notes"></div><div class="cursor">${CURSOR}</div>`;
  const marks = host.querySelector('.marks') as SVGSVGElement;
  const notes = host.querySelector('.notes') as HTMLElement;
  const cursor = host.querySelector('.cursor') as HTMLElement;
  const queue: { at: Rect; press: boolean }[] = [];
  let moving = false;
  let shown = false;

  async function next() {
    const step = queue.shift();
    if (!step) {
      moving = false;
      return;
    }
    moving = true;
    const [x, y] = [step.at.x + step.at.w / 2, step.at.y + step.at.h / 2];
    if (!shown) {
      cursor.style.transition = 'none';
      cursor.style.transform = `translate(${x + 60}px, ${y + 90}px)`;
      void cursor.offsetWidth;
      cursor.style.transition = '';
      shown = true;
      cursor.classList.add('on');
    }
    // A long queue means the work is ahead, so the cursor hurries.
    const ms = GLIDE_MS / Math.max(queue.length / 2, 1);
    cursor.style.setProperty('--glide', `${ms}ms`);
    cursor.style.transform = `translate(${x}px, ${y}px)`;
    await new Promise((done) => setTimeout(done, ms));
    if (step.press) ping(x, y);
    void next();
  }

  function ping(x: number, y: number) {
    const ring = document.createElement('i');
    ring.className = 'ping';
    ring.style.left = `${x}px`;
    ring.style.top = `${y}px`;
    host.append(ring);
    setTimeout(() => ring.remove(), 600);
  }

  function stroke(d: string, order: number) {
    for (const layer of ['under', 'over']) {
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('d', d);
      path.setAttribute('class', layer);
      path.setAttribute('pathLength', '1');
      path.style.animationDelay = `${order * 180}ms`;
      marks.append(path);
    }
  }

  function clear() {
    marks.replaceChildren();
    notes.replaceChildren();
  }

  function draw(all: Mark[], avoid: Rect[]) {
    clear();
    const taken: Rect[] = all.map((mark) => mark.at);
    for (const [order, mark] of all.entries()) {
      const { x, y, w, h } = mark.at;
      if (mark.kind === 'circle') stroke(loop(mark.at), order);
      if (mark.kind === 'underline') stroke(`M${x} ${y + h + 4}Q${x + w / 2} ${y + h + 9} ${x + w} ${y + h + 3}`, order);
      if (!mark.text && mark.kind !== 'arrow') continue;
      const note = document.createElement('p');
      note.textContent = mark.text;
      note.style.animationDelay = `${order * 180 + 120}ms`;
      notes.append(note);
      const place = room(mark.at, note.offsetWidth, note.offsetHeight, taken, avoid, host.clientWidth, host.clientHeight);
      note.style.left = `${place.x}px`;
      note.style.top = `${place.y}px`;
      if (!mark.text) note.remove();
      taken.push(place);
      stroke(arrow(place, mark.at, mark.kind === 'circle' ? 14 : 6), order);
    }
  }

  return {
    draw(drawing: Drawing) {
      if (drawing.type === 'marks') draw(drawing.marks, drawing.avoid);
      else if (drawing.type === 'clear') clear();
      else if (drawing.type === 'hide') {
        queue.length = 0;
        shown = false;
        cursor.classList.remove('on');
      } else {
        queue.push(drawing);
        if (!moving) void next();
      }
    },
  };
}

/** One loose turn around a thing, its ends crossing the way a hand does it. */
function loop({ x, y, w, h }: Rect): string {
  const [cx, cy, a, b] = [x + w / 2, y + h / 2, w / 2 + 12, h / 2 + 10];
  const at = (turn: number, grow: number) => {
    const angle = turn * Math.PI * 2 - 2.2;
    // Between an ellipse and a box, so wide targets are not cut at the corners.
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const soft = (v: number) => Math.sign(v) * Math.abs(v) ** 0.7;
    return `${(cx + soft(c) * a * grow).toFixed(1)} ${(cy + soft(s) * b * grow).toFixed(1)}`;
  };
  let d = `M${at(0, 1.05)}`;
  for (let i = 1; i <= 44; i++) d += `L${at(i / 40, 1.05 - (i / 44) * 0.07)}`;
  return d;
}

/** A spot for the note near its target: on the screen, clear of other notes and targets, and over as little of the app as possible. */
export function room(at: Rect, w: number, h: number, taken: readonly Rect[], avoid: readonly Rect[], width: number, height: number): Rect {
  const [cx, cy] = [at.x + at.w / 2, at.y + at.h / 2];
  let best: Rect | null = null;
  let least = Number.POSITIVE_INFINITY;
  for (const gap of [44, 100, 160, 230]) {
    const [left, right, above, below] = [at.x - gap - w, at.x + at.w + gap, at.y - gap - h, at.y + at.h + gap];
    for (const [x, y] of [
      [cx - w / 2, above],
      [right, cy - h / 2],
      [left, cy - h / 2],
      [cx - w / 2, below],
      [right, above],
      [left, above],
      [right, below],
      [left, below],
    ] as const) {
      const spot = { x, y, w, h };
      if (x < 8 || y < 8 || x + w > width - 8 || y + h > height - 8) continue;
      const cost = gap * 8 + covered(spot, avoid, 0) + covered(spot, taken, 10) * 50;
      if (cost < least) [best, least] = [spot, cost];
    }
  }
  const clamp = (v: number, max: number) => Math.max(8, Math.min(v, max));
  return best ?? { x: clamp(cx - w / 2, width - w - 8), y: clamp(at.y - 44 - h, height - h - 8), w, h };
}

/** How many pixels of the others a spot would hide, counting `gap` around each. */
function covered(spot: Rect, others: readonly Rect[], gap: number): number {
  let sum = 0;
  for (const o of others) {
    const across = Math.min(spot.x + spot.w, o.x + o.w + gap) - Math.max(spot.x, o.x - gap);
    const down = Math.min(spot.y + spot.h, o.y + o.h + gap) - Math.max(spot.y, o.y - gap);
    if (across > 0 && down > 0) sum += across * down;
  }
  return sum;
}

function edge(r: Rect, tx: number, ty: number, gap: number): [number, number] {
  const [cx, cy] = [r.x + r.w / 2, r.y + r.h / 2];
  const [dx, dy] = [tx - cx, ty - cy];
  const scale = Math.min((r.w / 2 + gap) / Math.max(Math.abs(dx), 0.01), (r.h / 2 + gap) / Math.max(Math.abs(dy), 0.01));
  return [cx + dx * scale, cy + dy * scale];
}

function arrow(from: Rect, to: Rect, gap: number): string {
  const [ax, ay] = edge(from, to.x + to.w / 2, to.y + to.h / 2, 5);
  const [bx, by] = edge(to, from.x + from.w / 2, from.y + from.h / 2, gap);
  const [dx, dy] = [bx - ax, by - ay];
  const [mx, my] = [ax + dx / 2 - dy * 0.18, ay + dy / 2 + dx * 0.18];
  const turn = Math.atan2(by - my, bx - mx);
  const barb = (side: number) => `${(bx - 13 * Math.cos(turn + side)).toFixed(1)} ${(by - 13 * Math.sin(turn + side)).toFixed(1)}`;
  return `M${ax.toFixed(1)} ${ay.toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}M${barb(0.5)}L${bx.toFixed(1)} ${by.toFixed(1)}L${barb(-0.5)}`;
}
