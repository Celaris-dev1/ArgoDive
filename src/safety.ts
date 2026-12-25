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

/** The phone rings on the other side at once. */
const CALLS = /^(?:(?:video|voice|audio|phone|start) )*call\b(?! (?:log|history|settings|recording|forwarding))/i;

/** Where ctrl+c stops a program and typed words are orders. */
export const isTerminal = (app: string) => TERMINAL.test(app);

export type Verdict = { kind: 'ok' } | { kind: 'ask'; about: string; action: Action } | { kind: 'secret'; about: string };

/** Where enter sends what was written. */
const CHAT = /\b(whatsapp|messenger|slack|discord|telegram|signal|microsoft teams|messages)\b/i;
const SENDS = /^(?:ctrl|control|cmd)\+(?:enter|return)$/i;

/** Folders for documents. A file anywhere else may be a setting, or a program that starts by itself. */
const THEIRS = /(?:^|[\\/])(?:desktop|documents|downloads)[\\/]/i;

export function judge(actions: readonly Action[], app: string, label: (n: number | undefined) => string, title = ''): Verdict {
  const chat = CHAT.test(app) || CHAT.test(title);
  for (const action of actions) {
    if ((action.do === 'type' || action.do === 'set') && SECRET.test(label(action.n)))
      return { kind: 'secret', about: short(label(action.n)) };
  }
  for (const action of actions) {
    if (action.do === 'click' && (RISKY.test(name(label(action.n))) || CALLS.test(name(label(action.n))))) return { kind: 'ask', about: `Press ${short(label(action.n))}`, action };
    if (action.do === 'menu' && RISKY.test(action.path.join(' '))) return { kind: 'ask', about: `Use the menu ${action.path.join(' > ')}`, action };
    if (action.do === 'keys') {
      const keys = action.keys.replace(/\s/g, '');
      if (SENDS.test(keys) || (chat && /^(?:enter|return)$/i.test(keys))) return { kind: 'ask', about: `Press ${action.keys}, which can send what is written`, action };
    }
    // Nobody looks before each press, so only keys that cannot send, delete or run something go without asking.
    if (action.do === 'react' && action.keys && (chat || TERMINAL.test(app) || !/^(?:[a-z0-9]|space|tab|esc(?:ape)?|f5|(?:arrow)?(?:up|down|left|right)|page ?(?:up|down))$/i.test(action.keys)))
      return { kind: 'ask', about: `Press ${action.keys} each time it changes`, action };
    if (action.do === 'hold' && action.keys.length > 0 && (chat || TERMINAL.test(app) || action.keys.includes('ctrl')))
      return { kind: 'ask', about: `Hold ${action.keys.join('+')}`, action };
    if (action.do === 'follow' && action.clicks > 0) return { kind: 'ask', about: 'Click it each time, wherever it goes', action };
    if (action.do === 'save' && (!THEIRS.test(action.path) || /(?:^|[\\/])\.\.?(?:[\\/]|$)/.test(action.path))) return { kind: 'ask', about: `Save it as ${action.path}`, action };
    if (action.do === 'type' && TERMINAL.test(app)) return { kind: 'ask', about: `Type in ${app}: ${action.text}`, action };
  }
  return { kind: 'ok' };
}

/** Whether this says yes to losing a file: "plan.txt already exists. Do you want to replace it?" */
export function replaces(actions: readonly Action[], tree: string, label: (n: number | undefined) => string): boolean {
  if (!/already (?:exists|contains)|replace (?:it|the file)/i.test(tree)) return false;
  return actions.some(
    (action) =>
      (action.do === 'click' && (action.n === undefined || /^&?(?:yes|replace|overwrite|ok)\b/i.test(name(label(action.n))))) ||
      (action.do === 'keys' && /^(?:enter|return|y|alt\+y|space)$/i.test(action.keys.replace(/\s/g, ''))),
  );
}

