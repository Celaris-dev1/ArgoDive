/** What must not lie around in the open: the invite code and the person's own AI key. The computer itself keeps them encrypted. */
import { safeStorage } from 'electron';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type Secret = 'invite' | 'key';

/** Codes are read out and retyped, so case, spaces and missing dashes are forgiven. */
export const tidy = (typed: string) => typed.toUpperCase().replace(/[^A-Z0-9]/g, '').match(/.{1,4}/g)?.join('-') ?? '';

export async function loadSecret(home: string, name: Secret): Promise<string> {
  try {
    return (await safeStorage.decryptStringAsync(readFileSync(join(home, name)))).result;
  } catch {
    return '';
  }
}

export async function saveSecret(home: string, name: Secret, value: string) {
  mkdirSync(home, { recursive: true });
  // Without a safe place to keep it, it is asked for again next time.
  if (await safeStorage.isAsyncEncryptionAvailable()) writeFileSync(join(home, name), await safeStorage.encryptStringAsync(value), { mode: 0o600 });
}

export const forgetSecret = (home: string, name: Secret) => rmSync(join(home, name), { force: true });

export async function checkInvite(baseUrl: string, code: string): Promise<'good' | 'bad' | 'offline'> {
  try {
    const { ok, status } = await fetch(`${baseUrl}/me`, { headers: { authorization: `Bearer ${code}` }, signal: AbortSignal.timeout(15_000) });
    return ok ? 'good' : status === 403 ? 'bad' : 'offline';
  } catch {
    return 'offline';
  }
}
