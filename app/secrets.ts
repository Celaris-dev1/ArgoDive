/** What must not lie around in the open: the invite code, the person's own AI key and the one their phone uses. The computer itself keeps them encrypted. */
import { safeStorage } from 'electron';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type Secret = 'invite' | 'key' | 'phone';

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
