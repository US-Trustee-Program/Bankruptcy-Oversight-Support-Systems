import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { BY_PERIOD_REPORTS } from './weekly-summary.js';

const WORKFLOW = fileURLToPath(
  new URL('../../../.github/workflows/dora-metrics.yml', import.meta.url),
);

// The history job downloads stored runs by file name. A report missing from its list would make every
// stored run look incomplete, so the long-term trend would lose its stored weeks.
test('the workflow downloads exactly the by-period files the docs page reads', () => {
  const byPeriod = readFileSync(WORKFLOW, 'utf8').match(/by_period=\(([^)]*)\)/);

  expect(byPeriod?.[1].split(/\s+/).filter(Boolean).sort()).toEqual(
    Object.values(BY_PERIOD_REPORTS)
      .map(({ file }) => file)
      .sort(),
  );
});
