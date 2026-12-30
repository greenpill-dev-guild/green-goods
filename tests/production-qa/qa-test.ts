// The test object for the production QA suite. Every case gets its own fresh QA browser
// (tests/fixtures/qa-browser.ts) with the read-only request guard, passkey creation refused and,
// for a wallet identity, the QA wallet answering as that identity (tests/fixtures/qa-wallet.ts).
// When the case ends it fails if any request would have written, and it leaves a receipt in the
// private evidence folder. A case picks its identity with test.use({ identity }); titles start with
// the catalog Test ID, so a job selects cases with --grep and results map back to the catalog.
//
// A lane B write case also sets test.use({ writes: true }): its wallet then signs through the QA
// signer with the identity's key (tests/fixtures/qa-signer.ts), and before its first upload or
// queue admission it calls qa.authorizeWrite with the requests it will make. Only after Afo's
// approval file accepts the case do those requests go through; every other write stays refused.
// A case that acts as the QA passkey account sets test.use({ identity: "visitor", writes: true,
// passkey: true }) instead: it signs in with the QA passkey, and the passkey gate lets its bundler
// requests through as the approved UserOperation only (tests/fixtures/qa-passkey-gate.ts).
import type { JoinIntent } from "../fixtures/qa-join-proof";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test as base, expect, type Locator, type Page } from "@playwright/test";
import { getAddress } from "viem";
import { GuardRefusal, preflight, WITHDRAWAL_ID } from "../fixtures/production-qa-guard";
import { approvedWithdrawalVault, WITHDRAWAL_HUB } from "../fixtures/qa-withdrawal";
import { launchQaBrowser, type QaBrowser } from "../fixtures/qa-browser";
import { takeWriteSafety } from "../fixtures/qa-write-safety";
import { type Injection, installInjection } from "../fixtures/qa-injection";
import { loadInjectedState } from "../fixtures/qa-registries";
import {
  isMemberEmailRead,
  KEPT_LOCAL,
  loadQaProfile,
  observeSessionType,
  readDeployedRelease,
  writeReason,
  writeReceipt,
} from "../fixtures/qa-cdp";
import { type QaPasskey, refusePasskeyCreation, takeQaPasskey } from "../fixtures/qa-passkey";
import { PASSKEY_BUNDLER, PasskeyGate, publicChainReads } from "../fixtures/qa-passkey-gate";
import {
  loadApproval,
  QA_APPROVAL_ENV,
  QaSigner,
  type SignerRole,
  takeQaKeys,
} from "../fixtures/qa-signer";
import {
  installQaWallet,
  type QaWalletConfig,
  isSignInRequest,
  publicRpcUrl,
  QA_WALLET_NAME,
  switchAccount,
} from "../fixtures/qa-wallet";

export { expect };

const DESKTOP = { width: 1280, height: 800 };

export const profile = loadQaProfile(process.env, { needsCdp: false });

/** Who a case runs as: a QA wallet the settings name, or signed out. */
export type Identity = "steward" | "gardener" | "evaluator" | "visitor";

export interface QaCase {
  browser: QaBrowser;
  identity: Identity;
  /** Requests the guard refused, and signatures or sends the wallet refused, in this case. */
  writes: string[];
  /** Whether this run can authenticate this identity with Openfort. */
  canSignInWithOpenfort: boolean;
  /** The installed App, opened at its start page. */
  openApp(): Promise<Page>;
  /** An ordinary tab at a path of the App's origin (the website) or of the Hub's. */
  openSite(path?: string): Promise<Page>;
  openHub(path?: string): Promise<Page>;
  /**
   * A write case's gate, called before its first upload or queue admission: the case, the page's
   * origin, the garden it writes to and the signer must be the ones Afo's approval names, and a
   * broadcast must fit its fee cap. Then the listed requests go through, and the wallet signs.
   * Without an approval in force the case is Blocked; a refused target fails it.
   */
  authorizeWrite(page: Page, gardenAddress: string, writes: WriteScope): Promise<void>;
  /** Transaction hashes the case broadcast, in order; UserOperation hashes for a passkey case. */
  broadcasts: string[];
  cancelledJoinProofs(): number;
  /** Waits until every broadcast landed on chain and fails on a revert. */
  confirmBroadcasts(): Promise<void>;
  /** Whether Afo's approval lets the QA accounts accept the App's upload Terms of Use. */
  acceptsUploadTerms(): boolean;
  /**
   * Selects another QA identity's account in the browser's wallet, as its owner would in their
   * wallet, for a case with test.use({ switchableWallet: true }). Open pages hear accountsChanged;
   * the next sign-in reads the new account. The browser's storage stays: one device, two accounts.
   */
  switchWallet(identity: Exclude<Identity, "visitor">): Promise<void>;
  /**
   * For a passkey write case: holds the App's bundler unreachable, or lets it be reached again.
   * While it is down every request to it fails as a lost connection would, before anything is
   * signed, so nothing is sent.
   */
  setBundlerDown(down: boolean): void;
  /** Requests to the bundler that failed while the case held it down. */
  bundlerOutages(): number;
}

