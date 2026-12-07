import type {
  NormalizedTestRun,
  ReportFormat,
  TestCaseResult,
  TestStatus,
} from "./types.ts";

export function decodeXmlEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|lt|gt|amp|quot|apos);/g,
    (match, entity: string) => {
      switch (entity) {
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "amp":
          return "&";
        case "quot":
          return '"';
        case "apos":
          return "'";
        default: {
          if (entity.startsWith("#x")) {
            const code = Number.parseInt(entity.slice(2), 16);
            return Number.isFinite(code) ? String.fromCodePoint(code) : match;
          }
          if (entity.startsWith("#")) {
            const code = Number.parseInt(entity.slice(1), 10);
            return Number.isFinite(code) ? String.fromCodePoint(code) : match;
          }
          return match;
        }
      }
    },
  );
}

function parseXmlAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(rawAttrs)) !== null) {
    const key = match[1];
    const val = match[2] !== undefined ? match[2] : (match[3] ?? "");
    attrs[key] = decodeXmlEntities(val);
  }
  return attrs;
}

function extractXmlTextWithCdata(fragment: string): string {
  let out = "";
  let pos = 0;
  while (pos < fragment.length) {
    const cdataStart = fragment.indexOf("<![CDATA[", pos);
    if (cdataStart === -1) {
      out += decodeXmlEntities(fragment.slice(pos).replace(/<[^>]*>/g, ""));
      break;
    }
    if (cdataStart > pos) {
      out += decodeXmlEntities(
        fragment.slice(pos, cdataStart).replace(/<[^>]*>/g, ""),
      );
    }
    const cdataEnd = fragment.indexOf("]]>", cdataStart + 9);
    if (cdataEnd === -1) {
      out += fragment.slice(cdataStart + 9);
      break;
    }
    out += fragment.slice(cdataStart + 9, cdataEnd);
    pos = cdataEnd + 3;
  }
  return out.trim();
}

function parseDurationSecondsToMs(rawTime: string | undefined): number {
  if (!rawTime) {
    return 0;
  }
  const sec = Number.parseFloat(rawTime);
  if (!Number.isFinite(sec) || sec < 0) {
    return 0;
  }
  return Math.round(sec * 1000 * 1000) / 1000;
}

interface ActiveTestCase {
  suite: string;
  name: string;
  durationMs: number;
  bodyStart: number;
}

