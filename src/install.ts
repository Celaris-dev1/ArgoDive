/** Downloads the exact files we tested, and refuses any file whose checksum differs. */
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, open, rename, rm, stat } from 'node:fs/promises';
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
/** One file for both kinds of Mac. */
const MAC = {
  url: `${DRIVER}-darwin-universal-binary.tar.gz`,
  sha256: '2bb8dc4a7e69185ffd04c4a9c0eab590bd2c54b72c2c1be13ab675be4f487732',
  binary: 'cua-driver',
};
const DRIVERS: Partial<Record<string, Download & { binary: string }>> = {
  'darwin-arm64': MAC,
  'darwin-x64': MAC,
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
  const folder = dirname(file);
  await mkdir(dirname(folder), { recursive: true });
  const work = await mkdtemp(join(dirname(folder), 'download-'));
  try {
    const archive = join(work, basename(wanted.url));
    const out = join(work, 'out');
    await download(wanted, archive, progress);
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

/** A single file that needs no unpacking. */
export async function ensureFile(wanted: Download, file: string): Promise<void> {
  if (await stat(file).then(Boolean, () => false)) return;
  await mkdir(dirname(file), { recursive: true });
  const part = `${file}.${process.pid}`;
  try {
    await download(wanted, part);
    await rename(part, file);
  } finally {
    await rm(part, { force: true });
  }
}

const TRIES = 6;

/** Straight to disk, because a voice model can be half a gigabyte. A dropped connection carries on where it stopped. */
export async function download({ url, sha256 }: Download, to: string, progress?: (part: number) => void): Promise<void> {
  const hash = createHash('sha256');
  const file = await open(to, 'w');
  let got = 0;
  let size = 0;
  try {
    for (let left = TRIES; ; ) {
      try {
        const response = await fetch(url, got ? { headers: { range: `bytes=${got}-` } } : {});
        if (!response.body || response.status !== (got ? 206 : 200)) throw new Error(`Answered ${response.status}`);
        size ||= Number(response.headers.get('content-length')) || 0;
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          await file.write(chunk);
          hash.update(chunk);
          got += chunk.length;
          left = TRIES;
          if (size) progress?.(Math.min(got / size, 1));
        }
        if (got >= size) break;
      } catch {
        if (--left <= 0) throw new Error('A download failed. Check your internet and try again.');
        await new Promise((resolve) => setTimeout(resolve, 1_500));
      }
    }
  } finally {
    await file.close();
  }
  if (hash.digest('hex') !== sha256) throw new Error('A download was not the file we expected, so it was not used.');
}
