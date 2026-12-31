import { expect, test } from 'vitest';
import { replacementRange, ReplacementBudget } from './qualityReplacement';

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

test('never flushes through a higher-quality island, gap or discontinuity', () => {
  const better = frag(10, 1);
  const mixed = [...low.slice(0, 7), frag(7, 2), frag(8, 0), frag(9, 0)];
  expect(replacementRange(mixed, better, 1, 1)?.startOffset).toBe(32.5);
  expect(replacementRange([...mixed, frag(9, 2)], better, 1, 1)).toBeUndefined();
  expect(replacementRange(low.filter(f => f.sn !== 8), better, 1, 1)).toBeUndefined();
  expect(replacementRange(low, { ...better, cc: 2 }, 1, 1)).toBeUndefined();
});

test('limits replacement time and estimated download size', () => {
  expect(replacementRange(low, frag(10, 1), 1, 1, 1, 4000000)?.startOffset).toBe(32.5);
  expect(replacementRange(low, frag(10, 1), 1, 1, 1, 8000000)).toBeUndefined();
  expect(replacementRange(low, frag(10, 1), 1, 1, 0)).toBeUndefined();
});

test('allows a second upgrade within the window without spending twice on the same level', () => {
  const budget = new ReplacementBudget();
  expect(budget.allow(1, 8, 1000000, 0)).toBe(true);
  expect(budget.allow(1, 8, 1000000, 1000)).toBe(false);
  expect(budget.allow(2, 8, 2000000, 5000)).toBe(true);
  expect(budget.allow(3, 8, 3000000, 6000)).toBe(false);
  expect(budget.allow(1, 8, 1000000, 20000)).toBe(true);
});

test('shortens the protected window only with ample throughput at normal speed', () => {
  expect(replacementRange(low, frag(8, 1), 0, 1)?.startOffset).toBe(16.5);
  expect(replacementRange(low, frag(8, 1), 0, 1.5)?.startOffset).toBe(20.5);
});

test('spends less on temporary quality than on the highest allowed rendition', () => {
  expect(replacementRange(low, frag(10, 1), 1, 1, 1, 800000, true)?.startOffset).toBe(28.5);
  expect(replacementRange(low, frag(10, 1), 1, 1, 1, 800000)?.startOffset).toBe(24.5);
});

test('only a confirmed fast top rendition can replace additional video', () => {
  const range = (seconds: number, confirmed: boolean) =>
    replacementRange(low, frag(8, 2), 0, seconds, 1, 800000, false, confirmed);
  expect(range(1, true)?.startOffset).toBe(12.5);
  expect(range(1.1, true)?.startOffset).toBe(16.5);
  expect(range(1, false)?.startOffset).toBe(16.5);
});
