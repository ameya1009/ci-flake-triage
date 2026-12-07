import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { diffRuns } from "../src/diff.ts";
import { formatDiffMarkdown, formatTriageMarkdown } from "../src/formatter.ts";
import { triageRuns } from "../src/triage.ts";
import type { NormalizedTestRun } from "../src/types.ts";

test("diffRuns flags new-failure, fixed, new-skip, and latency-regression", () => {
  const baseline: NormalizedTestRun[] = [
    {
      runId: "base",
      format: "json",
      results: [
        { suite: "Core", name: "fast|pipe", status: "passed", durationMs: 20 },
        { suite: "Core", name: "wasBroken", status: "failed", durationMs: 10 },
        { suite: "Core", name: "nowSlow", status: "passed", durationMs: 40 },
        { suite: "Core", name: "nowSkipped", status: "passed", durationMs: 10 },
      ],
    },
  ];
  const current: NormalizedTestRun[] = [
    {
      runId: "curr",
      format: "json",
      results: [
        { suite: "Core", name: "fast|pipe", status: "failed", durationMs: 22 },
        { suite: "Core", name: "wasBroken", status: "passed", durationMs: 12 },
        { suite: "Core", name: "nowSlow", status: "passed", durationMs: 90 },
        { suite: "Core", name: "nowSkipped", status: "skipped", durationMs: 0 },
      ],
    },
  ];

  const diff = diffRuns(baseline, current, {
    latencyRegressionPct: 25,
    minDeltaMs: 10,
  });

  assert.equal(diff.hasRegressions, true);
  assert.equal(diff.summary.newFailures, 1);
  assert.equal(diff.summary.fixed, 1);
  assert.equal(diff.summary.latencyRegressions, 1);
  assert.equal(diff.summary.newSkips, 1);

  const md = formatDiffMarkdown(diff);
  assert.ok(md.includes("Core::fast\\|pipe"));
  const triageMd = formatTriageMarkdown(triageRuns(current));
  assert.ok(triageMd.includes("Core::fast\\|pipe"));
});

test("CLI triage and diff return deterministic exit codes and parse real files", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ci-flake-triage-cli-"));
  t.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const run1Path = path.join(tmpDir, "run1.xml");
  const run2Path = path.join(tmpDir, "run2.tap");
  fs.writeFileSync(
    run1Path,
    `<testsuite name="Suite"><testcase name="alpha" time="0.01"/><testcase name="beta" time="0.02"/></testsuite>`,
    "utf8",
  );
  fs.writeFileSync(
    run2Path,
    `TAP version 13\n# Subtest: Suite\n    ok 1 - alpha\n      ---\n      duration_ms: 12\n      ...\n    not ok 2 - beta\n      ---\n      duration_ms: 25\n      error: 'flaked'\n      ...\n    1..2\nnot ok 1 - Suite\n1..1\n`,
    "utf8",
  );

  const cliPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../src/cli.ts",
  );
  const triagePass = spawnSync(
    process.execPath,
    [cliPath, "triage", run1Path, run2Path, "--format", "json"],
    { encoding: "utf8" },
  );
  assert.equal(triagePass.status, 0);
  const parsed = JSON.parse(triagePass.stdout) as {
    summary: { flaky: number; stablePass: number };
  };
  assert.equal(parsed.summary.flaky, 1);
  assert.equal(parsed.summary.stablePass, 1);

  const triageFailFlake = spawnSync(
    process.execPath,
    [cliPath, "triage", run1Path, run2Path, "--fail-on-flake"],
    { encoding: "utf8" },
  );
  assert.equal(triageFailFlake.status, 1);

  const diffFail = spawnSync(
    process.execPath,
    [
      cliPath,
      "diff",
      "--baseline",
      run1Path,
      "--current",
      run2Path,
      "--fail-on-regression",
      "--format",
      "json",
    ],
    { encoding: "utf8" },
  );
  assert.equal(diffFail.status, 1);
  const diffJson = JSON.parse(diffFail.stdout) as {
    hasRegressions: boolean;
    summary: { newFailures: number };
  };
  assert.equal(diffJson.hasRegressions, true);
  assert.equal(diffJson.summary.newFailures, 1);
});
