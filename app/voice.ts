/** Reads what Dive says out loud, with a voice that is already on the computer. */
export interface Voice {
  say(text: string): void;
  hush(): void;
  talking(): boolean;
}

export function createVoice(): Voice {
  let until: SpeechSynthesisUtterance | null = null;
  // Voices arrive a moment after they are first asked for.
  speechSynthesis.getVoices();
  return {
    say(text) {
      speechSynthesis.cancel();
      // A voice from the internet would send away what is on the screen.
      const mine = speechSynthesis.getVoices().filter((voice) => voice.localService && voice.lang.startsWith('en'));
      const voice = mine.find(({ default: usual }) => usual) ?? mine[0];
      if (!voice || !text) return;
      const words = new SpeechSynthesisUtterance(text);
      words.voice = voice;
      words.rate = 1.1;
      until = words;
      const over = () => {
        if (until === words) until = null;
      };
      words.addEventListener('end', over);
      words.addEventListener('error', over);
      speechSynthesis.speak(words);
    },
    hush() {
      until = null;
      speechSynthesis.cancel();
    },
    talking: () => until !== null,
  };
}
