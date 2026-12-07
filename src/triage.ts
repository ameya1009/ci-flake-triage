import type {
  NormalizedTestRun,
  TestClassification,
  TriageReport,
  TriagedTest,
} from "./types.ts";

export function percentile(values: number[], p: number): number {
  if (values.length === 0) {
    return 0;
  }
  if (values.length === 1) {
    return Math.round(values[0] * 1000) / 1000;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const clampedP = Math.max(0, Math.min(100, p));
  const index = (clampedP / 100) * (sorted.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) {
    return Math.round(sorted[lower] * 1000) / 1000;
  }
  const interpolated =
    sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
  return Math.round(interpolated * 1000) / 1000;
}

export function computeFlakeScore(passes: number, failures: number): number {
  const active = passes + failures;
  if (passes <= 0 || failures <= 0 || active <= 0) {
    return 0;
  }
  const p = passes / active;
  const q = failures / active;
  const entropy = -(p * Math.log2(p) + q * Math.log2(q));
  return Math.round(entropy * 10000) / 10000;
}

export function classifyTest(
  passes: number,
  failures: number,
  skips: number,
): TestClassification {
  if (passes > 0 && failures > 0) {
    return "flaky";
  }
  if (failures > 0 && passes === 0) {
    return "deterministic-regression";
  }
  if (passes === 0 && failures === 0 && skips > 0) {
    return "skipped";
  }
  return "stable-pass";
}

interface Accumulator {
  id: string;
  suite: string;
  name: string;
  runs: number;
  passes: number;
  failures: number;
  skips: number;
  durations: number[];
  sampleFailureMessage?: string;
}

const CLASSIFICATION_ORDER: Record<TestClassification, number> = {
  flaky: 0,
  "deterministic-regression": 1,
  skipped: 2,
  "stable-pass": 3,
};

export function triageRuns(runs: NormalizedTestRun[]): TriageReport {
  const byId = new Map<string, Accumulator>();

  for (const run of runs) {
    for (const tc of run.results) {
      const id = `${tc.suite}::${tc.name}`;
      let acc = byId.get(id);
      if (!acc) {
        acc = {
          id,
          suite: tc.suite,
          name: tc.name,
          runs: 0,
          passes: 0,
          failures: 0,
          skips: 0,
          durations: [],
        };
        byId.set(id, acc);
      }
      acc.runs += 1;
      if (tc.status === "passed") {
        acc.passes += 1;
      } else if (tc.status === "failed") {
        acc.failures += 1;
        if (!acc.sampleFailureMessage && tc.message) {
          acc.sampleFailureMessage = tc.message;
        }
      } else {
        acc.skips += 1;
      }
      if (tc.status !== "skipped" && Number.isFinite(tc.durationMs)) {
        acc.durations.push(tc.durationMs);
      }
    }
  }

  const tests: TriagedTest[] = [];
  for (const acc of byId.values()) {
    const activeRuns = acc.passes + acc.failures;
    const passRate =
      activeRuns > 0 ? Math.round((acc.passes / activeRuns) * 10000) / 10000 : 0;
    const failureRate =
      activeRuns > 0
        ? Math.round((acc.failures / activeRuns) * 10000) / 10000
        : 0;
    const flakeScore = computeFlakeScore(acc.passes, acc.failures);
    const classification = classifyTest(acc.passes, acc.failures, acc.skips);

    tests.push({
      id: acc.id,
      suite: acc.suite,
      name: acc.name,
      runs: acc.runs,
      passes: acc.passes,
      failures: acc.failures,
      skips: acc.skips,
      passRate,
      failureRate,
      flakeScore,
      p50DurationMs: percentile(acc.durations, 50),
      p95DurationMs: percentile(acc.durations, 95),
      classification,
      sampleFailureMessage: acc.sampleFailureMessage,
    });
  }

  tests.sort((a, b) => {
    const orderDiff =
      CLASSIFICATION_ORDER[a.classification] -
      CLASSIFICATION_ORDER[b.classification];
    if (orderDiff !== 0) {
      return orderDiff;
    }
    if (a.flakeScore !== b.flakeScore) {
      return b.flakeScore - a.flakeScore;
    }
    return a.id.localeCompare(b.id);
  });

  const summary = {
    totalTests: tests.length,
    totalRuns: runs.length,
    stablePass: tests.filter((t) => t.classification === "stable-pass").length,
    flaky: tests.filter((t) => t.classification === "flaky").length,
    deterministicRegression: tests.filter(
      (t) => t.classification === "deterministic-regression",
    ).length,
    skipped: tests.filter((t) => t.classification === "skipped").length,
  };

  return { summary, tests };
}
