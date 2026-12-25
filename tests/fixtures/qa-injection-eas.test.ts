import { encodeAbiParameters, parseAbiParameters } from "viem";
import { describe, expect, it } from "vitest";
import {
  type AttestationRecord,
  matchesEasWhere,
  planEasRequest,
  qaAttestationUid,
  type ResolvedEas,
  resolveEasState,
} from "./qa-injection-eas";

const WORK_SCHEMA = "0x43ebd37da5479df9d495a4c6514e7cb7f370e9f4166a0a58e14a3baf466078c4";
const GARDEN = "0x1111111111111111111111111111111111111111";
const GARDENER = "0x2222222222222222222222222222222222222222";
const STEWARD_LOWER = "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd";
const STEWARD = "0xABcdEFABcdEFabcdEfAbCdefabcdeFABcDEFabCD";

/** A work attestation whose raw data really encodes its decoded fields. */
function work(n: number, title: string, time: number): AttestationRecord {
  const values = [BigInt(n), title, "", "", [`bafy${n}`]] as const;
  const types = ["uint256", "string", "string", "string", "string[]"];
  const names = ["actionUID", "title", "feedback", "metadata", "media"];
  const json = names.map((name, i) => ({
    name,
    type: types[i],
    signature: `${types[i]} ${name}`,
    value: {
      name,
      type: types[i],
      value: i === 0 ? { type: "BigNumber", hex: `0x0${n.toString(16)}` } : values[i],
    },
  }));
  return {
    id: `0x${n.toString(16).padStart(64, "0")}`,
    data: encodeAbiParameters(
      parseAbiParameters(
        "uint256 actionUID,string title,string feedback,string metadata,string[] media"
      ),
      values as unknown as [bigint, string, string, string, string[]]
    ),
    decodedDataJson: JSON.stringify(json),
    recipient: GARDEN,
    attester: GARDENER,
    time,
    timeCreated: time,
    expirationTime: 0,
    revocationTime: 0,
    refUID: `0x${"0".repeat(64)}`,
    revocable: true,
    revoked: false,
    txid: `0x${"a".repeat(64)}`,
    schemaId: WORK_SCHEMA,
    ipfsHash: "",
    isOffchain: false,
  };
}

const real = [
  work(1, "Hedge planting", 100),
  work(2, "Compost turning", 200),
  work(3, "Seed saving", 300),
];
const read = async (ids: string[]) => real.filter((r) => ids.includes(r.id));
const listQuery = `query WorkListPage($where: AttestationWhereInput, $take: Int!, $skip: Int!) {
  attestations(where: $where, take: $take, skip: $skip, orderBy: [{ timeCreated: desc }, { id: asc }]) {
    id attester timeCreated decodedDataJson
  }
}`;
const gardenWorks = {
  schemaId: { equals: WORK_SCHEMA },
  recipient: { equals: GARDEN },
  revoked: { equals: false },
};

/** Answers a rewritten list read the way EAS would from the real records. */
function easAnswer(plan: { variables: Record<string, unknown> }, take: number) {
  const where = plan.variables.qaEasWhere0;
  return real
    .filter((r) => matchesEasWhere(r, where))
    .sort((a, b) => Number(b.timeCreated) - Number(a.timeCreated))
    .slice(0, take)
    .map(({ id, attester, timeCreated, decodedDataJson }) => ({
      id,
      attester,
      timeCreated,
      decodedDataJson,
    }));
}

describe("matchesEasWhere", () => {
  const record = real[0];
  it("evaluates Prisma filters the way EAS does", () => {
    expect(matchesEasWhere(record, { recipient: { equals: GARDEN.toUpperCase() } })).toBe(false);
    expect(
      matchesEasWhere(record, { recipient: { equals: GARDEN.toUpperCase(), mode: "insensitive" } })
    ).toBe(true);
    expect(matchesEasWhere(record, { recipient: { in: [GARDEN, "x"] } })).toBe(true);
    expect(matchesEasWhere(record, { id: { notIn: [record.id] } })).toBe(false);
    expect(matchesEasWhere(record, { timeCreated: { gt: 99, lte: 100 } })).toBe(true);
    expect(matchesEasWhere(record, { decodedDataJson: { contains: "Hedge" } })).toBe(true);
    expect(
      matchesEasWhere(record, { OR: [{ revoked: { equals: true } }, { time: { gte: 50 } }] })
    ).toBe(true);
    expect(matchesEasWhere(record, { OR: [] })).toBe(false);
    expect(matchesEasWhere(record, { NOT: [{ revoked: { equals: true } }] })).toBe(true);
    expect(matchesEasWhere(record, { AND: { revoked: { not: { equals: true } } } })).toBe(true);
    expect(matchesEasWhere(record, { attester: { not: GARDENER } })).toBe(false);
  });

  it("refuses relation filters and unknown operators", () => {
    expect(() =>
      matchesEasWhere(record, { schema: { is: { id: { equals: WORK_SCHEMA } } } })
    ).toThrow(/filter on schema/);
    expect(() => matchesEasWhere(record, { id: { search: "x" } })).toThrow(/operator id.search/);
  });
});

