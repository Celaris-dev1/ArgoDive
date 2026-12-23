import type { Mark } from '../src/engine.ts';
import type { Rect } from '../src/screen.ts';
import type { Voice } from '../src/speech.ts';

export type { Mark, Rect, Voice };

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
  /** Why nothing can be heard. */
  deaf?: 'blocked' | 'missing';
  /** The person is using the mouse, so the work waits. */
  held?: boolean;
  /** Unused for a while, so the robot has left the screen until it is called. */
  away?: boolean;
}

export const REST: BarState = { mode: 'rest', text: '', mic: false, input: false, words: '' };

export type Drawing =
  /** `hold` keeps a ring on the spot while the person decides. */
  | { type: 'cursor'; at: Rect; press?: boolean; hold?: boolean }
  | { type: 'marks'; marks: Mark[]; avoid: Rect[] }
  | { type: 'clear' }
  | { type: 'hide' };

/** Where the bar lives. It keeps to an edge, so it never sits in the middle of the work. */
export const SPOTS = ['bottom', 'bottom left', 'bottom right', 'top', 'top left', 'top right'] as const;
export type Spot = (typeof SPOTS)[number];

export interface Settings {
  shortcut: string;
  spot: Spot;
  /** Empty for the computer's own choice. */
  microphone: string;
  /** A pause sends what was said; otherwise the person sends it. */
  autoSend: boolean;
  /** How well Dive hears: the larger voice is more accurate and a bigger download. */
  voice: Voice;
  /** The introduction has been finished. */
  welcomed: boolean;
}
export const SETTINGS: Settings = { shortcut: 'Control+Shift+Space', spot: 'bottom', microphone: '', autoSend: true, voice: 'small', welcomed: false };

export interface BarBridge {
  onState(listener: (state: BarState) => void): void;
  /** Where the work is happening, for the eyes. */
  onLook(listener: (x: number, y: number) => void): void;
  onSettings(listener: (settings: Settings) => void): void;
  onSpot(listener: (spot: Spot) => void): void;
  /** The person has finished talking. */
  onOver(listener: () => void): void;
  open(): void;
  /** Words typed or, when `text` is empty, everything heard so far. `quiet` when a pause ended it. */
  submit(text: string, quiet?: boolean): void;
  confirm(yes: boolean): void;
  mic(on: boolean): void;
  deaf(why: 'blocked' | 'missing'): void;
  /** Opens the computer's microphone permission page. */
  allowMic(): void;
  /** The person started typing instead of talking. */
  typing(): void;
  again(): void;
  stop(): void;
  close(): void;
  /** The pointer is over the bar, so nothing on it may go away. */
  reading(on: boolean): void;
  /** Moves the bar by hand; `drop` lets it settle at the nearest edge. */
  drag(x: number, y: number, drop: boolean): void;
  /** 16 kHz mono sound from the microphone. */
  sound(samples: Float32Array): void;
  /** The part of the window that is drawn on; the rest lets clicks through. */
  area(rect: Rect): void;
}

export interface SettingsBridge {
  load(): Promise<Settings & { atLogin: boolean }>;
  /** False when another program already has the shortcut. */
  save(change: Partial<Settings & { atLogin: boolean }>): Promise<boolean>;
  /** How much of the larger voice has arrived, 0 to 1. */
  onLoading(listener: (part: number | undefined) => void): void;
}

/** The introduction: what Dive is, what it may do, and whether it hears the person. */
export interface WelcomeBridge {
  load(): Promise<{ letIn: boolean; settings: Settings }>;
  /** Tries an invite code. */
  letIn(code: string): Promise<'good' | 'bad' | 'offline'>;
  /** Opens the page that gives out codes. */
  getCode(): void;
  /** Starts listening. False when the voice could not be downloaded. */
  talk(): Promise<boolean>;
  sound(samples: Float32Array): void;
  /** Everything that was heard. `quiet` when a pause ended it. */
  heard(quiet: boolean): Promise<string>;
  allowMic(): void;
  /** False when the larger voice could not be downloaded. */
  voice(voice: Voice): Promise<boolean>;
  onWords(listener: (words: string) => void): void;
  /** The person has finished talking. */
  onOver(listener: () => void): void;
  onLoading(listener: (part: number | undefined) => void): void;
  /** The person pressed the shortcut. */
  onCalled(listener: () => void): void;
  /** Closes the introduction, with something to do first when the person picked it. */
  finish(task: string): void;
}

/** `Control+Shift+Space` as it is printed on the keys. */
export const keyNames = (shortcut: string, mac: boolean) =>
  shortcut.split('+').map((key) =>
    ({ Control: mac ? '⌃' : 'Ctrl', Shift: mac ? '⇧' : 'Shift', Alt: mac ? '⌥' : 'Alt', Command: '⌘', Super: 'Win' })[key] ?? key,
  );