/** Whether this closes something without keeping what was written in it. */
export function unsaves(actions: readonly Action[], tree: string, label: (n: number | undefined) => string): boolean {
  const asks = /\b(?:want to save|save (?:your )?changes|(?:will|would) be lost)\b|\b(?:restore|recover)\b[^.?!"]{0,60}\b(?:data|documents?|files?|work|changes)\b[^.?!"]{0,20}\?/i.test(tree);
  return actions.some(
    (action) =>
      (action.do === 'click' && (/^&?(?:do(?: not|n.?t) (?:save|restore|recover)|close without saving|discard)\b/i.test(name(label(action.n))) || (asks && /^&?no$/i.test(name(label(action.n)))))) ||
      (asks && action.do === 'keys' && /^(?:alt\+)?n$/i.test(action.keys.replace(/\s/g, ''))),
  );
}

/** A box this tall holds a document, not one line of a form. */
const TALL = 80;
const WIPES = /^(delete|del|backspace|(ctrl|control|cmd)\+[vx])$/i;
const flat = (words: string) => words.replace(/\s+/g, ' ').trim();

const lines = (words: string) => words.split(/\\[nr]|[\r\n]/).map(flat).filter(Boolean);
/** Whether one line is the other with a few letters or words put right, which loses nothing. */
function alike(a: string, b: string): boolean {
  const pairs = (words: string) => Array.from({ length: Math.max(words.length - 1, 0) }, (_, i) => words.toLowerCase().slice(i, i + 2));
  const left = pairs(b);
  const all = pairs(a);
  const both = all.filter((pair) => {
    const at = left.indexOf(pair);
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  }).length;
  return (2 * both) / (all.length + b.length - 1 || 1) >= 0.6;
}

/** Whether this would lose writing that is not Dive's own. `mine` is everything Dive has typed in this conversation. */
export function overwrites(
  actions: readonly Action[],
  rows: readonly { label: string; height: number }[],
  row: (n: number) => { label: string; height: number },
  mine: readonly string[],
): boolean {
  const loses = ({ label, height }: { label: string; height: number }, written: string) => {
    const document = /^document\b/i.test(label);
    if (!document && !(height >= TALL && /^(edit|text)\b/i.test(label)) && !/^edit "text editor"/i.test(label)) return false;
    const value = /\bvalue="((?:[^"\\]|\\.)*)"/.exec(label)?.[1];
    // A document that does not say what is in it may hold anything.
    if (value === undefined) return document || label.includes('value="');
    const kept = [...mine, written].map(flat);
    const now = lines(written);
    return lines(value).some((line) => !kept.some((text) => text.includes(line)) && !now.some((each) => alike(line, each)));
  };
  const all = actions.findIndex((action) => action.do === 'keys' && /^(ctrl|control|cmd)\+a$/i.test(action.keys.replace(/\s/g, '')));
  const after = all < 0 ? [] : actions.slice(all + 1);
  const typed = after.map((action) => (action.do === 'type' ? action.text : '')).join('');
  const wiped = typed !== '' || after.some((action) => action.do === 'keys' && WIPES.test(action.keys.replace(/\s/g, '')));
  // After a click in a one-line box, such as the address bar, ctrl+a is about that box and not about the page.
  const clicked = actions.slice(0, Math.max(all, 0)).findLast((action) => action.do !== 'wait');
  const box = clicked?.do === 'click' && clicked.n !== undefined ? row(clicked.n) : null;
  const inBox = box && /^(?:edit|text|combo ?box)\b/i.test(box.label);
  return actions.some((action) => action.do === 'set' && loses(row(action.n), action.text)) || (wiped && (inBox ? [box] : rows).some((each) => loses(each, typed)));
}

/** What the button itself says. Its description often mentions risky words in passing, such as "clears the entry". */
function name(label: string): string {
  return /"([^"]+)"/.exec(label)?.[1] ?? label;
}

/** `push button "Send" (description …) [actions=…]` reads as `"Send"`. */
function short(label: string): string {
  return /"[^"]+"/.exec(label)?.[0] ?? label.slice(0, 80);
}
