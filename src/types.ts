export type TestStatus = "passed" | "failed" | "skipped";

export type ReportFormat = "junit" | "tap" | "json";

export interface TestCaseResult {
  suite: string;
  name: string;
  status: TestStatus;
  durationMs: number;
  message?: string;
}

export interface NormalizedTestRun {
  runId: string;
  format: ReportFormat;
  source?: string;
  timestamp?: string;
  results: TestCaseResult[];
}

export type TestClassification =
  | "stable-pass"
  | "deterministic-regression"
  | "flaky"
  | "skipped";

export interface TriagedTest {
  id: string;
  suite: string;
  name: string;
  runs: number;
  passes: number;
  failures: number;
  skips: number;
  passRate: number;
  failureRate: number;
  flakeScore: number;
  p50DurationMs: number;
  p95DurationMs: number;
  classification: TestClassification;
  sampleFailureMessage?: string;
}

export interface TriageSummary {
  totalTests: number;
  totalRuns: number;
  stablePass: number;
  flaky: number;
  deterministicRegression: number;
  skipped: number;
}

export interface TriageReport {
  summary: TriageSummary;
  tests: TriagedTest[];
}

export type DiffCategory =
  | "new-failure"
  | "fixed"
  | "new-skip"
  | "latency-regression"
  | "new-test"
  | "removed-test"
  | "unchanged";

export interface DiffTestChange {
  id: string;
  suite: string;
  name: string;
  category: DiffCategory;
  baselineClassification?: TestClassification;
  currentClassification?: TestClassification;
  baselineP95Ms?: number;
  currentP95Ms?: number;
  deltaMs?: number;
  deltaPct?: number;
  message: string;
}

export interface DiffOptions {
  latencyRegressionPct?: number;
  minDeltaMs?: number;
}

export interface RunDiffReport {
  hasRegressions: boolean;
  summary: {
    newFailures: number;
    fixed: number;
    latencyRegressions: number;
    newSkips: number;
    totalCompared: number;
  };
  changes: DiffTestChange[];
}
