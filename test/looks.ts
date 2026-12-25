/** How long looking and acting take on this computer, and what of it costs the time: `bun test/looks.ts <app> <part of its title>`. */
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDriver } from '../src/driver.ts';
import { ensureDriver } from '../src/install.ts';
import { Screen } from '../src/screen.ts';

const [app = 'Notepad', title = app] = process.argv.slice(2);
const driver = await startDriver(process.env.DIVE_DRIVER ?? (await ensureDriver(homedir())), join(tmpdir(), 'dive-looks'));
const screen = new Screen(driver);
await screen.look();
const opening = performance.now();
const { look, report } = await screen.act([{ do: 'open', name: app }]);
console.log(`TIME open ${app}: ${Math.round(performance.now() - opening)} ms, ${report}`);
const window = look.windows.find((each) => `${each.app} ${each.title}`.toLowerCase().includes(title.toLowerCase()));
if (!window) throw new Error(`${app} did not open: ${JSON.stringify(look.windows)}`);
const id = { pid: window.pid, window_id: window.id };
const looking = { ...id, max_image_dimension: 1280, max_elements: 400, tree_format: 'both' };
const front = { delivery_mode: 'foreground' };
const key = (args: object) => ({ tool: 'press_key', args: { key: 'end', ...args } });
const steps = (list: object[], more: object = {}) => ({ ...id, steps: list, ...more });
const tests: [name: string, tool: string, args: Record<string, unknown>][] = [
  ['list of windows', 'list_windows', {}],
  ['look', 'get_window_state', looking],
  ['look without a picture', 'get_window_state', { ...looking, include_screenshot: false }],
  ['only a picture', 'get_window_state', { ...looking, include_accessibility_tree: false }],
  ['bring to the front', 'bring_to_front', id],
  ['one key, borrowed focus', 'run_steps', steps([key(front)], { foreground_fallback: true })],
  ['three keys, borrowed focus', 'run_steps', steps([key(front), key(front), key(front)], { foreground_fallback: true })],
  ['three quiet keys', 'run_steps', steps([key({}), key({}), key({})])],
  ['one key to the front window', 'press_key', { key: 'end', scope: 'desktop' }],
  ['three keys to the front window', 'run_steps', { steps: [1, 2, 3].map(() => key({ scope: 'desktop' })) }],
  ['20 letters to the front window', 'type_text', { text: 'twenty letters here.', scope: 'desktop' }],
  ['20 letters to the front window, no pause', 'type_text', { text: 'twenty letters here.', scope: 'desktop', delay_ms: 0 }],
  ['20 letters, quietly', 'run_steps', steps([{ tool: 'type_text', args: { text: 'twenty letters here.' } }])],
  ['20 letters, quietly, no pause', 'run_steps', steps([{ tool: 'type_text', args: { text: 'twenty letters here.', delay_ms: 0 } }])],
  ['20 letters, borrowed focus', 'run_steps', steps([{ tool: 'type_text', args: { text: 'twenty letters here.', ...front } }], { foreground_fallback: true })],
];
for (const [name, tool, args] of tests) {
  const times: number[] = [];
  let failed = '';
  for (let i = 0; i < 4; i++) {
    const from = performance.now();
    const result = await driver.call(tool, args);
    times.push(Math.round(performance.now() - from));
    if (result.isError) failed = JSON.stringify(result.content).slice(0, 200);
  }
  console.log(`TIME ${name}: ${times.join(', ')} ms ${failed}`);
}
driver.close();
process.exit(0);
