/** Turns speech into words, in a process of its own so the bar never stutters. Sound stays in memory and is dropped after. */
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import type { SpeechFiles } from '../src/speech.ts';

export type ToEars = { type: 'load'; files: SpeechFiles } | { type: 'start' } | { type: 'sound'; samples: Float32Array } | { type: 'finish'; quiet: boolean };
export type FromEars = { type: 'words'; words: string; final: boolean };

interface Recognizer {
  createStream(): { acceptWaveform(sound: { sampleRate: number; samples: Float32Array }): void };
  decode(stream: unknown): void;
  getResult(stream: unknown): { text: string };
}

const RATE = 16_000;
/** New sound needed before the words are worked out again. */
const FRESH = RATE * 0.3;
const LONGEST = RATE * 60;
/** After a second of quiet, words worked out this recently already hold everything that was said. */
const RECENT = RATE * 0.7;

let recognizer: Recognizer | null = null;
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

const send = (message: FromEars) => process.parentPort.postMessage(message);

process.parentPort.on('message', ({ data }: { data: ToEars }) => {
  if (data.type === 'load') {
    const { OfflineRecognizer } = createRequire(import.meta.url)('sherpa-onnx-node');
    const { tokens, ...transducer } = data.files;
    recognizer = new OfflineRecognizer({
      featConfig: { sampleRate: RATE, featureDim: 80 },
      modelConfig: { transducer, tokens, numThreads: Math.min(4, Math.max(2, Math.floor(availableParallelism() / 2))), provider: 'cpu', modelType: 'nemo_transducer', debug: 0 },
    });
  } else if (data.type === 'start') {
    used = done = 0;
    latest = '';
  } else if (data.type === 'finish') {
    send({ type: 'words', words: data.quiet && latest && used - done < RECENT ? latest : words(), final: true });
    sound = new Float32Array(LONGEST);
    used = done = 0;
    latest = '';
  } else {
    const part = data.samples.subarray(0, LONGEST - used);
    sound.set(part, used);
    used += part.length;
    if (planned || used - done < FRESH) return;
    planned = true;
    // Sound that is already waiting is taken in first, so slow computers skip rounds instead of falling behind.
    setImmediate(() => {
      planned = false;
      if (!used) return;
      done = used;
      latest = words();
      send({ type: 'words', words: latest, final: false });
    });
  }
});
