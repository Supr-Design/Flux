import { expect, test } from 'vitest';
import { replacementRange } from './qualityReplacement';

const frag = (sn: number, level: number) => ({ sn, level, start: sn * 4, end: sn * 4 + 4, duration: 4 }) as any;
const low = Array.from({ length: 10 }, (_, i) => frag(i, 0));

test('replaces low quality beyond the safe cushion once a better segment arrives early', () => {
  expect(replacementRange(low, frag(10, 1), 1, 1)).toEqual({ startOffset: 24.5, endOffset: 40 });
});

test('keeps a longer cushion at higher playback speed', () => {
  expect(replacementRange(low, frag(10, 1), 1, 1, 1.25)?.startOffset).toBe(28.5);
});

test('keeps the reserve when the network has little to spare or nothing would improve', () => {
  expect(replacementRange(low, frag(10, 1), 1, 2.1)).toBeUndefined();
  expect(replacementRange(low, frag(10, 1), 1, NaN)).toBeUndefined();
  expect(replacementRange(low, frag(10, 0), 1, 1)).toBeUndefined();
  expect(replacementRange(low, frag(10, 1), 26, 1)).toBeUndefined();
});

test('does not cut into video that already matches', () => {
  const mixed = [...low.slice(0, 5), frag(5, 1), frag(6, 1), ...low.slice(7)];
  expect(replacementRange(mixed, frag(10, 1), 1, 1)?.startOffset).toBe(28.5);
  const upgraded = low.map(f => frag(f.sn, 1));
  expect(replacementRange(upgraded, frag(10, 1), 1, 1)).toBeUndefined();
});
