// Injected EAS attestations for the deployed read suites. A scenario's `extensions.eas` part
// changes named fields on real attestations (an overlay), copies a real attestation under a new
// UID (a clone) or adds a complete attestation (a row), and every EAS GraphQL read the page or the
// test sends answers as if EAS held that state. Everything the part does not name stays real.
//
// The rewrite keeps the query's meaning. The attestations the part names are held out of the
// request (`id: {notIn: ...}`), the request is widened to the first page that could hold them, and
// the scenario's records are filtered, ordered and paged here with the query's own where, orderBy,
// take and skip. A count (aggregateAttestation `_count { _all }`) adds the records its filter
// admits. Decoded fields change by name, and `data` is encoded again from them, so the raw and
// decoded forms of an attestation always agree with its schema. A shape this module cannot answer
// faithfully (a relation filter, a nested selection on a changed record, a cursor, a group-by)
// throws, so the case fails instead of reading a wrong answer.
import type { Request, Route } from "@playwright/test";
import {
  type ArgumentNode,
  type FieldNode,
  Kind,
  type OperationDefinitionNode,
  parse,
  print,
  type SelectionNode,
  valueFromASTUntyped,
  type VariableDefinitionNode,
  visit,
} from "graphql";
import {
  type AbiParameter,
  encodeAbiParameters,
  getAddress,
  isAddress,
  keccak256,
  parseAbiParameters,
  toHex,
} from "viem";
import type { RequestHandler } from "./qa-injection";

type Scalar = string | number | boolean | null;

/** One attestation as EAS's GraphQL API returns it, scalar fields only. */
export type AttestationRecord = { id: string } & Record<string, Scalar>;

/** The scalar fields of EAS's `Attestation` type, and how each compares. */
const FIELDS = {
  id: "string",
  data: "string",
  decodedDataJson: "string",
  recipient: "string",
  attester: "string",
  time: "int",
  timeCreated: "int",
  expirationTime: "int",
  revocationTime: "int",
  refUID: "string",
  revocable: "bool",
  revoked: "bool",
  txid: "string",
  schemaId: "string",
  ipfsHash: "string",
  isOffchain: "bool",
} as const;
type FieldName = keyof typeof FIELDS;
const FIELD_NAMES = Object.keys(FIELDS) as FieldName[];

/** A decoded schema value, given the way a scenario writes it. Integers may be decimal strings. */
type DecodedInput = string | number | boolean | readonly string[];

/**
 * What a scenario changes on one attestation. The identity fields (`id`, `schemaId`) and the raw
 * encodings (`data`, `decodedDataJson`) are not set directly: decoded values change through
 * `decoded`, which rewrites both encodings from the attestation's own schema.
 */
interface AttestationChange {
  attester?: string;
  recipient?: string;
  /** Seconds. Setting one of `time` and `timeCreated` sets the other too, as EAS records them. */
  time?: number;
  timeCreated?: number;
  expirationTime?: number;
  revocationTime?: number;
  refUID?: string;
  revocable?: boolean;
  revoked?: boolean;
  txid?: string;
  ipfsHash?: string;
  isOffchain?: boolean;
  decoded?: Record<string, DecodedInput>;
}

/** A scenario's `extensions.eas` part. */
export interface EasState {
  /** Real attestations, by UID, whose named fields read differently. */
  overlays?: { id: string; set: AttestationChange }[];
  /** Copies of the real attestation `from` under the new UID `id`, with `set` applied. */
  clones?: { from: string; id: string; set?: AttestationChange }[];
  /** Complete attestations EAS does not hold; each names every scalar field itself. */
  rows?: AttestationRecord[];
}

/** The part with the real records it names: what every EAS read is answered with. */
export interface ResolvedEas {
  /** UIDs held out of every request: the overlaid real attestations and the added ones. */
  held: string[];
  /** The overlaid real attestations as EAS holds them. */
  originals: AttestationRecord[];
  /** The attestations the scenario answers with: overlaid, cloned and added. */
  records: AttestationRecord[];
}

/** A read whose answer would not be what EAS would return for the injected state. */
class EasInjectionUnsupported extends Error {}

