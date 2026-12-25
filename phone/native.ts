/** The way to the Android side of the app: questions with an answer, and news that comes by itself. */
import type { ModelConfig } from '../src/model.ts';

/** What the Android side puts into the page. */
interface Android {
  call(id: number, name: string, args: string): void;
}
type News = { id: number; ok: boolean; value: unknown } | { event: string; value: unknown };

const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
const listeners = new Map<string, ((value: never) => void)[]>();
let last = 0;

export function start() {
  Object.assign(window, {
    fromAndroid(news: News) {
      if ('event' in news) return listeners.get(news.event)?.forEach((listener) => listener(news.value as never));
      const asked = waiting.get(news.id);
      waiting.delete(news.id);
      if (news.ok) asked?.resolve(news.value);
      else asked?.reject(new Error(String(news.value)));
    },
  });
}

export function native<T = void>(name: string, args: object = {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = ++last;
    waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
    (window as unknown as { android: Android }).android.call(id, name, JSON.stringify(args));
  });
}
/** For what nobody waits for. */
export const tell = (name: string, args: object = {}) => void native(name, args).catch(() => {});

export function on<T>(event: string, listener: (value: T) => void) {
  listeners.set(event, [...(listeners.get(event) ?? []), listener as (value: never) => void]);
}

/** The internet without the limits of a web page, which most AI services do not let in. */
export const send: NonNullable<ModelConfig['send']> = async (url, init) => {
  init.signal?.throwIfAborted();
  const key = ++last;
  const stop = () => tell('unsend', { key });
  init.signal?.addEventListener('abort', stop, { once: true });
  try {
    const asked = native<{ status: number; body: string }>('send', { key, url, method: init.method ?? 'GET', headers: Object.fromEntries(new Headers(init.headers)), body: init.body ?? null });
    const { status, body } = await asked.catch((error: unknown) => {
      init.signal?.throwIfAborted();
      throw new TypeError(`fetch failed: ${(error as Error).message}`);
    });
    return new Response(body || null, { status });
  } finally {
    init.signal?.removeEventListener('abort', stop);
  }
};

export const bytesOf = (text: string) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
export function textOf(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
