#!/usr/bin/env node
// Ontology drift gate: cross-checks packages/shared/src/ontology/green-goods-ontology.json
// against Solidity enums, the indexer GraphQL schema, shared TypeScript vocabularies,
// the EAS schema config, projection evidence, and generated glossary; regenerates three artifacts
// with --generate. Zero dependencies beyond the Node standard library on purpose —
// the CI workflow runs it without installing anything, and the ci-gate matcher relies
// on that by excluding package.json/bun.lock from its path filter.
//
// Exit codes: 0 = clean; 1 = drift (unlisted finding, stale baseline entry, spec
// arrival, stale generated artifact); 2 = infrastructure (missing/unparseable
// sidecar, baseline, or anchor; in CI, a checkout without develop's history).

import { execFileSync } from "node:child_process";
import { existsSync, globSync, readFileSync, realpathSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

import {
  escapeMdxTableCode,
  renderAgentManifest,
  renderMarketingClaimsMdx,
  renderOntologyMdx,
  statusGlossaryLink,
} from "./ontology-render.mjs";

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), "../..");

const SIDECAR_PATH = "packages/shared/src/ontology/green-goods-ontology.json";
const PROJECTIONS_PATH = "packages/shared/src/ontology/green-goods-projections.json";
const AGENT_MANIFEST_PATH = "packages/shared/src/ontology/agent-manifest.generated.json";
const BASELINE_PATH = "scripts/data/ontology-drift-baseline.json";
const LEXICON_PATH = "scripts/data/hypercerts-lexicon-records.json";
const SCHEMAS_JSON_PATH = "packages/contracts/config/schemas.json";
const QA_CATALOG_PATH = "scripts/data/qa-test-catalog.json";
const GLOSSARY_PATH = "docs/docs/reference/glossary.generated.mdx";
const GENERATED_REFERENCE_PATH = "docs/docs/reference/ontology.generated.mdx";
const GENERATED_CLAIMS_PATH = "docs/claims.generated.md";
const CLIENT_GLOSSARY_PATH = "packages/app/src/views/Public/Glossary.tsx";
// Files the checker reads whatever the sidecar says. A change to any of them must start the
// Ontology workflow and select the local ontology check.
export const CHECKER_INPUT_PATHS = [
  SIDECAR_PATH,
  PROJECTIONS_PATH,
  AGENT_MANIFEST_PATH,
  BASELINE_PATH,
  LEXICON_PATH,
  SCHEMAS_JSON_PATH,
  QA_CATALOG_PATH,
  GLOSSARY_PATH,
  GENERATED_REFERENCE_PATH,
  GENERATED_CLAIMS_PATH,
  CLIENT_GLOSSARY_PATH,
];

// Community experiences use the product surface that hosts them.
export const ONTOLOGY_SURFACES = ["admin", "client", "agent", "public", "docs"];

// Declared terms are vocabulary the team defines with no code behind it. They live in
// their own sidecar collection so no chain-backed record can borrow their looser rules.
const CODE_BACKED_SOURCE_STATUSES = ["implemented", "specified"];
const DECLARED_FAMILIES = ["actors", "places", "concepts", "loop", "methods", "outputs", "support", "tools", "knowledge", "quality"];
const DECLARED_TERM_FIELDS = new Set([
  "id", "display", "family", "source_status", "semantic_status", "definition", "owner",
  "lenses", "audience", "publication", "members", "retired_members", "role", "outside_matches", "note",
]);
// The audience term also carries values for records. Every term here is readable by anyone, so it
// is written for the team or for everyone, never for one garden or one partner.
const TERM_AUDIENCES = new Set(["team", "public"]);
// Whether a record of this type may be published on its own. The pack describes; publishing code keeps
// its own list, and the stricter of the two applies.
const PUBLICATIONS = ["with-approval", "undecided", "never"];
// What a withdrawn word keeps, so a record written with it stays readable.
const RETIRED_TERM_FIELDS = ["id", "canonical", "definition", "members", "retired_members", "retired_in", "replaced_by"];
const RETIRED_VALUE_FIELDS = ["id", "display", "retired_in", "replaced_by"];
const isKebabId = (value) => typeof value === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const CODE_ANCHOR_FIELDS = ["layers", "enforced_at", "planned_anchor", "representations", "anchors", "file", "symbol"];
// SKOS mapping strengths: an outside match is a pointer, never a claim of conformance.
const OUTSIDE_MATCH_KINDS = ["exact", "close", "broad", "narrow", "related"];
const OUTSIDE_MATCH_FIELDS = ["vocabulary", "term", "match"];
// A relation kind's end may name an entity, a declared term or one of these.
const RELATION_END_TYPES = ["role", "integration", "*"];
// Two declared role groups restate code: they keep no anchor, but their hats must match it.
const DECLARED_ROLE_MIRRORS = [
  {
    term: "garden-member",
    file: "packages/contracts/src/lib/CommitmentPooling/GuardLib.sol",
    symbol: "isGardenMember",
    read: (source, symbol) => {
      const body = new RegExp(`function ${symbol}\\s*\\([^)]*\\)[^{]*\\{([\\s\\S]*?)\\n\\s*\\}`).exec(stripCode(source))?.[1];
      return body === undefined ? null : [...body.matchAll(/\bis([A-Z][a-z]+)Of\s*\(/g)].map((match) => match[1].toLowerCase());
    },
  },
  {
    term: "app-member-roles",
    file: "packages/shared/src/modules/garden/membership.ts",
    symbol: "MemberRole",
    read: (source, symbol) => parseTsUnion(source, symbol),
  },
];

export const BASELINE_MAX_DAYS = 250;
export const BASELINE_WARN_DAYS = 30;

// Pure text extractors (unit-tested in check-ontology.test.mjs)

export function stripLineComments(text, marker) {
  return text
    .split("\n")
    .map((line) => {
      const index = line.indexOf(marker);
      return index === -1 ? line : line.slice(0, index);
    })
    .join("\n");
}

export function stripBlockComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "");
}

export function evalNumericToken(token) {
  const trimmed = token.trim();
  const shift = /^(\d+)\s*<<\s*(\d+)$/.exec(trimmed);
  if (shift) return Number(shift[1]) << Number(shift[2]);
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  return null;
}

