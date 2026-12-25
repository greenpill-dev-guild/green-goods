import { Database } from "bun:sqlite";
import { getPublicGardenImpactChainConfig } from "@green-goods/shared/config/blockchain";
import type { Address } from "@green-goods/shared/public-contracts";
import { ShieldAuthProvider } from "@openfort/openfort-node";
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionResult,
  multicall3Abi,
  toFunctionSelector,
} from "viem";
import { arbitrum } from "viem/chains";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemberEmailStore } from "../services/db/member-emails";
import { createGardenRoleChainReader } from "../services/garden-roles-chain";
import {
  createMemberEmailAccounts,
  MemberEmailAccountError,
  type OpenfortEmailWallets,
  readMemberEmailAccountsConfig,
} from "../services/member-email-accounts";
import { buildMemberNotice, createResendMemberNoticeSender } from "../services/member-email-notice";
import { createMemberEmailCipher, sweepMemberEmailLinks } from "../services/member-emails";

const CHAIN_ID = 42161;
const GARDEN = "0x1111111111111111111111111111111111111111" as const;
const OTHER_GARDEN = "0x7777777777777777777777777777777777777777" as const;
const STEWARD = "0x3333333333333333333333333333333333333333" as const;
const MEMBER = "0x5555555555555555555555555555555555555555" as const;
const NEWCOMER = "0x6666666666666666666666666666666666666666" as const;
const OWNER = "0x4444444444444444444444444444444444444444" as const;
const NOW = Date.UTC(2026, 11, 14, 12);
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();

function createStore() {
  const db = new Database(":memory:");
  return { db, store: createMemberEmailStore(db, createMemberEmailCipher("22".repeat(32))) };
}

