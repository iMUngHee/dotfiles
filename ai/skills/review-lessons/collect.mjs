// Prints the review feedback on the user's latest pull requests in this repository as one JSON
// document. Any failure exits 1 with nothing on stdout, because a missing page would read as
// "no feedback".
import { execFileSync } from "node:child_process";

const PULL_REQUESTS = 40;
const PAGE_SIZE = 50;
const AUTHOR = "author{login __typename}";

const connection = (name, fields) => (after = "") =>
  `${name}(first:${PAGE_SIZE}${after}){nodes{${fields}} pageInfo{hasNextPage endCursor}}`;
const replies = connection("comments", `${AUTHOR} path body`);
const threads = connection("reviewThreads", `id isResolved ${replies()}`);
const reviews = connection("reviews", `${AUTHOR} body state`);
const conversation = connection("comments", `${AUTHOR} body`);

const gh = (...args) => JSON.parse(execFileSync("gh", args, {
  encoding: "utf8",
  maxBuffer: 256 * 1024 * 1024,
  stdio: ["ignore", "pipe", "inherit"],
}));

function collect() {
  const { url, owner, name } = gh("repo", "view", "--json", "url,owner,name");
  const host = new URL(url).host;
  const repository = `${host}/${owner.login}/${name}`;
  const numbers = gh("pr", "list", "--repo", repository, "--author", "@me", "--state", "all",
    "--limit", String(PULL_REQUESTS), "--json", "number").map((pr) => pr.number);
  if (numbers.length === 0) return { repository, pullRequests: [] };

  // Without --hostname, `gh api` asks github.com even for a repository on another host.
  const graphql = (query, variables) => gh("api", "--hostname", host, "graphql", "-f", `query=${query}`,
    ...Object.entries(variables).flatMap(([key, value]) => ["-f", `${key}=${value}`])).data;

  // Every node of a connection, given its first page.
  function all(type, id, query, page) {
    const nodes = [...page.nodes];
    while (page.pageInfo.hasNextPage) {
      const { node } = graphql(`query($id:ID!,$after:String!){node(id:$id){... on ${type}{${query(",after:$after")}}}}`,
        { id, after: page.pageInfo.endCursor });
      [page] = Object.values(node);
      nodes.push(...page.nodes);
    }
    return nodes;
  }

  const pulls = numbers.map((number) => `p${number}:pullRequest(number:${number}){id number title createdAt ${threads()} ${reviews()} ${conversation()}}`);
  const data = graphql(`query($owner:String!,$name:String!){viewer{login} repository(owner:$owner,name:$name){${pulls.join(" ")}}}`,
    { owner: owner.login, name });
  return {
    repository,
    me: data.viewer.login,
    pullRequests: Object.values(data.repository).map(({ id, number, title, createdAt, ...pr }) => ({
      number,
      title,
      createdAt,
      reviewThreads: all("PullRequest", id, threads, pr.reviewThreads).map((thread) => ({
        isResolved: thread.isResolved,
        comments: all("PullRequestReviewThread", thread.id, replies, thread.comments),
      })),
      reviews: all("PullRequest", id, reviews, pr.reviews),
      comments: all("PullRequest", id, conversation, pr.comments),
    })),
  };
}

try {
  process.stdout.write(`${JSON.stringify(collect(), null, 1)}\n`);
} catch (error) {
  console.error(`review-lessons: nothing collected: ${error.message.split("\n")[0].slice(0, 200)}`);
  process.exitCode = 1;
}
