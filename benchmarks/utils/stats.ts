import { BenchmarkSummaryStats } from '../adapters/types';

const percentile = (sorted: number[], p: number): number => {
  if (sorted.length === 0) return Number.NaN;
  const index = (sorted.length - 1) * p;
  const lo = Math.floor(index);
  const hi = Math.ceil(index);
  if (lo === hi) return sorted[lo];
  const w = index - lo;
  return sorted[lo] * (1 - w) + sorted[hi] * w;
};

export const computeStats = (values: number[]): BenchmarkSummaryStats => {
  if (values.length === 0) {
    return {
      count: 0,
      min: Number.NaN,
      max: Number.NaN,
      mean: Number.NaN,
      median: Number.NaN,
      p90: Number.NaN,
      p95: Number.NaN,
      stdDev: Number.NaN
    };
  }

  const sorted = [...values].sort((a, b) => a - b);
  const count = sorted.length;
  const min = sorted[0];
  const max = sorted[count - 1];
  const mean = sorted.reduce((acc, value) => acc + value, 0) / count;
  const variance = sorted.reduce((acc, value) => acc + (value - mean) ** 2, 0) / count;

  return {
    count,
    min,
    max,
    mean,
    median: percentile(sorted, 0.5),
    p90: percentile(sorted, 0.9),
    p95: percentile(sorted, 0.95),
    stdDev: Math.sqrt(variance)
  };
};