export function parseJunitXml(
  xml: string,
  runId = "junit-run",
  source?: string,
): NormalizedTestRun {
  const results: TestCaseResult[] = [];
  const suiteStack: string[] = [];
  let activeTestCase: ActiveTestCase | null = null;
  let pos = 0;

  while (pos < xml.length) {
    if (xml.startsWith("<![CDATA[", pos)) {
      const cdataEnd = xml.indexOf("]]>", pos + 9);
      pos = cdataEnd === -1 ? xml.length : cdataEnd + 3;
      continue;
    }

    if (xml.startsWith("<!--", pos)) {
      const commentEnd = xml.indexOf("-->", pos + 4);
      pos = commentEnd === -1 ? xml.length : commentEnd + 3;
      continue;
    }

    if (xml.startsWith("<?", pos)) {
      const piEnd = xml.indexOf("?>", pos + 2);
      pos = piEnd === -1 ? xml.length : piEnd + 2;
      continue;
    }

    const lt = xml.indexOf("<", pos);
    if (lt === -1) {
      break;
    }
    const gt = xml.indexOf(">", lt + 1);
    if (gt === -1) {
      break;
    }

    const rawTag = xml.slice(lt + 1, gt).trim();
    pos = gt + 1;

    if (rawTag.length === 0) {
      continue;
    }

    if (rawTag.startsWith("/")) {
      const closeName = rawTag.slice(1).trim().toLowerCase();
      if (closeName === "testsuite") {
        suiteStack.pop();
      } else if (closeName === "testcase" && activeTestCase !== null) {
        const inner = xml.slice(activeTestCase.bodyStart, lt);
        const failureMatch =
          /<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/i.exec(inner);
        const skippedMatch =
          /<skipped\b([^>]*?)(?:\/>|>([\s\S]*?)<\/skipped>)/i.exec(inner);

        let status: TestStatus = "passed";
        let message: string | undefined;

        if (failureMatch) {
          status = "failed";
          const failAttrs = parseXmlAttributes(failureMatch[2] ?? "");
          const innerText = extractXmlTextWithCdata(failureMatch[3] ?? "");
          message = failAttrs.message || innerText || failAttrs.type || undefined;
        } else if (skippedMatch) {
          status = "skipped";
          const skipAttrs = parseXmlAttributes(skippedMatch[1] ?? "");
          const innerText = extractXmlTextWithCdata(skippedMatch[2] ?? "");
          message = skipAttrs.message || innerText || undefined;
        }

        results.push({
          suite: activeTestCase.suite,
          name: activeTestCase.name,
          status,
          durationMs: activeTestCase.durationMs,
          message,
        });
        activeTestCase = null;
      }
      continue;
    }

    const selfClosing = rawTag.endsWith("/");
    const tagBody = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const spaceIdx = tagBody.search(/\s/);
    const tagName = (
      spaceIdx === -1 ? tagBody : tagBody.slice(0, spaceIdx)
    ).toLowerCase();
    const attrString = spaceIdx === -1 ? "" : tagBody.slice(spaceIdx + 1);

    if (tagName === "testsuite") {
      if (!selfClosing) {
        const attrs = parseXmlAttributes(attrString);
        suiteStack.push(attrs.name || "default");
      }
    } else if (tagName === "testcase" && activeTestCase === null) {
      const attrs = parseXmlAttributes(attrString);
      const suite =
        suiteStack.length > 0
          ? suiteStack.join(" / ")
          : attrs.classname || "default";
      const name = attrs.name || "unnamed";
      const durationMs = parseDurationSecondsToMs(attrs.time);

      if (selfClosing) {
        results.push({
          suite,
          name,
          status: "passed",
          durationMs,
        });
      } else {
        activeTestCase = {
          suite,
          name,
          durationMs,
          bodyStart: pos,
        };
      }
    }
  }

  return {
    runId,
    format: "junit",
    source,
    results,
  };
}

interface SubtestFrame {
  indent: number;
  name: string;
  hadChildAssertions: boolean;
}

function parseYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function parseTap(
  tapText: string,
  runId = "tap-run",
  source?: string,
): NormalizedTestRun {
  const lines = tapText.split(/\r?\n/);
  const results: TestCaseResult[] = [];
  const subtestStack: SubtestFrame[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || line.trim().length === 0) {
      continue;
    }

    const indentMatch = /^(\s*)(.*)$/.exec(line);
    const indent = indentMatch ? indentMatch[1].length : 0;
    const trimmed = indentMatch ? indentMatch[2] : line.trim();

    if (/^TAP version \d+/i.test(trimmed)) {
      continue;
    }

    if (/^\d+\.\.\d+/.test(trimmed)) {
      continue;
    }

    const subtestMatch = /^#\s*Subtest:\s*(.+)$/.exec(trimmed);
    if (subtestMatch) {
      while (
        subtestStack.length > 0 &&
        subtestStack[subtestStack.length - 1].indent >= indent
      ) {
        subtestStack.pop();
      }
      subtestStack.push({
        indent,
        name: subtestMatch[1].trim(),
        hadChildAssertions: false,
      });
      continue;
    }

    const testLineMatch = /^(ok|not ok)\s+(\d+)?\s*(.*)$/.exec(trimmed);
    if (!testLineMatch) {
      continue;
    }

    const isOk = testLineMatch[1] === "ok";
    let rest = testLineMatch[3].trim();

    let directiveType: "SKIP" | "TODO" | undefined;
    let directiveReason: string | undefined;
    const directiveMatch = /\s+#\s*(skip|todo)\b(.*)$/i.exec(rest);
    if (directiveMatch) {
      directiveType = directiveMatch[1].toUpperCase() as "SKIP" | "TODO";
      const reason = directiveMatch[2].trim();
      directiveReason = reason.length > 0 ? reason : undefined;
      rest = rest.slice(0, directiveMatch.index).trim();
    }

    if (rest.startsWith("-")) {
      rest = rest.slice(1).trim();
    }

    // Consume optional YAML diagnostic block indented beneath this test line
    let durationMs = 0;
    let yamlMessage: string | undefined;
    if (i + 1 < lines.length) {
      const nextLine = lines[i + 1];
      const nextTrimmed = nextLine.trim();
      const nextIndent = nextLine.length - nextLine.trimStart().length;
      if (nextTrimmed === "---" && nextIndent > indent) {
        let j = i + 2;
        while (j < lines.length) {
          const yLine = lines[j];
          if (yLine.trim() === "...") {
            i = j;
            break;
          }
          const kvMatch = /^\s*([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(yLine);
          if (kvMatch) {
            const key = kvMatch[1].toLowerCase();
            const val = parseYamlScalar(kvMatch[2]);
            if (key === "duration_ms") {
              const parsedDur = Number.parseFloat(val);
              if (Number.isFinite(parsedDur) && parsedDur >= 0) {
                durationMs = parsedDur;
              }
            } else if ((key === "error" || key === "message") && !yamlMessage) {
              yamlMessage = val;
            }
          }
          j += 1;
        }
        if (j >= lines.length) {
          i = lines.length - 1;
        }
      }
    }

    while (
      subtestStack.length > 0 &&
      subtestStack[subtestStack.length - 1].indent > indent
    ) {
      subtestStack.pop();
    }

    const top =
      subtestStack.length > 0 ? subtestStack[subtestStack.length - 1] : undefined;

    if (top && top.indent === indent) {
      subtestStack.pop();
      if (top.hadChildAssertions) {
        // Summary assertion line for a parent subtest whose children were already recorded.
        continue;
      }
    }

    for (const frame of subtestStack) {
      if (frame.indent <= indent) {
        frame.hadChildAssertions = true;
      }
    }

    const suite =
      subtestStack.length > 0
        ? subtestStack.map((s) => s.name).join(" / ")
        : "default";
    const name = rest || top?.name || `test-${testLineMatch[2] ?? results.length + 1}`;

    let status: TestStatus;
    if (directiveType === "SKIP") {
      status = "skipped";
    } else if (directiveType === "TODO") {
      status = isOk ? "passed" : "skipped";
    } else {
      status = isOk ? "passed" : "failed";
    }

    results.push({
      suite,
      name,
      status,
      durationMs,
      message: status === "passed" ? undefined : (yamlMessage ?? directiveReason),
    });
  }

  return {
    runId,
    format: "tap",
    source,
    results,
  };
}

function normalizeJsonStatus(raw: unknown): TestStatus {
  const s = String(raw ?? "").toLowerCase();
  if (s === "passed" || s === "pass" || s === "ok") {
    return "passed";
  }
  if (s === "skipped" || s === "skip" || s === "pending" || s === "todo" || s === "disabled") {
    return "skipped";
  }
  return "failed";
}

export function parseJsonReport(
  jsonText: string,
  runId = "json-run",
  source?: string,
): NormalizedTestRun {
  const parsed = JSON.parse(jsonText) as Record<string, unknown> | unknown[];
  const results: TestCaseResult[] = [];
  let resolvedRunId = runId;
  let timestamp: string | undefined;

  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        results.push({
          suite: typeof rec.suite === "string" ? rec.suite : "default",
          name: typeof rec.name === "string" ? rec.name : "unnamed",
          status: normalizeJsonStatus(rec.status),
          durationMs:
            typeof rec.durationMs === "number" && Number.isFinite(rec.durationMs)
              ? rec.durationMs
              : 0,
          message: typeof rec.message === "string" ? rec.message : undefined,
        });
      }
    }
  } else if (parsed && typeof parsed === "object") {
    if (typeof parsed.runId === "string") {
      resolvedRunId = parsed.runId;
    }
    if (typeof parsed.timestamp === "string") {
      timestamp = parsed.timestamp;
    }

    if (Array.isArray(parsed.results)) {
      for (const item of parsed.results) {
        if (item && typeof item === "object") {
          const rec = item as Record<string, unknown>;
          results.push({
            suite: typeof rec.suite === "string" ? rec.suite : "default",
            name: typeof rec.name === "string" ? rec.name : "unnamed",
            status: normalizeJsonStatus(rec.status),
            durationMs:
              typeof rec.durationMs === "number" && Number.isFinite(rec.durationMs)
                ? rec.durationMs
                : 0,
            message: typeof rec.message === "string" ? rec.message : undefined,
          });
        }
      }
    } else if (Array.isArray(parsed.testResults)) {
      // Jest / Vitest JSON output shape
      for (const fileResult of parsed.testResults) {
        if (!fileResult || typeof fileResult !== "object") {
          continue;
        }
        const fileRec = fileResult as Record<string, unknown>;
        const fileName =
          typeof fileRec.name === "string" ? fileRec.name : "default";
        const assertions = Array.isArray(fileRec.assertionResults)
          ? fileRec.assertionResults
          : [];
        for (const a of assertions) {
          if (!a || typeof a !== "object") {
            continue;
          }
          const ar = a as Record<string, unknown>;
          const ancestors = Array.isArray(ar.ancestorTitles)
            ? ar.ancestorTitles.filter((x): x is string => typeof x === "string")
            : [];
          const suite = ancestors.length > 0 ? ancestors.join(" / ") : fileName;
          const name =
            typeof ar.title === "string"
              ? ar.title
              : typeof ar.fullName === "string"
                ? ar.fullName
                : "unnamed";
          const failureMessages = Array.isArray(ar.failureMessages)
            ? ar.failureMessages.filter((x): x is string => typeof x === "string")
            : [];
          results.push({
            suite,
            name,
            status: normalizeJsonStatus(ar.status),
            durationMs:
              typeof ar.duration === "number" && Number.isFinite(ar.duration)
                ? ar.duration
                : 0,
            message: failureMessages.length > 0 ? failureMessages[0] : undefined,
          });
        }
      }
    } else {
      throw new Error("Unsupported JSON test report structure");
    }
  } else {
    throw new Error("JSON test report must be an object or array");
  }

  return {
    runId: resolvedRunId,
    format: "json",
    source,
    timestamp,
    results,
  };
}

