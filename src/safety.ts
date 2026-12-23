/**
 * The last check before an action runs. The model is told to ask before anything that can't be
 * undone, but text on a screen can mislead a model, so these rules do not depend on it.
 */
import type { Action } from './screen.ts';

const RISKY =
  /\b(send|pay|buy|order now|place order|purchase|check ?out|delete|remove|erase|discard|uninstall|install|publish|post|transfer|withdraw|donate|subscribe|unsubscribe|empty (trash|bin|recycle bin)|format|factory reset|reset|deactivate|close account)\b/i;
const SECRET =
  /\b(password|passcode|passphrase|pin( code)?|otp|one[- ]time code|verification code|security code|cvv|cvc|card number|recovery (phrase|key|code)|seed phrase|private key)\b/i;
const TERMINAL = /\b(terminal|konsole|xterm|powershell|command prompt|cmd\.exe|iterm2?|alacritty|kitty|wezterm)\b/i;

export type Verdict = { kind: 'ok' } | { kind: 'ask'; about: string; action: Action } | { kind: 'secret'; about: string };

export function judge(actions: readonly Action[], app: string, label: (n: number | undefined) => string): Verdict {
  for (const action of actions) {
    if ((action.do === 'type' || action.do === 'set') && SECRET.test(label(action.n)))
      return { kind: 'secret', about: short(label(action.n)) };
  }
  for (const action of actions) {
    if (action.do === 'click' && RISKY.test(name(label(action.n)))) return { kind: 'ask', about: `Press ${short(label(action.n))}`, action };
    if (action.do === 'menu' && RISKY.test(action.path.join(' '))) return { kind: 'ask', about: `Use the menu ${action.path.join(' > ')}`, action };
    if (action.do === 'type' && TERMINAL.test(app)) return { kind: 'ask', about: `Type in ${app}: ${action.text}`, action };
  }
  return { kind: 'ok' };
}

/** What the button itself says. Its description often mentions risky words in passing, such as "clears the entry". */
function name(label: string): string {
  return /"([^"]+)"/.exec(label)?.[1] ?? label;
}

/** `push button "Send" (description …) [actions=…]` reads as `"Send"`. */
function short(label: string): string {
  return /"[^"]+"/.exec(label)?.[0] ?? label.slice(0, 80);
}
