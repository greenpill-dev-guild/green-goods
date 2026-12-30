import { describe, expect, it } from "vitest";
import type { Page, Route } from "@playwright/test";
import { decodeAbiParameters, encodeFunctionData, parseAbi } from "viem";
import { MOCK_CLIENT_GARDEN, mockClientBackend, mockSepoliaRpc } from "../helpers/mock-backend";
import deployment from "../../packages/contracts/deployments/11155111-latest.json" with {
  type: "json",
};

function transport() {
  const routes = new Map<unknown, (route: Route) => Promise<unknown>>();
  const page = {
    route: async (matcher: unknown, handler: (route: Route) => Promise<unknown>) => {
      routes.set(matcher, handler);
    },
  } as unknown as Page;
  return {
    page,
    async request(body: unknown, endpoint: "indexer" | "rpc" | "eas" = "indexer") {
      const handler =
        endpoint === "rpc"
          ? [...routes.entries()].find(([key]) => typeof key === "function")?.[1]
          : routes.get(
              endpoint === "eas" ? "https://sepolia.easscan.org/graphql" : "**/v1/graphql"
            );
      let response: { body?: string } = {};
      await handler?.({
        request: () => ({
          method: () => "POST",
          postData: () => JSON.stringify(body),
          url: () => "https://fixture.test",
        }),
        fulfill: async (value: typeof response) => {
          response = value;
        },
      } as unknown as Route);
      return JSON.parse(response.body ?? "null");
    },
  };
}

const gardens = {
  query: "query Gardens($chainId: Int!) { Garden { id } GardenDomains { garden domainMask } }",
  variables: { chainId: 11155111 },
};

