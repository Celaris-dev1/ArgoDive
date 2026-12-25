import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { download } from '../src/install.ts';

const bytes = new Uint8Array(40_000).map((_, i) => i % 251);
const sha256 = createHash('sha256').update(bytes).digest('hex');

test('a download that breaks off carries on where it stopped', async () => {
  const asked: (string | undefined)[] = [];
  const server = Bun.listen({
    hostname: '127.0.0.1',
    port: 0,
    socket: {
      data(socket, request) {
        const from = /range: bytes=(\d+)-/i.exec(request.toString())?.[1];
        asked.push(from);
        // Promises everything the first time, and hangs up in the middle.
        const part = from ? bytes.slice(Number(from)) : bytes.slice(0, 20_000);
        socket.write(`HTTP/1.1 ${from ? '206 Partial Content' : '200 OK'}\r\ncontent-length: ${bytes.length - Number(from ?? 0)}\r\n\r\n`);
        socket.write(part);
        // What was sent gets a moment to arrive, as it does on a real line.
        setTimeout(() => socket.end(), 50);
      },
    },
  });
  const to = join(await mkdtemp(join(tmpdir(), 'dive-')), 'file');
  await download({ url: `http://127.0.0.1:${server.port}`, sha256 }, to);
  server.stop(true);
  expect(new Uint8Array(await readFile(to))).toEqual(bytes);
  // How much arrived before the line dropped is up to the network, so any later start will do.
  expect(asked[0]).toBeUndefined();
  expect(Number(asked.at(-1))).toBeGreaterThan(0);
}, 20_000);
