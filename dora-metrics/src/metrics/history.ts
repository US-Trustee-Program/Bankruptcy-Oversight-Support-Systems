import type { CsvRow } from '../output/read-csv.js';
import { MS_PER_DAY } from './period-window.js';
import {
  BY_PERIOD_REPORTS,
  type ByPeriodReports,
  type ReportKey,
  SETTLING_MS,
  summarizeWeek,
  type WeeklySummary,
} from './weekly-summary.js';

const WEEK_MS = 7 * MS_PER_DAY;
const MONDAY = 1;
const REPORT_KEYS = Object.keys(BY_PERIOD_REPORTS) as ReportKey[];

// One run stored under runs/<runDate>-<runId>/. A report is missing when its file was not stored.
export type StoredRun = { runDate: string; runId: number; reports: Partial<ByPeriodReports> };

// summary is null for a week inside the range that no run supplies: no data, never zero.
export type HistoryWeek = { periodStart: Date; summary: WeeklySummary | null };

// source names the run in errors: its folder name, or "current run".
type RunWeeks = { source: string; cutoffMs: number; reports: Partial<ByPeriodReports> };

// A run's settled weeks, and the start of its oldest calendar week (settled or not).
type Supplied = { weeks: Map<number, WeeklySummary>; oldestWeekMs: number };

// Runs from before the calendar-week change (PR #3315, merged 2026-11-20) used rolling windows.
function isCalendarWeek(row: CsvRow): boolean {
  const start = new Date(row.periodStart);
  const end = new Date(row.periodEnd);
  return (
    start.getUTCDay() === MONDAY &&
    start.getTime() % MS_PER_DAY === 0 &&
    end.getTime() - start.getTime() === WEEK_MS
  );
}

// The weeks a run supplies: settled calendar weeks present in all four of its reports.
function weeksSupplied({ source, cutoffMs, reports }: RunWeeks): Supplied {
  let oldestWeekMs = Infinity;
  const rowsByWeek = REPORT_KEYS.map((key) => {
    const byWeek = new Map<number, CsvRow>();
    for (const row of (reports[key] ?? []).filter(isCalendarWeek)) {
      const weekMs = new Date(row.periodStart).getTime();
      oldestWeekMs = Math.min(oldestWeekMs, weekMs);
      if (new Date(row.periodEnd).getTime() <= cutoffMs) {
        byWeek.set(weekMs, row);
      }
    }
    return byWeek;
  });

  const weeks = new Map<number, WeeklySummary>();
  for (const weekMs of rowsByWeek[0].keys()) {
    const rows = rowsByWeek.map((byWeek) => byWeek.get(weekMs));
    if (rows.every((row) => row !== undefined)) {
      const week = Object.fromEntries(REPORT_KEYS.map((key, i) => [key, rows[i]]));
      try {
        weeks.set(weekMs, summarizeWeek(week as Record<ReportKey, CsvRow>));
      } catch (error) {
        throw new Error(`${source}: ${(error as Error).message}`);
      }
    }
  }
  return { weeks, oldestWeekMs };
}

function storedRunWeeks({ runDate, runId, reports }: StoredRun): RunWeeks {
  const runDateMs = new Date(`${runDate}T00:00:00.000Z`).getTime();
  return { source: `${runDate}-${runId}`, cutoffMs: runDateMs - SETTLING_MS, reports };
}

// Every calendar week from the first one any run supplies to the newest, oldest first. A week counts only if
// it had settled at its run (ended at least SETTLING_MS before the folder date's 00:00 UTC, or before
// generatedAt for the current run). The current run's weeks always win, so this matches the page's own
// trend. Each older week comes from the newest stored run (later folder date, then higher run id) where it
// was not that run's oldest week: a run cannot see deployments from before its oldest week, so a bug from a
// deploy the Sunday before can be pinned on the wrong deploy, or not counted as an incident, in that week.
// A run's oldest-week copy is used only when no other stored run has the week.
export function combineHistory(
  storedRuns: StoredRun[],
  current: { reports: ByPeriodReports; generatedAt: Date },
): HistoryWeek[] {
  const inner = new Map<number, WeeklySummary>();
  const oldestOnly = new Map<number, WeeklySummary>();
  // Oldest first, so a newer run's week replaces an older run's.
  const oldestFirst = [...storedRuns].sort(
    (a, b) => a.runDate.localeCompare(b.runDate) || a.runId - b.runId,
  );
  for (const run of oldestFirst) {
    const { weeks, oldestWeekMs } = weeksSupplied(storedRunWeeks(run));
    for (const [weekMs, summary] of weeks) {
      (weekMs === oldestWeekMs ? oldestOnly : inner).set(weekMs, summary);
    }
  }

  const summaries = new Map([...oldestOnly, ...inner]);
  const { weeks: currentWeeks } = weeksSupplied({
    source: 'current run',
    cutoffMs: current.generatedAt.getTime() - SETTLING_MS,
    reports: current.reports,
  });
  for (const [weekMs, summary] of currentWeeks) {
    summaries.set(weekMs, summary);
  }
  if (summaries.size === 0) {
    return [];
  }

  const firstMs = Math.min(...summaries.keys());
  const lastMs = Math.max(...summaries.keys());
  const weeks: HistoryWeek[] = [];
  for (let weekMs = firstMs; weekMs <= lastMs; weekMs += WEEK_MS) {
    weeks.push({ periodStart: new Date(weekMs), summary: summaries.get(weekMs) ?? null });
  }
  return weeks;
}