/** Where the App keeps the passkey account it signed in as (packages/shared/src/modules/auth/session.ts). */
const SMART_ACCOUNT_KEY = "greengoods_smart_account_address";

/** The address a wallet identity answers with, from the private settings. */
export function identityAddress(identity: Identity): string | undefined {
  if (identity === "visitor") return undefined;
  if (identity === "steward") return profile.signers?.steward ?? profile.signer;
  return profile.signers?.[identity];
}

/** beta or production, from the App origin the run targets. */
const environment = new URL(profile.appOrigin).hostname.startsWith("beta.") ? "beta" : "production";

/**
 * Every case's injected-state scenario, from each `qa-scenarios*.ts` registry, and the request
 * handlers that answer outside the indexer, from each `qa-injection-*.ts` module: found by file and
 * export name (tests/fixtures/qa-registries.ts), so a new registry or handler changes no list here.
 * A case ID two registries claim stops the suite, naming both.
 */
const { scenarios: SCENARIOS, handlers: HANDLERS } = await loadInjectedState();

/**
 * Marks the case Blocked: the live data does not meet its preconditions, so it was not judged.
 * The recorder writes Blocked with this reason, never Pass or N/A.
 */
export function blocked(reason: string): never {
  test.info().annotations.push({ type: "blocked", description: reason });
  test.skip(true, `blocked: ${reason}`);
  throw new Error("unreachable");
}

/** The QA passkey the run was given, or why there is none: absent, or present but unreadable. */
export type QaPasskeyGiven =
  | { passkey: QaPasskey; problem?: never }
  | { passkey: null; problem: string };

/** What a write case may do once authorized: the requests that write, and the contracts it calls. */
interface WriteScope {
  joinProof?: JoinIntent;
  /** The App's profile photo messages the case signs, in order ("set" saves, "clear" removes). */
  profileAvatar?: ("set" | "clear")[];
  requests: RegExp[];
  contracts: string[];
  /** Hex fragments every transaction's calldata must carry: the garden, work or person it is about. */
  calldata?: string[];
  /** Check decoded arguments when a call contains generated fields such as a CID. */
  acceptsCall?: (data: `0x${string}`) => boolean | Promise<boolean>;
}

/** The QA wallets' keys, taken out of the environment once, before any browser starts. */
type QaKeys = ReturnType<typeof takeQaKeys>;

export const test = base.extend<
  {
    identity: Identity;
    writes: boolean;
    /** A write case that acts as the QA passkey account, through the passkey gate. */
    passkey: boolean;
    webMcpBrave: boolean;
    /** Lets the case switch the wallet's account with qa.switchWallet; read cases only. */
    switchableWallet: boolean;
    walletListing?: Pick<QaWalletConfig["info"], "name" | "rdns">;
    qa: QaCase;
  },
  { qaPasskey: QaPasskeyGiven; qaKeys: QaKeys }
