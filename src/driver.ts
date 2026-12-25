/**
 * Talks to the pinned cua driver, the program that sees windows and presses their buttons.
 * It runs as a child process and speaks MCP over stdin/stdout, one JSON message per line.
 */
import { spawn } from 'node:child_process';

export interface DriverContent {
  type: string;
  text?: string;
  data?: string;
  mimeType?: string;
}

export interface DriverResult {
  content?: DriverContent[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export interface Driver {
  call(tool: string, args?: Record<string, unknown>, signal?: AbortSignal): Promise<DriverResult>;
  close(): void;
}

export class DriverError extends Error {}

const CALL_TIMEOUT_MS = 65_000;

/** Usage reporting and update checks stay off, so nothing about the screen goes to the driver's makers. */
const QUIET = {
  CUA_DRIVER_RS_TELEMETRY_ENABLED: '0',
  CUA_TELEMETRY_ENABLED: '0',
  CUA_DRIVER_RS_UPDATE_CHECK: '0',
};

interface Waiting {
  resolve(value: DriverResult): void;
  reject(error: unknown): void;
}

/** On a Mac the driver works under Dive's own permissions instead of asking for its own, so there is one name to allow. */
const ON_MAC = process.platform === 'darwin' ? ['--direct', '--embedded', '--host-bundle-id', 'top.argoai.dive'] : [];

/** Dive draws its own cursor, so the driver's is switched off. */
export async function startDriver(binary: string, home: string): Promise<Driver> {
  // The driver never needs our gateway key, so it does not get one.
  const { DIVE_API_KEY: _key, ...env } = process.env;
  const child = spawn(binary, ['mcp', '--no-overlay', ...ON_MAC], {
    env: { ...env, ...QUIET, CUA_DRIVER_RS_HOME: home },
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  });
  const waiting = new Map<number, Waiting>();
  let next = 1;
  let buffer = '';
  let ended: DriverError | null = null;

  const end = (message: string) => {
    ended ??= new DriverError(message);
    for (const w of [...waiting.values()]) w.reject(ended);
  };
  child.on('error', () => end('Screen control could not start.'));
  child.on('exit', () => end('Screen control stopped.'));
  child.stdin.on('error', () => end('Screen control stopped.'));
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      let message: { id?: unknown; result?: DriverResult; error?: { message?: string } };
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      if (typeof message.id !== 'number') continue;
      const w = waiting.get(message.id);
      if (message.error) w?.reject(new DriverError(message.error.message ?? 'Screen control failed.'));
      else w?.resolve(message.result ?? {});
    }
  });

  function send(method: string, params: unknown, signal?: AbortSignal): Promise<DriverResult> {
    if (ended) return Promise.reject(ended);
    signal?.throwIfAborted();
    const id = next++;
    return new Promise<DriverResult>((resolve, reject) => {
      const settle = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
        waiting.delete(id);
      };
      const stop = () => {
        settle();
        reject(signal?.reason);
      };
      const timer = setTimeout(() => {
        settle();
        reject(new DriverError('Screen control took too long.'));
      }, CALL_TIMEOUT_MS);
      signal?.addEventListener('abort', stop, { once: true });
      waiting.set(id, {
        resolve: (value) => {
          settle();
          resolve(value);
        },
        reject: (error) => {
          settle();
          reject(error);
        },
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  const close = () => {
    child.stdin.end();
    child.kill();
  };
  try {
    await send('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'argo-dive', version: '0' },
    });
  } catch (error) {
    close();
    throw error;
  }
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  return {
    call: (tool, args = {}, signal) => send('tools/call', { name: tool, arguments: args }, signal),
    close,
  };
}

export function resultText(result: DriverResult): string {
  return (result.content ?? [])
    .filter((part) => part.type === 'text' && part.text)
    .map((part) => part.text)
    .join('\n')
    .trim();
}
