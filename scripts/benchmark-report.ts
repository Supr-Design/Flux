import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { buildComparisonReport } from '../benchmarks/utils/report';
import { BenchmarkRunResult } from '../benchmarks/adapters/types';

const resultsDir = path.join(process.cwd(), 'benchmarks', 'results');

const findLatestResultsFile = async (): Promise<string> => {
  const files = await fs.readdir(resultsDir);
  const candidates = files.filter((name) => name.startsWith('benchmark-') && name.endsWith('.json') && !name.startsWith('benchmark-report-'));
  if (candidates.length === 0) {
    throw new Error('No benchmark result files found in benchmarks/results');
  }

  candidates.sort();
  return path.join(resultsDir, candidates[candidates.length - 1]);
};

const main = async () => {
  const input = await findLatestResultsFile();
  const raw = await fs.readFile(input, 'utf-8');
  const results = JSON.parse(raw) as BenchmarkRunResult[];
  const report = buildComparisonReport(results);

  const outputPath = path.join(
    resultsDir,
    `benchmark-report-${Date.now()}.json`
  );

  await fs.writeFile(outputPath, JSON.stringify(report, null, 2), 'utf-8');

  console.log(`Input: ${input}`);
  console.log(`Output: ${outputPath}`);
  console.log(report.executiveSummary);
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