>({
  identity: ["steward", { option: true }],
  writes: [false, { option: true }],
  passkey: [false, { option: true }],
  walletListing: [undefined, { option: true }],
  webMcpBrave: [false, { option: true }],
  switchableWallet: [false, { option: true }],

  qaKeys: [
    // eslint-disable-next-line no-empty-pattern -- Playwright requires destructuring for a fixture with no dependencies.
    async ({}, provide) => provide(takeQaKeys()),
    { scope: "worker", auto: true },
  ],

  // Taken once per worker before any browser starts, so no browser inherits the secret.
  qaPasskey: [
    // eslint-disable-next-line no-empty-pattern -- Playwright requires destructuring for a fixture with no dependencies.
    async ({}, provide) => {
      let given: QaPasskeyGiven;
      try {
        given = { passkey: takeQaPasskey() };
      } catch (error) {
        // takeQaPasskey's messages name the missing or invalid field, never a value.
        given = { passkey: null, problem: error instanceof Error ? error.message : String(error) };
      }
      await provide(given);
    },
    { scope: "worker", auto: true },
  ],

  qa: async (
    { identity, writes: writeCase, passkey, walletListing, webMcpBrave, switchableWallet, qaKeys },
    provide,
    testInfo
  ) => {
    const startedAt = new Date();
    // The write-safety helpers record into the case that calls them; drop any earlier case's record.
    takeWriteSafety();
    const writes: string[] = [];
    const allowedWrites: string[] = [];
    // Sign-in requests, let through only when the run holds the identity's key.
    const signInRequests: string[] = [];
    let allowed: RegExp[] = [];
    let keptLocal = 0;
    const address = identityAddress(identity);
    const caseId = testInfo.title.match(/^([A-Z]+(?:-[A-Z0-9]+)+)\s/)?.[1] ?? "case";
    const withdrawal = writeCase && caseId === WITHDRAWAL_ID;
    if (
      withdrawal &&
      (!address ||
        profile.chainId !== 42161 ||
        profile.appOrigin !== "https://greengoods.app" ||
        profile.hubOrigin !== WITHDRAWAL_HUB ||
        identity !== "steward" ||
        !profile.gardenAddress)
    )
      blocked("ADM-067 needs the production Arbitrum garden and steward profile");
    if (identity !== "visitor" && !address) {
      throw new Error(`The private QA settings name no ${identity} address (signers.${identity})`);
    }
    if (identity !== "visitor" && !profile.chainId) {
      throw new Error("The private QA settings must name the run's chainId");
    }

    // A write case's signer: its identity's key, and the page it last authorized for its origin and garden.
    let writePage: { page: Page; gardenAddress: string } | undefined;
    let injection: Injection | undefined;
    // The account the wallet answers with, and the identities a switching case moved to, in order.
    let selectedAddress = address;
    const walletSwitches: string[] = [];
    let signer: QaSigner | undefined;
    // A passkey write case's gate, which lets its bundler requests through as the approved operation.
    let gate: PasskeyGate | undefined;
    if (passkey && (!writeCase || identity !== "visitor"))
      throw new Error("A passkey case is a write case that runs as the visitor, with no QA wallet");
    if (writeCase && passkey) {
      const approvalPath = process.env[QA_APPROVAL_ENV];
      const ledgerDir = process.env.GREEN_GOODS_QA_LEDGER;
      const jobId = process.env.GREEN_GOODS_QA_JOB;
      if (!approvalPath || !existsSync(approvalPath) || !ledgerDir || !jobId) {
        blocked("no write approval is in force for this environment");
      }
      if (!profile.chainId) throw new Error("The private QA settings must name the run's chainId");
      gate = new PasskeyGate(
        {
          caseId,
          machine: profile.machine,
          chainId: profile.chainId,
          ledgerDir,
          jobId,
          approval: loadApproval(approvalPath),
        },
        async () => {
          if (!writePage) throw new Error("The case wrote before qa.authorizeWrite named its page");
          return { origin: writePage.page.url(), gardenAddress: writePage.gardenAddress };
        },
        publicChainReads(publicRpcUrl(profile.chainId))
      );
    } else if (writeCase) {
      const role = identity as SignerRole;
      const account = identity === "visitor" ? undefined : qaKeys[role];
      const approvalPath = process.env[QA_APPROVAL_ENV];
      const ledgerDir = process.env.GREEN_GOODS_QA_LEDGER;
      const jobId = process.env.GREEN_GOODS_QA_JOB;
      if (!account) blocked(`no QA ${identity} key was given to this run`);
      if (!approvalPath || !existsSync(approvalPath) || !ledgerDir || !jobId) {
        blocked("no write approval is in force for this environment");
      }
      if (!profile.chainId) throw new Error("The private QA settings must name the run's chainId");
      const approval = loadApproval(approvalPath);
      if (withdrawal) {
        const productionLedger = join(homedir(), "qa-suites", "ledger", "production");
        if (
          !existsSync(ledgerDir) ||
          !existsSync(productionLedger) ||
          realpathSync(ledgerDir) !== realpathSync(productionLedger)
        )
          blocked("ADM-067 needs Scout's persistent production claim ledger");
        if (account.address.toLowerCase() !== address!.toLowerCase())
          blocked("The provisioned signer differs from the production steward profile");
        try {
          approvedWithdrawalVault(
            preflight(approval, {
              caseId,
              machine: profile.machine,
              origin: profile.hubOrigin,
              chainId: profile.chainId,
              gardenAddress: profile.gardenAddress!,
              signerAddress: account.address,
              signerRole: role,
              feeWei: "0",
            })
          );
        } catch (error) {
          if (error instanceof GuardRefusal) blocked(error.message);
          throw error;
        }
      }
      signer = new QaSigner(
        account,
        {
          caseId,
          signerRole: role,
          machine: profile.machine,
          chainId: profile.chainId,
          ledgerDir,
          jobId,
          approval,
        },
        async () => {
          if (!writePage) throw new Error("The case wrote before qa.authorizeWrite named its page");
          return { origin: writePage.page.url(), gardenAddress: writePage.gardenAddress };
        },
        publicRpcUrl(profile.chainId)
      );
    }
    // Only the installed App's own main frame can request its Openfort login.
    const installedApps = new WeakSet<Page>();
    let siweAccount = identity === "visitor" ? undefined : qaKeys[identity];
    // The sign-in messages it signed, for a write case's receipt beside its other signatures.
    const signedIn: string[] = [];
    const receiptName = `${caseId.toLowerCase()}-${profile.machine}-${startedAt.toISOString().replace(/[:.]/g, "-")}`;
    let browser: QaBrowser;
    const brave = webMcpBrave
      ? process.env.GREEN_GOODS_BRAVE_BIN?.trim() ||
        "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"
      : undefined;
    if (brave && !existsSync(brave)) blocked("this case needs a Brave installation with WebMCP");
    try {
      browser = await launchQaBrowser(process.env, brave);
    } catch (error) {
      // A case whose browser cannot start still leaves a receipt, so a setup failure is evidence too.
      writeReceipt(profile.evidenceDir, receiptName, {
        kind: caseId,
        at: startedAt.toISOString(),
        machine: profile.machine,
        environment,
        identity,
        sessionType: observeSessionType(),
        verdict: "blocked",
        blockedReason: "the QA browser could not start",
        failure: error instanceof Error ? error.message.split("\n")[0] : String(error),
      });
      throw error;
    }
    try {
      await refusePasskeyCreation(browser.context, (what) => writes.push(`refused ${what}`));
      if (switchableWallet && (writeCase || !address))
        throw new Error("Only a read case signed in with a wallet switches accounts");
      if (address && profile.chainId) {
        await installQaWallet(
          browser.context,
          address,
          profile.chainId,
          (method) => writes.push(`wallet refused ${method}`),
          signer,
          siweAccount
            ? {
                account: () => siweAccount,
                joinPage: () => writePage?.page,
                sites: async (mainPage) => [
                  {
                    domain: new URL(profile.hubOrigin).host,
                    origin: new URL(profile.hubOrigin).origin,
                  },
                  ...(mainPage && installedApps.has(mainPage)
                    ? [{ domain: new URL(profile.appOrigin).host, origin: profile.appOrigin }]
                    : []),
                  ...(signer ? await signer.approvedSignInSites() : []),
                ],
                onSigned: (site) => signedIn.push(`sign-in ${site.domain}`),
              }
            : undefined,
          walletListing,
          switchableWallet ? () => getAddress(selectedAddress ?? address) : undefined
        );
      }
      await browser.context.route("**/*", async (route) => {
        const request = route.request();
        if (KEPT_LOCAL.test(request.url())) {
          keptLocal++;
          return route.fulfill({ status: 204, body: "" });
        }
        // A passkey case's bundler requests that carry a UserOperation are the gate's to answer.
        if (
          gate &&
          PASSKEY_BUNDLER.test(request.url()) &&
          (await gate.route(route, {
            refused: (why) => writes.push(why),
            allowed: (why) => allowedWrites.push(why),
          }))
        )
          return;
        const reason = writeReason({
          method: request.method(),
          url: request.url(),
          postData: request.postData(),
        });
        if (
          reason &&
          (signer?.isAuthorized || gate?.isAuthorized) &&
          allowed.some((pattern) => pattern.test(request.url()))
        ) {
          allowedWrites.push(reason);
          return route.continue();
        }
        if (isMemberEmailRead({ method: request.method(), url: request.url() })) {
          return route.fulfill({ json: { ok: true, emails: {} } });
        }
        if (reason && siweAccount && isSignInRequest(request.method(), request.url())) {
          signInRequests.push(new URL(request.url()).pathname);
          return route.continue();
        }
        if (reason) {
          writes.push(reason);
          return route.abort("blockedbyclient");
        }
        return route.continue();
      });
      // GREEN_GOODS_QA_INJECT=1 runs a read case against the state its scenario describes (see
      // qa-scenarios.ts); without it every case reads the deployed indexer as it is.
      const scenario = process.env.GREEN_GOODS_QA_INJECT === "1" ? SCENARIOS[caseId] : undefined;
      if (scenario && !writeCase) {
        if (!profile.chainId || !profile.gardenAddress)
          throw new Error("Injected state needs the profile's chainId and gardenAddress");
        injection = await installInjection(
          browser.context,
          scenario,
          {
            chainId: profile.chainId,
            garden: profile.gardenAddress,
            signers: {
              steward: identityAddress("steward"),
              gardener: identityAddress("gardener"),
              evaluator: identityAddress("evaluator"),
            },
          },
          HANDLERS
        );
      } else if (process.env.GREEN_GOODS_QA_INJECT === "1" && !writeCase) {
        testInfo.annotations.push({
          type: "injected state",
          description: "no scenario for this case, so it read the deployed indexer as it is",
        });
      }
      // The website and the Hub are desktop surfaces in the catalog; the installed App keeps the phone-sized window
      // the QA browser opens.
      const tab = async (origin: string, path = "/") => {
        const page = await browser.context.newPage();
        await page.setViewportSize(DESKTOP);
        await page.goto(new URL(path, origin).toString());
        return page;
      };
      const qa: QaCase = {
        browser,
        identity,
        writes,
        canSignInWithOpenfort: Boolean(siweAccount),
        openApp: async () => {
          const app = await browser.openInstalledApp(profile.appOrigin);
          installedApps.add(app);
          return app;
        },
        openSite: (path) => tab(profile.appOrigin, path),
        openHub: (path) => tab(profile.hubOrigin, path),
        broadcasts: signer?.sent ?? gate?.sent ?? [],
        cancelledJoinProofs: () => signer?.cancelledJoinProofs ?? 0,
        confirmBroadcasts: async () => {
          if (gate) return gate.confirm();
          if (!signer) throw new Error("Only a write case broadcasts");
          await signer.confirm();
        },
        acceptsUploadTerms: () => signer?.acceptsUploadTerms ?? gate?.acceptsUploadTerms ?? false,
        setBundlerDown: (down) => {
          if (!gate) throw new Error("Only a passkey write case holds the bundler down");
          gate.setBundlerDown(down);
        },
        bundlerOutages: () => gate?.outages ?? 0,
        switchWallet: async (next) => {
          if (!switchableWallet)
            throw new Error(
              "Only a case with test.use({ switchableWallet: true }) switches accounts"
            );
          const nextAddress = identityAddress(next);
          if (!nextAddress)
            throw new Error(`The private QA settings name no ${next} address (signers.${next})`);
          const nextAccount = qaKeys[next];
          if (!siweAccount || !nextAccount || nextAccount.address !== getAddress(nextAddress)) {
            throw new Error(`Switching wallets requires the matching QA sign-in key for ${next}`);
          }
          siweAccount = nextAccount;
          selectedAddress = nextAddress;
          walletSwitches.push(next);
          await switchAccount(browser.context, getAddress(nextAddress));
        },
        authorizeWrite: async (page, gardenAddress, scope) => {
          if (gate) {
            if (scope.calldata?.length || scope.joinProof || scope.profileAvatar?.length)
              throw new Error("A passkey case checks its calls with acceptsCall alone");
            writePage = { page, gardenAddress };
            const account = await page.evaluate(
              (key) => localStorage.getItem(key),
              SMART_ACCOUNT_KEY
            );
            try {
              await gate.authorize(scope.contracts, account, scope.acceptsCall);
            } catch (error) {
              if (error instanceof GuardRefusal && ["not-approved", "expired"].includes(error.code))
                blocked(`the write approval does not cover this run (${error.code})`);
              throw error;
            }
            allowed = scope.requests;
            return;
          }
          if (!signer) throw new Error("Only a case with test.use({ writes: true }) may write");
          writePage = { page, gardenAddress };
          try {
            await signer.authorize(
              scope.contracts,
              scope.calldata,
              scope.acceptsCall,
              scope.joinProof,
              scope.profileAvatar
            );
          } catch (error) {
            // An approval that is missing this case or has run out is a precondition, not a product failure.
            if (
              error instanceof GuardRefusal &&
              (["not-approved", "expired"].includes(error.code) ||
                (withdrawal && ["duplicate", "over-limit"].includes(error.code)))
            ) {
              blocked(`the write approval does not cover this run (${error.code})`);
            }
            throw error;
          }
          allowed = withdrawal ? [] : scope.requests;
        },
      };
      await provide(qa);
    } finally {
      // Close first, so nothing more is requested; then the receipt and the write check read the same final list.
      await browser.close().catch(() => undefined);
      if (walletSwitches.length) {
        testInfo.annotations.push({
          type: "wallet accounts",
          description: [identity, ...walletSwitches].join(" → "),
        });
      }
      if (signInRequests.length) {
        testInfo.annotations.push({
          type: "Hub sign-in requests",
          description: signInRequests.join(", "),
        });
      }
      if (injection) {
        testInfo.annotations.push({
          type: "injected state",
          description: injection.error
            ? `scenario failed: ${injection.error}`
            : `${injection.summary ?? "scenario not reached"}${injection.device ? `; on this device: ${injection.device}` : ""} (${injection.pageAnswers} answers to the page, ${injection.queries} in all${injection.deviceRows ? `, ${injection.deviceRows} rows written to the device` : ""})`,
        });
      }
      const refused = [...writes];
      const blockedNote = testInfo.annotations.find((a) => a.type === "blocked")?.description;
      // A pass with injected state needs the page itself to have read the changed records, or rows
      // written to the device, which the case then saw the page show.
      const unproven =
        injection !== undefined &&
        !blockedNote &&
        testInfo.status === "passed" &&
        injection.pageAnswers === 0 &&
        injection.deviceRows === 0;
      const verdict =
        refused.length || injection?.error || unproven
          ? "fail"
          : blockedNote
            ? "blocked"
            : testInfo.status === "passed"
              ? "pass"
              : "fail";
      const writeSafety = takeWriteSafety();
      try {
        writeReceipt(profile.evidenceDir, receiptName, {
          kind: caseId,
          at: startedAt.toISOString(),
          machine: profile.machine,
          environment,
          identity,
          sessionType: observeSessionType(),
          browserChannel: "playwright-chromium",
          browserApp: browser.label,
          wallet: address ? QA_WALLET_NAME : gate ? "QA passkey" : "none",
          url: profile.appOrigin,
          deployedBuild: await readDeployedRelease(profile.appOrigin),
          analyticsKeptLocal: keptLocal,
          refusedWrites: refused,
          ...(injection ? { injectedState: injection } : {}),
          ...(process.env.GREEN_GOODS_QA_JOB ? { job: process.env.GREEN_GOODS_QA_JOB } : {}),
          ...(writeSafety ? { writeSafety } : {}),
          ...(writeCase
            ? {
                allowedWrites,
                broadcasts: signer?.sent ?? gate?.sent ?? [],
                ...(gate ? { landed: gate.landed, bundlerOutages: gate.outages } : {}),
                cancelledJoinProofs: () => signer?.cancelledJoinProofs ?? 0,
                signatures: [...signedIn, ...(signer?.signed ?? [])],
                approvalId: signer?.approvalId ?? gate?.approvalId,
              }
            : {}),
          verdict,
          blockedReason: refused.length ? undefined : blockedNote,
          failure: refused.length
            ? `requests refused as writes: ${refused.join("; ")}`
            : unproven
              ? "the page received no injected state"
              : testInfo.error?.message?.split("\n")[0],
        });
      } finally {
        expect(refused, "no request would have written").toEqual([]);
        // A run that could not apply its scenario, or answered a query with an error, proves nothing.
        expect(injection?.error, "the injected state applied to every query").toBeUndefined();
        expect(unproven, "the page received injected state").toBe(false);
      }
    }
  },
});

