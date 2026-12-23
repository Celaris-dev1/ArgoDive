/** The water inside the bar. It rises and moves with the person's voice, flows during work and drains at the end. */
export interface Water {
  fill(level: number, flow: number): void;
  /** How loud the person is right now, 0 to 1. */
  voice(level: number): void;
}

export function createWater(canvas: HTMLCanvasElement): Water {
  const pen = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let [level, wanted, flow, loud, heard, phase, last, running] = [0, 0, 0, 0, 0, 0, 0, false];

  function draw(now: number) {
    const gap = Math.min((now - last) / 1000, 0.05);
    last = now;
    level += (wanted - level) * Math.min(gap * 5, 1);
    loud += (heard - loud) * Math.min(gap * 14, 1);
    phase += gap * (1.4 + flow * 3 + loud * 5);
    const ratio = devicePixelRatio || 1;
    const [w, h] = [canvas.clientWidth, canvas.clientHeight];
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    if (pen) {
      pen.setTransform(ratio, 0, 0, ratio, 0, 0);
      pen.clearRect(0, 0, w, h);
      if (level > 0.01) {
        wave(pen, w, h, 0.62, '#0b4d5a', 1.7);
        wave(pen, w, h, 1, '#0d6270', 0);
      }
    }
    running = !still.matches && (level > 0.01 || wanted > 0);
    if (running) requestAnimationFrame(draw);
  }

  function wave(p: CanvasRenderingContext2D, w: number, h: number, depth: number, color: string, shift: number) {
    const swell = 1.6 + flow * 1.5 + loud * h * 0.2;
    const top = h - h * level * (2 - depth) - loud * h * 0.18;
    p.beginPath();
    p.moveTo(0, h);
    for (let x = 0; x <= w + 6; x += 6) {
      const a = Math.sin(x / 38 + phase * (shift ? -1 : 1) + shift);
      const b = Math.sin(x / 17 - phase * 1.7 + shift * 2) * 0.45;
      p.lineTo(x, top + (a + b) * swell);
    }
    p.lineTo(w, h);
    p.fillStyle = color;
    p.fill();
  }

  const wake = () => {
    if (running) return;
    running = true;
    last = performance.now();
    if (still.matches) level = wanted;
    requestAnimationFrame(draw);
  };
  return {
    fill(next, speed) {
      wanted = next;
      flow = speed;
      wake();
    },
    voice(next) {
      heard = next;
    },
  };
}
