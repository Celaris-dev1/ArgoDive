#!/usr/bin/env bun
/** `dive "what you want done"`: one request, typed. `dive mcp`: the same for another assistant. */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { startDriver } from './driver.ts';
import { dive } from './engine.ts';
import type { Hooks, Turn } from './engine.ts';
import { keeping } from './folders.ts';
import { ensureDriver } from './install.ts';
import { serve } from './mcp.ts';
import { connect, noAI } from './model.ts';
import type { Ask } from './model.ts';
import { models, own, whose } from './providers.ts';
import { Screen } from './screen.ts';

const task = process.argv.slice(2).join(' ').trim();
if (!task) {
  console.error('Say what you want done, like: dive "open the calculator and work out 18 times 24"');
  process.exit(2);
}
const { DIVE_API_KEY: apiKey = '', DIVE_BASE_URL, DIVE_MODEL, DIVE_HOME, DIVE_DRIVER } = process.env;
const home = DIVE_HOME || join(homedir(), '.argo-dive');

/** A key alone is enough: it says whose it is, and the quickest model that fits is picked. */
async function thinker(): Promise<Ask> {
  const baseUrl = DIVE_BASE_URL || whose(apiKey)?.baseUrl;
  if (!baseUrl) return noAI;
  if (DIVE_MODEL) return connect({ baseUrl, apiKey, models: DIVE_MODEL.split(',') });
  const [model] = await models(baseUrl, apiKey);
  return model ? connect(own(baseUrl, apiKey, model)) : noAI;
}

const stop = new AbortController();
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const terminal = createInterface({ input: process.stdin, output: task === 'mcp' ? undefined : process.stdout });
const ask = (text: string) =>
  new Promise<string>((resolve, reject) => {
    stop.signal.addEventListener('abort', () => reject(stop.signal.reason), { once: true });
    terminal.question(text, resolve);
  });
for (const from of [process, terminal]) from.on('SIGINT', () => stop.abort(new Error('Stopped.')));

const report: Hooks['event'] = (event) => {
  if (event.type === 'step') console.log(`${event.saying}  ${seconds(event.thinkMs)}`);
  else if (event.type === 'acted' && event.report !== 'Done.') console.log(`  ${event.report}`);
  else if (event.type === 'checked' && !event.finished) console.log(`  Not done yet: ${event.missing}`);
  if (process.env.DIVE_DEBUG) console.error(JSON.stringify(event));
};

const began = performance.now();
const ready = Promise.all([ensureDriver(home).then((binary) => startDriver(DIVE_DRIVER || binary, join(home, 'driver-data'))), thinker()]);
let code = 1;
try {
  if (task === 'mcp') {
    // It answers from the first line; only the jobs wait until everything is ready.
    ready.catch(() => {});
    let past: Turn[] = [];
    const server = serve(async (job, hooks, signal) => {
      const [driver, think] = await ready;
      const outcome = await dive(job, new Screen(driver, undefined, keeping()), think, hooks, signal, past);
      past = [...past, { asked: job, did: '', answer: outcome.text }].slice(-6);
      return outcome;
    }, (line) => process.stdout.write(`${line}\n`));
    terminal.on('line', server.line);
    await new Promise<void>((resolve) => {
      terminal.on('close', resolve);
      stop.signal.addEventListener('abort', () => resolve(), { once: true });
    });
    server.end();
    await server.done();
    code = 0;
  } else {
    const [driver, think] = await ready;
    const screen = new Screen(driver, undefined, keeping());
    if (process.stdin.isTTY) await screen.hideFront(stop.signal);
    const outcome = await dive(
      task,
      screen,
      think,
      {
        confirm: async (about) => /^y(es)?$/i.test((await ask(`${about}\nOK? (y/n) `)).trim()),
        question: (text) => ask(`${text}\n> `),
        event: report,
      },
      stop.signal,
    );
    console.log(`${outcome.text}\n${outcome.steps} steps, ${seconds(performance.now() - began)}`);
    code = outcome.ok ? 0 : 1;
  }
} catch (error) {
  console.error(stop.signal.aborted ? 'Stopped.' : error instanceof Error ? error.message : String(error));
} finally {
  terminal.close();
  await ready.then(([driver]) => driver.close(), () => {});
}
process.exit(code);