function unsupported(message: string): never {
  throw new EasInjectionUnsupported(
    `Injected EAS state cannot answer this query faithfully: ${message}`
  );
}

/** A stable attestation UID for a scenario's added record, from a label that names it. */
export function qaAttestationUid(label: string): string {
  return keccak256(toHex(`green-goods-qa-injected:${label}`));
}

const UID = /^0x[0-9a-f]{64}$/;

function uid(value: unknown, what: string): string {
  const id = typeof value === "string" ? value.toLowerCase() : "";
  if (!UID.test(id)) throw new Error(`${what} is not an attestation UID: ${String(value)}`);
  return id;
}

function list<T>(value: T | readonly T[]): readonly T[] {
  return Array.isArray(value) ? value : [value as T];
}

// ---------------------------------------------------------------------------------------------
// Decoded data. EAS stores each attestation's ABI-encoded `data` and, beside it, the decoded
// fields as JSON: [{name, type, signature, value: {name, type, value}}]. A change rewrites the
// JSON value in the form the record already uses and encodes `data` again from every field.

interface DecodedEntry {
  name: string;
  type: string;
  signature?: string;
  value: { name?: string; type?: string; value: unknown };
}

function decodedEntries(record: AttestationRecord): DecodedEntry[] {
  let entries: unknown;
  try {
    entries = JSON.parse(String(record.decodedDataJson));
  } catch {
    unsupported(`attestation ${record.id} has no decoded data to change`);
  }
  if (
    !Array.isArray(entries) ||
    !entries.every(
      (e) =>
        e &&
        typeof e.name === "string" &&
        typeof e.type === "string" &&
        e.value &&
        typeof e.value === "object" &&
        "value" in e.value
    )
  )
    unsupported(`attestation ${record.id} has decoded data in an unknown shape`);
  return entries as DecodedEntry[];
}

const INTEGER = /^u?int\d*$/;

function integerOf(value: unknown): bigint {
  if (value && typeof value === "object" && "hex" in value) return BigInt(String(value.hex));
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === "string" && /^(0x[0-9a-f]+|-?\d+)$/i.test(value)) return BigInt(value);
  if (typeof value === "bigint") return value;
  return unsupported(`${JSON.stringify(value)} is not an integer`);
}

/** The value viem encodes for one decoded JSON value of a Solidity type. */
function abiValue(type: string, value: unknown): unknown {
  if (type.endsWith("[]")) {
    if (!Array.isArray(value)) unsupported(`${type} value is not a list`);
    return value.map((item) => abiValue(type.slice(0, -2), item));
  }
  if (INTEGER.test(type)) return integerOf(value);
  if (type === "bool") {
    if (typeof value !== "boolean") unsupported(`bool value ${JSON.stringify(value)}`);
    return value;
  }
  if (type === "string") {
    if (typeof value !== "string") unsupported(`string value ${JSON.stringify(value)}`);
    return value;
  }
  if (type === "address" || /^bytes\d*$/.test(type)) {
    if (typeof value !== "string" || !/^0x[0-9a-fA-F]*$/.test(value))
      unsupported(`${type} value ${JSON.stringify(value)}`);
    return value;
  }
  return unsupported(`decoded field type ${type}`);
}

/** The decoded JSON value for `input`, written the way the record already writes this field. */
function jsonValue(type: string, previous: unknown, input: DecodedInput): unknown {
  if (type.endsWith("[]")) {
    if (!Array.isArray(input)) unsupported(`${type} needs a list`);
    const sample = Array.isArray(previous) ? previous[0] : undefined;
    return input.map((item) => jsonValue(type.slice(0, -2), sample, item as DecodedInput));
  }
  if (INTEGER.test(type)) {
    const value = integerOf(input);
    if (previous && typeof previous === "object" && "hex" in previous) {
      const hex = value.toString(16);
      return { type: "BigNumber", hex: `0x${hex.length % 2 ? "0" : ""}${hex}` };
    }
    if (typeof previous === "string") return value.toString();
    return Number(value);
  }
  if (type === "address") {
    if (typeof input !== "string" || !isAddress(input)) unsupported(`address ${String(input)}`);
    return getAddress(input);
  }
  if (/^bytes\d+$/.test(type)) {
    const width = Number(type.slice(5));
    if (typeof input !== "string" || !new RegExp(`^0x[0-9a-fA-F]{${width * 2}}$`).test(input))
      unsupported(`${type} value ${String(input)}`);
    return input.toLowerCase();
  }
  abiValue(type, input);
  return input;
}