// Remove comments before declaration extraction without changing quoted bytes:
// schema UIDs and registration names depend on the complete literal value.
function stripCode(source) {
  return maskNonCode(source, { preserveStrings: true });
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function sourceContainsSymbol(source, symbol) {
  return new RegExp(`(?<![\\w$])${escapeRegExp(symbol)}(?![\\w$])`).test(stripCode(source));
}

// Whether the file has a test of this name: a Foundry test function, or a plain `it` or `test` with this
// exact title. `it.skip` does not match, because a skipped test proves nothing. A test skipped another way,
// or run only with a flag or an RPC, still matches: the source alone does not show that.
//
// The declaration has to be code that starts its own line, so a sample in a string or a comment does not count.
// Nothing counts in a file the reader is unsure of, and `unsure` says where that was.
function findTest(file, source, name) {
  const language = file.endsWith(".sol") ? "solidity" : /\.[cm]?ts$/.test(file) ? "ts" : "tsx";
  const { tokens, unsure } = readSource(source, language);
  if (unsure !== null) return { found: false, unsure };
  const code = tokens.filter(({ kind }) => kind !== "comment");
  const text = (index) => (code[index] ? source.slice(code[index].start, code[index].end) : "");
  if (language === "solidity") {
    const found = /^(?:test|invariant)/.test(name) && code.some(({ opensLine }, index) =>
      opensLine && text(index) === "function" && text(index + 1) === name && text(index + 2) === "(");
    return { found, unsure };
  }
  // The literal must be the whole first argument. A prefix in a concatenation is not the title.
  const found = code.some(({ opensLine }, index) =>
    opensLine && /^(?:it|test)$/.test(text(index)) && !/^\??\.$/.test(text(index - 1)) && text(index + 1) === "(" &&
    text(index + 3) === "," && code[index + 2].kind === "literal" && decodeLiteral(text(index + 2)) === name);
  return { found, unsure };
}

const CONTROL_ESCAPES = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0" };

// The text a JavaScript string or template stands for, or null when it is neither or the source does not
// settle it: a template with a substitution, or an escape the language refuses.
function decodeLiteral(literal) {
  const quote = literal[0];
  if (!["'", '"', "`"].includes(quote)) return null;
  let settled = true;
  // However the file ends its lines, a template reads each ending as \n.
  const text = literal.slice(1, -1).replace(/\r\n?/g, "\n").replace(
    /\\(?:u\{([\da-fA-F]+)\}|u([\da-fA-F]{4})|x([\da-fA-F]{2})|(0(?!\d)|[^\dux]))|\\[^]|\$\{/g,
    (match, braced, unicode, hex, other) => {
      // A backslash before a line break continues the line and adds nothing.
      if (other !== undefined) return /[\n\u2028\u2029]/.test(other) ? "" : (CONTROL_ESCAPES[other] ?? other);
      const codePoint = Number.parseInt(braced ?? unicode ?? hex, 16);
      if (codePoint <= 0x10ffff) return String.fromCodePoint(codePoint);
      if (match !== "${" || quote === "`") settled = false;
      return match;
    },
  );
  return settled ? text : null;
}

function maskNonCode(source, { language = "tsx", preserveStrings = false } = {}) {
  const masked = source.split("");
  for (const { kind, start, end } of readSource(source, language).tokens) {
    if (kind === "code" || (kind === "literal" && preserveStrings)) continue;
    for (let cursor = start; cursor < end; cursor += 1) {
      if (masked[cursor] !== "\n") masked[cursor] = " ";
    }
  }
  return masked.join("");
}

// What each token looks like. A string or a pattern closes on its own line, and `#!` can only open a file.
const COMMENT = /\/\/.*|\/\*(?:[^]*?\*\/|[^]*)|(?<![^])#!.*/y;
const GRAPHQL_COMMENT = /#.*/y;
const GRAPHQL_BLOCK_STRING = /"""(?:\\"""|[^])*?"""/y;
const QUOTED = /(["'])(?:\\(?:\r\n|[^])|(?!\1)[^\\\n\r])*\1/y;
const PATTERN = /\/(?![*/])(?:\\.|\[(?:\\.|(?![\]\\]).)*\]|(?![/[\\]).)+\/[\w$]*/y;
const NUMBER = /\d\w*\.?\w*/y;
const WORD = /[#@]?(?:[\p{ID_Continue}$\u200c\u200d]|\\u(?:[\da-fA-F]{4}|\{[\da-fA-F]+\}))+/uy;
const MARK = /=>|<<|\+\+|--|!==?|\.{3}|\?\.(?!\d)|[^]/uy;
const TAG_WORD = /[\p{ID_Continue}$-]+/uy;
// How TypeScript tells the type parameters of a function from a tag, in a file that can hold both.
const TYPE_PARAMETERS = /<\s*(?:const\s+)?[\p{ID_Continue}$]+\s*(?:[,=]|extends\s|>\s*\()/uy;

const CLOSED_BY = { "(": ")", "[": "]", "{": "}" };
const TAKES_STATEMENT = new Set(["if", "while", "for", "with", "switch", "catch"]); // after its parentheses
const BEFORE_STATEMENT = new Set(["else", "do", "try", "finally", "catch", "break", "continue", "debugger"]);
const BEFORE_VALUE = new Set(["return", "typeof", "case", "throw", "in", "instanceof", "new", "delete", "extends", "default"]);
// Two of these are names in older scripts, and the third is also a type.
const BEFORE_EITHER = new Set(["await", "yield", "void"]);

// Splits source into comments, literals and pieces of code, in order.
//
// In JavaScript a slash divides after a value and opens a pattern where a value is due. Read one of them the
// wrong way and the quotes after it pair up wrong, so a sample can come out as code and code as a string. So
// this keeps track of the brackets and of what can come next. Where that is not enough, `unsure` is the
// first place with two possible readings, or with something no valid file has.
//
// The language is "ts", "solidity", "graphql", or "tsx" for any script that can hold JSX.
function readSource(source, language) {
  const tokens = [];
  let unsure = null;
  const doubt = (index) => { unsure ??= index; };
  const add = (kind, start, end, opensLine = false) => { tokens.push({ kind, start, end, opensLine }); };
  // Where the pattern ends if it matches at `index`, or null.
  const after = (pattern, index) => {
    pattern.lastIndex = index;
    return pattern.test(source) ? pattern.lastIndex : null;
  };

  // Reads to the end of the file, or to what closes the code: the brace of a substitution or a JSX expression,
  // or the `>` of a tag's type arguments, where every `<` opens a bracket too.
  function readCode(from, closer = "") {
    const brackets = [];
    // What can come next: the start of a "statement", a "value", or an "operator" because a value just ended.
    // "either" is a value or an operator, and the tokens alone do not say which.
    let next = closer === "" ? "statement" : "value";
    let previous = "";
    let opensLine = closer === "";
    let index = from;
    while (index < source.length) {
      const start = index;
      const space = after(/\s+/y, start);
      const comment = space === null ? after(language === "graphql" ? GRAPHQL_COMMENT : COMMENT, start) : null;
      if (space !== null || comment !== null) {
        index = space ?? comment;
        if (comment !== null) add("comment", start, index);
        opensLine ||= /[\n\r\u2028\u2029]/.test(source.slice(start, index));
        continue;
      }

      // Whether a value has to start here, or only could: a type can end at its line without a semicolon.
      const isDue = next === "value" || next === "statement";
      const isPossible = isDue || next === "either" || opensLine;
      const literal = readLiteral(start, isDue, isPossible);
      const element = literal === null && isPossible ? readElement(start, isDue) : null;
      if (literal !== null || element !== null) {
        if (literal !== null) add("literal", start, literal, opensLine);
        else if (!isDue) doubt(start);
        index = literal ?? element;
        [next, previous, opensLine] = ["operator", "", false];
        continue;
      }

      const word = after(NUMBER, start) ?? after(WORD, start);
      index = word ?? after(MARK, start);
      add("code", start, index, opensLine);
      const text = source.slice(start, index);
      const bracket = brackets.at(-1);
      if (word !== null) {
        const isProperty = previous === "." || previous === "?.";
        // In `for (const of of list)` the first is a name.
        const isLoopOf = text === "of" && bracket?.after === "for" && /^(?:operator|either)$/.test(next) && !/^(?:const|let|var)$/.test(previous);
        if (isProperty) next = "operator";
        else if (BEFORE_EITHER.has(text)) next = "either";
        else if (BEFORE_STATEMENT.has(text)) next = "statement";
        else next = BEFORE_VALUE.has(text) || isLoopOf ? "value" : "operator";
        // `for await (` is still a `for`, and a property named `if` is no `if`.
        if (previous !== "for" || text !== "await") previous = isProperty ? "" : text;
      } else {
        const closedBy = text === "<" && closer === ">" ? ">" : CLOSED_BY[text];
        if (closedBy !== undefined) {
          let then = "operator";
          if (text === "(" && TAKES_STATEMENT.has(previous)) then = "statement";
          if (text === "{") {
            // A block, or else an object, unless a word, a colon or a new line leaves room for both.
            if (next === "statement" || previous === "=>") then = "statement";
            else if (next !== "value" || opensLine || /^[:\w]/.test(previous)) then = "either";
          }
          brackets.push({ closedBy, after: previous, then });
          next = text === "{" ? "statement" : "value";
        } else if (")]}".includes(text) || (text === ">" && closer === ">")) {
          if (bracket === undefined && text === closer) return index;
          if (bracket?.closedBy !== text) doubt(start);
          next = brackets.pop()?.then ?? "either";
        } else if (text === ";") next = bracket?.closedBy === ")" ? "value" : "statement";
        else if (text === "." || text === "?.") next = "operator";
        else if (text === ">") next = "either"; // it compares, or it closes a type
        // After a value and on its line these belong to that value. Anywhere else they start one.
        else if (!["++", "--", "!"].includes(text) || opensLine || next === "statement") next = "value";
        // Scripts that are not modules take these for comments.
        if (source.startsWith("<!--", start) || (opensLine && source.startsWith("-->", start))) doubt(start);
        previous = text;
      }
      opensLine = false;
    }
    if (closer !== "" || brackets.length > 0) doubt(source.length);
    return source.length;
  }

  // Where the string, template or pattern at `start` ends, or null when there is none.
  function readLiteral(start, isDue, isPossible) {
    const character = source[start];
    if (character === '"' || (character === "'" && language !== "graphql")) {
      const end = (language === "graphql" ? after(GRAPHQL_BLOCK_STRING, start) : null) ?? after(QUOTED, start);
      if (end === null) doubt(start);
      return end;
    }
    if (language === "solidity" || language === "graphql") return null;
    if (character === "`") return readTemplate(start);
    if (character !== "/") return null;
    const end = after(PATTERN, start);
    // A slash opens a pattern where a value is due, and divides where none is possible.
    if (isDue ? end === null : isPossible && end !== null) doubt(start);
    return isDue ? end : null;
  }

  // A template can hold code, and that code can hold another template. All of it is one literal.
  function readTemplate(start) {
    const before = tokens.length;
    let index = start + 1;
    while (index < source.length && source[index] !== "`") {
      if (source[index] === "\\") index += 2;
      else if (source.startsWith("${", index)) index = readCode(index + 2, "}");
      else index += 1;
    }
    tokens.length = before;
    if (index >= source.length) doubt(start);
    return Math.min(index + 1, source.length);
  }

  // Where the JSX element at `start` ends, or null when there is none. Type parameters look like a tag at first,
  // but never read as an element, because page text cannot hold the `>` or `}` that follows them.
  function readElement(start, isDue) {
    if (language !== "tsx" || source[start] !== "<") return null;
    const before = { length: tokens.length, unsure };
    const end = readTag(start);
    if (end !== null) return end;
    [tokens.length, unsure] = [before.length, before.unsure];
    if (isDue && after(TYPE_PARAMETERS, start) === null) doubt(start);
    return null;
  }

  function readTag(start) {
    add("code", start, start + 1);
    let [name, index] = readTagName(start + 1);
    if (source[index] === "<") index = skipBlank(readCode(index + 1, ">"));
    while (source[index] !== ">") {
      // An attribute has no escapes, and can run over several lines.
      const quoted = after(/"[^"]*"|'[^']*'/y, index);
      if (quoted !== null) add("literal", index, quoted);
      if (source[index] === "/") {
        index = skipBlank(index + 1);
        return source[index] === ">" ? index + 1 : null;
      }
      if (source[index] === "{") index = readCode(index + 1, "}");
      else if (source[index] === "<") index = readTag(index);
      else index = quoted ?? after(/[\p{ID_Continue}$:-]+|=/uy, index);
      if (index === null) return null;
      index = skipBlank(index);
    }
    index += 1;
    for (;;) {
      const text = after(/[^<>{}]+/y, index);
      if (text !== null) add("literal", index, text);
      index = text ?? index;
      if (source[index] === "{") index = readCode(index + 1, "}");
      else if (source[index] !== "<") return null;
      else {
        const before = tokens.length;
        const slash = skipBlank(index + 1);
        if (source[slash] === "/") {
          // Babel takes `<//` for a comment after the `<`, and TypeScript for a comment after `</`.
          if (source.startsWith("<//", index)) doubt(index);
          const [closingName, end] = readTagName(slash + 1);
          return closingName === name && source[end] === ">" ? end + 1 : null;
        }
        tokens.length = before;
        index = readTag(index);
      }
      if (index === null) return null;
    }
  }

  // A tag's name, and where the next thing in the tag starts. Spaces and comments can surround its dots.
  function readTagName(start) {
    let name = "";
    let index = skipBlank(start);
    let end = after(TAG_WORD, index);
    while (end !== null) {
      name += source.slice(index, end);
      index = skipBlank(end);
      end = after(/[.:]$/.test(name) ? TAG_WORD : /[.:]/y, index); // another word is an attribute
    }
    return [name, index];
  }

  // Passes the spaces and comments inside a tag.
  function skipBlank(start) {
    let index = start;
    for (;;) {
      const comment = after(COMMENT, index);
      if (comment !== null) add("comment", index, comment);
      const end = comment ?? after(/\s+/y, index);
      if (end === null) return index;
      index = end;
    }
  }

  readCode(0);
  return { tokens, unsure };
}

export function checkEntityAnchorSymbols(ontology, sourceOf) {
  const errors = [];
  let checked = 0;
  for (const entity of ontology.entities) {
    const anchors = [
      ...(entity.layers?.solidity ?? []).map((anchor) => ({ ...anchor, layer: "solidity" })),
      ...(entity.layers?.shared ?? []).map((anchor) => ({ ...anchor, layer: "shared" })),
      ...(entity.layers?.indexer ? [{
        file: entity.layers.indexer.file, symbol: entity.layers.indexer.type, layer: "indexer",
      }] : []),
    ];
    for (const anchor of anchors) {
      const source = sourceOf(anchor.file);
      if (source === null) continue; // sourceOf records missing-file infrastructure failures.
      checked += 1;
      const code = maskNonCode(source, { language: { indexer: "graphql", solidity: "solidity" }[anchor.layer] });
      const declaration = anchor.layer === "indexer" ? "type" : anchor.kind === "value"
        ? "(?:function|const|let)" : "(?:interface|type|class|enum|contract|struct|library)";
      const body = anchor.layer === "indexer" ? "(?=\\s*(?:\\{|@|implements\\b))"
        : anchor.kind === "value" ? "" : "(?=\\s*(?:[<{=]|extends\\b|implements\\b|is\\b))";
      const matches = [...code.matchAll(new RegExp(`\\b${declaration}\\s+${escapeRegExp(anchor.symbol)}(?![\\w$])${body}`, "g"))];
      if (!matches.some((match) => anchor.layer !== "shared" ||
          !/\bimport\s*$/.test(stripCode(source).slice(0, match.index)))) {
        errors.push(`[anchor-symbol] entity "${entity.id}" no longer declares ${anchor.symbol} in ${anchor.file}`);
      }
    }
  }
  return { errors, checked };
}

export function parseSolidityEnum(source, symbol) {
  const match = new RegExp(`enum\\s+${symbol}\\s*\\{([\\s\\S]*?)\\}`).exec(stripCode(source));
  if (!match) return null;
  return match[1]
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function parseGraphqlEnum(source, symbol) {
  const match = new RegExp(`enum\\s+${symbol}\\s*\\{([\\s\\S]*?)\\}`).exec(stripLineComments(source, "#"));
  if (!match) return null;
  return match[1]
    .split(/\s+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function parseTsNumericEnum(source, symbol) {
  const match = new RegExp(`enum ${symbol}\\s*\\{([\\s\\S]*?)\\}`).exec(stripCode(source));
  if (!match) return null;
  const body = match[1];
  const members = [];
  const values = [];
  let nextImplicit = 0;
  for (const raw of body.split(",")) {
    const entry = raw.trim();
    if (!entry) continue;
    const eq = entry.indexOf("=");
    if (eq === -1) {
      members.push(entry);
      values.push(nextImplicit);
      nextImplicit += 1;
      continue;
    }
    const name = entry.slice(0, eq).trim();
    const value = evalNumericToken(entry.slice(eq + 1));
    if (value === null) return { members: null, values: null, unparseable: entry };
    members.push(name);
    values.push(value);
    nextImplicit = value + 1;
  }
  return { members, values };
}

export function parseTsStringEnum(source, symbol) {
  const match = new RegExp(`enum ${symbol}\\s*\\{([\\s\\S]*?)\\}`).exec(stripCode(source));
  if (!match) return null;
  const members = [];
  for (const raw of match[1].split(",")) {
    const entry = raw.trim();
    if (!entry) continue;
    const parsed = /^([A-Za-z_$][\w$]*)\s*=\s*["']([^"']+)["']$/.exec(entry);
    if (!parsed) return { members: null, unparseable: entry };
    if (parsed[1] !== parsed[2]) return { members: null, unparseable: entry };
    members.push(parsed[1]);
  }
  return { members };
}

export function parseTsUnion(source, symbol) {
  const match = new RegExp(`type ${symbol}\\s*=([\\s\\S]*?);`).exec(stripCode(source));
  if (!match) return null;
  return [...match[1].matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);
}

export function parseTsInterfaceKeys(source, symbol) {
  const match = new RegExp(`interface ${symbol}\\s*(?:extends [^{]+)?\\{([\\s\\S]*?)\\n\\}`).exec(stripCode(source));
  if (!match) return null;
  const keys = [];
  for (const line of match[1].split("\n")) {
    const key = /^\s*(?:readonly\s+)?([A-Za-z_$][\w$]*)\s*\??:/.exec(line);
    if (key) keys.push(key[1]);
  }
  return keys;
}

function skipQuoted(source, start) {
  const quote = source[start];
  for (let index = start + 1; index < source.length; index += 1) {
    if (source[index] === "\\") index += 1;
    else if (source[index] === quote) return index;
  }
  return source.length;
}

function closingDelimiter(source, start, opening, closing) {
  let depth = 0;
  for (let index = start; index < source.length; index += 1) {
    if ('"\'`'.includes(source[index])) index = skipQuoted(source, index);
    else if (source[index] === opening) depth += 1;
    else if (source[index] === closing && --depth === 0) return index;
  }
  return -1;
}

function extractObjectBody(source, symbol) {
  const code = stripCode(source);
  const declaration = new RegExp(`\\bconst\\s+${escapeRegExp(symbol)}(?![\\w$])`).exec(maskNonCode(code));
  if (!declaration) return null;
  let depth = 0;
  for (let index = declaration.index + declaration[0].length; index < code.length; index += 1) {
    const character = code[index];
    if ('"\'`'.includes(character)) index = skipQuoted(code, index);
    else if ("{[(".includes(character)) depth += 1;
    else if ("}])".includes(character)) depth -= 1;
    else if (character === ";" && depth === 0) return null;
    else if (character === "=" && code[index + 1] !== ">" && depth === 0) {
      const start = index + 1 + /^\s*/.exec(code.slice(index + 1))[0].length;
      if (code[start] !== "{") return null;
      const end = closingDelimiter(code, start, "{", "}");
      return end === -1 ? null : code.slice(start + 1, end);
    }
  }
  return null;
}

export function parseTsObjectKeys(source, symbol) {
  const body = extractObjectBody(source, symbol);
  if (body === null) return null;
  const keys = [];
  const values = [];
  let allNumeric = true;
  for (const entryMatch of body.matchAll(/(?:^|\n)\s*(?:\[?["']?)([\w$]+)(?:["']?\]?)\s*:\s*([^,\n]+)/g)) {
    keys.push(entryMatch[1]);
    const value = evalNumericToken(entryMatch[2].trim().replace(/,$/, ""));
    if (value === null) allNumeric = false;
    values.push(value);
  }
  return { keys, values: allNumeric ? values : null };
}

export function parseTsObjectValues(source, symbol) {
  const body = extractObjectBody(source, symbol);
  if (body === null) return null;
  return [...body.matchAll(/:\s*["']([^"']*)["']/g)].map((m) => m[1]);
}

export function parseTsReadonlyArray(source, symbol) {
  const match = new RegExp(`const ${symbol}[^=]*=\\s*\\[([\\s\\S]*?)\\]`).exec(stripCode(source));
  if (!match) return null;
  return [...match[1].matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);
}

export function extractQuotedConstant(source, symbol) {
  const code = stripCode(source);
  const declarations = [...maskNonCode(code).matchAll(new RegExp(`\\bstring\\b[^;{}]*\\bconstant\\s+${escapeRegExp(symbol)}\\s*=`, "g"))];
  if (declarations.length !== 1) return null;
  const declaration = declarations[0];
  const value = /^\s*"((?:\\.|[^"\\])*)"\s*;/.exec(code.slice(declaration.index + declaration[0].length));
  return value ? value[1] : null;
}

export function checkStandaloneSchemaRegistration(schema, source) {
  const fatal = [];
  const diffs = [];
  const code = stripCode(source);
  const compact = (value) => value.replace(/\s+/g, "");
  const fields = extractQuotedConstant(code, schema.source_symbol);
  if (fields === null) fatal.push(`could not extract quoted constant ${schema.source_symbol}`);
  else {
    // The registry hashes the schema bytes, including separator whitespace.
    const expected = schema.fields.map((field) => `${field.type} ${field.name}`).join(", ");
    if (fields !== expected) diffs.push(`registration string expected "${expected}" found "${fields}"`);
  }
  const registration = schema.registration;
  if (!registration) return { fatal: [...fatal, "missing registration metadata"], diffs };
  const name = extractQuotedConstant(code, registration.name_symbol);
  if (name === null) fatal.push(`could not extract quoted constant ${registration.name_symbol}`);
  else if (name !== schema.name) diffs.push(`name expected "${schema.name}" found "${name}"`);
  const revocableConstants = [...maskNonCode(code).matchAll(new RegExp(`\\bbool\\b[^;{}]*\\bconstant\\s+${escapeRegExp(registration.revocable_symbol)}\\s*=\\s*(true|false)\\s*;`, "g"))];
  const revocable = revocableConstants[0];
  if (revocableConstants.length !== 1) fatal.push(`expected one boolean constant ${registration.revocable_symbol}; found ${revocableConstants.length}`);
  else if ((revocable[1] === "true") !== schema.revocable) {
    diffs.push(`revocable expected ${schema.revocable} found ${revocable[1]}`);
  }

  // Standalone schema sources register exactly one declared schema. Additional
  // registrations require an explicit extension, rather than selecting a lucky match.
  const calls = [...maskNonCode(code).matchAll(/\.register\s*\(/g)];
  if (calls.length !== 1) fatal.push(`expected one register call; found ${calls.length}`);
  else {
    const start = code.indexOf("(", calls[0].index);
    const end = closingDelimiter(code, start, "(", ")");
    if (end === -1) fatal.push("could not parse register call arguments");
    else {
      const args = [];
      let argumentStart = start + 1;
      let depth = 0;
      for (let index = argumentStart; index < end; index += 1) {
        const character = code[index];
        if ('"\'`'.includes(character)) index = skipQuoted(code, index);
        else if ("{[(".includes(character)) depth += 1;
        else if ("}])".includes(character)) depth -= 1;
        else if (character === "," && depth === 0) {
          args.push(compact(code.slice(argumentStart, index)));
          argumentStart = index + 1;
        }
      }
      args.push(compact(code.slice(argumentStart, end)));
      if (args.length !== 3) fatal.push(`register call requires three arguments; found ${args.length}`);
      else {
        for (const [index, label, expected] of [
          [0, "schema", schema.source_symbol],
          [1, "resolver", compact(registration.resolver_argument)],
          [2, "revocable", registration.revocable_symbol],
        ]) {
          if (args[index] !== expected) diffs.push(`registration ${label} argument expected "${expected}" found "${args[index]}"`);
        }
      }
    }
  }
  return { fatal, diffs };
}

export function parseTsPropertyUnion(source, container, property) {
  const match = new RegExp(`interface ${container}\\s*(?:extends [^{]+)?\\{([\\s\\S]*?)\\n\\}`).exec(stripCode(source));
  if (!match) return null;
  // Line-anchored so `substatus:` can never satisfy a lookup for `status`.
  const propertyMatch = new RegExp(`(?:^|\\n)\\s*(?:readonly\\s+)?${property}\\s*\\??:\\s*([^;]+);`).exec(match[1]);
  if (!propertyMatch) return null;
  return [...propertyMatch[1].matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);
}

export function normalizeDocText(text) {
  return text
    .replace(/<TermAnchor id="[^"]+" \/>/g, "")
    .replace(/<a\s+id=["\'][^"\']+["\']><\/a>/g, "")
    .replaceAll("&#96;", "")
    .replaceAll("&amp;", "&")
    .replaceAll("**", "")
    .replaceAll("*", "")
    .replaceAll("`", "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function splitTableRow(line) {
  // Split on unescaped pipes only, then unescape \| back to a literal pipe.
  return line.split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll("\\|", "|"));
}

export function parseGlossaryTable(source, sectionHeading) {
  const headingMatch = new RegExp(`^## ${sectionHeading}\\s*$`, "m").exec(source);
  if (!headingMatch) return null;
  const rest = source.slice(headingMatch.index);
  const nextHeading = /\n## (?!#)/.exec(rest.slice(1));
  const sectionEnd = nextHeading ? nextHeading.index + 1 : -1;
  const section = sectionEnd === -1 ? rest : rest.slice(0, sectionEnd);
  const rows = [];
  const lines = section.split("\n").filter(line => line.startsWith("|"));
  const header = lines.length ? splitTableRow(lines[0]).map(normalizeDocText) : [];
  const surfacesIndex = header.findIndex(label => label === "Surfaces" || label === "Allowed surfaces");
  const definitionIndex = header.findIndex(label => label === "Definition" || label === "Why it is not an entity");
  for (const line of lines.slice(1)) {
    const cells = splitTableRow(line);
    if (cells.length < 4) continue;
    const name = normalizeDocText(cells[1]);
    if (!name || /^[-: ]+$/.test(name)) continue;
    rows.push({ name, surfaces: normalizeDocText(cells[surfacesIndex] ?? ""), definition: cells[definitionIndex] ?? "" });
  }
  return rows;
}

/**
 * Docusaurus heading slug: lowercase, punctuation dropped, runs of anything else
 * collapsed to a single dash. Matches the anchors already linked from the docs
 * (`#smart-account-account-abstraction`, `#mdr-media-details-review`).
 */
export function slugifyHeading(text) {
  return normalizeDocText(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Every `### Term` heading in one level-two glossary section, with its effective
 * anchor (an explicit `{#id}` wins over the slugified heading). Null when the
 * section is absent.
 */
function parseSectionTermHeadings(source, sectionPattern) {
  const headingMatch = sectionPattern.exec(source);
  if (!headingMatch) return null;
  const rest = source.slice(headingMatch.index);
  const nextHeading = /\n## (?!#)/.exec(rest.slice(1));
  const sectionEnd = nextHeading ? nextHeading.index + 1 : -1;
  const section = sectionEnd === -1 ? rest : rest.slice(0, sectionEnd);
  const out = [];
  for (const line of section.split("\n")) {
    const match = /^### (.+?)\s*$/.exec(line);
    if (!match) continue;
    const explicit = /\{#([A-Za-z0-9_-]+)\}\s*$/.exec(match[1]);
    const display = normalizeDocText(match[1].replace(/\s*\{#[A-Za-z0-9_-]+\}\s*$/, ""));
    out.push({ display, anchor: explicit ? explicit[1] : slugifyHeading(display) });
  }
  return out;
}

/** The Term Reference section's headings: the formal definitions of the remaining vocabulary. */
export function parseTermReferenceHeadings(source) {
  return parseSectionTermHeadings(source, /^## Term Reference[^\n]*$/m);
}

/**
 * Every community term heading, including the legacy formal section when present.
 * Either section can stand alone during the migration; a page with neither fails.
 */
export function parseGlossaryTermHeadings(source) {
  const reference = parseTermReferenceHeadings(source);
  const everyday = parseSectionTermHeadings(source, /^## Everyday terms[^\n]*$/m);
  if (reference === null && everyday === null) return null;
  return [...(everyday ?? []), ...(reference ?? [])];
}

/** Public heading and explicit targets. Docusaurus strips IDs from H1 headings. */
export function parseGlossaryAnchors(source) {
  const anchors = new Set();
  for (const line of source.split("\n")) {
    const match = /^#{2,6} (.+?)\s*$/.exec(line);
    if (!match) continue;
    const explicit = /\{#([A-Za-z0-9_-]+)\}\s*$/.exec(match[1]);
    anchors.add(
      explicit ? explicit[1] : slugifyHeading(match[1].replace(/\s*\{#[A-Za-z0-9_-]+\}\s*$/, ""))
    );
  }
  for (const match of source.matchAll(/<a\s+id=["']([A-Za-z0-9_-]+)["']\s*><\/a>/g)) {
    anchors.add(match[1]);
  }
  for (const match of source.matchAll(/<TermAnchor id="([A-Za-z0-9_-]+)"(?: to="[^"]+")? \/>/g)) anchors.add(match[1]);
  return anchors;
}

/** The client's own editorial term list: id plus the docs anchor it deep-links to. */
export function parseClientGlossaryTerms(source) {
  const arrayMatch = /const TERMS: readonly GlossaryTerm\[\] = \[([\s\S]*?)\n\] as const;/.exec(source);
  if (!arrayMatch) return null;
  const out = [];
  for (const block of arrayMatch[1].split(/\n\s*\{/)) {
    const id = /\bid:\s*"([^"]+)"/.exec(block);
    const docsPath = /\bdocsPath:\s*"([^"]+)"/.exec(block);
    if (!id || !docsPath) continue;
    out.push({ id: id[1], docsPath: docsPath[1] });
  }
  return out;
}

export function parseCanonicalEntityCounts(source) {
  return [...source.matchAll(/\b(\d+) canonical concepts\b/g)].map((match) => Number(match[1]));
}

export function parseCapitalsNote(source) {
  const match = /canonical machine ordering is the `Capital` enum: ([^\n]+)/.exec(source);
  if (!match) return null;
  return [...match[1].matchAll(/([A-Za-z]+) \((\d+)\)/g)].map((m) => ({
    name: m[1],
    value: Number(m[2]),
  }));
}

export function titleCase(screaming) {
  return screaming.charAt(0).toUpperCase() + screaming.slice(1).toLowerCase();
}

// Comparison + baseline reconciliation (pure)

export function compareMembers(expected, actual, options = {}) {
  const diffs = [];
  const expectedSet = new Set(expected);
  const actualSet = new Set(actual);
  const missing = expected.filter((m) => !actualSet.has(m));
  const extra = actual.filter((m) => !expectedSet.has(m));
  if (missing.length) diffs.push(`missing [${missing.join(", ")}]`);
  if (extra.length) diffs.push(`unexpected [${extra.join(", ")}]`);
  const duplicates = actual.filter((m, i) => actual.indexOf(m) !== i);
  if (duplicates.length) diffs.push(`duplicate members [${[...new Set(duplicates)].join(", ")}]`);
  if (!missing.length && !extra.length && options.ordered) {
    // NUL-joined comparison: members like "Cookie Jar" contain spaces, so a
    // space join would let ["X", "X X"] vs ["X X", "X"] concatenate identically
    // and mask an order difference.
    if (expected.join("\u0000") !== actual.join("\u0000")) {
      diffs.push(`order expected [${expected.join(", ")}] found [${actual.join(", ")}]`);
    }
  }
  if (options.expectedValues) {
    if (!options.actualValues) {
      // Declared values MUST be verifiable — a single computed entry must not
      // silently switch off ordinal checking for the whole declaration.
      diffs.push("values declared in the sidecar but not statically extractable from the source");
    } else {
      const expectedByName = new Map(expected.map((name, i) => [name, options.expectedValues[i]]));
      for (let i = 0; i < actual.length; i += 1) {
        const name = actual[i];
        if (!expectedByName.has(name)) continue;
        const want = expectedByName.get(name);
        const got = options.actualValues[i];
        if (want !== got) diffs.push(`value ${name} expected ${want} found ${got}`);
      }
    }
  }
  return diffs;
}

export function reconcileBaseline(findings, baseline, today) {
  const errors = [];
  const warnings = [];
  const entries = baseline.entries ?? [];

  const seenIds = new Set();
  const seenSubjects = new Set();
  for (const entry of entries) {
    if (seenIds.has(entry.id)) errors.push(`baseline: duplicate entry id "${entry.id}"`);
    seenIds.add(entry.id);
    // Two entries sharing guard+subject would shadow each other in the
    // reconciliation maps (last one wins; the first is never detail-checked
    // and never reported stale) — reject the shape outright.
    const subjectKey = `${entry.guard}\n${entry.subject}`;
    if (seenSubjects.has(subjectKey)) {
      errors.push(`baseline: duplicate guard+subject "${entry.guard} ${entry.subject}" (entry ${entry.id})`);
    }
    seenSubjects.add(subjectKey);
    if (!entry.owner) errors.push(`baseline ${entry.id}: missing owner`);
    if (!entry.note || entry.note.length < 12) {
      errors.push(`baseline ${entry.id}: note must be at least 12 characters`);
    }
    const expires = new Date(`${entry.expires}T00:00:00Z`);
    if (Number.isNaN(expires.getTime())) {
      errors.push(`baseline ${entry.id}: invalid expires date "${entry.expires}"`);
      continue;
    }
    const days = Math.floor((expires.getTime() - today.getTime()) / 86_400_000);
    if (days < 0) errors.push(`baseline ${entry.id}: expired on ${entry.expires} — fix the drift or consciously renew`);
    else if (days > BASELINE_MAX_DAYS) {
      errors.push(`baseline ${entry.id}: expires more than ${BASELINE_MAX_DAYS} days out (${entry.expires})`);
    } else if (days <= BASELINE_WARN_DAYS) {
      warnings.push(`baseline ${entry.id}: expires in ${days} day(s) (${entry.expires})`);
    }
  }

  // NUL separator: guard and subject values can never contain it.
  const keyOf = (item) => `${item.guard}\u0000${item.subject}`;
  const entriesByKey = new Map(entries.map((entry) => [keyOf(entry), entry]));
  const findingsByKey = new Map(findings.map((finding) => [keyOf(finding), finding]));

  let matched = 0;
  for (const finding of findings) {
    const entry = entriesByKey.get(keyOf(finding));
    if (!entry) {
      errors.push(
        `unlisted drift — [${finding.guard}] ${finding.subject} @ ${finding.file}: ${finding.detail} — fix it or add a baseline entry with owner/expires/note`
      );
      continue;
    }
    if (entry.detail !== finding.detail) {
      errors.push(
        `baseline ${entry.id}: detail changed (drift on top of drift) — baseline has "${entry.detail}" but the checker found "${finding.detail}"`
      );
      continue;
    }
    matched += 1;
  }
  for (const entry of entries) {
    if (!findingsByKey.has(keyOf(entry))) {
      errors.push(`stale baseline entry ${entry.id} (${entry.guard} ${entry.subject}): the drift is fixed — delete the entry`);
    }
  }
  return { errors, warnings, matched };
}

function readRepoFile(relPath, fatal) {
  const abs = path.join(REPO_ROOT, relPath);
  if (!existsSync(abs)) {
    fatal.push(`missing file: ${relPath}`);
    return null;
  }
  return readFileSync(abs, "utf8");
}

export function collectAnchorFiles(ontology) {
  const files = new Set();
  for (const integration of ontology.integrations ?? []) {
    files.add(integration.contract_source);
    for (const file of integration.additional_sources ?? []) files.add(file);
  }
  for (const entity of ontology.entities) {
    for (const anchor of entity.layers?.solidity ?? []) if (typeof anchor?.file === "string") files.add(anchor.file);
    if (entity.layers?.indexer) files.add(entity.layers.indexer.file);
    for (const anchor of entity.layers?.shared ?? []) if (typeof anchor?.file === "string") files.add(anchor.file);
    if (entity.layers?.docs) files.add(entity.layers.docs);
    if (entity.spec_source) files.add(entity.spec_source);
  }
  for (const vocabulary of ontology.vocabularies) {
    if (vocabulary.spec_source) files.add(vocabulary.spec_source);
    for (const rep of vocabulary.representations) files.add(rep.file);
    for (const mapping of vocabulary.mappings ?? []) {
      if (mapping.code_anchor) files.add(mapping.code_anchor);
    }
  }
  for (const schema of Object.values(ontology.schemas)) {
    if (schema.source) files.add(schema.source);
    if (schema.spec_source) files.add(schema.spec_source);
    if (schema.resolver) files.add(schema.resolver);
  }
  for (const constraint of ontology.constraints) {
    if (constraint.spec_source) files.add(constraint.spec_source);
    for (const anchor of constraint.enforced_at) files.add(anchor.file);
    // checkRuleProof explains a malformed list, so this only has to survive one.
    if (Array.isArray(constraint.tested_by)) {
      for (const entry of constraint.tested_by) if (typeof entry?.file === "string") files.add(entry.file);
    }
    for (const hole of constraint.holes) for (const anchor of hole.anchors) files.add(anchor.file);
  }
  for (const machine of ontology.state_machines) {
    if (machine.spec_source) files.add(machine.spec_source);
    for (const anchor of machine.enforced_at ?? []) files.add(anchor.file);
  }
  for (const watch of ontology.pattern_watches) files.add(watch.file);
  for (const issue of ontology.known_issues) for (const anchor of issue.anchors) files.add(anchor);
  // The declared role groups that restate code are checked against these files too.
  for (const mirror of DECLARED_ROLE_MIRRORS) {
    if ((ontology.declared_terms ?? []).some((term) => term.id === mirror.term)) files.add(mirror.file);
  }
  return files;
}

// A rule can name the tests that prove it. Each one has to be there.
export function checkRuleTests(ontology, sourceOf) {
  const errors = [];
  let checked = 0;
  for (const constraint of ontology.constraints) {
    for (const { file, test } of constraint.tested_by ?? []) {
      checked += 1;
      const source = sourceOf(file);
      if (source === null) continue; // sourceOf records missing-file infrastructure failures.
      const { found, unsure } = findTest(file, source, test);
      if (found) continue;
      errors.push(unsure === null
        ? `[rule-test] constraint "${constraint.id}" names a test the gate cannot find in ${file}: ${test}`
        : `[rule-test] constraint "${constraint.id}" names a test in ${file}, but the gate cannot tell code from text at line ${source.slice(0, unsure).split("\n").length}: ${test}`);
    }
  }
  return { errors, checked };
}

// A rule counts as checked once it names its test. It then also says where it applies, and points at
// the symbol that enforces it, because nothing notices when line numbers move.
function checkRuleProof(constraint, layers, errors) {
  const { tested_by: tests, applies_to: appliesTo } = constraint;
  if (tests === undefined && appliesTo === undefined) return;
  const label = `constraint ${constraint.id}`;
  if (constraint.source_status === "specified") errors.push(`${label}: a rule nobody has built cannot name a test`);
  if (tests === undefined || appliesTo === undefined) {
    errors.push(`${label}: tested_by and applies_to go together`);
    return;
  }
  const isText = (value) => typeof value === "string" && value.trim() !== "";
  if (!Array.isArray(tests) || !tests.length || !tests.every((entry) => isText(entry?.file) && isText(entry?.test))) {
    errors.push(`${label}: tested_by must name at least one test, each with a file and a test name`);
    return;
  }
  if (!Array.isArray(appliesTo) || !appliesTo.length) errors.push(`${label}: applies_to must name at least one layer`);
  else {
    for (const layer of appliesTo) {
      if (!layers.has(layer)) errors.push(`${label}: applies_to "${layer}" is not a value of the layer term`);
    }
    if (tests.some(({ file }) => file.endsWith(".sol")) && !appliesTo.includes("public-chain")) {
      errors.push(`${label}: a rule proved by a contract test applies to the public-chain layer`);
    }
  }
  if (!constraint.enforced_at.length) errors.push(`${label}: a rule that names its test must say which symbol enforces it`);
  for (const anchor of constraint.enforced_at) {
    if (!anchor.symbol) errors.push(`${label}: a rule that names its test needs a symbol for ${anchor.file}, not line numbers`);
  }
}

export function collectPlannedAnchors(ontology) {
  const entries = [];
  for (const vocabulary of ontology.vocabularies) {
    if (vocabulary.source_status === "specified" && vocabulary.planned_anchor) {
      entries.push({ kind: "vocabulary", id: vocabulary.id, anchor: vocabulary.planned_anchor });
    }
  }
  for (const constraint of ontology.constraints) {
    if (constraint.source_status === "specified" && constraint.planned_anchor) {
      entries.push({ kind: "constraint", id: constraint.id, anchor: constraint.planned_anchor });
    }
  }
  for (const machine of ontology.state_machines) {
    if (machine.source_status === "specified" && machine.planned_anchor) {
      entries.push({ kind: "state machine", id: machine.id, anchor: machine.planned_anchor });
    }
  }
  return entries;
}

export function collectProjectionFiles(projections) {
  const files = new Set();
  for (const capability of projections.capabilities ?? []) {
    for (const evidence of capability.evidence ?? []) files.add(evidence.file);
    for (const chain of Object.values(capability.chains ?? {})) {
      for (const evidence of chain.evidence ?? []) files.add(evidence.file);
    }
  }
  for (const claim of projections.marketing_claims ?? []) {
    if (!Array.isArray(claim.evidence)) continue;
    for (const evidence of claim.evidence) {
      if (typeof evidence?.file === "string" && evidence.file.trim()) files.add(evidence.file);
    }
  }
  // A record status names the files that prove it, and the check confirms each exists.
  for (const term of projections.community_terms ?? []) {
    if (term.status === undefined) continue;
    for (const file of term.source_of_truth ?? []) if (typeof file === "string" && file.trim()) files.add(file);
  }
  // A journey step names the code that hosts it, a file or a folder, and the check confirms it exists.
  for (const journey of projections.persona_journeys ?? []) {
    for (const engagement of journey.engagements ?? []) {
      for (const file of engagement.code ?? []) if (typeof file === "string" && file.trim()) files.add(file);
    }
  }
  return files;
}

// Docs publish by their frontmatter slug, which can differ from the source filename.
// This gate also runs on a clean Node checkout before any docs packages are installed.
function publishedGuidePages(root) {
  const docs = path.join(root, "docs/docs");
  const pages = new Map();
  for (const file of globSync("**/*.{md,mdx}", { cwd: docs, exclude: ["**/_*", "**/_*/**"] })) {
    const source = readFileSync(path.join(docs, file), "utf8");
    const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source);
    if (!header || /^(?:unlisted|draft):[ \t]+true[ \t]*(?:#.*)?\r?$/im.test(header[1])) continue;
    const slug = /^slug:[ \t]+(["']?)(\/(?!\/)[^\s"'?#]*)\1[ \t]*(?:#.*)?\r?$/m.exec(header[1]);
    if (slug) pages.set(slug[2].replace(/\/$/, "") || "/", `docs/docs/${file}`);
  }
  return pages;
}

function publishedGuideRoutes(root) {
  return new Set(publishedGuidePages(root).keys());
}

// The docs pages a record status's guide link opens; the check confirms each is published.
export function collectStatusGuideFiles(root, projections) {
  const pages = publishedGuidePages(root);
  const files = new Set();
  for (const term of projections.community_terms ?? []) {
    if (term.status === undefined) continue;
    const page = pages.get(statusLinkTarget(term.guide)?.route);
    if (page) files.add(page);
  }
  return files;
}

function isStatusEvidenceFile(root, file) {
  if (typeof file !== "string" || !file.trim() || file !== file.trim() || /[\\\0]/.test(file)) return false;
  if (path.isAbsolute(file) || file.split("/").some((part) => !part || part === "." || part === "..")) return false;
  try {
    const target = realpathSync(path.join(root, file));
    return target.startsWith(realpathSync(root) + path.sep) && statSync(target).isFile();
  } catch (error) {
    if (["ENOENT", "ENOTDIR", "ELOOP", "ENAMETOOLONG"].includes(error.code)) return false;
    throw error;
  }
}

function statusLinkTarget(link) {
  if (typeof link !== "string" || !/^\/(?!\/)/.test(link) || /[\s?\\\0]/.test(link)) return null;
  const [pathname, hash, ...extra] = link.split("#");
  const route = pathname.replace(/\/$/, "") || "/";
  if (extra.length || hash === "" || pathname.includes("//") || /(?:^|\/)\.{1,2}(?:\/|$)/.test(pathname)) return null;
  try {
    return { route, anchor: hash === undefined ? null : decodeURIComponent(hash) };
  } catch (error) {
    if (error instanceof URIError) return null;
    throw error;
  }
}

// Components can emit IDs absent from the MDX source. Verify the links agents receive
// against the built pages, including the glossary anchor on every status.
export async function checkBuiltStatusLinks(terms, buildDir) {
  const errors = [];
  const documents = new Map();
  for (const term of terms) {
    if (term.status === undefined) continue;
    for (const [kind, link] of [["guide", term.guide], ["glossary", statusGlossaryLink(term.id)]]) {
      const target = statusLinkTarget(link);
      if (!target) {
        errors.push(`status ${term.id}: invalid ${kind} link`);
        continue;
      }
      const { route, anchor } = target;
      const htmlPath = path.join(buildDir, `${route === "/" ? "index" : route.slice(1)}.html`);
      if (!statSync(htmlPath, { throwIfNoEntry: false })?.isFile()) {
        errors.push(`status ${term.id}: ${kind} page ${route} is missing from the Docs build`);
        continue;
      }
      if (anchor === null) continue;
      if (!documents.has(route)) {
        const { JSDOM } = await import("jsdom");
        documents.set(route, JSDOM.fragment(readFileSync(htmlPath, "utf8")));
      }
      if (!documents.get(route).getElementById(anchor)) {
        errors.push(`status ${term.id}: ${kind} fragment is missing from the rendered page: ${link}`);
      }
    }
  }
  return errors;
}

// 2026-02-30 has the right shape, but no such day: it parses as 2 March, so compare the round trip.
function isCalendarDate(value) {
  const time = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value) : Number.NaN;
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function checkProjectionIntegrity(ontology, projections, fileExists, root = REPO_ROOT) {
  const errors = [];
  const entityRefs = new Set(ontology.entities.map((entity) => `entity:${entity.id}`));
  const personaRefs = new Set(ontology.personas.map((persona) => `persona:${persona.id}`));
  const termRefs = new Set([...entityRefs, ...personaRefs]);
  const availability = new Set([
    "available",
    "deployed-not-available",
    "in-build",
    "planned",
    "vision",
  ]);
  const capabilityAxes = {
    implementation: new Set(["implemented", "partial", "not-implemented", "not-applicable"]),
    deployment: new Set(["deployed", "not-deployed", "not-applicable"]),
    activation: new Set(["active", "inactive", "not-applicable"]),
    integration: new Set(["integrated", "partial", "not-integrated", "not-applicable"]),
  };
  const unique = (label, values) => {
    const seen = new Set();
    for (const value of values) {
      if (seen.has(value)) errors.push(`${label}: duplicate "${value}"`);
      seen.add(value);
    }
  };

  unique("capabilities", projections.capabilities.map((item) => item.ref));
  unique("human concepts", projections.human_concepts.map((item) => item.ref));

  // The query seam resolves a ref, id, display name or alias to one term. Two terms
  // sharing a lookup would make one of them unreachable, so each label names one concept.
  const aliasesByRef = new Map(projections.human_concepts.map((concept) => [concept.ref, concept.aliases ?? []]));
  const lookups = new Map();
  for (const [kind, records] of [
    ["entity", ontology.entities],
    ["persona", ontology.personas],
    ["declared", ontology.declared_terms ?? []],
  ]) {
    for (const record of records) {
      const ref = `${kind}:${record.id}`;
      const labels = [ref, record.id, record.display, ...(aliasesByRef.get(ref) ?? [])];
      for (const key of new Set(labels.map((label) => String(label ?? "").trim().toLowerCase()))) {
        if (!key) continue;
        const owner = lookups.get(key);
        if (owner && owner !== ref) errors.push(`lookup "${key}" resolves to both ${owner} and ${ref}`);
        else lookups.set(key, ref);
      }
    }
  }
  unique("marketing claims", projections.marketing_claims.map((item) => item.id));
  const statusKeys = [];
  const statusTerms = (projections.community_terms ?? []).filter((term) => term.status !== undefined);
  const guides = statusTerms.length ? publishedGuideRoutes(root) : new Set();
  for (const term of statusTerms) {
    for (const field of ["meaning", "example"]) {
      if (typeof term[field] !== "string" || !term[field].trim()) errors.push(`status ${term.id}: ${field} must be nonblank text`);
    }
    const target = statusLinkTarget(term.guide);
    if (!target || !guides.has(target.route)) {
      errors.push(`status ${term.id}: guide must link to a published docs route`);
    }
    if (!Array.isArray(term.source_of_truth) || !term.source_of_truth.length) {
      errors.push(`status ${term.id}: source_of_truth must list at least one evidence file`);
    } else {
      for (const file of term.source_of_truth) {
        if (!isStatusEvidenceFile(root, file)) errors.push(`status ${term.id}: source_of_truth must name an existing repository file: ${JSON.stringify(file)}`);
      }
    }
    const { label, record } = term.status ?? {};
    if (![label, record].every((value) => typeof value === "string" && value.trim() && value === value.trim())) {
      errors.push(`status ${term.id}: supply a label and record without surrounding whitespace`);
      continue;
    }
    statusKeys.push(JSON.stringify([label.toLowerCase(), record.toLowerCase()]));
  }
  unique("record statuses", statusKeys);

  const capabilityRefs = new Set(projections.capabilities.map((item) => item.ref));
  const capabilityByRef = new Map(projections.capabilities.map((item) => [item.ref, item]));
  for (const ref of entityRefs) {
    if (!capabilityRefs.has(ref)) errors.push(`capabilities: missing ${ref}`);
  }
  for (const capability of projections.capabilities) {
    if (!entityRefs.has(capability.ref)) errors.push(`capability ${capability.ref}: unknown entity`);
    if (!availability.has(capability.availability)) {
      errors.push(`capability ${capability.ref}: invalid availability "${capability.availability}"`);
    }
    for (const [axis, allowed] of Object.entries(capabilityAxes)) {
      if (!allowed.has(capability[axis])) {
        errors.push(`capability ${capability.ref}: invalid ${axis} "${capability[axis]}"`);
      }
    }
    if (
      capability.availability === "available" &&
      (capability.deployment !== "deployed" ||
        capability.activation !== "active" ||
        capability.integration !== "integrated")
    ) {
      errors.push(`capability ${capability.ref}: available requires deployed, active, and integrated`);
    }
    if (capability.availability === "deployed-not-available" && capability.deployment !== "deployed") {
      errors.push(`capability ${capability.ref}: deployed-not-available requires deployed`);
    }
    if (!isCalendarDate(capability.verified_at)) {
      errors.push(`capability ${capability.ref}: verified_at must be YYYY-MM-DD`);
    }
    if (!capability.evidence?.length) errors.push(`capability ${capability.ref}: evidence is required`);

    for (const [chainId, chain] of Object.entries(capability.chains ?? {})) {
      const label = `capability ${capability.ref} chain ${chainId}`;
      if (!/^\d+$/.test(chainId) || Number(chainId) <= 0) {
        errors.push(`${label}: chain id must be a positive integer`);
      }
      if (!availability.has(chain.availability)) {
        errors.push(`${label}: invalid availability "${chain.availability}"`);
      }
      for (const axis of ["deployment", "activation", "integration"]) {
        if (!capabilityAxes[axis].has(chain[axis])) {
          errors.push(`${label}: invalid ${axis} "${chain[axis]}"`);
        }
      }
      if (
        chain.availability === "available" &&
        (chain.deployment !== "deployed" ||
          chain.activation !== "active" ||
          chain.integration !== "integrated")
      ) {
        errors.push(`${label}: available requires deployed, active, and integrated`);
      }
      if (chain.availability === "deployed-not-available" && chain.deployment !== "deployed") {
        errors.push(`${label}: deployed-not-available requires deployed`);
      }
      if (!isCalendarDate(chain.verified_at)) {
        errors.push(`${label}: verified_at must be YYYY-MM-DD`);
      }
      if (!chain.evidence?.length) errors.push(`${label}: evidence is required`);
    }
  }

  const humanRefs = new Set(projections.human_concepts.map((item) => item.ref));
  for (const ref of termRefs) {
    if (!humanRefs.has(ref)) errors.push(`human concepts: missing ${ref}`);
  }
  const aliasOwner = new Map();
  for (const concept of projections.human_concepts) {
    if (!termRefs.has(concept.ref)) errors.push(`human concept ${concept.ref}: unknown term`);
    for (const field of ["plain_name", "why_it_matters", "example"]) {
      if (!concept[field]?.trim()) errors.push(`human concept ${concept.ref}: ${field} is required`);
    }
    for (const alias of concept.aliases ?? []) {
      const key = alias.toLowerCase();
      const previous = aliasOwner.get(key);
      if (previous && previous !== concept.ref) {
        errors.push(`human concept alias "${alias}" is ambiguous between ${previous} and ${concept.ref}`);
      }
      aliasOwner.set(key, concept.ref);
    }
  }

  for (const claim of projections.marketing_claims) {
    if (!availability.has(claim.maturity)) {
      errors.push(`marketing claim ${claim.id}: invalid maturity "${claim.maturity}"`);
    }
    if (!claim.safe_wording?.trim()) errors.push(`marketing claim ${claim.id}: safe_wording is required`);
    if (!Array.isArray(claim.evidence) || !claim.evidence.length) {
      errors.push(`marketing claim ${claim.id}: evidence is required`);
    } else {
      for (const [index, evidence] of claim.evidence.entries()) {
        const entry = `marketing claim ${claim.id}: evidence entry ${index + 1}`;
        if (typeof evidence?.file !== "string" || !evidence.file.trim()) {
          errors.push(`${entry} needs a nonblank file path`);
        }
        if (typeof evidence?.note !== "string" || !evidence.note.trim()) {
          errors.push(`${entry} (${evidence?.file ?? "no file"}) needs a nonblank note`);
        }
      }
    }
    if (!isCalendarDate(claim.verified_at)) {
      errors.push(`marketing claim ${claim.id}: verified_at must be YYYY-MM-DD`);
    }
    for (const ref of claim.term_refs ?? []) {
      if (!termRefs.has(ref)) errors.push(`marketing claim ${claim.id}: unknown term ${ref}`);
      const capability = capabilityByRef.get(ref);
      if (claim.maturity === "available" && capability && capability.availability !== "available") {
        errors.push(
          `marketing claim ${claim.id}: available claim references ${ref} at ${capability.availability}`
        );
      }
    }
  }

  // Persona journeys: what each persona does, when, and on which surfaces. Every persona has
  // exactly one, and an interaction that is built must say where it happens and point at its code.
  // The code paths are pointers for readers, checked for existence whenever this gate runs. They
  // are not capability evidence, so they stay out of the evidence list the Ontology workflow's
  // path filter has to cover: that would rerun the workflow on most view changes.
  const journeys = projections.persona_journeys ?? [];
  unique("persona journeys", journeys.map((item) => item.ref));
  const journeyRefs = new Set(journeys.map((item) => item.ref));
  for (const ref of personaRefs) {
    if (!journeyRefs.has(ref)) errors.push(`persona journeys: missing ${ref}`);
  }
  const surfaces = new Set(ONTOLOGY_SURFACES);
  for (const journey of journeys) {
    const label = `persona journey ${journey.ref}`;
    if (!personaRefs.has(journey.ref)) errors.push(`${label}: unknown persona`);
    if (!journey.context?.trim()) errors.push(`${label}: context is required`);
    if (!journey.engagements?.length) errors.push(`${label}: at least one engagement is required`);
    for (const [index, engagement] of (journey.engagements ?? []).entries()) {
      const row = `${label} engagement ${index + 1}`;
      for (const field of ["when", "what"]) {
        if (!engagement[field]?.trim()) errors.push(`${row}: ${field} is required`);
      }
      for (const surface of engagement.where ?? []) {
        if (!surfaces.has(surface)) errors.push(`${row}: unknown surface "${surface}"`);
      }
      for (const ref of engagement.term_refs ?? []) {
        if (!entityRefs.has(ref)) errors.push(`${row}: unknown term ${ref}`);
      }
      const unbuilt = (engagement.term_refs ?? []).some((ref) =>
        ["planned", "vision"].includes(capabilityByRef.get(ref)?.availability)
      );
      if (!unbuilt && !engagement.where?.length) errors.push(`${row}: where is required once the interaction is built`);
      if (!unbuilt && !engagement.code?.length) errors.push(`${row}: code is required once the interaction is built`);
      for (const file of engagement.code ?? []) {
        if (!fileExists(file)) errors.push(`${row}: code path does not exist: ${file}`);
      }
      if (engagement.guide !== undefined && !/^\/[a-z0-9/-]+$/.test(engagement.guide)) {
        errors.push(`${row}: guide must be a docs route such as /community/gardener-guide/joining-a-garden`);
      }
    }
  }

  for (const file of collectProjectionFiles(projections)) {
    if (!fileExists(file)) errors.push(`projection evidence does not exist: ${file}`);
  }
  return errors;
}

export function checkQaCatalogRoles(ontology, catalog) {
  const errors = [];
  const allowed = new Set(["any", "none", ...ontology.personas.map((persona) => persona.id)]);
  for (const qaCase of catalog.cases ?? []) {
    if (!allowed.has(qaCase.role)) {
      errors.push(
        `QA case ${qaCase.id}: role "${qaCase.role}" is not an ontology persona or the any/none sentinel`
      );
    }
  }
  return errors;
}

function vocabularyRepresentation(vocabulary, id) {
  return id === "canonical"
    ? { ...vocabulary.canonical, id, file: SIDECAR_PATH }
    : vocabulary.representations.find((representation) => representation.id === id);
}

function hasCanonicalRepresentation(vocabulary) {
  const canonical = vocabulary.canonical;
  if (vocabulary.representations.some((representation) => compareMembers(
    canonical.members, representation.members,
    { ordered: canonical.ordered && representation.ordered }
  ).length === 0)) return true;

  // A conceptual spelling may have no verbatim live representation. It must then
  // declare a complete one-to-one bridge, including any target-only sentinels.
  return (vocabulary.mappings ?? []).some((mapping) => {
    if (mapping.from !== "canonical" || mapping.kind !== "explicit" ||
        !mapping.total_from || !mapping.bijective || mapping.unmapped_from?.length) return false;
    const target = vocabulary.representations.find((representation) => representation.id === mapping.to);
    if (!target) return false;
    const keys = Object.keys(mapping.pairs ?? {});
    const values = Object.values(mapping.pairs ?? {});
    return compareMembers(canonical.members, keys, { ordered: false }).length === 0 &&
      new Set(values).size === values.length &&
      values.every((value) => target.members.includes(value)) &&
      target.members.every((member) => values.includes(member) || mapping.unmapped_to?.includes(member));
  });
}

function checkDeclaredTerms(ontology, errors) {
  const terms = ontology.declared_terms ?? [];
  if (!Array.isArray(terms)) {
    errors.push("declared_terms must be an array");
    return;
  }
  const outsideIds = new Set();
  for (const vocabulary of ontology.outside_vocabularies ?? []) {
    for (const field of ["id", "display", "url"]) {
      if (typeof vocabulary[field] !== "string" || !vocabulary[field].trim()) {
        errors.push(`outside vocabulary ${vocabulary.id ?? "?"}: ${field} is required`);
      }
    }
    if (typeof vocabulary.url === "string" && !vocabulary.url.startsWith("https://")) {
      errors.push(`outside vocabulary ${vocabulary.id}: url must use https`);
    }
    if (outsideIds.has(vocabulary.id)) errors.push(`outside vocabularies: duplicate id "${vocabulary.id}"`);
    outsideIds.add(vocabulary.id);
  }
  if (terms.length === 0) return;

  // An id names one thing across the whole ontology.
  const taken = new Map();
  for (const [kind, ids] of [
    ["entity", ontology.entities.map((entity) => entity.id)],
    ["persona", ontology.personas.map((persona) => persona.id)],
    ["vocabulary", ontology.vocabularies.map((vocabulary) => vocabulary.id)],
    ["supporting term", ontology.supporting_terms.map((term) => term.id)],
    ["integration", (ontology.integrations ?? []).map((integration) => integration.id)],
    ["constraint", ontology.constraints.map((constraint) => constraint.id)],
    ["state machine", ontology.state_machines.map((machine) => machine.id)],
    ["schema", Object.keys(ontology.schemas)],
  ]) {
    for (const id of ids) if (!taken.has(id)) taken.set(id, kind);
  }
  // The lens and audience terms carry the value lists every declared term draws from.
  const valuesOf = (id) => new Set((terms.find((term) => term.id === id)?.members ?? []).map((member) => member.id));
  const lenses = valuesOf("lens");
  const audiences = valuesOf("audience");
  const hatIds = new Set(
    ontology.vocabularies.find((vocabulary) => vocabulary.id === "garden-role")
      ?.representations.find((representation) => representation.id === "shared-ids")?.members ?? []
  );
  if (lenses.size === 0) errors.push('declared terms need a "lens" term with members');
  if (audiences.size === 0) errors.push('declared terms need an "audience" term with members');

  const seen = new Set();
  for (const term of terms) {
    const label = `declared term ${term.id ?? "?"}`;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(term.id ?? "")) errors.push(`${label}: id must be kebab-case`);
    if (seen.has(term.id)) errors.push(`declared_terms: duplicate id "${term.id}"`);
    seen.add(term.id);
    if (taken.has(term.id)) errors.push(`${label}: reuses the id of ${taken.get(term.id)} ${term.id}`);
    if (RELATION_END_TYPES.includes(term.id)) errors.push(`${label}: id "${term.id}" is reserved for relation-kind ends`);

    const anchors = CODE_ANCHOR_FIELDS.filter((field) => Object.hasOwn(term, field));
    if (anchors.length > 0) {
      errors.push(`${label}: names a code anchor (${anchors.join(", ")}); a declared term has no code behind it`);
    }
    for (const key of Object.keys(term)) {
      if (!DECLARED_TERM_FIELDS.has(key) && !CODE_ANCHOR_FIELDS.includes(key)) errors.push(`${label}: unknown field "${key}"`);
    }
    if (term.source_status !== "declared") errors.push(`${label}: source_status must be "declared"`);
    if (!["canonical", "proposed"].includes(term.semantic_status)) {
      errors.push(`${label}: semantic_status must be canonical or proposed`);
    }
    // Text fields render as one cell and one manifest string; a list or object there would
    // slip past the lens and audience checks below.
    for (const field of ["display", "definition", "owner", "audience"]) {
      const value = term[field];
      if (value === undefined || value === null || (typeof value === "string" && !value.trim())) {
        errors.push(`${label}: ${field} is required`);
      } else if (typeof value !== "string") {
        errors.push(`${label}: ${field} must be text, not a list or object`);
      }
    }
    if (term.lenses === undefined || (Array.isArray(term.lenses) && term.lenses.length === 0)) {
      errors.push(`${label}: lenses is required`);
    } else if (!Array.isArray(term.lenses)) {
      errors.push(`${label}: lenses must be a list of lenses`);
    }
    if (!DECLARED_FAMILIES.includes(term.family)) errors.push(`${label}: family "${term.family}" is not one of the ten families`);

    if (typeof term.owner === "string" && term.owner.trim() && !lenses.has(term.owner)) {
      errors.push(`${label}: owner "${term.owner}" is not a lens`);
    }
    const lensSeen = new Set();
    for (const lens of Array.isArray(term.lenses) ? term.lenses : []) {
      if (!lenses.has(lens)) errors.push(`${label}: lens "${lens}" is not a lens`);
      if (lensSeen.has(lens)) errors.push(`${label}: duplicate lens "${lens}"`);
      lensSeen.add(lens);
    }
    if (term.audience === "private") {
      errors.push(`${label}: audience "private" cannot be declared in this public repository`);
    } else if (typeof term.audience === "string" && term.audience.trim()) {
      if (!audiences.has(term.audience)) errors.push(`${label}: audience "${term.audience}" is not an audience`);
      else if (!TERM_AUDIENCES.has(term.audience)) {
        errors.push(`${label}: audience "${term.audience}" is for records; a term in this public repository is team or public`);
      }
    }

    checkPublication(label, term, errors);
    checkValueLists(label, term, ontology.pack?.version, errors);

    // A role is held by a person or an organization. Inside a garden, a declared role
    // is a group of the six chain hats; outside a garden it holds none.
    if (term.role !== undefined) {
      if (term.family !== "actors") errors.push(`${label}: a role belongs to the actors family`);
      const { scope, hats } = term.role ?? {};
      if (scope === "garden") {
        if (!Array.isArray(hats) || hats.length === 0) errors.push(`${label}: a garden role group names its hats`);
        const hatSeen = new Set();
        for (const hat of Array.isArray(hats) ? hats : []) {
          if (hatSeen.has(hat)) errors.push(`${label}: duplicate hat "${hat}"`);
          else if (!hatIds.has(hat)) errors.push(`${label}: hat "${hat}" is not a garden-role member`);
          hatSeen.add(hat);
        }
      } else if (scope === "outside-garden") {
        if (hats !== undefined) errors.push(`${label}: a role outside a garden holds no hats`);
      } else {
        errors.push(`${label}: role scope must be garden or outside-garden`);
      }
    }

    checkOutsideMatches(label, term.outside_matches, outsideIds, errors);
  }
}

// Every term answers, because a missing value reads as never on a device and would hide an oversight.
function checkPublication(label, { audience, publication }, errors) {
  if (!PUBLICATIONS.includes(publication)) {
    errors.push(`${label}: publication must be one of ${PUBLICATIONS.join(", ")}`);
  } else if (audience === "team" && publication !== "never") {
    errors.push(`${label}: audience "team" is never published, so publication must be never`);
  }
}

// A term's closed list, and the values withdrawn from it. A declared term, an entity that was one
// and a retired term all carry both lists in this shape.
function checkValueLists(label, { members, retired_members: retired }, packVersion, errors) {
  const live = new Set();
  if (members !== undefined) {
    if (!Array.isArray(members) || members.length === 0) {
      errors.push(`${label}: members must list at least one value when declared`);
    } else {
      for (const member of members) {
        if (!isKebabId(member?.id)) errors.push(`${label}: member id "${member?.id}" must be kebab-case`);
        if (typeof member?.display !== "string" || !member.display.trim()) errors.push(`${label}: member ${member?.id} needs a display`);
        if (live.has(member?.id)) errors.push(`${label}: duplicate member "${member?.id}"`);
        live.add(member?.id);
      }
    }
  }
  if (retired === undefined) return;
  if (!Array.isArray(retired) || retired.length === 0) {
    errors.push(`${label}: retired_members must list at least one value when declared`);
    return;
  }
  // An outside checker reads a term with values as a list and one without as a kind of record.
  if (live.size === 0) errors.push(`${label}: retired_members needs members beside it; retire the term when no value is left`);
  const seen = new Set();
  for (const value of retired) {
    const valueLabel = `${label}: retired value ${value?.id ?? "?"}`;
    if (!isKebabId(value?.id)) errors.push(`${valueLabel}: id must be kebab-case`);
    if (typeof value?.display !== "string" || !value.display.trim()) errors.push(`${valueLabel} needs a display`);
    if (live.has(value?.id)) errors.push(`${valueLabel} is still in members`);
    if (seen.has(value?.id)) errors.push(`${label}: duplicate retired value "${value?.id}"`);
    seen.add(value?.id);
    checkRetirement(valueLabel, value ?? {}, { live, retired, kind: "value", fields: RETIRED_VALUE_FIELDS, packVersion }, errors);
  }
}

// When a word was withdrawn and what followed it. `replaced_by` is a pointer, never the meaning, so
// it may name a word that was itself retired later, but following it must come to an end.
function checkRetirement(label, entry, { live, retired, kind, fields, packVersion }, errors) {
  for (const field of Object.keys(entry)) {
    if (!fields.includes(field)) errors.push(`${label}: unknown field "${field}"`);
  }
  if (typeof entry.retired_in !== "string" || !PACK_VERSION.test(entry.retired_in)) {
    errors.push(`${label}: retired_in must read major.minor.patch`);
  } else if (typeof packVersion === "string" && PACK_VERSION.test(packVersion) && compareVersions(entry.retired_in, packVersion) > 0) {
    errors.push(`${label}: retired_in ${entry.retired_in} is after this pack's ${packVersion}`);
  }
  if (entry.replaced_by === undefined) {
    errors.push(`${label}: replaced_by is required; name the ${kind} that follows it, or null when there is none`);
    return;
  }
  const successors = new Map(retired.filter(isRecord).map(({ id, replaced_by: next }) => [id, next]));
  const passed = new Set([entry.id]);
  let next = entry.replaced_by;
  if (next !== null && !live.has(next) && !successors.has(next)) {
    errors.push(`${label}: replaced_by "${next}" names no ${kind}`);
    return;
  }
  while (successors.has(next) && !passed.has(next)) {
    passed.add(next);
    next = successors.get(next);
  }
  if (passed.has(next)) errors.push(`${label}: replaced_by leads back to itself`);
}

// Offline devices and old records outlive a deletion, so a withdrawn term keeps its name, last
// definition and values here. It stays out of the manifest's `terms`, where every entry is usable.
function checkRetiredTerms(ontology, errors) {
  const retired = ontology.retired_terms;
  if (!Array.isArray(retired)) {
    errors.push("retired_terms: must be a list, empty when nothing is retired");
    return;
  }
  const live = new Map([
    ...(ontology.declared_terms ?? []).map(({ id }) => [id, "a declared term"]),
    ...ontology.personas.map(({ id }) => [id, "a persona"]),
    ...ontology.entities.map(({ id }) => [id, "an entity"]),
  ]);
  const seen = new Set();
  for (const [index, entry] of retired.entries()) {
    if (!isRecord(entry)) {
      errors.push(`retired_terms entry ${index + 1}: must be a record`);
      continue;
    }
    const label = `retired term ${entry.id ?? "?"}`;
    if (!isKebabId(entry.id)) errors.push(`${label}: id must be kebab-case`);
    if (seen.has(entry.id)) errors.push(`retired_terms: duplicate id "${entry.id}"`);
    seen.add(entry.id);
    if (live.has(entry.id)) errors.push(`${label}: the id is in use by ${live.get(entry.id)}; a retired id never returns`);
    for (const field of ["canonical", "definition"]) {
      if (typeof entry[field] !== "string" || !entry[field].trim()) errors.push(`${label}: ${field} is required`);
    }
    checkValueLists(label, entry, ontology.pack?.version, errors);
    checkRetirement(label, entry, { live, retired, kind: "term", fields: RETIRED_TERM_FIELDS, packVersion: ontology.pack?.version }, errors);
  }
}

// An outside match points at a term in a declared outside vocabulary. It is a pointer, never a
// claim of conformance, and it changes no other check on the record that carries it.
function checkOutsideMatches(label, matches, outsideIds, errors) {
  if (matches === undefined) return;
  if (!Array.isArray(matches)) {
    errors.push(`${label}: outside_matches must be a list`);
    return;
  }
  const seen = new Set();
  for (const match of matches) {
    const { vocabulary, term, match: strength } = match ?? {};
    for (const key of Object.keys(match ?? {})) {
      if (!OUTSIDE_MATCH_FIELDS.includes(key)) errors.push(`${label}: outside match has unknown field "${key}"`);
    }
    const key = `${vocabulary} ${term}`;
    if (seen.has(key)) errors.push(`${label}: duplicate outside match "${key}"`);
    seen.add(key);
    if (!outsideIds.has(vocabulary)) {
      errors.push(`${label}: outside match vocabulary "${vocabulary}" is not a declared outside vocabulary`);
    }
    if (typeof term !== "string" || !term.trim()) errors.push(`${label}: outside match needs a term`);
    if (!OUTSIDE_MATCH_KINDS.includes(strength)) {
      errors.push(`${label}: outside match "${strength}" must be one of ${OUTSIDE_MATCH_KINDS.join(", ")}`);
    }
  }
}

// A match to the AT Protocol lexicon names a record type that the stated release defines. The names are
// checked in, so this needs no package and no network. It reads `outside_matches` loosely: their shape
// is checkOutsideMatches' to report.
export function checkLexiconMatches(ontology, lexicon) {
  const { vocabulary: id, version, record_types: recordTypes } = lexicon;
  const declared = (ontology.outside_vocabularies ?? []).find((vocabulary) => vocabulary.id === id);
  if (!declared) return [`outside vocabularies: "${id}" is not declared, but ${LEXICON_PATH} lists its record types`];
  const errors = [];
  if (declared.version !== version) {
    errors.push(`outside vocabulary ${id}: version ${declared.version} is not the ${version} that ${LEXICON_PATH} lists; change both together`);
  }
  for (const [kind, terms] of [["entity", ontology.entities], ["declared term", ontology.declared_terms ?? []]]) {
    for (const term of terms) {
      for (const match of Array.isArray(term.outside_matches) ? term.outside_matches : []) {
        if (match?.vocabulary !== id || recordTypes.includes(match.term)) continue;
        errors.push(`${kind} ${term.id}: outside match "${match.term}" is not a record type in ${id} ${version}`);
      }
    }
  }
  return errors;
}

// Garden member is the contracts' isGardenMember and My garden roles is Shared's MemberRole.
// Both stay declared terms, so this keeps their hats from drifting away from the code.
export function checkDeclaredRoleMirrors(ontology, sourceOf) {
  const errors = [];
  for (const { term: id, file, symbol, read } of DECLARED_ROLE_MIRRORS) {
    const term = (ontology.declared_terms ?? []).find((candidate) => candidate.id === id);
    if (!term) {
      errors.push(`declared role mirror: no declared term "${id}"`);
      continue;
    }
    const source = sourceOf(file);
    const actual = source ? read(source, symbol) : null;
    if (!actual || actual.length === 0) {
      errors.push(`declared term ${id}: could not find ${symbol} in ${file}`);
      continue;
    }
    const hats = term.role?.hats ?? [];
    const onlyTerm = hats.filter((hat) => !actual.includes(hat));
    const onlyCode = actual.filter((hat) => !hats.includes(hat));
    const diffs = [
      onlyTerm.length ? `only in the term: [${onlyTerm.join(", ")}]` : "",
      onlyCode.length ? `only in the code: [${onlyCode.join(", ")}]` : "",
    ].filter(Boolean);
    if (diffs.length) errors.push(`declared term ${id}: its hats differ from ${symbol} in ${file} (${diffs.join("; ")})`);
  }
  return errors;
}

// Relationship families group the kinds entities use to link one another. Every kind sits in
// exactly one family and keeps its own name; the families add meaning, never a new link.
function checkRelationshipFamilies(ontology, errors) {
  const used = new Set(ontology.entities.flatMap((entity) => (entity.relationships ?? []).map((link) => link.kind)));
  const families = ontology.relationship_families;
  if (families === undefined) {
    if (used.size > 0) errors.push("entity relationships need relationship_families");
    return;
  }
  const seen = new Set();
  const familyOf = new Map();
  for (const family of Array.isArray(families) ? families : []) {
    const label = `relationship family ${family?.id ?? "?"}`;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(family?.id ?? "")) errors.push(`${label}: id must be kebab-case`);
    if (seen.has(family?.id)) errors.push(`relationship families: duplicate id "${family.id}"`);
    seen.add(family?.id);
    for (const field of ["display", "definition"]) {
      if (typeof family?.[field] !== "string" || !family[field].trim()) errors.push(`${label}: ${field} must be text`);
    }
    if (!["canonical", "proposed"].includes(family?.semantic_status)) {
      errors.push(`${label}: semantic_status must be canonical or proposed`);
    }
    if (!Array.isArray(family?.kinds) || family.kinds.length === 0) {
      errors.push(`${label}: kinds must list at least one kind`);
      continue;
    }
    for (const kind of family.kinds) {
      if (familyOf.has(kind)) errors.push(`${label}: kind "${kind}" is already in family ${familyOf.get(kind)}`);
      else if (!used.has(kind)) errors.push(`${label}: kind "${kind}" is not an entity relationship kind`);
      else familyOf.set(kind, family.id);
    }
  }
  for (const kind of used) {
    if (!familyOf.has(kind)) errors.push(`relationship kind "${kind}" belongs to no family`);
  }
}

// A relation kind links private graph records. Its ends name record types: an entity, a
// declared term, a role (a persona or declared role), an integration, or any type (*).
function checkRelationKinds(ontology, errors) {
  const types = new Set([
    ...ontology.entities.map((entity) => entity.id),
    ...(ontology.declared_terms ?? []).map((term) => term.id),
    ...RELATION_END_TYPES,
  ]);
  const seen = new Set();
  for (const kind of ontology.relation_kinds ?? []) {
    const label = `relation kind ${kind.id ?? "?"}`;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(kind.id ?? "")) errors.push(`${label}: id must be kebab-case`);
    if (seen.has(kind.id)) errors.push(`relation kinds: duplicate id "${kind.id}"`);
    seen.add(kind.id);
    for (const field of ["display", "definition"]) {
      if (typeof kind[field] !== "string" || !kind[field].trim()) errors.push(`${label}: ${field} is required`);
    }
    if (!["canonical", "proposed"].includes(kind.semantic_status)) {
      errors.push(`${label}: semantic_status must be canonical or proposed`);
    }
    for (const end of ["from", "to"]) {
      if (!Array.isArray(kind[end]) || kind[end].length === 0) {
        errors.push(`${label}: ${end} must name at least one type`);
        continue;
      }
      for (const type of kind[end]) {
        if (!types.has(type)) errors.push(`${label}: type "${type}" is not an entity, a declared term, role, integration or *`);
      }
    }
  }
}

// The loop is the spine every lens shares: four steps, each with its season steps, the
// roles that act in them and the entities they touch.
function checkLoop(ontology, errors) {
  const loop = ontology.loop;
  if (loop === undefined) return;
  if (!Array.isArray(loop.steps) || loop.steps.length === 0) {
    errors.push("loop: steps must not be empty");
    return;
  }
  const entityIds = new Set(ontology.entities.map((entity) => entity.id));
  const roleRefs = new Set([
    ...ontology.personas.map((persona) => `persona:${persona.id}`),
    ...(ontology.declared_terms ?? []).filter((term) => term.role).map((term) => `declared:${term.id}`),
  ]);
  const stepIds = new Set();
  const seasonIds = new Set();
  for (const step of loop.steps) {
    const label = `loop step ${step.id ?? "?"}`;
    if (stepIds.has(step.id)) errors.push(`loop: duplicate step id "${step.id}"`);
    stepIds.add(step.id);
    if (typeof step.display !== "string" || !step.display.trim()) errors.push(`${label}: display is required`);
    if (!Array.isArray(step.entities) || step.entities.length === 0) errors.push(`${label}: names no entity`);
    for (const entity of step.entities ?? []) {
      if (!entityIds.has(entity)) errors.push(`${label}: entity "${entity}" does not exist`);
    }
    if (!Array.isArray(step.season_steps) || step.season_steps.length === 0) errors.push(`${label}: names no season step`);
    for (const season of step.season_steps ?? []) {
      const seasonLabel = `loop season step ${season.id ?? "?"}`;
      if (seasonIds.has(season.id)) errors.push(`loop: duplicate season step id "${season.id}"`);
      seasonIds.add(season.id);
      if (typeof season.display !== "string" || !season.display.trim()) errors.push(`${seasonLabel}: display is required`);
      if (!Array.isArray(season.roles) || season.roles.length === 0) errors.push(`${seasonLabel}: names no role`);
      for (const role of season.roles ?? []) {
        if (!roleRefs.has(role.ref)) errors.push(`${seasonLabel}: role "${role.ref}" is not a persona or a declared role`);
        if (typeof role.does !== "string" || !role.does.trim()) errors.push(`${seasonLabel}: role ${role.ref} needs what it does`);
      }
    }
  }
}

export function checkSidecarIntegrity(ontology, fileExists) {
  const errors = [];
  const validSymbol = (symbol) => typeof symbol === "string" && /^[A-Za-z_$][\w$]*$/.test(symbol);
  const uniq = (label, ids) => {
    const seen = new Set();
    for (const id of ids) {
      if (seen.has(id)) errors.push(`${label}: duplicate id "${id}"`);
      seen.add(id);
    }
  };
  uniq("entities", ontology.entities.map((e) => e.id));
  uniq("personas", ontology.personas.map((p) => p.id));
  uniq("vocabularies", ontology.vocabularies.map((v) => v.id));
  uniq("constraints", ontology.constraints.map((c) => c.id));
  uniq("state_machines", ontology.state_machines.map((m) => m.id));
  uniq("pattern_watches", ontology.pattern_watches.map((w) => w.id));
  uniq("known_issues", ontology.known_issues.map((i) => i.id));
  uniq("supporting_terms", ontology.supporting_terms.map((t) => t.id));
  uniq("integrations", (ontology.integrations ?? []).map((integration) => integration.id));
  uniq("integration_matrix rows", ontology.integration_matrix.rows.map((r) => r.ref));

  const vocabularyIds = new Set(ontology.vocabularies.map((v) => v.id));
  const entityIds = new Set(ontology.entities.map((e) => e.id));
  const personaIds = new Set(ontology.personas.map((p) => p.id));
  const schemaKeys = new Set(Object.keys(ontology.schemas));

  const roleVocabulary = ontology.vocabularies.find((v) => v.id === "garden-role");
  const hatIds = new Set(
    roleVocabulary?.representations.find((r) => r.id === "shared-ids")?.members ?? []
  );
  for (const persona of ontology.personas) {
    if (!hatIds.has(persona.hat)) errors.push(`persona ${persona.id}: hat "${persona.hat}" is not a garden-role member`);
  }

  // Surfaces: where a term may legitimately appear. The glossary column is the
  // human mirror; this makes the same fact readable by agents through the manifest.
  const surfaceSet = new Set(ONTOLOGY_SURFACES);
  const checkSurfaces = (label, term) => {
    if (!Array.isArray(term.surfaces) || term.surfaces.length === 0) {
      errors.push(`${label}: surfaces is required and must list at least one surface`);
      return;
    }
    const seen = new Set();
    for (const surface of term.surfaces) {
      if (!surfaceSet.has(surface)) errors.push(`${label}: unknown surface "${surface}"`);
      if (seen.has(surface)) errors.push(`${label}: duplicate surface "${surface}"`);
      seen.add(surface);
    }
  };
  for (const entity of ontology.entities) checkSurfaces(`entity ${entity.id}`, entity);
  for (const persona of ontology.personas) checkSurfaces(`persona ${persona.id}`, persona);

  for (const term of ontology.supporting_terms) {
    for (const field of ["id", "display", "reason"]) {
      if (!term[field]?.trim()) errors.push(`supporting term ${term.id ?? "?"}: ${field} is required`);
    }
  }

  // Only declared terms may be "declared". A chain-backed or code-backed record keeps
  // its strict checks: relabelling it would otherwise read as implemented and pass.
  const relabelMessage = 'source_status "declared" belongs to declared terms; this record stays implemented or specified';
  for (const [kind, records] of [
    ["vocabulary", ontology.vocabularies],
    ["constraint", ontology.constraints],
    ["state machine", ontology.state_machines],
    ["schema", Object.entries(ontology.schemas).map(([id, schema]) => ({ ...schema, id }))],
  ]) {
    for (const record of records) {
      if (record.source_status === "declared") errors.push(`${kind} ${record.id}: ${relabelMessage}`);
      else if (!CODE_BACKED_SOURCE_STATUSES.includes(record.source_status)) {
        errors.push(`${kind} ${record.id}: unknown source_status "${record.source_status}"`);
      }
    }
  }
  for (const [kind, records] of [["entity", ontology.entities], ["persona", ontology.personas]]) {
    for (const record of records) {
      if (record.source_status === "declared") errors.push(`${kind} ${record.id}: ${relabelMessage}`);
      else if (Object.hasOwn(record, "source_status")) errors.push(`${kind} ${record.id}: carries no source_status`);
    }
  }
  checkPackIntegrity(ontology, errors);
  checkDeclaredTerms(ontology, errors);
  checkRetiredTerms(ontology, errors);
  // An entity that was a declared term keeps the audience and values its old records rely on.
  for (const entity of ontology.entities) {
    if (entity.audience !== undefined && !TERM_AUDIENCES.has(entity.audience)) {
      errors.push(`entity ${entity.id}: audience "${entity.audience}" must be team or public`);
    }
    checkPublication(`entity ${entity.id}`, entity, errors);
    checkValueLists(`entity ${entity.id}`, entity, ontology.pack?.version, errors);
  }
  for (const persona of ontology.personas) checkPublication(`persona ${persona.id}`, persona, errors);
  const outsideIds = new Set((ontology.outside_vocabularies ?? []).map((vocabulary) => vocabulary.id));
  for (const entity of ontology.entities) checkOutsideMatches(`entity ${entity.id}`, entity.outside_matches, outsideIds, errors);
  checkRelationshipFamilies(ontology, errors);
  checkLoop(ontology, errors);
  checkRelationKinds(ontology, errors);

  for (const integration of ontology.integrations ?? []) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(integration.id ?? "")) {
      errors.push(`integration ${integration.id ?? "?"}: id must be kebab-case`);
    }
    for (const field of ["display", "definition", "contract_source"]) {
      if (typeof integration[field] !== "string" || integration[field].trim() === "") {
        errors.push(`integration ${integration.id ?? "?"}: ${field} is required`);
      }
    }
    if (!Array.isArray(integration.deployment_fields) || integration.deployment_fields.length === 0) {
      errors.push(`integration ${integration.id ?? "?"}: deployment_fields must not be empty`);
    } else if (new Set(integration.deployment_fields).size !== integration.deployment_fields.length) {
      errors.push(`integration ${integration.id}: deployment_fields contains duplicates`);
    }
    // A field recorded on another network's artifact: { field: { chainId: hostChainId } }.
    for (const [field, hosts] of Object.entries(integration.remote_deployment_fields ?? {})) {
      if (!integration.deployment_fields?.includes(field)) {
        errors.push(`integration ${integration.id}: remote_deployment_fields names ${field}, which is not a deployment field`);
      }
      for (const [chain, host] of Object.entries(hosts ?? {})) {
        if (!/^\d+$/.test(chain) || !Number.isInteger(host) || Number(chain) === host) {
          errors.push(`integration ${integration.id}: remote_deployment_fields.${field} must map a chain id to a different chain id`);
        }
      }
    }
    for (const key of ["indexer_contracts", "additional_sources"]) {
      if (!Array.isArray(integration[key])) {
        errors.push(`integration ${integration.id ?? "?"}: ${key} must be an array`);
      } else if (new Set(integration[key]).size !== integration[key].length) {
        errors.push(`integration ${integration.id}: ${key} contains duplicates`);
      }
    }
    for (const source of [integration.contract_source, ...(integration.additional_sources ?? [])]) {
      if (typeof source === "string" && source && !fileExists(source)) {
        errors.push(`integration ${integration.id}: source does not exist: ${source}`);
      }
    }
  }

  // A matrix column is a vocabulary mapping; whether code stands behind it is a separate fact.
  // Every column is either claimed by exactly one catalog integration or explained by a note,
  // so the entity matrix can never again call an unbuilt protocol an active integration.
  const matrixProtocols = ontology.integration_matrix?.protocols ?? [];
  const claimedColumns = new Map();
  for (const integration of ontology.integrations ?? []) {
    if (!Object.hasOwn(integration, "matrix_column")) {
      errors.push(`integration ${integration.id ?? "?"}: matrix_column is required (a declared integration_matrix protocol, or null when the integration has no column)`);
      continue;
    }
    const column = integration.matrix_column;
    if (column === null) continue;
    if (typeof column !== "string" || !matrixProtocols.includes(column)) {
      errors.push(`integration ${integration.id}: matrix_column "${column}" is not a declared integration_matrix protocol`);
      continue;
    }
    if (claimedColumns.has(column)) {
      errors.push(`integration ${integration.id}: matrix_column "${column}" is already claimed by ${claimedColumns.get(column)}`);
      continue;
    }
    claimedColumns.set(column, integration.id);
  }
  const columnNotes = ontology.integration_matrix?.column_notes ?? {};
  for (const [column, note] of Object.entries(columnNotes)) {
    if (!matrixProtocols.includes(column)) errors.push(`matrix column note "${column}": not a declared protocol`);
    else if (claimedColumns.has(column)) {
      errors.push(`matrix column note "${column}": column is claimed by integration ${claimedColumns.get(column)}; notes describe unclaimed columns only`);
    }
    if (typeof note !== "string" || !note.trim()) errors.push(`matrix column note "${column}": text is required`);
  }
  for (const column of matrixProtocols) {
    if (!claimedColumns.has(column) && !Object.hasOwn(columnNotes, column)) {
      errors.push(`matrix column "${column}": no integration claims it and integration_matrix.column_notes has no entry; add one or the other`);
    }
  }

  for (const vocabulary of ontology.vocabularies) {
    if (vocabulary.canonical.members.length === 0) errors.push(`vocabulary ${vocabulary.id}: empty canonical member list`);
    uniq(`vocabulary ${vocabulary.id} canonical members`, vocabulary.canonical.members);
    if (vocabulary.source_status !== "specified" && !hasCanonicalRepresentation(vocabulary)) {
      errors.push(`vocabulary ${vocabulary.id}: canonical members must match a live representation or a total bijective canonical mapping`);
    }
    // Display labels are the wire-vs-human seam: a member whose deployed name is not
    // the name people read. Every key must be a real member, and the divergence must
    // carry its reason so the split never degrades back into folklore.
    const displayLabels = vocabulary.canonical.display_labels;
    if (displayLabels !== undefined) {
      const memberSet = new Set(vocabulary.canonical.members);
      const entries = Object.entries(displayLabels);
      if (entries.length === 0) {
        errors.push(`vocabulary ${vocabulary.id}: display_labels must not be empty when declared`);
      }
      for (const [member, label] of entries) {
        if (!memberSet.has(member)) {
          errors.push(`vocabulary ${vocabulary.id}: display_labels key "${member}" is not a canonical member`);
        }
        if (typeof label !== "string" || label.trim() === "") {
          errors.push(`vocabulary ${vocabulary.id}: display_labels["${member}"] must be a non-empty string`);
        } else if (label === member) {
          errors.push(`vocabulary ${vocabulary.id}: display_labels["${member}"] repeats the wire name — drop the entry`);
        }
      }
      if (!vocabulary.canonical.display_labels_note?.trim()) {
        errors.push(`vocabulary ${vocabulary.id}: display_labels requires display_labels_note explaining the divergence`);
      }
    } else if (vocabulary.canonical.display_labels_note !== undefined) {
      errors.push(`vocabulary ${vocabulary.id}: display_labels_note declared without display_labels`);
    }
    if (vocabulary.source_status === "specified") {
      if (!vocabulary.spec_source) errors.push(`vocabulary ${vocabulary.id}: specified source requires spec_source`);
      if (vocabulary.representations.length > 0) {
        errors.push(`vocabulary ${vocabulary.id}: specified source must not declare implemented representations`);
      }
      if (!vocabulary.planned_anchor) errors.push(`vocabulary ${vocabulary.id}: specified source requires planned_anchor`);
      else if (!fileExists(path.dirname(vocabulary.planned_anchor.file))) {
        errors.push(
          `vocabulary ${vocabulary.id}: planned_anchor directory does not exist: ${path.dirname(vocabulary.planned_anchor.file)}`
        );
      }
      if (vocabulary.planned_anchor && !validSymbol(vocabulary.planned_anchor.symbol)) {
        errors.push(`vocabulary ${vocabulary.id}: planned_anchor requires an identifier symbol`);
      }
    }
    const repIds = new Set();
    for (const rep of vocabulary.representations) {
      if (rep.id === "canonical") errors.push(`vocabulary ${vocabulary.id}: representation id "canonical" is reserved`);
      if (repIds.has(rep.id)) errors.push(`vocabulary ${vocabulary.id}: duplicate representation id "${rep.id}"`);
      repIds.add(rep.id);
      if (rep.extract === "ts-property-union" && !rep.property) {
        errors.push(`vocabulary ${vocabulary.id}/rep ${rep.id}: ts-property-union requires "property"`);
      }
      if (rep.values && rep.values.length !== rep.members.length) {
        errors.push(`vocabulary ${vocabulary.id}/rep ${rep.id}: values length must match members length`);
      }
    }
    for (const mapping of vocabulary.mappings ?? []) {
      const from = vocabularyRepresentation(vocabulary, mapping.from);
      const to = vocabularyRepresentation(vocabulary, mapping.to);
      if (!from) errors.push(`vocabulary ${vocabulary.id}/mapping ${mapping.id}: unknown "from" rep ${mapping.from}`);
      if (!to) errors.push(`vocabulary ${vocabulary.id}/mapping ${mapping.id}: unknown "to" rep ${mapping.to}`);
    }
  }

  // Schemas name the entity they record, so the schema layer and the entity layer
  // are linked rather than sitting side by side. A schema with no entity must say why.
  for (const [key, schema] of Object.entries(ontology.schemas)) {
    if (schema.entity === undefined) {
      if (!schema.note?.trim()) {
        errors.push(`schema ${key}: no entity back-reference — declare "entity" or explain the gap in "note"`);
      }
      continue;
    }
    if (!entityIds.has(schema.entity)) {
      errors.push(`schema ${key}: entity "${schema.entity}" is not a canonical entity`);
    }
  }

  const layerTerm = (ontology.declared_terms ?? []).find((term) => term.id === "layer");
  const layers = new Set((layerTerm?.members ?? []).map((member) => member.id));
  for (const constraint of ontology.constraints) {
    checkRuleProof(constraint, layers, errors);
    if (constraint.source_status === "specified") {
      if (!constraint.spec_source) {
        errors.push(`constraint ${constraint.id}: specified source requires spec_source`);
      }
      if (!constraint.planned_anchor) {
        errors.push(`constraint ${constraint.id}: specified source requires planned_anchor`);
      } else if (!validSymbol(constraint.planned_anchor.symbol)) {
        errors.push(`constraint ${constraint.id}: planned_anchor requires an identifier symbol`);
      }
      if (constraint.enforced_at.length > 0) {
        errors.push(`constraint ${constraint.id}: specified source must not declare implementation anchors`);
      }
    } else if (constraint.planned_anchor) {
      errors.push(`constraint ${constraint.id}: implemented source must not retain planned_anchor`);
    }
  }

  for (const machine of ontology.state_machines) {
    if (!vocabularyIds.has(machine.vocabulary)) {
      errors.push(`state machine ${machine.id}: unknown vocabulary "${machine.vocabulary}"`);
    }
    const stateNames = machine.states.map((state) => state.name);
    const stateSet = new Set(stateNames);
    if (stateSet.size !== stateNames.length) errors.push(`state machine ${machine.id}: duplicate state name`);
    if (machine.kind === "executable") {
      for (const [index, transition] of machine.transitions.entries()) {
        if (!Array.isArray(transition.from) || transition.from.length === 0) {
          errors.push(`state machine ${machine.id}/transition ${index}: from must contain atomic states`);
        }
        if (!Array.isArray(transition.to) || transition.to.length === 0) {
          errors.push(`state machine ${machine.id}/transition ${index}: to must contain atomic states`);
        }
        for (const endpoint of [...(transition.from ?? []), ...(transition.to ?? [])]) {
          if (!stateSet.has(endpoint)) {
            errors.push(`state machine ${machine.id}/transition ${index}: undeclared state "${endpoint}"`);
          }
        }
      }
    }
    if (machine.source_status === "specified") {
      if (!machine.spec_source) {
        errors.push(`state machine ${machine.id}: specified source requires spec_source`);
      }
      if (!machine.planned_anchor) {
        errors.push(`state machine ${machine.id}: specified source requires planned_anchor`);
      } else if (!validSymbol(machine.planned_anchor.symbol)) {
        errors.push(`state machine ${machine.id}: planned_anchor requires an identifier symbol`);
      }
      if ((machine.enforced_at ?? []).length > 0) {
        errors.push(`state machine ${machine.id}: specified source must not declare implementation anchors`);
      }
    } else if (machine.planned_anchor) {
      errors.push(`state machine ${machine.id}: implemented source must not retain planned_anchor`);
    }
  }

  for (const [kind, records] of [
    ["constraint", ontology.constraints],
    ["state machine", ontology.state_machines],
  ]) {
    for (const record of records) {
      for (const anchor of record.enforced_at ?? []) {
        if (anchor.symbol && !validSymbol(anchor.symbol)) {
          errors.push(`${kind} ${record.id}: anchor for ${anchor.file} has an invalid symbol`);
        }
      }
    }
  }

  for (const entity of ontology.entities) {
    const indexer = entity.layers?.indexer;
    if (indexer && (!validSymbol(indexer.type) || typeof indexer.file !== "string" || !indexer.file)) {
      errors.push(`entity ${entity.id}: indexer anchor requires a file and type identifier`);
    }
    for (const layer of ["solidity", "shared"]) {
      for (const anchor of entity.layers?.[layer] ?? []) {
        if (typeof anchor?.file !== "string" || !anchor.file || !validSymbol(anchor.symbol) ||
            (anchor.kind !== undefined && !["type", "value"].includes(anchor.kind))) {
          errors.push(`entity ${entity.id}: ${layer} anchor requires a file and symbol identifier`);
        }
      }
    }
    for (const relationship of entity.relationships ?? []) {
      if (!entityIds.has(relationship.to)) {
        errors.push(`entity ${entity.id}: relationship targets unknown entity "${relationship.to}"`);
      }
    }
  }

  for (const [key, schema] of Object.entries(ontology.schemas)) {
    if (schema.check === "existence-only" && !validSymbol(schema.source_symbol)) {
      errors.push(`schema ${key}: existence-only check requires source_symbol`);
    }
    if (schema.check === "existence-only") {
      const registration = schema.registration;
      if (!registration || !validSymbol(registration.name_symbol) ||
          !validSymbol(registration.revocable_symbol) || typeof registration.resolver_argument !== "string" ||
          !registration.resolver_argument.trim()) {
        errors.push(`schema ${key}: existence-only check requires registration name, revocable and resolver metadata`);
      } else if (schema.resolver === null && registration.resolver_argument.replace(/\s/g, "") !== "address(0)") {
        errors.push(`schema ${key}: a null resolver requires registration resolver_argument address(0)`);
      }
    }
  }

  for (const row of ontology.integration_matrix.rows) {
    const [kind, id] = row.ref.split(":");
    if (kind === "entity" && !entityIds.has(id)) errors.push(`matrix row ${row.ref}: unknown entity`);
    if (kind === "persona" && !personaIds.has(id)) errors.push(`matrix row ${row.ref}: unknown persona`);
    if (kind === "schema" && !schemaKeys.has(id)) errors.push(`matrix row ${row.ref}: unknown schema`);
    if (!["entity", "persona", "schema", "concept"].includes(kind)) {
      errors.push(`matrix row ${row.ref}: ref kind must be entity/persona/schema/concept`);
    }
    for (const protocol of Object.keys(row.cells)) {
      if (!ontology.integration_matrix.protocols.includes(protocol)) {
        errors.push(`matrix row ${row.ref}: cell for undeclared protocol "${protocol}"`);
      }
    }
  }

  for (const watch of ontology.pattern_watches) {
    if (!["absent", "present"].includes(watch.expect)) errors.push(`watch ${watch.id}: invalid expect`);
    try {
      new RegExp(watch.pattern);
    } catch {
      errors.push(`watch ${watch.id}: invalid regex ${watch.pattern}`);
    }
  }

  for (const file of collectAnchorFiles(ontology)) {
    if (!fileExists(file)) errors.push(`anchor file does not exist: ${file}`);
  }

  return errors;
}

export function checkDomainDocumentation(ontology, projections, glossary, reference) {
  const fatal = [];
  const findings = [];
  const counts = {};
  const projectionAliases = (projections.human_concepts ?? []).flatMap(concept => (concept.aliases ?? []).map(alias => ({alias, ref: concept.ref})));
  if (glossary === null || parseGlossaryTermHeadings(glossary) === null) fatal.push(`could not parse Everyday terms in ${GLOSSARY_PATH}`);
  // G5: formal ontology tables and canonical definition lock.
  if (reference === null) fatal.push(`missing formal reference ${GENERATED_REFERENCE_PATH}`);
  if (reference !== null) {
    const liveEntities = ontology.entities;
    const canonicalCount = liveEntities.filter(entity => entity.semantic_status === "canonical").length;
    const proseCounts = parseCanonicalEntityCounts(reference);
    if (proseCounts.length === 0) {
      fatal.push(`could not parse a canonical entity count in ${GENERATED_REFERENCE_PATH}`);
    } else {
      const staleCounts = proseCounts.filter((count) => count !== canonicalCount);
      if (staleCounts.length > 0) {
        findings.push({
          guard: "docs-glossary",
          subject: "docs:entity-count",
          file: GENERATED_REFERENCE_PATH,
          detail: `expected ${canonicalCount}; found [${proseCounts.join(", ")}]`,
          message: "formal reference canonical entity count deviates from the sidecar",
        });
      }
    }
    const entityRows = parseGlossaryTable(reference, "Entities");
    if (!entityRows || entityRows.length === 0) fatal.push(`could not parse the Domain Entities table in ${GENERATED_REFERENCE_PATH}`);
    else {
      const nameDiffs = compareMembers(
        liveEntities.map((e) => e.display),
        entityRows.map((r) => r.name),
        { ordered: true }
      );
      if (nameDiffs.length > 0) {
        findings.push({
          guard: "docs-glossary",
          subject: "docs:entities",
          file: GENERATED_REFERENCE_PATH,
          detail: nameDiffs.join("; "),
          message: "formal reference Entities table deviates from the sidecar entity set",
        });
      } else {
        for (let i = 0; i < liveEntities.length; i += 1) {
          const wantSurfaces = liveEntities[i].surfaces.join(" · ");
          if (wantSurfaces !== entityRows[i].surfaces) {
            findings.push({
              guard: "docs-glossary",
              subject: `docs:surfaces:${liveEntities[i].id}`,
              file: GENERATED_REFERENCE_PATH,
              detail: `surfaces expected "${wantSurfaces}" found "${entityRows[i].surfaces}"`,
              message: `formal reference allowed surfaces for ${liveEntities[i].display} deviate from the sidecar`,
            });
          }
          const want = normalizeDocText(escapeMdxTableCode(liveEntities[i].definition).replaceAll("\\|", "|"));
          const got = normalizeDocText(entityRows[i].definition);
          if (want !== got) {
            findings.push({
              guard: "docs-glossary",
              subject: `docs:definition:${liveEntities[i].id}`,
              file: GENERATED_REFERENCE_PATH,
              detail: `definition mismatch — sidecar "${want}" vs glossary "${got}"`,
              message: `formal reference definition for ${liveEntities[i].display} deviates from the sidecar canon`,
            });
          }
        }
      }
    }
    const personaRows = parseGlossaryTable(reference, "Personas");
    if (!personaRows || personaRows.length === 0) fatal.push(`could not parse the Personas table in ${GENERATED_REFERENCE_PATH}`);
    else {
      const personaDiffs = compareMembers(
        ontology.personas.map((p) => p.display),
        personaRows.map((r) => r.name),
        { ordered: true }
      );
      if (personaDiffs.length > 0) {
        findings.push({
          guard: "docs-glossary",
          subject: "docs:personas",
          file: GENERATED_REFERENCE_PATH,
          detail: personaDiffs.join("; "),
          message: "formal reference Personas table deviates from the sidecar persona set",
        });
      } else {
        for (let i = 0; i < ontology.personas.length; i += 1) {
          const wantSurfaces = ontology.personas[i].surfaces.join(" · ");
          if (wantSurfaces !== personaRows[i].surfaces) {
            findings.push({
              guard: "docs-glossary",
              subject: `docs:surfaces:persona:${ontology.personas[i].id}`,
              file: GENERATED_REFERENCE_PATH,
              detail: `surfaces expected "${wantSurfaces}" found "${personaRows[i].surfaces}"`,
              message: `formal reference allowed surfaces for ${ontology.personas[i].display} deviate from the sidecar`,
            });
          }
          const want = normalizeDocText(escapeMdxTableCode(ontology.personas[i].definition).replaceAll("\\|", "|"));
          const got = normalizeDocText(personaRows[i].definition);
          if (want !== got) {
            findings.push({
              guard: "docs-glossary",
              subject: `docs:definition:persona:${ontology.personas[i].id}`,
              file: GENERATED_REFERENCE_PATH,
              detail: `definition mismatch — sidecar "${want}" vs glossary "${got}"`,
              message: `formal reference definition for ${ontology.personas[i].display} deviates from the sidecar canon`,
            });
          }
        }
      }
    }
    const capitalsNote = parseCapitalsNote(reference);
    const capitalVocabulary = ontology.vocabularies.find((v) => v.id === "capital");
    if (!capitalsNote) fatal.push(`could not parse the Capital machine-ordering note in ${GENERATED_REFERENCE_PATH}`);
    else if (capitalVocabulary) {
      const expected = capitalVocabulary.canonical.members.map((m, i) => `${titleCase(m)}:${i}`);
      const actual = capitalsNote.map((c) => `${c.name}:${c.value}`);
      const capitalDiffs = compareMembers(expected, actual, { ordered: true });
      if (capitalDiffs.length > 0) {
        findings.push({
          guard: "docs-glossary",
          subject: "docs:capital-order",
          file: GENERATED_REFERENCE_PATH,
          detail: capitalDiffs.join("; "),
          message: "formal reference Capital machine-ordering note deviates from the canonical order",
        });
      }
    }
  }
  counts["docs-glossary"] = 1;

  // G6: community headings and formal ontology rows must resolve to a term, alias, or a
  // supporting term — otherwise orphan nouns (the "Report" problem) accumulate in
  // prose that nothing checks.
  let termReferenceChecked = 0;
  if (glossary !== null) {
    const headings = (parseGlossaryTermHeadings(glossary) ?? []).map(heading => ({...heading, file: GLOSSARY_PATH}));
    const formalSections = ["Entities", "Personas", "Supporting terms"];
    if ((ontology.declared_terms ?? []).length > 0) formalSections.push("Declared terms");
    for (const section of formalSections) {
      const rows = reference === null ? null : parseGlossaryTable(reference, section);
      if (!rows?.length) fatal.push(`could not parse ${section} in ${GENERATED_REFERENCE_PATH}`);
      for (const row of rows ?? []) headings.push({display: row.name, anchor: slugifyHeading(row.name), file: GENERATED_REFERENCE_PATH});
    }
    if (!headings || headings.length === 0) {
      fatal.push(`could not parse the Term Reference section in ${GLOSSARY_PATH}`);
    } else {
      const resolvable = new Map();
      const remember = (label, owner) => {
        if (label?.trim()) resolvable.set(label.trim().toLowerCase(), owner);
      };
      for (const entity of ontology.entities) remember(entity.display, `entity:${entity.id}`);
      for (const persona of ontology.personas) remember(persona.display, `persona:${persona.id}`);
      for (const concept of projectionAliases) remember(concept.alias, concept.ref);
      const supportingSeen = new Set();
      for (const term of ontology.supporting_terms) remember(term.display, `supporting:${term.id}`);
      for (const term of ontology.declared_terms ?? []) remember(term.display, `declared:${term.id}`);

      for (const heading of headings) {
        termReferenceChecked += 1;
        const owner = resolvable.get(heading.display.toLowerCase());
        if (!owner) {
          findings.push({
            guard: "docs-term-reference",
            subject: `docs:term:${heading.anchor}`,
            file: heading.file,
            detail: `"${heading.display}" resolves to no entity, persona, declared alias, or supporting term`,
            message: "documentation defines an undeclared term",
          });
        } else if (owner.startsWith("supporting:")) {
          supportingSeen.add(owner.slice("supporting:".length));
        }
      }
      for (const term of ontology.supporting_terms) {
        if (!supportingSeen.has(term.id)) {
          findings.push({
            guard: "docs-term-reference",
            subject: `sidecar:supporting-term:${term.id}`,
            file: SIDECAR_PATH,
            detail: `no formal reference entry for ${term.display}`,
            message: "supporting term is declared but no longer defined in the formal reference",
          });
        }
      }
    }
  }
  counts["docs-term-reference"] = termReferenceChecked;

  const formalAnchors = reference === null ? new Set() : parseGlossaryAnchors(reference);
  for (const term of [...ontology.entities, ...ontology.personas, ...ontology.supporting_terms, ...(ontology.declared_terms ?? [])]) {
    if (!formalAnchors.has(term.id)) findings.push({guard: "docs-formal-anchor", subject: `docs:anchor:${term.id}`, file: GENERATED_REFERENCE_PATH, detail: "declared term has no formal destination", message: "formal term anchor is missing"});
  }
  for (const match of (glossary ?? "").matchAll(/(?:\]\(|to=")\/reference\/ontology#([a-z0-9-]+)/g)) {
    if (!formalAnchors.has(match[1])) findings.push({guard: "docs-glossary-link", subject: `docs:link:${match[1]}`, file: GLOSSARY_PATH, detail: "formal destination anchor is missing", message: "glossary points at a missing formal definition"});
  }
  return {fatal, findings, counts};
}

export function runGuards(ontology, projections) {
  // Aliases are the third way a glossary heading can resolve: `Impact Certificate`
  // is Hypercert, `Work Submission` is Work, `Garden Operator` is the Steward persona.
  const projectionAliases = (projections.human_concepts ?? []).flatMap((concept) =>
    (concept.aliases ?? []).map((alias) => ({ alias, ref: concept.ref }))
  );
  const fatal = [];
  const errors = [];
  const findings = [];
  const counts = {};
  const sources = new Map();
  const sourceOf = (relPath) => {
    if (!sources.has(relPath)) sources.set(relPath, readRepoFile(relPath, fatal));
    return sources.get(relPath);
  };

  // G1-G3: vocabulary representations against their files.
  let solidityCount = 0;
  let graphqlCount = 0;
  let sharedCount = 0;
  for (const vocabulary of ontology.vocabularies) {
    for (const rep of vocabulary.representations) {
      const source = sourceOf(rep.file);
      if (source === null) continue;
      let actual = null;
      let actualValues = null;
      if (rep.extract === "solidity-enum") {
        actual = parseSolidityEnum(source, rep.symbol);
        solidityCount += 1;
      } else if (rep.extract === "graphql-enum") {
        actual = parseGraphqlEnum(source, rep.symbol);
        graphqlCount += 1;
      } else {
        sharedCount += 1;
        if (rep.extract === "ts-numeric-enum") {
          const parsed = parseTsNumericEnum(source, rep.symbol);
          if (parsed?.unparseable) {
            fatal.push(`unparseable enum entry "${parsed.unparseable}" for ${rep.symbol} in ${rep.file}`);
            continue;
          }
          actual = parsed?.members ?? null;
          actualValues = parsed?.values ?? null;
        } else if (rep.extract === "ts-string-enum") {
          const parsed = parseTsStringEnum(source, rep.symbol);
          if (parsed?.unparseable) {
            fatal.push(`unparseable string enum entry "${parsed.unparseable}" for ${rep.symbol} in ${rep.file}`);
            continue;
          }
          actual = parsed?.members ?? null;
        } else if (rep.extract === "ts-union") actual = parseTsUnion(source, rep.symbol);
        else if (rep.extract === "ts-interface-keys") actual = parseTsInterfaceKeys(source, rep.symbol);
        else if (rep.extract === "ts-object-keys") {
          const parsed = parseTsObjectKeys(source, rep.symbol);
          actual = parsed?.keys ?? null;
          actualValues = parsed?.values ?? null;
        } else if (rep.extract === "ts-object-values") actual = parseTsObjectValues(source, rep.symbol);
        else if (rep.extract === "ts-readonly-array") actual = parseTsReadonlyArray(source, rep.symbol);
        else if (rep.extract === "ts-property-union") {
          actual = parseTsPropertyUnion(source, rep.symbol, rep.property);
        } else {
          fatal.push(`vocabulary ${vocabulary.id}/rep ${rep.id}: unsupported extract "${rep.extract}"`);
          continue;
        }
      }
      if (actual === null) {
        fatal.push(`could not locate ${rep.symbol}${rep.property ? `.${rep.property}` : ""} in ${rep.file} (${rep.extract})`);
        continue;
      }
      const diffs = compareMembers(rep.members, actual, {
        ordered: rep.ordered,
        expectedValues: rep.values,
        actualValues,
      });
      if (diffs.length > 0) {
        const guard =
          rep.extract === "solidity-enum" ? "solidity-enums" : rep.extract === "graphql-enum" ? "graphql-enums" : "shared-ts-vocab";
        findings.push({
          guard,
          subject: `vocab:${vocabulary.id}/rep:${rep.id}`,
          file: rep.file,
          detail: diffs.join("; "),
          message: `${rep.symbol} deviates from the declared representation`,
        });
      }
    }
  }
  counts["solidity-enums"] = solidityCount;
  counts["graphql-enums"] = graphqlCount;
  counts["shared-ts-vocab"] = sharedCount;

  // G4: EAS schema config.
  const schemasJsonRaw = sourceOf(SCHEMAS_JSON_PATH);
  let schemaChecked = 0;
  let schemaSkipped = 0;
  if (schemasJsonRaw !== null) {
    let schemasJson;
    try {
      schemasJson = JSON.parse(schemasJsonRaw).schemas ?? {};
    } catch (error) {
      fatal.push(`could not parse ${SCHEMAS_JSON_PATH}: ${error.message}`);
      schemasJson = null;
    }
    if (schemasJson) {
      for (const [key, schema] of Object.entries(ontology.schemas)) {
        if (schema.source_status === "specified") {
          schemaSkipped += 1;
          continue;
        }
        if (schema.check === "existence-only") {
          schemaChecked += 1;
          const declSource = sourceOf(schema.source);
          if (declSource !== null) {
            const checked = checkStandaloneSchemaRegistration(schema, declSource);
            fatal.push(...checked.fatal.map((error) => `schema ${key}: ${error} in ${schema.source}`));
            if (checked.diffs.length) findings.push({
              guard: "eas-schemas", subject: `schema:${key}`, file: schema.source,
              detail: checked.diffs.join("; "), message: `schema ${key} deviates from its registration source`,
            });
          }
          continue;
        }
        if (schema.source !== SCHEMAS_JSON_PATH) {
          fatal.push(`schema ${key}: unrecognized source "${schema.source}" for a live schema`);
          continue;
        }
        schemaChecked += 1;
        const declared = schemasJson[key];
        if (!declared) {
          findings.push({
            guard: "eas-schemas",
            subject: `schema:${key}`,
            file: SCHEMAS_JSON_PATH,
            detail: "declared in the sidecar but missing from schemas.json",
            message: `schema ${key} missing from schemas.json`,
          });
          continue;
        }
        const diffs = [];
        if (declared.name !== schema.name) diffs.push(`name expected "${schema.name}" found "${declared.name}"`);
        if (declared.revocable !== schema.revocable) {
          diffs.push(`revocable expected ${schema.revocable} found ${declared.revocable}`);
        }
        const expectedFields = schema.fields.map((f) => `${f.type} ${f.name}`).join(", ");
        const actualFields = (declared.fields ?? []).map((f) => `${f.type} ${f.name}`).join(", ");
        if (expectedFields !== actualFields) {
          diffs.push(`fields expected [${expectedFields}] found [${actualFields}]`);
        }
        if (diffs.length > 0) {
          findings.push({
            guard: "eas-schemas",
            subject: `schema:${key}`,
            file: SCHEMAS_JSON_PATH,
            detail: diffs.join("; "),
            message: `schema ${key} deviates from the sidecar`,
          });
        }
      }
      const sidecarSchemaKeys = new Set(Object.keys(ontology.schemas));
      for (const key of Object.keys(schemasJson)) {
        if (!sidecarSchemaKeys.has(key)) {
          findings.push({
            guard: "eas-schemas",
            subject: `schema:${key}`,
            file: SCHEMAS_JSON_PATH,
            detail: "present in schemas.json but undeclared in the sidecar",
            message: `schema ${key} is undeclared in the ontology`,
          });
        }
      }
    }
  }
  counts["eas-schemas"] = schemaChecked;
  counts["eas-schemas-skipped"] = schemaSkipped;

  const glossary = sourceOf(GLOSSARY_PATH);
  const reference = sourceOf(GENERATED_REFERENCE_PATH);
  const docs = checkDomainDocumentation(ontology, projections, glossary, reference);
  fatal.push(...docs.fatal);
  findings.push(...docs.findings);
  Object.assign(counts, docs.counts);
  const glossaryAnchors = glossary === null ? new Set() : parseGlossaryAnchors(glossary);

  // G7: the client's editorial glossary. Its ids must resolve to canonical terms and
  // its docsPath anchors must exist, so a renamed heading cannot silently break the
  // public /glossary deep links.
  let clientGlossaryChecked = 0;
  const clientGlossarySource = sourceOf(CLIENT_GLOSSARY_PATH);
  if (clientGlossarySource !== null) {
    const clientTerms = parseClientGlossaryTerms(clientGlossarySource);
    if (!clientTerms || clientTerms.length === 0) {
      fatal.push(`could not parse the TERMS array in ${CLIENT_GLOSSARY_PATH}`);
    } else {
      const termIds = new Set();
      for (const entity of ontology.entities) termIds.add(entity.id);
      for (const persona of ontology.personas) termIds.add(persona.id);
      for (const concept of projectionAliases) termIds.add(slugifyHeading(concept.alias));

      for (const term of clientTerms) {
        clientGlossaryChecked += 1;
        // The client writes camelCase ids; the sidecar writes kebab-case.
        const normalized = term.id.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
        if (!termIds.has(normalized)) {
          findings.push({
            guard: "client-glossary",
            subject: `client:term:${term.id}`,
            file: CLIENT_GLOSSARY_PATH,
            detail: `id "${term.id}" resolves to no entity, persona, or declared alias`,
            message: "client glossary defines a term the ontology does not know",
          });
        }
        const anchor = term.docsPath.includes("#") ? term.docsPath.split("#")[1] : null;
        if (!anchor) {
          findings.push({
            guard: "client-glossary",
            subject: `client:anchor:${term.id}`,
            file: CLIENT_GLOSSARY_PATH,
            detail: `docsPath "${term.docsPath}" carries no heading anchor`,
            message: "client glossary deep link has no anchor",
          });
        } else if (!glossaryAnchors.has(anchor)) {
          findings.push({
            guard: "client-glossary",
            subject: `client:anchor:${term.id}`,
            file: CLIENT_GLOSSARY_PATH,
            detail: `docsPath "#${anchor}" matches no heading in ${GLOSSARY_PATH}`,
            message: "client glossary deep link points at a missing glossary anchor",
          });
        }
      }
    }
  }
  counts["client-glossary"] = clientGlossaryChecked;

  // G6: declared mappings.
  let mappingCount = 0;
  for (const vocabulary of ontology.vocabularies) {
    for (const mapping of vocabulary.mappings ?? []) {
      mappingCount += 1;
      const from = vocabularyRepresentation(vocabulary, mapping.from);
      const to = vocabularyRepresentation(vocabulary, mapping.to);
      if (!from || !to) continue; // reported by integrity
      const diffs = [];
      if (mapping.kind === "explicit") {
        const pairKeys = Object.keys(mapping.pairs ?? {});
        const pairValues = Object.values(mapping.pairs ?? {});
        const fromSet = new Set(from.members);
        const toSet = new Set(to.members);
        for (const key of pairKeys) if (!fromSet.has(key)) diffs.push(`pair key ${key} not in ${mapping.from}`);
        for (const value of pairValues) if (!toSet.has(value)) diffs.push(`pair value ${value} not in ${mapping.to}`);
        if (mapping.total_from) {
          const unmapped = from.members.filter(
            (m) => !pairKeys.includes(m) && !(mapping.unmapped_from ?? []).includes(m)
          );
          if (unmapped.length) diffs.push(`unmapped from-members [${unmapped.join(", ")}]`);
        }
        if (mapping.bijective) {
          if (new Set(pairValues).size !== pairValues.length) diffs.push("pair values are not unique");
          const uncovered = to.members.filter(
            (m) => !pairValues.includes(m) && !(mapping.unmapped_to ?? []).includes(m)
          );
          if (uncovered.length) diffs.push(`uncovered to-members [${uncovered.join(", ")}]`);
        }
      } else if (mapping.kind === "identity") {
        const left = from.members.filter((m) => !(mapping.unmapped_from ?? []).includes(m));
        const right = to.members.filter((m) => !(mapping.unmapped_to ?? []).includes(m));
        const rightSet = new Set(right);
        const leftSet = new Set(left);
        const onlyLeft = left.filter((m) => !rightSet.has(m));
        const onlyRight = right.filter((m) => !leftSet.has(m));
        if (onlyLeft.length) diffs.push(`only in ${mapping.from}: [${onlyLeft.join(", ")}]`);
        if (onlyRight.length) diffs.push(`only in ${mapping.to}: [${onlyRight.join(", ")}]`);
      }
      if (diffs.length > 0) {
        findings.push({
          guard: "mappings",
          subject: `vocab:${vocabulary.id}/mapping:${mapping.id}`,
          file: from.file,
          detail: diffs.join("; "),
          message: `mapping ${mapping.id} is inconsistent`,
        });
      }
    }
  }
  counts.mappings = mappingCount;

  // Declared role groups that restate code keep matching it.
  const mirrorErrors = checkDeclaredRoleMirrors(ontology, sourceOf);
  errors.push(...mirrorErrors);
  counts["declared-role-mirrors"] = DECLARED_ROLE_MIRRORS.length;

  // G7: stable implementation anchors and spec arrival.
  let anchorSymbolCount = 0;
  for (const [kind, records] of [
    ["constraint", ontology.constraints],
    ["state machine", ontology.state_machines],
  ]) {
    for (const record of records) {
      for (const anchor of record.enforced_at ?? []) {
        if (!anchor.symbol) continue;
        anchorSymbolCount += 1;
        const source = sourceOf(anchor.file);
        if (source !== null && !sourceContainsSymbol(source, anchor.symbol)) {
          errors.push(
            `[anchor-symbol] ${kind} "${record.id}" no longer finds ${anchor.symbol} in ${anchor.file}`
          );
        }
      }
    }
  }
  const entityAnchors = checkEntityAnchorSymbols(ontology, sourceOf);
  errors.push(...entityAnchors.errors);
  counts["anchor-symbols"] = anchorSymbolCount + entityAnchors.checked;
  const ruleTests = checkRuleTests(ontology, sourceOf);
  errors.push(...ruleTests.errors);
  counts["rule-tests"] = ruleTests.checked;

  let arrivalWatched = 0;
  for (const { kind, id, anchor } of collectPlannedAnchors(ontology)) {
    arrivalWatched += 1;
    const abs = path.join(REPO_ROOT, anchor.file);
    if (!existsSync(abs)) continue;
    const source = readFileSync(abs, "utf8");
    if (sourceContainsSymbol(source, anchor.symbol)) {
      errors.push(
        `[spec-arrival] ${kind} "${id}" is now implemented at ${anchor.file} — flip source_status to "implemented", declare implementation anchors, and regenerate the ontology projections`
      );
    }
  }
  const schemasJsonForArrival = sources.get(SCHEMAS_JSON_PATH);
  if (schemasJsonForArrival) {
    try {
      const keys = new Set(Object.keys(JSON.parse(schemasJsonForArrival).schemas ?? {}));
      for (const [key, schema] of Object.entries(ontology.schemas)) {
        if (schema.source_status !== "specified") continue;
        arrivalWatched += 1;
        if (keys.has(key)) {
          errors.push(`[spec-arrival] schema "${key}" is now registered in schemas.json — flip source_status to "implemented"`);
        }
      }
    } catch {
      // parse failure already reported by G4
    }
  }
  counts["spec-arrival"] = arrivalWatched;

  // G8: pattern watches.
  for (const watch of ontology.pattern_watches) {
    const source = sourceOf(watch.file);
    if (source === null) continue;
    const present = new RegExp(watch.pattern).test(source);
    const violated = watch.expect === "absent" ? present : !present;
    if (violated) {
      findings.push({
        guard: "pattern-watch",
        subject: `watch:${watch.id}`,
        file: watch.file,
        detail: `pattern ${watch.expect === "absent" ? "present" : "missing"}: ${watch.pattern}`,
        message: watch.note,
      });
    }
  }
  counts["pattern-watch"] = ontology.pattern_watches.length;

  return { fatal, errors, findings, counts };
}

function checkGeneratedArtifacts(ontology, projections) {
  const errors = [];
  const renderAll = () => ({
    reference: renderOntologyMdx(ontology, projections),
    claims: renderMarketingClaimsMdx(projections),
    agent: renderAgentManifest(ontology, projections),
  });
  const first = renderAll();
  const second = renderAll();
  if (Object.keys(first).some((key) => first[key] !== second[key])) {
    errors.push("[generated-staleness] renderer is non-deterministic — render twice produced different output");
    return { errors, rendered: first };
  }
  for (const [relPath, expected] of [
    [GENERATED_REFERENCE_PATH, first.reference],
    [GENERATED_CLAIMS_PATH, first.claims],
    [AGENT_MANIFEST_PATH, first.agent],
  ]) {
    const abs = path.join(REPO_ROOT, relPath);
    const current = existsSync(abs) ? readFileSync(abs, "utf8").replace(/\r\n/g, "\n") : null;
    if (current !== expected) {
      errors.push(`[generated-staleness] stale generated artifact: ${relPath} — run \`node scripts/quality/check-ontology.mjs --generate\` and commit`);
    }
  }
  return { errors, rendered: first };
}

// Pack version: the manifest is the ontology pack, and pack.version names its content.
// The rules and their reasons are in .claude/context/ontology.md, "The pack version".

const PACK_FIELDS = ["id", "version", "released_at"];
const PACK_VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const PACK_LEVELS = ["patch", "minor", "major"];
const MEANING_ANSWERS = ["same", "widened", "narrowed"];

// How far a change to each manifest field moves the version. A field missing here counts as
// major until someone sizes it. "meaning" asks the author for an answer in meaning_changes.
// A known field that appears is something new (minor), and one that disappears is major, unless
// the field is only ever a patch. Lists match entries by key, so their order is a patch unless
// the order itself says something (ordered).
const byId = (entry) => entry.id;
const words = (removed = "major", added = "minor") => ({ key: (word) => word, fields: {}, added, removed });
const valueName = (entry, parent) => `${parent.replace(/^term:/, "value:")}/${entry.id}`;
// `retires` names the sibling list a withdrawn entry moves to and the fields it keeps there. That
// move is minor; leaving both lists is a removal.
const VALUES = {
  key: byId, name: valueName, ordered: true, fields: { id: "major", display: "meaning" },
  retires: { to: "retired_members", keeps: ["id", "display"] },
};
const RETIRED_VALUES = {
  key: byId, name: valueName, retired: true,
  fields: { id: "major", display: "meaning", retired_in: "major", replaced_by: "major" },
};
const PACK_RULES = {
  version: "major",
  verified_at: "patch",
  pack: { record: { id: "major", version: "ignored", released_at: "ignored" } },
  terms: {
    key: byId,
    name: (entry) => `term:${entry.id}`,
    retires: { to: "retired_terms", keeps: ["id", "canonical", "definition", "members", "retired_members"] },
    fields: {
      id: "major",
      ref: "major",
      kind: "major",
      canonical: "major",
      definition: "meaning",
      not_confused_with: "meaning",
      semantic_status: "minor",
      surfaces: "patch",
      example: "patch",
      maturity: "patch",
      safe_claims: "patch",
      family: "patch",
      owner: "patch",
      lenses: "patch",
      aliases: words(),
      relationships: { key: (link) => `${link.kind} ${link.to}`, fields: { to: "major", kind: "major", note: "patch" } },
      outside_matches: {
        key: (match) => `${match.vocabulary} ${match.term}`,
        fields: { vocabulary: "major", term: "major", match: "major" },
      },
      members: VALUES,
      retired_members: RETIRED_VALUES,
      role: "major",
      audience: "major",
      publication: "major",
    },
  },
  retired_terms: {
    key: byId,
    name: (entry) => `term:${entry.id}`,
    retired: true,
    fields: {
      id: "major", canonical: "major", definition: "meaning", members: VALUES, retired_members: RETIRED_VALUES,
      retired_in: "major", replaced_by: "major",
    },
  },
  statuses: {
    key: (entry) => `${entry.label}/${entry.record}`,
    name: (entry) => `status:${entry.label}/${entry.record}`,
    fields: { label: "major", record: "major", meaning: "meaning", example: "patch", glossary: "patch", guide: "patch", source_of_truth: "patch" },
  },
  outside_vocabularies: {
    key: byId,
    name: (entry) => `outside-vocabulary:${entry.id}`,
    fields: { id: "major", display: "patch", url: "patch", version: "minor" },
  },
  integrations: {
    key: byId,
    name: (entry) => `integration:${entry.id}`,
    fields: { id: "major", display: "patch", definition: "meaning" },
  },
  relation_kinds: {
    key: byId,
    name: (entry) => `relation-kind:${entry.id}`,
    fields: { id: "major", display: "patch", semantic_status: "minor", definition: "meaning", from: words(), to: words() },
  },
  relationship_families: {
    key: byId,
    name: (entry) => `family:${entry.id}`,
    fields: { id: "major", display: "patch", semantic_status: "minor", definition: "meaning", kinds: words() },
  },
  loop: {
    record: {
      source: "patch",
      note: "patch",
      steps: {
        key: byId,
        name: (entry) => `loop step ${entry.id}`,
        ordered: true,
        fields: {
          id: "major",
          display: "patch",
          entities: words("major", "major"),
          season_steps: {
            key: byId,
            name: (entry, parent) => `${parent} season step ${entry.id}`,
            ordered: true,
            fields: {
              id: "major",
              display: "patch",
              // The ref's kind changes when code arrives for a declared role; the id does not.
              roles: { key: (role) => role.ref.replace(/^[^:]*:/, ""), fields: { ref: "patch", does: "patch" }, added: "major" },
            },
          },
        },
      },
    },
  },
};

function compareFields(before, after, rules, where, changes) {
  for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (isDeepStrictEqual(before[field], after[field])) continue;
    const label = where ? `${where} ${field}` : field;
    const rule = Object.hasOwn(rules, field) ? rules[field] : undefined;
    if (rule === "ignored") continue;
    if (rule === undefined) changes.push({ label: `${label} (a field the gate does not size)`, level: "major", unsized: true });
    else if (rule.record) compareFields(before[field] ?? {}, after[field] ?? {}, rule.record, label, changes);
    else if (rule.key) {
      if (before[field] === undefined && after[field].length === 0) changes.push({ label: `${label} added`, level: "minor" });
      compareList(before[field] ?? [], after[field] ?? [], rule, where, label, changes, after[rule.retires?.to]);
    }
    else if (rule === "meaning") changes.push({ label, item: where });
    else if (rule === "patch") changes.push({ label, level: "patch" });
    else if (before[field] === undefined) changes.push({ label: `${label} added`, level: "minor" });
    else if (after[field] === undefined) changes.push({ label: `${label} removed`, level: "major" });
    else changes.push({ label, level: rule });
  }
}

function compareList(before, after, rule, parent, label, changes, retiredNow = []) {
  const { key, name, fields, ordered = false, added = "minor", removed = "major", retires, retired } = rule;
  const old = new Map(before.map((entry) => [key(entry), entry]));
  const current = new Map(after.map((entry) => [key(entry), entry]));
  const nameOf = (entry) => name?.(entry, parent) ?? `${label} ${key(entry)}`;
  for (const [id, entry] of old) {
    if (current.has(id)) continue;
    const kept = retiredNow.find((candidate) => key(candidate) === id);
    if (kept === undefined) {
      changes.push({ label: `${nameOf(entry)} removed`, level: removed });
      continue;
    }
    changes.push({ label: `${nameOf(entry)} retired`, level: "minor" });
    const keeps = (from) => Object.fromEntries(Object.entries(from).filter(([field]) => retires.keeps.includes(field)));
    compareFields(keeps(entry), keeps(kept), fields, nameOf(entry), changes);
  }
  for (const [id, entry] of current) {
    const previous = old.get(id);
    if (previous === undefined) {
      changes.push({ label: `${nameOf(entry)} ${retired ? "retired" : "added"}`, level: added });
      // A field nobody sized is major wherever it arrives; the rest of a new entry is the addition.
      const brought = [];
      if (typeof entry === "object") compareFields({}, entry, fields, nameOf(entry), brought);
      changes.push(...brought.filter((change) => change.unsized));
    } else if (previous.kind === "declared" && entry.kind === "entity") {
      // Code arrived for a declared term: its id stays, and whatever else moved is sized as usual.
      changes.push({ label: `${nameOf(entry)} became an entity`, level: "minor" });
      compareFields({ ...previous, ref: entry.ref, kind: entry.kind }, entry, fields, nameOf(entry), changes);
    } else if (typeof entry === "object") {
      compareFields(previous, entry, fields, nameOf(entry), changes);
    }
  }
  const shared = (from, other) => [...from.keys()].filter((id) => other.has(id));
  if (ordered && !isDeepStrictEqual(shared(old, current), shared(current, old))) {
    changes.push({ label: `${label} order`, level: "major" });
  }
}

// A reader relies on the fields a collection carries, so losing one is major even where an edit to it
// is a patch. A field some entries never had may come and go with them, and a retired entry takes none
// away. Retired lists only grow, so each entry in them is compared by itself.
function compareFormat(before, after, changes) {
  for (const [record, old, current] of [["the manifest", before, after], ["loop", before.loop, after.loop]]) {
    for (const field of Object.keys(old && current ? old : {})) {
      if (!Object.hasOwn(current, field)) changes.push({ label: `${record} lost the field ${field}`, level: "major" });
    }
  }
  for (const collection of Object.keys(PACK_RULES).filter((field) => PACK_RULES[field].key && !PACK_RULES[field].retired)) {
    const { key, retires } = PACK_RULES[collection];
    const retiredNow = new Set((after[retires?.to] ?? []).map(key));
    const old = (before[collection] ?? []).filter((entry) => !retiredNow.has(key(entry)));
    const current = after[collection] ?? [];
    if (old.length === 0 || current.length === 0) continue;
    for (const field of new Set(old.flatMap((entry) => Object.keys(entry)))) {
      const has = (entry) => Object.hasOwn(entry, field);
      if (current.some(has) && (!old.every(has) || current.every(has))) continue;
      changes.push({ label: `${collection} lost the field ${field}`, level: "major" });
    }
  }
}

// Every change between two manifests with its level, and the highest level among them.
// `answers` are the meaning_changes entries recorded since the older one.
export function packRaise(before, after, answers = []) {
  const changes = [];
  compareFields(before, after, PACK_RULES, "", changes);
  compareFormat(before, after, changes);
  for (const change of changes.filter((entry) => entry.item)) {
    const given = answers.filter((answer) => answer.item === change.item);
    change.level = given.length > 0 && given.every((answer) => answer.change === "same") ? "patch" : "major";
  }
  const level = PACK_LEVELS.findLast((candidate) => changes.some((change) => change.level === candidate)) ?? null;
  return { level, changes };
}

function raiseVersion(version, level) {
  const [major, minor, patch] = version.split(".").map(Number);
  if (level === "major") return `${major + 1}.0.0`;
  return level === "minor" ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
}

function compareVersions(left, right) {
  const [a, b] = [left, right].map((version) => version.split(".").map(Number));
  const index = a.findIndex((part, position) => part !== b[position]);
  return index === -1 ? 0 : a[index] - b[index];
}

function checkPackIntegrity(ontology, errors) {
  const { pack, meaning_changes: answers } = ontology;
  const reads = (pattern, value) => typeof value === "string" && pattern.test(value);
  if (!isRecord(pack)) {
    errors.push(`pack: required, with ${PACK_FIELDS.join(", ")}`);
  } else {
    if (!reads(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, pack.id)) errors.push("pack: id must be kebab-case");
    if (!reads(PACK_VERSION, pack.version)) errors.push(`pack: version "${pack.version}" must read major.minor.patch`);
    if (!reads(/^\d{4}-\d{2}-\d{2}$/, pack.released_at) || Number.isNaN(Date.parse(pack.released_at))) {
      errors.push(`pack: released_at "${pack.released_at}" must be a date, YYYY-MM-DD`);
    }
    for (const field of Object.keys(pack)) {
      if (!PACK_FIELDS.includes(field)) errors.push(`pack: unknown field "${field}"`);
    }
  }
  if (!Array.isArray(answers)) {
    errors.push("meaning_changes: must be a list, empty when no meaning was edited");
    return;
  }
  for (const [index, answer] of answers.entries()) {
    if (!isRecord(answer)) {
      errors.push(`meaning_changes entry ${index + 1}: must be a record with item, version and change`);
      continue;
    }
    const { item, version, change } = answer;
    const label = `meaning_changes ${item ?? "?"}`;
    if (typeof item !== "string" || !item.trim()) errors.push(`${label}: item is required`);
    if (!reads(PACK_VERSION, version)) errors.push(`${label}: version must read major.minor.patch`);
    if (change === "different") {
      errors.push(`${label}: a different meaning needs a new id, not an edit to this one`);
    } else if (!MEANING_ANSWERS.includes(change)) {
      errors.push(`${label}: change must be one of ${MEANING_ANSWERS.join(", ")}`);
    }
  }
}

// Every term and value a pack holds, by the name messages give it, with the pack that retired it or
// null while it is in use.
function packWords(manifest) {
  const held = new Map();
  for (const term of [...manifest.terms, ...(manifest.retired_terms ?? [])]) {
    held.set(`term:${term.id}`, term.retired_in ?? null);
    for (const value of [...(term.members ?? []), ...(term.retired_members ?? [])]) {
      held.set(`value:${term.id}/${value.id}`, value.retired_in ?? null);
    }
  }
  return held;
}

// What an earlier pack held and this one dropped or brought back. No raise pays for either: a device
// that never connects, or a record signed years ago, still names the old word.
function lostWords(earlier, manifest) {
  const held = packWords(manifest);
  const errors = [];
  for (const [item, retiredIn] of packWords(earlier)) {
    const list = item.startsWith("term:") ? "retired_terms with its name, last definition and values" : "its term's retired_members with its name";
    if (!held.has(item)) errors.push(`[pack-version] ${item} is gone; keep it in ${list}`);
    else if (retiredIn !== null && held.get(item) === null) {
      errors.push(`[pack-version] ${item} is retired and never returns; a word in use needs a new id`);
    }
  }
  return errors;
}

// Compares the working tree with the states develop itself has had (its first-parent history), so
// a pull request's own intermediate commits never count. A change to the manifest is sized from the
// first state that held the base's version. A stacked pull request's base is the branch below it,
// because that branch's raise and answers are not its own. On develop, one version must name one
// content, and each push is sized against the state before it: a pull request is not re-tested when
// the branch below it, or another one, lands first.
export function checkPackVersion({ root, ontology, env = process.env }) {
  // A hook exports GIT_DIR and friends, which would point these commands at another repository.
  const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  const git = (...args) => {
    try {
      return execFileSync("git", args, {
        cwd: root, env: gitEnv, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      return null;
    }
  };
  const commitOf = (...args) => git(...args)?.trim() || null;
  const result = { fatal: [], errors: [], measured: true, summary: "" };

  const head = commitOf("rev-parse", "--verify", "HEAD");
  const develop = commitOf("rev-parse", "--verify", "origin/develop^{commit}");
  const shallow = commitOf("rev-parse", "--is-shallow-repository") !== "false";
  const stackedOn = ["develop", "main"].includes(env.GITHUB_BASE_REF) ? "" : env.GITHUB_BASE_REF;
  const target = `origin/${stackedOn || "develop"}`;
  let base = head && develop && !shallow ? commitOf("merge-base", head, target) : null;
  if (!base) {
    result.measured = false;
    const reason = `the full history of ${target} is not here`;
    if (env.GITHUB_ACTIONS === "true") result.fatal.push(`[pack-version] ${reason}; check out with fetch-depth: 0`);
    else result.summary = `not measured, because ${reason}; the Ontology workflow measures it`;
    return result;
  }

  // Newest first, ending at the commit before the manifest carried a version.
  function* versionedStates(tip) {
    const commits = git("log", "--first-parent", "--format=%H", tip, "--", AGENT_MANIFEST_PATH) ?? "";
    for (const commit of commits.split("\n").filter(Boolean)) {
      const text = git("show", `${commit}:${AGENT_MANIFEST_PATH}`);
      const manifest = text === null ? null : JSON.parse(text);
      if (!manifest?.pack) return;
      yield { commit, text, manifest };
    }
  }
  const answersAt = (commit) => JSON.parse(git("show", `${commit}:${SIDECAR_PATH}`) ?? "{}").meaning_changes ?? [];
  const without = (answers, known) => answers.filter((answer) => !known.some((entry) => isDeepStrictEqual(entry, answer)));

  // A checkout may convert line endings; the committed content has not changed.
  const text = readFileSync(path.join(root, AGENT_MANIFEST_PATH), "utf8").replace(/\r\n/g, "\n");
  const manifest = JSON.parse(text);
  const { version } = manifest.pack;
  const textAt = (commit) => git("show", `${commit}:${AGENT_MANIFEST_PATH}`);

  const onDevelop = env.GITHUB_REF === "refs/heads/develop" || head === develop;
  if (onDevelop && text === textAt(base)) {
    for (const state of versionedStates(head)) {
      if (state.manifest.pack.version !== version || state.text === text) continue;
      result.errors.push(
        `[pack-version] ${version} already named different content on develop at ${state.commit.slice(0, 9)}; raise pack.version in a follow-up pull request`
      );
      return result;
    }
    base = commitOf("rev-parse", "--verify", `${head}^1`) ?? base;
  }
  const baseText = textAt(base);
  const baseManifest = baseText === null ? null : JSON.parse(baseText);

  // The answers are not in the manifest, so they are checked even when the manifest did not move.
  const answers = ontology.meaning_changes;
  const baseAnswers = answersAt(base);
  const fresh = without(answers, baseAnswers);
  for (const { item, version: recorded } of without(baseAnswers, answers)) {
    result.errors.push(`[pack-version] the meaning_changes entry for ${item} at ${recorded} is gone; the list only grows`);
  }
  if (baseManifest?.pack) {
    const since = baseManifest.pack.version;
    for (const { item, version: recorded } of fresh) {
      if (compareVersions(recorded, since) > 0 && compareVersions(recorded, version) <= 0) continue;
      result.errors.push(
        `[pack-version] the new meaning_changes entry for ${item} names ${recorded}; it must name a version after ${since}, up to this pack's ${version}`
      );
    }
  }
  if (result.errors.length > 0) return result;

  if (text === baseText) {
    result.summary = onDevelop ? `${version} names one content on develop` : `${version} is unchanged from ${target}`;
    return result;
  }

  if (!baseManifest?.pack) {
    result.summary = `${version} is the first versioned pack`;
    return result;
  }

  const baseVersion = baseManifest.pack.version;
  const states = [...versionedStates(develop)];
  // Every state develop had before this change counts, so a word lost there is still missed later.
  const reached = new Set((git("rev-list", base) ?? "").split("\n"));
  const earlier = states.filter(({ commit }) => reached.has(commit)).map((state) => state.manifest);
  result.errors.push(...new Set([baseManifest, ...earlier].flatMap((pack) => lostWords(pack, manifest))));
  // A word this change retires names a version after the base. One put back after it was lost keeps
  // the version that retired it, and without a raise the sizing below says what to do first.
  const baseWords = packWords(baseManifest);
  const retiredBefore = new Set(earlier.flatMap((pack) => [...packWords(pack)]).map(([item, retiredIn]) => `${item} ${retiredIn}`));
  for (const [item, retiredIn] of compareVersions(version, baseVersion) > 0 ? packWords(manifest) : []) {
    if (retiredIn === null || (baseWords.get(item) ?? null) !== null) continue;
    if (compareVersions(retiredIn, baseVersion) > 0 || retiredBefore.has(`${item} ${retiredIn}`)) continue;
    result.errors.push(`[pack-version] ${item} names ${retiredIn} as its retired_in, but that is not after ${baseVersion} and no earlier pack retired it then; name this pack's ${version}`);
  }
  if (result.errors.length > 0) return result;

  const first = states.findLast((state) => state.manifest.pack.version === baseVersion)
    ?? { commit: base, manifest: baseManifest };
  const answersSince = without(answers, answersAt(first.commit));
  // This pull request's edits need their own answers; whatever landed earlier under the same
  // version needs one given since the first state that held it.
  const unanswered = (before, given) =>
    packRaise(before, manifest).changes
      .filter(({ item }) => item && !given.some((answer) => answer.item === item));
  const missing = new Map(
    [...unanswered(baseManifest, fresh), ...unanswered(first.manifest, answersSince)].map((change) => [change.label, change.item])
  );
  for (const [label, item] of missing) {
    result.errors.push(
      `[pack-version] ${label} changed, but ${item} has no new meaning_changes entry; record whether its meaning stayed the same, widened or narrowed`
    );
  }
  // The size of an edited meaning is unknown until it has an answer.
  if (result.errors.length > 0) return result;

  // Both contents carried this version, so the raise covers the larger step. Undoing part of a
  // clash changes nothing since the first state, but it does change what landed last.
  const raises = [packRaise(first.manifest, manifest, answersSince), packRaise(baseManifest, manifest, fresh)];
  const needed = PACK_LEVELS.findLast((level) => raises.some((raise) => raise.level === level)) ?? "patch";
  const smallest = raiseVersion(baseVersion, needed);
  const moved = [...new Set(raises.flatMap(({ changes }) => changes).filter((change) => change.level === needed).map((change) => change.label))];
  if (compareVersions(version, smallest) < 0) {
    result.errors.push(
      `[pack-version] pack.version is ${version}, but the content since ${baseVersion} needs at least ${smallest} (${needed}): ${moved.join("; ") || "pack.released_at, list order or formatting"}`
    );
  }
  result.summary = `${baseVersion} to ${version}, a ${needed} change measured from ${first.commit.slice(0, 9)}`;
  return result;
}

function buildDocs(root) {
  // Docusaurus compiles the generated MDX and data already on disk. Require
  // those inputs to match their owners before trusting the IDs in a fresh build.
  execFileSync(process.execPath, ["scripts/docs/generate.mjs", "--check"], { cwd: root, stdio: "inherit" });
  execFileSync("bun", ["run", "--cwd", "docs", "build"], { cwd: root, stdio: "inherit" });
}

export function generateOntologyArtifacts(root, ontology, projections, verifyDocs = buildDocs) {
  const manifest = renderAgentManifest(ontology, projections);
  const hasStatuses = projections.community_terms?.some((term) => term.status !== undefined);
  const changedDocs = [];
  try {
    for (const [file, content] of [
      [GENERATED_REFERENCE_PATH, renderOntologyMdx(ontology, projections)],
      [GENERATED_CLAIMS_PATH, renderMarketingClaimsMdx(projections)],
    ]) {
      const target = path.join(root, file);
      const previous = existsSync(target) ? readFileSync(target, "utf8") : null;
      if (previous === content) continue;
      writeFileSync(target, content);
      changedDocs.push({ target, previous, content });
    }
    // Build with the proposed docs in place before exposing guide and glossary links.
    if (hasStatuses) verifyDocs(root);
    writeFileSync(path.join(root, AGENT_MANIFEST_PATH), manifest);
  } catch (error) {
    for (const { target, previous, content } of changedDocs) {
      if (!existsSync(target) || readFileSync(target, "utf8") !== content) continue;
      if (previous === null) unlinkSync(target);
      else writeFileSync(target, previous);
    }
    throw error;
  }
}

const EVIDENCE_MAX_AGE_DAYS = 90;
const DAY_MS = 86_400_000;

// Every dated claim nobody has checked in `EVIDENCE_MAX_AGE_DAYS`, oldest first. A date in the future
// is listed too, because a wrong year would otherwise hide a claim until that year came round. One day
// ahead is fine: `today` is UTC, and someone further east may already be on tomorrow.
export function listOldEvidence(projections, today) {
  const records = [
    ...projections.capabilities.flatMap(({ ref, verified_at, chains = {} }) => [
      { name: ref, verified_at },
      ...Object.entries(chains).map(([id, chain]) => ({ name: `${ref} on chain ${id}`, verified_at: chain.verified_at })),
    ]),
    ...projections.marketing_claims.map(({ id, verified_at }) => ({ name: `claim:${id}`, verified_at })),
  ];
  return records
    .map((record) => ({ ...record, ageDays: Math.round((Date.parse(today) - Date.parse(record.verified_at)) / DAY_MS) }))
    .filter(({ ageDays }) => ageDays > EVIDENCE_MAX_AGE_DAYS || ageDays < -1)
    .sort((a, b) => b.ageDays - a.ageDays);
}

export function describeOldEvidence(old) {
  if (old.length === 0) return `ontology-evidence: every record was checked in the last ${EVIDENCE_MAX_AGE_DAYS} days.`;
  return [
    `ontology-evidence: ${old.length} record(s) need a fresh check, oldest first.`,
    ...old.map(({ name, verified_at, ageDays }) =>
      ageDays < 0
        ? `- ${name}: dated ${verified_at}, which has not happened yet`
        : `- ${name}: last checked ${verified_at}, ${ageDays} days ago`
    ),
  ].join("\n");
}

async function main() {
  const generateMode = process.argv.includes("--generate");

  const sidecarAbs = path.join(REPO_ROOT, SIDECAR_PATH);
  if (!existsSync(sidecarAbs)) {
    console.error(`check-ontology: missing sidecar ${SIDECAR_PATH}`);
    process.exit(2);
  }
  let ontology;
  try {
    ontology = JSON.parse(readFileSync(sidecarAbs, "utf8"));
  } catch (error) {
    console.error(`check-ontology: could not parse ${SIDECAR_PATH}: ${error.message}`);
    process.exit(2);
  }

  const projectionsAbs = path.join(REPO_ROOT, PROJECTIONS_PATH);
  if (!existsSync(projectionsAbs)) {
    console.error(`check-ontology: missing projections ${PROJECTIONS_PATH}`);
    process.exit(2);
  }
  let projections;
  try {
    projections = JSON.parse(readFileSync(projectionsAbs, "utf8"));
  } catch (error) {
    console.error(`check-ontology: could not parse ${PROJECTIONS_PATH}: ${error.message}`);
    process.exit(2);
  }

  const qaCatalogAbs = path.join(REPO_ROOT, QA_CATALOG_PATH);
  if (!existsSync(qaCatalogAbs)) {
    console.error(`check-ontology: missing QA catalog ${QA_CATALOG_PATH}`);
    process.exit(2);
  }
  let qaCatalog;
  try {
    qaCatalog = JSON.parse(readFileSync(qaCatalogAbs, "utf8"));
  } catch (error) {
    console.error(`check-ontology: could not parse ${QA_CATALOG_PATH}: ${error.message}`);
    process.exit(2);
  }

  const lexiconAbs = path.join(REPO_ROOT, LEXICON_PATH);
  if (!existsSync(lexiconAbs)) {
    console.error(`check-ontology: missing lexicon record types ${LEXICON_PATH}`);
    process.exit(2);
  }
  let lexicon;
  try {
    lexicon = JSON.parse(readFileSync(lexiconAbs, "utf8"));
  } catch (error) {
    console.error(`check-ontology: could not parse ${LEXICON_PATH}: ${error.message}`);
    process.exit(2);
  }

  const fileExists = (file) => existsSync(path.join(REPO_ROOT, file));
  const integrityErrors = [
    ...checkSidecarIntegrity(ontology, fileExists),
    ...checkLexiconMatches(ontology, lexicon),
    ...checkProjectionIntegrity(ontology, projections, fileExists),
    ...checkQaCatalogRoles(ontology, qaCatalog),
  ];
  if (integrityErrors.length > 0) {
    console.error("check-ontology: sidecar integrity failed:\n");
    for (const error of integrityErrors) console.error(`- ${error}`);
    process.exit(2);
  }

  // Always exits 0: a check that fails because a date passed stops people who changed nothing.
  if (process.argv.includes("--old-evidence")) {
    console.log(describeOldEvidence(listOldEvidence(projections, new Date().toISOString().slice(0, 10))));
    return;
  }

  if (process.argv.includes("--built-guides")) {
    const errors = await checkBuiltStatusLinks(projections.community_terms ?? [], path.join(REPO_ROOT, "docs/build/site"));
    if (errors.length) {
      console.error("Status link verification needs a current Docs build. Run bun run --cwd docs build.");
      for (const error of errors) console.error(`- ${error}`);
      process.exit(2);
    }
    console.log("All status guide and glossary links resolve in the built documentation.");
    return;
  }

  if (generateMode) {
    generateOntologyArtifacts(REPO_ROOT, ontology, projections);
    console.log("Generated 3 ontology projections (reference, claims, agent manifest).");
    return;
  }

  const { fatal, errors, findings, counts } = runGuards(ontology, projections);
  if (fatal.length > 0) {
    console.error("check-ontology: could not evaluate anchors:\n");
    for (const error of fatal) console.error(`- ${error}`);
    process.exit(2);
  }

  const artifacts = checkGeneratedArtifacts(ontology, projections);
  errors.push(...artifacts.errors);

  // A stale manifest would be measured as content nobody wrote, so regenerate first.
  const pack = artifacts.errors.length > 0 ? null : checkPackVersion({ root: REPO_ROOT, ontology });
  if (pack?.fatal.length > 0) {
    console.error("check-ontology: could not measure the pack version:\n");
    for (const error of pack.fatal) console.error(`- ${error}`);
    process.exit(2);
  }
  errors.push(...(pack?.errors ?? []));

  const baselineAbs = path.join(REPO_ROOT, BASELINE_PATH);
  if (!existsSync(baselineAbs)) {
    console.error(`check-ontology: missing baseline ${BASELINE_PATH}`);
    process.exit(2);
  }
  let baseline;
  try {
    baseline = JSON.parse(readFileSync(baselineAbs, "utf8"));
  } catch (error) {
    console.error(`check-ontology: could not parse ${BASELINE_PATH}: ${error.message}`);
    process.exit(2);
  }
  const { errors: baselineErrors, warnings, matched } = reconcileBaseline(findings, baseline, new Date());
  errors.push(...baselineErrors);

  if (errors.length > 0) {
    console.error("Ontology drift check failed:\n");
    for (const error of errors) console.error(`- ${error}`);
    process.exit(1);
  }

  console.log(
    `✅ sidecar-integrity: ${ontology.entities.length} entities, ${ontology.vocabularies.length} vocabularies, ${Object.keys(ontology.schemas).length} schemas, ${ontology.constraints.length} constraint records, ${ontology.state_machines.length} state-machine records structurally valid`
  );
  const seasonSteps = (ontology.loop?.steps ?? []).reduce((total, step) => total + step.season_steps.length, 0);
  console.log(
    `✅ declared-terms: ${(ontology.declared_terms ?? []).length} declared terms and ${seasonSteps} season steps structurally valid`
  );
  console.log(`✅ declared-role-mirrors: ${counts["declared-role-mirrors"]} declared role groups match their code`);
  console.log(`✅ solidity-enums: ${counts["solidity-enums"]} enums verified`);
  console.log(`✅ graphql-enums: ${counts["graphql-enums"]} enums verified`);
  console.log(`✅ shared-ts-vocab: ${counts["shared-ts-vocab"]} declarations verified`);
  console.log(`✅ eas-schemas: ${counts["eas-schemas"]} schemas verified (↷ ${counts["eas-schemas-skipped"]} specified skipped)`);
  console.log("✅ docs-glossary: entity count, entities, personas, surfaces, capital ordering, and definitions locked");
  console.log(`✅ mappings: ${counts.mappings} mappings verified`);
  console.log(`✅ anchor-symbols: ${counts["anchor-symbols"]} stable implementation anchors verified`);
  console.log(`✅ rule-tests: ${counts["rule-tests"]} test(s) named by rules found`);
  console.log(`✅ spec-arrival: ${counts["spec-arrival"]} planned anchors watched`);
  console.log(`✅ pattern-watch: ${counts["pattern-watch"]} watches evaluated`);
  console.log(`✅ docs-term-reference: ${counts["docs-term-reference"]} glossary term entries resolved`);
  console.log(`✅ client-glossary: ${counts["client-glossary"]} client terms and deep links resolved`);
  console.log("✅ generated-staleness: 3 artifacts current and deterministic");
  console.log(`${pack.measured ? "✅" : "↷"} pack-version: ${pack.summary}`);
  console.log(`✅ baseline: ${matched} finding(s) baselined`);
  for (const warning of warnings) console.log(`⚠️ ${warning}`);
  console.log(`check-ontology: all guards passed, ${matched} baselined finding(s).`);
}

const isDirectRun = process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(__filename);
if (isDirectRun) {
  try {
    await main();
  } catch (error) {
    console.error("check-ontology crashed:", error);
    process.exit(1);
  }
}
