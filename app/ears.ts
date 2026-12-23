/** Turns speech into words, in a process of its own so the bar never stutters. Sound stays in memory and is dropped after. */
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import type { SpeechFiles } from '../src/speech.ts';

export type ToEars = { type: 'load'; files: SpeechFiles } | { type: 'start' } | { type: 'sound'; samples: Float32Array } | { type: 'finish'; quiet: boolean };
export type FromEars =
  | { type: 'words'; words: string; final: boolean }
  /** The person stopped talking: a short pause first, and then one long enough to be the end. */
  | { type: 'pause'; words: string; over: boolean };

interface Recognizer {
  createStream(): { acceptWaveform(sound: { sampleRate: number; samples: Float32Array }): void };
  decode(stream: unknown): void;
  getResult(stream: unknown): { text: string };
}

interface Pauses {
  acceptWaveform(samples: Float32Array): void;
  isDetected(): boolean;
  isEmpty(): boolean;
  pop(): void;
  reset(): void;
}

const RATE = 16_000;
/** How much sound the pause finder takes at a time. */
const WINDOW = 512;
/** The pause finder itself needs a tenth of a second more before it calls something quiet. */
const BREATH = RATE * 0.3;
const OVER = RATE * 0.8;
/** New sound needed before the words are worked out again. */
const FRESH = RATE * 0.3;
const LONGEST = RATE * 60;
/** After a pause, words worked out this recently already hold everything that was said. */
const RECENT = RATE * 1;

let recognizer: Recognizer | null = null;
let pauses: Pauses | null = null;
/** Where in the sound speech was last heard; 0 before any. */
let spoke = 0;
/** How far into the quiet the app has been told about. */
let told: 'nothing' | 'pause' | 'over' = 'nothing';
let checked = 0;
let sound = new Float32Array(LONGEST);
let used = 0;
let done = 0;
let planned = false;
let latest = '';

function words(): string {
  if (!recognizer || used < RATE * 0.2) return '';
  const stream = recognizer.createStream();
  stream.acceptWaveform({ sampleRate: RATE, samples: sound.slice(0, used) });
  recognizer.decode(stream);
  return recognizer.getResult(stream).text.trim();
}

/** Notices when the person stops talking. */
function listenForPauses() {
  if (!pauses) return;
  for (; checked + WINDOW <= used; checked += WINDOW) {
    pauses.acceptWaveform(sound.slice(checked, checked + WINDOW));
    if (pauses.isDetected()) {
      spoke = checked + WINDOW;
      told = 'nothing';
    }
    while (!pauses.isEmpty()) pauses.pop();
  }
  const quiet = used - spoke;
  if (!spoke || told === 'over' || quiet < BREATH) return;
  if (told === 'nothing') {
    told = 'pause';
    done = used;
    latest = words();
    send({ type: 'words', words: latest, final: false });
    if (latest) send({ type: 'pause', words: latest, over: false });
  }
  if (quiet < OVER) return;
  told = 'over';
  if (latest) send({ type: 'pause', words: latest, over: true });
}

function forget() {
  used = done = spoke = checked = 0;
  told = 'nothing';
  latest = '';
  pauses?.reset();
}

const send = (message: FromEars) => process.parentPort.postMessage(message);

process.parentPort.on('message', ({ data }: { data: ToEars }) => {
  if (data.type === 'load') {
    const { OfflineRecognizer, Vad } = createRequire(import.meta.url)('sherpa-onnx-node');
    const { tokens, pauses: model, ...transducer } = data.files;
    pauses = new Vad({ sileroVad: { model, threshold: 0.4, minSilenceDuration: 0.1, minSpeechDuration: 0.1, windowSize: WINDOW, maxSpeechDuration: 60 }, sampleRate: RATE, numThreads: 1, provider: 'cpu', debug: 0 }, 60);
    recognizer = new OfflineRecognizer({
      featConfig: { sampleRate: RATE, featureDim: 80 },
      modelConfig: { transducer, tokens, numThreads: Math.min(4, Math.max(2, Math.floor(availableParallelism() / 2))), provider: 'cpu', modelType: 'nemo_transducer', debug: 0 },
    });
  } else if (data.type === 'start') {
    forget();
  } else if (data.type === 'finish') {
    send({ type: 'words', words: data.quiet && latest && used - done < RECENT ? latest : words(), final: true });
    sound = new Float32Array(LONGEST);
    forget();
  } else {
    const part = data.samples.subarray(0, LONGEST - used);
    sound.set(part, used);
    used += part.length;
    listenForPauses();
    // Quiet holds no new words.
    if (planned || told !== 'nothing' || used - done < FRESH) return;
    planned = true;
    // Sound that is already waiting is taken in first, so slow computers skip rounds instead of falling behind.
    setImmediate(() => {
      planned = false;
      if (!used) return;
      done = used;
      const now = words();
      // New words are speech too, even when it was too soft for the pause finder.
      if (now !== latest) spoke = Math.max(spoke, used);
      latest = now;
      send({ type: 'words', words: latest, final: false });
    });
  }
});
