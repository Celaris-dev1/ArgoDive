/** Downloads the exact files we tested, and refuses any file whose checksum differs. */
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';

interface Download {
  url: string;
  sha256: string;
  /** Folder inside the archive that holds the files; the archive's top when left out. */
  inner?: string;
}

const VERSION = '0.38.0';
const DRIVER = `https://github.com/trycua/cua/releases/download/cua-driver-rs-v${VERSION}/cua-driver-rs-${VERSION}`;
const DRIVERS: Partial<Record<string, Download & { binary: string }>> = {
  'win32-x64': {
    url: `${DRIVER}-windows-x86_64-binary.zip`,
    sha256: '5edaa74d0afa1b55a9668dbc4f32736507bd2bd4d75b18ca1dc8881bb12402b5',
    binary: 'cua-driver.exe',
  },
  'linux-x64': {
    url: `${DRIVER}-linux-x86_64-binary.tar.gz`,
    sha256: '31ab9709dd91ce73677e49b9f3e75c6f0d3e4d9625c286c9e58262bfbea698dd',
    binary: 'cua-driver',
  },
};

export async function ensureDriver(home: string): Promise<string> {
  const wanted = DRIVERS[`${process.platform}-${process.arch}`];
  if (!wanted) throw new Error("Argo Dive doesn't run on this kind of computer yet.");
  const binary = join(home, `driver-${VERSION}`, wanted.binary);
  await ensure(wanted, binary);
  if (process.platform !== 'win32') await chmod(binary, 0o755);
  return binary;
}

/** Makes sure `file` exists, unpacking the archive into the folder around it when it does not. */
export async function ensure(wanted: Download, file: string, progress?: (part: number) => void): Promise<void> {
  const there = () => stat(file).then(Boolean, () => false);
  if (await there()) return;
  const bytes = await download(wanted, progress);

  const folder = dirname(file);
  await mkdir(dirname(folder), { recursive: true });
  const work = await mkdtemp(join(dirname(folder), 'download-'));
  try {
    const archive = join(work, basename(wanted.url));
    const out = join(work, 'out');
    await writeFile(archive, bytes);
    await mkdir(out);
    // Windows 10 and later ship a tar that also opens zip files; name it so another tar on PATH is not used.
    const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    await promisify(execFile)(tar, ['-xf', archive, '-C', out], { windowsHide: true }).catch(() => {
      throw new Error('The download could not be unpacked.');
    });
    await rename(join(out, wanted.inner ?? ''), folder).catch(async (error) => {
      // Another Dive finished the same download first.
      if (!(await there())) throw error;
    });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function download({ url, sha256 }: Download, progress?: (part: number) => void): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error('A download failed. Check your internet and try again.');
  const size = Number(response.headers.get('content-length')) || 0;
  const chunks: Uint8Array[] = [];
  let got = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    chunks.push(chunk);
    got += chunk.length;
    if (size) progress?.(Math.min(got / size, 1));
  }
  const bytes = Buffer.concat(chunks);
  if (createHash('sha256').update(bytes).digest('hex') !== sha256)
    throw new Error('A download was not the file we expected, so it was not used.');
  return bytes;
}
