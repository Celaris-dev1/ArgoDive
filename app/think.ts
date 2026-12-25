/** Whose AI thinks, how it is chosen, and the way to ask it: the same on a computer and on a phone. */
import { connect, noAI } from '../src/model.ts';
import type { Ask, ModelConfig } from '../src/model.ts';
import { address, local, models, own, tryOut, whose } from '../src/providers.ts';
import type { AI, AiBridge, Service } from './state.ts';

type Send = NonNullable<ModelConfig['send']>;
/** What is kept where nobody else can read it. */
export type Kept = 'invite' | 'key';

export const GATEWAY = 'https://argoai.top/dive/v1';
export const PAGE = 'https://argoai.top/dive';
/** An answer usually takes a second or two; after this long the connection is taken for lost. */
const LOST_MS = 9_000;
/** The person's own AI answers in under a second when all is well, so a lost request is noticed sooner. */
const OWN_LOST_MS = 2_500;

/** Codes are read out and retyped, so case, spaces and missing dashes are forgiven. */
export const tidy = (typed: string) => typed.toUpperCase().replace(/[^A-Z0-9]/g, '').match(/.{1,4}/g)?.join('-') ?? '';

export async function checkInvite(baseUrl: string, code: string, send: Send = fetch): Promise<'good' | 'bad' | 'offline'> {
  try {
    const { ok, status } = await send(`${baseUrl}/me`, { headers: { authorization: `Bearer ${code}` }, signal: AbortSignal.timeout(15_000) });
    return ok ? 'good' : status === 403 ? 'bad' : 'offline';
  } catch {
    return 'offline';
  }
}

export interface Thinking {
  gateway: string;
  send: Send;
  kept: Record<Kept, string>;
  ai(): AI;
  choose(ai: AI): void;
  /** An empty value is forgotten. */
  keep(name: Kept, value: string): Promise<unknown>;
  getCode(): void;
  /** Other models for the gateway, for trying them out. */
  models?: string[];
}

export function thinking({ gateway, send, kept, ai, choose, keep, getCode, models: wanted }: Thinking): { bridge: AiBridge; model(): Ask } {
  async function store(name: Kept, value: string) {
    kept[name] = value;
    await keep(name, value);
  }
  /** The key that is kept only ever goes to the service it was given for. */
  const keyFor = (typed: string, baseUrl: string) => {
    const now = ai();
    return typed.trim() || (now.from === 'own' && now.baseUrl === baseUrl ? kept.key : '');
  };
  const say = (error: unknown) => ({ wrong: error instanceof Error && !/fetch|net::|ERR_/i.test(error.message) ? error.message : "I couldn't reach it. Check the address and your internet." });
  return {
    bridge: {
      async find(typed, at) {
        const now = ai();
        const known = String(at) ? undefined : (whose(String(typed)) ?? (String(typed).trim() ? undefined : now.from === 'own' ? now : undefined));
        const baseUrl = known?.baseUrl ?? address(String(at));
        if (!baseUrl) return String(at) ? { wrong: "That address doesn't look right." } : { needs: 'address' };
        try {
          const names = await models(baseUrl, keyFor(String(typed), baseUrl), send);
          return names.length > 0 ? { name: known?.name ?? new URL(baseUrl).hostname, baseUrl, models: names } : { wrong: 'It has no models that fit.' };
        } catch (error) {
          return say(error);
        }
      },
      local: () => local(send),
      async use(service: Service, typed, name) {
        const baseUrl = address(String(service.baseUrl));
        if (!baseUrl) return { wrong: "That address doesn't look right." };
        const using = keyFor(String(typed), baseUrl);
        try {
          const ms = await tryOut(own(baseUrl, using, String(name), send));
          await store('key', using);
          choose({ from: 'own', name: String(service.name), baseUrl, model: String(name) });
          return { ms };
        } catch (error) {
          return say(error);
        }
      },
      async letIn(typed) {
        const code = tidy(String(typed)) || kept.invite;
        const answer = await checkInvite(gateway, code, send);
        if (answer !== 'good') return answer;
        if (code !== kept.invite) await store('invite', code);
        choose({ from: 'argo' });
        return answer;
      },
      getCode,
    },
    model() {
      const now = ai();
      if (now.from === 'own') return connect(own(now.baseUrl, kept.key, now.model, send), OWN_LOST_MS);
      if (now.from === 'none' || !kept.invite) return noAI;
      // The gateway picks the quickest AI itself; asking again is only for a connection that got lost.
      return connect({ baseUrl: gateway, apiKey: kept.invite, effort: 'low', models: wanted ?? ['argo-dive', 'argo-dive'], send }, wanted ? undefined : LOST_MS);
    },
  };
}
