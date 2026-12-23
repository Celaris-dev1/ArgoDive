import { mountBar } from './bar.ts';
import { mountOverlay } from './overlay.ts';
import { mountSettings } from './settings.ts';
import type { BarBridge, Drawing, SettingsBridge } from './state.ts';

const { dive } = window as unknown as {
  dive: {
    bar: BarBridge;
    settings: SettingsBridge;
    mac: boolean;
    grab(on: boolean): void;
    onDraw(listener: (drawing: Drawing) => void): void;
    ready(): void;
  };
};
if (location.hash === '#overlay') dive.onDraw(mountOverlay(document.body, dive.grab).draw);
else if (location.hash === '#settings') void mountSettings(document.body, dive.settings, dive.mac);
else mountBar(document.body, { bridge: dive.bar, mac: dive.mac });
if (location.hash !== '#settings') dive.ready();
