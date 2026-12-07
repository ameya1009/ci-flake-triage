import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeXmlEntities,
  parseJsonReport,
  parseJunitXml,
  parseTap,
  parseTestReport,
} from "../src/parsers.ts";

test("parseJunitXml parses nested suites, self-closing testcases, error/failure/skipped, CDATA, and entities", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites>
  <testsuite name="Backend">
    <testsuite name="Auth &amp; Session">
      <testcase name="self closing pass" time="0.015"/>
      <testcase name="rejects &quot;bad&quot; token" time="0.120">
        <failure message="Expected 401 &lt; 500"><![CDATA[AssertionError: 200 !== 401 <raw>]]></failure>
      </testcase>
      <testcase name="db timeout" time="0.500">
        <error type="TimeoutError"><![CDATA[Connection timed out & aborted]]></error>
      </testcase>
      <testcase name="legacy oauth" time="0.000">
        <skipped message="Disabled in offline CI"/>
      </testcase>
    </testsuite>
  </testsuite>
</testsuites>`;

  const run = parseJunitXml(xml, "run-1");
  assert.equal(run.format, "junit");
  assert.equal(run.results.length, 4);

  assert.deepEqual(run.results[0], {
    suite: "Backend / Auth & Session",
    name: "self closing pass",
    status: "passed",
    durationMs: 15,
  });

  assert.equal(run.results[1].name, 'rejects "bad" token');
  assert.equal(run.results[1].status, "failed");
  assert.equal(run.results[1].message, "Expected 401 < 500");

  assert.equal(run.results[2].status, "failed");
  assert.equal(run.results[2].message, "Connection timed out & aborted");

  assert.equal(run.results[3].status, "skipped");
  assert.equal(run.results[3].message, "Disabled in offline CI");
  assert.equal(decodeXmlEntities("&lt;ok&#x21;&gt;"), "<ok!>");
});

test("parseTap handles node:test --test-reporter=tap subtests and case-insensitive SKIP/TODO", () => {
  const tap = `TAP version 13
# Subtest: api suite
    # Subtest: GET /health
        ok 1 - returns 200
          ---
          duration_ms: 4.5
          ...
    ok 1 - GET /health
      ---
      duration_ms: 5.1
      ...
    # Subtest: POST /webhooks
        not ok 1 - verifies hmac
          ---
          duration_ms: 12.25
          error: 'Signature mismatch'
          ...
    not ok 2 - POST /webhooks
      ---
      duration_ms: 13.0
      ...
    1..2
not ok 1 - api suite
  ---
  duration_ms: 20.0
  ...
ok 2 - offline test # skip network unavailable
not ok 3 - pending migration # TODO track issue #42
ok 4 - completed todo # todo already implemented
1..4`;

  const run = parseTap(tap, "tap-1");
  assert.equal(run.format, "tap");
  assert.equal(run.results.length, 5);

  assert.deepEqual(run.results[0], {
    suite: "api suite / GET /health",
    name: "returns 200",
    status: "passed",
    durationMs: 4.5,
    message: undefined,
  });
  assert.deepEqual(run.results[1], {
    suite: "api suite / POST /webhooks",
    name: "verifies hmac",
    status: "failed",
    durationMs: 12.25,
    message: "Signature mismatch",
  });
  assert.equal(run.results[2].status, "skipped");
  assert.equal(run.results[2].message, "network unavailable");
  assert.equal(run.results[3].status, "skipped");
  assert.equal(run.results[3].message, "track issue #42");
  assert.equal(run.results[4].status, "passed");
});

test("parseJsonReport and parseTestReport normalize JSON and Jest/Vitest shapes", () => {
  const jestJson = JSON.stringify({
    testResults: [
      {
        name: "auth.test.ts",
        assertionResults: [
          {
            ancestorTitles: ["Auth", "JWT"],
            title: "verifies signature",
            status: "passed",
            duration: 9,
          },
          {
            ancestorTitles: ["Auth", "JWT"],
            title: "rejects expired token",
            status: "failed",
            duration: 14,
            failureMessages: ["Expected 401, got 200"],
          },
          {
            ancestorTitles: ["Auth", "JWT"],
            title: "rotates key",
            status: "pending",
            duration: 0,
          },
        ],
      },
    ],
  });

  const parsed = parseTestReport(jestJson, { runId: "jest-1" });
  assert.equal(parsed.format, "json");
  assert.equal(parsed.results.length, 3);
  assert.equal(parsed.results[0].suite, "Auth / JWT");
  assert.equal(parsed.results[1].status, "failed");
  assert.equal(parsed.results[1].message, "Expected 401, got 200");
  assert.equal(parsed.results[2].status, "skipped");

  const direct = parseJsonReport(
    JSON.stringify({
      runId: "custom-run",
      results: [{ suite: "S", name: "T", status: "passed", durationMs: 3 }],
    }),
  );
  assert.equal(direct.runId, "custom-run");
  assert.equal(direct.results[0].durationMs, 3);
});
