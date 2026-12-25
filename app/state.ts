import type { Care, Mark } from '../src/engine.ts';
import type { Service } from '../src/providers.ts';
import type { Rect } from '../src/screen.ts';
import type { Voice } from '../src/speech.ts';

export type { Care, Mark, Rect, Service, Voice };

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
  /** What was done so far for this request, in Dive's words. */
  steps?: string[];
  /** What would put a failure right: there is no AI yet. */
  fix?: 'ai';
  /** Numbers are drawn on the screen, so the next words may be one of them. */
  numbers?: boolean;
  /** What was asked before, newest last, for the up key. */
  recent?: string[];
  /** Unused for a while, so the robot has left the screen until it is called. */
  away?: boolean;
}

export const REST: BarState = { mode: 'rest', text: '', mic: false, input: false, words: '', steps: undefined, fix: undefined, numbers: undefined };

export type Drawing =
  /** `hold` keeps a ring on the spot while the person decides. */
  | { type: 'cursor'; at: Rect; press?: boolean; hold?: boolean }
  | { type: 'marks'; marks: Mark[]; avoid: Rect[] }
  /** A small number on everything that can be pressed. */
  | { type: 'numbers'; items: { n: number; at: Rect }[] }
  | { type: 'clear' }
  | { type: 'hide' };

/** Where the bar lives. It keeps to an edge, so it never sits in the middle of the work. */
export const SPOTS = ['bottom', 'bottom left', 'bottom right', 'top', 'top left', 'top right'] as const;
export type Spot = (typeof SPOTS)[number];

/** Whose AI thinks: Argo's with an invite code, the person's own, or nobody's yet. */
export type AI = { from: 'argo' | 'none' } | { from: 'own'; name: string; baseUrl: string; model: string };

/** A spot of the screen, in parts of its width and height. */
export interface Watched {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Settings {
  ai: AI;
  /** What Dive asks about first. */
  care: Care;
  /** Goes on listening while Dive works and after, until it is quiet for a while. */
  stay: boolean;
  /** Reads questions and results out loud. */
  speak: boolean;
  /** Remembers how a task was done, so the next time needs no AI. */
  learn: boolean;
  /** Apps Dive never looks at, with commas between them. */
  hidden: string;
  /** What Dive should always keep in mind. */
  notes: string;
  shortcut: string;
  spot: Spot;
  /** Empty for the computer's own choice. */
  microphone: string;
  /** A pause sends what was said; otherwise the person sends it. */
  autoSend: boolean;
  /** How well Dive hears: the larger voice is more accurate and a bigger download. */
  voice: Voice;
  /** Phones that scanned the code may use Dive here. */
  phone: boolean;
  /** Where phones look for this computer. */
  phonePort: number;
  /** The introduction has been finished. */
  welcomed: boolean;
}
export const SETTINGS: Settings = {
  ai: { from: 'none' },
  care: 'risky',
  stay: false,
  speak: false,
  learn: true,
  hidden: '1Password, Bitwarden, KeePass, LastPass, Dashlane, Proton Pass, Keychain Access, Passwords',
  notes: '',
  shortcut: 'Control+Shift+Space',
  spot: 'bottom',
  microphone: '',
  autoSend: true,
  voice: 'small',
  phone: false,
  phonePort: 0,
  welcomed: false,
};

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
  /** Opens the place where an AI is chosen. */
  chooseAi(): void;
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

/** Choosing an AI, in the settings and in the introduction. A key goes in and never comes back out. */
export interface AiBridge {
  /** What this key or address offers. An empty key means the one that is already kept. */
  find(key: string, address: string): Promise<Service & { models: string[] } | { wrong: string } | { needs: 'address' }>;
  /** Models that run on this computer. */
  local(): Promise<(Service & { models: string[] })[]>;
  /** Tries a model, and keeps it when it works. */
  use(service: Service, key: string, model: string): Promise<{ ms: number } | { wrong: string }>;
  /** Tries an invite code for Argo's own AI. Empty for the one that is already kept. */
  letIn(code: string): Promise<'good' | 'bad' | 'offline'>;
  /** Opens the page that gives out codes. */
  getCode(): void;
}
/** What the AI choice looks like now. */
export interface AiNow {
  ai: AI;
  /** An invite code is kept. */
  invited: boolean;
}

/** How things stand with the phone. */
export interface PhoneNow {
  /** What the phone scans; empty while phones are not let in. */
  code: string;
  connected: boolean;
}

export interface SettingsBridge {
  ai: AiBridge;
  phone(): Promise<PhoneNow>;
  onPhone(listener: (now: PhoneNow) => void): void;
  /** Phones that scanned the code so far no longer get in. */
  forgetPhones(): void;
  load(): Promise<Settings & AiNow & { atLogin: boolean }>;
  /** False when another program already has the shortcut. */
  save(change: Partial<Settings & { atLogin: boolean }>): Promise<boolean>;
  /** How much of the larger voice has arrived, 0 to 1. */
  onLoading(listener: (part: number | undefined) => void): void;
}

/** The introduction: what Dive is, what it may do, and whether it hears the person. */
export interface WelcomeBridge {
  ai: AiBridge;
  load(): Promise<AiNow & { settings: Settings }>;
  /** What a Mac lets Dive do; everything elsewhere. */
  access(): Promise<Access>;
  /** Asks the Mac for one of them. */
  allow(what: keyof Access): void;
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

export interface Access {
  /** Seeing the screen. */
  see: boolean;
  /** Clicking and typing. */
  use: boolean;
}

/** `Control+Shift+Space` as it is printed on the keys. */
export const keyNames = (shortcut: string, mac: boolean) =>
  shortcut.split('+').map((key) =>
    ({ Control: mac ? '⌃' : 'Ctrl', Shift: mac ? '⇧' : 'Shift', Alt: mac ? '⌥' : 'Alt', Command: '⌘', Super: 'Win' })[key] ?? key,
  );
