/** The microphone, as 16 kHz mono sound, with how loud it is. */
export interface Mic {
  stop(): void;
}

const RATE = 16_000;
/** Sends each block of sound to the page as it is; runs on the audio thread. */
const TAP = `registerProcessor('tap', class extends AudioWorkletProcessor {
  process(inputs) { const sound = inputs[0]?.[0]; if (sound) this.port.postMessage(sound.slice()); return true; }
});`;

export async function startMic(
  onSound: (samples: Float32Array) => void,
  onLevel: (level: number) => void,
  /** Which microphone; empty for the computer's own choice. */
  device = '',
): Promise<Mic> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { ...(device ? { deviceId: device } : {}), channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const context = new AudioContext({ sampleRate: RATE });
  const stop = () => {
    for (const track of stream.getTracks()) track.stop();
    void context.close();
  };
  try {
    const code = URL.createObjectURL(new Blob([TAP], { type: 'text/javascript' }));
    await context.audioWorklet.addModule(code);
    URL.revokeObjectURL(code);
    const tap = new AudioWorkletNode(context, 'tap');
    context.createMediaStreamSource(stream).connect(tap);
    // Blocks are 8 ms long; 100 ms at a time is plenty for live words.
    let block = new Float32Array(RATE / 10);
    let used = 0;
    tap.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      for (let i = 0; i < data.length; ) {
        const part = data.subarray(i, i + block.length - used);
        block.set(part, used);
        used += part.length;
        i += part.length;
        if (used < block.length) continue;
        const loud = Math.sqrt(block.reduce((sum, v) => sum + v * v, 0) / block.length);
        onLevel(Math.min(loud * 7, 1));
        onSound(block);
        block = new Float32Array(RATE / 10);
        used = 0;
      }
    };
  } catch (error) {
    stop();
    throw error;
  }
  return { stop };
}
