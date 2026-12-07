import { useQuery } from "@tanstack/react-query";
import {
  readGrantActivationState,
  resumeGrantInstallation,
  useGrantInstallation,
} from "./useGrantInstallation";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AccessResponse,
  AttemptOutcome,
  ChallengeResponse,
  OperationView,
  ResourceView,
  GrantView,
} from "../../modules/agent-reporting/api-contract";
import { CeremonyClient, CeremonyError } from "../../modules/agent-reporting/ceremony-client";
import {
  EnvelopeRejectedError,
  type EnvelopeSendResult,
  sendPreparedEnvelope,
} from "../../modules/agent-reporting/ceremony-send";
import { resolveReportingDeployment } from "../../modules/agent-reporting/envelope";
import { trackError } from "../../modules/app/error-categories";
import { isCancelledTxError } from "../../utils/errors/tx-error-classifier";
import { useTransactionSender } from "../blockchain/useTransactionSender";
import { useAsyncEffect } from "../utils/useAsyncEffect";
import {
  ceremonyFailure,
  type CeremonyFailure,
  clearCeremony,
  readCeremony,
  writeCeremony,
} from "./ceremony-storage";
import {
  type AgentReportingCeremony,
  type CeremonyStage,
  ceremonyPollKey,
  issuesFor,
  PURPOSES,
  settlesUnknownOutcome,
  shouldPollCeremony,
  stageForOperation,
} from "./ceremony-stage";
import { type CommunityOffer, readCommunityOffer } from "./community-offer";
import { useCeremonyAccount } from "./useCeremonyAccount";
import { useReportingCeremonyRecords } from "./useCeremonyRecords";
import { sendGardenJoin } from "../../modules/agent-reporting/garden-join";
import type { Address } from "../../types/domain";
import { useReportingBrowser } from "./useReportingBrowser";

export type { AgentReportingCeremony } from "./ceremony-stage";

const POLL_MS = 3_000;

interface CeremonyOptions {
  client?: CeremonyClient;
  /** How often pairing and publication status are checked while waiting. */
  pollMs?: number;
}

