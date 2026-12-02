import type { HistoryWeek } from './history.js';
import { mean, median } from './stats.js';
import type { WeeklySummary } from './weekly-summary.js';

// One calendar month of the long-term trend. Each value is null when no week of the month measured it.
export type MonthSummary = {
  // YYYY-MM
  month: string;
  deploymentsPerWeek: number | null;
  // Median of the weeks' medians: the stored weekly files keep no per-pull-request or per-incident times.
  leadTimeHours: number | null;
  // The month's failed deployments over its deployments.
  changeFailureRate: number | null;
  restoreTimeHours: number | null;
};

function medianOrNull(values: number[]): number | null {
  return values.length > 0 ? median(values) : null;
}

function summarizeMonth(month: string, weeks: WeeklySummary[]): MonthSummary {
  const failed = weeks.reduce((sum, week) => sum + week.changeFailure.failedDeployments, 0);
  const total = weeks.reduce((sum, week) => sum + week.changeFailure.totalDeployments, 0);
  return {
    month,
    deploymentsPerWeek: weeks.length > 0 ? mean(weeks.map((week) => week.deploymentCount)) : null,
    leadTimeHours: medianOrNull(weeks.flatMap((week) => week.leadTime?.medianHours ?? [])),
    changeFailureRate: total > 0 ? failed / total : null,
    restoreTimeHours: medianOrNull(weeks.flatMap((week) => week.restoreTime?.medianHours ?? [])),
  };
}

// Groups the long-term trend's weeks (contiguous, oldest first; see combineHistory) by the month their
// Monday falls in. Only weeks with data count, so a week no run supplied never counts as 0.
export function summarizeMonths(weeks: HistoryWeek[]): MonthSummary[] {
  const byMonth = new Map<string, WeeklySummary[]>();
  for (const { periodStart, summary } of weeks) {
    const month = periodStart.toISOString().slice(0, 7);
    const measured = byMonth.get(month) ?? [];
    byMonth.set(month, summary ? [...measured, summary] : measured);
  }
  return [...byMonth].map(([month, measured]) => summarizeMonth(month, measured));
}