describe("resolveEasState", () => {
  it("re-encodes data when a decoded field changes, in the record's own JSON form", async () => {
    const id = qaAttestationUid("clone one");
    const resolved = await resolveEasState(
      {
        clones: [
          {
            from: real[0].id,
            id,
            set: { attester: STEWARD_LOWER, decoded: { title: "Pond survey", actionUID: 20 } },
          },
        ],
      },
      read
    );
    const [clone] = resolved.records;
    expect(clone.id).toBe(id);
    expect(clone.attester).toBe(STEWARD);
    const decoded = JSON.parse(String(clone.decodedDataJson));
    expect(decoded[0].value.value).toEqual({ type: "BigNumber", hex: "0x14" });
    expect(decoded[1].value.value).toBe("Pond survey");
    expect(clone.data).toBe(
      encodeAbiParameters(
        parseAbiParameters(
          "uint256 actionUID,string title,string feedback,string metadata,string[] media"
        ),
        [20n, "Pond survey", "", "", ["bafy1"]]
      )
    );
    expect(resolved.held).toEqual([id]);
  });

  it("keeps time and timeCreated together", async () => {
    const { records } = await resolveEasState(
      { overlays: [{ id: real[1].id, set: { timeCreated: 999 } }] },
      read
    );
    expect(records[0]).toMatchObject({ time: 999, timeCreated: 999 });
  });

  it("refuses a missing source, a reused UID, a fixed field and an unknown decoded field", async () => {
    const missing = `0x${"f".repeat(64)}`;
    await expect(
      resolveEasState({ overlays: [{ id: missing, set: { revoked: true } }] }, read)
    ).rejects.toThrow(/no attestation/);
    await expect(
      resolveEasState({ clones: [{ from: real[0].id, id: real[1].id }] }, read)
    ).rejects.toThrow(/already holds/);
    await expect(
      resolveEasState(
        { overlays: [{ id: real[0].id, set: { schemaId: WORK_SCHEMA } as never }] },
        read
      )
    ).rejects.toThrow(/setting schemaId/);
    await expect(
      resolveEasState({ overlays: [{ id: real[0].id, set: { decoded: { colour: "red" } } }] }, read)
    ).rejects.toThrow(/no field colour/);
  });

  it("refuses a record whose data does not encode its decoded fields", async () => {
    const broken = { ...real[0], id: qaAttestationUid("broken"), data: "0x00" };
    await expect(resolveEasState({ rows: [broken] }, read)).rejects.toThrow(/does not encode/);
  });
});

