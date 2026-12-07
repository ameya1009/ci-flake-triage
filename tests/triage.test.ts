import assert from "node:assert/strict";
import test from "node:test";
import { computeFlakeScore, percentile, triageRuns } from "../src/triage.ts";
import type { NormalizedTestRun } from "../src/types.ts";

test("percentile safely handles empty, single-item, and multi-item arrays", () => {
  assert.equal(percentile([], 50), 0);
  assert.equal(percentile([], 95), 0);
  assert.equal(percentile([42.5], 50), 42.5);
  assert.equal(percentile([42.5], 95), 42.5);
  assert.equal(percentile([50, 10, 30, 20, 40], 50), 30);
  assert.equal(percentile([50, 10, 30, 20, 40], 95), 48);
});

test("computeFlakeScore returns 0 for consistent outcomes and 1 for 50/50 flips", () => {
  assert.equal(computeFlakeScore(5, 0), 0);
  assert.equal(computeFlakeScore(0, 5), 0);
  assert.equal(computeFlakeScore(2, 2), 1);
  const partial = computeFlakeScore(3, 1);
  assert.ok(partial > 0.8 && partial < 0.82);
});

test("triageRuns aggregates multiple runs and classifies stable, flaky, regression, and skipped", () => {
  const runs: NormalizedTestRun[] = [
    {
      runId: "r1",
      format: "json",
      results: [
        { suite: "API", name: "health", status: "passed", durationMs: 10 },
        { suite: "API", name: "webhook", status: "passed", durationMs: 20 },
        { suite: "API", name: "broken", status: "failed", durationMs: 15, message: "500" },
        { suite: "API", name: "pending", status: "skipped", durationMs: 0 },
      ],
    },
    {
      runId: "r2",
      format: "json",
      results: [
        { suite: "API", name: "health", status: "passed", durationMs: 30 },
        { suite: "API", name: "webhook", status: "failed", durationMs: 60, message: "timeout" },
        { suite: "API", name: "broken", status: "failed", durationMs: 25, message: "500" },
        { suite: "API", name: "pending", status: "skipped", durationMs: 0 },
      ],
    },
  ];

  const report = triageRuns(runs);
  assert.equal(report.summary.totalRuns, 2);
  assert.equal(report.summary.totalTests, 4);
  assert.equal(report.summary.flaky, 1);
  assert.equal(report.summary.deterministicRegression, 1);
  assert.equal(report.summary.skipped, 1);
  assert.equal(report.summary.stablePass, 1);

  const byName = new Map(report.tests.map((t) => [t.name, t]));
  const webhook = byName.get("webhook");
  assert.ok(webhook);
  assert.equal(webhook.classification, "flaky");
  assert.equal(webhook.flakeScore, 1);
  assert.equal(webhook.passRate, 0.5);
  assert.equal(webhook.p50DurationMs, 40);
  assert.equal(webhook.p95DurationMs, 58);
  assert.equal(webhook.sampleFailureMessage, "timeout");

  const pending = byName.get("pending");
  assert.ok(pending);
  assert.equal(pending.classification, "skipped");
  assert.equal(pending.p50DurationMs, 0);
  assert.equal(pending.p95DurationMs, 0);
});