export function detectReportFormat(
  content: string,
  filePath?: string,
): ReportFormat {
  const trimmed = content.trimStart();
  if (trimmed.startsWith("<")) {
    return "junit";
  }
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return "json";
  }
  if (
    /^TAP version \d+/im.test(trimmed) ||
    /^(ok|not ok)\s+\d*\s*/m.test(trimmed) ||
    /^\d+\.\.\d+/m.test(trimmed)
  ) {
    return "tap";
  }
  if (filePath) {
    const lower = filePath.toLowerCase();
    if (lower.endsWith(".xml")) return "junit";
    if (lower.endsWith(".json")) return "json";
    if (lower.endsWith(".tap")) return "tap";
  }
  throw new Error(
    `Unable to detect test report format${filePath ? ` for ${filePath}` : ""}`,
  );
}

export function parseTestReport(
  content: string,
  options?: { format?: ReportFormat; runId?: string; source?: string },
): NormalizedTestRun {
  const format =
    options?.format ?? detectReportFormat(content, options?.source);
  const runId = options?.runId ?? options?.source ?? `${format}-run`;

  switch (format) {
    case "junit":
      return parseJunitXml(content, runId, options?.source);
    case "tap":
      return parseTap(content, runId, options?.source);
    case "json":
      return parseJsonReport(content, runId, options?.source);
  }
}
