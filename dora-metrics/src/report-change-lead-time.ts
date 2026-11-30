import { Octokit } from '@octokit/rest';
import { fetchWorkflowRuns } from './github/fetch-workflow-runs.js';
import { fetchMergedPullRequests } from './github/fetch-merged-pull-requests.js';
import { computeChangeLeadTime } from './metrics/change-lead-time.js';
import { writeCsv } from './output/write-csv.js';
import { resolveReportOptions } from './config/resolve-report-options.js';
import { median } from './metrics/stats.js';
import { MS_PER_DAY } from './metrics/period-window.js';

const DETAIL_OUTPUT_PATH = 'data/change-lead-time-detail.csv';
const BY_PERIOD_OUTPUT_PATH = 'data/change-lead-time-by-period.csv';
// A pull request merged shortly before the report start can deploy inside it.
const MERGE_LOOKBACK_DAYS = 7;

async function main(): Promise<void> {
  const { owner, repo, workflowFileName, branch, startDate, periodDays, endDate } =
    resolveReportOptions();

  const octokit = new Octokit({ auth: process.env.GITHUB_TOKEN });
  const mergedSince = new Date(startDate.getTime() - MERGE_LOOKBACK_DAYS * MS_PER_DAY);

  const [runs, pullRequests] = await Promise.all([
    fetchWorkflowRuns({ octokit, owner, repo, workflowFileName, branch, since: mergedSince }),
    fetchMergedPullRequests({ octokit, owner, repo, baseBranch: branch, since: mergedSince }),
  ]);

  const { perPullRequest, byPeriod } = computeChangeLeadTime(pullRequests, runs, {
    startDate,
    periodDays,
    endDate,
  });

  await writeCsv(
    perPullRequest.map((pr) => ({
      ...pr,
      authorLogin: pr.authorLogin ?? '',
      isBot: String(pr.isBot),
      leadTimeHours: pr.leadTimeHours.toFixed(2),
    })),
    DETAIL_OUTPUT_PATH,
    [
      'pullRequestNumber',
      'authorLogin',
      'isBot',
      'firstCommitAt',
      'mergedAt',
      'deployedAt',
      'leadTimeHours',
    ],
  );
  await writeCsv(
    byPeriod.map((bucket) => ({
      ...bucket,
      peopleMeanLeadTimeHours: bucket.peopleMeanLeadTimeHours.toFixed(2),
      peopleMedianLeadTimeHours: bucket.peopleMedianLeadTimeHours.toFixed(2),
      botMeanLeadTimeHours: bucket.botMeanLeadTimeHours.toFixed(2),
      botMedianLeadTimeHours: bucket.botMedianLeadTimeHours.toFixed(2),
    })),
    BY_PERIOD_OUTPUT_PATH,
    [
      'periodStart',
      'periodEnd',
      'peopleCount',
      'peopleMeanLeadTimeHours',
      'peopleMedianLeadTimeHours',
      'botCount',
      'botMeanLeadTimeHours',
      'botMedianLeadTimeHours',
    ],
  );

  const people = perPullRequest.filter((pr) => !pr.isBot).map((pr) => pr.leadTimeHours);
  const bots = perPullRequest.filter((pr) => pr.isBot).map((pr) => pr.leadTimeHours);
  console.log(
    `Change Lead Time: ${people.length} people's and ${bots.length} bot pull request(s) deployed across ${byPeriod.length} period(s) (median ${median(people).toFixed(2)} h people, ${median(bots).toFixed(2)} h bots). Wrote ${DETAIL_OUTPUT_PATH} and ${BY_PERIOD_OUTPUT_PATH}`,
  );
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
