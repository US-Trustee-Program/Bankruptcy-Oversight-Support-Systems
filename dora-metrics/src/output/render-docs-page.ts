import type { HistoryWeek } from '../metrics/history.js';
import { ABOUT_METRICS } from './about-metrics.js';
import { type MonthSummary, summarizeMonths } from '../metrics/monthly-summary.js';
import type { DurationSummary, WeeklySummary } from '../metrics/weekly-summary.js';
import { MS_PER_DAY } from '../metrics/period-window.js';

const HOURS_PER_DAY = 24;
const DAYS_THRESHOLD_HOURS = 48;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const NO_DATA = 'No data';
// The recent trend's length. A backfill run covers many more settled weeks; the long-term section shows those.
const TREND_WEEKS = 12;
// gaps is the caption under a chart that leaves out some points, given the left-out points' labels.
type ChartNotes = { empty: string; gaps: (leftOut: string[]) => string };
const DATA_NOTES: ChartNotes = {
  empty: 'No data in these weeks',
  gaps: () => 'Weeks with no data are not plotted; see the table below.',
};
const RESTORE_NOTES: ChartNotes = {
  empty: 'No closed incidents in these weeks',
  gaps: () => 'Weeks without a closed incident are not plotted; see the table below.',
};
// The long-term section has no table, so its captions name the months left out.
const HISTORY_DATA_NOTES: ChartNotes = {
  empty: 'No data in these months',
  gaps: (leftOut) => `No data in ${leftOut.join(', ')}.`,
};
const HISTORY_RESTORE_NOTES: ChartNotes = {
  empty: 'No closed incidents in these months',
  gaps: (leftOut) => `No closed incident, or no data, in ${leftOut.join(', ')}.`,
};
// Mermaid's default xychart line is a pale lavender that barely shows on the white docs page.
const CHART_THEME = '%%{init: {"themeVariables": {"xyChart": {"plotColorPalette": "#005ea2"}}}}%%';

export type DocsPageContext = {
  generatedAt: Date;
  // Absent when rendered outside GitHub Actions.
  run?: { id: string; url: string };
};

function formatDuration(hours: number): string {
  return hours < DAYS_THRESHOLD_HOURS
    ? `${hours.toFixed(1)} hours`
    : `${(hours / HOURS_PER_DAY).toFixed(1)} days`;
}

function shortDate(date: Date): string {
  return date.toISOString().slice(5, 10);
}

function formatDate(date: Date): string {
  return `${WEEKDAYS[date.getUTCDay()]} ${date.toISOString().slice(0, 10)}`;
}

function deployments(count: number): string {
  return `${count} ${count === 1 ? 'deployment' : 'deployments'}`;
}

function formatDurationSummary(summary: DurationSummary): string {
  return summary
    ? `${formatDuration(summary.medianHours)} (mean ${formatDuration(summary.meanHours)})`
    : NO_DATA;
}

function formatChangeFailure({ changeFailure }: WeeklySummary): string {
  if (changeFailure.rate === null) {
    return `${NO_DATA} (no deployments)`;
  }
  return `${formatPercent(changeFailure.rate)}% (${changeFailure.failedDeployments} of ${deployments(changeFailure.totalDeployments)})`;
}

// Without a restore time, a week either had no incidents or has incidents still open. An older stored
// week has no open count, so which of the two it was is unknown.
function formatRestoreTime(week: WeeklySummary, format: (summary: DurationSummary) => string) {
  if (week.restoreTime) {
    return format(week.restoreTime);
  }
  const open = week.openIncidents;
  if (open === null) {
    return NO_DATA;
  }
  return open === 0
    ? 'No incidents'
    : `${open} ${open === 1 ? 'incident' : 'incidents'} still open`;
}

function formatSource({ generatedAt, run }: DocsPageContext): string {
  const source = run ? `[DORA Metrics run ${run.id}](${run.url})` : 'local run';
  return `Generated ${generatedAt.toISOString()} from ${source}`;
}

function formatPercent(rate: number): string {
  return (rate * 100).toFixed(1);
}

// A chart point is only a week or month the metric has data for: Mermaid's xychart cannot leave a gap,
// and no data must never be drawn as 0.
type ChartPoint = { label: string; value: number };

// A chart's points, and the labels of every week or month it covers, plotted or not.
type ChartData = { points: ChartPoint[]; labels: string[] };