/**
 * Starts the wallet sign-in, and picks the QA wallet if a wallet list opens. Newer builds keep the
 * wallet button behind Other Ways to Sign In, so that opens first when the button is not shown.
 */
async function signInWithWallet(page: Page, button: Locator): Promise<void> {
  const otherWays = page.getByRole("button", { name: /^other ways to sign in$/i });
  await expect(button.or(otherWays).first(), "the sign-in button").toBeVisible({ timeout: 45_000 });
  if (!(await button.first().isVisible())) await otherWays.click();
  await button.first().click();
  await chooseAnnouncedWallet(page);
}

/**
 * Beta asks for the Terms of Use before a first upload ("Before You Share"), in the App and the Hub.
 * A read-only case skips it, never accepts it.
 */
export async function skipTermsNotice(page: Page): Promise<void> {
  const notice = page.getByRole("dialog").filter({ hasText: "Before You Share" });
  if (await notice.isVisible().catch(() => false)) {
    // skipTermsWhenAsked may answer the notice first, so a button that has gone is not a failure;
    // a notice that stays is.
    await notice
      .getByRole("button", { name: /skip|not now|later|close/i })
      .first()
      .click({ timeout: 5_000 })
      .catch(() => undefined);
    await expect(notice, "the Terms of Use notice was skipped").toBeHidden();
  }
}

