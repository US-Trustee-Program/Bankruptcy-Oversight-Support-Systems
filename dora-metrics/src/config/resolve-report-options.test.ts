import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { resolveReportOptions } from './resolve-report-options.js';

const ENV_KEYS = [
  'DORA_OWNER',
  'DORA_REPO',
  'DORA_WORKFLOW_FILE_NAME',
  'DORA_BRANCH',
  'DORA_START_DATE',
  'DORA_PERIOD_DAYS',
] as const;

describe('resolveReportOptions', () => {
  let originalEnv: Record<string, string | undefined>;

  beforeEach(() => {
    originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
    for (const key of ENV_KEYS) {
      delete process.env[key];
    }
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-08T00:00:00.000Z'));
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (originalEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = originalEnv[key];
      }
    }
    vi.useRealTimers();
  });

  test('uses documented defaults when no env vars are set', () => {
    const options = resolveReportOptions();

    expect(options.owner).toBe('US-Trustee-Program');
    expect(options.repo).toBe('Bankruptcy-Oversight-Support-Systems');
    expect(options.workflowFileName).toBe('continuous-deployment.yml');
    expect(options.branch).toBe('main');
    expect(options.periodDays).toBe(7);
    expect(options.endDate).toEqual(new Date('2026-01-05T00:00:00.000Z'));
    expect(options.startDate).toEqual(new Date('2025-10-06T00:00:00.000Z'));
  });

  test('reads owner, repo, workflowFileName, and branch from env vars when set', () => {
    process.env.DORA_OWNER = 'some-org';
    process.env.DORA_REPO = 'some-repo';
    process.env.DORA_WORKFLOW_FILE_NAME = 'deploy.yml';
    process.env.DORA_BRANCH = 'develop';

    const options = resolveReportOptions();

    expect(options.owner).toBe('some-org');
    expect(options.repo).toBe('some-repo');
    expect(options.workflowFileName).toBe('deploy.yml');
    expect(options.branch).toBe('develop');
  });

  test('treats empty-string env vars as unset and falls back to defaults', () => {
    process.env.DORA_OWNER = '';
    process.env.DORA_REPO = '';
    process.env.DORA_WORKFLOW_FILE_NAME = '';
    process.env.DORA_BRANCH = '';

    const options = resolveReportOptions();

    expect(options.owner).toBe('US-Trustee-Program');
    expect(options.repo).toBe('Bankruptcy-Oversight-Support-Systems');
    expect(options.workflowFileName).toBe('continuous-deployment.yml');
    expect(options.branch).toBe('main');
  });

  test('parses DORA_PERIOD_DAYS from the environment', () => {
    process.env.DORA_PERIOD_DAYS = '14';

    const options = resolveReportOptions();

    expect(options.periodDays).toBe(14);
  });

  test('treats an empty-string DORA_PERIOD_DAYS as unset and falls back to the default', () => {
    process.env.DORA_PERIOD_DAYS = '';

    const options = resolveReportOptions();

    expect(options.periodDays).toBe(7);
  });

  test('reads DORA_START_DATE as a Monday at 00:00 UTC', () => {
    process.env.DORA_START_DATE = '2025-12-01';

    const options = resolveReportOptions();

    expect(options.startDate).toEqual(new Date('2025-12-01T00:00:00.000Z'));
  });

  test('treats an empty-string DORA_START_DATE as unset and falls back to the default lookback', () => {
    process.env.DORA_START_DATE = '';

    const options = resolveReportOptions();

    expect(options.startDate).toEqual(new Date('2025-10-06T00:00:00.000Z'));
  });

  test.each([
    ['not a date', 'not-a-date'],
    ['a timestamp', '2025-12-01T00:00:00.000Z'],
    ['an impossible date', '2025-11-31'],
    ['an unpadded date', '2025-12-1'],
    ['not a Monday', '2025-12-02'],
  ])('throws when DORA_START_DATE is %s', (_, value) => {
    process.env.DORA_START_DATE = value;

    expect(() => resolveReportOptions()).toThrow(
      `Invalid DORA_START_DATE: ${value} (must be a Monday written YYYY-MM-DD)`,
    );
  });

  test('accepts a DORA_START_DATE exactly two weeks before the report end', () => {
    process.env.DORA_START_DATE = '2025-12-22';

    const options = resolveReportOptions();

    expect(options.startDate).toEqual(new Date('2025-12-22T00:00:00.000Z'));
  });

  // A report needs at least one week that has had a week to settle by the time it runs.
  test.each(['2025-12-29', '2026-01-05', '2026-01-12'])(
    'throws naming the report end when DORA_START_DATE %s is less than two weeks before it',
    (value) => {
      process.env.DORA_START_DATE = value;

      expect(() => resolveReportOptions()).toThrow(
        `DORA_START_DATE ${value} must be at least two weeks before the report end 2026-01-05T00:00:00.000Z (most recent Monday 00:00 UTC)`,
      );
    },
  );

  describe('default window snaps to complete calendar weeks', () => {
    test('on a Wednesday, ends at the most recent Monday 00:00 UTC and starts 13 weeks earlier', () => {
      vi.setSystemTime(new Date('2026-11-11T15:30:00.000Z'));

      const options = resolveReportOptions();

      expect(options.endDate).toEqual(new Date('2026-11-09T00:00:00.000Z'));
      expect(options.startDate).toEqual(new Date('2026-08-10T00:00:00.000Z'));
    });

    test('ends at the current instant when it is exactly Monday 00:00 UTC', () => {
      vi.setSystemTime(new Date('2026-11-09T00:00:00.000Z'));

      const options = resolveReportOptions();

      expect(options.endDate).toEqual(new Date('2026-11-09T00:00:00.000Z'));
    });

    test('ends at a Monday in the previous month and year when the week spans New Year', () => {
      vi.setSystemTime(new Date('2026-01-01T12:00:00.000Z'));

      const options = resolveReportOptions();

      expect(options.endDate).toEqual(new Date('2025-12-29T00:00:00.000Z'));
    });

    test('ends at the previous Monday on the last millisecond of Sunday', () => {
      vi.setSystemTime(new Date('2026-11-15T23:59:59.999Z'));

      const options = resolveReportOptions();

      expect(options.endDate).toEqual(new Date('2026-11-09T00:00:00.000Z'));
    });

    test('still snaps endDate when DORA_START_DATE overrides the start', () => {
      vi.setSystemTime(new Date('2026-11-11T15:30:00.000Z'));
      process.env.DORA_START_DATE = '2026-06-01';

      const options = resolveReportOptions();

      expect(options.startDate).toEqual(new Date('2026-06-01T00:00:00.000Z'));
      expect(options.endDate).toEqual(new Date('2026-11-09T00:00:00.000Z'));
    });
  });
});
