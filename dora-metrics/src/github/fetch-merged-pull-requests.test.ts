import { describe, expect, test, vi } from 'vitest';
import { Octokit } from '@octokit/rest';
import { fetchMergedPullRequests } from './fetch-merged-pull-requests.js';

type CommitsConnection = {
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  nodes: Array<{ commit: { authoredDate: string } }>;
};

function commits(dates: string[], endCursor: string | null = null): CommitsConnection {
  return {
    pageInfo: { hasNextPage: endCursor !== null, endCursor },
    nodes: dates.map((authoredDate) => ({ commit: { authoredDate } })),
  };
}

function pullRequestNode(
  number: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    number,
    mergedAt: '2026-01-06T10:00:00Z',
    updatedAt: '2026-01-06T10:00:00Z',
    mergeCommit: { oid: `sha-${number}` },
    author: { login: 'a-person', __typename: 'User' },
    commits: commits(['2026-01-06T08:00:00Z']),
    ...overrides,
  };
}

function pullRequestsPage(nodes: unknown[], endCursor: string | null = null) {
  return {
    repository: {
      pullRequests: { pageInfo: { hasNextPage: endCursor !== null, endCursor }, nodes },
    },
  };
}

function mockOctokit(responses: unknown[]) {
  const graphql = vi.fn();
  responses.forEach((response) => graphql.mockResolvedValueOnce(response));
  const octokit = { graphql } as unknown as Octokit;
  return { octokit, graphql };
}

const params = {
  owner: 'US-Trustee-Program',
  repo: 'Bankruptcy-Oversight-Support-Systems',
  baseBranch: 'main',
  since: new Date('2026-01-05T00:00:00.000Z'),
};

describe('fetchMergedPullRequests', () => {
  test('returns each merged pull request with its merge commit, bot flag and commit author dates', async () => {
    const { octokit, graphql } = mockOctokit([
      pullRequestsPage([
        pullRequestNode(7, { commits: commits(['2026-01-06T08:00:00Z', '2026-01-05T09:00:00Z']) }),
      ]),
    ]);

    const pullRequests = await fetchMergedPullRequests({ octokit, ...params });

    expect(pullRequests).toEqual([
      {
        number: 7,
        isBot: false,
        mergedAt: '2026-01-06T10:00:00Z',
        mergeCommitSha: 'sha-7',
        commitAuthoredDates: ['2026-01-06T08:00:00Z', '2026-01-05T09:00:00Z'],
      },
    ]);
    expect(graphql).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        owner: 'US-Trustee-Program',
        repo: 'Bankruptcy-Oversight-Support-Systems',
        baseRefName: 'main',
        cursor: null,
      }),
    );
  });

  test('pages until a page reaches pull requests last updated before since, and drops ones merged before since', async () => {
    const { octokit, graphql } = mockOctokit([
      pullRequestsPage(
        [
          pullRequestNode(3, {
            mergedAt: '2026-01-07T00:00:00Z',
            updatedAt: '2026-01-08T00:00:00Z',
          }),
        ],
        'cursor-1',
      ),
      pullRequestsPage(
        [
          // Updated after since but merged before it: not wanted.
          pullRequestNode(2, {
            mergedAt: '2026-01-04T00:00:00Z',
            updatedAt: '2026-01-06T00:00:00Z',
          }),
          pullRequestNode(1, {
            mergedAt: '2026-01-03T00:00:00Z',
            updatedAt: '2026-01-03T00:00:00Z',
          }),
        ],
        'cursor-2',
      ),
    ]);

    const pullRequests = await fetchMergedPullRequests({ octokit, ...params });

    expect(pullRequests.map((pr) => pr.number)).toEqual([3]);
    expect(graphql).toHaveBeenCalledTimes(2);
    expect(graphql).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({ cursor: 'cursor-1' }),
    );
  });

  test('fetches the remaining commits of a pull request with more than one page of commits', async () => {
    const { octokit, graphql } = mockOctokit([
      pullRequestsPage([
        pullRequestNode(9, { commits: commits(['2026-01-06T08:00:00Z'], 'commits-1') }),
      ]),
      { repository: { pullRequest: { commits: commits(['2026-01-05T01:00:00Z'], 'commits-2') } } },
      { repository: { pullRequest: { commits: commits(['2026-01-05T02:00:00Z']) } } },
    ]);

    const pullRequests = await fetchMergedPullRequests({ octokit, ...params });

    expect(pullRequests[0].commitAuthoredDates).toEqual([
      '2026-01-06T08:00:00Z',
      '2026-01-05T01:00:00Z',
      '2026-01-05T02:00:00Z',
    ]);
    expect(graphql).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ number: 9, cursor: 'commits-1' }),
    );
    expect(graphql).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ number: 9, cursor: 'commits-2' }),
    );
  });

  test('flags bot authors by account type or a [bot] login, and treats a deleted author as a person', async () => {
    const { octokit } = mockOctokit([
      pullRequestsPage([
        pullRequestNode(1, { author: { login: 'renovate', __typename: 'Bot' } }),
        pullRequestNode(2, { author: { login: 'dependabot[bot]', __typename: 'User' } }),
        pullRequestNode(3, { author: { login: 'a-person', __typename: 'User' } }),
        pullRequestNode(4, { author: null }),
      ]),
    ]);

    const pullRequests = await fetchMergedPullRequests({ octokit, ...params });

    expect(pullRequests.map((pr) => [pr.number, pr.isBot])).toEqual([
      [1, true],
      [2, true],
      [3, false],
      [4, false],
    ]);
    expect(pullRequests[0]).not.toHaveProperty('authorLogin');
  });

  test('returns a pull request once when an update moves it onto the next page mid-listing', async () => {
    const { octokit } = mockOctokit([
      pullRequestsPage([pullRequestNode(6), pullRequestNode(5)], 'cursor-1'),
      pullRequestsPage([pullRequestNode(5), pullRequestNode(4)]),
    ]);

    const pullRequests = await fetchMergedPullRequests({ octokit, ...params });

    expect(pullRequests.map((pr) => pr.number)).toEqual([6, 5, 4]);
  });

  test('keeps a pull request merged exactly at since', async () => {
    const { octokit } = mockOctokit([
      pullRequestsPage([
        pullRequestNode(1, {
          mergedAt: '2026-01-05T00:00:00.000Z',
          updatedAt: '2026-01-05T00:00:00.000Z',
        }),
      ]),
    ]);

    const pullRequests = await fetchMergedPullRequests({ octokit, ...params });

    expect(pullRequests.map((pr) => pr.number)).toEqual([1]);
  });

  test('reports no merge commit as null', async () => {
    const { octokit } = mockOctokit([
      pullRequestsPage([pullRequestNode(1, { mergeCommit: null })]),
    ]);

    const [pullRequest] = await fetchMergedPullRequests({ octokit, ...params });

    expect(pullRequest.mergeCommitSha).toBeNull();
  });

  test('returns no pull requests when none were merged', async () => {
    const { octokit } = mockOctokit([pullRequestsPage([])]);

    const pullRequests = await fetchMergedPullRequests({ octokit, ...params });

    expect(pullRequests).toEqual([]);
  });

  test('throws when since is an invalid Date', async () => {
    const { octokit } = mockOctokit([]);

    await expect(
      fetchMergedPullRequests({ octokit, ...params, since: new Date('not a date') }),
    ).rejects.toThrow('since must be a valid Date');
  });
});