function parameters(entries: DecodedEntry[]): readonly AbiParameter[] {
  return parseAbiParameters(
    entries.map((e) => e.signature ?? `${e.type} ${e.name}`).join(",")
  ) as readonly AbiParameter[];
}

function encode(entries: DecodedEntry[]): string {
  return encodeAbiParameters(
    parameters(entries),
    entries.map((e) => abiValue(e.type, e.value.value))
  ).toLowerCase();
}

/** Fails unless the record's raw data is exactly its decoded fields, encoded with its schema. */
function assertConsistent(record: AttestationRecord): void {
  if (encode(decodedEntries(record)) !== String(record.data).toLowerCase())
    unsupported(`attestation ${record.id}'s data does not encode its decoded fields`);
}

function withDecoded(
  record: AttestationRecord,
  decoded: Record<string, DecodedInput>
): AttestationRecord {
  assertConsistent(record);
  const entries = decodedEntries(record);
  for (const [name, input] of Object.entries(decoded)) {
    const entry = entries.find((e) => e.name === name);
    if (!entry) unsupported(`attestation ${record.id}'s schema has no field ${name}`);
    entry.value.value = jsonValue(entry.type, entry.value.value, input);
  }
  return { ...record, decodedDataJson: JSON.stringify(entries), data: encode(entries) };
}

const FIXED = new Set(["id", "schemaId", "data", "decodedDataJson"]);

/** A record with `change` applied, every value checked against the field's type. */
function applyChange(record: AttestationRecord, change: AttestationChange = {}) {
  let next: AttestationRecord = { ...record };
  for (const [field, value] of Object.entries(change)) {
    if (field === "decoded" || value === undefined) continue;
    if (FIXED.has(field)) unsupported(`setting ${field} directly`);
    const kind = FIELDS[field as FieldName];
    if (!kind) unsupported(`unknown attestation field ${field}`);
    if (kind === "int" && !Number.isSafeInteger(value)) unsupported(`${field} must be an integer`);
    if (kind === "bool" && typeof value !== "boolean") unsupported(`${field} must be a boolean`);
    if (kind === "string" && typeof value !== "string") unsupported(`${field} must be a string`);
    next[field] =
      field === "attester" || field === "recipient"
        ? isAddress(value as string)
          ? getAddress(value as string)
          : unsupported(`${field} ${String(value)} is not an address`)
        : (value as Scalar);
  }
  // EAS sets both from the block that recorded the attestation.
  if (change.time !== undefined && change.timeCreated === undefined) next.timeCreated = change.time;
  if (change.timeCreated !== undefined && change.time === undefined) next.time = change.timeCreated;
  if (change.decoded && Object.keys(change.decoded).length)
    next = withDecoded(next, change.decoded);
  return next;
}