function chartData<T>(
  items: T[],
  label: (item: T) => string,
  value: (item: T) => number | null,
): ChartData {
  return {
    points: items.flatMap((item): ChartPoint[] => {
      const v = value(item);
      return v === null ? [] : [{ label: label(item), value: v }];
    }),
    labels: items.map(label),
  };
}

// Labels are quoted: an unquoted 08-17 lexes as numbers in Mermaid's xychart grammar.
function renderChart(
  title: string,
  { points, labels }: ChartData,
  plot: (value: number) => string,
  notes: ChartNotes,
) {
  if (points.length === 0) {
    return [`### ${title}`, '', notes.empty, ''];
  }
  // Mermaid scales the y-axis to the data's own range by default, which makes small changes look huge.
  // A top that shows as 0 (all zero, or too small to show) would flatten the axis, so use 1.
  const top = plot(Math.max(...points.map(({ value }) => value)));
  const axisTop = top === plot(0) ? '1' : top;
  const plotted = new Set(points.map(({ label }) => label));
  const leftOut = labels.filter((label) => !plotted.has(label));
  return [
    `### ${title}`,
    '',
    '```mermaid',
    CHART_THEME,
    'xychart-beta',
    `  x-axis [${points.map(({ label }) => `"${label}"`).join(', ')}]`,
    `  y-axis 0 --> ${axisTop}`,
    // A one-point Mermaid line has zero length and draws nothing; a bar keeps the week visible.
    `  ${points.length === 1 ? 'bar' : 'line'} [${points.map(({ value }) => plot(value)).join(', ')}]`,
    '```',
    '',
    ...(leftOut.length > 0 ? [notes.gaps(leftOut), ''] : []),
  ];
}

// One unit per chart so the points compare: days if any point would show in days on its own.
// statistic names what each point is, e.g. "median".
function renderDurationChart(title: string, statistic: string, data: ChartData, notes: ChartNotes) {
  if (data.points.length === 0) {
    return renderChart(`${title} (${statistic})`, data, String, notes);
  }
  const inDays = data.points.some(({ value }) => value >= DAYS_THRESHOLD_HOURS);
  const divisor = inDays ? HOURS_PER_DAY : 1;
  return renderChart(
    `${title} (${statistic}, ${inDays ? 'days' : 'hours'})`,
    data,
    (hours) => (hours / divisor).toFixed(1),
    notes,
  );
}

function formatMedian(summary: DurationSummary): string {
  return summary ? formatDuration(summary.medianHours) : NO_DATA;
}

// The four metric charts of the recent trend, one point per week.
function renderWeekCharts(weeks: WeeklySummary[]): string[] {
  const data = (value: (week: WeeklySummary) => number | null) =>
    chartData(weeks, (week) => shortDate(week.periodStart), value);
  return [
    ...renderChart(
      'Deployments per week',
      data((week) => week.deploymentCount),
      String,
      DATA_NOTES,
    ),
    ...renderDurationChart(
      'Lead time for changes',
      'median',
      data((week) => week.leadTime?.medianHours ?? null),
      DATA_NOTES,
    ),
    ...renderChart(
      'Change failure rate (%)',
      data((week) => week.changeFailure.rate),
      formatPercent,
      DATA_NOTES,
    ),
    ...renderDurationChart(
      'Time to restore service',
      'median',
      data((week) => week.restoreTime?.medianHours ?? null),
      RESTORE_NOTES,
    ),
  ];
}

// The four metric charts of the long-term trend, one point per month, labeled with the year.
function renderMonthCharts(months: MonthSummary[]): string[] {
  const data = (value: (month: MonthSummary) => number | null) =>
    chartData(months, (month) => month.month, value);
  const ofWeeklyMedians = 'median of weekly medians';
  return [
    ...renderChart(
      'Deployments per week (monthly average)',
      data((month) => month.deploymentsPerWeek),
      (count) => count.toFixed(1),
      HISTORY_DATA_NOTES,
    ),
    ...renderDurationChart(
      'Lead time for changes',
      ofWeeklyMedians,
      data((month) => month.leadTimeHours),
      HISTORY_DATA_NOTES,
    ),
    ...renderChart(
      'Change failure rate (%)',
      data((month) => month.changeFailureRate),
      formatPercent,
      HISTORY_DATA_NOTES,
    ),
    ...renderDurationChart(
      'Time to restore service',
      ofWeeklyMedians,
      data((month) => month.restoreTimeHours),
      HISTORY_RESTORE_NOTES,
    ),
  ];
}

