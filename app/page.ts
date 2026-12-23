import { mountBar } from './bar.ts';
import { mountOverlay } from './overlay.ts';
import type { BarBridge, Drawing } from './state.ts';

const { dive } = window as unknown as {
  dive: { bar: BarBridge; onDraw(listener: (drawing: Drawing) => void): void; ready(): void };
};
if (location.hash === '#overlay') dive.onDraw(mountOverlay(document.body).draw);
else mountBar(document.body, { bridge: dive.bar });
dive.ready();
