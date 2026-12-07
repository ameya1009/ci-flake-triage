import type { RunDiffReport, TriageReport } from "./types.ts";

function escapeMdCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

export function formatTriageMarkdown(report: TriageReport): string {
  const lines: string[] = [
    `# CI Flake Triage Report`,
    ``,
    `- Runs analyzed: ${report.summary.totalRuns}`,
    `- Unique tests: ${report.summary.totalTests}`,
    `- Stable pass: ${report.summary.stablePass} | Flaky: ${report.summary.flaky} | Deterministic regression: ${report.summary.deterministicRegression} | Skipped: ${report.summary.skipped}`,
    ``,
    `| Test | Classification | Pass/Fail/Skip | Flake Score | p50 (ms) | p95 (ms) |`,
    `| :--- | :--- | :--- | ---: | ---: | ---: |`,
  ];

  for (const t of report.tests) {
    lines.push(
      `| ${escapeMdCell(t.id)} | ${t.classification} | ${t.passes}/${t.failures}/${t.skips} | ${t.flakeScore.toFixed(4)} | ${t.p50DurationMs} | ${t.p95DurationMs} |`,
    );
  }

  return lines.join("\n");
}

export function formatDiffMarkdown(report: RunDiffReport): string {
  const lines: string[] = [
    `# CI Run Diff Report`,
    ``,
    `- Total compared: ${report.summary.totalCompared}`,
    `- New failures: ${report.summary.newFailures} | Latency regressions: ${report.summary.latencyRegressions} | Fixed: ${report.summary.fixed} | New skips: ${report.summary.newSkips}`,
    ``,
    `| Test | Category | Baseline | Current | Details |`,
    `| :--- | :--- | :--- | :--- | :--- |`,
  ];

  for (const c of report.changes) {
    lines.push(
      `| ${escapeMdCell(c.id)} | ${c.category} | ${c.baselineClassification ?? "-"} | ${c.currentClassification ?? "-"} | ${escapeMdCell(c.message)} |`,
    );
  }

  return lines.join("\n");
}
