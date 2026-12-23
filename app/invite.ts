/** The invite code that lets this computer use Argo Dive's gateway. It is kept encrypted by the computer itself. */
import { safeStorage } from 'electron';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const file = (home: string) => join(home, 'invite');

/** Codes are read out and retyped, so case, spaces and missing dashes are forgiven. */
export const tidy = (typed: string) => typed.toUpperCase().replace(/[^A-Z0-9]/g, '').match(/.{1,4}/g)?.join('-') ?? '';

export async function loadInvite(home: string): Promise<string> {
  try {
    return (await safeStorage.decryptStringAsync(readFileSync(file(home)))).result;
  } catch {
    return '';
  }
}

export async function saveInvite(home: string, code: string) {
  mkdirSync(home, { recursive: true });
  // Without a safe place to keep it, it is asked for again next time.
  if (await safeStorage.isAsyncEncryptionAvailable()) writeFileSync(file(home), await safeStorage.encryptStringAsync(code), { mode: 0o600 });
}

export const forgetInvite = (home: string) => rmSync(file(home), { force: true });

export async function checkInvite(baseUrl: string, code: string): Promise<'good' | 'bad' | 'offline'> {
  try {
    const { ok, status } = await fetch(`${baseUrl}/me`, { headers: { authorization: `Bearer ${code}` }, signal: AbortSignal.timeout(15_000) });
    return ok ? 'good' : status === 403 ? 'bad' : 'offline';
  } catch {
    return 'offline';
  }
}
