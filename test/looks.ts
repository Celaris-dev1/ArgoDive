/** How long one look at a big web page takes, and what of it costs the time. */
import { homedir } from 'node:os';
import { startDriver } from '../src/driver.ts';
import { ensureDriver } from '../src/install.ts';
import { Screen } from '../src/screen.ts';

const driver = await startDriver(await ensureDriver(homedir()), homedir());
const screen = new Screen(driver);
await screen.look();
const { look } = await screen.act([{ do: 'open', name: 'https://en.wikipedia.org/wiki/Lagos' }]);
if (!look.window) throw new Error('The page did not open.');
const base = { pid: look.window.pid, window_id: look.window.id, max_image_dimension: 1280 };
for (const [name, args] of Object.entries({
  'as Dive looks': { max_elements: 400, tree_format: 'both' },
  'no picture': { max_elements: 400, tree_format: 'both', include_screenshot: false },
  'only the picture': { include_accessibility_tree: false },
  '250 parts': { max_elements: 250, tree_format: 'both' },
  '150 parts': { max_elements: 150, tree_format: 'both' },
  'half a second': { max_elements: 400, tree_format: 'both', timeout_ms: 500 },
})) {
  const times: number[] = [];
  let size = 0;
  for (let i = 0; i < 4; i++) {
    const from = performance.now();
    const result = await driver.call('get_window_state', { ...base, ...args });
    times.push(Math.round(performance.now() - from));
    size = String(result.structuredContent?.tree_markdown ?? '').length;
  }
  console.log(`LOOK ${name}: ${times.join(', ')} ms, ${size} letters`);
}
driver.close();
process.exit(0);
