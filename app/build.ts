/** Bundles the desktop app into build/. */
import { cp, mkdir, rm } from 'node:fs/promises';

const out = 'build';
await rm(out, { recursive: true, force: true });
await mkdir(out);
const external = ['electron', 'sherpa-onnx-node', 'koffi'];
const make = async (options: Bun.BuildConfig) => {
  const result = await Bun.build({ outdir: out, ...options });
  if (!result.success) throw new AggregateError(result.logs);
};
await make({ entrypoints: ['app/main.ts', 'app/ears.ts'], target: 'node', external });
await make({ entrypoints: ['app/preload.ts'], target: 'node', format: 'cjs', external, naming: '[name].cjs' });
await make({ entrypoints: ['app/page.ts'], target: 'browser' });
for (const file of ['page.html', 'theme.css', 'eyes.css', 'bar.css', 'overlay.css', 'settings.css', 'welcome.css', 'ai.css', 'tray.png', 'trayTemplate.png', 'trayTemplate@2x.png']) await cp(`app/${file}`, `${out}/${file}`);
await cp('node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2', `${out}/geist.woff2`);
await cp('node_modules/@fontsource-variable/shantell-sans/files/shantell-sans-latin-wght-normal.woff2', `${out}/shantell.woff2`);
// The app for Android: the same engine and looks, where nothing of the computer's own is there to be imported.
const phone = 'android/app/src/main/assets';
await rm(phone, { recursive: true, force: true });
await mkdir(phone, { recursive: true });
await make({ entrypoints: ['phone/page.ts'], outdir: phone, target: 'browser', define: { 'process.platform': '"android"' }, minify: true });
for (const file of ['theme.css', 'eyes.css', 'bar.css', 'ai.css']) await cp(`app/${file}`, `${phone}/${file}`);
for (const file of ['page.html', 'phone.css']) await cp(`phone/${file}`, `${phone}/${file}`);
await cp(`${out}/geist.woff2`, `${phone}/geist.woff2`);
// Not part of the app: the tests of reacting and aiming need the same surroundings.
if (process.argv.includes('--test')) await make({ entrypoints: ['test/react.ts', 'test/play.ts'], target: 'node', external });
