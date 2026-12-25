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
// Not part of the app: the tests of reacting and aiming need the same surroundings.
if (process.argv.includes('--test')) await make({ entrypoints: ['test/react.ts', 'test/play.ts'], target: 'node', external });
