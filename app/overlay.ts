/** What Dive draws over the screen: its own cursor, and marks that point things out. */
import type { Drawing, Mark, Rect } from './state.ts';

const SVG = 'http://www.w3.org/2000/svg';
const CURSOR = `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M7.2 3.9 26 11.7c3 1.2 2.8 5.5-.3 6.4l-5.8 1.6c-.9.3-1.6 1-1.9 1.8l-2.2 5.7c-1.1 3-5.4 2.8-6.3-.2L3.5 8C2.8 5.3 4.7 2.9 7.2 3.9Z" fill="#ff7a2f" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/></svg>`;
/** Long enough to follow with the eye; the work underneath never waits for it. */
const GLIDE_MS = 240;
const BETWEEN_MS = 320;

export function mountOverlay(host: HTMLElement, grab: (on: boolean) => void = () => {}) {
  host.innerHTML = `<svg class="marks" aria-hidden="true"></svg><div class="notes"></div><div class="numbers"></div><i class="hold"></i><div class="cursor">${CURSOR}</div>`;
  const marks = host.querySelector('.marks') as SVGSVGElement;
  const notes = host.querySelector('.notes') as HTMLElement;
  const numbers = host.querySelector('.numbers') as HTMLElement;
  const cursor = host.querySelector('.cursor') as HTMLElement;
  const hold = host.querySelector('.hold') as HTMLElement;
  // Notes are measured to be placed, which needs their real letters.
  void document.fonts.load("550 17px 'Shantell Sans'");
  const queue: Extract<Drawing, { type: 'cursor' }>[] = [];
  let moving = false;
  let shown = false;
  let from = { x: 0, y: 0 };

  async function next() {
    const step = queue.shift();
    if (!step) {
      moving = false;
      return;
    }
    moving = true;
    hold.classList.remove('on');
    // While the person decides, the pointer waits at the corner so the button can be read.
    const part = step.hold ? 0.86 : 0.5;
    const [x, y] = [step.at.x + step.at.w * part, step.at.y + step.at.h * part];
    if (!shown) {
      from = { x: x + 70, y: y + 110 };
      cursor.style.transform = `translate(${from.x}px, ${from.y}px)`;
      shown = true;
      cursor.classList.add('on');
    }
    // A long queue means the work is ahead, so the cursor hurries.
    const ms = GLIDE_MS / Math.max(queue.length / 2, 1);
    // Hands move in slight arcs, and an arc is easier to follow than a jump.
    const bow = Math.min(Math.hypot(x - from.x, y - from.y) * 0.12, 40);
    const angle = Math.atan2(y - from.y, x - from.x) - Math.PI / 2;
    const middle = { x: (from.x + x) / 2 + Math.cos(angle) * bow, y: (from.y + y) / 2 + Math.sin(angle) * bow };
    const at = (p: { x: number; y: number }) => ({ transform: `translate(${p.x}px, ${p.y}px)` });
    await cursor.animate([at(from), { ...at(middle), offset: 0.45 }, at({ x, y })], { duration: ms, easing: 'cubic-bezier(0.3, 0, 0.15, 1)', fill: 'forwards' }).finished;
    from = { x, y };
    if (step.press) press(x, y);
    if (step.hold) {
      Object.assign(hold.style, { left: `${step.at.x - 6}px`, top: `${step.at.y - 6}px`, width: `${step.at.w + 12}px`, height: `${step.at.h + 12}px` });
      hold.classList.add('on');
    }
    void next();
  }

  function press(x: number, y: number) {
    cursor.firstElementChild?.animate([{ scale: 1 }, { scale: 0.78 }, { scale: 1 }], { duration: 200, easing: 'ease-out' });
    const ring = document.createElement('i');
    ring.className = 'ping';
    ring.style.left = `${x}px`;
    ring.style.top = `${y}px`;
    host.append(ring);
    setTimeout(() => ring.remove(), 600);
  }

  function clear() {
    marks.replaceChildren();
    notes.replaceChildren();
    numbers.replaceChildren();
    grab(false);
  }

  function draw(all: Mark[], avoid: Rect[]) {
    clear();
    const targets = all.map((mark) => mark.at);
    const taken: Rect[] = [];
    const ringed = new Set<string>();
    for (const [order, mark] of all.entries()) {
      const { x, y, w, h } = mark.at;
      const group = document.createElementNS(SVG, 'g');
      marks.append(group);
      const stroke = (d: string, delay = 0) => {
        for (const layer of ['under', 'over']) {
          const path = document.createElementNS(SVG, 'path');
          path.setAttribute('d', d);
          path.setAttribute('class', layer);
          path.setAttribute('pathLength', '1');
          path.style.animationDelay = `${order * BETWEEN_MS + delay}ms`;
          group.append(path);
        }
      };
      const key = `${x},${y},${w},${h}`;
      if (mark.kind === 'circle' && !ringed.has(key)) stroke(loop(mark.at));
      if (mark.kind === 'underline') stroke(`M${x} ${y + h + 4}Q${x + w * 0.4} ${y + h + 9} ${x + w} ${y + h + 3}`);
      ringed.add(key);
      if (!mark.text) continue;
      const note = document.createElement('p');
      note.className = 'note';
      if (all.length > 1) note.innerHTML = `<b>${order + 1}</b>`;
      const words = document.createElement('span');
      words.textContent = mark.text.replace(/^\s*\d+[.)]\s*/, '');
      const wipe = document.createElement('button');
      wipe.type = 'button';
      wipe.ariaLabel = 'Remove';
      wipe.innerHTML = '<svg viewBox="0 0 16 16"><path d="m4.5 4.5 7 7M11.5 4.5l-7 7"/></svg>';
      note.append(words, wipe);
      note.style.animationDelay = `${order * BETWEEN_MS + 180}ms`;
      notes.append(note);
      const others = targets.filter((at) => at !== mark.at);
      const place = room(mark.at, note.offsetWidth, note.offsetHeight, [...taken, ...others], avoid, host.clientWidth, host.clientHeight);
      note.style.left = `${place.x}px`;
      note.style.top = `${place.y}px`;
      taken.push(place);
      stroke(line(place, mark.at, mark.kind === 'circle' ? 12 : 6, mark.kind === 'arrow'), 160);
      wipe.addEventListener('click', () => {
        note.remove();
        group.remove();
        grab(false);
      });
    }
  }

  // The layer lets every click through, except on a note.
  let grabbed = false;
  document.addEventListener('pointermove', (event) => {
    const on = (event.target as Element | null)?.closest?.('.note') != null;
    if (on !== grabbed) grab((grabbed = on));
  });

  return {
    draw(drawing: Drawing) {
      if (drawing.type === 'marks') draw(drawing.marks, drawing.avoid);
      else if (drawing.type === 'clear') clear();
      else if (drawing.type === 'numbers') {
        clear();
        numbers.replaceChildren(
          ...drawing.items.map(({ n, at }) => {
            const badge = Object.assign(document.createElement('b'), { textContent: String(n) });
            // On the corner, so what it belongs to can still be read.
            badge.style.left = `${Math.max(at.x - 6, 2)}px`;
            badge.style.top = `${Math.max(at.y - 7, 2)}px`;
            return badge;
          }),
        );
      }
      else if (drawing.type === 'hide') {
        queue.length = 0;
        shown = false;
        hold.classList.remove('on');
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
  const [cx, cy, a, b] = [x + w / 2, y + h / 2, w / 2 + 11, h / 2 + 9];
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
  for (const gap of [40, 90, 150, 220, 300]) {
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
      const cost = gap * 8 + covered(spot, avoid, 0) + covered(spot, taken, 14) * 50;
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

/** From the note to its target. A ring already shows where, so only a bare arrow gets a head. */
function line(from: Rect, to: Rect, gap: number, head: boolean): string {
  const [ax, ay] = edge(from, to.x + to.w / 2, to.y + to.h / 2, 3);
  const [bx, by] = edge(to, from.x + from.w / 2, from.y + from.h / 2, gap);
  const [dx, dy] = [bx - ax, by - ay];
  const [mx, my] = [ax + dx / 2 - dy * 0.18, ay + dy / 2 + dx * 0.18];
  const turn = Math.atan2(by - my, bx - mx);
  const barb = (side: number) => `${(bx - 14 * Math.cos(turn + side)).toFixed(1)} ${(by - 14 * Math.sin(turn + side)).toFixed(1)}`;
  const curve = `M${ax.toFixed(1)} ${ay.toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`;
  return head ? `${curve}M${barb(0.5)}L${bx.toFixed(1)} ${by.toFixed(1)}L${barb(-0.5)}` : curve;
}
