/** Watches one spot of the screen as it moves. Runs in a hidden page, because that is where the live picture comes in. */
import type { Watched } from './state.ts';
import { SIDE as THING, Tracker } from './track.ts';

/** The spot is compared this small: enough to see a change, and quick to read. */
const SIDE = 12;
/** How far a colour has to move, and in how much of the spot, before it counts. A blinking cursor does not. */
const DIFFERENT = 40;
const ENOUGH = 0.1;

/** Not in TypeScript's own list yet. */
declare const MediaStreamTrackProcessor: new (from: { track: MediaStreamTrack; maxBufferSize: number }) => { readable: ReadableStream<VideoFrame> };

/** Calls `seen` when the spot stops looking the way it did at first, and again each time after it has gone back. */
export async function watch({ x, y, w, h }: Watched, started: () => void, seen: () => void) {
  const small = new OffscreenCanvas(SIDE, SIDE).getContext('2d', { willReadFrequently: true, alpha: false }) as OffscreenCanvasRenderingContext2D;
  let first: Uint8ClampedArray | undefined;
  let changed = false;
  await live((frame) => {
    const { displayWidth, displayHeight } = frame;
    small.drawImage(frame, x * displayWidth, y * displayHeight, Math.max(w * displayWidth, 1), Math.max(h * displayHeight, 1), 0, 0, SIDE, SIDE);
    const now = small.getImageData(0, 0, SIDE, SIDE).data;
    if (!first) {
      first = now;
      return started();
    }
    const was = changed;
    changed = differs(first, now);
    if (changed && !was) seen();
  });
}

/** A picture later than this is not worth guessing from. */
const LATEST_MS = 250;
const STILL_MS = 50;
/** A wider picture than this costs more time than it gives back. */
const WIDEST = 480;

/** Says where the thing is in every new picture, in parts of the screen, as long as it can be seen `within` this part of it. */
export async function follow(thing: Watched, within: Watched, clock: Clock, started: () => void, seen: (spot: { x: number; y: number }) => void) {
  let small: OffscreenCanvasRenderingContext2D | undefined;
  let tracker: Tracker | undefined;
  let latest: ImageData | undefined;
  let looked = 0;
  let came = 0;
  /** How far apart the pictures come: on a slow computer a short pause does not mean that everything stands still. */
  let apart = 16;
  const tell = (taken: number) => {
    looked = performance.now();
    // The pointer stays there until the next picture, so it goes to where the thing is halfway.
    const spot = latest && tracker?.find(latest, taken, looked - taken + apart / 2);
    if (!latest || !spot) return;
    const inside = (part: number) => Math.min(Math.max(part, 0), 1);
    seen({ x: within.x + inside(spot.x / latest.width) * within.w, y: within.y + inside(spot.y / latest.height) * within.h });
  };
  // A screen that stands still sends no pictures, and then the thing is still where it was.
  setInterval(() => performance.now() - looked > Math.max(STILL_MS, apart * 2.5) && tell(performance.now()), STILL_MS);
  await live((frame) => {
    const { displayWidth, displayHeight, timestamp } = frame;
    const now = performance.now();
    const late = now - (timestamp / 1000 - clock.ran + clock.at - performance.timeOrigin) + clock.hid;
    // Not every computer says when it was; on average it is half as old as the pictures are apart.
    const taken = now - (late < LATEST_MS ? Math.max(late, apart / 2) : apart / 2);
    if (Math.random() < 0.02) console.log('LATE', Math.round(late), 'apart', Math.round(apart));
    if (now - came < LATEST_MS) apart = apart * 0.8 + (now - came) * 0.2;
    came = now;
    const area = { x: within.x * displayWidth, y: within.y * displayHeight, w: within.w * displayWidth, h: within.h * displayHeight };
    small ??= (() => {
      const scale = Math.min(1, WIDEST / area.w, Math.max(THING / Math.max(thing.w * displayWidth, thing.h * displayHeight), 0.1));
      return new OffscreenCanvas(Math.max(Math.round(area.w * scale), 1), Math.max(Math.round(area.h * scale), 1)).getContext('2d', { willReadFrequently: true, alpha: false }) as OffscreenCanvasRenderingContext2D;
    })();
    const { width, height } = small.canvas;
    small.drawImage(frame, area.x, area.y, area.w, area.h, 0, 0, width, height);
    latest = small.getImageData(0, 0, width, height);
    if (!tracker) {
      tracker = new Tracker(latest, {
        x: ((thing.x - within.x) / within.w) * width,
        y: ((thing.y - within.y) / within.h) * height,
        w: (thing.w / within.w) * width,
        h: (thing.h / within.h) * height,
      });
      started();
    }
    tell(taken);
  });
}

/** The same moment by the clock the pictures are timed with, and by the one every page has, in ms. */
export interface Clock {
  ran: number;
  at: number;
  /** How old a picture already is when the computer says that it was taken. */
  hid: number;
}

/** Every new picture of the screen, the newest one only. The pointer is left out, because it would cover what it points at. */
async function live(look: (frame: VideoFrame) => void) {
  const video = { frameRate: { ideal: 60, max: 60 }, cursor: 'never' } as MediaTrackConstraints;
  const stream = await navigator.mediaDevices.getDisplayMedia({ video, audio: false });
  const [track] = stream.getVideoTracks();
  if (!track) throw new Error('The screen cannot be watched.');
  const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable.getReader();
  for (;;) {
    const { value: frame, done } = await reader.read();
    if (done) return;
    look(frame);
    frame.close();
  }
}

function differs(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  let count = 0;
  for (let i = 0; i < a.length; i += 4)
    if (Math.max(Math.abs((a[i] ?? 0) - (b[i] ?? 0)), Math.abs((a[i + 1] ?? 0) - (b[i + 1] ?? 0)), Math.abs((a[i + 2] ?? 0) - (b[i + 2] ?? 0))) > DIFFERENT) count += 1;
  return count >= (a.length / 4) * ENOUGH;
}
