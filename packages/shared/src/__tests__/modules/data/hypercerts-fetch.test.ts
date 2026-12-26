/**
 * getGardenHypercerts query-contract tests
 *
 * PRD-559 regression: the `GardenHypercerts` query must declare
 * `$gardenId: String!` to match the indexer's `Hypercert.garden: String!`
 * column. A prior `$gardenId: ID!` declaration was rejected by Hasura
 * ("variable 'gardenId' is declared as 'ID!', but used where 'String' is
 * expected") and broke garden hypercert loading on every garden the steward
 * switched to. Mocked-client unit tests don't exercise the real GraphQL
 * validator, so this test guards the query document string directly.
 */

import type { TypedDocumentNode } from "@graphql-typed-document-node/core";
import type { RequestDocument } from "graphql-request";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logger } from "../../../modules/app/logger";
import type { GraphQLReader } from "../../../modules/data/graphql-client";

import { getGardenHypercerts } from "../../../modules/data/hypercerts-fetch";
import { getHypercertMetadataFromIpfs } from "../../../modules/data/hypercerts-metadata";

describe("getGardenHypercerts query contract (PRD-559 regression)", () => {
  const queryMock = vi.fn();
  const reader: GraphQLReader = {
    async query<TData, TVariables extends Record<string, unknown> = Record<string, unknown>>(
      query: TypedDocumentNode<TData, TVariables> | RequestDocument,
      variables?: TVariables,
      source?: string
    ): Promise<{ data: TData; error?: undefined } | { data?: undefined; error: Error }> {
      queryMock(query, variables, source);
      return { data: { Hypercert: [] } as TData, error: undefined };
    },
  };

  beforeEach(() => {
    queryMock.mockReset();
  });

  it("declares $gardenId as String! to match the indexer's Hypercert.garden column", async () => {
    await getGardenHypercerts("0xGardenAddress", 42161, undefined, 50, reader);

    expect(queryMock).toHaveBeenCalledTimes(1);
    const [query, variables, source] = queryMock.mock.calls[0] as [
      string,
      Record<string, unknown>,
      string,
    ];

    // schema.graphql types Hypercert.garden as String!; ID! is rejected by Hasura.
    expect(query).toMatch(/\$gardenId:\s*String!/);
    expect(query).not.toMatch(/\$gardenId:\s*ID!/);
    expect(variables).toMatchObject({ gardenId: "0xGardenAddress", chainId: 42161 });
    expect(source).toBe("getGardenHypercerts");
  });

  // A list reads one row past its window to learn whether the garden has more.
  // A record the read later drops would leave that row short of the window and
  // hide every older hypercert, so the indexer leaves it out before the limit.
  it("leaves out records with no metadata URI before the limit applies", async () => {
    await getGardenHypercerts("0xGardenAddress", 42161, undefined, 51, reader);

    const [query, variables] = queryMock.mock.calls[0] as [string, Record<string, unknown>];
    expect(query).toMatch(/metadataUri:\s*\{\s*_neq:\s*""\s*\}/);
    expect(variables).toMatchObject({ limit: 51 });
  });
});

describe("getGardenHypercerts read failures", () => {
  type ReadResult = { data: unknown; error?: undefined } | { data?: undefined; error: Error };

  function readerReturning(result: ReadResult): GraphQLReader {
    return {
      async query<TData>() {
        return result as { data: TData; error?: undefined } | { data?: undefined; error: Error };
      },
    };
  }

  // Review and the garden Impact tab say "none yet" for an empty list and
  // "could not load" for a failed read. A failure that resolved to an empty list
  // told a steward the garden had no hypercerts during an indexer outage.
  it("tells a failed read from a garden with no hypercerts", async () => {
    const logged = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const failure = new Error("indexer unavailable");

    await expect(
      getGardenHypercerts("0xGarden", 42161, undefined, 50, readerReturning({ error: failure }))
    ).rejects.toBe(failure);
    await expect(
      getGardenHypercerts(
        "0xGarden",
        42161,
        undefined,
        50,
        readerReturning({ data: { Hypercert: [] } })
      )
    ).resolves.toEqual([]);

    logged.mockRestore();
  });
});

describe("getHypercertMetadataFromIpfs", () => {
  const CID = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";
  const certificate = {
    name: "Document title",
    description: "Document description",
    image: "https://example.com/certificate.png",
    hypercert: { work_scope: { value: ["Agroforestry", "Waste"] } },
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads the title, description, picture and work scope a certificate's document states", async () => {
    const fetchDocument = vi.fn(async (_url: string) => Response.json(certificate));
    vi.stubGlobal("fetch", fetchDocument);

    await expect(getHypercertMetadataFromIpfs(`ipfs://${CID}`)).resolves.toEqual({
      title: "Document title",
      description: "Document description",
      imageUri: "https://example.com/certificate.png",
      workScopes: ["Agroforestry", "Waste"],
    });
    expect(fetchDocument.mock.calls[0]?.[0]).toMatch(new RegExp(`^https://.+/ipfs/${CID}$`));
  });

  it("takes nothing from a gateway's error answer, even one that carries a document", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(certificate, { status: 504 }))
    );
    await expect(getHypercertMetadataFromIpfs(`ipfs://${CID}`)).resolves.toEqual({});
  });
});
