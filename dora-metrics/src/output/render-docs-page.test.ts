import { describe, expect, test } from 'vitest';
import type { HistoryWeek } from '../metrics/history.js';
import type { WeeklySummary } from '../metrics/weekly-summary.js';
import { renderDocsPage } from './render-docs-page.js';

const GENERATED_AT = new Date('2026-11-16T12:05:00.000Z');
const RUN = {
  id: '43955771750',
  url: 'https://github.com/US-Trustee-Program/Bankruptcy-Oversight-Support-Systems/actions/runs/43955771750',
};

const MS_PER_WEEK = 7 * 24 * 60 * 60 * 1000;

const THEME_LINE = `%%{init: {"themeVariables": {"xyChart": {"plotColorPalette": "#005ea2"}}}}%%`;

function summaryWith(overrides: Partial<WeeklySummary> = {}): WeeklySummary {
  return {
    periodStart: new Date('2026-11-02T00:00:00.000Z'),
    periodEnd: new Date('2026-11-09T00:00:00.000Z'),
    deploymentCount: 24,
    deploymentsPerDay: 3.43,
    leadTime: { medianHours: 3.6, meanHours: 3.2 },
    botLeadTime: { medianHours: 1.5, meanHours: 2 },
    changeFailure: { failedDeployments: 2, totalDeployments: 24, rate: 0.0833 },
    restoreTime: { medianHours: 284.75, meanHours: 284.75 },
    openIncidents: 0,
    ...overrides,
  };
}

// Oldest first. The middle week had no deployments, no deployed pull requests and no incidents.
const THREE_WEEKS: WeeklySummary[] = [
  summaryWith({
    periodStart: new Date('2026-10-19T00:00:00.000Z'),
    periodEnd: new Date('2026-10-26T00:00:00.000Z'),
    deploymentCount: 10,
    deploymentsPerDay: 1.43,
    leadTime: { medianHours: 1, meanHours: 1.5 },
    botLeadTime: { medianHours: 0.5, meanHours: 0.5 },
    changeFailure: { failedDeployments: 0, totalDeployments: 10, rate: 0 },
    restoreTime: { medianHours: 5, meanHours: 5 },
  }),
  summaryWith({
    periodStart: new Date('2026-10-26T00:00:00.000Z'),
    periodEnd: new Date('2026-11-02T00:00:00.000Z'),
    deploymentCount: 0,
    deploymentsPerDay: 0,
    leadTime: null,
    botLeadTime: null,
    changeFailure: { failedDeployments: 0, totalDeployments: 0, rate: null },
    restoreTime: null,
  }),
  summaryWith(),
];

// The page without its fixed "About these metrics" section, which has its own tests.
function withoutAbout(page: string): string {
  return (
    page.slice(0, page.indexOf('## About these metrics')) + page.slice(page.indexOf('## Last'))
  );
}