const skippingTerms = new WeakSet<Page>();

/**
 * The App can ask for the Terms of Use a few seconds after sign-in, as a sheet that hides the rest of
 * the page until it is answered. From now on, whenever that browsing notice ("Skip for Now") covers
 * the page before an action, it is skipped, never accepted. The notice at upload offers Cancel, not
 * Skip for Now, so a write case's own terms step is untouched.
 */
export async function skipTermsWhenAsked(page: Page): Promise<void> {
  if (skippingTerms.has(page)) return;
  skippingTerms.add(page);
  const skip = page.getByRole("button", { name: /^skip for now$/i });
  const notice = page
    .getByRole("dialog")
    .filter({ hasText: "Before You Share" })
    .filter({ has: skip });
  await page.addLocatorHandler(notice, async () => {
    await notice.getByRole("button", { name: /^skip for now$/i }).click();
  });
}

/** Signs in to the App with the QA wallet and waits for its signed-in navigation. */
export async function signInApp(app: Page): Promise<void> {
  // The notice can come after everything below has settled, so it is skipped from here on.
  await skipTermsWhenAsked(app);
  await signInWithWallet(app, app.getByRole("button", { name: /sign in with a wallet/i }));
  await expect(app.getByTestId("authenticated-nav"), "the App signed in").toBeVisible({
    timeout: 30_000,
  });
  await app.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
  await skipTermsNotice(app);
}

