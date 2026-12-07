import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { diffRuns } from "./diff.ts";
import { formatDiffMarkdown, formatTriageMarkdown } from "./formatter.ts";
import { parseTestReport } from "./parsers.ts";
import { triageRuns } from "./triage.ts";
import type { NormalizedTestRun, ReportFormat } from "./types.ts";

function loadRuns(filePaths: string[], format?: ReportFormat): NormalizedTestRun[] {
  return filePaths.map((filePath, index) => {
    const abs = path.resolve(filePath);
    const content = fs.readFileSync(abs, "utf8");
    return parseTestReport(content, {
      format,
      runId: `${path.basename(filePath)}#${index + 1}`,
      source: filePath,
    });
  });
}

function usage(): string {
  return [
    "ci-flake-triage — Clean-room CI test parser, flakiness scorer, and regression diff CLI",
    "",
    "Usage:",
    "  node src/cli.ts triage <files...> [--format md|json] [--report-format junit|tap|json] [--fail-on-regression] [--fail-on-flake]",
    "  node src/cli.ts diff --baseline <files...> --current <files...> [--format md|json] [--latency-threshold-pct <n>] [--min-delta-ms <n>] [--fail-on-regression]",
  ].join("\n");
}

function parseTriageArgs(args: string[]): {
  files: string[];
  outputFormat: "md" | "json";
  reportFormat?: ReportFormat;
  failOnRegression: boolean;
  failOnFlake: boolean;
} {
  const files: string[] = [];
  let outputFormat: "md" | "json" = "md";
  let reportFormat: ReportFormat | undefined;
  let failOnRegression = false;
  let failOnFlake = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--format" && i + 1 < args.length) {
      outputFormat = args[i + 1] === "json" ? "json" : "md";
      i += 1;
    } else if (arg === "--report-format" && i + 1 < args.length) {
      const val = args[i + 1];
      if (val === "junit" || val === "tap" || val === "json") {
        reportFormat = val;
      }
      i += 1;
    } else if (arg === "--fail-on-regression") {
      failOnRegression = true;
    } else if (arg === "--fail-on-flake") {
      failOnFlake = true;
    } else if (!arg.startsWith("-")) {
      files.push(arg);
    }
  }

  return { files, outputFormat, reportFormat, failOnRegression, failOnFlake };
}

function parseDiffArgs(args: string[]): {
  baselineFiles: string[];
  currentFiles: string[];
  outputFormat: "md" | "json";
  latencyRegressionPct?: number;
  minDeltaMs?: number;
  failOnRegression: boolean;
} {
  const baselineFiles: string[] = [];
  const currentFiles: string[] = [];
  let outputFormat: "md" | "json" = "md";
  let latencyRegressionPct: number | undefined;
  let minDeltaMs: number | undefined;
  let failOnRegression = false;
  let mode: "baseline" | "current" | null = null;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--baseline") {
      mode = "baseline";
    } else if (arg === "--current") {
      mode = "current";
    } else if (arg === "--format" && i + 1 < args.length) {
      mode = null;
      outputFormat = args[i + 1] === "json" ? "json" : "md";
      i += 1;
    } else if (arg === "--latency-threshold-pct" && i + 1 < args.length) {
      mode = null;
      latencyRegressionPct = Number(args[i + 1]);
      i += 1;
    } else if (arg === "--min-delta-ms" && i + 1 < args.length) {
      mode = null;
      minDeltaMs = Number(args[i + 1]);
      i += 1;
    } else if (arg === "--fail-on-regression") {
      mode = null;
      failOnRegression = true;
    } else if (!arg.startsWith("-")) {
      if (mode === "baseline") {
        baselineFiles.push(arg);
      } else if (mode === "current") {
        currentFiles.push(arg);
      }
    }
  }

  return {
    baselineFiles,
    currentFiles,
    outputFormat,
    latencyRegressionPct,
    minDeltaMs,
    failOnRegression,
  };
}

export function runCli(argv: string[]): number {
  const [command, ...rest] = argv;
  if (!command || command === "--help" || command === "-h") {
    console.log(usage());
    return command ? 0 : 1;
  }

  if (command === "triage") {
    const opts = parseTriageArgs(rest);
    if (opts.files.length === 0) {
      console.error("Missing input report files for triage");
      return 1;
    }
    const runs = loadRuns(opts.files, opts.reportFormat);
    const report = triageRuns(runs);
    if (opts.outputFormat === "json") {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatTriageMarkdown(report));
    }

    if (opts.failOnRegression && report.summary.deterministicRegression > 0) {
      return 1;
    }
    if (opts.failOnFlake && report.summary.flaky > 0) {
      return 1;
    }
    return 0;
  }

  if (command === "diff") {
    const opts = parseDiffArgs(rest);
    if (opts.baselineFiles.length === 0 || opts.currentFiles.length === 0) {
      console.error("Missing --baseline <file...> and --current <file...> flags");
      return 1;
    }
    const baselineRuns = loadRuns(opts.baselineFiles);
    const currentRuns = loadRuns(opts.currentFiles);
    const diff = diffRuns(baselineRuns, currentRuns, {
      latencyRegressionPct: opts.latencyRegressionPct,
      minDeltaMs: opts.minDeltaMs,
    });
    if (opts.outputFormat === "json") {
      console.log(JSON.stringify(diff, null, 2));
    } else {
      console.log(formatDiffMarkdown(diff));
    }
    if (opts.failOnRegression && diff.hasRegressions) {
      return 1;
    }
    return 0;
  }

  console.error(`Unknown command: ${command}\n\n${usage()}`);
  return 1;
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  process.exitCode = runCli(process.argv.slice(2));
}
