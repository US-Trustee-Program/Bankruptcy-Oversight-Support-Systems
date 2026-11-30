import { WorkflowRun } from './deployment-frequency.js';
import { resolvePeriodWindows } from './period-window.js';
import { mean, median, MS_PER_HOUR } from './stats.js';

export type MergedPullRequest = {
  number: number;
  authorLogin: string | null;
  isBot: boolean;
  mergedAt: string;
  mergeCommitSha: string | null;
  commitAuthoredDates: string[];
};

type PullRequestLeadTime = {
  pullRequestNumber: number;
  authorLogin: string | null;
  isBot: boolean;
  firstCommitAt: string;
  mergedAt: string;
  deployedAt: string;
  leadTimeHours: number;
};

type ChangeLeadTimeBucket = {
  periodStart: string;
  periodEnd: string;
  peopleCount: number;
  peopleMeanLeadTimeHours: number;
  peopleMedianLeadTimeHours: number;
  botCount: number;
  botMeanLeadTimeHours: number;
  botMedianLeadTimeHours: number;
};

type ComputeChangeLeadTimeOptions = {
  startDate: Date;
  periodDays: number;
  endDate?: Date;
};

type ComputeChangeLeadTimeResult = {
  perPullRequest: PullRequestLeadTime[];
  byPeriod: ChangeLeadTimeBucket[];
};

// DORA change lead time, measured to the dev deployment: earliest commit author date of each pull
// request merged into main, to the successful Continuous Deployment run for its merge commit (or
// the first successful run after the merge when that one failed or never ran).
export function computeChangeLeadTime(
  pullRequests: MergedPullRequest[],
  runs: WorkflowRun[],
  options: ComputeChangeLeadTimeOptions,
): ComputeChangeLeadTimeResult {
  const { startDate, endDate, windows } = resolvePeriodWindows(
    options.startDate,
    options.periodDays,
    options.endDate,
  );

  const successfulRuns = runs
    .filter((run) => run.conclusion === 'success')
    .map((run) => ({ headSha: run.head_sha, createdAtMs: new Date(run.created_at).getTime() }))
    .sort((a, b) => a.createdAtMs - b.createdAtMs);

  const perPullRequest: PullRequestLeadTime[] = [];
  for (const pr of pullRequests) {
    if (pr.commitAuthoredDates.length === 0) continue;
    const mergedAtMs = new Date(pr.mergedAt).getTime();
    const deployedAtMs =
      successfulRuns.find((run) => pr.mergeCommitSha && run.headSha === pr.mergeCommitSha)
        ?.createdAtMs ?? successfulRuns.find((run) => run.createdAtMs > mergedAtMs)?.createdAtMs;
    if (deployedAtMs === undefined) continue;
    if (deployedAtMs < startDate.getTime() || deployedAtMs >= endDate.getTime()) continue;

    const firstCommitAtMs = Math.min(...pr.commitAuthoredDates.map((d) => new Date(d).getTime()));
    perPullRequest.push({
      pullRequestNumber: pr.number,
      authorLogin: pr.authorLogin,
      isBot: pr.isBot,
      firstCommitAt: new Date(firstCommitAtMs).toISOString(),
      mergedAt: pr.mergedAt,
      deployedAt: new Date(deployedAtMs).toISOString(),
      leadTimeHours: (deployedAtMs - firstCommitAtMs) / MS_PER_HOUR,
    });
  }

  const byPeriod = windows.map(({ startMs, endMs, periodStart, periodEnd }) => {
    const inWeek = perPullRequest.filter((pr) => {
      const t = new Date(pr.deployedAt).getTime();
      return t >= startMs && t < endMs;
    });
    const people = inWeek.filter((pr) => !pr.isBot).map((pr) => pr.leadTimeHours);
    const bots = inWeek.filter((pr) => pr.isBot).map((pr) => pr.leadTimeHours);
    return {
      periodStart,
      periodEnd,
      peopleCount: people.length,
      peopleMeanLeadTimeHours: mean(people),
      peopleMedianLeadTimeHours: median(people),
      botCount: bots.length,
      botMeanLeadTimeHours: mean(bots),
      botMedianLeadTimeHours: median(bots),
    };
  });

  return { perPullRequest, byPeriod };
}
