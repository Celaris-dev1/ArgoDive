import { expect, test } from 'bun:test';
import { newer } from '../src/release.ts';

test('only a higher version counts as newer', () => {
  const out = (tag_name: string) => newer([{ tag_name }], '0.9.0')?.tag_name;
  expect(out('v0.10.0')).toBe('v0.10.0');
  expect(out('v0.9.0')).toBeUndefined();
  expect(out('v0.8.9')).toBeUndefined();
  expect(newer([], '0.9.0')).toBeUndefined();
});
