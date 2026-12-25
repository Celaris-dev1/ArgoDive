/** Watches one spot of the screen as it moves. Runs in a hidden page, because that is where the live picture comes in. */
import type { Watched } from './state.ts';

/** The spot is compared this small: enough to see a change, and quick to read. */
const SIDE = 12;
/** How far a colour has to move, and in how much of the spot, before it counts. A blinking cursor does not. */
const DIFFERENT = 40;
const ENOUGH = 0.1;

/** Not in TypeScript's own list yet. */
declare const MediaStreamTrackProcessor: new (from: { track: MediaStreamTrack; maxBufferSize: number }) => { readable: ReadableStream<VideoFrame> };

/** Calls `seen` when the spot stops looking the way it did at first, and again each time after it has gone back. */
export async function watch({ x, y, w, h }: Watched, started: () => void, seen: () => void) {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 60, max: 60 } }, audio: false });
  const [track] = stream.getVideoTracks();
  if (!track) throw new Error('The screen cannot be watched.');
  const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable.getReader();
  const small = new OffscreenCanvas(SIDE, SIDE).getContext('2d', { willReadFrequently: true, alpha: false }) as OffscreenCanvasRenderingContext2D;
  let first: Uint8ClampedArray | undefined;
  let changed = false;
  for (;;) {
    const { value: frame, done } = await reader.read();
    if (done) return;
    const { displayWidth, displayHeight } = frame;
    small.drawImage(frame, x * displayWidth, y * displayHeight, Math.max(w * displayWidth, 1), Math.max(h * displayHeight, 1), 0, 0, SIDE, SIDE);
    frame.close();
    const now = small.getImageData(0, 0, SIDE, SIDE).data;
    if (!first) {
      first = now;
      started();
      continue;
    }
    const was = changed;
    changed = differs(first, now);
    if (changed && !was) seen();
  }
}

function differs(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  let count = 0;
  for (let i = 0; i < a.length; i += 4)
    if (Math.max(Math.abs((a[i] ?? 0) - (b[i] ?? 0)), Math.abs((a[i + 1] ?? 0) - (b[i + 1] ?? 0)), Math.abs((a[i + 2] ?? 0) - (b[i + 2] ?? 0))) > DIFFERENT) count += 1;
  return count >= (a.length / 4) * ENOUGH;
}
