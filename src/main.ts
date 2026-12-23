#!/usr/bin/env bun
/** `dive "what you want done"`: one request, typed. */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { startDriver } from './driver.ts';
import { dive } from './engine.ts';
import { ensureDriver } from './install-driver.ts';
import { connect } from './model.ts';
import { Screen } from './screen.ts';

const task = process.argv.slice(2).join(' ').trim();
if (!task) {
  console.error('Say what you want done, like: dive "open the calculator and work out 18 times 24"');
  process.exit(2);
}
const { DIVE_API_KEY: apiKey, DIVE_BASE_URL, DIVE_MODEL, DIVE_HOME, DIVE_DRIVER } = process.env;
if (!apiKey) {
  console.error("Argo Dive isn't open yet. To use your own model, set DIVE_API_KEY, DIVE_BASE_URL and DIVE_MODEL.");
  process.exit(1);
}

const home = DIVE_HOME || join(homedir(), '.argo-dive');
const stop = new AbortController();
process.on('SIGINT', () => stop.abort(new Error('Stopped.')));
const terminal = createInterface({ input: process.stdin, output: process.stdout });
terminal.on('SIGINT', () => stop.abort(new Error('Stopped.')));
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

const began = performance.now();
let code = 1;
let driver: Awaited<ReturnType<typeof startDriver>> | undefined;
try {
  driver = await startDriver(DIVE_DRIVER || (await ensureDriver(home)), join(home, 'driver-data'));
  const screen = new Screen(driver);
  if (process.stdin.isTTY) await screen.hideFront(stop.signal);
  const outcome = await dive(
    task,
    screen,
    connect({
      baseUrl: DIVE_BASE_URL || 'https://argoai.top/dive/v1',
      apiKey,
      models: DIVE_MODEL ? DIVE_MODEL.split(',') : ['glm-5.3-flash', 'deepseek-v4.1-flash'],
    }),
    {
      confirm: async (about) =>
        /^y(es)?$/i.test((await terminal.question(`${about}\nOK? (y/n) `, { signal: stop.signal })).trim()),
      question: (text) => terminal.question(`${text}\n> `, { signal: stop.signal }),
      event(event) {
        if (event.type === 'step') console.log(`${event.saying}  ${seconds(event.thinkMs)}`);
        else if (event.type === 'acted' && event.report !== 'Done.') console.log(`  ${event.report}`);
        else if (event.type === 'checked' && !event.finished) console.log(`  Not done yet: ${event.missing}`);
        if (process.env.DIVE_DEBUG) console.error(JSON.stringify(event));
      },
    },
    stop.signal,
  );
  console.log(`${outcome.text}\n${outcome.steps} steps, ${seconds(performance.now() - began)}`);
  code = outcome.ok ? 0 : 1;
} catch (error) {
  console.error(stop.signal.aborted ? 'Stopped.' : error instanceof Error ? error.message : String(error));
} finally {
  driver?.close();
  terminal.close();
}
process.exit(code);