describe('renderDocsPage', () => {
  test('renders the headline for the newest week, then the trend for every week', () => {
    const page = renderDocsPage(THREE_WEEKS, { generatedAt: GENERATED_AT, run: RUN });

    expect(withoutAbout(page)).toBe(
      [
        '# DORA Metrics',
        '',
        'These numbers update weekly, after the Tuesday DORA Metrics run. They cover the week before last,',
        "so its incidents have had time to close and its deployments' change failures time to show.",
        '',
        '## Week of Mon 2026-11-02 – Sun 2026-11-08 (UTC)',
        '',
        '| Metric | Value |',
        '| --- | --- |',
        '| Deployment frequency | 24 deployments (3.4 per day) |',
        '| Lead time for changes | 3.6 hours (mean 3.2 hours) |',
        '| Lead time for changes (dependency bots) | 1.5 hours (mean 2.0 hours) |',
        '| Change failure rate | 8.3% (2 of 24 deployments) |',
        '| Time to restore service | 11.9 days (mean 11.9 days) |',
        '',
        '## Last 3 weeks',
        '',
        '### Deployments per week',
        '',
        '```mermaid',
        `%%{init: {"themeVariables": {"xyChart": {"plotColorPalette": "#005ea2"}}}}%%`,
        'xychart-beta',
        '  x-axis ["10-19", "10-26", "11-02"]',
        '  y-axis 0 --> 24',
        '  line [10, 0, 24]',
        '```',
        '',
        '### Lead time for changes (median, hours)',
        '',
        '```mermaid',
        `%%{init: {"themeVariables": {"xyChart": {"plotColorPalette": "#005ea2"}}}}%%`,
        'xychart-beta',
        '  x-axis ["10-19", "11-02"]',
        '  y-axis 0 --> 3.6',
        '  line [1.0, 3.6]',
        '```',
        '',
        'Weeks with no data are not plotted; see the table below.',
        '',
        '### Change failure rate (%)',
        '',
        '```mermaid',
        `%%{init: {"themeVariables": {"xyChart": {"plotColorPalette": "#005ea2"}}}}%%`,
        'xychart-beta',
        '  x-axis ["10-19", "11-02"]',
        '  y-axis 0 --> 8.3',
        '  line [0.0, 8.3]',
        '```',
        '',
        'Weeks with no data are not plotted; see the table below.',
        '',
        '### Time to restore service (median, days)',
        '',
        '```mermaid',
        `%%{init: {"themeVariables": {"xyChart": {"plotColorPalette": "#005ea2"}}}}%%`,
        'xychart-beta',
        '  x-axis ["10-19", "11-02"]',
        '  y-axis 0 --> 11.9',
        '  line [0.2, 11.9]',
        '```',
        '',
        'Weeks without a closed incident are not plotted; see the table below.',
        '',
        '| Week of | Deployments | Lead time (median) | Bot lead time (median) | Change failure rate | Time to restore (median) |',
        '| --- | --- | --- | --- | --- | --- |',
        '| Mon 2026-10-19 | 10 | 1.0 hours | 0.5 hours | 0.0% | 5.0 hours |',
        '| Mon 2026-10-26 | 0 | No data | No data | No data | No incidents |',
        '| Mon 2026-11-02 | 24 | 3.6 hours | 1.5 hours | 8.3% | 11.9 days |',
        '',
        `Generated 2026-11-16T12:05:00.000Z from [DORA Metrics run 43955771750](${RUN.url})`,
        '',
      ].join('\n'),
    );
  });

  test.each([
    {
      metric: 'leadTime',
      shown: ['### Lead time for changes (median)', '', 'No data in these weeks', ''],
    },
    {
      metric: 'restoreTime',
      shown: ['### Time to restore service (median)', '', 'No closed incidents in these weeks', ''],
    },
  ])(
    'shows $metric with nothing to plot in any week as text instead of a chart',
    ({ metric, shown }) => {
      const weeks = THREE_WEEKS.map((week) => ({ ...week, [metric]: null }));

      const page = renderDocsPage(weeks, { generatedAt: GENERATED_AT, run: RUN });

      expect(page).toContain(shown.join('\n'));
      expect(page.match(/```mermaid/g)).toHaveLength(3);
    },
  );

  test.each([
    { medianHours: 47.9, unit: 'hours', plotted: '[5.0, 47.9]', top: '47.9' },
    { medianHours: 48, unit: 'days', plotted: '[0.2, 2.0]', top: '2.0' },
  ])(
    'plots every restore time in $unit when the longest median is $medianHours hours',
    ({ medianHours, unit, plotted, top }) => {
      const weeks = [
        THREE_WEEKS[0],
        summaryWith({ restoreTime: { medianHours, meanHours: medianHours } }),
      ];

      const page = renderDocsPage(weeks, { generatedAt: GENERATED_AT, run: RUN });

      expect(page).toContain(
        [
          `### Time to restore service (median, ${unit})`,
          '',
          '```mermaid',
          `%%{init: {"themeVariables": {"xyChart": {"plotColorPalette": "#005ea2"}}}}%%`,
          'xychart-beta',
          '  x-axis ["10-19", "11-02"]',
          `  y-axis 0 --> ${top}`,
          `  line ${plotted}`,
        ].join('\n'),
      );
    },
  );

  test('plots a metric with data in only one week as a bar, since a one-point line draws nothing', () => {
    const weeks = [THREE_WEEKS[1], summaryWith({ restoreTime: { medianHours: 5, meanHours: 5 } })];

    const page = renderDocsPage(weeks, { generatedAt: GENERATED_AT, run: RUN });

    expect(page).toContain(
      [
        '### Time to restore service (median, hours)',
        '',
        '```mermaid',
        `%%{init: {"themeVariables": {"xyChart": {"plotColorPalette": "#005ea2"}}}}%%`,
        'xychart-beta',
        '  x-axis ["11-02"]',
        '  y-axis 0 --> 5.0',
        '  bar [5.0]',
        '```',
      ].join('\n'),
    );
  });

  test('shows zero deployments as zero and the change failure rate as no data', () => {
    const page = renderDocsPage(
      [
        summaryWith({
          deploymentCount: 0,
          deploymentsPerDay: 0,
          changeFailure: { failedDeployments: 0, totalDeployments: 0, rate: null },
        }),
      ],
      { generatedAt: GENERATED_AT, run: RUN },
    );

    expect(page).toContain('| Deployment frequency | 0 deployments (0.0 per day) |');
    expect(page).toContain('| Change failure rate | No data (no deployments) |');
  });

  test('shows a zero change failure rate with counts when nothing failed', () => {
    const page = renderDocsPage(
      [summaryWith({ changeFailure: { failedDeployments: 0, totalDeployments: 13, rate: 0 } })],
      { generatedAt: GENERATED_AT, run: RUN },
    );

    expect(page).toContain('| Change failure rate | 0.0% (0 of 13 deployments) |');
  });

  test('uses the singular for one deployment', () => {
    const page = renderDocsPage(
      [
        summaryWith({
          deploymentCount: 1,
          deploymentsPerDay: 0.14,
          changeFailure: { failedDeployments: 0, totalDeployments: 1, rate: 0 },
        }),
      ],
      { generatedAt: GENERATED_AT, run: RUN },
    );

    expect(page).toContain('## Last 1 week\n');
    expect(page).toContain('| Deployment frequency | 1 deployment (0.1 per day) |');
    expect(page).toContain('| Change failure rate | 0.0% (0 of 1 deployment) |');
  });

  test('shows lead time as no data and time to restore as no incidents rather than zero', () => {
    const page = renderDocsPage([summaryWith({ leadTime: null, restoreTime: null })], {
      generatedAt: GENERATED_AT,
      run: RUN,
    });

    expect(page).toContain('| Lead time for changes | No data |');
    expect(page).toContain('| Time to restore service | No incidents |');
  });

  test("shows people's lead time as no data and bots' as a value in a week with only bot pull requests", () => {
    const page = renderDocsPage([summaryWith({ leadTime: null })], {
      generatedAt: GENERATED_AT,
      run: RUN,
    });

    expect(page).toContain('| Lead time for changes | No data |');
    expect(page).toContain(
      '| Lead time for changes (dependency bots) | 1.5 hours (mean 2.0 hours) |',
    );
    expect(page).toContain('| Mon 2026-11-02 | 24 | No data | 1.5 hours | 8.3% | 11.9 days |');
  });

  test("plots only people's lead time, not bots", () => {
    const weeks = [THREE_WEEKS[0], summaryWith({ leadTime: null })];

    const page = renderDocsPage(weeks, { generatedAt: GENERATED_AT, run: RUN });

    expect(page).toContain(
      [
        '### Lead time for changes (median, hours)',
        '',
        '```mermaid',
        THEME_LINE,
        'xychart-beta',
        '  x-axis ["10-19"]',
      ].join('\n'),
    );
  });

  test('shows the 12 newest weeks in the trend when given more, with the newest as the headline', () => {
    const first = new Date('2026-07-06T00:00:00.000Z').getTime();
    const weeks = Array.from({ length: 20 }, (_, i) =>
      summaryWith({
        periodStart: new Date(first + i * MS_PER_WEEK),
        periodEnd: new Date(first + (i + 1) * MS_PER_WEEK),
        deploymentCount: i,
      }),
    );

    const page = renderDocsPage(weeks, { generatedAt: GENERATED_AT, run: RUN });

    expect(page).toContain('## Week of Mon 2026-11-16 – Sun 2026-11-22 (UTC)');
    expect(page).toContain('## Last 12 weeks\n');
    expect(page).toContain('  line [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]');
    expect(page).not.toContain('| Mon 2026-08-24 |');
    expect(page).toContain('| Mon 2026-08-31 |');
  });

  test.each([
    { openIncidents: 1, shown: '1 incident still open' },
    { openIncidents: 2, shown: '2 incidents still open' },
  ])(
    'shows time to restore as "$shown" when no incident has closed',
    ({ openIncidents, shown }) => {
      const page = renderDocsPage([summaryWith({ restoreTime: null, openIncidents })], {
        generatedAt: GENERATED_AT,
        run: RUN,
      });

      expect(page).toContain(`| Time to restore service | ${shown} |`);
      expect(page).toContain(`| 24 | 3.6 hours | 1.5 hours | 8.3% | ${shown} |`);
    },
  );

  test('shows time to restore as no data when no incident closed and the open count is unknown', () => {
    const page = renderDocsPage([summaryWith({ restoreTime: null, openIncidents: null })], {
      generatedAt: GENERATED_AT,
      run: RUN,
    });

    expect(page).toContain('| Time to restore service | No data |');
    expect(page).toContain('| 24 | 3.6 hours | 1.5 hours | 8.3% | No data |');
  });

  test('shows the restore time, not the open count, when some incidents closed and some are still open', () => {
    const page = renderDocsPage([summaryWith({ openIncidents: 2 })], {
      generatedAt: GENERATED_AT,
      run: RUN,
    });

    expect(page).toContain('| Time to restore service | 11.9 days (mean 11.9 days) |');
  });

  test('starts the scale at 0 to 1 when every plotted value rounds to 0', () => {
    const weeks = THREE_WEEKS.map((week) => ({
      ...week,
      leadTime: { medianHours: 0.01, meanHours: 0.01 },
    }));

    const page = renderDocsPage(weeks, { generatedAt: GENERATED_AT, run: RUN });

    expect(page).toContain(
      [
        '### Lead time for changes (median, hours)',
        '',
        '```mermaid',
        `%%{init: {"themeVariables": {"xyChart": {"plotColorPalette": "#005ea2"}}}}%%`,
        'xychart-beta',
        '  x-axis ["10-19", "10-26", "11-02"]',
        '  y-axis 0 --> 1',
        '  line [0.0, 0.0, 0.0]',
      ].join('\n'),
    );
  });

  test('starts the scale at 0 to 1 when every plotted value is 0', () => {
    const weeks = THREE_WEEKS.map((week) => ({
      ...week,
      changeFailure: { failedDeployments: 0, totalDeployments: 10, rate: 0 },
    }));

    const page = renderDocsPage(weeks, { generatedAt: GENERATED_AT, run: RUN });

    expect(page).toContain('  y-axis 0 --> 1\n  line [0.0, 0.0, 0.0]');
  });

  test('shows durations under 48 hours in hours and 48 hours or more in days', () => {
    const page = renderDocsPage(
      [summaryWith({ restoreTime: { medianHours: 47.9, meanHours: 48 } })],
      {
        generatedAt: GENERATED_AT,
        run: RUN,
      },
    );

    expect(page).toContain('| Time to restore service | 47.9 hours (mean 2.0 days) |');
  });

  // 03:00 UTC on Monday is still Sunday in New York. Pinning TZ makes this fail on any machine,
  // UTC CI runners included, if a local-time getter is used.
  test('labels weekdays in UTC whatever the machine time zone', () => {
    const originalTz = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      const page = renderDocsPage(
        [
          summaryWith({
            periodStart: new Date('2026-11-02T03:00:00.000Z'),
            periodEnd: new Date('2026-11-09T03:00:00.000Z'),
          }),
        ],
        { generatedAt: GENERATED_AT, run: RUN },
      );

      expect(page).toContain('## Week of Mon 2026-11-02 – Sun 2026-11-08 (UTC)');
    } finally {
      if (originalTz === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = originalTz;
      }
    }
  });

  test('credits a local run without a link when no run is given', () => {
    const page = renderDocsPage([summaryWith()], { generatedAt: GENERATED_AT });

    expect(page).toContain('Generated 2026-11-16T12:05:00.000Z from local run\n');
    expect(page).not.toContain('[DORA Metrics run');
  });
});