/**
 * An account in more than one garden is asked which one Home opens in before it shows any launcher.
 * A fresh browser remembers none, so a case that starts from Home picks the QA garden here.
 */
export async function chooseQaGardenWhenAsked(app: Page): Promise<void> {
  const launcher = app.getByTestId("work-dashboard-button");
  const choose = app.getByRole("heading", { level: 1, name: "Choose a Garden" });
  await expect(launcher.or(choose).first(), "Home settles").toBeVisible({ timeout: 45_000 });
  if (!(await choose.isVisible())) return;
  if (!profile.gardenName) blocked("Needs the named QA garden to choose it.");
  await app
    .getByRole("region", { name: "Your Gardens" })
    .getByRole("button")
    .filter({ has: app.getByText(profile.gardenName, { exact: true }) })
    .click();
  await expect(launcher, "choosing a garden opens Home").toBeVisible({ timeout: 45_000 });
}

/** The row that starts Work with no promise, which leads to the garden's actions. */
export function logWorkOnItsOwn(app: Page): Locator {
  return app.getByRole("button", { name: /^Log Work on Its Own\b/ });
}

/**
 * Submit Work first asks a member with promises in progress which promise the Work is for. A case
 * about Work on its own takes that row to reach the actions; a member with no promise is there already.
 */
