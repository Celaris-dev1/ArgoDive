/** Finds one thing again in every new picture, by what it looked like in the first one. Small numbers of pixels, so it takes well under a frame. */
export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The longest side of the thing, in the small picture it is looked for in. */
export const SIDE = 12;
/** How far from where it should be it is looked for first. */
const NEAR = 28;
/** The mean difference in colour, of 255, above which it is something else. */
const SAME = 38;
/** Every second pixel is tried first, and beside the right one it never looks quite the same. */
const ROUGHLY = 90;
/** A pixel this close to what is around the thing says nothing about it. */
const AROUND = 36;

export class Tracker {
  /** Its pixels as dx, dy, r, g, b in a row; this is gone through thousands of times for every picture. */
  private readonly points: Int16Array;
  private last: { x: number; y: number; at: number } | null;
  private speed = { x: 0, y: 0 };

  constructor(first: Pixels, box: Box) {
    const [x0, y0] = [Math.round(box.x), Math.round(box.y)];
    const [w, h] = [Math.max(Math.round(box.w), 2), Math.max(Math.round(box.h), 2)];
    const edge: [number[], number[], number[]] = [[], [], []];
    for (let y = y0 - 2; y < y0 + h + 2; y++)
      for (let x = x0 - 2; x < x0 + w + 2; x++) {
        if ((x >= x0 && x < x0 + w && y >= y0 && y < y0 + h) || x < 0 || y < 0 || x >= first.width || y >= first.height) continue;
        const i = (y * first.width + x) * 4;
        for (const c of [0, 1, 2] as const) edge[c].push(first.data[i + c] ?? 0);
      }
    const [r0 = 0, g0 = 0, b0 = 0] = edge.map((values) => values.sort((a, b) => a - b)[values.length >> 1] ?? 0);
    const all: { dx: number; dy: number; r: number; g: number; b: number; own: boolean }[] = [];
    for (let dy = 0; dy < h; dy++)
      for (let dx = 0; dx < w; dx++) {
        if (x0 + dx < 0 || y0 + dy < 0 || x0 + dx >= first.width || y0 + dy >= first.height) continue;
        const i = ((y0 + dy) * first.width + x0 + dx) * 4;
        const [r, g, b] = [first.data[i] ?? 0, first.data[i + 1] ?? 0, first.data[i + 2] ?? 0];
        all.push({ dx, dy, r, g, b, own: Math.max(Math.abs(r - r0), Math.abs(g - g0), Math.abs(b - b0)) > AROUND });
      }
    // What is behind the thing will be something else once it moves.
    const own = all.filter((point) => point.own);
    const points = own.length >= 6 ? own : all;
    this.points = Int16Array.from(points.flatMap(({ dx, dy, r, g, b }) => [dx, dy, r, g, b]));
    const [xs, ys] = [points.map(({ dx }) => dx), points.map(({ dy }) => dy)];
    const reach = { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
    this.reach = reach;
    this.centre = { x: (reach.left + reach.right + 1) / 2, y: (reach.top + reach.bottom + 1) / 2 };
    this.last = { x: x0, y: y0, at: 0 };
  }

  /** The middle of the thing itself, from the corner of the box it was given in. */
  private readonly centre: { x: number; y: number };
  /** Which part of that box is the thing. */
  private readonly reach: { left: number; top: number; right: number; bottom: number };

  /** Where its middle is at `at + ahead` ms, or null when it cannot be seen. */
  find(now: Pixels, at: number, ahead = 0): { x: number; y: number } | null {
    const { last } = this;
    const gap = last && last.at > 0 ? at - last.at : 0;
    const guess = last && { x: last.x + this.speed.x * gap, y: last.y + this.speed.y * gap };
    const near = guess && this.around(now, guess.x - NEAR, guess.y - NEAR, guess.x + NEAR, guess.y + NEAR);
    // At the edge of what was looked through, it may be half of one that goes on beyond it.
    const whole = near && Math.max(Math.abs(near.x - guess.x), Math.abs(near.y - guess.y)) < NEAR - 1;
    const fine = whole ? near : this.around(now, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY);
    if (!fine) {
      this.last = null;
      this.speed = { x: 0, y: 0 };
      return null;
    }
    if (last && gap > 0 && gap < 120) {
      const [vx, vy] = [(fine.x - last.x) / gap, (fine.y - last.y) / gap];
      const far = Math.hypot(fine.x - (guess?.x ?? 0), fine.y - (guess?.y ?? 0)) > NEAR;
      // A jump is another place, not a speed. A turn, as off a wall, counts at once.
      this.speed = far ? { x: 0, y: 0 } : { x: turn(this.speed.x, vx), y: turn(this.speed.y, vy) };
    } else this.speed = { x: 0, y: 0 };
    this.last = { x: fine.x, y: fine.y, at };
    return { x: fine.x + this.centre.x + this.speed.x * ahead, y: fine.y + this.centre.y + this.speed.y * ahead };
  }

  private around(now: Pixels, x0: number, y0: number, x1: number, y1: number) {
    const rough = this.search(now, x0, y0, x1, y1, 2, ROUGHLY);
    return rough && this.search(now, rough.x - 2, rough.y - 2, rough.x + 2, rough.y + 2, 1, SAME);
  }

  private search({ data, width, height }: Pixels, x0: number, y0: number, x1: number, y1: number, step: number, most: number) {
    let best: { x: number; y: number } | null = null;
    const { points } = this;
    let least = (most * 3 * points.length) / 5;
    // The box may stick out at an edge, and the thing in it by no more than its soft rim.
    const { left: l, top: t, right: r, bottom: b } = this.reach;
    const [left, top] = [Math.max(Math.round(x0), -l - 1), Math.max(Math.round(y0), -t - 1)];
    const [right, bottom] = [Math.min(Math.round(x1), width - r), Math.min(Math.round(y1), height - b)];
    for (let y = top; y <= bottom; y += step)
      for (let x = left; x <= right; x += step) {
        let sum = 0;
        for (let p = 0; p < points.length; p += 5) {
          const px = x + (points[p] as number);
          const py = y + (points[p + 1] as number);
          if (px < 0 || py < 0 || px >= width || py >= height) continue;
          const i = (py * width + px) * 4;
          sum += Math.abs((data[i] as number) - (points[p + 2] as number)) + Math.abs((data[i + 1] as number) - (points[p + 3] as number)) + Math.abs((data[i + 2] as number) - (points[p + 4] as number));
          if (sum >= least) break;
        }
        if (sum < least) {
          least = sum;
          best = { x, y };
        }
      }
    return best;
  }
}

const turn = (old: number, now: number) => (old * now < 0 ? now : old * 0.5 + now * 0.5);
