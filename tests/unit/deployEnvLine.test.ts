import { spawnSync } from "child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Passed as text, so a Windows checkout (CRLF) runs it too.
const script = readFileSync(join(__dirname, "../../scripts/deploy/set-env-line.sh"), "utf8").replace(/\r\n/g, "\n");
const bash = (code: string, args: string[], opts: { cwd?: string; input?: string } = {}) =>
  spawnSync("bash", ["-c", code, ...args], { encoding: "utf8", ...opts });
/** False on a Windows machine whose `bash` is the WSL launcher; CI runs on Linux. */
const hasBash = bash('x="a b"; printf %s "$x"', []).stdout === "a b";

describe.skipIf(!hasBash)("deploy: the key line of an env file", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "env-line-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const set = (before: string, value: string) => {
    writeFileSync(join(dir, "app.env"), before);
    const run = bash(script, ["set-env-line", "FALLBACK_KEY", "app.env"], { cwd: dir, input: `${value}\n` });
    expect(run.status).toBe(0);
    // The value never reaches the deploy log, and no copy of the file is left behind.
    if (value) expect(run.stdout + run.stderr).not.toContain(value);
    expect(readdirSync(dir)).toEqual(["app.env"]);
    return { said: run.stdout.trim(), after: readFileSync(join(dir, "app.env"), "utf8") };
  };

  it("adds the line, also to a file that doesn't end in a newline", () => {
    expect(set('A=1\nB="x y"', "new-key")).toEqual({ said: "changed", after: 'A=1\nB="x y"\nFALLBACK_KEY=new-key\n' });
  });

  it("replaces the old value and touches nothing else", () => {
    expect(set("A=1\nFALLBACK_KEY=old\n# FALLBACK_KEY=note\nMY_FALLBACK_KEY=2\n", "new-key")).toEqual({
      said: "changed",
      after: "A=1\n# FALLBACK_KEY=note\nMY_FALLBACK_KEY=2\nFALLBACK_KEY=new-key\n"
    });
  });

  it("leaves the file alone when the value is the same, or CI sent none", () => {
    const file = "FALLBACK_KEY=same\nA=1\n";
    expect(set(file, "same")).toEqual({ said: "unchanged", after: file });
    expect(set(file, "")).toEqual({ said: "unchanged", after: file });
  });

  it("fails instead of creating a file that isn't there", () => {
    expect(
      bash(script, ["set-env-line", "FALLBACK_KEY", "missing.env"], { cwd: dir, input: "new-key\n" }).status
    ).not.toBe(0);
    expect(readdirSync(dir)).toEqual([]);
  });
});
