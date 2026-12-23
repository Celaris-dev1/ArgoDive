/** One conversation with Dive: what the person says or types, what runs, and what the bar shows. */
import type { Hooks, Outcome, Turn } from '../src/engine.ts';
import type { Action } from '../src/screen.ts';
import { REST } from './state.ts';
import type { BarState } from './state.ts';

export type Run = (task: string, hooks: Hooks, signal: AbortSignal, past: readonly Turn[]) => Promise<Outcome>;

const STOP = /^\W*(stop|cancel|never ?mind|stop it|stop that)\W*$/i;
const YES = /^\W*(yes|yeah|yep|yup|ok|okay|sure|go ahead|do it|go on|please do|send it)\b/i;
const NO = /^\W*(no|nope|nah|don'?t|do not|not now|wait)\b/i;
/** News this short is read at a glance and may leave by itself; anything longer waits for the person. */
const GLANCE = 60;
const GLANCE_MS = 5_000;
/** Unused this long, Dive stops listening and gets out of the way. */
export const IDLE_MS = 60_000;
/** How much of the conversation a new request may lean on, and for how long. */
const REMEMBER = 6;
const FORGET_MS = 20 * 60_000;

export class Session {
  private state: BarState = REST;
  private running: AbortController | null = null;
  private answer: ((text: string) => void) | null = null;
  private agree: ((yes: boolean) => void) | null = null;
  private notes: string[] = [];
  private waiting: (() => void)[] = [];
  private spoken = false;
  /** Drawings are on the screen; they stay until the person is done with them. */
  private drawn = false;
  private rest: ReturnType<typeof setTimeout> | undefined;
  private over = false;
  private task = '';
  private past: Turn[] = [];
  private spokeAt = 0;

  constructor(
    private readonly run: Run,
    private readonly show: (state: BarState) => void,
    /** Points at what a yes would press. */
    private readonly pointAt: (action: Action) => void = () => {},
  ) {}

  private set(change: Partial<BarState>) {
    this.state = { ...this.state, away: false, ...change };
    this.show(this.state);
    this.leave();
    if (!this.state.input && !this.state.held) for (const go of this.waiting.splice(0)) go();
  }

  /** The shortcut or a click on the robot. During work it listens for a correction. */
  open(talk: boolean) {
    if (this.running) this.set({ mic: talk, input: true, words: '', deaf: undefined });
    else this.set({ mode: 'ready', text: '', mic: talk, input: true, words: '', deaf: undefined });
  }

  deaf(why: BarState['deaf']) {
    this.set({ mic: false, words: '', deaf: why });
  }

  /** The person took the mouse, so the work waits until they let go. */
  hold(on: boolean) {
    if (this.running && Boolean(this.state.held) !== on) this.set({ held: on });
  }

  /** The pointer is on the bar, so what it says stays. */
  reading(on: boolean) {
    this.over = on;
    this.leave();
  }

  private leave() {
    clearTimeout(this.rest);
    if (this.over) return;
    const { mode, text, mic, words, away } = this.state;
    if (mode === 'done' && !this.drawn && text.length <= GLANCE) this.rest = setTimeout(() => this.set(REST), GLANCE_MS);
    else if (mode === 'ready' && mic && !words) this.rest = setTimeout(() => this.set(REST), IDLE_MS);
    else if (mode === 'rest' && !away) this.rest = setTimeout(() => this.set({ away: true }), IDLE_MS);
  }

  again() {
    if (!this.running && this.task) void this.start(this.task);
  }

  mic(on: boolean) {
    this.set({ mic: on, input: on || this.state.input, words: '', deaf: undefined });
  }

  typing() {
    if (this.state.mic) this.set({ mic: false, words: '' });
  }

  heard(words: string) {
    if (this.state.mic) this.set({ words });
  }

  loading(part: number | undefined) {
    this.set({ loading: part });
  }

  submit(typed: string) {
    const text = (typed || this.state.words).trim();
    if (!text) return;
    this.spoken = this.state.mic;
    if (this.running && STOP.test(text)) return this.stop();
    if (this.agree) {
      const yes = YES.test(text);
      // Anything but a clear yes is a no; what was said still reaches Dive.
      if (!yes && !NO.test(text)) this.notes.push(text);
      return this.confirm(yes);
    }
    if (this.answer) {
      const answer = this.answer;
      this.answer = null;
      this.set({ mode: 'working', text: 'Got it', mic: false, input: false, words: '' });
      return answer(text);
    }
    if (this.running) {
      this.notes.push(text);
      return this.set({ mic: false, input: false, words: '', text: 'Got it' });
    }
    if (STOP.test(text)) return this.close();
    void this.start(text);
  }

  /** Nothing is going on or being shown. */
  get resting(): boolean {
    return this.state.mode === 'rest';
  }

  /** What a head start may lean on; null while something else is going on. */
  ahead(): readonly Turn[] | null {
    if (this.running || this.agree || this.answer || this.state.mode !== 'ready' || !this.state.mic) return null;
    return Date.now() - this.spokeAt > FORGET_MS ? [] : this.past;
  }

  confirm(yes: boolean) {
    const agree = this.agree;
    this.agree = null;
    if (!agree) return;
    this.set({ mode: 'working', text: yes ? 'Going ahead' : 'Leaving that', mic: false, input: false, words: '' });
    agree(yes);
  }

  /** Esc, from wherever the person is: it puts a correction away first, and stops the work otherwise. */
  escape() {
    if (this.state.mode === 'working' && this.state.input) this.close();
    else this.stop();
  }

  stop() {
    this.running?.abort(new Error('Stopped.'));
  }

  close() {
    // During work, closing only puts the correction away.
    this.set(this.running ? { mic: false, input: false, words: '' } : REST);
  }

  private async start(task: string) {
    const running = new AbortController();
    this.running = running;
    this.task = task;
    this.notes = [];
    this.drawn = false;
    if (Date.now() - this.spokeAt > FORGET_MS) this.past = [];
    const did: string[] = [];
    this.set({ mode: 'working', text: 'Looking', mic: false, input: false, words: '', deaf: undefined });
    const { signal } = running;
    /** Waits for the person, or for Stop. */
    const wait = <T>(ready: (resolve: (value: T) => void) => void) =>
      new Promise<T>((resolve, reject) => {
        signal.throwIfAborted();
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        ready(resolve);
      });
    let end: Pick<BarState, 'mode' | 'text'>;
    let wrote: string[] | undefined;
    try {
      const outcome = await this.run(
        task,
        {
          question: (text) =>
            wait((resolve) => {
              this.answer = resolve;
              this.set({ mode: 'asking', text, mic: this.spoken, input: true, words: '' });
            }),
          confirm: (about, action) =>
            wait((resolve) => {
              if (action) this.pointAt(action);
              this.agree = resolve;
              this.set({ mode: 'confirm', text: `${about.replace(/[\s.?!]+$/, '')}?`, mic: this.spoken, words: '' });
            }),
          notes: () => this.notes.splice(0),
          quiet: () => (this.state.input || this.state.held ? wait((resolve) => this.waiting.push(() => resolve(undefined))) : Promise.resolve()),
          mark: () => {
            this.drawn = true;
          },
          event: (event) => {
            if (event.type === 'step') {
              this.drawn = false;
              if (event.saying) did.push(event.saying);
              if (event.saying) this.set({ mode: 'working', text: event.saying });
            }
            if (event.type === 'checking') this.set({ mode: 'working', text: event.said });
            if (event.type === 'checked' && !event.finished) this.set({ mode: 'working', text: 'Checking again' });
          },
        },
        signal,
        this.past,
      );
      wrote = outcome.wrote;
      end = { mode: outcome.ok ? 'done' : 'failed', text: outcome.text };
    } catch (error) {
      end = signal.aborted
        ? { mode: 'done', text: 'Stopped' }
        : { mode: 'failed', text: error instanceof Error ? error.message : 'Something went wrong.' };
    }
    this.past = [...this.past, { asked: task, did: did.slice(-12).join('; '), answer: end.text, wrote }].slice(-REMEMBER);
    this.spokeAt = Date.now();
    this.running = this.answer = this.agree = null;
    if (signal.aborted) this.drawn = false;
    this.set({ ...end, mic: false, input: false, words: '', held: false });
  }
}
