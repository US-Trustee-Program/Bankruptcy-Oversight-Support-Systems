import { describe, expect, test } from 'vitest';
import type { WeeklySummary } from '../metrics/weekly-summary.js';
import { renderDocsPage } from './render-docs-page.js';
import { renderSlackHeadline } from './render-slack-headline.js';

function summaryWith(overrides: Partial<WeeklySummary> = {}): WeeklySummary {
  return {
    periodStart: new Date('2026-11-09T00:00:00.000Z'),
    periodEnd: new Date('2026-11-16T00:00:00.000Z'),
    deploymentCount: 8,
    deploymentsPerDay: 1.14,
    leadTime: { medianHours: 5.8, meanHours: 13 },
    botLeadTime: { medianHours: 1.2, meanHours: 1.5 },
    changeFailure: { failedDeployments: 0, totalDeployments: 8, rate: 0 },
    restoreTime: null,
    openIncidents: 0,
    ...overrides,
  };
}

const FIXTURES: Record<string, WeeklySummary> = {
  'no incidents': summaryWith(),
  'one incident still open': summaryWith({ openIncidents: 1 }),
  'incidents still open': summaryWith({ openIncidents: 3 }),
  'an unknown open incident count': summaryWith({ openIncidents: null }),
  'a restore time': summaryWith({ restoreTime: { medianHours: 2.5, meanHours: 4 } }),
  'a lead time over 48 hours': summaryWith({ leadTime: { medianHours: 60, meanHours: 72 } }),
  'only bot pull requests': summaryWith({ leadTime: null }),
  'no bot pull requests': summaryWith({ botLeadTime: null }),
  'no deployments': summaryWith({
    deploymentCount: 0,
    deploymentsPerDay: 0,
    leadTime: null,
    botLeadTime: null,
    changeFailure: { failedDeployments: 0, totalDeployments: 0, rate: null },
  }),
};

function lineFor(headline: string, label: string): string | undefined {
  return headline.split('\n').find((line) => line.startsWith(`• ${label}: `));
}

describe('renderSlackHeadline', () => {
  test('renders the week and the headline metrics as plain text', () => {
    expect(renderSlackHeadline(summaryWith())).toBe(
      [
        'DORA metrics for the week of Mon 2026-11-09 – Sun 2026-11-15 (UTC)',
        '• Deployment frequency: 8 deployments (1.1 per day)',
        '• Lead time for changes: 5.8 hours (mean 13.0 hours)',
        '• Lead time for changes (dependency bots): 1.2 hours (mean 1.5 hours)',
        '• Change failure rate: 0.0% (0 of 8 deployments)',
        '• Time to restore service: No incidents',
      ].join('\n'),
    );
  });

  test.each([
    {
      fixture: 'one incident still open',
      label: 'Time to restore service',
      value: '1 incident still open',
    },
    {
      fixture: 'incidents still open',
      label: 'Time to restore service',
      value: '3 incidents still open',
    },
    {
      fixture: 'an unknown open incident count',
      label: 'Time to restore service',
      value: 'No data',
    },
    {
      fixture: 'a restore time',
      label: 'Time to restore service',
      value: '2.5 hours (mean 4.0 hours)',
    },
    {
      fixture: 'only bot pull requests',
      label: 'Lead time for changes',
      value: 'No data',
    },
    {
      fixture: 'no bot pull requests',
      label: 'Lead time for changes (dependency bots)',
      value: 'No data',
    },
    {
      fixture: 'only bot pull requests',
      label: 'Lead time for changes (dependency bots)',
      value: '1.2 hours (mean 1.5 hours)',
    },
    {
      fixture: 'no bot pull requests',
      label: 'Lead time for changes',
      value: '5.8 hours (mean 13.0 hours)',
    },
    {
      fixture: 'a lead time over 48 hours',
      label: 'Lead time for changes',
      value: '2.5 days (mean 3.0 days)',
    },
  ])('shows $label for a week with $fixture', ({ fixture, label, value }) => {
    expect(lineFor(renderSlackHeadline(FIXTURES[fixture]), label)).toBe(`• ${label}: ${value}`);
  });

  test('shows a week with no deployments', () => {
    expect(renderSlackHeadline(FIXTURES['no deployments'])).toBe(
      [
        'DORA metrics for the week of Mon 2026-11-09 – Sun 2026-11-15 (UTC)',
        '• Deployment frequency: 0 deployments (0.0 per day)',
        '• Lead time for changes: No data',
        '• Lead time for changes (dependency bots): No data',
        '• Change failure rate: No data (no deployments)',
        '• Time to restore service: No incidents',
      ].join('\n'),
    );
  });

  test.each(Object.keys(FIXTURES))(
    'matches the docs page "Week of" table for a week with %s',
    (name) => {
      const week = FIXTURES[name];
      const page = renderDocsPage([week], { generatedAt: new Date('2026-11-24T00:00:00.000Z') });
      const headline = renderSlackHeadline(week);

      for (const label of [
        'Deployment frequency',
        'Lead time for changes',
        'Lead time for changes (dependency bots)',
        'Change failure rate',
        'Time to restore service',
      ]) {
        const tableValue = page
          .split('\n')
          .find((line) => line.startsWith(`| ${label} | `))
          ?.slice(`| ${label} | `.length, -' |'.length);
        expect(tableValue).toBeDefined();
        expect(lineFor(headline, label)).toBe(`• ${label}: ${tableValue}`);
      }
      const pageWeek = page
        .split('\n')
        .find((line) => line.startsWith('## Week of '))
        ?.slice('## Week of '.length);
      expect(headline.split('\n')[0]).toBe(`DORA metrics for the week of ${pageWeek}`);
    },
  );

  test.each(Object.keys(FIXTURES))(
    'contains no Slack control characters for a week with %s',
    (name) => {
      expect(renderSlackHeadline(FIXTURES[name])).not.toMatch(/[<>&@]/);
    },
  );
});
