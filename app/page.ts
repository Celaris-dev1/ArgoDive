import { mountBar } from './bar.ts';
import { mountOverlay } from './overlay.ts';
import { mountSettings } from './settings.ts';
import { follow, watch } from './sight.ts';
import type { Clock } from './sight.ts';
import type { BarBridge, Drawing, SettingsBridge, Watched, WelcomeBridge } from './state.ts';
import { mountWelcome } from './welcome.ts';

const { dive } = window as unknown as {
  dive: {
    bar: BarBridge;
    settings: SettingsBridge;
    welcome: WelcomeBridge;
    mac: boolean;
    grab(on: boolean): void;
    onDraw(listener: (drawing: Drawing) => void): void;
    ready(): void;
    sight: { started(): void; seen(spot?: { x: number; y: number }): void };
  };
};
if (location.hash === '#overlay') dive.onDraw(mountOverlay(document.body, dive.grab).draw);
else if (location.hash === '#sight') Object.assign(window, { watchSpot: (spot: Watched, clock: Clock, within?: Watched) => (within ? follow(spot, within, clock, dive.sight.started, dive.sight.seen) : watch(spot, dive.sight.started, () => dive.sight.seen())) });
else if (location.hash === '#settings') void mountSettings(document.body, dive.settings, dive.mac);
else if (location.hash === '#welcome') void mountWelcome(document.body, dive.welcome, dive.mac);
else mountBar(document.body, { bridge: dive.bar });
if (!['#settings', '#welcome', '#sight'].includes(location.hash)) dive.ready();
