/**
 * What Dive did for a request, kept so that the same request needs no AI the next time.
 * Replaying something wrong is worse than being slow, so only plain work is kept: nothing that answers a question, nothing Dive made up
 * itself, and nothing that left no trace to check. Each step is compared with last time, and the AI takes over at the first difference.
 */
import type { Action, Look } from './screen.ts';

/** A thing by its name instead of its number, which is new after every look. */
type Move = { action: Action; target?: string };
export interface HabitStep {
  saying: string;
  moves: Move[];
  /** The programs it began and ended in, and what was on the screen afterwards that was not there before. */
  from: string;
  app: string;
  came: string[];
}
export interface Habit {
  steps: HabitStep[];
  said: string;
}
export type Habits = Record<string, Habit>;

/** Kept by whoever runs Dive; nothing is learned without one. */
export interface Memory {
  get(task: string): Habit | undefined;
  /** Without a habit, what was known is forgotten. */
  set(task: string, habit?: Habit): void;
}

const MOST = 200;
export function memory(habits: Habits, save: (habits: Habits) => void): Memory {
  return {
    get: (task) => (Object.hasOwn(habits, key(task)) ? habits[key(task)] : undefined),
    set(task, habit) {
      const name = key(task);
      if (!habit && !Object.hasOwn(habits, name)) return;
      delete habits[name];
      if (habit) habits[name] = habit;
      for (const old of Object.keys(habits).slice(0, -MOST)) delete habits[old];
      save(habits);
    },
  };
}

const key = (task: string) => task.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const words = (text: string) => ` ${key(text)} `;

/** Requests with an answer that may be another one tomorrow, or that lean on something said or shown before. Nothing secret is kept either. */
const ONCE = /\?|\b(?:password|passcode|pin|code|find|give|list|get|work out|calculate|translate|fix|correct|edit|rewrite|replace|what|who|whose|which|when|where|why|how|tell|read|check|summari[sz]e|explain|show|look|count|compare|latest|newest|last|first|next|today|tomorrow|tonight|now|it|its|this|that|these|those|them|they|he|him|she|her|again|other|same|more|less|shorter|longer|reply|answer|send|pay|buy|order|delete|remove)\b/i;
/** Parts of a program itself, which are there every time. Rows of a list, links and pictures are what happens to be in it. */
const CONTROL = /^(?:push |toggle |radio |split |menu |pop ?up )?(?:button|menu|menu ?item|menu ?bar ?item|tab ?item|page tab|tab|check ?box|check menu item|radio|radio menu item|switch|slider|combo ?box|edit|text|entry|text ?box|spin ?button|document|ax(?:button|menuitem|menubutton|checkbox|radiobutton|popupbutton|textfield|textarea|combobox|slider|tab))\b/i;
const FIELD = /^(?:edit|text|entry|text ?box|document|ax(?:textfield|textarea))\b/i;

/** A row without its number, its inner workings and what is written in it, but with whether it is on or off. Each system words these in its own way. */
function plain(label: string): string {
  let row = (label.split('\n', 1)[0] ?? '').replace(/ ?actions=\[.*$/, ']').replace(/ ?\bid=.*?(?= \w+=|\]|$)/, '');
  if (FIELD.test(row)) {
    const value = /\bvalue="((?:[^"\\]|\\.)*)"/.exec(row)?.[1];
    row = row.replace(/ ?\bvalue="(?:[^"\\]|\\.)*"/, '').replace(/ = "(?:[^"\\]|\\.)*"/, '');
    // Some name a field after what is written in it.
    if (value) row = row.replace(` "${value}"`, ' ""');
  }
  return row.replace(/\[\s*\]/g, '').replace(/\s+/g, ' ').trim();
}
const named = (tree: string) => [...tree.matchAll(/\[(\d+)\] (.*)/g)].map((found) => ({ n: Number(found[1]), name: plain(found[2] ?? '') }));

/** What was done in one go, or null when it should not be done again without thinking. */
export function learn(task: string, saying: string, actions: readonly Action[], before: Look, after: Look): HabitStep | null {
  const asked = words(task);
  const said = (text: string) => asked.includes(words(text));
  const rows = named(before.tree);
  const moves: Move[] = [];
  for (const action of actions) {
    if (action.do === 'wait' || action.do === 'see') continue;
    if (action.do === 'open' || action.do === 'window' || action.do === 'menu' || action.do === 'keys' || action.do === 'scroll') {
      if ('n' in action && action.n !== undefined) return null;
      moves.push({ action });
      continue;
    }
    if (action.do !== 'click' && action.do !== 'type' && action.do !== 'set') return null;
    // Words the person did not say were thought up for the screen as it was.
    if (action.do !== 'click' && !said(action.text)) return null;
    if (action.n === undefined) {
      if (action.do === 'click') return null;
      moves.push({ action });
      continue;
    }
    const target = rows.find(({ n }) => n === action.n)?.name;
    if (!target || rows.filter(({ name }) => name === target).length !== 1) return null;
    if (!CONTROL.test(target) && !said(/"([^"]+)"/.exec(target)?.[1] ?? '\0')) return null;
    moves.push({ action, target });
  }
  const old = new Set(rows.map(({ name }) => name));
  const came = [...new Set(named(after.tree).map(({ name }) => name))].filter((name) => !old.has(name) && CONTROL.test(name) && /"[^"]|\([^)]/.test(name)).slice(0, 12);
  const wrote = actions.flatMap((action) => (action.do === 'type' || action.do === 'set' ? [action.text] : []));
  const shows = wrote.length > 0 && wrote.every((text) => after.tree.includes(text));
  if (came.length === 0 && !shows && before.window?.id === after.window?.id) return null;
  return { saying, moves, from: before.window?.app ?? '', app: after.window?.app ?? '', came };
}

/** Whether an answer only says what was asked for. A number or a quotation that nobody mentioned was read from the screen. */
export const plainAnswer = (task: string, said: string) => [...said.matchAll(/\d[\d.,:]*\d|\d|["“][^"”]+["”]/g)].every(([part]) => words(task).includes(words(part)));

/** Whether a request is one that can be done the same way every time. */
export const learnable = (task: string) => task.length <= 200 && !ONCE.test(task);

/** The step with the numbers of the screen as it is now; null when something is not where it was. */
export function recall(step: HabitStep, look: Look): Action[] | null {
  const [first] = step.moves;
  if (first?.action.do !== 'open' && first?.action.do !== 'window' && (look.window?.app ?? '') !== step.from) return null;
  const rows = named(look.tree);
  const actions: Action[] = [];
  for (const { action, target } of step.moves) {
    if (target === undefined) {
      actions.push(action);
      continue;
    }
    const found = rows.filter(({ name }) => name === target);
    if (found.length !== 1 || !found[0]) return null;
    actions.push({ ...action, n: found[0].n } as Action);
  }
  return actions;
}

/** Whether the screen shows what it showed last time. */
export function asBefore(step: HabitStep, look: Look): boolean {
  if ((look.window?.app ?? '') !== step.app) return false;
  const wrote = step.moves.flatMap(({ action }) => (action.do === 'type' || action.do === 'set' ? [action.text] : []));
  const now = new Set(named(look.tree).map(({ name }) => name));
  if (step.came.length === 0) return wrote.every((text) => look.tree.includes(text));
  return step.came.filter((name) => now.has(name)).length >= step.came.length * 0.8;
}
