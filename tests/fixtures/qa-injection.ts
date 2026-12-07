// Injected QA state for the deployed read suites. A case that is Blocked only because the live
// indexer holds no record in the state it needs can run with GREEN_GOODS_QA_INJECT=1: its scenario
// changes named fields on real records (an overlay), adds complete records (a virtual row) or
// takes real records away (a hidden row), and every indexer query the page sends, the App's and
// the test's alike, answers as if the indexer held that state. The deployed build, the chain reads
// and every other record stay real.
//
// The rewrite keeps the query's meaning. Conditions on an overlaid field are taken out of the
// request and checked here against the changed value; ordering, distinct_on, offset and limit are
// applied again after rows are added or removed. An aggregate reads through when nothing it counts
// changed, and a hidden row's share of a count or sum is taken back out of it. A query shape this
// module cannot answer faithfully (any other aggregate over a changed entity, a by_pk read of one,
// a relation filter on a changed field, a nested selection on a virtual row) throws, so the route
// fails instead of returning a wrong answer. The scenario changes top-level reads of an entity: a
// nested selection that reaches a changed entity through another entity's relation reads it as it
// is, so a scenario picks records no such selection on its pages reaches.
import type { BrowserContext, Route } from "@playwright/test";
import {
  type ArgumentNode,
  type DocumentNode,
  type FieldNode,
  Kind,
  type ObjectFieldNode,
  type OperationDefinitionNode,
  parse,
  print,
  type ValueNode,
  valueFromASTUntyped,
  visit,
} from "graphql";

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

/** Real records whose named fields read differently, matched by their key fields. */
interface Overlay {
  entity: string;
  key: Record<string, string | number | boolean>;
  set: Row;
}

/**
 * A record the indexer does not hold. A clone copies a real record (found by `from`) with the
 * fields in `set` changed, so it carries every field any query selects; a plain `row` must name
 * every field itself.
 */
type VirtualRow =
  | { entity: string; row: Row }
  | { entity: string; from: Record<string, string | number | boolean>; set: Row };

/** A real record that reads as absent from every query that would return it, matched by key. */
interface HiddenRow {
  entity: string;
  key: Record<string, string | number | boolean>;
}

export interface Scenario {
  /** One sentence for the receipt and the report: what the run pretends the indexer holds. */
  summary: string;
  overlays?: Overlay[];
  rows?: VirtualRow[];
  hide?: HiddenRow[];
  /** IPFS documents by CID, answered on any gateway URL that names the CID. */
  documents?: Record<string, unknown>;
  /** State for the request handlers outside the indexer, keyed by handler name. */
  extensions?: Record<string, unknown>;
}

/**
 * Answers one kind of request outside the indexer, such as EAS attestations or contract reads,
 * from its own part of the scenario (`Scenario.extensions[name]`). Each kind lives in its own
 * module, so a new kind adds a handler without changing this one.
 */
export interface RequestHandler {
  /** The key of this handler's part in `Scenario.extensions`. */
  name: string;
  /** The requests this handler may answer, decided from the URL before the scenario exists. */
  matches(url: URL): boolean;
  /**
   * Answers the request from the scenario's part for this handler. Resolves false to let the
   * request through unchanged. Throws when it cannot answer faithfully; the case then fails.
   */
  answer(route: Route, part: unknown): Promise<boolean>;
}

class InjectionUnsupported extends Error {}

const OPERATORS = new Set([
  "_eq",
  "_neq",
  "_in",
  "_nin",
  "_gt",
  "_gte",
  "_lt",
  "_lte",
  "_is_null",
  "_contains",
  "_contained_in",
  "_ilike",
  "_like",
]);

function unsupported(message: string): never {
  throw new InjectionUnsupported(`Injected state cannot answer this query faithfully: ${message}`);
}

function isInteger(value: unknown): value is string | number | bigint {
  return (
    typeof value === "bigint" ||
    (typeof value === "number" && Number.isInteger(value)) ||
    (typeof value === "string" && /^-?\d+$/.test(value))
  );
}

