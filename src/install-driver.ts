/** Downloads the one driver version we tested, and refuses any file whose checksum differs. */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const VERSION = '0.38.0';
const SOURCE = `https://github.com/trycua/cua/releases/download/cua-driver-rs-v${VERSION}`;
const FILES: Partial<Record<string, { file: string; sha256: string; binary: string }>> = {
  'win32-x64': {
    file: `cua-driver-rs-${VERSION}-windows-x86_64-binary.zip`,
    sha256: '5edaa74d0afa1b55a9668dbc4f32736507bd2bd4d75b18ca1dc8881bb12402b5',
    binary: 'cua-driver.exe',
  },
  'linux-x64': {
    file: `cua-driver-rs-${VERSION}-linux-x86_64-binary.tar.gz`,
    sha256: '31ab9709dd91ce73677e49b9f3e75c6f0d3e4d9625c286c9e58262bfbea698dd',
    binary: 'cua-driver',
  },
};

export async function ensureDriver(home: string): Promise<string> {
  const wanted = FILES[`${process.platform}-${process.arch}`];
  if (!wanted) throw new Error("Argo Dive doesn't run on this kind of computer yet.");
  const folder = join(home, `driver-${VERSION}`);
  const binary = join(folder, wanted.binary);
  if (await stat(binary).catch(() => null)) return binary;

  const response = await fetch(`${SOURCE}/${wanted.file}`);
  if (!response.ok) throw new Error('Could not download screen control. Check your internet and try again.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== wanted.sha256)
    throw new Error('The screen control download was not the file we expected, so it was not used.');

  await mkdir(home, { recursive: true });
  const work = await mkdtemp(join(home, 'download-'));
  try {
    const archive = join(work, wanted.file);
    const out = join(work, 'out');
    await writeFile(archive, bytes);
    await mkdir(out);
    // Windows 10 and later ship a tar that also opens zip files; name it so another tar on PATH is not used.
    const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    if (spawnSync(tar, ['-xf', archive, '-C', out]).status !== 0) throw new Error('Could not unpack screen control.');
    if (process.platform !== 'win32') await chmod(join(out, wanted.binary), 0o755);
    await rename(out, folder).catch(async (error) => {
      // Another Dive finished the same download first.
      if (!(await stat(binary).catch(() => null))) throw error;
    });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  return binary;
}