describe("planEasRequest", () => {
  it("leaves a read alone when nothing it can return is changed", async () => {
    const resolved = await resolveEasState(
      { overlays: [{ id: real[0].id, set: { revoked: true } }] },
      read
    );
    expect(
      planEasRequest(
        listQuery,
        { where: { ...gardenWorks, recipient: { equals: GARDENER } }, take: 50, skip: 0 },
        undefined,
        resolved
      )
    ).toBeUndefined();
  });

  it("hides a revoked overlay and holds every named UID out of the request", async () => {
    const resolved = await resolveEasState(
      { overlays: [{ id: real[2].id, set: { revoked: true } }] },
      read
    );
    const plan = planEasRequest(
      listQuery,
      { where: gardenWorks, take: 50, skip: 0 },
      "WorkListPage",
      resolved
    )!;
    expect(plan.query).toContain("$qaEasWhere0: AttestationWhereInput");
    expect(plan.query).not.toContain("$where");
    expect(plan.query).not.toContain("$skip");
    expect(plan.query).toMatch(/take: 50/);
    expect(plan.variables).toEqual({
      qaEasWhere0: { AND: [gardenWorks, { id: { notIn: [real[2].id] } }] },
    });
    const data = plan.apply({ attestations: easAnswer(plan, 50) });
    expect((data.attestations as AttestationRecord[]).map((r) => r.id)).toEqual([
      real[1].id,
      real[0].id,
    ]);
  });

  it("orders and pages added records among the real ones", async () => {
    const resolved = await resolveEasState(
      {
        clones: [
          {
            from: real[0].id,
            id: qaAttestationUid("a"),
            set: { timeCreated: 250, decoded: { title: "A" } },
          },
          {
            from: real[0].id,
            id: qaAttestationUid("b"),
            set: { timeCreated: 50, decoded: { title: "B" } },
          },
        ],
      },
      read
    );
    const plan = planEasRequest(
      listQuery,
      { where: gardenWorks, take: 2, skip: 1 },
      undefined,
      resolved
    )!;
    expect(plan.query).toMatch(/take: 3/);
    const page = plan.apply({ attestations: easAnswer(plan, 3) })
      .attestations as AttestationRecord[];
    // Newest first: 300 (real), 250 (A), 200 (real), 100 (real), 50 (B); skip 1, take 2.
    expect(page.map((r) => r.timeCreated)).toEqual([250, 200]);
    expect(page[0]).toEqual({
      id: qaAttestationUid("a"),
      attester: GARDENER,
      timeCreated: 250,
      decodedDataJson: expect.stringContaining('"value":"A"'),
    });
  });

  it("adds records only after the real list ends when the read has no order", async () => {
    const resolved = await resolveEasState(
      { clones: [{ from: real[0].id, id: qaAttestationUid("c") }] },
      read
    );
    const query = "query Q($where: AttestationWhereInput) { attestations(where: $where) { id } }";
    const plan = planEasRequest(query, { where: gardenWorks }, undefined, resolved)!;
    expect(plan.query).toMatch(/take: 100/);
    const all = plan.apply({ attestations: real.map(({ id }) => ({ id })) }).attestations as {
      id: string;
    }[];
    expect(all.at(-1)).toEqual({ id: qaAttestationUid("c") });
    const paged = planEasRequest(
      "query Q($where: AttestationWhereInput) { attestations(where: $where, take: 2) { id } }",
      { where: gardenWorks },
      undefined,
      resolved
    )!;
    const full = paged.apply({
      attestations: real.slice(0, 2).map(({ id }) => ({ id })),
    }).attestations;
    expect(full).toEqual(real.slice(0, 2).map(({ id }) => ({ id })));
  });

  it("adds the admitted records to a count and leaves other roots alone", async () => {
    const resolved = await resolveEasState(
      {
        overlays: [{ id: real[0].id, set: { revoked: true } }],
        clones: [{ from: real[1].id, id: qaAttestationUid("d") }],
      },
      read
    );
    const query = `query Health($works: AttestationWhereInput) {
      workCount: aggregateAttestation(where: $works) { _count { _all } }
      schema(where: { id: "x" }) { id }
    }`;
    const plan = planEasRequest(query, { works: gardenWorks }, undefined, resolved)!;
    expect(plan.query).toContain('schema(where: {id: "x"})');
    const data = plan.apply({ workCount: { _count: { _all: 2 } }, schema: { id: "x" } });
    expect(data.workCount).toEqual({ _count: { _all: 3 } });
  });

  it("answers aliased reads by UID and decoded text, as the App's evidence check sends them", async () => {
    const id = qaAttestationUid("e");
    const resolved = await resolveEasState(
      { clones: [{ from: real[0].id, id, set: { attester: STEWARD } }] },
      read
    );
    const query = `query QaCompleted($uid: String!) {
      work: attestations(where: { id: { equals: $uid }, revoked: { equals: false } }) { attester }
      decisions: attestations(where: { decodedDataJson: { contains: $uid }, revoked: { equals: false } }, orderBy: { timeCreated: desc }) { attester timeCreated decodedDataJson }
    }`;
    const plan = planEasRequest(query, { uid: id }, undefined, resolved)!;
    expect(plan.query).toContain("decisions: attestations");
    const data = plan.apply({ work: [], decisions: [] });
    expect(data.work).toEqual([{ attester: STEWARD }]);
    expect(data.decisions).toEqual([]);
  });

  it("answers a unique read and a find-first read from the changed record", async () => {
    const resolved = await resolveEasState(
      { overlays: [{ id: real[0].id, set: { revoked: true } }] },
      read
    );
    const query = `query One($id: String!) { attestation(where: { id: $id }) { id revoked } }`;
    const plan = planEasRequest(query, { id: real[0].id }, undefined, resolved)!;
    expect(plan.query).not.toContain("attestation(");
    expect(plan.apply({ __typename: "Query" })).toEqual({
      attestation: { id: real[0].id, revoked: true },
    });
    const first = planEasRequest(
      "query F { findFirstAttestation(where: { revoked: { equals: true } }) { id } }",
      {},
      undefined,
      resolved
    )!;
    expect(first.apply({ findFirstAttestation: [] })).toEqual({
      findFirstAttestation: { id: real[0].id },
    });
  });

  it("refuses shapes it cannot answer faithfully", async () => {
    const resolved: ResolvedEas = await resolveEasState(
      { clones: [{ from: real[0].id, id: qaAttestationUid("f") }] },
      read
    );
    const where = { where: gardenWorks };
    expect(() =>
      planEasRequest(
        'query Q($where: AttestationWhereInput) { attestations(where: $where, cursor: { id: "x" }) { id } }',
        where,
        undefined,
        resolved
      )
    ).toThrow(/with cursor/);
    expect(() =>
      planEasRequest(
        "query Q($where: AttestationWhereInput) { attestations(where: $where) { id schema { id } } }",
        where,
        undefined,
        resolved
      )
    ).toThrow(/nested schema/);
    expect(() =>
      planEasRequest(
        "query Q($where: AttestationWhereInput) { aggregateAttestation(where: $where) { _max { time } } }",
        where,
        undefined,
        resolved
      )
    ).toThrow(/_count/);
    expect(() =>
      planEasRequest(
        "query Q($where: AttestationWhereInput) { groupByAttestation(where: $where, by: [id]) { id } }",
        where,
        undefined,
        resolved
      )
    ).toThrow(/groupByAttestation/);
  });
});