function compare(a: unknown, b: unknown): number {
  if (isInteger(a) && isInteger(b)) {
    const x = BigInt(a);
    const y = BigInt(b);
    return x < y ? -1 : x > y ? 1 : 0;
  }
  const x = String(a);
  const y = String(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

function same(a: unknown, b: unknown): boolean {
  const aMissing = a === null || a === undefined;
  const bMissing = b === null || b === undefined;
  // Null and undefined match each other and nothing else, as loose equality had them.
  if (aMissing || bMissing) return aMissing && bMissing;
  if (Array.isArray(a) || Array.isArray(b)) return JSON.stringify(a) === JSON.stringify(b);
  return compare(a, b) === 0;
}

/** Hasura's comparison operators on scalar fields, evaluated against one row. */
export function matchesWhere(row: Row, where: Where | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([field, condition]) => {
    if (field === "_and") return (condition as Where[]).every((part) => matchesWhere(row, part));
    if (field === "_or") return (condition as Where[]).some((part) => matchesWhere(row, part));
    if (field === "_not") return !matchesWhere(row, condition as Where);
    if (!condition || typeof condition !== "object") unsupported(`condition on ${field}`);
    return Object.entries(condition as Where).every(([operator, expected]) => {
      if (!OPERATORS.has(operator)) unsupported(`relation or operator ${field}.${operator}`);
      if (!(field in row)) unsupported(`the row has no ${field} to compare`);
      const actual = row[field];
      switch (operator) {
        case "_eq":
          return same(actual, expected);
        case "_neq":
          return !same(actual, expected);
        case "_in":
          return (expected as unknown[]).some((value) => same(actual, value));
        case "_nin":
          return !(expected as unknown[]).some((value) => same(actual, value));
        case "_is_null":
          return (actual === null || actual === undefined) === expected;
        case "_like":
        case "_ilike": {
          const pattern = String(expected)
            .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
            .replace(/%/g, ".*")
            .replace(/_/g, ".");
          return new RegExp(`^${pattern}$`, operator === "_ilike" ? "is" : "s").test(
            String(actual)
          );
        }
        case "_contains":
        case "_contained_in": {
          // Array columns: every element of the smaller side appears in the larger one.
          const list = (value: unknown) => (Array.isArray(value) ? value : [value]);
          const [inner, outer] =
            operator === "_contains"
              ? [list(expected), list(actual)]
              : [list(actual), list(expected)];
          return inner.every((item) => outer.some((other) => same(item, other)));
        }
        default: {
          if (actual === null || actual === undefined) return false;
          const order = compare(actual, expected);
          return operator === "_gt"
            ? order > 0
            : operator === "_gte"
              ? order >= 0
              : operator === "_lt"
                ? order < 0
                : order <= 0;
        }
      }
    });
  });
}

/** Every top-level and boolean-nested field name a where clause reads. */
function fieldsOf(where: Where | undefined, into = new Set<string>()): Set<string> {
  for (const [field, condition] of Object.entries(where ?? {})) {
    if (field === "_and" || field === "_or")
      for (const part of condition as Where[]) fieldsOf(part, into);
    else if (field === "_not") fieldsOf(condition as Where, into);
    else into.add(field);
  }
  return into;
}

/**
 * Splits a where clause into the part the indexer still evaluates, kept as the original syntax so
 * enums and variables survive, and the part evaluated here because it reads a changed field. Only
 * conjunctions are split; a boolean branch that reads a changed field moves here whole.
 */
function splitWhere(
  node: ValueNode,
  variables: Record<string, unknown>,
  changed: Set<string>
): { server?: ValueNode; local: Where[] } {
  if (node.kind !== Kind.OBJECT) {
    const value = valueFromASTUntyped(node, variables) as Where;
    return [...fieldsOf(value)].some((f) => changed.has(f))
      ? { local: [value] }
      : { server: node, local: [] };
  }
  const kept: ObjectFieldNode[] = [];
  const local: Where[] = [];
  for (const field of node.fields) {
    const name = field.name.value;
    if (name === "_and" && field.value.kind === Kind.LIST) {
      const parts = field.value.values.map((part) => splitWhere(part, variables, changed));
      const serverParts = parts.map((p) => p.server).filter((p): p is ValueNode => !!p);
      if (serverParts.length)
        kept.push({ ...field, value: { kind: Kind.LIST, values: serverParts } });
      for (const p of parts) local.push(...p.local);
      continue;
    }
    const value = valueFromASTUntyped(field.value, variables);
    const reads =
      name === "_or" || name === "_not" || name === "_and"
        ? fieldsOf({ [name]: value } as Where)
        : new Set([name]);
    if ([...reads].some((read) => changed.has(read))) local.push({ [name]: value } as Where);
    else kept.push(field);
  }
  return { server: kept.length ? { kind: Kind.OBJECT, fields: kept } : undefined, local };
}

interface OrderTerm {
  field: string;
  descending: boolean;
  nullsFirst: boolean;
}

/** Hasura's order_by, with Postgres's default null placement: last ascending, first descending. */
function orderOf(value: unknown): OrderTerm[] {
  const items = Array.isArray(value) ? value : value ? [value] : [];
  return items.flatMap((item) =>
    Object.entries(item as Row).map(([field, direction]) => {
      if (typeof direction !== "string") unsupported(`ordering by relation ${field}`);
      const descending = direction.startsWith("desc");
      const nullsFirst = direction.endsWith("_nulls_first")
        ? true
        : direction.endsWith("_nulls_last")
          ? false
          : descending;
      return { field, descending, nullsFirst };
    })
  );
}

function sortRows(rows: Row[], order: OrderTerm[]): Row[] {
  if (!order.length) return rows;
  const missing = (value: unknown) => value === null || value === undefined;
  return [...rows].sort((a, b) => {
    for (const { field, descending, nullsFirst } of order) {
      const x = a[field];
      const y = b[field];
      if (missing(x) || missing(y)) {
        if (missing(x) && missing(y)) continue;
        return missing(x) === nullsFirst ? -1 : 1;
      }
      const result = compare(x, y);
      if (result) return descending ? -result : result;
    }
    return 0;
  });
}

function argument(field: FieldNode, name: string): ArgumentNode | undefined {
  return field.arguments?.find((a) => a.name.value === name);
}

/** Whether a row carries every key value, compared as the indexer would. */
function keyMatches(row: Row, key: Record<string, string | number | boolean>): boolean {
  return Object.entries(key).every(([field, value]) => same(row[field], value));
}

function nameNode(value: string): { kind: Kind.NAME; value: string } {
  return { kind: Kind.NAME, value };
}

function fieldNode(fieldName: string): FieldNode {
  return { kind: Kind.FIELD, name: nameNode(fieldName) };
}

/** `{a: {_eq: 1}, b: {_eq: "x"}}` for a key, as request syntax. */
function keyCondition(key: Record<string, string | number | boolean>): ValueNode {
  return {
    kind: Kind.OBJECT,
    fields: Object.entries(key).map(([column, value]) => ({
      kind: Kind.OBJECT_FIELD,
      name: nameNode(column),
      value: {
        kind: Kind.OBJECT,
        fields: [{ kind: Kind.OBJECT_FIELD, name: nameNode("_eq"), value: literal(value) }],
      },
    })),
  };
}

/** Every field name a selection reads, at any depth. */
function selectedNames(selection: FieldNode): Set<string> {
  const names = new Set<string>();
  if (selection.selectionSet)
    visit(selection.selectionSet, {
      Field: (node) => {
        names.add(node.name.value);
      },
    });
  return names;
}

interface FieldPlan {
  key: string;
  entity: string;
  where: Where | undefined;
  local: Where | undefined;
  order: OrderTerm[];
  distinct: string[];
  offset: number;
  limit: number | undefined;
  added: string[];
  selection: FieldNode[];
  overlays: Overlay[];
  rows: VirtualRow[];
  /** The helper field each clone's template is read from, for this selection alone. */
  clones: Map<VirtualRow, string>;
  hidden: HiddenRow[];
}

/** An aggregate over an entity with hidden rows: their share is read alongside and taken out. */
interface AggregatePlan {
  key: string;
  /** The response key of the one `aggregate` field. */
  aggregate: string;
  count: string;
  /** Whether `count` was added to the request and must leave the answer. */
  addedCount: boolean;
  /** Each `sum` field's response key and the columns it sums, by response key and name. */
  sums: Array<{ key: string; columns: Array<{ key: string; name: string }> }>;
  /** The alias of the read that returns the hidden rows this aggregate counted. */
  hiddenAlias: string;
}

/** `total` minus `parts`, keeping the indexer's number or numeric-string shape. */
function subtract(total: unknown, parts: unknown[]): unknown {
  const present = parts.filter((part) => part !== null && part !== undefined);
  if (total === null || total === undefined || !present.length) return total;
  if (isInteger(total) && present.every(isInteger)) {
    const rest = present.reduce<bigint>((sum, part) => sum - BigInt(part), BigInt(total));
    return typeof total === "string" ? rest.toString() : Number(rest);
  }
  return Number(total) - present.reduce<number>((sum, part) => sum + Number(part), 0);
}

export interface Plan {
  document: DocumentNode;
  variables: Record<string, unknown>;
  apply(data: Record<string, unknown>): Record<string, unknown>;
  /** Whether the scenario changes this answer from what the live records alone would give. */
  changes(data: Record<string, unknown>): boolean;
}

function scalarSelection(field: FieldNode): FieldNode[] {
  return (field.selectionSet?.selections ?? []).filter(
    (s): s is FieldNode => s.kind === Kind.FIELD
  );
}

/**
 * Plans the operation a request runs (the one `operationName` names, or the document's only one)
 * against the scenario, or returns undefined when it reads no changed entity.
 */
export function planQuery(
  query: string,
  supplied: Record<string, unknown>,
  scenario: Scenario,
  operationName?: string | null
): Plan | undefined {
  const document = parse(query);
  const operations = document.definitions.filter(
    (d): d is OperationDefinitionNode => d.kind === Kind.OPERATION_DEFINITION
  );
  const operation = operationName
    ? operations.find((d) => d.name?.value === operationName)
    : operations.length === 1
      ? operations[0]
      : unsupported("a document with several operations and no operationName");
  if (!operation || operation.operation !== "query") return undefined;
  // An omitted variable takes its declared default, as the indexer would read it.
  const variables = { ...supplied };
  for (const definition of operation.variableDefinitions ?? []) {
    const name = definition.variable.name.value;
    if (!(name in variables) && definition.defaultValue)
      variables[name] = valueFromASTUntyped(definition.defaultValue);
  }
  const overlays = scenario.overlays ?? [];
  const virtual = scenario.rows ?? [];
  const hidden = scenario.hide ?? [];
  const touched = new Set([
    ...overlays.map((o) => o.entity),
    ...virtual.map((r) => r.entity),
    ...hidden.map((h) => h.entity),
  ]);
  const plans: FieldPlan[] = [];
  const aggregatePlans: AggregatePlan[] = [];
  const cloneFields: FieldNode[] = [];
  const shareFields: FieldNode[] = [];

  // An aggregate is faithful when nothing it reads changed: overlays change no row's presence, so
  // it reads through, and a hidden row's share of a count or sum is read beside it and taken out.
  const planAggregate = (selection: FieldNode, base: string): FieldNode => {
    const label = selection.name.value;
    if (virtual.some((r) => r.entity === base)) unsupported(`${label} over added rows`);
    const other = (selection.arguments ?? []).find((a) => a.name.value !== "where");
    if (other) unsupported(`${label} with ${other.name.value}`);
    const whereArg = argument(selection, "where");
    const where = whereArg ? (valueFromASTUntyped(whereArg.value, variables) as Where) : undefined;
    const changed = new Set(
      overlays.filter((o) => o.entity === base).flatMap((o) => Object.keys(o.set))
    );
    const read = [...fieldsOf(where), ...selectedNames(selection)].find((f) => changed.has(f));
    if (read) unsupported(`${label} reads the changed ${read}`);
    const entityHidden = hidden.filter((h) => h.entity === base);
    if (!entityHidden.length) return selection;
    const parts = selection.selectionSet?.selections ?? [];
    const aggregate = parts[0];
    if (
      parts.length !== 1 ||
      aggregate.kind !== Kind.FIELD ||
      aggregate.name.value !== "aggregate" ||
      !aggregate.selectionSet
    )
      unsupported(`${label} beyond one aggregate over hidden rows`);
    let count: string | undefined;
    const sums: AggregatePlan["sums"] = [];
    for (const part of aggregate.selectionSet.selections) {
      if (part.kind !== Kind.FIELD) unsupported(`fragments in ${label}`);
      const key = part.alias?.value ?? part.name.value;
      if (part.name.value === "__typename") continue;
      if (part.name.value === "count" && !part.arguments?.length && count === undefined) {
        count = key;
        continue;
      }
      if (part.name.value !== "sum" || !part.selectionSet)
        unsupported(`${part.name.value} in ${label} over hidden rows`);
      if (part.selectionSet.selections.some((s) => s.kind !== Kind.FIELD))
        unsupported(`fragments in ${label}`);
      sums.push({
        key,
        columns: scalarSelection(part)
          .filter((c) => c.name.value !== "__typename")
          .map((c) => ({ key: c.alias?.value ?? c.name.value, name: c.name.value })),
      });
    }
    const addedCount = count === undefined;
    if (addedCount && sums.some((s) => s.key === "count"))
      unsupported(`${label} names a sum count`);
    const hiddenAlias = `qaHidden${aggregatePlans.length}`;
    const isHidden: ValueNode = {
      kind: Kind.OBJECT,
      fields: [
        {
          kind: Kind.OBJECT_FIELD,
          name: nameNode("_or"),
          value: { kind: Kind.LIST, values: entityHidden.map((h) => keyCondition(h.key)) },
        },
      ],
    };
    const columns = [...new Set(sums.flatMap((s) => s.columns.map((c) => c.name)))];
    shareFields.push({
      kind: Kind.FIELD,
      alias: nameNode(hiddenAlias),
      name: nameNode(base),
      arguments: [
        {
          kind: Kind.ARGUMENT,
          name: nameNode("where"),
          value: whereArg
            ? {
                kind: Kind.OBJECT,
                fields: [
                  {
                    kind: Kind.OBJECT_FIELD,
                    name: nameNode("_and"),
                    value: { kind: Kind.LIST, values: [whereArg.value, isHidden] },
                  },
                ],
              }
            : isHidden,
        },
      ],
      selectionSet: {
        kind: Kind.SELECTION_SET,
        selections: (columns.length ? columns : Object.keys(entityHidden[0].key)).map(fieldNode),
      },
    });
    aggregatePlans.push({
      key: selection.alias?.value ?? label,
      aggregate: aggregate.alias?.value ?? "aggregate",
      count: count ?? "count",
      addedCount,
      sums,
      hiddenAlias,
    });
    if (!addedCount) return selection;
    return {
      ...selection,
      selectionSet: {
        kind: Kind.SELECTION_SET,
        selections: [
          {
            ...aggregate,
            selectionSet: {
              ...aggregate.selectionSet,
              selections: [...aggregate.selectionSet.selections, fieldNode("count")],
            },
          },
        ],
      },
    };
  };

  const selections = operation.selectionSet.selections.map((selection) => {
    if (selection.kind !== Kind.FIELD) unsupported("top-level fragments");
    const name = selection.name.value;
    const base = name.replace(/_(aggregate|by_pk)$/, "");
    if (!touched.has(base)) return selection;
    if (name === `${base}_aggregate`) return planAggregate(selection, base);
    if (name !== base) unsupported(`${name} over a changed entity`);
    const entityOverlays = overlays.filter((o) => o.entity === name);
    const entityRows = virtual.filter((r) => r.entity === name);
    const entityHidden = hidden.filter((h) => h.entity === name);
    const changed = new Set(entityOverlays.flatMap((o) => Object.keys(o.set)));
    const whereArg = argument(selection, "where");
    const where = whereArg ? (valueFromASTUntyped(whereArg.value, variables) as Where) : undefined;
    const split = whereArg
      ? splitWhere(whereArg.value, variables, changed)
      : { local: [] as Where[] };
    const server = split.server;
    const local: Where | undefined = split.local.length ? { _and: split.local } : undefined;
    const order = orderOf(
      argument(selection, "order_by") &&
        valueFromASTUntyped(argument(selection, "order_by")!.value, variables)
    );
    const distinctArg = argument(selection, "distinct_on");
    const distinctValue = distinctArg && valueFromASTUntyped(distinctArg.value, variables);
    const distinct = (
      Array.isArray(distinctValue) ? distinctValue : distinctValue ? [distinctValue] : []
    ).map(String);
    // An unsupplied variable leaves the argument out, as the indexer reads it.
    const count = (name: string) => {
      const arg = argument(selection, name);
      const value = arg && valueFromASTUntyped(arg.value, variables);
      return value === undefined || value === null ? undefined : Number(value);
    };
    const offset = count("offset") ?? 0;
    const limit = count("limit");
    const fields = scalarSelection(selection);
    // A field selected under another name is not the raw field a filter or overlay reads.
    const selected = new Set(
      fields.filter((f) => !f.alias || f.alias.value === f.name.value).map((f) => f.name.value)
    );
    const rewrites = new Set([
      ...changed,
      ...entityRows.flatMap((r) => ("from" in r ? Object.keys(r.set) : [])),
    ]);
    for (const field of fields)
      if (field.alias && field.alias.value !== field.name.value && rewrites.has(field.name.value))
        unsupported(
          `${field.name.value} selected as ${field.alias.value}, a field the scenario changes`
        );
    const needed = new Set<string>([
      ...(entityRows.length && where ? fieldsOf(where) : []),
      ...entityRows.flatMap((r) => ("from" in r ? Object.keys(r.set) : [])),
      ...entityOverlays.flatMap((o) => Object.keys(o.key)),
      ...entityHidden.flatMap((h) => Object.keys(h.key)),
      ...(local ? fieldsOf(local) : []),
      ...order.map((term) => term.field),
      ...distinct,
    ]);
    const added = [...needed].filter((field) => !selected.has(field));
    for (const field of fields)
      if (field.alias && needed.has(field.alias.value) && field.alias.value !== field.name.value)
        unsupported(`alias ${field.alias.value} hides a field the rewrite reads`);
    // Distinct, offset and limit pick rows by the changed values, so they run here after the change.
    const args = (selection.arguments ?? []).filter(
      (a) => !["where", "limit", "offset", "distinct_on"].includes(a.name.value)
    );
    if (server)
      args.push({ kind: Kind.ARGUMENT, name: { kind: Kind.NAME, value: "where" }, value: server });
    const clones = new Map<VirtualRow, string>();
    for (const clone of entityRows.filter((r) => "from" in r)) {
      if (!("from" in clone)) continue;
      const alias = `qaClone${cloneFields.length}`;
      cloneFields.push({
        kind: Kind.FIELD,
        alias: { kind: Kind.NAME, value: alias },
        name: { kind: Kind.NAME, value: name },
        arguments: [
          {
            kind: Kind.ARGUMENT,
            name: { kind: Kind.NAME, value: "where" },
            value: {
              kind: Kind.OBJECT,
              fields: Object.entries(clone.from).map(([field, value]) => ({
                kind: Kind.OBJECT_FIELD,
                name: { kind: Kind.NAME, value: field },
                value: {
                  kind: Kind.OBJECT,
                  fields: [
                    {
                      kind: Kind.OBJECT_FIELD,
                      name: { kind: Kind.NAME, value: "_eq" },
                      value: literal(value),
                    },
                  ],
                },
              })),
            },
          },
        ],
        selectionSet: {
          kind: Kind.SELECTION_SET,
          selections: [
            ...(selection.selectionSet?.selections ?? []),
            ...[...needed]
              .filter((field) => !selected.has(field))
              .map(
                (field): FieldNode => ({
                  kind: Kind.FIELD,
                  name: { kind: Kind.NAME, value: field },
                })
              ),
          ],
        },
      });
      clones.set(clone, alias);
    }
    plans.push({
      key: selection.alias?.value ?? name,
      entity: name,
      where,
      local,
      order,
      distinct,
      offset,
      limit,
      added,
      selection: fields,
      overlays: entityOverlays,
      rows: entityRows,
      clones,
      hidden: entityHidden,
    });
    return {
      ...selection,
      arguments: args,
      selectionSet: {
        kind: Kind.SELECTION_SET,
        selections: [
          ...(selection.selectionSet?.selections ?? []),
          ...added.map(
            (field): FieldNode => ({ kind: Kind.FIELD, name: { kind: Kind.NAME, value: field } })
          ),
        ],
      },
    } as FieldNode;
  });
  if (!plans.length && !aggregatePlans.length) return undefined;
  const draft: OperationDefinitionNode = {
    ...operation,
    selectionSet: {
      ...operation.selectionSet,
      selections: [...selections, ...cloneFields, ...shareFields],
    },
  };
  // A variable read only by a condition now checked here is no longer sent, or the indexer rejects
  // the operation for declaring a variable it never uses.
  const used = new Set<string>();
  visit(draft.selectionSet, {
    Variable: (node) => {
      used.add(node.name.value);
    },
  });
  const rewritten: DocumentNode = {
    ...document,
    definitions: document.definitions.map((d) =>
      d === operation
        ? {
            ...draft,
            variableDefinitions: operation.variableDefinitions?.filter((v) =>
              used.has(v.variable.name.value)
            ),
          }
        : d
    ),
  };
  /** The answer with the scenario applied, or as the live records alone would give it. */
  function answer(data: Record<string, unknown>, withScenario: boolean) {
    const out = { ...data };
    for (const plan of plans) {
      const real = (out[plan.key] as Row[] | null) ?? [];
      let rows = real
        .filter((row) => !withScenario || !plan.hidden.some((h) => keyMatches(row, h.key)))
        .map((row) => {
          const overlay = withScenario && plan.overlays.find((o) => keyMatches(row, o.key));
          return overlay ? { ...row, ...pick(overlay.set, row) } : row;
        });
      if (plan.local) rows = rows.filter((row) => matchesWhere(row, plan.local));
      for (const virtual of withScenario ? plan.rows : []) {
        let row: Row;
        if ("from" in virtual) {
          const template = (data[plan.clones.get(virtual)!] as Row[] | null)?.[0];
          if (!template) unsupported(`no real ${plan.entity} matches the clone source`);
          row = { ...template, ...virtual.set };
        } else row = virtual.row;
        if (!matchesWhere(row, plan.where)) continue;
        const projected: Row = {};
        for (const field of plan.selection) {
          const key = field.alias?.value ?? field.name.value;
          // A clone's template already answers nested selections; a plain row cannot.
          if (field.selectionSet && !("from" in virtual))
            unsupported(`nested ${field.name.value} on a virtual ${plan.entity}`);
          const value = key in row ? row[key] : row[field.name.value];
          if (value === undefined) unsupported(`virtual ${plan.entity} lacks ${field.name.value}`);
          projected[key] = value;
        }
        for (const field of plan.added) projected[field] = row[field];
        rows.push(projected);
      }
      rows = sortRows(rows, plan.order);
      if (plan.distinct.length) {
        const seen = new Set<string>();
        rows = rows.filter((row) => {
          const id = JSON.stringify(plan.distinct.map((field) => row[field]));
          if (seen.has(id)) return false;
          seen.add(id);
          return true;
        });
      }
      rows = rows.slice(
        plan.offset,
        plan.limit === undefined ? undefined : plan.offset + plan.limit
      );
      out[plan.key] = rows.map((row) => {
        const copy = { ...row };
        for (const field of plan.added) delete copy[field];
        return copy;
      });
    }
    for (const plan of aggregatePlans) {
      const shares = (data[plan.hiddenAlias] as Row[] | null) ?? [];
      delete out[plan.hiddenAlias];
      const result = out[plan.key] as Row | null;
      const totals = result?.[plan.aggregate] as Row | null | undefined;
      if (!result || !totals) continue;
      // Live, the indexer's totals already are the answer; the scenario takes the hidden share out.
      const count = Number(totals[plan.count]) - (withScenario ? shares.length : 0);
      const next: Row = { ...totals, [plan.count]: count };
      for (const sum of withScenario ? plan.sums : []) {
        const values = totals[sum.key] as Row | null | undefined;
        if (!values) continue;
        // A sum over no rows is null, as the indexer answers it.
        next[sum.key] = Object.fromEntries(
          Object.entries(values).map(([key, value]) => {
            const column = sum.columns.find((c) => c.key === key);
            if (!column) return [key, value];
            return [
              key,
              count === 0
                ? null
                : subtract(
                    value,
                    shares.map((s) => s[column.name])
                  ),
            ];
          })
        );
      }
      if (plan.addedCount) delete next[plan.count];
      out[plan.key] = { ...result, [plan.aggregate]: next };
    }
    for (const plan of plans) for (const alias of plan.clones.values()) delete out[alias];
    return out;
  }
  return {
    document: rewritten,
    variables: Object.fromEntries(Object.entries(variables).filter(([name]) => used.has(name))),
    apply: (data) => answer(data, true),
    changes: (data) => JSON.stringify(answer(data, true)) !== JSON.stringify(answer(data, false)),
  };
}

function literal(value: string | number | boolean): ValueNode {
  if (typeof value === "boolean") return { kind: Kind.BOOLEAN, value };
  if (typeof value === "number") return { kind: Kind.INT, value: String(value) };
  return { kind: Kind.STRING, value };
}

/** The overlay's values for the fields a row actually carries, under their selected names. */
function pick(set: Row, row: Row): Row {
  return Object.fromEntries(Object.entries(set).filter(([field]) => field in row));
}

/** The CIDs a scenario answers for, matched anywhere in a gateway URL. */
function documentFor(scenario: Scenario, url: string): unknown | undefined {
  for (const [cid, document] of Object.entries(scenario.documents ?? {}))
    if (url.includes(cid)) return document;
  return undefined;
}

export interface ScenarioContext {
  chainId: number;
  garden: string;
  signers: Partial<Record<"steward" | "gardener" | "evaluator", string>>;
  /** Reads the real indexer, without the scenario. */
  query<T>(document: string, variables: Record<string, unknown>): Promise<T>;
  /** Reads a public URL, such as a gateway document; undefined when it does not answer with JSON. */
  json(url: string): Promise<unknown | undefined>;
}

export type ScenarioBuilder = (context: ScenarioContext) => Promise<Scenario>;

/** What the receipt and report say about a run with injected state. */
export interface Injection {
  summary?: string;
  error?: string;
  /** Requests answered with the scenario applied, the page's and the test's own. */
  queries: number;
  /**
   * Of those, the answers the page itself received. An injected pass needs at least one, or a row
   * written to the device that the page then read.
   */
  pageAnswers: number;
  /** Rows the test wrote into the page's own storage (`qa-injection-device.ts`). */
  deviceRows: number;
  /** What those rows hold, for the receipt and the report. */
  device?: string;
  /** An IPFS document the scenario supplies, for test helpers that fetch outside the browser. */
  document(cid: string): unknown | undefined;
  /** Answers a query the test sends itself, outside the browser, with the scenario applied. */
  answer(
    endpoint: string,
    query: string,
    variables: Record<string, unknown>,
    post: (body: {
      query: string;
      variables: Record<string, unknown>;
    }) => Promise<{ data?: Record<string, unknown>; errors?: unknown[] }>
  ): Promise<{ data?: Record<string, unknown>; errors?: unknown[] }>;
}

let active: Injection | undefined;

/** The current case's injection, for test helpers that read the indexer without the browser. */
export function activeInjection(): Injection | undefined {
  return active;
}

const INDEXER = /\/v1\/graphql(?:\?|$)/;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Rejects with `message` when `promise` has not settled within `ms`. */
function within<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expiry = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, expiry]).finally(() => clearTimeout(timer));
}

