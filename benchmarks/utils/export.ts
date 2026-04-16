import { BenchmarkRunResult } from '../adapters/types';

export const downloadJson = (filename: string, data: unknown): void => {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};

export const toNdjson = (rows: BenchmarkRunResult[]): string => {
  return rows.map((row) => JSON.stringify(row)).join('\n');
};
