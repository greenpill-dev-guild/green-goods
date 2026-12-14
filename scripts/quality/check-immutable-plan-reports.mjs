#!/usr/bin/env node
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseBaseArgs, resolveGitBase, runGit } from "../lib/git-guardrails.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(scriptPath), "../..");
const datedReportPattern = /^\.plans\/(?:[^/]+\/)*reports\/(?:[^/]+\/)*[^/]*\d{4}-\d{2}-\d{2}.*\.md$/;

/** Whether a repository path is a dated Plan Hub report, which never changes once it exists. */
export function isDatedPlanReport(path) {
  return datedReportPattern.test(path);
}
const liveReportPattern = /^\.plans\/(active|backlog|ideas)\/([^/]+)\/reports\/(.+)$/;
const archivedReportPattern = /^\.plans\/archive\/([^/]+)\/reports\/(.+)$/;

function statusDetails(statusToken) {
  const status = statusToken[0];
  const similarityMatch = /^(?:R|C)(\d+)$/.exec(statusToken);
  return {
    status,
    ...(similarityMatch ? { similarity: Number(similarityMatch[1]) } : {}),
  };
}

export function parseNameStatus(output) {
  if (output.includes("\0")) {
    const fields = output.split("\0");
    const entries = [];
    for (let index = 0; index < fields.length && fields[index]; ) {
      const statusField = fields[index++];
      const [statusToken, inlinePath] = statusField.split("\t", 2);
      const details = statusDetails(statusToken);
      const { status } = details;
      if (status === "R" || status === "C") {
        const oldPath = inlinePath ?? fields[index++];
        entries.push({ ...details, oldPath, path: fields[index++] });
      } else {
        entries.push({ ...details, path: inlinePath ?? fields[index++] });
      }
    }
    return entries;
  }
  const entries = [];
  for (const line of output.split(/\r?\n/)) {
    if (!line) continue;
    const fields = line.split("\t");
    const details = statusDetails(fields[0]);
    const { status } = details;
    if ((status === "R" || status === "C") && fields.length >= 3) {
      entries.push({ ...details, oldPath: fields[1], path: fields[2] });
    } else if (fields.length >= 2) {
      entries.push({ ...details, path: fields[1] });
    }
  }
  return entries;
}

function isCanonicalArchiveMove(entry) {
  if (entry.status !== "R" || entry.similarity !== 100 || !entry.oldPath || !entry.path) {
    return false;
  }
  const source = liveReportPattern.exec(entry.oldPath);
  const destination = archivedReportPattern.exec(entry.path);
  return Boolean(
    source &&
      destination &&
      source[2] === destination[1] &&
      source[3] === destination[2],
  );
}

/**
 * A hub promoted between live stages (ideas, backlog, active) carries its reports with it. The move
 * keeps each report byte for byte, in the same hub under the same name, so it is not an edit.
 */
function isCanonicalStageMove(entry) {
  if (entry.status !== "R" || entry.similarity !== 100 || !entry.oldPath || !entry.path) {
    return false;
  }
  const source = liveReportPattern.exec(entry.oldPath);
  const destination = liveReportPattern.exec(entry.path);
  return Boolean(
    source &&
      destination &&
      source[1] !== destination[1] &&
      source[2] === destination[2] &&
      source[3] === destination[3],
  );
}

const liveStatusPattern = /^(\.plans\/(?:active|backlog|ideas)\/[^/]+)\/status\.json$/;

/**
 * Maps each renamed live hub to its new folder, read from its status.json rename in the same diff. A
 * hub that also loses a file is being archived, not renamed, even when git pairs its status.json with
 * another hub's.
 */
