import type { BrowserContext, Route } from "@playwright/test";
import { print } from "graphql";
import { describe, expect, it } from "vitest";
import { installInjection, matchesWhere, planQuery, type Scenario } from "./qa-injection";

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

  const canceledCopy: Scenario = {
    summary: "a canceled copy of cycle 3",
    rows: [
      {
        entity: "CommitmentCycle",
        from: { chainId: 42161, poolId: "2", cycleId: "3" },
        set: { cycleId: "9003", state: "CANCELLED" },
      },
    ],
  };

  it("clones a real row in the same request and drops the helper field from the answer", () => {
    const plan = planQuery(
      `query Q($pool: numeric!) {
        CommitmentCycle(where: {poolId: {_eq: $pool}, state: {_in: [OPEN, CANCELLED]}}, order_by: {cycleId: asc}) { cycleId state garden metadataCID }
      }`,
      { pool: "2" },
      canceledCopy
    )!;
    const sent = print(plan.document);
    expect(sent).toContain("qaClone0: CommitmentCycle(");
    expect(sent).toContain(
      'where: {chainId: {_eq: 42161}, poolId: {_eq: "2"}, cycleId: {_eq: "3"}}'
    );
    const template = {
      cycleId: "3",
      state: "RECONCILED",
      garden: "0xg",
      metadataCID: "bspring",
      poolId: "2",
    };
    const data = plan.apply({
      CommitmentCycle: [
        { cycleId: "1", state: "OPEN", garden: "0xg", metadataCID: "bnow", poolId: "2" },
      ],
      qaClone0: [template],
    });
    expect(data).toEqual({
      CommitmentCycle: [
        { cycleId: "1", state: "OPEN", garden: "0xg", metadataCID: "bnow" },
        { cycleId: "9003", state: "CANCELLED", garden: "0xg", metadataCID: "bspring" },
      ],
    });
  });

  it("reads each selection's clone from its own template", () => {
    const plan = planQuery(
      `query Q {
        open: CommitmentCycle(where: {poolId: {_eq: "2"}}) { cycleId state }
        named: CommitmentCycle(where: {poolId: {_eq: "2"}}) { cycleId metadataCID }
      }`,
      {},
      canceledCopy
    )!;
    expect(print(plan.document)).toContain("qaClone1: CommitmentCycle(");
    const data = plan.apply({
      open: [],
      named: [],
      qaClone0: [{ cycleId: "3", state: "RECONCILED", poolId: "2" }],
      qaClone1: [{ cycleId: "3", metadataCID: "bspring", poolId: "2" }],
    });
    expect(data).toEqual({
      open: [{ cycleId: "9003", state: "CANCELLED" }],
      named: [{ cycleId: "9003", metadataCID: "bspring" }],
    });
  });

  it("places nulls as Postgres does for each ordering", () => {
    const scenario: Scenario = {
      summary: "commitment 7 has no provider",
      overlays: [
        {
          entity: "Commitment",
          key: { chainId: 42161, commitmentId: "7" },
          set: { leadProvider: null },
        },
      ],
    };
    const rows = () => ({
      Commitment: [
        { commitmentId: "3", chainId: 42161, leadProvider: "0x01" },
        { commitmentId: "7", chainId: 42161, leadProvider: "0x02" },
      ],
    });
    const first = (order: string) =>
      (
        planQuery(
          `query Q { Commitment(order_by: {leadProvider: ${order}}, limit: 1) { commitmentId } }`,
          {},
          scenario
        )!.apply(rows()).Commitment as { commitmentId: string }[]
      )[0].commitmentId;
    expect(first("asc")).toBe("3");
    expect(first("asc_nulls_first")).toBe("7");
    expect(first("desc")).toBe("7");
    expect(first("desc_nulls_last")).toBe("3");
  });

  it("treats an unsupplied limit or offset variable as absent", () => {
    const plan = planQuery(
      `query Q($take: Int, $skip: Int) {
        Commitment(where: {state: {_eq: EXPIRED}}, limit: $take, offset: $skip) { commitmentId }
      }`,
      {},
      ended
    )!;
    const data = plan.apply({
      Commitment: [
        { commitmentId: "3", chainId: 42161, state: "EXPIRED" },
        { commitmentId: "7", chainId: 42161, state: "OPEN" },
      ],
    });
    expect(data.Commitment).toEqual([{ commitmentId: "3" }, { commitmentId: "7" }]);
  });

  it("reads an omitted variable's declared default", () => {
    const plan = planQuery(
      "query Q($take: Int = 1) { Commitment(where: {state: {_eq: EXPIRED}}, limit: $take) { commitmentId } }",
      {},
      ended
    )!;
    const data = plan.apply({
      Commitment: [
        { commitmentId: "3", chainId: 42161, state: "EXPIRED" },
        { commitmentId: "7", chainId: 42161, state: "OPEN" },
      ],
    });
    expect(data.Commitment).toEqual([{ commitmentId: "3" }]);
  });

  it("applies distinct_on after the change, so an older row can win its group", () => {
    const plan = planQuery(
      `query Q {
        Commitment(where: {state: {_eq: OPEN}}, distinct_on: creator, order_by: [{creator: asc}, {commitmentId: desc}]) { commitmentId }
      }`,
      {},
      ended
    )!;
    expect(print(plan.document)).not.toContain("distinct_on");
    const data = plan.apply({
      Commitment: [
        { commitmentId: "7", chainId: 42161, creator: "0xa", state: "OPEN" },
        { commitmentId: "5", chainId: 42161, creator: "0xa", state: "OPEN" },
      ],
    });
    expect(data.Commitment).toEqual([{ commitmentId: "5" }]);
  });

  it("refuses a changed field selected under another name", () => {
    expect(() =>
      planQuery("query Q { Commitment { commitmentId label: state } }", {}, ended)
    ).toThrow(/state selected as label/);
  });

  it("plans the operation the request names", () => {
    const query = `
      query Other { Garden { id } }
      query Ended { Commitment(where: {state: {_eq: EXPIRED}}) { commitmentId } }`;
    expect(() => planQuery(query, {}, ended)).toThrow(/several operations/);
    expect(planQuery(query, {}, ended, "Other")).toBeUndefined();
    const plan = planQuery(query, {}, ended, "Ended")!;
    expect(
      plan.apply({ Commitment: [{ commitmentId: "7", chainId: 42161, state: "OPEN" }] }).Commitment
    ).toEqual([{ commitmentId: "7" }]);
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

describe("installInjection", () => {
  const endpoint = "https://indexer.test/v1/graphql";
  const live = {
    data: {
      Commitment: [
        { commitmentId: "3", chainId: 42161, state: "OPEN" },
        { commitmentId: "7", chainId: 42161, state: "OPEN" },
      ],
    },
  };

  /** A context that records routes, and the indexer route the injector installs. */
  async function injected() {
    const routes: { matcher: unknown; handler: (route: Route) => Promise<unknown> }[] = [];
    const context = {
      route: async (matcher: unknown, handler: (route: Route) => Promise<unknown>) => {
        routes.push({ matcher, handler });
      },
      on: () => undefined,
    } as unknown as BrowserContext;
    const injection = await installInjection(context, async () => ended, {
      chainId: 42161,
      garden: "0xg",
      signers: {},
    });
    const indexer = routes.find((r) => r.matcher instanceof RegExp)!.handler;
    const send = async (query: string) => {
      const fulfilled: unknown[] = [];
      const route = {
        request: () => ({
          method: () => "POST",
          postDataJSON: () => ({ query, variables: {} }),
          url: () => endpoint,
        }),
        // The indexer answers only the fields the rewritten query selects.
        fetch: async (options: { postData: string }) => {
          const sent = JSON.parse(options.postData).query as string;
          const rows = live.data.Commitment.map((row) =>
            Object.fromEntries(
              Object.entries(row).filter(([field]) => new RegExp(`\\b${field}\\b`).test(sent))
            )
          );
          return { json: async () => ({ data: { Commitment: rows } }) };
        },
        fulfill: async (options: { json: unknown }) => {
          fulfilled.push(options.json);
        },
        fallback: async () => undefined,
        abort: async () => undefined,
      } as unknown as Route;
      await indexer(route);
      return fulfilled[0] as { data: Record<string, unknown> };
    };
    return { injection, send };
  }

  it("counts a page answer only when the scenario changes what the page sees", async () => {
    const { injection, send } = await injected();
    const limited = await send(
      "query Q { Commitment(order_by: {commitmentId: asc}, limit: 1) { commitmentId } }"
    );
    expect(limited.data.Commitment).toEqual([{ commitmentId: "3" }]);
    expect(injection.queries).toBe(1);
    expect(injection.pageAnswers).toBe(0);
    const shown = await send(
      "query Q { Commitment(order_by: {commitmentId: asc}) { commitmentId state } }"
    );
    expect(shown.data.Commitment).toEqual([
      { commitmentId: "3", state: "OPEN" },
      { commitmentId: "7", state: "EXPIRED" },
    ]);
    expect(injection.pageAnswers).toBe(1);
    expect(injection.error).toBeUndefined();
  });

  it("does not count the test's own reads as answers to the page", async () => {
    const { injection } = await injected();
    const result = await injection.answer(
      endpoint,
      "query Q { Commitment { commitmentId state } }",
      {},
      async () => live
    );
    expect(result.data?.Commitment).toEqual([
      { commitmentId: "3", state: "OPEN" },
      { commitmentId: "7", state: "EXPIRED" },
    ]);
    expect(injection.queries).toBe(1);
    expect(injection.pageAnswers).toBe(0);
  });
});
