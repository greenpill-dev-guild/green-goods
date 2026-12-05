import { print } from "graphql";
import { describe, expect, it } from "vitest";
import { matchesWhere, planQuery, type Scenario } from "./qa-injection";

const ended: Scenario = {
  summary: "commitment 7 has expired",
  overlays: [
    { entity: "Commitment", key: { chainId: 42161, commitmentId: "7" }, set: { state: "EXPIRED" } },
  ],
};

describe("planQuery", () => {
  it("leaves a query that reads no changed entity alone", () => {
    expect(planQuery("query Q { Garden { id } }", {}, ended)).toBeUndefined();
  });

  it("moves conditions on a changed field out of the request and checks them on the changed row", () => {
    const plan = planQuery(
      `query Ended($chain: Int!, $states: [CommitmentState!]!) {
        Commitment(where: {chainId: {_eq: $chain}, state: {_in: $states}}, limit: 1) { title }
      }`,
      { chain: 42161, states: ["EXPIRED", "CANCELLED"] },
      ended
    )!;
    const sent = print(plan.document);
    expect(sent).not.toContain("state:");
    expect(sent).not.toContain("$states");
    expect(sent).not.toContain("limit");
    expect(sent).toContain("commitmentId");
    expect(plan.variables).toEqual({ chain: 42161 });
    const data = plan.apply({
      Commitment: [
        { title: "open one", chainId: 42161, commitmentId: "3", state: "OPEN" },
        { title: "now ended", chainId: 42161, commitmentId: "7", state: "OPEN" },
      ],
    });
    expect(data.Commitment).toEqual([{ title: "now ended" }]);
  });

  it("keeps enum literals and other conditions in the request", () => {
    const plan = planQuery(
      "query Q { Commitment(where: {direction: {_eq: OFFER}, state: {_eq: OPEN}}) { commitmentId } }",
      {},
      ended
    )!;
    expect(print(plan.document)).toContain("direction: {_eq: OFFER}");
    expect(print(plan.document)).not.toContain("_eq: OPEN");
  });

  it("adds a virtual row that the where clause admits, in order, within the limit", () => {
    const scenario: Scenario = {
      summary: "a canceled cycle",
      rows: [
        {
          entity: "CommitmentCycle",
          row: { chainId: 42161, poolId: "2", cycleId: "9001", state: "CANCELLED" },
        },
      ],
    };
    const query = `query Cycles($pool: numeric!) {
      rows: CommitmentCycle(where: {poolId: {_eq: $pool}, cycleId: {_gt: "0"}}, order_by: {cycleId: asc}, limit: 2) { cycleId state }
    }`;
    const plan = planQuery(query, { pool: "2" }, scenario)!;
    const data = plan.apply({
      rows: [
        { cycleId: "1", state: "RECONCILED" },
        { cycleId: "2", state: "OPEN" },
      ],
    });
    expect(data.rows).toEqual([
      { cycleId: "1", state: "RECONCILED" },
      { cycleId: "2", state: "OPEN" },
    ]);
    const other = planQuery(query, { pool: "5" }, scenario)!.apply({ rows: [] });
    expect(other.rows).toEqual([]);
    const page = planQuery(
      query.replace('{_gt: "0"}', '{_gt: "2"}'),
      { pool: "2" },
      scenario
    )!.apply({ rows: [] });
    expect(page.rows).toEqual([{ cycleId: "9001", state: "CANCELLED" }]);
  });

  it("clones a real row in the same request and drops the helper field from the answer", () => {
    const scenario: Scenario = {
      summary: "a canceled copy of cycle 3",
      rows: [
        {
          entity: "CommitmentCycle",
          from: { chainId: 42161, poolId: "2", cycleId: "3" },
          set: { cycleId: "9003", state: "CANCELLED" },
        },
      ],
    };
    const plan = planQuery(
      `query Q($pool: numeric!) {
        CommitmentCycle(where: {poolId: {_eq: $pool}, state: {_in: [OPEN, CANCELLED]}}, order_by: {cycleId: asc}) { cycleId state name pool { garden } }
      }`,
      { pool: "2" },
      scenario
    )!;
    const sent = print(plan.document);
    expect(sent).toContain("qaClone0: CommitmentCycle(");
    expect(sent).toContain(
      'where: {chainId: {_eq: 42161}, poolId: {_eq: "2"}, cycleId: {_eq: "3"}}'
    );
    const template = {
      cycleId: "3",
      state: "RECONCILED",
      name: "Spring",
      pool: { garden: "0xg" },
      poolId: "2",
    };
    const data = plan.apply({
      CommitmentCycle: [
        { cycleId: "1", state: "OPEN", name: "Now", pool: { garden: "0xg" }, poolId: "2" },
      ],
      qaClone0: [template],
    });
    expect(data).toEqual({
      CommitmentCycle: [
        { cycleId: "1", state: "OPEN", name: "Now", pool: { garden: "0xg" } },
        { cycleId: "9003", state: "CANCELLED", name: "Spring", pool: { garden: "0xg" } },
      ],
    });
  });

  it("refuses an aggregate over a changed entity instead of answering wrongly", () => {
    expect(() =>
      planQuery("query Q { Commitment_aggregate { aggregate { count } } }", {}, ended)
    ).toThrow(/cannot answer/);
  });

  it("refuses a virtual row a query selects nested fields on", () => {
    const scenario: Scenario = {
      summary: "x",
      rows: [{ entity: "CommitmentCycle", row: { cycleId: "1", pool: null } }],
    };
    const plan = planQuery("query Q { CommitmentCycle { cycleId pool { id } } }", {}, scenario)!;
    expect(() => plan.apply({ CommitmentCycle: [] })).toThrow(/nested pool/);
  });
});

describe("matchesWhere", () => {
  it("compares numeric strings as numbers and honours boolean branches", () => {
    const row = { cycleId: "10", state: "OPEN", leadProvider: null };
    expect(matchesWhere(row, { cycleId: { _gt: "9" } })).toBe(true);
    expect(
      matchesWhere(row, {
        _or: [{ state: { _eq: "CLOSED" } }, { leadProvider: { _is_null: true } }],
      })
    ).toBe(true);
    expect(matchesWhere(row, { _not: { state: { _in: ["OPEN"] } } })).toBe(false);
  });
});
