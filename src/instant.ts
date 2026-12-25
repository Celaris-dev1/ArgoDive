/**
 * Simple requests, understood at once and without the AI: "scroll down", "copy", "open YouTube and search for cats".
 * Anything that is not completely clear is left to the AI, because a wrong move is worse than a slow one.
 * The idea and part of the wording come from LocalDive (Apache-2.0); see CREDITS.md.
 */
import type { HabitStep } from './habits.ts';
import type { Action } from './screen.ts';

export interface Step {
  saying: string;
  actions: Action[];
  /** What the person is told when this was the last step. */
  said: string;
  /** It only worked when no window with this name is left. */
  gone?: string;
  /** A window that comes up asks something, so this is not over yet. */
  alone?: true;
  /** Done before by the AI, and found again on the screen by name. */
  habit?: HabitStep;
  /** Nothing has to change on the screen for this to have worked. */
  unseen?: true;
}

const PLEASE = /^(?:(?:please|kindly|just|now|ok(?:ay)?|hey|hi|dive|argo|so|(?:can|could|would|will) you|i (?:want|need|would like)(?: you)? to|i'd like(?: you)? to|let's|go ahead and)[\s,]+)+/i;
const THANKS = /(?:[\s,]+(?:please|thanks|thank you|for me|now|again))+$/i;
/** Words that make a request depend on something else. */
const UNSURE = /\b(?:if|unless|until|when|except|instead|but|because|whether|every|each|both|don't|do not|not|never|which|my|your|their)\b/i;
const THEN = /\s*(?:,\s*(?:and\s+)?then|,\s*and|\band then|\bthen|\band|,)\s+/i;

const SITES: Record<string, string> = {
  youtube: 'https://www.youtube.com',
  google: 'https://www.google.com',
  gmail: 'https://mail.google.com',
  'google docs': 'https://docs.google.com',
  'google drive': 'https://drive.google.com',
  'google maps': 'https://www.google.com/maps',
  'google calendar': 'https://calendar.google.com',
  facebook: 'https://www.facebook.com',
  instagram: 'https://www.instagram.com',
  twitter: 'https://x.com',
  linkedin: 'https://www.linkedin.com',
  reddit: 'https://www.reddit.com',
  github: 'https://github.com',
  wikipedia: 'https://www.wikipedia.org',
  netflix: 'https://www.netflix.com',
  amazon: 'https://www.amazon.com',
  chatgpt: 'https://chatgpt.com',
};
const SEARCH: Record<string, string> = {
  google: 'https://www.google.com/search?q=',
  youtube: 'https://www.youtube.com/results?search_query=',
  wikipedia: 'https://www.wikipedia.org/search-redirect.php?search=',
  github: 'https://github.com/search?q=',
  amazon: 'https://www.amazon.com/s?k=',
};
const LINK = /^(?:https?:\/\/\S+|(?:[\w-]+\.)+(?:com|org|net|edu|gov|io|dev|ai|app|co|me|info|tv|ng|uk|in|ke|gh|za|de|fr|eu|top)(?:\/\S*)?)$/i;
/** Words that name something in a program, or leave a choice open. */
const NOT_AN_APP = /\b(?:it|that|this|them|one|file|files|folder|tab|window|menu|link|page|new|last|next|first|email|mail|inbox|browser|music|news|website|site|document|settings for)\b/i;

/** What comes after the words to type, when it is not one of them: where they go, and what to do next. */
const PLACE = /\b(?:in|into|inside) (?:(?:the|a|an) [^,]{1,40}|\S+(?: \S+)?)$|\b(?:in|into|inside|on|under|next to) (?:the|a|an) (?:\S+ ){0,4}(?:box|field|form|bar|cell|column|row|line|comments?|title|subject|document|note|window|page|app)\b/i;
const ORDER = /(?:\band\b|\bthen\b|,)\s+(?:then\s+)?(?:click|tap|press|hit|tick|untick|check|uncheck|select|choose|pick|save|send|submit|open|close|scroll|search|delete|undo|copy|paste|turn|switch|put|make|type|write|go to|go back)\b/i;

const IT = '(?: (?:it|this|that|the (?:text|selection|page|file|document)))?';
const SHORTCUTS: [RegExp, keys: string, said: string, unseen?: true][] = [
  [new RegExp(`^copy${IT}$`), 'ctrl+c', 'Copied.', true],
  [new RegExp(`^paste${IT}(?: here)?$`), 'ctrl+v', 'Pasted.'],
  [new RegExp(`^cut${IT}$`), 'ctrl+x', 'Cut.'],
  [/^undo(?: (?:it|this|that|the last (?:change|step)))?$/, 'ctrl+z', 'Undone.'],
  [/^redo(?: (?:it|this|that))?$/, 'ctrl+y', 'Done again.'],
  [/^select (?:all|everything|all (?:the )?text)$/, 'ctrl+a', 'All selected.', true],
  [/^(?:open )?(?:a |another )?new tab$/, 'ctrl+t', 'New tab.'],
  [/^close (?:the |this )?(?:current )?tab$/, 'ctrl+w', 'Tab closed.'],
  [/^next tab$/, 'ctrl+tab', 'Next tab.'],
  [/^(?:refresh|reload)(?: (?:the |this )?(?:page|site|website|tab))?$/, 'f5', 'Refreshed.', true],
  [/^(?:go )?back(?: (?:one|a) page)?$|^(?:go )?back to the (?:previous|last) page$/, 'alt+left', 'Went back.'],
  [/^(?:go )?forward(?: (?:one|a) page)?$/, 'alt+right', 'Went forward.'],
  [/^(?:scroll|go|jump)(?: (?:all the way|down))* to the (?:very )?(?:bottom|end)(?: of the page)?$/, 'ctrl+end', 'At the end.', true],
  [/^(?:scroll|go|jump)(?: (?:all the way|back|up))* to the (?:very )?(?:top|start|beginning)(?: of the page)?$/, 'ctrl+home', 'At the top.', true],
  [/^save(?: (?:it|this|that|(?:the |this )?(?:file|document|note|page|changes)))?$/, 'ctrl+s', 'Saved.'],
  [/^(?:go )?(?:in(?:to)? )?full ?screen$|^(?:leave|exit) full ?screen$/, 'f11', 'Done.'],
  [/^zoom in$/, 'ctrl+plus', 'Zoomed in.'],
  [/^zoom out$/, 'ctrl+minus', 'Zoomed out.'],
];
/** The same on a Mac. */
const ON_MAC: Record<string, string> = {
  'ctrl+y': 'cmd+shift+z', f5: 'cmd+r', f11: 'ctrl+cmd+f', 'alt+left': 'cmd+[', 'alt+right': 'cmd+]', 'alt+f4': 'cmd+q',
  'ctrl+end': 'cmd+down', 'ctrl+home': 'cmd+up', 'ctrl+plus': 'cmd+=', 'ctrl+minus': 'cmd+-', 'ctrl+tab': 'ctrl+tab',
};
/** What only a phone has. */
const ON_PHONE: typeof SHORTCUTS = [
  [/^(?:go )?(?:to )?(?:the |my )?home(?: ?screen)?$/, 'home', 'Here is your home screen.'],
  [/^(?:show|open|see)(?: me)?(?: the| my)? (?:recent apps|recents|open apps)$/, 'recents', 'Here are your open apps.'],
  [/^(?:show|open|see|read|check)(?: me)?(?: the| my)? notifications?$/, 'notifications', 'Here are your notifications.'],
];
const native = (keys: string, mac: boolean) => (mac ? (ON_MAC[keys] ?? keys.replace(/^ctrl\+/, 'cmd+')) : keys);
const KEYS: Record<string, string> = {
  enter: 'enter', return: 'enter', escape: 'escape', esc: 'escape', tab: 'tab', space: 'space', spacebar: 'space', backspace: 'backspace',
  delete: 'delete', home: 'home', end: 'end', 'page up': 'pageup', 'page down': 'pagedown', up: 'up', down: 'down', left: 'left', right: 'right',
  'up arrow': 'up', 'down arrow': 'down', 'left arrow': 'left', 'right arrow': 'right', control: 'ctrl', ctrl: 'ctrl', shift: 'shift', alt: 'alt', windows: 'win', command: 'cmd', option: 'alt',
};

/** The steps of a request, or null when the AI should read it. `rows` are the parts of the window that is open now. */
export function instant(request: string, rows: readonly { n: number; label: string }[], mac = process.platform === 'darwin'): Step[] | null {
  const text = clean(request);
  const folder = newFolder(text);
  if (folder) return [folder];
  if (!text || text.length > 120 || UNSURE.test(text)) return null;
  // "type salt and pepper" is one thing to type.
  const whole = one(text, rows, mac);
  if (whole) return [whole];
  const parts = text.split(THEN);
  if (parts.length < 2 || parts.length > 4) return null;
  const steps: Step[] = [];
  let site = '';
  for (const part of parts) {
    // In "open YouTube and search for cats" the search belongs to that site.
    const words = /^search(?: for)? (.+)$/i.exec(clean(part))?.[1];
    const found = words && SEARCH[site] ? search(words, site) : one(clean(part), steps.length === 0 ? rows : [], mac);
    if (!found) return null;
    if (words && SEARCH[site]) steps.pop();
    site = /^open (.+)$/i.exec(clean(part))?.[1]?.toLowerCase() ?? '';
    steps.push(found);
  }
  return steps;
}

/** Whether the window that is open now has no part in it. */
export const elsewhere = (steps: readonly Step[] | null) => steps?.every(({ actions }) => actions.every(({ do: what }) => what === 'open' || what === 'folder')) ?? false;

/** Whether these words are complete as they are, so nobody has to wait to see if more is coming. */
export const complete = (request: string) => instant(request, [])?.every(({ actions, alone }) => !alone && actions.every(({ do: what }) => what === 'keys' || what === 'scroll')) ?? false;

const clean = (words: string) => words.trim().replace(PLEASE, '').replace(/[\s.!?…]+$/, '').replace(THANKS, '').trim();

function one(text: string, rows: readonly { n: number; label: string }[], mac: boolean): Step | null {
  const low = text.toLowerCase();
  for (const [pattern, keys, said, unseen] of process.platform === 'android' ? [...ON_PHONE, ...SHORTCUTS] : SHORTCUTS) {
    if (pattern.test(low)) return { saying: said.replace(/\.$/, ''), actions: [{ do: 'keys', keys: native(keys, mac) }], said, ...(unseen ? { unseen } : {}), ...(keys === 'ctrl+s' ? { alone: true } : {}) };
  }

  if (/^(?:what(?:'s| is) the time|what time is it|tell me the time)(?: right)?$/.test(low)) return tell(new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
  if (/^(?:what(?:'s| is) (?:the date|today's date)|what (?:day|date) is it)(?: today)?$/.test(low)) return tell(new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }));

  const found = /^find (.+) (?:on|in) (?:this|the) (?:page|document|file)$/i.exec(text)?.[1];
  if (found) return { saying: `Finding ${found}`, actions: [{ do: 'keys', keys: native('ctrl+f', mac) }, { do: 'type', text: found }, { do: 'keys', keys: 'enter' }], said: `Here is ${found}.` };

  const other = /^switch(?: back)? to(?: the)? ([\w+#.-]+(?: [\w+#-]+){0,3}?)(?: (?:app|window))?$/i.exec(text)?.[1];
  if (other && !NOT_AN_APP.test(other)) return { saying: `Going to ${other}`, actions: [{ do: 'window', title: other }], said: `Here is ${title(other)}.` };

  const scroll = /^(?:scroll|go|move)(?: the page)? (up|down)(?: (a (?:bit|little)|a lot|more|(\w+) times?))?$/.exec(low) ?? (low === 'scroll' ? ['', 'down'] : null);
  if (scroll) {
    const direction = scroll[1] as 'up' | 'down';
    const times = scroll[3] ? count(scroll[3]) : 1;
    if (!times) return null;
    const amount = scroll[2] === 'a lot' ? 15 : /little|bit/.test(scroll[2] ?? '') ? 2 : Math.min(5 * times, 20);
    return { saying: `Scrolling ${direction}`, actions: [{ do: 'scroll', direction, amount }], said: `Scrolled ${direction}.` };
  }

  const pressed = /^(?:press|hit)(?: the)? (.+?)(?: keys?)?(?: (once|twice|(\w+) times))?$/.exec(low);
  if (pressed) {
    const names = (pressed[1] as string).split(/\s*(?:\+|\bplus\b|\band\b)\s*|(?<=\b(?:control|ctrl|shift|alt|windows|command|option)) /);
    const keys = names.map((name) => KEYS[name] ?? (/^(?:[a-z0-9]|f\d{1,2})$/.test(name) ? name : ''));
    const times = pressed[2] === 'twice' ? 2 : pressed[3] ? count(pressed[3]) : 1;
    if (!times || times > 20 || keys.includes('')) return button(text.replace(/^\w+(?: the)? /, ''), rows, 1);
    return { saying: `Pressing ${pressed[1]}`, actions: Array.from({ length: times }, () => ({ do: 'keys' as const, keys: keys.join('+') })), said: 'Pressed.', unseen: true };
  }

  const click = /^(?:(double|right)[- ]?)?(?:click|tap)(?: on)?(?: the)? (.+)$/i.exec(text);
  if (click) return button(click[2] as string, rows, click[1]?.toLowerCase() === 'double' ? 2 : 1, click[1]?.toLowerCase() === 'right');

  const typed = /^type(?: in| out)?:? (?!(?:it|this|that|something|the (?:password|answer|date|time|address|code|name))\b)(.+)$/i.exec(text)?.[1];
  const quoted = typed && /^["'“]([^"“”]+)["'”]$/.exec(typed)?.[1];
  if (typed && (quoted || !(PLACE.test(typed) || ORDER.test(typed)))) {
    const words = quoted || typed;
    return { saying: 'Typing', actions: [{ do: 'type', text: words }], said: 'Typed.' };
  }

  const wanted = /^(?:search|google)(?: (?:the web|online|the internet))?(?: for)? (.+?)(?: (?:on|in) (google|youtube|wikipedia|github|amazon|the web|the internet))?$/i.exec(text);
  // Without a place, "search for" may mean the page that is open.
  if (wanted && (wanted[2] || /^google |^search (?:the web|online|the internet)/i.test(text))) return search(wanted[1] as string, wanted[2]?.toLowerCase() ?? 'google');

  const site = /^search (google|youtube|wikipedia|github|amazon) for (.+)$/i.exec(text);
  if (site) return search(site[2] as string, (site[1] as string).toLowerCase());

  const shut = /^(?:close|quit|exit)(?: the| down)? ([\w+#.-]+(?: [\w+#-]+)?)(?: (?:app|program|window))?$/i.exec(text)?.[1];
  if (shut && !NOT_AN_APP.test(shut) && !/^(?:everything|all|app|program|down)\b/i.test(shut))
    return { saying: `Closing ${shut}`, actions: [{ do: 'window', title: shut }, { do: 'keys', keys: native('alt+f4', mac) }], said: `${title(shut)} is closed.`, gone: shut };

  const name = /^(?:open|start|launch|go to|visit)(?: up)?(?: the)? ([\w+#./:-]+(?: [\w+#-]+)?)(?: (?:app|website))?$/i.exec(text)?.[1];
  if (name) {
    const page = SITES[name.toLowerCase()] ?? (LINK.test(name) ? name : undefined);
    if (page) return { saying: `Opening ${name}`, actions: [{ do: 'open', name: page }], said: `${title(name)} is open.` };
    if (/^(?:go to|visit)/i.test(text) || NOT_AN_APP.test(name)) return null;
    return { saying: `Opening ${name}`, actions: [{ do: 'open', name }], said: `${title(name)} is open.` };
  }
  return null;
}

/** "Make a folder on my desktop called Trip". The name is taken as it was said, so only when it is short and comes last. */
function newFolder(text: string): Step | null {
  const found = /^(?:make|create|add)(?: me)? (?:a |another )?(?:new |empty )*folder (?:on|in|inside)(?: my| the)? (desktop|documents|downloads)(?: folder)?,? (?:called|named|with the name) ["'“]?([\w][\w '&().-]{0,59}?)["'”]?$/i.exec(text);
  const [, place = '', name = ''] = found ?? [];
  // "called Trip and put my photos in it" is more than a name.
  if (!found || name.split(' ').length > 5 || /\b(?:and|then) (?:open|put|move|copy|save|add|make|create|delete|write|go|send)\b/i.test(name)) return null;
  return { saying: `Making the folder ${name}`, actions: [{ do: 'folder', path: `${title(place.toLowerCase())}/${name}` }], said: `Made the folder "${name}" in ${title(place.toLowerCase())}.` };
}

/** A button by the name written on it, when there is exactly one. */
function button(words: string, rows: readonly { n: number; label: string }[], times: number, right = false): Step | null {
  const wanted = fold(words.replace(/ (?:button|link|tab|icon|menu|checkbox|option|key)$/i, ''));
  const found = rows.filter(({ label }) => fold(/"([^"]+)"/.exec(label)?.[1] ?? '') === wanted && !/^(?:text|static|label|heading|pane|group|window|title)/i.test(label));
  const [only] = found;
  if (!wanted || !only || found.length > 1) return null;
  const action: Action = { do: 'click', n: only.n, ...(times > 1 ? { count: times } : {}), ...(right ? { button: 'right' as const } : {}) };
  return { saying: `Clicking ${words}`, actions: [action], said: 'Clicked.' };
}

const tell = (said: string): Step => ({ saying: 'Answering', actions: [], said });

function search(words: string, place: string): Step {
  const site = SEARCH[place] ?? (SEARCH.google as string);
  return { saying: `Searching for ${words}`, actions: [{ do: 'open', name: site + encodeURIComponent(words) }], said: `Here is what I found for ${words}.` };
}

const fold = (words: string) => words.toLowerCase().replace(/&/g, '').replace(/[.…]+$/, '').trim();
const title = (name: string) => (LINK.test(name) ? name : `${name[0]?.toUpperCase()}${name.slice(1)}`);
const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const count = (word: string) => (/^\d+$/.test(word) ? Number(word) : Math.max(NUMBERS.indexOf(word), 0));