function aboutSection(): string {
  const page = renderDocsPage(THREE_WEEKS, { generatedAt: GENERATED_AT, run: RUN });
  return page.slice(page.indexOf('## About these metrics'), page.indexOf('## Last'));
}

describe('renderDocsPage "About these metrics" section', () => {
  test('comes after the headline table and before the recent trend', () => {
    const page = renderDocsPage(THREE_WEEKS, { generatedAt: GENERATED_AT, run: RUN });

    expect(page).toContain(
      '| Time to restore service | 11.9 days (mean 11.9 days) |\n\n## About these metrics\n',
    );
    expect(page.indexOf('## About these metrics')).toBeLessThan(page.indexOf('## Last 3 weeks'));
  });

  test('says the deployments counted are to dev and production is not measured yet', () => {
    const about = aboutSection();

    expect(about).toContain('every number on this page describes deployments to dev');
    expect(about).toContain('Measuring deployments to production is a goal');
  });

  test('describes each metric under its headline label, in the headline order', () => {
    const headings = [...aboutSection().matchAll(/^### (.+)$/gm)].map((match) => match[1]);

    expect(headings).toEqual([
      'Deployment frequency',
      'Lead time for changes',
      'Change failure rate',
      'Time to restore service',
      'Not measured',
      'DORA performance levels',
    ]);
  });

  test.each([
    {
      metric: 'Deployment frequency',
      definition: 'The number of deployments over a given period or the time between deployments.',
      calculation:
        'CAMS counts the successful runs of the Continuous Deployment workflow on `main` each week',
    },
    {
      metric: 'Lead time for changes',
      definition:
        'The amount of time it takes for a change to go from committed to version control to deployed in production.',
      calculation:
        'For each pull request merged to `main`, CAMS measures from its earliest commit to the start of the successful Continuous Deployment run for its merge',
    },
    {
      metric: 'Change failure rate',
      definition:
        'The ratio of deployments that require immediate intervention following a deployment. Likely resulting in a rollback of the changes or a "hotfix" to quickly remediate any issues.',
      calculation:
        'A deployment counts as failed when an issue labeled `bug` and `severity:high` is opened within 24 hours after it.',
    },
    {
      metric: 'Time to restore service',
      definition:
        'The time it takes to recover from a deployment that fails and requires immediate intervention.',
      calculation:
        'For each issue counted as a change failure, CAMS measures the time from the issue being opened to its being closed',
    },
  ])(
    "explains how CAMS calculates $metric and quotes DORA's definition",
    ({ metric, definition, calculation }) => {
      const about = aboutSection();
      const start = about.indexOf(`### ${metric}\n`);
      const section = about.slice(start, about.indexOf('\n### ', start + 1));

      expect(section).toContain(calculation);
      expect(section).toContain(`"${definition}"`);
      expect(section).toContain('CAMS matches');
      expect(section).toContain('It differs');
    },
  );

  test("describes lead time per pull request, with dependency bots' pull requests apart", () => {
    expect(aboutSection()).toContain(
      'Pull requests from dependency bots are reported on their own line',
    );
  });

  test("says DORA's fifth metric, deployment rework rate, is not measured", () => {
    const about = aboutSection();
    const notMeasured = about.slice(about.indexOf('### Not measured'), about.indexOf('### DORA'));

    expect(notMeasured).toContain('deployment rework rate');
    expect(notMeasured).toContain('is not measured');
  });

  test('shows the DORA 2024 performance levels as published, with their source and caveats', () => {
    const about = aboutSection();

    expect(about).toContain(
      '| Level | Change lead time | Deployment frequency | Change fail rate | Failed deployment recovery time | Share of respondents |',
    );
    for (const level of ['Elite', 'High', 'Medium', 'Low']) {
      expect(about).toMatch(new RegExp(`^\\| ${level} \\|`, 'm'));
    }
    expect(about).toContain(
      '[2024 Accelerate State of DevOps Report](https://dora.dev/research/2024/dora-report/), page 13',
    );
    expect(about).toContain("CAMS's definitions differ from DORA's");
    expect(about).toContain('rough guide');
    expect(about).toContain("DORA's 2025 report no longer publishes levels");
    expect(about).toContain(
      '"Improving should be more important to a team than reaching a particular performance level."',
    );
    expect(about).toContain('https://dora.dev/guides/dora-metrics-four-keys/');
  });
});

const THEME = `%%{init: {"themeVariables": {"xyChart": {"plotColorPalette": "#005ea2"}}}}%%`;

// One week per month, so each point is that week's value; monthly-summary.test.ts covers the monthly
// maths. October's only week had no deployments, no deployed pull requests and no incidents.
const HISTORY: HistoryWeek[] = [
  { periodStart: new Date('2026-09-28T00:00:00.000Z'), summary: THREE_WEEKS[0] },
  { periodStart: new Date('2026-10-26T00:00:00.000Z'), summary: THREE_WEEKS[1] },
  { periodStart: new Date('2026-11-02T00:00:00.000Z'), summary: THREE_WEEKS[2] },
];

describe('renderDocsPage long-term section', () => {
  test('charts every stored month after the recent trend, naming the months each chart leaves out', () => {
    const page = renderDocsPage(THREE_WEEKS, { generatedAt: GENERATED_AT, run: RUN }, HISTORY);

    expect(page).toContain(
      [
        '| Mon 2026-11-02 | 24 | 3.6 hours | 1.5 hours | 8.3% | 11.9 days |',
        '',
        '## Since Mon 2026-09-28',
        '',
        'Every week covered by this run and the stored DORA Metrics runs. Where they disagree about a week, this run is shown, then the newest stored run that also covered the week before.',
        '',
        "Each point is a calendar month, and a week counts in the month its Monday falls in. The first and latest months can be partial: history can start mid-month, and the latest month has only its settled weeks. Only weeks with data count: deployments are the month's average per week, change failure rate is the month's failed deployments out of all its deployments, and lead time and time to restore are the median of the weeks' medians.",
        '',
        '### Deployments per week (monthly average)',
        '',
        '```mermaid',
        THEME,
        'xychart-beta',
        '  x-axis ["2026-09", "2026-10", "2026-11"]',
        '  y-axis 0 --> 24.0',
        '  line [10.0, 0.0, 24.0]',
        '```',
        '',
        '### Lead time for changes (median of weekly medians, hours)',
        '',
        '```mermaid',
        THEME,
        'xychart-beta',
        '  x-axis ["2026-09", "2026-11"]',
        '  y-axis 0 --> 3.6',
        '  line [1.0, 3.6]',
        '```',
        '',
        'No data in 2026-10.',
        '',
        '### Change failure rate (%)',
        '',
        '```mermaid',
        THEME,
        'xychart-beta',
        '  x-axis ["2026-09", "2026-11"]',
        '  y-axis 0 --> 8.3',
        '  line [0.0, 8.3]',
        '```',
        '',
        'No data in 2026-10.',
        '',
        '### Time to restore service (median of weekly medians, days)',
        '',
        '```mermaid',
        THEME,
        'xychart-beta',
        '  x-axis ["2026-09", "2026-11"]',
        '  y-axis 0 --> 11.9',
        '  line [0.2, 11.9]',
        '```',
        '',
        'No closed incident, or no data, in 2026-10.',
        '',
        `Generated 2026-11-16T12:05:00.000Z from [DORA Metrics run 43955771750](${RUN.url})`,
        '',
      ].join('\n'),
    );
  });

  test('keeps the labels readable with two years of weekly history: one per month', () => {
    const first = new Date('2025-01-06T00:00:00.000Z').getTime();
    const history = Array.from({ length: 104 }, (_, i) => ({
      periodStart: new Date(first + i * MS_PER_WEEK),
      summary: summaryWith({ periodStart: new Date(first + i * MS_PER_WEEK) }),
    }));

    const page = renderDocsPage(THREE_WEEKS, { generatedAt: GENERATED_AT }, history);
    const xAxis = page.slice(page.indexOf('## Since')).match(/x-axis \[(.*)\]/)?.[1] ?? '';

    expect(xAxis.split(', ')).toHaveLength(24);
    expect(xAxis).toMatch(/^"2025-01", .*"2026-12"$/);
  });

  test('shows a metric with nothing to plot in any stored month as text instead of a chart', () => {
    const history: HistoryWeek[] = [
      { periodStart: THREE_WEEKS[1].periodStart, summary: THREE_WEEKS[1] },
      { periodStart: new Date('2026-11-02T00:00:00.000Z'), summary: null },
    ];

    const page = renderDocsPage(THREE_WEEKS, { generatedAt: GENERATED_AT }, history);
    const section = page.slice(page.indexOf('## Since'));

    expect(section).toContain(
      [
        '### Lead time for changes (median of weekly medians)',
        '',
        'No data in these months',
        '',
      ].join('\n'),
    );
    expect(section).toContain(
      [
        '### Time to restore service (median of weekly medians)',
        '',
        'No closed incidents in these months',
        '',
      ].join('\n'),
    );
  });

  test('names every month a chart leaves out', () => {
    const history: HistoryWeek[] = [
      { periodStart: new Date('2026-09-28T00:00:00.000Z'), summary: summaryWith() },
      { periodStart: new Date('2026-10-05T00:00:00.000Z'), summary: null },
      { periodStart: new Date('2026-11-02T00:00:00.000Z'), summary: null },
      { periodStart: new Date('2026-12-07T00:00:00.000Z'), summary: summaryWith() },
    ];

    const page = renderDocsPage(THREE_WEEKS, { generatedAt: GENERATED_AT }, history);
    const section = page.slice(page.indexOf('## Since'));

    // Deployments, lead time and change failure rate.
    expect(section.split('No data in 2026-10, 2026-11.')).toHaveLength(4);
    expect(section).toContain('No closed incident, or no data, in 2026-10, 2026-11.');
  });

  test('renders no long-term section without history', () => {
    const page = renderDocsPage(THREE_WEEKS, { generatedAt: GENERATED_AT });

    expect(page).not.toContain('## Since');
  });

  // The Pages fetch step rejects any page containing '<', and Docsify renders HTML inside markdown.
  test('contains no angle bracket', () => {
    const page = renderDocsPage(THREE_WEEKS, { generatedAt: GENERATED_AT, run: RUN }, HISTORY);

    expect(page).not.toContain('<');
  });
});
