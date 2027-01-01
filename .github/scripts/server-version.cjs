// Decide the server version for PR review and serialized production delivery.
// Git owns the version history. GitHub owns PR labels and the unpublished draft.
const { execFileSync } = require("node:child_process");

const levels = {
  none: "No server version change",
  patch: "Compatible fix or improvement",
  minor: "New compatible functionality",
  major: "Breaking change to a supported public contract",
};
const serverTag = /^v\d+\.\d+\.\d+$/;
const draftMarker = "<!-- swartz-server-release -->";

/** Run only fixed tools and pass Git data as arguments, never as shell input. */
function run(tool, ...args) {
  return execFileSync(tool, args, { encoding: "utf8" }).trim();
}

/** Ignore ordinary issue labels. Missing, conflicting and unknown decisions all need review. */
function decision(labels) {
  const selected = labels.filter((name) => name.startsWith("version:"));
  const level = selected[0]?.slice("version:".length);
  if (selected.length !== 1 || !Object.hasOwn(levels, level)) {
    throw new Error(
      "Select exactly one label: version:none, version:patch, version:minor or version:major. " +
        "Found " +
        (selected.join(", ") || "none") +
        ".",
    );
  }
  return level;
}

/** One deployment spends at most one version, including superseded pushes. */
function nextVersion(previous, decisions) {
  const level = Object.keys(levels)
    .reverse()
    .find((key) => decisions.includes(key));
  if (!level || level === "none") return previous;
  return (
    "v" + run("npx", "--yes", "semver@7.8.6", "-i", level, previous.slice(1))
  );
}

/** Only consider stable server tags reachable from this main revision. */
function versions(ref) {
  const tags = run(
    "git",
    "tag",
    "--merged",
    ref,
    "--sort=-version:refname",
    "--list",
    "v*",
  )
    .split("\n")
    .filter((tag) => serverTag.test(tag));
  if (!tags.length) throw new Error("No server version baseline on main.");
  return tags;
}

/** Read the current PR rather than trusting a stale label event on a rerun. */
async function preview({ github, context, core }) {
  const number = context.payload.pull_request.number;
  const { data: pr } = await github.rest.pulls.get({
    ...context.repo,
    pull_number: number,
  });
  const level = decision(pr.labels.map((label) => label.name));
  const previous = versions("origin/main")[0];
  const next = nextVersion(previous, [level]);
  const summary =
    previous + " → " + next + " (" + level + ") — " + levels[level];
  core.notice(summary);
  core.setOutput("summary", summary);
  await core.summary
    .addHeading("Server version for PR #" + number)
    .addRaw(summary, true)
    .addRaw(
      "\nReview this label against the PR scope. Production uses the highest impact across pending PRs.",
    )
    .write();
}

/** Freeze the decision at merge time. Editing a closed PR must not rewrite a delivery. */
async function mergedDecision(github, repo, number) {
  const labels = new Set();
  for await (const { data } of github.paginate.iterator(
    github.rest.issues.listEvents,
    {
      ...repo,
      issue_number: number,
      per_page: 100,
    },
  )) {
    for (const event of data) {
      if (event.event === "labeled") labels.add(event.label.name);
      if (event.event === "unlabeled") labels.delete(event.label.name);
      if (event.event === "merged") return decision([...labels]);
    }
  }
  throw new Error("Cannot find the merge decision for PR #" + number);
}

/** Resolve once inside the production lock. Rebased PRs can span multiple commits. */
async function plan({ github, context, core }) {
  const repo = context.repo;
  const { data: head } = await github.rest.git.getRef({
    ...repo,
    ref: "heads/main",
  });
  if (head.object.sha !== context.sha) {
    core.info("Superseded by " + head.object.sha);
    return;
  }
  const previous = versions(context.sha)[0];
  const log = run(
    "git",
    "rev-list",
    "--first-parent",
    previous + ".." + context.sha,
  );
  const commits = log ? log.split("\n") : [];
  const decisions = [];
  for (const commit of commits) {
    const pulls = await github.paginate(
      github.rest.repos.listPullRequestsAssociatedWithCommit,
      {
        ...repo,
        commit_sha: commit,
        per_page: 100,
      },
    );
    const merged = pulls.find(
      (pr) =>
        pr.base.ref === "main" &&
        pr.merged_at &&
        pr.merge_commit_sha === commit,
    );
    // Inner commits of a rebased PR have no separate version decision.
    if (!merged) {
      if (commit === context.sha)
        throw new Error("No merged PR for main HEAD " + commit);
      continue;
    }
    const level = await mergedDecision(github, repo, merged.number);
    core.info("PR #" + merged.number + ": " + level);
    decisions.push(level);
  }
  const tag = nextVersion(previous, decisions);
  core.info(previous + " → " + tag);
  core.setOutput("version", tag.slice(1));
  // Retry an interrupted draft update if a prior run already tagged this exact SHA.
  if (tag !== previous || !commits.length) core.setOutput("tag", tag);
}

/** Create immutable tags after readiness checks, then refresh only our own unpublished draft. */
async function record({ github, context, core }, tag) {
  const repo = context.repo;
  const tags = versions(context.sha);
  if (!tags.includes(tag)) {
    await github.rest.git.createRef({
      ...repo,
      ref: "refs/tags/" + tag,
      sha: context.sha,
    });
  }
  const releases = await github.paginate(github.rest.repos.listReleases, {
    ...repo,
    per_page: 100,
  });
  const published = releases.filter(
    (release) => !release.draft && !release.prerelease,
  );
  if (published.some((release) => release.tag_name === tag)) return;
  const previous =
    tags.find((name) =>
      published.some((release) => release.tag_name === name),
    ) || tags.at(-1);
  if (previous === tag) return;
  const { data: notes } = await github.rest.repos.generateReleaseNotes({
    ...repo,
    tag_name: tag,
    previous_tag_name: previous,
    target_commitish: context.sha,
  });
  const draft = releases.find(
    (release) => release.draft && release.body?.startsWith(draftMarker),
  );
  const fields = {
    ...repo,
    tag_name: tag,
    target_commitish: context.sha,
    name: "Swartz " + tag,
    body: draftMarker + "\n" + notes.body,
    draft: true,
  };
  if (draft) {
    await github.rest.repos.updateRelease({ ...fields, release_id: draft.id });
  } else {
    await github.rest.repos.createRelease(fields);
  }
  core.info("Prepared the server release draft for " + tag);
}

module.exports = { decision, nextVersion, preview, plan, record };
