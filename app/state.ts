import type { Mark } from '../src/engine.ts';
import type { Rect } from '../src/screen.ts';

export type { Mark, Rect };

/** What the bar shows. The main process decides it; the page only draws it. */
export type Mode = 'rest' | 'ready' | 'working' | 'asking' | 'confirm' | 'done' | 'failed';

export interface BarState {
  mode: Mode;
  /** What Dive is doing, asking or telling the person. */
  text: string;
  /** The microphone is on. */
  mic: boolean;
  /** The person can type; during work this is a correction, and the work waits for it. */
  input: boolean;
  /** What has been heard so far. */
  words: string;
  /** How much of the speech model has been downloaded, 0 to 1, while it is on its way. */
  loading?: number;
}

export const REST: BarState = { mode: 'rest', text: '', mic: false, input: false, words: '' };

export type Drawing =
  | { type: 'cursor'; at: Rect; press: boolean }
  | { type: 'marks'; marks: Mark[]; avoid: Rect[] }
  | { type: 'clear' }
  | { type: 'hide' };

export interface BarBridge {
  onState(listener: (state: BarState) => void): void;
  /** Where the work is happening, for the robot's eyes. */
  onLook(listener: (x: number, y: number) => void): void;
  open(): void;
  /** Words typed or, when `text` is empty, everything heard so far. */
  submit(text: string): void;
  confirm(yes: boolean): void;
  mic(on: boolean): void;
  /** The person started typing instead of talking. */
  typing(): void;
  stop(): void;
  close(): void;
  /** 16 kHz mono sound from the microphone. */
  sound(samples: Float32Array): void;
  /** The part of the window that is drawn on; the rest lets clicks through. */
  area(rect: Rect): void;
}