function renderTrend(allWeeks: WeeklySummary[]): string[] {
  const weeks = allWeeks.slice(-TREND_WEEKS);
  const rows = weeks.map((week) => {
    const rate =
      week.changeFailure.rate === null ? NO_DATA : `${formatPercent(week.changeFailure.rate)}%`;
    return `| ${formatDate(week.periodStart)} | ${week.deploymentCount} | ${formatMedian(week.leadTime)} | ${formatMedian(week.botLeadTime)} | ${rate} | ${formatRestoreTime(week, formatMedian)} |`;
  });
  return [
    `## Last ${weeks.length} ${weeks.length === 1 ? 'week' : 'weeks'}`,
    '',
    ...renderWeekCharts(weeks),
    '| Week of | Deployments | Lead time (median) | Bot lead time (median) | Change failure rate | Time to restore (median) |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
  ];
}

// Charts only: a table of every stored week would grow by a row each week. Monthly points keep the
// x-axis labels readable as history grows (two years is 24 labels; a weekly axis would have 104).
function renderHistory(history: HistoryWeek[]): string[] {
  if (history.length === 0) {
    return [];
  }
  return [
    `## Since ${formatDate(history[0].periodStart)}`,
    '',
    'Every week covered by this run and the stored DORA Metrics runs. Where they disagree about a week, this run is shown, then the newest stored run that also covered the week before.',
    '',
    "Each point is a calendar month, and a week counts in the month its Monday falls in. The first and latest months can be partial: history can start mid-month, and the latest month has only its settled weeks. Only weeks with data count: deployments are the month's average per week, change failure rate is the month's failed deployments out of all its deployments, and lead time and time to restore are the median of the weeks' medians.",
    '',
    ...renderMonthCharts(summarizeMonths(history)),
  ];
}

export type WeekHeadline = {
  // e.g. "Mon 2026-11-09 – Sun 2026-11-15 (UTC)"
  week: string;
  metrics: { label: string; value: string }[];
};

// The one place the headline values are formatted; the docs page and the Slack headline both use it.
export function weekHeadline(summary: WeeklySummary): WeekHeadline {
  const lastDay = new Date(summary.periodEnd.getTime() - MS_PER_DAY);
  return {
    week: `${formatDate(summary.periodStart)} – ${formatDate(lastDay)} (UTC)`,
    metrics: [
      {
        label: 'Deployment frequency',
        value: `${deployments(summary.deploymentCount)} (${summary.deploymentsPerDay.toFixed(1)} per day)`,
      },
      // People's pull requests. Dependency bots' merge within hours and would pull the median down.
      { label: 'Lead time for changes', value: formatDurationSummary(summary.leadTime) },
      {
        label: 'Lead time for changes (dependency bots)',
        value: formatDurationSummary(summary.botLeadTime),
      },
      { label: 'Change failure rate', value: formatChangeFailure(summary) },
      {
        label: 'Time to restore service',
        value: formatRestoreTime(summary, formatDurationSummary),
      },
    ],
  };
}

// weeks are the settled weeks, oldest first; the newest is the headline and the newest TREND_WEEKS are the trend. history, when given, is every
// week combined from the stored runs (see combineHistory), oldest first.
export function renderDocsPage(
  weeks: WeeklySummary[],
  context: DocsPageContext,
  history: HistoryWeek[] = [],
): string {
  const headline = weekHeadline(weeks[weeks.length - 1]);
  return [
    '# DORA Metrics',
    '',
    'These numbers update weekly, after the Tuesday DORA Metrics run. They cover the week before last,',
    "so its incidents have had time to close and its deployments' change failures time to show.",
    '',
    `## Week of ${headline.week}`,
    '',
    '| Metric | Value |',
    '| --- | --- |',
    ...headline.metrics.map(({ label, value }) => `| ${label} | ${value} |`),
    '',
    ...ABOUT_METRICS,
    ...renderTrend(weeks),
    ...renderHistory(history),
    formatSource(context),
    '',
  ].join('\n');
}
