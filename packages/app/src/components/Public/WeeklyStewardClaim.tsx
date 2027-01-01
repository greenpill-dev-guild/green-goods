import { StewardSurvey, type SurveyAnswers, type ClaimStage } from "./StewardSurvey";
import type { useCampaignCookieJarWithdraw } from "@green-goods/shared/hooks/cookie-jar/useCampaignCookieJar";
import { PUBLIC_AGENT_ROUTES } from "@green-goods/shared/public-contracts/routes";
import {
  WEEKLY_STEWARD_PILOT,
  parseStewardReflection,
  reflectionPurpose,
  type StewardReflection,
} from "@green-goods/shared/public-contracts/steward-pilot";
import type { CampaignCookieJar } from "@green-goods/shared/types/cookie-jar";
import { getCampaignCookieJarPayoutAsset } from "@green-goods/shared/utils/cookie-jar-campaign";
import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { stewardClaimStorage, type SurveyDraft, type ClaimRecovery } from "./stewardClaimStorage";
import { useIntl } from "react-intl";
import type { Address } from "@green-goods/shared/types/domain";
import { logger } from "@green-goods/shared/modules/app/logger";
import { trackError } from "@green-goods/shared/modules/app/error-categories";
import { type Hash, bytesToHex, isAddressEqual, isHash, parseUnits } from "viem";
import { isExplicitWalletRejection } from "@green-goods/shared/utils/errors/tx-error-classifier";
import { StewardTransfer } from "./StewardTransfer";

function reportClaimError(operation: string, error: unknown) {
  // Never send the original exception. RPC errors may echo private request fields.
  const source = "WeeklyStewardClaim." + operation;
  const failure = new Error("Weekly claim " + operation + " failed");
  if (error instanceof Error || error instanceof DOMException) failure.name = error.name;
  logger.error(failure.message, { source, errorType: failure.name });
  trackError(failure, { source, recoverable: true });
}

const baseUrl =
  import.meta.env.VITE_API_BASE_URL?.trim() ||
  (import.meta.env.DEV ? "http://127.0.0.1:3005" : "https://agent.greengoods.app");
const endpoint = baseUrl.replace(/\/$/, "") + PUBLIC_AGENT_ROUTES.stewardReflection;
type Submission = {
  reflection: StewardReflection;
  txHash: Hash;
  account: Address;
  jar: Address;
  file?: File;
};

function submissionBody({ file, ...payload }: Submission): Pick<RequestInit, "body" | "headers"> {
  const json = JSON.stringify(payload);
  if (!file) return { headers: { "Content-Type": "application/json" }, body: json };
  const form = new FormData();
  form.set("submission", json);
  form.set("audio", file, "voice");
  return { body: form };
}

