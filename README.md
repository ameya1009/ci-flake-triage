# ci-flake-triage

Clean-room Node.js + TypeScript CLI and library for parsing CI test reports (JUnit XML, TAP v13/14 including `node:test --test-reporter=tap`, and normalized/Jest/Vitest JSON), computing flakiness scores and latency percentiles, and diffing baseline vs current runs with **zero runtime npm dependencies**.

## Requirements

- Node.js `>= 24.0.0` (verified on Node.js `v26.14.0` native TypeScript type-stripping)

## Modules (`src/`)

- `src/types.ts` — Shared TypeScript interfaces for normalized test runs, triaged test metrics, and diff reports.
- `src/parsers.ts` — Clean-room parsers for JUnit XML (nested `<testsuite>`, self-closing `<testcase/>`, `<failure>`, `<error>`, `<skipped>`, `<![CDATA[...]]>`, XML entity decoding), TAP v13/14 (`node:test --test-reporter=tap` `# Subtest:` headers with 4-space indented subtests, case-insensitive `# SKIP` / `# TODO` directives, YAML diagnostics), and normalized/Jest/Vitest JSON.
- `src/triage.ts` — Aggregates multiple runs by `suite::name`, computes pass/failure rates, binary-entropy flake scores, safe `p50`/`p95` durations (handling empty and single-item arrays), and classifies tests (`stable-pass`, `deterministic-regression`, `flaky`, `skipped`).
- `src/diff.ts` — Compares baseline vs current runs to detect `new-failure`, `fixed`, `new-skip`, and `latency-regression` changes.
- `src/formatter.ts` — Renders JSON and escaped Markdown summary tables.
- `src/cli.ts` — CLI entrypoint supporting `triage` and `diff` with `--fail-on-regression` and `--fail-on-flake` exit gates.

## CLI Usage

```bash
node src/cli.ts triage <files...> [--format md|json] [--report-format junit|tap|json] [--fail-on-regression] [--fail-on-flake]
node src/cli.ts diff --baseline <files...> --current <files...> [--format md|json] [--latency-threshold-pct <n>] [--min-delta-ms <n>] [--fail-on-regression]
```

## Verification

```bash
node --test tests/*.test.ts
```

Test suites:
- `tests/parsers.test.ts`
- `tests/triage.test.ts`
- `tests/diffCli.test.ts`