export function useAgentReportingCeremony(
  requestId: string,
  options: CeremonyOptions = {}
): AgentReportingCeremony {
  const [client] = useState(() => options.client ?? new CeremonyClient());
  const account = useCeremonyAccount();
  const browser = useReportingBrowser();
  const sender = useTransactionSender();
  const challengeRef = useRef<string | null>(null);
  const [state, setState] = useState({
    stage: "intro" as CeremonyStage,
    purpose: null as ChallengeResponse["purpose"] | null,
    channelLabel: null as string | null,
    pairingCode: null as string | null,
    linkedAccount: null as Address | null,
    carriesOn: null as "waiting" | "ready" | null,
    communityOffer: null as CommunityOffer | null,
    joinFailure: null as "declined" | "not_sent" | null,
    joinSending: false,
    access: null as AccessResponse | null,
    resource: null as ResourceView | null,
    operation: null as OperationView | null,
    grant: null as GrantView | null,
    error: null as CeremonyFailure | null,
    awaitingSigners: false,
    // The stage the page moved from, so its records can tell a failure it saw from one it opened on.
    previousStage: null as CeremonyStage | null,
  });
  // Once the person joins or declines, the invitation is never shown on this page again.
  const joinDecidedRef = useRef(false);
  const joinInFlightRef = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const update = useCallback((next: Partial<typeof state>) => {
    // A stage counts as one the page moved from only while it held an operation or grant: the
    // loading a reload passes through holds neither, so what it lands on is not new.
    setState((current) => {
      const moved = next.stage !== undefined && next.stage !== current.stage;
      const held = current.operation || current.grant ? current.stage : null;
      return { ...current, ...next, previousStage: moved ? held : current.previousStage };
    });
  }, []);

  const fail = useCallback(
    (error: unknown) => {
      const failure = ceremonyFailure(error);
      // "Something went wrong" tells the person nothing and us nothing: keep the error itself.
      if (failure === "unknown") {
        trackError(error, {
          source: "useAgentReportingCeremony",
          userAction: stateRef.current.stage,
          recoverable: true,
        });
      }
      const terminal = failure === "expired" || failure === "not_yours";
      update({ error: failure, ...(terminal ? { stage: "unavailable" as const } : {}) });
    },
    [update]
  );

  const showResource = useCallback(
    (view: ResourceView) =>
      update({
        resource: view,
        operation: view.operation,
        stage: stageForOperation(view.operation),
      }),
    [update]
  );

  const loadResource = useCallback(
    async (access: AccessResponse) => {
      const { purpose, resourceKind, resourceId } = access.scope;
      update({ access, purpose, error: null, resource: null, operation: null, grant: null });
      if (purpose === "grant_reporting" || purpose === "grant_review") {
        try {
          const grant = await client.proposeGrant();
          return update(await readGrantActivationState(client, requestId, grant));
        } catch (error) {
          if (error instanceof CeremonyError && error.code === "unsupported_scope")
            return update({ stage: "unsupported" });
          throw error;
        }
      }
      if (!resourceId || (resourceKind !== "draft" && resourceKind !== "review")) {
        return update({ stage: "unavailable" });
      }
      update({ stage: "loading" });
      showResource(
        resourceKind === "review" ? await client.review(resourceId) : await client.draft(resourceId)
      );
    },
    [client, requestId, showResource, update]
  );

  const openAccess = useCallback(
    async (challengeId: string) => {
      const access = await client.access(challengeId);
      writeCeremony(requestId, { accessId: access.accessId });
      await loadResource(access);
    },
    [client, loadResource, requestId]
  );

  const afterChallenge = useCallback(
    async (challenge: ChallengeResponse) => {
      challengeRef.current = challenge.challengeId;
      update({
        purpose: challenge.purpose,
        channelLabel: challenge.channelLabel,
        error: null,
        carriesOn: null,
      });
      if (!PURPOSES.has(challenge.purpose)) return update({ stage: "unsupported" });
      const linkedAccount = (challenge.account as Address | undefined) ?? null;
      // The invitation is read for the account the challenge proved and settled before the link
      // step opens: the page waits for it here, so the code screen never turns into an invitation.
      const invitation = () =>
        challenge.purpose === "link_account" && linkedAccount && !joinDecidedRef.current
          ? readCommunityOffer(linkedAccount)
          : null;
      switch (challenge.state) {
        case "issued":
          return update({ stage: "connect" });
        case "proof_verified":
          return update({
            stage: "pairing",
            pairingCode: challenge.pairingCode ?? null,
            linkedAccount,
            communityOffer: await invitation(),
          });
        case "paired":
          if (challenge.purpose === "link_account") {
            // Arriving from the code screen, the invitation was settled when that screen opened.
            const settled = stateRef.current.stage === "pairing";
            return update({
              stage: "linked",
              linkedAccount,
              // Linked for a confirmed report: the page waits here to open its signing.
              carriesOn: challenge.carriesOn ?? null,
              communityOffer: settled ? stateRef.current.communityOffer : await invitation(),
            });
          }
          return openAccess(challenge.challengeId);
        default:
          return update({ stage: "unavailable", error: "expired" });
      }
    },
    [openAccess, update]
  );

  // A refreshed tab resumes its own session; nothing is requested for a link opened fresh. The page
  // shows its start until the Agent answers, so `resuming` holds until the attempt ends, however
  // it ends: every return, a fresh link's included, passes the `finally`.
  const [resuming, setResuming] = useState(() => Boolean(readCeremony(requestId)?.accessId));
  useAsyncEffect(
    async ({ isMounted }) => {
      const stored = readCeremony(requestId);
      try {
        if (!stored?.accessId) return;
        const access = await client.currentAccess();
        if (!isMounted()) return;
        if (access.accessId !== stored.accessId) return clearCeremony(requestId);
        const pending = stored.pendingReport;
        const unresolvedGrant = await resumeGrantInstallation(client, requestId, stored);
        if (unresolvedGrant) {
          if (isMounted()) update({ access, purpose: access.scope.purpose, ...unresolvedGrant });
          return;
        }
        if (pending) {
          // Same idempotency key and body: a replay is safe, a conflict means it already landed.
          await client
            .reportOutcome(pending.operationId, pending.request)
            .catch(() => undefined)
            .finally(() => writeCeremony(requestId, { accessId: stored.accessId }));
        }
        if (isMounted()) await loadResource(access);
      } catch {
        if (stored?.pendingGrant || stored?.pendingGrantActivation) {
          if (isMounted()) update({ stage: "grant_submitted", error: "outcome_unknown" });
        } else clearCeremony(requestId);
      } finally {
        if (isMounted()) setResuming(false);
      }
    },
    [client, requestId]
  );

  /**
   * The linked account's report is confirmed in the chat and ready to sign: this page opens that
   * signing in place, recognized by the proof it made, as the chat's own link would. A page that
   * can no longer carry on, its time up or the report gone, ends at "Account linked" and the chat
   * keeps its link.
   */
  const carryOn = useCallback(
    async (challengeId: string) => {
      let next: ChallengeResponse;
      try {
        const current = await client.challenge(challengeId);
        if (current.carriesOn !== "ready") {
          update({ carriesOn: current.carriesOn ?? null });
          return current.carriesOn ?? null;
        }
        next = await client.continueChallenge(challengeId);
      } catch {
        update({ carriesOn: null });
        return null;
      }
      try {
        await afterChallenge(next);
      } catch (error) {
        fail(error);
      }
      return "continued";
    },
    [afterChallenge, client, fail, update]
  );

  useQuery({
    queryKey: ceremonyPollKey(state, challengeRef.current),
    enabled: shouldPollCeremony(state),
    refetchInterval: options.pollMs ?? POLL_MS,
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      if (stateRef.current.stage === "pairing" && challengeRef.current) {
        const challenge = await client.challenge(challengeRef.current);
        if (challenge.state !== "proof_verified") await afterChallenge(challenge);
        return challenge.state;
      }
      if (stateRef.current.stage === "linked" && challengeRef.current) {
        return carryOn(challengeRef.current);
      }
      if (stateRef.current.grant) {
        const grant = await client.grant(stateRef.current.grant.grantId);
        update(await readGrantActivationState(client, requestId, grant));
        return grant.state;
      }
      const operationId = stateRef.current.operation?.operationId;
      if (!operationId) return null;
      const operation = await client.operation(operationId);
      const stage = stageForOperation(operation);
      const settled = settlesUnknownOutcome(stage);
      update({
        operation,
        stage,
        ...(settled && stateRef.current.error === "outcome_unknown" ? { error: null } : {}),
      });
      return operation.state;
    },
  });

  const start = useCallback(async () => {
    update({ stage: "opening", error: null });
    try {
      await afterChallenge(await client.openChallenge(requestId));
    } catch (error) {
      update({ stage: "intro" });
      fail(error);
    }
  }, [afterChallenge, client, fail, requestId, update]);

  // The person chose an account on the account step, by letting one go or by connecting or
  // creating one where none was, and a different account than this device last saw has signed
  // in: the app remounted for it. They had already continued in this tab, so the page opens its
  // account step again. The mark is spent either way, so nothing else ever continues by itself.
  const connectedRef = useRef(account.account);
  connectedRef.current = account.account;
  // A passkey chosen on the account step signs that step too: one press, where it used to take
  // Use Passkey and then Sign to Continue. Set when the passkey is asked for, spent when it proves.
  const proveOnConnectRef = useRef(false);
  useAsyncEffect(
    async ({ isMounted }) => {
      const stored = readCeremony(requestId);
      if (!stored?.accountChoice) return;
      const { accountChoice, ...kept } = stored;
      writeCeremony(requestId, kept);
      const connected = connectedRef.current;
      const another =
        connected !== null && connected.toLowerCase() !== accountChoice.from?.toLowerCase();
      // A page that already holds a session resumes that instead, in the effect above.
      if (!another || kept.accessId) return;
      proveOnConnectRef.current = accountChoice.prove === true;
      if (isMounted() && stateRef.current.stage === "intro") await start();
    },
    [requestId]
  );

  // Only the account step is returned to: its challenge is still unused. Anywhere else the page
  // keeps its place, and what it shows still belongs to the account that proved it.
  const markAccountChoice = useCallback(
    (from: Address | null, prove = false) => {
      if (stateRef.current.stage !== "connect") return;
      const stored = readCeremony(requestId);
      // A choice that began by letting an account go keeps naming that account.
      const kept = from === null && stored?.accountChoice ? stored.accountChoice.from : from;
      writeCeremony(requestId, { ...stored, accountChoice: { from: kept, prove } });
    },
    [requestId]
  );

  const prove = useCallback(async () => {
    const challengeId = challengeRef.current;
    if (!challengeId) return;
    // The account is chosen: a mark that no remount came for is not left for a later reload.
    const stored = readCeremony(requestId);
    if (stored?.accountChoice) writeCeremony(requestId, { ...stored, accountChoice: undefined });
    update({ stage: "proving", error: null });
    try {
      await afterChallenge(await account.prove(client, challengeId));
    } catch (error) {
      if (isCancelledTxError(error)) return update({ stage: "connect", error: "declined" });
      // A proof from another account leaves the challenge open: switch accounts and try again.
      if (error instanceof CeremonyError && error.code === "forbidden") {
        return update({ stage: "connect", error: "wrong_account" });
      }
      update({ stage: "connect" });
      fail(error);
    }
  }, [account, afterChallenge, client, fail, requestId, update]);

  // The passkey just connected signs the challenge at once. Should the browser refuse a second
  // passkey prompt from the same press, the proof fails as a declined one does and the step keeps
  // its Sign to Continue, as before. Checked after every commit, not on a change of account: the
  // sign-in can reach this page in a render React drops, which records the new account without
  // running the effects that depend on it. `prove` owns its own failures and later state.
  useEffect(() => {
    if (!proveOnConnectRef.current) return;
    const { stage } = stateRef.current;
    // A page that opened past the account step, recognized, has nothing left to sign there.
    if (stage !== "connect") {
      if (stage !== "intro" && stage !== "opening") proveOnConnectRef.current = false;
      return;
    }
    if (!account.account || !challengeRef.current) return;
    proveOnConnectRef.current = false;
    void prove();
  });

  const publish = useCallback(async () => {
    const { operation, access } = stateRef.current;
    const envelope = operation?.envelope;
    if (!operation || !envelope || !access || !sender) return;
    if (issuesFor(operation).length > 0) return update({ error: "envelope_mismatch" });
    if (account.account?.toLowerCase() !== envelope.accountAddress.toLowerCase()) {
      return update({ error: "wrong_account" });
    }
    update({ stage: "signing", error: null });
    let attemptId: string;
    try {
      const attempt = await client.reserveAttempt(operation.operationId, {
        expectedAttemptVersion: operation.attemptVersion,
        payloadDigest: envelope.payloadDigest,
        idempotencyKey: crypto.randomUUID(),
      });
      attemptId = attempt.attemptId;
    } catch (error) {
      // Another tab may already be sending this publication; show what the Agent knows.
      await loadResource(access).catch(() => undefined);
      return fail(error);
    }
    const request = (outcome: AttemptOutcome) => ({
      attemptId,
      idempotencyKey: `${attemptId}:${outcome.kind}`,
      payloadDigest: envelope.payloadDigest,
      outcome,
    });
    let result: EnvelopeSendResult;
    try {
      result = await sendPreparedEnvelope(sender, envelope, {
        deployment: resolveReportingDeployment(envelope.chainId),
        onReference: async (outcome) => {
          await client.reportOutcome(operation.operationId, request(outcome));
          return true;
        },
      });
    } catch (error) {
      // The independent check refused the envelope before the wallet was asked.
      if (!(error instanceof EnvelopeRejectedError)) throw error;
      result = {
        outcome: { kind: "preparation_failed", reason: "envelope_mismatch" },
        reported: false,
      };
    }
    if (!result.reported) {
      await client.reportOutcome(operation.operationId, request(result.outcome)).catch(() =>
        writeCeremony(requestId, {
          accessId: access.accessId,
          pendingReport: {
            operationId: operation.operationId,
            request: request(result.outcome),
          },
        })
      );
    }
    const { kind } = result.outcome;
    update({
      stage:
        kind === "rejected_before_send"
          ? "not_sent"
          : kind === "preparation_failed"
            ? "failed"
            : "submitted",
      error: kind === "uncertain" ? "outcome_unknown" : null,
      awaitingSigners: kind === "safe_proposal",
    });
  }, [account.account, client, fail, loadResource, requestId, sender, update]);

  const skipCommunity = useCallback(() => {
    joinDecidedRef.current = true;
    update({ communityOffer: null, joinFailure: null });
  }, [update]);

  const joinCommunity = useCallback(async () => {
    const { communityOffer: offer, linkedAccount } = stateRef.current;
    if (!offer || !sender || !linkedAccount || joinInFlightRef.current) return;
    // The account that joins is the one the chat links, never whichever happens to be connected.
    if (account.account?.toLowerCase() !== linkedAccount.toLowerCase()) return;
    joinInFlightRef.current = true;
    update({ joinSending: true, joinFailure: null });
    const result = await sendGardenJoin(sender, {
      garden: offer.address,
      account: linkedAccount,
      chainId: offer.chainId,
    });
    joinInFlightRef.current = false;
    if (result.kind === "not_sent") {
      update({ joinSending: false, joinFailure: result.cancelled ? "declined" : "not_sent" });
      return;
    }
    // A send that may have gone out is never offered a second time.
    joinDecidedRef.current = true;
    update({ communityOffer: null, joinSending: false, joinFailure: null });
  }, [account.account, sender, update]);

  const leave = useCallback(async () => {
    const access = stateRef.current.access;
    clearCeremony(requestId);
    if (access) await client.endAccess(access.accessId).catch(() => undefined);
    update({ stage: "intro", access: null, resource: null, operation: null, grant: null });
  }, [client, requestId, update]);

  const letGo = account.changeAccount;
  const changeAccount = useCallback(async () => {
    const from = connectedRef.current;
    const released = await letGo();
    if (released && from) markAccountChoice(from);
    update({ error: null });
    return released;
  }, [letGo, markAccountChoice, update]);

  // The account about to be connected or created may be another than this device last saw,
  // which remounts the page as letting one go does. A passkey also signs the step once it is in.
  const choosing =
    <Args extends unknown[], Result>(act: (...args: Args) => Result, prove = false) =>
    (...args: Args): Result => {
      markAccountChoice(connectedRef.current, prove);
      proveOnConnectRef.current = prove && stateRef.current.stage === "connect";
      return act(...args);
    };

  const installGrant = useGrantInstallation({
    account: account.account,
    client,
    requestId,
    sender,
    stateRef,
    update,
  });

  useReportingCeremonyRecords(state);

  return {
    ...account,
    ...browser,
    stage: state.stage,
    purpose: state.purpose,
    channelLabel: state.channelLabel,
    pairingCode: state.pairingCode,
    linkedAccount: state.linkedAccount,
    continuesToSigning: state.stage === "linked" && state.carriesOn !== null,
    communityOffer: state.communityOffer,
    joinFailure: state.joinFailure,
    joinSending: state.joinSending,
    skipCommunity,
    joinCommunity,
    sessionAccount: state.access?.account ?? null,
    resuming,
    resource: state.resource,
    operation: state.operation,
    grant: state.grant,
    issues: issuesFor(state.operation),
    error: state.error,
    changeAccount,
    connectPasskey: choosing(account.connectPasskey, true),
    connectWallet: choosing(account.connectWallet),
    createAccount: choosing(account.createAccount, true),
    start,
    prove,
    publish,
    installGrant,
    leave,
  };
}
