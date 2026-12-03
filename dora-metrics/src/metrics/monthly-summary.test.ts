import { describe, expect, test } from 'vitest';
import type { HistoryWeek } from './history.js';
import { summarizeMonths } from './monthly-summary.js';
import type { WeeklySummary } from './weekly-summary.js';

function week(start: string, overrides: Partial<WeeklySummary> = {}): HistoryWeek {
  const periodStart = new Date(`${start}T00:00:00.000Z`);
  return {
    periodStart,
    summary: {
      periodStart,
      periodEnd: new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000),
      deploymentCount: 10,
      deploymentsPerDay: 1.43,
      leadTime: { medianHours: 4, meanHours: 5 },
      botLeadTime: { medianHours: 1, meanHours: 1 },
      changeFailure: { failedDeployments: 1, totalDeployments: 10, rate: 0.1 },
      restoreTime: { medianHours: 20, meanHours: 20 },
      openIncidents: 0,
      ...overrides,
    },
  };
}

describe('summarizeMonths', () => {
  test('puts each week in the month its Monday falls in', () => {
    // Mon 2026-09-28 runs into October but counts in September.
    const months = summarizeMonths([
      week('2026-09-21', { deploymentCount: 2 }),
      week('2026-09-28', { deploymentCount: 4 }),
      week('2026-10-05', { deploymentCount: 9 }),
    ]);

    expect(months).toMatchObject([
      { month: '2026-09', deploymentsPerWeek: 3 },
      { month: '2026-10', deploymentsPerWeek: 9 },
    ]);
  });

  test('averages deployments per week and computes the change failure rate from the month totals', () => {
    const months = summarizeMonths([
      week('2026-10-05', {
        deploymentCount: 4,
        changeFailure: { failedDeployments: 1, totalDeployments: 4, rate: 0.25 },
      }),
      week('2026-10-12', {
        deploymentCount: 16,
        changeFailure: { failedDeployments: 0, totalDeployments: 16, rate: 0 },
      }),
    ]);

    expect(months[0].deploymentsPerWeek).toBe(10);
    // 1 of 20, not the mean of 25% and 0%.
    expect(months[0].changeFailureRate).toBe(0.05);
  });

  test("takes the median of the weeks' medians for lead time and time to restore", () => {
    const months = summarizeMonths([
      week('2026-10-05', { leadTime: { medianHours: 1, meanHours: 1 } }),
      week('2026-10-12', { leadTime: { medianHours: 9, meanHours: 9 } }),
      week('2026-10-19', {
        leadTime: { medianHours: 2, meanHours: 2 },
        restoreTime: { medianHours: 50, meanHours: 50 },
      }),
    ]);

    expect(months[0].leadTimeHours).toBe(2);
    expect(months[0].restoreTimeHours).toBe(20);
  });

  test('uses only the weeks with data, so a week with nothing measured never counts as 0', () => {
    const months = summarizeMonths([
      week('2026-10-05', { deploymentCount: 12, leadTime: null, restoreTime: null }),
      { periodStart: new Date('2026-10-12T00:00:00.000Z'), summary: null },
      week('2026-10-19', { deploymentCount: 6, leadTime: { medianHours: 3, meanHours: 3 } }),
    ]);

    expect(months[0]).toEqual({
      month: '2026-10',
      deploymentsPerWeek: 9,
      leadTimeHours: 3,
      changeFailureRate: 0.1,
      restoreTimeHours: 20,
    });
  });

  test('reports no data for a month without any measured week, and keeps it in its place', () => {
    const months = summarizeMonths([
      week('2026-09-28'),
      { periodStart: new Date('2026-10-05T00:00:00.000Z'), summary: null },
      { periodStart: new Date('2026-10-26T00:00:00.000Z'), summary: null },
      week('2026-11-02', {
        changeFailure: { failedDeployments: 0, totalDeployments: 0, rate: null },
        deploymentCount: 0,
        leadTime: null,
        restoreTime: null,
      }),
    ]);

    expect(months.map((month) => month.month)).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(months[1]).toEqual({
      month: '2026-10',
      deploymentsPerWeek: null,
      leadTimeHours: null,
      changeFailureRate: null,
      restoreTimeHours: null,
    });
    expect(months[2]).toMatchObject({ deploymentsPerWeek: 0, changeFailureRate: null });
  });

  test('returns no months for no weeks', () => {
    expect(summarizeMonths([])).toEqual([]);
  });
});