/** Checks a scenario's part and fills in the real attestations it names, read with `read`. */
export async function resolveEasState(
  part: unknown,
  read: (ids: string[]) => Promise<AttestationRecord[]>
): Promise<ResolvedEas> {
  if (!part || typeof part !== "object" || Array.isArray(part))
    throw new Error("The eas part of a scenario must be an object.");
  const state = part as EasState;
  const overlays = (state.overlays ?? []).map((o) => ({ ...o, id: uid(o.id, "An overlay") }));
  const clones = (state.clones ?? []).map((c) => ({
    ...c,
    id: uid(c.id, "A clone"),
    from: uid(c.from, "A clone's source"),
  }));
  const rows: AttestationRecord[] = (state.rows ?? []).map((r) => ({
    ...r,
    id: uid(r.id, "A row"),
  }));
  const named = [
    ...new Set([
      ...overlays.map((o) => o.id),
      ...clones.flatMap((c) => [c.id, c.from]),
      ...rows.map((r) => r.id),
    ]),
  ];
  const real = new Map((named.length ? await read(named) : []).map((r) => [r.id.toLowerCase(), r]));
  const originals: AttestationRecord[] = [];
  const records: AttestationRecord[] = [];
  for (const overlay of overlays) {
    const original = real.get(overlay.id);
    if (!original) throw new Error(`EAS holds no attestation ${overlay.id} to change.`);
    originals.push(original);
    records.push(applyChange(original, overlay.set));
  }
  for (const clone of clones) {
    const template = real.get(clone.from);
    if (!template) throw new Error(`EAS holds no attestation ${clone.from} to copy.`);
    if (real.has(clone.id)) throw new Error(`EAS already holds the clone's UID ${clone.id}.`);
    records.push(applyChange({ ...template, id: clone.id }, clone.set));
  }
  for (const row of rows) {
    if (real.has(row.id)) throw new Error(`EAS already holds the row's UID ${row.id}.`);
    for (const field of FIELD_NAMES)
      if (row[field] === undefined) throw new Error(`Row ${row.id} lacks ${field}.`);
    assertConsistent(row);
    records.push(applyChange(row));
  }
  const held = records.map((r) => r.id);
  if (new Set(held).size !== held.length)
    throw new Error("The eas part names one attestation twice.");
  return { held, originals, records };
}

// ---------------------------------------------------------------------------------------------
// Filters and order, as EAS's Prisma-backed GraphQL API evaluates them.

function normalized(value: unknown, insensitive: boolean): unknown {
  return insensitive && typeof value === "string" ? value.toLowerCase() : value;
}

