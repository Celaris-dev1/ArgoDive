/** Works out how far a game turns for a movement of the mouse, by comparing the picture before and after a small one. */
export interface Pixels {
  width: number;
  height: number;
  /** Four bytes for every pixel. */
  data: Uint8Array;
}

/** Below this share of the best, another place fits just as well and the picture says nothing, as with a plain sky. */
const CLEARLY = 0.8;
/** Games show about this much of the world: how far away the picture would hang to look right, in heights of it. */
const AWAY = 0.7;

/** By how many pixels what is around the middle has moved sideways; undefined when that cannot be told. */
export function slid(before: Pixels, after: Pixels): number | undefined {
  const { width, height } = before;
  if (after.width !== width || after.height !== height) return undefined;
  const most = Math.floor(width / 5);
  // Only near the middle, as the picture stretches towards its sides, and without what always stays put: the hand and the bars below,
  // and the cross in the middle.
  const [left, right, top, bottom] = [Math.floor(width * 0.36), Math.ceil(width * 0.64), Math.floor(height * 0.15), Math.floor(height * 0.62)];
  const off = (by: number, step: number) => {
    let sum = 0;
    let count = 0;
    for (let y = top; y < bottom; y += step) {
      if (Math.abs(y - height / 2) < 14) continue;
      for (let x = left; x < right; x += step) {
        const [a, b] = [(y * width + x) * 4, (y * width + x + by) * 4];
        for (let c = 0; c < 3; c++) sum += Math.abs((before.data[a + c] ?? 0) - (after.data[b + c] ?? 0));
        count += 3;
      }
    }
    return sum / count;
  };
  const tried = Array.from({ length: 2 * most + 1 }, (_, i) => ({ by: i - most, off: off(i - most, 5) })).sort((a, b) => a.off - b.off);
  const rough = tried[0]?.by ?? 0;
  const others = tried.find(({ by }) => Math.abs(by - rough) > 8)?.off ?? 0;
  if (Math.abs(rough) > most - 3 || (tried[0]?.off ?? 0) > others * CLEARLY) return undefined;
  return [-2, -1, 0, 1, 2].map((d) => ({ by: rough + d, off: off(rough + d, 1) })).sort((a, b) => a.off - b.off)[0]?.by;
}

/** How far to move the mouse to bring what is `off` pixels from the middle there, when near the middle one unit turns by `each` pixels. */
export const turn = (off: number, each: number, height: number) => (Math.atan(off / (height * AWAY)) * height * AWAY) / each;
