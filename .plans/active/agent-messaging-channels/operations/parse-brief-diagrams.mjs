#!/usr/bin/env node
// One-shot check for PRD-1089: parses every Mermaid block in ../technical-brief.md with the docs
// site's own mermaid under jsdom. The loader is copied from scripts/docs/mermaid-parse.test.mjs.
//
//   node .plans/active/agent-messaging-channels/operations/parse-brief-diagrams.mjs
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");
const BRIEF = path.resolve(import.meta.dirname, "../technical-brief.md");

async function loadMermaid() {
  const { JSDOM } = await import("jsdom");
  const require = createRequire(realpathSync(path.join(REPO_ROOT, "docs/node_modules/@docusaurus/theme-mermaid/package.json")));
  const specifier = require.resolve("mermaid");
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  for (const key of ["DOMParser", "Element", "HTMLElement", "SVGElement", "Node", "NodeFilter", "MutationObserver", "getComputedStyle", "requestAnimationFrame"]) {
    if (!(key in globalThis) && key in dom.window) globalThis[key] = dom.window[key];
  }
  const mermaid = (await import(specifier)).default;
  mermaid.initialize({ startOnLoad: false });
  const { version } = JSON.parse(readFileSync(path.join(path.dirname(specifier), "../package.json"), "utf8"));
  return { mermaid, version };
}

const { mermaid, version } = await loadMermaid();
const markdown = readFileSync(BRIEF, "utf8");
const fences = markdown.match(/^```mermaid/gm)?.length ?? 0;
let parsed = 0;
let failed = 0;
console.log(`mermaid ${version}`);
for (const match of markdown.matchAll(/```mermaid\n([\s\S]*?)```/g)) {
  const before = markdown.slice(0, match.index);
  const heading = before.match(/^#{2,} .+$/gm)?.at(-1)?.replace(/^#+ /, "");
  const line = before.split("\n").length;
  try {
    const { diagramType } = await mermaid.parse(match[1], { suppressErrors: false });
    parsed += 1;
    console.log(`pass  line ${line}  ${diagramType}  ${heading}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL  line ${line}  ${heading}\n${error.message}`);
  }
}
console.log(`${fences} fences, ${parsed} parsed, ${failed} failed`);
process.exit(fences > 0 && failed === 0 && parsed === fences ? 0 : 1);