function compareValues(a: unknown, b: unknown): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  const x = String(a);
  const y = String(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

function equal(actual: unknown, expected: unknown, kind: string, insensitive: boolean): boolean {
  if (expected === null) return actual === null || actual === undefined;
  if (kind === "int") return Number(actual) === Number(expected);
  return normalized(actual, insensitive) === normalized(expected, insensitive);
}

function matchesFilter(
  actual: unknown,
  filter: unknown,
  kind: string,
  field: string,
  inherited?: unknown
): boolean {
  if (!filter || typeof filter !== "object" || Array.isArray(filter))
    unsupported(`condition ${JSON.stringify(filter)} on ${field}`);
  const conditions = filter as Record<string, unknown>;
  const mode = conditions.mode ?? inherited;
  if (mode !== undefined && mode !== "default" && mode !== "insensitive")
    unsupported(`mode ${String(mode)}`);
  const insensitive = mode === "insensitive";
  return Object.entries(conditions).every(([operator, expected]) => {
    if (expected === undefined || operator === "mode") return true;
    switch (operator) {
      case "equals":
        return equal(actual, expected, kind, insensitive);
      case "in":
        return list(expected).some((v) => equal(actual, v, kind, insensitive));
      case "notIn":
        return !list(expected).some((v) => equal(actual, v, kind, insensitive));
      case "lt":
      case "lte":
      case "gt":
      case "gte": {
        if (actual === null || actual === undefined) return false;
        const order =
          kind === "int"
            ? Number(actual) - Number(expected)
            : compareValues(normalized(actual, insensitive), normalized(expected, insensitive));
        return operator === "lt"
          ? order < 0
          : operator === "lte"
            ? order <= 0
            : operator === "gt"
              ? order > 0
              : order >= 0;
      }
      case "contains":
      case "startsWith":
      case "endsWith": {
        if (kind !== "string" || typeof expected !== "string")
          unsupported(`${operator} on ${field}`);
        if (typeof actual !== "string") return false;
        const a = String(normalized(actual, insensitive));
        const e = String(normalized(expected, insensitive));
        return operator === "contains"
          ? a.includes(e)
          : operator === "startsWith"
            ? a.startsWith(e)
            : a.endsWith(e);
      }
      case "not":
        return expected !== null && typeof expected === "object"
          ? !matchesFilter(actual, expected, kind, field, mode)
          : !equal(actual, expected, kind, insensitive);
      default:
        return unsupported(`operator ${field}.${operator}`);
    }
  });
}

/** Whether one attestation satisfies an `AttestationWhereInput`. */
export function matchesEasWhere(record: AttestationRecord, where: unknown): boolean {
  if (where === undefined || where === null) return true;
  if (typeof where !== "object" || Array.isArray(where))
    unsupported(`where ${JSON.stringify(where)}`);
  return Object.entries(where as Record<string, unknown>).every(([field, condition]) => {
    if (condition === undefined) return true;
    if (field === "AND") return list(condition).every((part) => matchesEasWhere(record, part));
    if (field === "OR") return list(condition).some((part) => matchesEasWhere(record, part));
    if (field === "NOT") return list(condition).every((part) => !matchesEasWhere(record, part));
    const kind = FIELDS[field as FieldName];
    if (!kind) unsupported(`filter on ${field}`);
    return matchesFilter(record[field], condition, kind, field);
  });
}

type Order = Array<[FieldName, "asc" | "desc"]>;

function orderOf(value: unknown): Order {
  if (value === undefined || value === null) return [];
  return list(value).flatMap((item) =>
    Object.entries((item ?? {}) as Record<string, unknown>).map(([field, direction]) => {
      if (!FIELDS[field as FieldName] || typeof direction !== "string")
        unsupported(`ordering by ${field} ${JSON.stringify(direction)}`);
      return [field as FieldName, direction === "desc" ? "desc" : "asc"] as [
        FieldName,
        "asc" | "desc",
      ];
    })
  );
}

function sortRows(rows: Record<string, unknown>[], order: Order) {
  return [...rows].sort((a, b) => {
    for (const [field, direction] of order) {
      const result = compareValues(a[field], b[field]);
      if (result) return direction === "desc" ? -result : result;
    }
    return 0;
  });
}

// ---------------------------------------------------------------------------------------------
// Planning one request.

const LIST_ROOTS = new Set(["attestations", "findFirstAttestation", "findFirstAttestationOrThrow"]);
const UNIQUE_ROOTS = new Set(["attestation", "getAttestation"]);
const COUNT_ROOT = "aggregateAttestation";
const EAS_DEFAULT_TAKE = 100;
const GROUP_ROOT = "groupByAttestation";

function argumentValue(field: FieldNode, name: string, variables: Record<string, unknown>) {
  const arg = field.arguments?.find((a) => a.name.value === name);
  return arg ? valueFromASTUntyped(arg.value, variables) : undefined;
}

function fieldsOf(selections: readonly SelectionNode[] | undefined, root: string): FieldNode[] {
  return (selections ?? []).map((s) =>
    s.kind === Kind.FIELD ? s : unsupported(`fragments in ${root}`)
  );
}

/** One record shaped like the query's selection, plus the fields the merge reads. */
function project(record: AttestationRecord, selection: FieldNode[], added: string[], root: string) {
  const out: Record<string, unknown> = {};
  for (const field of selection) {
    const key = field.alias?.value ?? field.name.value;
    if (field.name.value === "__typename") {
      out[key] = "Attestation";
      continue;
    }
    if (field.selectionSet) unsupported(`nested ${field.name.value} on a changed ${root} record`);
    const value = record[field.name.value];
    if (value === undefined) unsupported(`attestation ${record.id} lacks ${field.name.value}`);
    out[key] = value;
  }
  for (const field of added) out[field] = record[field];
  return out;
}

function intArgument(value: unknown, name: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    unsupported(`${name} ${JSON.stringify(value)}`);
  return value as number;
}

function variable(name: string) {
  return { kind: Kind.VARIABLE, name: { kind: Kind.NAME, value: name } } as const;
}

function argumentNode(name: string, value: ArgumentNode["value"]): ArgumentNode {
  return { kind: Kind.ARGUMENT, name: { kind: Kind.NAME, value: name }, value };
}

interface EasPlan {
  query: string;
  variables: Record<string, unknown>;
  apply(data: Record<string, unknown>): Record<string, unknown>;
}

/**
 * Plans one EAS request against the resolved part, or returns undefined when nothing it reads can
 * meet a record the part names.
 */
export function planEasRequest(
  query: string,
  variables: Record<string, unknown>,
  operationName: string | undefined,
  resolved: ResolvedEas
): EasPlan | undefined {
  const document = parse(query);
  const operations = document.definitions.filter(
    (d): d is OperationDefinitionNode => d.kind === Kind.OPERATION_DEFINITION
  );
  const operation = operationName
    ? operations.find((o) => o.name?.value === operationName)
    : operations.length === 1
      ? operations[0]
      : undefined;
  if (!operation || operation.operation !== "query") return undefined;
  const meets = (where: unknown) =>
    resolved.records.some((r) => matchesEasWhere(r, where)) ||
    resolved.originals.some((r) => matchesEasWhere(r, where));
  const heldOut = (where: unknown) => ({
    AND: [...(where ? [where] : []), { id: { notIn: resolved.held } }],
  });
  const added: VariableDefinitionNode[] = [];
  const addVariable = (value: unknown): ArgumentNode["value"] => {
    const name = `qaEasWhere${added.length}`;
    added.push({
      kind: Kind.VARIABLE_DEFINITION,
      variable: variable(name),
      type: { kind: Kind.NAMED_TYPE, name: { kind: Kind.NAME, value: "AttestationWhereInput" } },
    });
    variables = { ...variables, [name]: value };
    return variable(name);
  };
  const steps: Array<(data: Record<string, unknown>) => void> = [];
  const selections: SelectionNode[] = [];
  for (const selection of operation.selectionSet.selections) {
    if (selection.kind !== Kind.FIELD) unsupported("top-level fragments");
    const name = selection.name.value;
    const key = selection.alias?.value ?? name;
    const where = argumentValue(selection, "where", variables);
    if (name === GROUP_ROOT) {
      if (meets(where)) unsupported(`${name} over a changed attestation`);
      selections.push(selection);
      continue;
    }
    if (UNIQUE_ROOTS.has(name)) {
      const id =
        typeof (where as { id?: unknown })?.id === "string"
          ? String((where as { id: string }).id).toLowerCase()
          : undefined;
      if (!id) unsupported(`${name} without an id`);
      if (!resolved.held.includes(id)) {
        selections.push(selection);
        continue;
      }
      const record = resolved.records.find((r) => r.id === id);
      const fields = fieldsOf(selection.selectionSet?.selections, name);
      steps.push((data) => {
        data[key] = record ? project(record, fields, [], name) : null;
      });
      continue;
    }
    if (name === COUNT_ROOT) {
      if (!meets(where)) {
        selections.push(selection);
        continue;
      }
      for (const arg of selection.arguments ?? [])
        if (arg.name.value !== "where") unsupported(`${name} with ${arg.name.value}`);
      const shape = fieldsOf(selection.selectionSet?.selections, name).filter(
        (f) => f.name.value !== "__typename"
      );
      const count = shape[0];
      const counted = fieldsOf(count?.selectionSet?.selections, name).filter(
        (f) => f.name.value !== "__typename"
      );
      if (
        shape.length !== 1 ||
        count.name.value !== "_count" ||
        counted.length !== 1 ||
        counted[0].name.value !== "_all"
      )
        unsupported(`${name} other than _count { _all }`);
      const countKey = count.alias?.value ?? "_count";
      const allKey = counted[0].alias?.value ?? "_all";
      const local = resolved.records.filter((r) => matchesEasWhere(r, where)).length;
      selections.push({
        ...selection,
        arguments: [argumentNode("where", addVariable(heldOut(where)))],
      });
      steps.push((data) => {
        const real = data[key] as Record<string, Record<string, unknown>> | null;
        const total = Number(real?.[countKey]?.[allKey]);
        if (!Number.isFinite(total)) unsupported(`EAS returned no count for ${key}`);
        data[key] = { ...real, [countKey]: { ...real![countKey], [allKey]: total + local } };
      });
      continue;
    }
    if (!LIST_ROOTS.has(name) || !meets(where)) {
      selections.push(selection);
      continue;
    }
    for (const arg of selection.arguments ?? [])
      if (!["where", "orderBy", "take", "skip"].includes(arg.name.value))
        unsupported(`${name} with ${arg.name.value}`);
    const first = name !== "attestations";
    const order = orderOf(argumentValue(selection, "orderBy", variables));
    const skip = intArgument(argumentValue(selection, "skip", variables), "skip") ?? 0;
    // EAS lists at most 100 rows when a query names no take.
    const take = first
      ? 1
      : (intArgument(argumentValue(selection, "take", variables), "take") ?? EAS_DEFAULT_TAKE);
    const fields = fieldsOf(selection.selectionSet?.selections, name);
    const selected = new Set(fields.map((f) => f.name.value));
    const needed = ["id", ...order.map(([field]) => field)];
    for (const field of fields)
      if (
        field.alias &&
        needed.includes(field.alias.value) &&
        field.alias.value !== field.name.value
      )
        unsupported(`alias ${field.alias.value} hides a field the merge reads`);
    const missing = [...new Set(needed)].filter((f) => !selected.has(f));
    const local = resolved.records.filter((r) => matchesEasWhere(r, where));
    const projected = local.map((r) => project(r, fields, missing, name));
    selections.push({
      ...selection,
      name: { kind: Kind.NAME, value: "attestations" },
      alias: { kind: Kind.NAME, value: key },
      arguments: [
        argumentNode("where", addVariable(heldOut(where))),
        ...(selection.arguments ?? []).filter((a) => a.name.value === "orderBy"),
        argumentNode("take", { kind: Kind.INT, value: String(skip + take) }),
      ],
      selectionSet: {
        kind: Kind.SELECTION_SET,
        selections: [
          ...(selection.selectionSet?.selections ?? []),
          ...missing.map(
            (field): FieldNode => ({ kind: Kind.FIELD, name: { kind: Kind.NAME, value: field } })
          ),
        ],
      },
    });
    steps.push((data) => {
      const real = data[key];
      if (!Array.isArray(real)) unsupported(`EAS returned no list for ${key}`);
      let rows: Record<string, unknown>[];
      if (order.length) rows = sortRows([...real, ...projected], order);
      else {
        // Without an order EAS lists in its own order; the scenario's records come after the
        // last real one, so they join a page only once the real list has ended.
        const complete = real.length < skip + take;
        rows = complete ? [...real, ...projected] : [...real];
      }
      rows = rows.slice(skip, skip + take).map((row) => {
        const copy = { ...row };
        for (const field of missing) delete copy[field];
        return copy;
      });
      if (!first) data[key] = rows;
      else if (rows[0]) data[key] = rows[0];
      else if (name === "findFirstAttestationOrThrow")
        unsupported(`${name} that the scenario leaves empty`);
      else data[key] = null;
    });
  }
  if (!steps.length) return undefined;
  // An operation answered wholly here still sends one field, which the answer then drops.
  const placeholder = !selections.length;
  if (placeholder)
    selections.push({ kind: Kind.FIELD, name: { kind: Kind.NAME, value: "__typename" } });
  const draft: OperationDefinitionNode = {
    ...operation,
    variableDefinitions: [...(operation.variableDefinitions ?? []), ...added],
    selectionSet: { ...operation.selectionSet, selections },
  };
  // A variable only a changed root read is no longer sent, or EAS rejects the operation for
  // declaring a variable it never uses.
  const used = new Set<string>();
  visit(draft.selectionSet, {
    Variable: (node) => {
      used.add(node.name.value);
    },
  });
  const rewritten = {
    ...document,
    definitions: document.definitions.map((d) =>
      d === operation
        ? {
            ...draft,
            variableDefinitions: draft.variableDefinitions?.filter((v) =>
              used.has(v.variable.name.value)
            ),
          }
        : d
    ),
  };
  return {
    query: print(rewritten),
    variables: Object.fromEntries(Object.entries(variables).filter(([name]) => used.has(name))),
    apply(data) {
      const out = { ...data };
      for (const step of steps) step(out);
      if (placeholder) delete out.__typename;
      return out;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The request handler.

const RESOLVE_QUERY = `query QaInjectedAttestations($where: AttestationWhereInput, $take: Int!) {
  attestations(where: $where, take: $take) { ${FIELD_NAMES.join(" ")} }
}`;

interface GraphQLBody {
  query: string;
  variables?: Record<string, unknown>;
  operationName?: string;
}

function bodyOf(request: Request): GraphQLBody | undefined {
  if (request.method() === "GET") {
    const params = new URL(request.url()).searchParams;
    const query = params.get("query");
    if (!query) return undefined;
    const variables = params.get("variables");
    return {
      query,
      variables: variables ? JSON.parse(variables) : undefined,
      operationName: params.get("operationName") ?? undefined,
    };
  }
  if (request.method() !== "POST") return undefined;
  let body: unknown;
  try {
    body = request.postDataJSON();
  } catch {
    return undefined;
  }
  if (Array.isArray(body)) unsupported("batched EAS queries");
  if (!body || typeof (body as GraphQLBody).query !== "string") return undefined;
  return body as GraphQLBody;
}

function headersOf(request: Request): Record<string, string> {
  const headers: Record<string, string> = {
    ...request.headers(),
    "content-type": "application/json",
  };
  delete headers["content-length"];
  return headers;
}

const resolutions = new WeakMap<object, Promise<ResolvedEas>>();

/** Reads the real attestations a part names, once per scenario, through the page's own route. */
function resolvedFor(part: unknown, route: Route): Promise<ResolvedEas> {
  const key = part && typeof part === "object" ? part : undefined;
  if (!key) return resolveEasState(part, async () => []);
  let pending = resolutions.get(key);
  if (!pending) {
    const request = route.request();
    const url = new URL(request.url());
    url.search = "";
    pending = resolveEasState(part, async (ids) => {
      const found: AttestationRecord[] = [];
      for (let start = 0; start < ids.length; start += 50) {
        const chunk = ids.slice(start, start + 50);
        const response = await route.fetch({
          url: url.href,
          method: "POST",
          headers: headersOf(request),
          postData: JSON.stringify({
            query: RESOLVE_QUERY,
            variables: { where: { id: { in: chunk } }, take: chunk.length },
          }),
        });
        const result = (await response.json()) as {
          data?: { attestations?: AttestationRecord[] };
          errors?: unknown[];
        };
        if (!response.ok() || result.errors?.length || !Array.isArray(result.data?.attestations))
          throw new Error(
            `The eas part's attestations could not be read: ${JSON.stringify(result.errors ?? response.status())}`
          );
        found.push(...result.data.attestations);
      }
      return found;
    });
    resolutions.set(key, pending);
  }
  return pending;
}

export const easHandler: RequestHandler = {
  name: "eas",
  matches: (url) =>
    /(^|\.)easscan\.org$/.test(url.hostname) && url.pathname.replace(/\/$/, "") === "/graphql",
  async answer(route, part) {
    const request = route.request();
    const body = bodyOf(request);
    if (!body) return false;
    const resolved = await resolvedFor(part, route);
    const plan = planEasRequest(body.query, body.variables ?? {}, body.operationName, resolved);
    if (!plan) return false;
    const url = new URL(request.url());
    if (request.method() === "GET") url.search = "";
    let response: Awaited<ReturnType<Route["fetch"]>>;
    let result: { data?: Record<string, unknown>; errors?: unknown[] };
    try {
      response = await route.fetch({
        url: url.href,
        method: "POST",
        headers: headersOf(request),
        postData: JSON.stringify({ ...body, query: plan.query, variables: plan.variables }),
      });
      result = (await response.json()) as typeof result;
    } catch {
      // The page navigated or closed while this read was in flight; nobody reads the answer.
      await route.abort().catch(() => undefined);
      return true;
    }
    if (result.errors?.length || !result.data) {
      await route.fulfill({ response, json: result });
      return true;
    }
    await route.fulfill({ response, json: { ...result, data: plan.apply(result.data) } });
    return true;
  },
};