export async function openWorkActions(app: Page): Promise<void> {
  const onItsOwn = logWorkOnItsOwn(app);
  const actions = app
    .getByRole("option")
    .first()
    .or(app.getByText("No active actions at this time.", { exact: true }));
  await expect(actions.or(onItsOwn).first(), "Start settles").toBeVisible({ timeout: 45_000 });
  if (await onItsOwn.isVisible()) await onItsOwn.click();
  await expect(actions, "the garden's actions").toBeVisible({ timeout: 45_000 });
}

/**
 * Reown's wallet modal, which the App and the Hub open for a wallet sign-in. Reown writes its title
 * with two spaces ("Connect  Wallet"), and a text pattern sees both.
 */
export function walletModal(page: Page): Locator {
  return page.getByRole("alertdialog").filter({ hasText: /connect\s+wallet/i });
}

/** Picks the announced QA wallet in Reown's modal, on the App and the Hub alike. */
async function chooseAnnouncedWallet(page: Page): Promise<void> {
  const tiles = walletModal(page).getByRole("button", {
    name: /walletconnect|rabby|metamask|rainbow|coinbase/i,
  });
  const qaWallet = walletModal(page).getByRole("button", { name: QA_WALLET_NAME });
  await expect(qaWallet.or(tiles).first(), "the wallet modal").toBeVisible({ timeout: 30_000 });
  // The modal draws its own list before it matches an announced wallet, so give the QA wallet its own wait.
  const listed = await qaWallet
    .waitFor({ state: "visible", timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  if (!listed) {
    const offered = (await tiles.allInnerTexts()).map((text) => text.trim()).filter(Boolean);
    throw new Error(
      `The wallet modal does not offer the browser's wallet (${QA_WALLET_NAME}, announced over EIP-6963); it offers ${offered.join(", ")}`
    );
  }
  await qaWallet.click();
}

/** Signs in to the Hub with the QA wallet and waits until it no longer asks to connect. */
export async function connectHubWallet(hub: Page): Promise<void> {
  // The sign-in shell by its test id (any locale), or its English heading on older builds.
  const connect = hub
    .getByTestId(/^(connect-shell|admin-sign-in-shell)$/)
    .or(hub.getByText("Connect to continue"))
    .first();
  await expect(connect, "the Hub asks to connect before sign-in").toBeVisible({ timeout: 45_000 });
  const walletButton = hub.getByRole("button", { name: /connect wallet|sign in with a wallet/i });
  await signInWithWallet(hub, walletButton);
  await expect(connect, "the Hub signed in").toBeHidden({ timeout: 30_000 });
}

export async function signInHub(hub: Page): Promise<void> {
  await connectHubWallet(hub);
  // A positive signed-in state: the canvas sheet renders only for a signed-in account.
  await expect(hub.getByTestId("main-sheet"), "the Hub shows its signed-in canvas").toBeVisible({
    timeout: 45_000,
  });
}
