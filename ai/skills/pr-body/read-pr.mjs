// Reads a pull request from the GitHub REST API on stdin, saves its raw body and prints the base
// it targets. Exits 1 when the response is for another PR (then nothing is saved) or when this
// checkout is not at the PR's head (body and base still serve a preview).
// Usage: node read-pr.mjs <PR URL> <local HEAD sha> <body file> < pr.json
import { readFileSync, writeFileSync } from "node:fs";

const [url, localHead, bodyFile] = process.argv.slice(2);

// GitHub ignores case in host, owner and repository names.
function identity(pullUrl) {
  const { host, pathname } = new URL(pullUrl);
  const [, owner, repo, , number] = pathname.split("/");
  return `${host}/${owner}/${repo}#${number}`.toLowerCase();
}

function refuse(reason) {
  console.error(`pr-body: ${reason}`);
  process.exitCode = 1;
}

const pr = JSON.parse(readFileSync(0, "utf8"));
if (identity(pr.html_url) !== identity(url)) {
  refuse(`the response is for ${pr.html_url}, not for ${url}`);
} else {
  writeFileSync(bodyFile, pr.body ?? "");
  console.log(JSON.stringify({ body: bodyFile, base: pr.base.ref, repository: pr.base.repo.html_url }));
  if (pr.head.sha !== localHead) refuse(`this checkout is at ${localHead}, but the PR's head (${pr.head.label}) is ${pr.head.sha}`);
}
