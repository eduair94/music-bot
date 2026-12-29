/**
 * Every improvement is told: a feat, fix or perf commit that touches the
 * product needs a line in dashboard/src/data/updates.ts (or a release in
 * shared/changelog.ts), or "Changelog: none" in its message when nobody using
 * Bypass can notice it. A later commit of the same push that only edits those
 * lists covers the ones before it.
 *
 *   node scripts/check-changelog.mjs <base> [<head>]
 *
 * The deploy workflow runs it before the tests, from the last commit that
 * deployed well, so a push that failed here is looked at again by the next one.
 * A run started by hand skips it.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const LISTS = ["dashboard/src/data/updates.ts", "shared/changelog.ts"];
const PRODUCT = /^(index\.ts$|(commands|contextMenus|locales|models|modules|services|shared|structs|utils)\/|dashboard\/(src|messages|public)\/)/;
const TEST = /\.test\.tsx?$/;
const IMPROVEMENT = /^(feat|fix|perf)(\([^)]*\))?!?:/i;
const NOTHING_TO_TELL = /^changelog:\s*none\b/im;

/** Commits, oldest first, that improve the product and tell nobody. */
export function untoldCommits(commits) {
  const isLine = (file) => LISTS.includes(file);
  const covered = commits.map((c) => c.files.length > 0 && c.files.every(isLine)).lastIndexOf(true);
  return commits.filter(
    (c, i) =>
      i > covered &&
      !c.files.some(isLine) &&
      IMPROVEMENT.test(c.subject) &&
      !NOTHING_TO_TELL.test(c.body) &&
      c.files.some((f) => PRODUCT.test(f) && !TEST.test(f))
  );
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });

function exists(commit) {
  try {
    git("cat-file", "-e", `${commit}^{commit}`);
    return true;
  } catch {
    return false;
  }
}

function readCommits(base, head) {
  const log = git("-c", "core.quotepath=off", "log", "--reverse", "--no-merges", "--name-only", "--format=%x1e%h%x1f%s%x1f%b%x1f", `${base}..${head}`);
  return log.split("\x1e").slice(1).map((record) => {
    const [sha, subject, body, files] = record.split("\x1f");
    return { sha, subject, body, files: files.split("\n").map((f) => f.trim()).filter(Boolean) };
  });
}

function main() {
  let [base, head = "HEAD"] = process.argv.slice(2);
  // A new branch has a base of zeros.
  if (!base || /^0+$/.test(base)) return console.log("No earlier commit to compare with: nothing to check.");
  if (!exists(base)) {
    // After a force push the commit that was there before is on no branch.
    console.log(`${base} is not in this checkout: only the last commit is checked.`);
    base = `${head}~1`;
  }
  const untold = untoldCommits(readCommits(base, head));
  if (!untold.length) return console.log("Every improvement has its changelog line.");
  console.error("These commits improve Bypass and tell nobody:");
  for (const c of untold) console.error(`  ${c.sha} ${c.subject}`);
  console.error(
    `\nAdd a commit with one plain line per improvement at the top of ${LISTS[0]} and push again (no need to revert).\n` +
      'For a change nobody can notice, write "Changelog: none" in the commit message; already pushed, run: gh workflow run deploy.yml --ref music'
  );
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
