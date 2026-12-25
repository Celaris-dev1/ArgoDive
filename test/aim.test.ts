import { expect, test } from 'bun:test';
import { slid, turn } from '../src/aim.ts';
import type { Pixels } from '../src/aim.ts';

/** A made-up view: every spot of the world has its own colour, and the picture starts `from` pixels into it. */
function view(from: number, plain = false): Pixels {
  const [width, height] = [400, 240];
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [a, b] = [Math.floor((x + from) / 6), Math.floor(y / 6)];
      data.fill(plain ? 90 : Bun.hash.crc32(`${a} ${b}`) & 255, (y * width + x) * 4, (y * width + x) * 4 + 3);
    }
  return { width, height, data };
}

test('how far a view turned is read from the picture, and is not guessed when it cannot be told', () => {
  for (const by of [0, 7, 31, -45]) expect(slid(view(100), view(100 + by))).toBe(-by || 0);
  expect(slid(view(0, true), view(30, true))).toBeUndefined();
  expect(slid(view(0), view(5000))).toBeUndefined();
});

test('things near the side need less turning than their distance in the picture says', () => {
  expect(turn(0, 2, 480)).toBe(0);
  expect(turn(10, 2, 480)).toBeCloseTo(5, 1);
  expect(turn(400, 1, 480)).toBeLessThan(330);
  expect(turn(-400, 1, 480)).toBe(-turn(400, 1, 480));
});
