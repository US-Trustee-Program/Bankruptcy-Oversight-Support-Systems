import { Octokit } from '@octokit/rest';
import { MergedPullRequest } from '../metrics/change-lead-time.js';

// GraphQL, not one REST request per pull request: the Actions GITHUB_TOKEN allows about 1,000 REST
// requests an hour, fewer than the pull requests merged in a year. No titles or bodies are fetched.
const PULL_REQUESTS_QUERY = `
  query ($owner: String!, $repo: String!, $baseRefName: String!, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      pullRequests(
        states: MERGED
        baseRefName: $baseRefName
        orderBy: { field: UPDATED_AT, direction: DESC }
        first: 100
        after: $cursor
      ) {
        pageInfo { hasNextPage endCursor }
        nodes {
          number
          mergedAt
          updatedAt
          mergeCommit { oid }
          author { login __typename }
          commits(first: 100) {
            pageInfo { hasNextPage endCursor }
            nodes { commit { authoredDate } }
          }
        }
      }
    }
  }
`;

const COMMITS_QUERY = `
  query ($owner: String!, $repo: String!, $number: Int!, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        commits(first: 100, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          nodes { commit { authoredDate } }
        }
      }
    }
  }
`;

type PageInfo = { hasNextPage: boolean; endCursor: string | null };

type CommitsConnection = {
  pageInfo: PageInfo;
  nodes: Array<{ commit: { authoredDate: string } }>;
};

type PullRequestNode = {
  number: number;
  mergedAt: string;
  updatedAt: string;
  mergeCommit: { oid: string } | null;
  author: { login: string; __typename: string } | null;
  commits: CommitsConnection;
};

type PullRequestsResponse = {
  repository: { pullRequests: { pageInfo: PageInfo; nodes: PullRequestNode[] } };
};

type CommitsResponse = {
  repository: { pullRequest: { commits: CommitsConnection } };
};

type FetchMergedPullRequestsParams = {
  octokit: Octokit;
  owner: string;
  repo: string;
  baseBranch: string;
  since: Date;
};

function isBotAuthor(author: PullRequestNode['author']): boolean {
  if (!author) return false;
  return author.__typename === 'Bot' || author.login.endsWith('[bot]');
}

async function fetchAllCommitDates(
  octokit: Octokit,
  owner: string,
  repo: string,
  node: PullRequestNode,
): Promise<string[]> {
  const dates = node.commits.nodes.map((n) => n.commit.authoredDate);
  let pageInfo = node.commits.pageInfo;
  while (pageInfo.hasNextPage) {
    const response = await octokit.graphql<CommitsResponse>(COMMITS_QUERY, {
      owner,
      repo,
      number: node.number,
      cursor: pageInfo.endCursor,
    });
    const page = response.repository.pullRequest.commits;
    dates.push(...page.nodes.map((n) => n.commit.authoredDate));
    pageInfo = page.pageInfo;
  }
  return dates;
}

// Pull requests merged into baseBranch on or after since. Pages newest-updated first and stops
// once a page reaches pull requests last updated before since (updatedAt is never before mergedAt).
export async function fetchMergedPullRequests({
  octokit,
  owner,
  repo,
  baseBranch,
  since,
}: FetchMergedPullRequestsParams): Promise<MergedPullRequest[]> {
  if (Number.isNaN(since.getTime())) {
    throw new Error('fetchMergedPullRequests: since must be a valid Date');
  }
  const sinceMs = since.getTime();

  const pullRequests: MergedPullRequest[] = [];
  // Paging by update time can return a pull request twice if it is updated during the listing.
  const seen = new Set<number>();
  let cursor: string | null = null;
  for (;;) {
    const response: PullRequestsResponse = await octokit.graphql<PullRequestsResponse>(
      PULL_REQUESTS_QUERY,
      { owner, repo, baseRefName: baseBranch, cursor },
    );
    const { pageInfo, nodes } = response.repository.pullRequests;

    for (const node of nodes) {
      if (new Date(node.mergedAt).getTime() < sinceMs || seen.has(node.number)) continue;
      seen.add(node.number);
      pullRequests.push({
        number: node.number,
        isBot: isBotAuthor(node.author),
        mergedAt: node.mergedAt,
        mergeCommitSha: node.mergeCommit?.oid ?? null,
        commitAuthoredDates: await fetchAllCommitDates(octokit, owner, repo, node),
      });
    }

    const oldest = nodes[nodes.length - 1];
    const reachedSince = oldest !== undefined && new Date(oldest.updatedAt).getTime() < sinceMs;
    if (!pageInfo.hasNextPage || reachedSince) break;
    cursor = pageInfo.endCursor;
  }

  return pullRequests;
}
