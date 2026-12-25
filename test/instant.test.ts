import { expect, test } from 'bun:test';
import { complete, instant } from '../src/instant.ts';

const rows = [
  { n: 1, label: 'Button "Save" [id=1]' },
  { n: 2, label: 'Button "OK" [id=2]' },
  { n: 3, label: 'Button "OK" [id=3]' },
  { n: 4, label: 'MenuItem "&Format" [id=4]' },
  { n: 5, label: 'Text "Total" [id=5]' },
];
const does = (words: string) => instant(words, rows, false)?.flatMap((step) => step.actions) ?? null;

test('clear requests are understood at once', () => {
  expect(does('Scroll down.')).toEqual([{ do: 'scroll', direction: 'down', amount: 5 }]);
  expect(does('can you please scroll up a lot')).toEqual([{ do: 'scroll', direction: 'up', amount: 15 }]);
  expect(does('Copy that, please')).toEqual([{ do: 'keys', keys: 'ctrl+c' }]);
  expect(does('select all and copy')).toEqual([{ do: 'keys', keys: 'ctrl+a' }, { do: 'keys', keys: 'ctrl+c' }]);
  expect(does('Press control shift N')).toEqual([{ do: 'keys', keys: 'ctrl+shift+n' }]);
  expect(does('press enter twice')).toEqual([{ do: 'keys', keys: 'enter' }, { do: 'keys', keys: 'enter' }]);
  expect(does('Hey Dive, click the format menu')).toEqual([{ do: 'click', n: 4 }]);
  expect(does('Type salt and pepper')).toEqual([{ do: 'type', text: 'salt and pepper' }]);
  expect(does('type hello and press enter')).toEqual([{ do: 'type', text: 'hello' }, { do: 'keys', keys: 'enter' }]);
  expect(does('type "stay and save it"')).toEqual([{ do: 'type', text: 'stay and save it' }]);
  expect(does('Open the calculator')).toEqual([{ do: 'open', name: 'calculator' }]);
  expect(does('save it')).toEqual([{ do: 'keys', keys: 'ctrl+s' }]);
  expect(does('find total on this page')).toEqual([{ do: 'keys', keys: 'ctrl+f' }, { do: 'type', text: 'total' }, { do: 'keys', keys: 'enter' }]);
  expect(does('switch to Google Chrome')).toEqual([{ do: 'window', title: 'Google Chrome' }]);
  expect(does('open youtube')).toEqual([{ do: 'open', name: 'https://www.youtube.com' }]);
  expect(does('Open YouTube and search for jollof rice')).toEqual([{ do: 'open', name: 'https://www.youtube.com/results?search_query=jollof%20rice' }]);
  expect(does('Search Wikipedia for Lagos')).toEqual([{ do: 'open', name: 'https://www.wikipedia.org/search-redirect.php?search=Lagos' }]);
  expect(does('search for lagos weather on google')).toEqual([{ do: 'open', name: 'https://www.google.com/search?q=lagos%20weather' }]);
  expect(does('Open Notepad and type hello world')).toEqual([{ do: 'open', name: 'Notepad' }, { do: 'type', text: 'hello world' }]);
});

test('anything unclear is left to the AI', () => {
  for (const words of [
    'click OK', // there are two
    'click the total', // only words, not a button
    'click send',
    'open my email',
    'open the last file',
    'scroll down until you see the price',
    "don't save it",
    'search for the invoice',
    'type my address',
    'type the password',
    'type hello in the search box',
    'type Ada Lovelace in the full name box and tick the newsletter',
    'type hello in the big yellow comments box',
    'copy the second paragraph',
    'open the calculator and work out 18 times 24',
    'make it shorter',
    'press the big red button',
    'delete that',
    '',
  ])
    expect([words, instant(words, rows)]).toEqual([words, null]);
});

test('only requests that can not go on need no wait for more words', () => {
  expect(complete('Scroll down')).toBe(true);
  expect(complete('Copy that.')).toBe(true);
  expect(complete('Open YouTube')).toBe(false);
  expect(complete('Type hello')).toBe(false);
  // "Save it as plan.txt" may still be coming.
  expect(complete('Save it')).toBe(false);
  expect(complete('Work out 18 times 24')).toBe(false);
});

test('a Mac gets its own keys', () => {
  const keys = (words: string) => instant(words, [], true)?.[0]?.actions.map((action) => (action.do === 'keys' ? action.keys : action.do));
  expect(['copy', 'redo', 'refresh', 'go back', 'next tab', 'press command shift n'].map(keys)).toEqual([['cmd+c'], ['cmd+shift+z'], ['cmd+r'], ['cmd+['], ['ctrl+tab'], ['cmd+shift+n']]);
  expect(keys('close Safari')).toEqual(['window', 'cmd+q']);
});

test('the time needs no AI', () => {
  expect(instant('What time is it?', [])?.[0]).toMatchObject({ actions: [], said: expect.stringMatching(/\d/) });
});