function renamedHubs(entries) {
  const renames = new Map();
  const shrinking = new Set();
  for (const entry of entries) {
    if (entry.status === "D") {
      const hub = hubPrefixPattern.exec(entry.path);
      if (hub) shrinking.add(hub[1]);
      continue;
    }
    if (entry.status !== "R" || !entry.oldPath || !entry.path) continue;
    const from = liveStatusPattern.exec(entry.oldPath);
    const to = liveStatusPattern.exec(entry.path);
    if (from && to && from[1] !== to[1]) renames.set(from[1], to[1]);
  }
  for (const hub of shrinking) renames.delete(hub);
  return renames;
}

/**
 * A hub renamed to a new slug carries its reports with it. The move keeps each report byte for byte,
 * under the same name, into the folder its status.json moved to, so it is not an edit.
 */
function isCanonicalHubRename(entry, hubRenames) {
  if (entry.status !== "R" || entry.similarity !== 100 || !entry.oldPath || !entry.path) {
    return false;
  }
  const source = liveReportPattern.exec(entry.oldPath);
  const destination = liveReportPattern.exec(entry.path);
  if (!source || !destination || source[3] !== destination[3]) return false;
  const sourceHub = `.plans/${source[1]}/${source[2]}`;
  const destinationHub = `.plans/${destination[1]}/${destination[2]}`;
  return hubRenames.get(sourceHub) === destinationHub;
}

const hubPrefixPattern = /^(\.plans\/[^/]+\/[^/]+)\//;

function hubOfStatusDeletion(entryPath) {
  const segments = entryPath.split("/");
  if (segments.length === 4 && segments[0] === ".plans" && segments[3] === "status.json") {
    return segments.slice(0, 3).join("/");
  }
  return null;
}

export function immutableReportViolations(entries) {
  const retiredHubs = new Set();
  for (const entry of entries) {
    if (entry.status !== "D") continue;
    const hub = hubOfStatusDeletion(entry.path);
    if (hub) retiredHubs.add(hub);
  }
  const hubRenames = renamedHubs(entries);
  const failures = [];
  for (const entry of entries) {
    if (entry.status === "A" || entry.status === "C") continue;
    const historicalPath = entry.oldPath ?? entry.path;
    if (
      isCanonicalArchiveMove(entry) ||
      isCanonicalStageMove(entry) ||
      isCanonicalHubRename(entry, hubRenames)
    ) {
      continue;
    }
    if (entry.status === "D") {
      const hubOfEntry = hubPrefixPattern.exec(historicalPath);
      if (hubOfEntry && retiredHubs.has(hubOfEntry[1])) continue;
    }
    if (isDatedPlanReport(historicalPath)) {
      failures.push(`${entry.status}: ${historicalPath}`);
    }
  }
  return failures;
}

function main() {
  try {
    const args = parseBaseArgs(process.argv.slice(2));
    const base = resolveGitBase({
      repoRoot,
      explicitBase: args.base,
      environmentVariables: ["PLAN_REPORTS_BASE_REF", "GUIDANCE_BASE_REF"],
    });
    const entries = [
      ...(base
        ? parseNameStatus(
            runGit(repoRoot, [
              "diff",
              "--name-status",
              "-z",
              "--find-renames",
              `${base}...HEAD`,
              "--",
              ".plans",
            ]).stdout,
          )
        : []),
      ...parseNameStatus(
        runGit(repoRoot, ["diff", "--name-status", "-z", "--find-renames", "HEAD", "--", ".plans"])
          .stdout,
      ),
    ];
    const failures = immutableReportViolations(entries);
    if (failures.length > 0) {
      console.error(`check-immutable-plan-reports: ${failures.length} immutable report change(s):`);
      for (const failure of failures) console.error(`- ${failure}`);
      console.error(
        "Restore the historical report and record the correction or closure in the hub's plan.todo.md, the pull request or Linear.",
      );
      process.exit(1);
    }
    console.log("check-immutable-plan-reports: existing dated reports are unchanged.");
  } catch (error) {
    console.error(`check-immutable-plan-reports: ${error.message}`);
    process.exit(2);
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(scriptPath)) main();
