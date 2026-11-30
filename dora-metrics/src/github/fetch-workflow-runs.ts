import { Octokit } from '@octokit/rest';
import { WorkflowRun } from '../metrics/deployment-frequency.js';

const PER_PAGE = 100;

export type FetchWorkflowRunsParams = {
  octokit: Octokit;
  owner: string;
  repo: string;
  workflowFileName: string;
  branch: string;
  since: Date;
};

export async function fetchWorkflowRuns({
  octokit,
  owner,
  repo,
  workflowFileName,
  branch,
  since,
}: FetchWorkflowRunsParams): Promise<WorkflowRun[]> {
  if (Number.isNaN(since.getTime())) {
    throw new Error('fetchWorkflowRuns: since must be a valid Date');
  }

  const runs: WorkflowRun[] = [];
  let page = 1;
  let fetchedCount = 0;
  let totalCount = Infinity;
  let oldestCreatedAt: string | undefined;

  while (fetchedCount < totalCount) {
    const response = await octokit.rest.actions.listWorkflowRuns({
      owner,
      repo,
      workflow_id: workflowFileName,
      branch,
      per_page: PER_PAGE,
      page,
    });

    const { workflow_runs, total_count } = response.data;
    totalCount = total_count;

    if (workflow_runs.length === 0) {
      break;
    }

    let hitSinceBoundary = false;
    for (const run of workflow_runs) {
      oldestCreatedAt = run.created_at;
      if (new Date(run.created_at) < since) {
        hitSinceBoundary = true;
        break;
      }
      if (run.head_branch === branch && run.status === 'completed') {
        runs.push({
          id: run.id,
          conclusion: run.conclusion,
          created_at: run.created_at,
          head_sha: run.head_sha,
        });
      }
    }

    fetchedCount += workflow_runs.length;
    if (hitSinceBoundary) {
      return runs;
    }

    page += 1;
  }

  // GitHub deletes old workflow runs, so a listing can end after since. Weeks before the oldest run
  // would then look like weeks with no deployments, and the long-term trend would keep them.
  if (oldestCreatedAt === undefined || new Date(oldestCreatedAt) > since) {
    throw new Error(
      `fetchWorkflowRuns: no ${workflowFileName} runs reach back to ${since.toISOString()}; ` +
        `the oldest run available is ${oldestCreatedAt ?? 'none'}. Use a later start date.`,
    );
  }

  return runs;
}
