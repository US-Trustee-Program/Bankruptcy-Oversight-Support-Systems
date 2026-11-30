import { describe, expect, test, vi } from 'vitest';
import { Octokit } from '@octokit/rest';
import { fetchWorkflowRuns } from './fetch-workflow-runs.js';

function mockOctokit(pages: Array<{ workflow_runs: unknown[]; total_count: number }>) {
  const listWorkflowRuns = vi.fn();
  pages.forEach((page) => {
    listWorkflowRuns.mockResolvedValueOnce({ data: page });
  });
  const octokit = {
    rest: {
      actions: {
        listWorkflowRuns,
      },
    },
  } as unknown as Octokit;
  return { octokit, listWorkflowRuns };
}

describe('fetchWorkflowRuns', () => {
  test('excludes runs not on the main branch and runs that are not completed', async () => {
    const { octokit, listWorkflowRuns } = mockOctokit([
      {
        total_count: 3,
        workflow_runs: [
          {
            id: 1,
            conclusion: 'success',
            created_at: '2026-01-05T00:00:00.000Z',
            head_branch: 'main',
            status: 'completed',
          },
          {
            id: 2,
            conclusion: 'success',
            created_at: '2026-01-05T00:00:00.000Z',
            head_branch: 'feature/foo',
            status: 'completed',
          },
          {
            id: 3,
            conclusion: null,
            created_at: '2026-01-05T00:00:00.000Z',
            head_branch: 'main',
            status: 'in_progress',
          },
          {
            id: 4,
            conclusion: 'failure',
            created_at: '2026-01-05T00:00:00.000Z',
            head_branch: 'main',
            status: 'completed',
          },
        ],
      },
    ]);

    const runs = await fetchWorkflowRuns({
      octokit,
      owner: 'US-Trustee-Program',
      repo: 'Bankruptcy-Oversight-Support-Systems',
      workflowFileName: 'continuous-deployment.yml',
      branch: 'main',
      since: new Date('2026-01-01T00:00:00.000Z'),
    });

    expect(runs).toEqual([
      { id: 1, conclusion: 'success', created_at: '2026-01-05T00:00:00.000Z' },
      { id: 4, conclusion: 'failure', created_at: '2026-01-05T00:00:00.000Z' },
    ]);
    expect(listWorkflowRuns).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: 'US-Trustee-Program',
        repo: 'Bankruptcy-Oversight-Support-Systems',
        workflow_id: 'continuous-deployment.yml',
        branch: 'main',
        per_page: 100,
        page: 1,
      }),
    );
  });

  test('throws when since is an invalid Date', async () => {
    const { octokit } = mockOctokit([]);

    await expect(
      fetchWorkflowRuns({
        octokit,
        owner: 'US-Trustee-Program',
        repo: 'Bankruptcy-Oversight-Support-Systems',
        workflowFileName: 'continuous-deployment.yml',
        branch: 'main',
        since: new Date('not-a-date'),
      }),
    ).rejects.toThrow('since must be a valid Date');
  });

  test('paginates through multiple pages and stops once a run is older than since', async () => {
    // total_count is deliberately larger than the sum of runs across the two
    // mocked pages (1 + 2 = 3): without the since-boundary early exit, the
    // outer fetchedCount < totalCount loop would request a third page (for
    // which no mock is queued, failing the test) rather than stopping only
    // because pagination happened to run out.
    const { octokit, listWorkflowRuns } = mockOctokit([
      {
        total_count: 100,
        workflow_runs: [
          {
            id: 1,
            conclusion: 'success',
            created_at: '2026-02-01T00:00:00.000Z',
            head_branch: 'main',
            status: 'completed',
          },
        ],
      },
      {
        total_count: 100,
        workflow_runs: [
          {
            id: 2,
            conclusion: 'success',
            created_at: '2026-01-15T00:00:00.000Z',
            head_branch: 'main',
            status: 'completed',
          },
          {
            id: 3,
            conclusion: 'success',
            created_at: '2025-12-01T00:00:00.000Z',
            head_branch: 'main',
            status: 'completed',
          },
        ],
      },
    ]);

    const runs = await fetchWorkflowRuns({
      octokit,
      owner: 'US-Trustee-Program',
      repo: 'Bankruptcy-Oversight-Support-Systems',
      workflowFileName: 'continuous-deployment.yml',
      branch: 'main',
      since: new Date('2026-01-01T00:00:00.000Z'),
    });

    expect(runs.map((run) => run.id)).toEqual([1, 2]);
    expect(listWorkflowRuns).toHaveBeenCalledTimes(2);
    expect(listWorkflowRuns).toHaveBeenNthCalledWith(1, expect.objectContaining({ page: 1 }));
    expect(listWorkflowRuns).toHaveBeenNthCalledWith(2, expect.objectContaining({ page: 2 }));
  });

  test('returns an empty array when there are no matching runs', async () => {
    const { octokit } = mockOctokit([{ total_count: 0, workflow_runs: [] }]);

    const runs = await fetchWorkflowRuns({
      octokit,
      owner: 'US-Trustee-Program',
      repo: 'Bankruptcy-Oversight-Support-Systems',
      workflowFileName: 'continuous-deployment.yml',
      branch: 'main',
      since: new Date('2026-01-01T00:00:00.000Z'),
    });

    expect(runs).toEqual([]);
  });

  test('includes a run whose created_at exactly equals since', async () => {
    const { octokit } = mockOctokit([
      {
        total_count: 1,
        workflow_runs: [
          {
            id: 1,
            conclusion: 'success',
            created_at: '2026-01-01T00:00:00.000Z',
            head_branch: 'main',
            status: 'completed',
          },
        ],
      },
    ]);

    const runs = await fetchWorkflowRuns({
      octokit,
      owner: 'US-Trustee-Program',
      repo: 'Bankruptcy-Oversight-Support-Systems',
      workflowFileName: 'continuous-deployment.yml',
      branch: 'main',
      since: new Date('2026-01-01T00:00:00.000Z'),
    });

    expect(runs.map((run) => run.id)).toEqual([1]);
  });
  test('keeps the head commit SHA of each run, so a deployment can be matched to its merge commit', async () => {
    const { octokit } = mockOctokit([
      {
        total_count: 1,
        workflow_runs: [
          {
            id: 1,
            conclusion: 'success',
            created_at: '2026-01-05T00:00:00.000Z',
            head_branch: 'main',
            head_sha: 'abc123',
            status: 'completed',
          },
        ],
      },
    ]);

    const runs = await fetchWorkflowRuns({
      octokit,
      owner: 'US-Trustee-Program',
      repo: 'Bankruptcy-Oversight-Support-Systems',
      workflowFileName: 'continuous-deployment.yml',
      branch: 'main',
      since: new Date('2026-01-01T00:00:00.000Z'),
    });

    expect(runs[0].head_sha).toBe('abc123');
  });
});