function link(
  store: ReturnType<typeof createStore>["store"],
  address: Address,
  garden: Address,
  email: string,
  at = NOW
) {
  store.saveEmailLink({
    address,
    email,
    chainId: CHAIN_ID,
    garden,
    addedBy: STEWARD,
    now: iso(at),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("member email store", () => {
  it("keeps one encrypted email per account, replaced by the next one saved", () => {
    const { db, store } = createStore();
    link(store, MEMBER, GARDEN, "first@example.org");
    link(store, MEMBER, OTHER_GARDEN, "second@example.org");

    const rows = db.query("SELECT ciphertext FROM member_emails").all() as Array<{
      ciphertext: string;
    }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.ciphertext).not.toContain("example.org");
    expect(store.linkedEmails(CHAIN_ID, GARDEN, [MEMBER])).toEqual([
      { address: MEMBER, addedAt: iso(NOW), email: "second@example.org" },
    ]);
  });

  it("drops links past the cutoff with their notices, and the email with its last link", () => {
    const { store } = createStore();
    link(store, MEMBER, GARDEN, "member@example.org");
    link(store, MEMBER, OTHER_GARDEN, "member@example.org", NOW + DAY);
    const notice = {
      address: MEMBER,
      chainId: CHAIN_ID,
      garden: GARDEN,
      role: "gardener" as const,
    };
    expect(store.claimNotice({ ...notice, now: iso(NOW) })).toBe(true);
    expect(store.claimNotice({ ...notice, now: iso(NOW) })).toBe(false);

    // A link made after the cutoff stays: its add may still be on its way.
    expect(store.dropLinks(CHAIN_ID, OTHER_GARDEN, [MEMBER], iso(NOW))).toEqual({
      links: 0,
      emails: 0,
    });
    expect(store.dropLinks(CHAIN_ID, GARDEN, [MEMBER], iso(NOW))).toEqual({ links: 1, emails: 0 });
    expect(store.claimNotice({ ...notice, now: iso(NOW) })).toBe(true);
    expect(store.dropLinks(CHAIN_ID, OTHER_GARDEN, [MEMBER], iso(NOW + DAY))).toEqual({
      links: 1,
      emails: 1,
    });
    expect(store.linkedEmails(CHAIN_ID, OTHER_GARDEN, [MEMBER])).toEqual([]);
  });

  it("sweeps past-grace links whose person holds no role, and keeps those it cannot read", async () => {
    const { store } = createStore();
    link(store, MEMBER, GARDEN, "member@example.org", NOW - 10 * DAY);
    link(store, NEWCOMER, GARDEN, "newcomer@example.org", NOW - 10 * DAY);
    link(store, OWNER, GARDEN, "recent@example.org", NOW - DAY);
    link(store, NEWCOMER, OTHER_GARDEN, "newcomer@example.org", NOW - 10 * DAY);
    const chain = {
      isGreenGoodsGarden: vi.fn(),
      holdsRole: vi.fn(),
      gardenName: vi.fn(),
      holdingAnyRole: vi.fn(async (garden: Address, accounts: readonly Address[]) => {
        if (garden === OTHER_GARDEN) throw new Error("rpc down");
        return accounts.map((account) => (account === MEMBER ? true : false));
      }),
    };

    const result = await sweepMemberEmailLinks({
      store,
      chain,
      chainId: CHAIN_ID,
      now: NOW,
      batchSize: 2,
    });
    expect(result).toEqual({ checked: 2, droppedLinks: 1, deletedEmails: 0, failed: 1 });
    expect(chain.holdingAnyRole).not.toHaveBeenCalledWith(GARDEN, expect.arrayContaining([OWNER]));
    expect(
      store.linkedEmails(CHAIN_ID, GARDEN, [MEMBER, NEWCOMER, OWNER]).map((row) => row.address)
    ).toEqual([OWNER, MEMBER]);
    expect(store.linkedEmails(CHAIN_ID, OTHER_GARDEN, [NEWCOMER])).toHaveLength(1);
  });
});

describe("member email accounts", () => {
  const config = {
    secretKey: "sk_test_x",
    shieldPublishableKey: "shield_pk",
    shieldSecretKey: "shield_sk",
    shieldEncryptionShare: "share",
  };

  function openfort(users: Record<string, string>, wallets: Record<string, string[]>) {
    const fake = {
      iam: {
        users: {
          list: vi.fn(async ({ email }: { email: string }) => ({
            data: users[email] ? [{ id: users[email]!, email: email.toUpperCase() }] : [],
          })),
        },
      },
      accounts: {
        evm: {
          embedded: {
            list: vi.fn(async ({ user }: { user: string }) => ({
              data: (wallets[user] ?? []).map((address) => ({
                address,
                accountType: "Externally Owned Account",
              })),
            })),
            pregenerate: vi.fn<OpenfortEmailWallets["accounts"]["evm"]["embedded"]["pregenerate"]>(
              async () => ({ address: OWNER })
            ),
          },
        },
      },
    };
    return fake;
  }

  const kernelOf = vi.fn(async (owner: Address) => `0x${owner.slice(-4).repeat(10)}` as Address);

  it("reads an existing email's wallet and pregenerates a wallet for a new one", async () => {
    const client = openfort({ "known@example.org": "usr_1" }, { usr_1: [OWNER, OWNER] });
    const accounts = createMemberEmailAccounts({
      config,
      openfort: client,
      deriveKernelAddress: kernelOf,
    });

    expect(await accounts.resolve("known@example.org")).toEqual({
      address: `0x${"4444".repeat(10)}`,
      ownerAddress: OWNER,
      created: false,
    });
    expect(await accounts.resolve("new@example.org")).toMatchObject({ created: true });
    expect(client.accounts.evm.embedded.pregenerate).toHaveBeenCalledWith(
      { email: "new@example.org" },
      {
        shieldAuthProvider: ShieldAuthProvider.OPENFORT,
        shieldApiKey: "shield_pk",
        shieldApiSecret: "shield_sk",
        encryptionShare: "share",
      }
    );
  });

  it("reads the account once more when someone else set it up first", async () => {
    const client = openfort({}, { usr_2: [OWNER] });
    client.accounts.evm.embedded.pregenerate.mockImplementationOnce(async () => {
      client.iam.users.list.mockResolvedValue({
        data: [{ id: "usr_2", email: "raced@example.org" }],
      });
      throw Object.assign(new Error("conflict"), { statusCode: 409 });
    });
    const accounts = createMemberEmailAccounts({
      config,
      openfort: client,
      deriveKernelAddress: kernelOf,
    });
    expect(await accounts.resolve("raced@example.org")).toMatchObject({
      ownerAddress: OWNER,
      created: false,
    });
  });

  it("says not ready for a user without a wallet, and unavailable when Openfort fails", async () => {
    const empty = createMemberEmailAccounts({
      config,
      openfort: openfort({ "early@example.org": "usr_3" }, {}),
      deriveKernelAddress: kernelOf,
    });
    await expect(empty.resolve("early@example.org")).rejects.toMatchObject({
      code: "account_not_ready",
    });

    const failing = openfort({}, {});
    failing.accounts.evm.embedded.pregenerate.mockRejectedValueOnce(
      Object.assign(new Error("boom"), { statusCode: 500 })
    );
    const down = createMemberEmailAccounts({
      config,
      openfort: failing,
      deriveKernelAddress: kernelOf,
    });
    const error = await down.resolve("new@example.org").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(MemberEmailAccountError);
    expect(error).toMatchObject({ code: "unavailable", status: 500 });
    expect(String((error as Error).message)).not.toContain("example.org");
  });

  it("is off until all four keys are set, and names only the missing ones", () => {
    expect(
      readMemberEmailAccountsConfig({
        OPENFORT_SECRET_KEY: "sk_test_x",
        VITE_OPENFORT_SHIELD_PUBLISHABLE_KEY: " ",
      })
    ).toEqual({
      missing: [
        "VITE_OPENFORT_SHIELD_PUBLISHABLE_KEY",
        "OPENFORT_SHIELD_SECRET_KEY",
        "OPENFORT_SHIELD_ENCRYPTION_SHARE",
      ],
    });
  });
});

describe("member email notice", () => {
  it.each([
    ["en", "owner", "Welcome to Rio Verde 🌱", "as an owner."],
    ["en", "community", "Welcome to Rio Verde 🌱", "as a community member."],
    ["es", "funder", "Te damos la bienvenida a Rio Verde 🌱", "como financiador."],
    ["pt", "evaluator", "Boas-vindas a Rio Verde 🌱", "como avaliador."],
  ] as const)("writes the %s notice for a %s", (locale, role, subject, rolePhrase) => {
    const notice = buildMemberNotice({ gardenName: "Rio Verde", role, locale });
    expect(notice.subject).toBe(subject);
    expect(notice.text).toContain(rolePhrase);
    expect(notice.html).toContain(`lang="${locale}"`);
    const action = { en: "Open my garden", es: "Abrir mi jardín", pt: "Abrir meu jardim" }[locale];
    expect(notice.text).toContain(`${action}: https://greengoods.app`);
    expect(notice.html).toContain(`>${action}</a>`);
    expect(notice.html).not.toContain("admin.greengoods.app");
    expect(notice.html).toContain(rolePhrase);
    expect(notice.text).not.toContain("{");
  });

  it.each([
    ["en", "Open the App", "Open the Hub", "add photos", "welcome new members"],
    ["es", "Abrir la aplicación", "Abrir el Hub", "añadir fotos", "dar la bienvenida"],
    ["pt", "Abrir o aplicativo", "Abrir o Hub", "adicionar fotos", "receber novos membros"],
  ] as const)("guides gardeners to the App and stewards to both tools in %s", (locale, app, hub, gardenerGuide, stewardGuide) => {
    const gardenName = "Rio Verde";
    const gardener = buildMemberNotice({ locale, gardenName, role: "gardener" });
    const steward = buildMemberNotice({ locale, gardenName, role: "steward" });
    for (const message of [gardener, steward]) {
      expect(message.text).toContain(`${app}: https://greengoods.app`);
      expect(message.html).toContain(`>${app}</a>`);
      expect(message.html).toContain('href="https://greengoods.app"');
    }
    for (const body of [gardener.text, gardener.html]) {
      expect(body).toContain(gardenerGuide);
      expect(body).not.toContain("Hub");
      expect(body).not.toContain("admin.greengoods.app");
    }
    for (const body of [steward.text, steward.html]) {
      expect(body).toContain(stewardGuide);
      expect(body.indexOf(hub)).toBeLessThan(body.indexOf(app));
    }
    expect(steward.text).toContain(`${hub}: https://admin.greengoods.app`);
    expect(steward.html).toContain(`>${hub}</a>`);
    expect(steward.html).toContain('href="https://admin.greengoods.app"');
  });

  it("names an unnamed garden plainly, escapes names in HTML, and needs a key and a sender", () => {
    expect(buildMemberNotice({ gardenName: null, role: "gardener", locale: "pt" }).subject).toBe(
      "Boas-vindas a seu jardim 🌱"
    );
    const html = buildMemberNotice({ gardenName: "<b>x</b>", role: "funder", locale: "en" }).html;
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).toContain('<a href="https://greengoods.app"');
    expect(createResendMemberNoticeSender({ apiKey: "re_test" })).toBeUndefined();
    expect(createResendMemberNoticeSender({ from: "hello@greengoods.app" })).toBeUndefined();
  });
});

describe("garden role chain reader", () => {
  it("batches any-role reads and reads a failed view as unknown, not as no role", async () => {
    const holder = "0x2222222222222222222222222222222222222222" as const;
    const funder = "0x3333333333333333333333333333333333333333" as const;
    const unknown = "0x4444444444444444444444444444444444444444" as const;
    const selectors = new Set<string>();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        const request = JSON.parse(String(init?.body)) as {
          id: number;
          params: [{ data: `0x${string}` }];
        };
        const decoded = decodeFunctionData({ abi: multicall3Abi, data: request.params[0].data });
        if (decoded.functionName !== "aggregate3") throw new Error("Expected batched role reads");
        const results = decoded.args[0].map(({ callData }) => {
          const selector = callData.slice(0, 10);
          selectors.add(selector);
          const account = `0x${callData.slice(-40)}`;
          if (account === unknown && selector === toFunctionSelector("isCommunity(address)")) {
            return { success: false, returnData: "0x" as const };
          }
          const yes =
            (account === holder && selector === toFunctionSelector("isGardener(address)")) ||
            (account === funder && selector === toFunctionSelector("isFunder(address)"));
          return { success: true, returnData: encodeAbiParameters([{ type: "bool" }], [yes]) };
        });
        return Response.json({
          jsonrpc: "2.0",
          id: request.id,
          result: encodeFunctionResult({
            abi: multicall3Abi,
            functionName: "aggregate3",
            result: results,
          }),
        });
      })
    );
    const reader = createGardenRoleChainReader({
      chain: arbitrum,
      rpcUrl: "http://127.0.0.1:3009",
    });

    expect(await reader.holdingAnyRole(GARDEN, [holder, funder, unknown, MEMBER])).toEqual([
      true,
      true,
      null,
      false,
    ]);
    expect([...selectors].sort()).toEqual(
      ["isGardener(address)", "isFunder(address)", "isCommunity(address)"]
        .map((signature) => toFunctionSelector(signature))
        .sort()
    );
  });

  it("proves a garden against the deployment's GardenToken, and keeps only a yes", async () => {
    const gardenToken = getPublicGardenImpactChainConfig(CHAIN_ID)!.gardenToken.toLowerCase();
    const posing = "0x2222222222222222222222222222222222222222" as const;
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        const request = JSON.parse(String(init?.body)) as {
          id: number;
          params: [{ to: string; data: `0x${string}` }];
        };
        const { to, data } = request.params[0];
        calls.push(`${to.toLowerCase()}:${data.slice(0, 10)}`);
        let result: `0x${string}`;
        if (data.startsWith(toFunctionSelector("token()"))) {
          // A posing contract can name any token; only GardenToken's own accounts pass.
          const token = to.toLowerCase() === GARDEN ? gardenToken : OTHER_GARDEN;
          result = encodeAbiParameters(
            [{ type: "uint256" }, { type: "address" }, { type: "uint256" }],
            [BigInt(CHAIN_ID), token as Address, 7n]
          );
        } else if (data.startsWith(toFunctionSelector("isGardenAccount(address)"))) {
          const account = `0x${data.slice(-40)}`;
          result = encodeAbiParameters([{ type: "bool" }], [account === GARDEN]);
        } else {
          throw new Error(`Unexpected read ${data.slice(0, 10)}`);
        }
        return Response.json({ jsonrpc: "2.0", id: request.id, result });
      })
    );
    const reader = createGardenRoleChainReader({
      chain: arbitrum,
      rpcUrl: "http://127.0.0.1:3009",
    });

    expect(await reader.isGreenGoodsGarden(GARDEN)).toBe(true);
    expect(calls).toEqual([
      `${GARDEN}:${toFunctionSelector("token()")}`,
      `${gardenToken}:${toFunctionSelector("isGardenAccount(address)")}`,
    ]);
    // A proven garden stays proven: the second ask reads nothing.
    expect(await reader.isGreenGoodsGarden(GARDEN)).toBe(true);
    expect(calls).toHaveLength(2);

    // A "no" is never kept, so each ask reads the chain again.
    expect(await reader.isGreenGoodsGarden(posing)).toBe(false);
    expect(await reader.isGreenGoodsGarden(posing)).toBe(false);
    expect(calls.slice(2)).toEqual([
      `${posing}:${toFunctionSelector("token()")}`,
      `${posing}:${toFunctionSelector("token()")}`,
    ]);
  });
});
