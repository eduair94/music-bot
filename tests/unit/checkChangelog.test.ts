import { describe, expect, it } from "vitest";
import { untoldCommits } from "../../scripts/check-changelog.mjs";

const LIST = "dashboard/src/data/updates.ts";
const commit = (subject: string, files: string[], body = "") => ({ sha: subject, subject, body, files });
const untold = (...commits: ReturnType<typeof commit>[]) => untoldCommits(commits).map((c: { sha: string }) => c.sha);

describe("the changelog check of the deploy", () => {
  it("stops an improvement without a line, on the bot or on the site", () => {
    expect(untold(commit("feat(play): faster", ["services/a.ts"]))).toEqual(["feat(play): faster"]);
    expect(untold(commit("fix(site): button", ["dashboard/src/a.tsx"]))).toEqual(["fix(site): button"]);
    expect(untold(commit("perf!: less memory", ["index.ts"]))).toEqual(["perf!: less memory"]);
  });

  it("lets through a commit with its line, a release, or the mark", () => {
    expect(untold(commit("feat: a", ["services/a.ts", LIST]))).toEqual([]);
    expect(untold(commit("feat: b", ["services/a.ts", "shared/changelog.ts"]))).toEqual([]);
    expect(untold(commit("feat(telemetry): c", ["services/a.ts"], "Counts songs.\n\nChangelog: none\nCo-Authored-By: x"))).toEqual([]);
  });

  it("takes the line from a later commit that only adds lines, not from another improvement", () => {
    expect(untold(commit("fix: a", ["services/a.ts"]), commit("docs: line", [LIST]))).toEqual([]);
    expect(untold(commit("fix: a", ["services/a.ts"]), commit("feat: b", ["services/b.ts", LIST]))).toEqual(["fix: a"]);
    expect(untold(commit("docs: line", [LIST]), commit("fix: a", ["services/a.ts"]))).toEqual(["fix: a"]);
  });

  it("leaves reverts, other types, tests, scripts and docs alone", () => {
    expect(
      untold(
        commit('Revert "feat: a"', ["services/a.ts"]),
        commit("refactor: b", ["services/a.ts"]),
        commit("fix(test): c", ["tests/unit/a.test.ts", "dashboard/src/a.test.ts"]),
        commit("fix(deploy): d", ["scripts/deploy/remote-deploy.sh", "docs/a.md"])
      )
    ).toEqual([]);
  });
});