describe("browser backend contract", () => {
  it("exposes an unconfigured protocol role binding without granting fixture accounts Team", async () => {
    const mock = transport();
    await mockSepoliaRpc(mock.page);
    const abi = parseAbi([
      "function protocolRoleHats() view returns (uint256,uint256,uint256,uint256)",
      "function hats() view returns (address)",
    ]);
    for (const functionName of ["protocolRoleHats", "hats"] as const) {
      const data = encodeFunctionData({ abi, functionName });
      const response = await mock.request(
        { method: "eth_call", params: [{ to: deployment.hatsModule, data }, "latest"] },
        "rpc"
      );
      expect(
        decodeAbiParameters(
          functionName === "protocolRoleHats"
            ? [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }]
            : [{ type: "address" }],
          response.result
        )
      ).toEqual(
        functionName === "protocolRoleHats"
          ? [0n, 0n, 0n, 0n]
          : ["0x3333333333333333333333333333333333333333"]
      );
      await expect(
        mock.request(
          { method: "eth_call", params: [{ to: MOCK_CLIENT_GARDEN.id, data }, "latest"] },
          "rpc"
        )
      ).rejects.toThrow(/Unsupported RPC/);
    }
  });

  it("answers only explicitly declared module-code reads for leave preflight", async () => {
    const mock = transport();
    const module = "0x3333333333333333333333333333333333333333";
    await mockSepoliaRpc(mock.page, { codes: { [module]: "0x6000" } });
    expect(
      (await mock.request({ method: "eth_getCode", params: [module, "latest"] }, "rpc")).result
    ).toBe("0x6000");
    await expect(
      mock.request({ method: "eth_getCode", params: [MOCK_CLIENT_GARDEN.id, "latest"] }, "rpc")
    ).rejects.toThrow(/declared RPC code read/);
    await expect(
      mock.request({ method: "eth_sendTransaction", params: [{}] }, "rpc")
    ).rejects.toThrow(/Unsupported RPC/);
  });
  it.each([
    ["isGardener", true],
    ["isOwner", false],
    ["isFunder", false],
    ["isCommunity", false],
  ])("answers %s for the leave confirmation's member", async (name, expected) => {
    const mock = transport();
    await mockSepoliaRpc(mock.page);
    const response = await mock.request(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "eth_call",
        params: [
          {
            to: MOCK_CLIENT_GARDEN.id,
            data: encodeFunctionData({
              abi: parseAbi([`function ${name}(address) view returns (bool)`]),
              functionName: name,
              args: [MOCK_CLIENT_GARDEN.gardeners[0]],
            }),
          },
          "latest",
        ],
      },
      "rpc"
    );
    expect(decodeAbiParameters([{ type: "bool" }], response.result)[0]).toBe(expected);
  });
  it("rejects unknown operations, including names merely containing Action", async () => {
    const mock = transport();
    await mockClientBackend(mock.page);
    await expect(mock.request({ query: "query UnknownAction { Action { id } }" })).rejects.toThrow(
      /Unsupported.*UnknownAction/
    );
  });
  it("rejects the wrong chain instead of returning fixture gardens", async () => {
    const mock = transport();
    await mockClientBackend(mock.page);
    await expect(mock.request({ ...gardens, variables: { chainId: 42161 } })).rejects.toThrow(
      /chainId/
    );
  });
  it("requires declared requests and counts supported requests", async () => {
    const mock = transport();
    const backend = await mockClientBackend(mock.page, { required: ["indexer: Gardens"] });
    expect(() => backend.assertSatisfied()).toThrow(/Missing.*Gardens/);
    expect((await mock.request(gardens)).data.Garden).toHaveLength(1);
    expect(() => backend.assertSatisfied()).not.toThrow();
  });
  it("keeps a legitimate empty gardener page explicit", async () => {
    const mock = transport();
    await mockClientBackend(mock.page);
    expect(
      await mock.request({
        query: "query Gardeners($chainId: Int!, $limit: Int!, $offset: Int!) { Gardener { id } }",
        variables: { chainId: 11155111, limit: 200, offset: 0 },
      })
    ).toEqual({ data: { Gardener: [] } });
  });
  it.each([
    { garden: { _eq: MOCK_CLIENT_GARDEN.id } },
    { account: { _eq: MOCK_CLIENT_GARDEN.gardeners[0] } },
  ])("declares an empty membership history for scope %j", async (scope) => {
    const mock = transport();
    await mockClientBackend(mock.page);
    const query = "query GardenMemberHistory { GardenRoleEvent { id } }";
    const variables = {
      where: { chainId: { _eq: 11155111 }, ...scope },
      limit: 200,
      offset: 0,
    };
    expect(await mock.request({ query, variables })).toEqual({ data: { GardenRoleEvent: [] } });
    for (const invalid of [
      { ...variables, where: { ...variables.where, chainId: { _eq: 42161 } } },
      { ...variables, where: { chainId: { _eq: 11155111 } } },
      { ...variables, where: { ...variables.where, garden: { _eq: "0xwrong" } } },
      { ...variables, where: { ...variables.where, account: { _eq: "0xwrong" } } },
      { ...variables, limit: 0 },
      { ...variables, offset: -1 },
    ]) {
      await expect(mock.request({ query, variables: invalid })).rejects.toThrow(
        /GardenMemberHistory/
      );
    }
  });
  it("accepts the work-link confirmer filter only for the same fixture account", async () => {
    const mock = transport();
    await mockClientBackend(mock.page);
    const account = MOCK_CLIENT_GARDEN.gardeners[0].toLowerCase();
    const query = "query Commitments { Commitment { id } }";
    const variables = {
      chainId: 11155111,
      account,
      state: "ACCEPTED",
      confirmerAccounts: [account],
    };
    expect(await mock.request({ query, variables })).toEqual({ data: { Commitment: [] } });
    for (const confirmerAccounts of [
      [],
      [account, account],
      ["0x0000000000000000000000000000000000000001"],
    ]) {
      await expect(
        mock.request({ query, variables: { ...variables, confirmerAccounts } })
      ).rejects.toThrow(/confirmerAccounts/);
    }
    await expect(
      mock.request({ query, variables: { ...variables, unexpected: true } })
    ).rejects.toThrow(/variables/);
  });
  it("serves a gardener page in cursor order after time and exclusion filters", async () => {
    const mock = transport();
    const row = (id: string, timeCreated: number) => ({
      id,
      timeCreated,
      schemaId: deployment.schemas.workSchemaUID,
      attester: MOCK_CLIENT_GARDEN.id,
      recipient: MOCK_CLIENT_GARDEN.id,
      decodedDataJson: "[]",
    });
    await mockClientBackend(mock.page, {
      attestations: [row("d", 1), row("c", 3), row("b", 2), row("e", 3), row("a", 3)],
    });
    const query =
      "query GardenerWorkPage($where: AttestationWhereInput, $take: Int!) { attestations(where:$where, take:$take, orderBy:[{timeCreated:desc},{id:asc}]) { id } }";
    const where = {
      schemaId: { equals: deployment.schemas.workSchemaUID },
      attester: { equals: MOCK_CLIENT_GARDEN.id },
      revoked: { equals: false },
      timeCreated: { gte: 2 },
      id: { notIn: ["c"] },
    };
    const read = (filter: object, take: number) =>
      mock.request({ query, variables: { where: filter, take } }, "eas");
    for (const changed of [query.replace("id:asc", "id:desc"), query.replace(",{id:asc}", "")]) {
      await expect(
        mock.request({ query: changed, variables: { where, take: 2 } }, "eas")
      ).rejects.toThrow(/orderBy/);
    }
    expect((await read(where, 2)).data.attestations).toEqual([row("a", 3), row("e", 3)]);
    const cursor = {
      OR: [{ timeCreated: { lt: 3 } }, { timeCreated: { equals: 3 }, id: { gt: "a" } }],
    };
    expect((await read({ ...where, ...cursor }, 3)).data.attestations).toEqual([
      row("e", 3),
      row("b", 2),
    ]);
    await expect(read({ ...where, id: { lt: "a" } }, 2)).rejects.toThrow(/operator/);
  });

  it("rejects an EAS query for the wrong schema or recipient, even with empty results", async () => {
    const mock = transport();
    await mockClientBackend(mock.page);
    const where = {
      schemaId: { equals: deployment.schemas.workSchemaUID },
      recipient: { equals: MOCK_CLIENT_GARDEN.id },
      revoked: { equals: false },
    };
    const query =
      "query WorkListPage($where: AttestationWhereInput) { attestations(where: $where) { id } }";
    expect(await mock.request({ query, variables: { where } }, "eas")).toEqual({
      data: { attestations: [] },
    });
    for (const invalid of [
      { ...where, schemaId: { equals: "0xwrong" } },
      { ...where, recipient: { equals: "0x0000000000000000000000000000000000000001" } },
    ]) {
      await expect(mock.request({ query, variables: { where: invalid } }, "eas")).rejects.toThrow(
        /schemaId|address/
      );
    }
  });
  it("allows only known RPC methods and exact contract calls", async () => {
    const mock = transport();
    await mockSepoliaRpc(mock.page);
    for (const payload of [
      { method: "eth_sendRawTransaction", params: ["0x"] },
      {
        method: "eth_call",
        params: [{ to: deployment.deploymentRegistry, data: "0xdeadbeef" }, "latest"],
      },
      {
        method: "eth_call",
        params: [
          { to: "0x1234567890123456789012345678901234567890", data: "0x8da5cb5b" },
          "latest",
        ],
      },
    ])
      await expect(mock.request({ jsonrpc: "2.0", id: 1, ...payload }, "rpc")).rejects.toThrow(
        /Unsupported/
      );
    expect(await mock.request({ id: 7, method: "eth_chainId", params: [] }, "rpc")).toEqual({
      jsonrpc: "2.0",
      id: 7,
      result: "0xaa36a7",
    });
    expect(
      (
        await mock.request(
          {
            id: 8,
            method: "eth_call",
            params: [{ to: deployment.deploymentRegistry, data: "0x8da5cb5b" }, "latest"],
          },
          "rpc"
        )
      ).result
    ).toMatch(/^0x0{24}/);
  });
  it("derives evaluator permission from the garden and rejects an unknown batched read", async () => {
    const mock = transport();
    const steward = "0x04D60647836bcA09c37B379550038BdaaFD82503";
    await mockSepoliaRpc(mock.page, { garden: { ...MOCK_CLIENT_GARDEN, operators: [steward] } });
    const abi = parseAbi(["function isEvaluator(address) view returns (bool)"]);
    for (const [address, allowed] of [
      [MOCK_CLIENT_GARDEN.gardeners[0], false],
      [steward, true],
    ] as const) {
      const response = await mock.request(
        {
          method: "eth_call",
          params: [
            {
              to: MOCK_CLIENT_GARDEN.id,
              data: encodeFunctionData({
                abi,
                functionName: "isEvaluator",
                args: [address as `0x${string}`],
              }),
            },
            "latest",
          ],
        },
        "rpc"
      );
      expect(decodeAbiParameters([{ type: "bool" }], response.result)).toEqual([allowed]);
    }
    const multicall = encodeFunctionData({
      abi: parseAbi([
        "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])",
      ]),
      functionName: "aggregate3",
      args: [
        [
          {
            target: MOCK_CLIENT_GARDEN.id as `0x${string}`,
            allowFailure: true,
            callData: "0xdeadbeef",
          },
        ],
      ],
    });
    await expect(
      mock.request(
        {
          method: "eth_call",
          params: [{ to: "0xca11bde05977b3631167028862be2a173976ca11", data: multicall }, "latest"],
        },
        "rpc"
      )
    ).rejects.toThrow(/Unsupported/);
  });
});