/**
 * Answers the page's indexer queries, and the requests each handler claims, with the scenario
 * applied. The scenario is built on the first request that needs it. Its indexer reads use the
 * endpoint the page itself sends queries to, so the same code serves beta and production. A query
 * the scenario cannot answer faithfully gets an error, never a guess.
 */
export async function installInjection(
  context: BrowserContext,
  build: ScenarioBuilder,
  base: Omit<ScenarioContext, "query" | "json">,
  handlers: RequestHandler[] = []
): Promise<Injection> {
  let foundEndpoint: (url: string) => void = () => undefined;
  const indexerEndpoint = new Promise<string>((resolve) => {
    foundEndpoint = resolve;
  });
  let built: Scenario | undefined;
  const injection: Injection = {
    queries: 0,
    pageAnswers: 0,
    deviceRows: 0,
    document: (cid) => (built ? documentFor(built, cid) : undefined),
    async answer(endpoint, query, variables, post) {
      foundEndpoint(endpoint);
      let scenario: Scenario;
      try {
        scenario = await scenarioFor();
      } catch (error) {
        injection.error ??= messageOf(error);
        return post({ query, variables });
      }
      try {
        const plan = planQuery(query, variables, scenario);
        if (!plan) return post({ query, variables });
        injection.queries++;
        const result = await post({ query: print(plan.document), variables: plan.variables });
        if (result.errors?.length || !result.data)
          throw new Error(
            `The indexer refused a rewritten query: ${JSON.stringify(result.errors)}`
          );
        return { ...result, data: plan.apply(result.data) };
      } catch (error) {
        // Recorded first, so the receipt names the cause even when the test catches the rejection.
        injection.error ??= messageOf(error);
        throw error;
      }
    },
  };
  active = injection;
  context.on("close", () => {
    if (active === injection) active = undefined;
  });
  let ready: Promise<Scenario> | undefined;
  const scenarioFor = () => {
    ready ??= build({
      ...base,
      query: async (document, variables) => {
        const endpoint = await within(
          indexerEndpoint,
          30_000,
          "The page sent no indexer query, so the scenario could not read the indexer."
        );
        const response = await context.request.post(endpoint, {
          data: { query: document, variables },
        });
        const result = await response.json();
        if (!response.ok() || result.errors?.length)
          throw new Error(
            `The scenario's indexer read failed: ${JSON.stringify(result.errors ?? response.status())}`
          );
        return result.data;
      },
      json: async (url) => {
        const response = await context.request.get(url, { timeout: 15_000 }).catch(() => undefined);
        if (!response?.ok()) return undefined;
        return response.json().catch(() => undefined);
      },
    }).then((scenario) => {
      injection.summary = scenario.summary;
      built = scenario;
      return scenario;
    });
    return ready;
  };
  const fail = (route: Route, error: unknown) => {
    const message = messageOf(error);
    injection.error ??= message;
    return route.fulfill({ status: 200, json: { errors: [{ message }] } });
  };
  await context.route(INDEXER, async (route) => {
    const request = route.request();
    const body = request.method() === "POST" ? request.postDataJSON() : undefined;
    if (!body || Array.isArray(body) || typeof body.query !== "string") return route.fallback();
    foundEndpoint(request.url());
    let scenario: Scenario;
    try {
      scenario = await scenarioFor();
    } catch (error) {
      // The page keeps reading real data; the fixture fails the case on injection.error.
      injection.error ??= messageOf(error);
      return route.fallback();
    }
    let plan: Plan | undefined;
    try {
      plan = planQuery(body.query, body.variables ?? {}, scenario, body.operationName);
    } catch (error) {
      return fail(route, error);
    }
    if (!plan) return route.fallback();
    injection.queries++;
    let response: Awaited<ReturnType<Route["fetch"]>>;
    let result: { data?: Record<string, unknown>; errors?: unknown[] };
    try {
      response = await route.fetch({
        postData: JSON.stringify({
          ...body,
          query: print(plan.document),
          variables: plan.variables,
        }),
      });
      result = (await response.json()) as typeof result;
    } catch (error) {
      // A page that navigated or closed mid-query reads no answer; any other failure is the
      // indexer's answer to the rewritten query, and fails the case.
      if (!/disposed|closed|detached|cancel/i.test(messageOf(error)))
        injection.error ??= `A rewritten indexer query failed: ${messageOf(error)}`;
      return route.abort().catch(() => undefined);
    }
    if (result.errors?.length || !result.data) {
      injection.error ??= `The indexer refused a rewritten query: ${JSON.stringify(result.errors)}`;
      return route.fulfill({ response, json: result });
    }
    let data: Record<string, unknown>;
    let changed: boolean;
    try {
      data = plan.apply(result.data);
      changed = plan.changes(result.data);
    } catch (error) {
      return fail(route, error);
    }
    await route.fulfill({ response, json: { ...result, data } });
    // Only an answer the scenario changed shows the page injected state.
    if (changed) injection.pageAnswers++;
  });
  await context.route(
    (url) => /\/ipfs\//.test(url.pathname) || /\.ipfs\./.test(url.hostname),
    async (route) => {
      const scenario = ready && (await ready.catch(() => undefined));
      const document = scenario && documentFor(scenario, route.request().url());
      if (document === undefined) return route.fallback();
      return route.fulfill({ status: 200, json: document });
    }
  );
  for (const handler of handlers)
    await context.route(
      (url) => handler.matches(url),
      async (route) => {
        let scenario: Scenario;
        try {
          scenario = await scenarioFor();
        } catch (error) {
          injection.error ??= messageOf(error);
          return route.fallback();
        }
        const part = scenario.extensions?.[handler.name];
        if (part === undefined) return route.fallback();
        try {
          if (!(await handler.answer(route, part))) return route.fallback();
          injection.queries++;
          injection.pageAnswers++;
        } catch (error) {
          injection.error ??= `${handler.name}: ${messageOf(error)}`;
          return route.abort("failed").catch(() => undefined);
        }
      }
    );
  return injection;
}
