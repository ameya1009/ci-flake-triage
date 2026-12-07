import { triageRuns } from "./triage.ts";
import type {
  DiffOptions,
  DiffTestChange,
  NormalizedTestRun,
  RunDiffReport,
  TriagedTest,
} from "./types.ts";

export function diffRuns(
  baselineRuns: NormalizedTestRun[],
  currentRuns: NormalizedTestRun[],
  options?: DiffOptions,
): RunDiffReport {
  const latencyRegressionPct = options?.latencyRegressionPct ?? 25;
  const minDeltaMs = options?.minDeltaMs ?? 10;

  const baseTriage = triageRuns(baselineRuns);
  const currTriage = triageRuns(currentRuns);

  const baseMap = new Map<string, TriagedTest>();
  for (const t of baseTriage.tests) {
    baseMap.set(t.id, t);
  }
  const currMap = new Map<string, TriagedTest>();
  for (const t of currTriage.tests) {
    currMap.set(t.id, t);
  }

  const allIds = new Set<string>([...baseMap.keys(), ...currMap.keys()]);
  const changes: DiffTestChange[] = [];

  for (const id of Array.from(allIds).sort()) {
    const base = baseMap.get(id);
    const curr = currMap.get(id);

    if (!base && curr) {
      const isFailing =
        curr.classification === "deterministic-regression" ||
        curr.classification === "flaky";
      changes.push({
        id,
        suite: curr.suite,
        name: curr.name,
        category: isFailing ? "new-failure" : "new-test",
        currentClassification: curr.classification,
        currentP95Ms: curr.p95DurationMs,
        message: isFailing
          ? `New test ${id} failed (${curr.classification})`
          : `New test ${id} added (${curr.classification})`,
      });
      continue;
    }

    if (base && !curr) {
      changes.push({
        id,
        suite: base.suite,
        name: base.name,
        category: "removed-test",
        baselineClassification: base.classification,
        baselineP95Ms: base.p95DurationMs,
        message: `Test ${id} was not present in current run`,
      });
      continue;
    }

    if (!base || !curr) {
      continue;
    }

    const baseFailed =
      base.classification === "deterministic-regression" ||
      base.classification === "flaky";
    const currFailed =
      curr.classification === "deterministic-regression" ||
      curr.classification === "flaky";

    if (!baseFailed && currFailed) {
      changes.push({
        id,
        suite: curr.suite,
        name: curr.name,
        category: "new-failure",
        baselineClassification: base.classification,
        currentClassification: curr.classification,
        baselineP95Ms: base.p95DurationMs,
        currentP95Ms: curr.p95DurationMs,
        message: `Regression: ${base.classification} -> ${curr.classification}`,
      });
      continue;
    }

    if (baseFailed && curr.classification === "stable-pass") {
      changes.push({
        id,
        suite: curr.suite,
        name: curr.name,
        category: "fixed",
        baselineClassification: base.classification,
        currentClassification: curr.classification,
        baselineP95Ms: base.p95DurationMs,
        currentP95Ms: curr.p95DurationMs,
        message: `Fixed: ${base.classification} -> stable-pass`,
      });
      continue;
    }

    if (base.classification !== "skipped" && curr.classification === "skipped") {
      changes.push({
        id,
        suite: curr.suite,
        name: curr.name,
        category: "new-skip",
        baselineClassification: base.classification,
        currentClassification: curr.classification,
        message: `Skipped: ${base.classification} -> skipped`,
      });
      continue;
    }

    const deltaMs =
      Math.round((curr.p95DurationMs - base.p95DurationMs) * 1000) / 1000;
    const deltaPct =
      base.p95DurationMs > 0
        ? Math.round((deltaMs / base.p95DurationMs) * 10000) / 100
        : deltaMs > 0
          ? 100
          : 0;

    if (
      curr.classification !== "skipped" &&
      base.classification !== "skipped" &&
      deltaMs >= minDeltaMs &&
      deltaPct >= latencyRegressionPct
    ) {
      changes.push({
        id,
        suite: curr.suite,
        name: curr.name,
        category: "latency-regression",
        baselineClassification: base.classification,
        currentClassification: curr.classification,
        baselineP95Ms: base.p95DurationMs,
        currentP95Ms: curr.p95DurationMs,
        deltaMs,
        deltaPct,
        message: `Latency regression: p95 ${base.p95DurationMs}ms -> ${curr.p95DurationMs}ms (+${deltaPct}%)`,
      });
      continue;
    }

    changes.push({
      id,
      suite: curr.suite,
      name: curr.name,
      category: "unchanged",
      baselineClassification: base.classification,
      currentClassification: curr.classification,
      baselineP95Ms: base.p95DurationMs,
      currentP95Ms: curr.p95DurationMs,
      deltaMs,
      deltaPct,
      message: `Unchanged (${curr.classification})`,
    });
  }

  const newFailures = changes.filter((c) => c.category === "new-failure").length;
  const fixed = changes.filter((c) => c.category === "fixed").length;
  const latencyRegressions = changes.filter(
    (c) => c.category === "latency-regression",
  ).length;
  const newSkips = changes.filter((c) => c.category === "new-skip").length;

  return {
    hasRegressions: newFailures > 0 || latencyRegressions > 0,
    summary: {
      newFailures,
      fixed,
      latencyRegressions,
      newSkips,
      totalCompared: allIds.size,
    },
    changes,
  };
}
