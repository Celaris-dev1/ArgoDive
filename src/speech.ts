/** The speech models: downloaded once, and run on the person's own computer. */
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { ensure, ensureFile } from './install.ts';

const FROM = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models';
const model = (name: string, folder: string, sha256: string) => ({ url: `${FROM}/${name}.tar.bz2`, inner: name, folder, sha256 });
/** The small one is about 100 MB. The large one is 490 MB and makes far fewer mistakes with accents, but needs a faster computer. */
const MODELS = {
  small: model('sherpa-onnx-nemo-parakeet_tdt_transducer_110m-en-36000-int8', 'speech-en-110m', 'f628312e9fdf8686374cb01a69425c41732529d540860311f16f37cbc32cfe9b'),
  large: model('sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8', 'speech-600m-v3', 'a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1'),
};
/** Silero, less than a megabyte: tells speech from other sound, so a fan or a keyboard does not keep Dive waiting. */
const PAUSES = { url: `${FROM}/silero_vad.onnx`, sha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6' };
export type Voice = keyof typeof MODELS;

export interface SpeechFiles {
  encoder: string;
  decoder: string;
  joiner: string;
  tokens: string;
  pauses: string;
}

const file = (home: string, voice: Voice, name: string) => join(home, MODELS[voice].folder, name);

export const hasSpeech = (home: string, voice: Voice) => stat(file(home, voice, 'tokens.txt')).then(Boolean, () => false);

export async function ensureSpeech(home: string, progress?: (part: number) => void, voice: Voice = 'small'): Promise<SpeechFiles> {
  const pauses = join(home, 'pauses-silero.onnx');
  await ensureFile(PAUSES, pauses);
  await ensure(MODELS[voice], file(home, voice, 'tokens.txt'), progress);
  return {
    encoder: file(home, voice, 'encoder.int8.onnx'),
    decoder: file(home, voice, 'decoder.int8.onnx'),
    joiner: file(home, voice, 'joiner.int8.onnx'),
    tokens: file(home, voice, 'tokens.txt'),
    pauses,
  };
}