export function WeeklyStewardClaim({
  jar,
  account,
  chainId,
  claim,
  claimError,
  disabled,
}: {
  jar: Pick<
    CampaignCookieJar,
    | "assetAddress"
    | "fixedAmount"
    | "withdrawalType"
    | "oneTimeWithdrawal"
    | "withdrawalInterval"
    | "isEligible"
    | "canClaimNow"
    | "jarAddress"
  >;
  account: Address;
  chainId: number;
  claim: Pick<ReturnType<typeof useCampaignCookieJarWithdraw>, "mutate" | "isPending"> &
    Partial<Pick<ReturnType<typeof useCampaignCookieJarWithdraw>, "reconcile">>;
  claimError?: string;
  disabled: boolean;
}) {
  const { formatMessage: t } = useIntl();
  const check = useRef<AbortController | null>(null);
  useEffect(() => () => check.current?.abort(), []);
  const [stage, setStage] = useState<ClaimStage>("draft");
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<ClaimRecovery | null>(null);
  const [draft, setDraft] = useState<SurveyDraft | null>();
  const [storageError, setStorageError] = useState(false);
  const [releaseError, setReleaseError] = useState(false);
  const [releasing, setReleasing] = useState(false);
  // An immediately stale "can claim" after success is not a new weekly window.
  const sawCooldown = useRef(false);
  useEffect(() => {
    if (stage !== "saved") sawCooldown.current = false;
    else if (!jar.canClaimNow) sawCooldown.current = true;
    else if (sawCooldown.current && !open) setStage("draft");
  }, [stage, jar.canClaimNow, open]);
  const storage = useMemo(
    () => stewardClaimStorage(chainId, jar.jarAddress, account),
    [chainId, jar.jarAddress, account]
  );
  const persistDraft = useCallback(
    (value: SurveyDraft) => {
      void storage.draft(value).catch((error) => {
        reportClaimError("draft", error);
        setStorageError(true);
      });
    },
    [storage]
  );
  useEffect(() => {
    let active = true;
    Promise.all([storage.readDraft(), storage.readPayment()])
      .then(([saved, previous]) => {
        if (!active) return;
        setDraft(saved);
        if (previous) {
          setPending(previous);
          setStage(
            previous.payment && previous.payment.confirmation !== "pending" ? "retry" : "pending"
          );
        }
      })
      .catch((error) => {
        reportClaimError("restore", error);
        if (active) setStorageError(true);
      });
    return () => {
      active = false;
    };
  }, [storage]);
  const usdc = getCampaignCookieJarPayoutAsset(chainId, "usdc");
  const pilot = WEEKLY_STEWARD_PILOT;
  if (
    chainId !== pilot.chainId ||
    !usdc?.address ||
    !isAddressEqual(jar.assetAddress, usdc.address) ||
    jar.fixedAmount !== parseUnits(pilot.amount, usdc.decimals) ||
    jar.withdrawalType !== "fixed" ||
    jar.oneTimeWithdrawal ||
    jar.withdrawalInterval !== pilot.interval
  )
    return <p role="alert">{t({ id: "public.cookies.unavailable" })}</p>;
  if (!jar.isEligible && !pending) return null;
  if (storageError) return <p role="alert">{t({ id: "public.cookies.storageError" })}</p>;
  if (draft === undefined) return null;

  async function save(submission: Submission) {
    setStage("saving");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        ...submissionBody(submission),
        signal: AbortSignal.timeout(25000),
      });
      if (!response.ok || (await response.json()).ok !== true) throw new Error();
      await storage.clear(submission.reflection.nonce, true);
      setPending(null);
      setDraft(null);
      setStage("saved");
    } catch (error) {
      reportClaimError("save", error);
      setStage("retry");
    }
  }

  async function refreshReservation() {
    const latest = await storage.readPayment();
    setPending(latest);
    setStage(latest ? "pending" : "draft");
  }

  async function recover(manualHash?: string) {
    if (!pending || stage === "saving" || releasing) return;
    setReleaseError(false);
    setStage("saving");
    try {
      const { payment, file, reflection } = pending;
      if (manualHash && isHash(manualHash)) {
        await save({ reflection, file, account, jar: jar.jarAddress, txHash: manualHash });
        return;
      }
      if (!payment) {
        await refreshReservation();
        return;
      }
      const outcome =
        payment.confirmation === "pending"
          ? await claim.reconcile?.(payment)
          : { status: "confirmed" as const, transactionHash: payment.hash };
      if (outcome?.status === "reverted") {
        await storage.clear(reflection.nonce, false);
        setPending(null);
        setStage("draft");
        return;
      }
      if (outcome?.status !== "confirmed") {
        setStage("pending");
        return;
      }
      // A replacement or Safe execution may have a different hash. A failed
      // upload must retry that receipt, even after a reload.
      if (payment.confirmation === "pending") {
        const confirmed = {
          reflection,
          file,
          payment: { hash: outcome.transactionHash, sponsored: payment.sponsored },
        };
        await storage.checkpoint(confirmed);
        setPending(confirmed);
      }
      await save({
        reflection,
        file,
        account,
        jar: jar.jarAddress,
        txHash: outcome.transactionHash,
      });
    } catch (error) {
      reportClaimError("recover", error);
      setStage("pending");
    }
  }

  const busy = claim.isPending || stage === "checking" || releasing;

  async function returnToDraft() {
    if (!pending || pending.payment || !jar.canClaimNow || busy) return;
    setReleasing(true);
    setReleaseError(false);
    try {
      // A second tab may already have released this nonce or recorded a payment.
      // Read the committed result in either case. A failed read keeps the UI pending.
      await storage.releaseUnpaid(pending.reflection.nonce);
      await refreshReservation();
    } catch (error) {
      reportClaimError("release", error);
      setReleaseError(true);
    } finally {
      setReleasing(false);
    }
  }
  async function submit(answers: SurveyAnswers, file?: File) {
    if (busy || disabled || check.current || pending) return;
    const controller = new AbortController();
    check.current = controller;
    setStage("checking");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ check: true, jar: jar.jarAddress }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      });
      if (!response.ok || (await response.json()).ready !== true) throw new Error();
      if (controller.signal.aborted) return;
      const nonce = bytesToHex(crypto.getRandomValues(new Uint8Array(16))).slice(2);
      const reflection = parseStewardReflection({ nonce, ...answers });
      if (!reflection) throw new Error();
      const purpose = reflectionPurpose(reflection, jar.jarAddress, account);
      let checkpoint: ClaimRecovery = { reflection, file, payment: null };
      await storage.checkpoint(checkpoint);
      if (controller.signal.aborted) {
        await storage.clear(nonce, false);
        return;
      }
      setStage("draft");
      let walletRequested = false;
      claim.mutate(
        {
          jarAddress: jar.jarAddress,
          amount: jar.fixedAmount,
          purpose,
          onWalletRequest: () => {
            walletRequested = true;
          },
          checkpoint: async (payment) => {
            walletRequested = false;
            checkpoint = { ...checkpoint, payment };
            if (payment) await storage.checkpoint(checkpoint);
            else await storage.clear(nonce, false);
          },
        },
        {
          onError: async (error) => {
            // A wallet can broadcast before returning a hash. Keep the nonce
            // for receipt recovery unless the person rejected the prompt.
            if (checkpoint.payment || (walletRequested && !isExplicitWalletRejection(error))) {
              setPending(checkpoint);
              setStage("pending");
            } else {
              await storage.clear(nonce, false).catch((error) => {
                reportClaimError("clear", error);
                setStorageError(true);
              });
            }
          },
          onSuccess: (txHash) => {
            const submission = { reflection, file, account, jar: jar.jarAddress, txHash };
            setPending({ ...checkpoint, payment: { hash: txHash, sponsored: false } });
            void save(submission);
          },
        }
      );
    } catch (error) {
      if (!controller.signal.aborted) {
        reportClaimError("prepare", error);
        setStage("unavailable");
      }
    } finally {
      check.current = null;
    }
  }

  return (
    <div className="grid gap-3 type-body ph-no-capture">
      {stage === "saved" && !open ? (
        <p role="status">{t({ id: "public.cookies.saved" })}</p>
      ) : (
        (jar.canClaimNow || open || pending) && (
          <StewardSurvey
            missingReference={Boolean(pending && !pending.payment)}
            releaseError={releaseError}
            onUnsent={returnToDraft}
            initial={draft}
            onDraft={persistDraft}
            open={open}
            onOpenChange={setOpen}
            stage={stage}
            busy={busy || stage === "saving"}
            disabled={disabled}
            claimError={claimError}
            onRetry={recover}
            onClaim={submit}
          />
        )
      )}
      <StewardTransfer account={account} reconcile={claim.reconcile} />
    </div>
  );
}
