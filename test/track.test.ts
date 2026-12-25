import { expect, test } from 'bun:test';
import { Tracker } from '../app/track.ts';
import type { Pixels } from '../app/track.ts';

const [WIDTH, HEIGHT] = [240, 160];
type Ball = { x: number; y: number; r?: number; color?: number[] };
/** Balls with soft edges, as they are after a picture was made smaller, on a page with a bar at the top. */
function draw(...balls: Ball[]): Pixels {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(244);
  for (let i = 0; i < 8 * WIDTH * 4; i += 4) data.fill(60, i, i + 3);
  for (const { x: cx, y: cy, r = 5, color = [221, 34, 34] } of balls)
    // Nothing of a ball is further from its middle than this, and most of the page is not.
    for (let y = Math.max(Math.floor(cy - r - 1), 0); y < Math.min(cy + r + 1, HEIGHT); y++)
      for (let x = Math.max(Math.floor(cx - r - 1), 0); x < Math.min(cx + r + 1, WIDTH); x++) {
        const i = (y * WIDTH + x) * 4;
        const cover = Math.min(Math.max(r + 0.5 - Math.hypot(x + 0.5 - cx, y + 0.5 - cy), 0), 1);
        for (const c of [0, 1, 2]) data[i + c] = (data[i + c] ?? 0) * (1 - cover) + (color[c] ?? 0) * cover;
      }
  return { data, width: WIDTH, height: HEIGHT };
}
const boxed = ({ x, y }: Ball, around = 6) => ({ x: x - around, y: y - around, w: around * 2, h: around * 2 });

test('finds the same thing wherever it jumps to, also between two pixels', () => {
  const start = { x: 100, y: 80 };
  const tracker = new Tracker(draw(start), boxed(start));
  for (let i = 0; i < 300; i++) {
    const to = { x: 8 + ((i * 73.37) % (WIDTH - 16)), y: 16 + ((i * 41.71) % (HEIGHT - 24)) };
    const spot = tracker.find(draw(to), 1 + i * 16);
    expect([i, spot !== null && Math.hypot(spot.x - to.x, spot.y - to.y) < 1.5]).toEqual([i, true]);
  }
});

test('finds it in every corner, also when it was marked with room around it', () => {
  const start = { x: 100, y: 80 };
  for (const x of [5.2, 120.5, WIDTH - 5.2])
    for (const y of [13.4, 90.5, HEIGHT - 5.2]) {
      const spot = new Tracker(draw(start), boxed(start, 9)).find(draw({ x, y }), 16);
      expect([x, y, spot !== null && Math.hypot(spot.x - x, spot.y - y) < 1.6]).toEqual([x, y, true]);
    }
});

test('leads a moving thing, and turns with it at a wall', () => {
  const tracker = new Tracker(draw({ x: 100, y: 80 }), boxed({ x: 100, y: 80 }));
  const at = (ms: number) => ({ x: ms < 600 ? 100 + ms * 0.2 : 220 - (ms - 600) * 0.2, y: 80 });
  for (let ms = 16; ms < 1000; ms += 16) {
    const spot = tracker.find(draw(at(ms)), ms, 30);
    const settled = ms > 100 && (ms < 560 || ms > 660);
    if (settled) expect(Math.abs((spot?.x ?? 0) - at(ms + 30).x)).toBeLessThan(2);
  }
});

test('says when it is gone, keeps to its own one, and does not take another colour for it', () => {
  const start = { x: 60, y: 80 };
  const tracker = new Tracker(draw(start), boxed(start, 9));
  expect(tracker.find(draw(), 16)).toBeNull();
  expect(tracker.find(draw({ x: 150, y: 80, color: [30, 90, 220] }), 32)).toBeNull();
  expect(tracker.find(draw({ x: 150, y: 80 }), 48)?.x).toBeCloseTo(150, 0);
  expect(tracker.find(draw({ x: 154, y: 80 }, { x: 40, y: 40 }), 64)?.x).toBeCloseTo(154, 0);
});
