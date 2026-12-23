/** The speech model: about 100 MB, downloaded once, and run on the person's own computer. */
import { join } from 'node:path';
import { ensure } from './install.ts';

const NAME = 'sherpa-onnx-nemo-parakeet_tdt_transducer_110m-en-36000-int8';
const MODEL = {
  url: `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${NAME}.tar.bz2`,
  sha256: 'f628312e9fdf8686374cb01a69425c41732529d540860311f16f37cbc32cfe9b',
  inner: NAME,
};

export interface SpeechFiles {
  encoder: string;
  decoder: string;
  joiner: string;
  tokens: string;
}

export async function ensureSpeech(home: string, progress?: (part: number) => void): Promise<SpeechFiles> {
  const file = (name: string) => join(home, 'speech-en-110m', name);
  await ensure(MODEL, file('tokens.txt'), progress);
  return {
    encoder: file('encoder.int8.onnx'),
    decoder: file('decoder.int8.onnx'),
    joiner: file('joiner.int8.onnx'),
    tokens: file('tokens.txt'),
  };
}
