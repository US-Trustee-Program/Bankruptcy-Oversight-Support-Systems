import { describe, expect, test } from 'vitest';
import { computeChangeLeadTime, MergedPullRequest } from './change-lead-time.js';
import { WorkflowRun } from './deployment-frequency.js';

// Monday 2026-01-05 through Monday 2026-01-19: two calendar weeks.
const startDate = new Date('2026-01-05T00:00:00.000Z');
const endDate = new Date('2026-01-19T00:00:00.000Z');
const options = { startDate, periodDays: 7, endDate };

function pullRequest(overrides: Partial<MergedPullRequest> = {}): MergedPullRequest {
  return {
    number: 1,
    authorLogin: 'a-person',
    isBot: false,
    mergedAt: '2026-01-06T10:00:00.000Z',
    mergeCommitSha: 'sha-1',
    commitAuthoredDates: ['2026-01-06T08:00:00.000Z'],
    ...overrides,
  };
}

function run(overrides: Partial<WorkflowRun> = {}): WorkflowRun {
  return {
    id: 1,
    conclusion: 'success',
    created_at: '2026-01-06T10:01:00.000Z',
    head_sha: 'sha-1',
    ...overrides,
  };
}

describe('computeChangeLeadTime', () => {
  test('measures from the earliest commit author date to the deployment of the merge commit', () => {
    const pr = pullRequest({
      commitAuthoredDates: [
        '2026-01-06T04:00:00.000Z',
        '2026-01-05T22:00:00.000Z',
        '2026-01-06T09:00:00.000Z',
      ],
    });
    const runs = [run({ created_at: '2026-01-06T10:00:00.000Z' })];

    const { perPullRequest } = computeChangeLeadTime([pr], runs, options);

    expect(perPullRequest).toEqual([
      {
        pullRequestNumber: 1,
        authorLogin: 'a-person',
        isBot: false,
        firstCommitAt: '2026-01-05T22:00:00.000Z',
        mergedAt: '2026-01-06T10:00:00.000Z',
        deployedAt: '2026-01-06T10:00:00.000Z',
        leadTimeHours: 12,
      },
    ]);
  });

  test('uses the run for the merge commit even when another successful run started after the merge first', () => {
    const pr = pullRequest({ mergeCommitSha: 'sha-1', mergedAt: '2026-01-06T10:00:00.000Z' });
    const runs = [
      run({ id: 2, head_sha: 'sha-1', created_at: '2026-01-06T12:00:00.000Z' }),
      run({ id: 1, head_sha: 'sha-other', created_at: '2026-01-06T10:30:00.000Z' }),
    ];

    const { perPullRequest } = computeChangeLeadTime([pr], runs, options);

    expect(perPullRequest[0].deployedAt).toBe('2026-01-06T12:00:00.000Z');
  });

  test('counts a pull request whose own deployment failed at the next successful run after its merge', () => {
    const pr = pullRequest({ mergeCommitSha: 'sha-1', mergedAt: '2026-01-06T10:00:00.000Z' });
    const runs = [
      run({ id: 3, head_sha: 'sha-3', created_at: '2026-01-07T09:00:00.000Z' }),
      run({ id: 2, head_sha: 'sha-2', created_at: '2026-01-06T15:00:00.000Z' }),
      run({
        id: 1,
        head_sha: 'sha-1',
        conclusion: 'failure',
        created_at: '2026-01-06T10:01:00.000Z',
      }),
      run({ id: 0, head_sha: 'sha-0', created_at: '2026-01-06T09:00:00.000Z' }),
    ];

    const { perPullRequest } = computeChangeLeadTime([pr], runs, options);

    expect(perPullRequest[0].deployedAt).toBe('2026-01-06T15:00:00.000Z');
  });

  test('leaves out a pull request with no successful deployment after its merge', () => {
    const pr = pullRequest({ mergedAt: '2026-01-10T10:00:00.000Z', mergeCommitSha: 'sha-9' });
    const runs = [
      run({ head_sha: 'sha-9', conclusion: 'cancelled', created_at: '2026-01-10T10:01:00.000Z' }),
      run({ id: 2, head_sha: 'sha-1', created_at: '2026-01-06T10:01:00.000Z' }),
    ];

    const { perPullRequest } = computeChangeLeadTime([pr], runs, options);

    expect(perPullRequest).toEqual([]);
  });

  test('reports people and bots in separate columns of the same week', () => {
    const prs = [
      pullRequest({ number: 1, mergeCommitSha: 'sha-1' }),
      pullRequest({
        number: 2,
        authorLogin: 'renovate',
        isBot: true,
        mergeCommitSha: 'sha-2',
        commitAuthoredDates: ['2026-01-06T09:00:00.000Z'],
      }),
    ];
    const runs = [
      run({ id: 1, head_sha: 'sha-1', created_at: '2026-01-06T12:00:00.000Z' }),
      run({ id: 2, head_sha: 'sha-2', created_at: '2026-01-06T10:00:00.000Z' }),
    ];

    const { byPeriod } = computeChangeLeadTime(prs, runs, options);

    expect(byPeriod[0]).toEqual({
      periodStart: '2026-01-05T00:00:00.000Z',
      periodEnd: '2026-01-12T00:00:00.000Z',
      peopleCount: 1,
      peopleMeanLeadTimeHours: 4,
      peopleMedianLeadTimeHours: 4,
      botCount: 1,
      botMeanLeadTimeHours: 1,
      botMedianLeadTimeHours: 1,
    });
  });

  test('reports zero people for a week with only bot pull requests', () => {
    const pr = pullRequest({ isBot: true, authorLogin: 'renovate' });

    const { byPeriod } = computeChangeLeadTime([pr], [run()], options);

    expect(byPeriod[0]).toMatchObject({
      peopleCount: 0,
      peopleMeanLeadTimeHours: 0,
      peopleMedianLeadTimeHours: 0,
      botCount: 1,
    });
    expect(byPeriod[1]).toMatchObject({ peopleCount: 0, botCount: 0 });
  });

  test('counts a pull request in the week it deployed, not the week it merged', () => {
    const pr = pullRequest({
      mergedAt: '2026-01-11T23:00:00.000Z',
      commitAuthoredDates: ['2026-01-11T20:00:00.000Z'],
    });
    const runs = [run({ created_at: '2026-01-12T01:00:00.000Z' })];

    const { byPeriod } = computeChangeLeadTime([pr], runs, options);

    expect(byPeriod.map((bucket) => bucket.peopleCount)).toEqual([0, 1]);
    expect(byPeriod[1].peopleMedianLeadTimeHours).toBe(5);
  });

  test('leaves out pull requests deployed before the start or on or after the end', () => {
    const prs = [
      pullRequest({ number: 1, mergedAt: '2026-01-04T10:00:00.000Z', mergeCommitSha: 'sha-1' }),
      pullRequest({ number: 2, mergedAt: '2026-01-18T23:00:00.000Z', mergeCommitSha: 'sha-2' }),
      pullRequest({ number: 3, mergedAt: '2026-01-04T23:00:00.000Z', mergeCommitSha: 'sha-3' }),
    ];
    const runs = [
      run({ id: 1, head_sha: 'sha-1', created_at: '2026-01-04T10:01:00.000Z' }),
      run({ id: 2, head_sha: 'sha-2', created_at: '2026-01-19T00:00:00.000Z' }),
      run({ id: 3, head_sha: 'sha-3', created_at: '2026-01-05T00:30:00.000Z' }),
    ];

    const { perPullRequest } = computeChangeLeadTime(prs, runs, options);

    expect(perPullRequest.map((pr) => pr.pullRequestNumber)).toEqual([3]);
  });
  test('falls back to the next successful run when the merge commit is unknown', () => {
    const pr = pullRequest({ mergeCommitSha: null, mergedAt: '2026-01-06T10:00:00.000Z' });
    const runs = [
      run({ id: 2, head_sha: 'sha-2', created_at: '2026-01-06T13:00:00.000Z' }),
      run({ id: 1, head_sha: 'sha-1', created_at: '2026-01-06T09:00:00.000Z' }),
    ];

    const { perPullRequest } = computeChangeLeadTime([pr], runs, options);

    expect(perPullRequest[0].deployedAt).toBe('2026-01-06T13:00:00.000Z');
  });

  test('leaves out a pull request with no commit dates', () => {
    const pr = pullRequest({ commitAuthoredDates: [] });

    const { perPullRequest } = computeChangeLeadTime([pr], [run()], options);

    expect(perPullRequest).toEqual([]);
  });

  test("reports a week's mean and median lead time separately", () => {
    // Lead times of 1, 2 and 9 hours: mean 4, median 2.
    const prs = [1, 2, 9].map((hours, i) =>
      pullRequest({
        number: i + 1,
        mergeCommitSha: `sha-${i + 1}`,
        commitAuthoredDates: [new Date(Date.UTC(2026, 0, 6, 12 - hours)).toISOString()],
      }),
    );
    const runs = prs.map((pr, i) =>
      run({ id: i + 1, head_sha: pr.mergeCommitSha!, created_at: '2026-01-06T12:00:00.000Z' }),
    );

    const { byPeriod } = computeChangeLeadTime(prs, runs, options);

    expect(byPeriod[0]).toMatchObject({
      peopleCount: 3,
      peopleMeanLeadTimeHours: 4,
      peopleMedianLeadTimeHours: 2,
    });
  });
});
