import { type MutableRefObject, useCallback, useEffect, useRef } from "react";
import type { Address } from "../../types/domain";
import { useAsyncEffect } from "../utils/useAsyncEffect";
import { readCeremony, writeCeremony } from "./ceremony-storage";
import type { CeremonyStage } from "./ceremony-stage";
import type { CeremonyAccount } from "./useCeremonyAccount";

interface AccountStepOptions {
  requestId: string;
  account: CeremonyAccount;
  stageRef: MutableRefObject<{ stage: CeremonyStage }>;
  challengeRef: MutableRefObject<string | null>;
  /** Opens the page's challenge, as Continue does. */
  start: () => Promise<void>;
  /** Signs this browser's challenge with the connected account. */
  prove: () => Promise<void>;
  clearError: () => void;
}

/**
 * The account step's choices: letting the connected account go, or connecting or creating one.
 *
 * A different account than this device last saw remounts every screen (`useIdentityChangeReset`).
 * The person had already continued in this tab, so a mark left in the tab's storage brings the
 * page back to its account step instead of its start. The mark is spent either way, so nothing
 * else ever continues by itself.
 *
 * A passkey chosen on the step signs it too: one press, where it used to take Use Passkey and then
 * Sign to Continue. A wallet still leaves Sign to Continue to the person.
 */
export function useAccountStepChoice({
  requestId,
  account,
  stageRef,
  challengeRef,
  start,
  prove,
  clearError,
}: AccountStepOptions) {
  const connectedRef = useRef(account.account);
  connectedRef.current = account.account;
  // Set when a passkey is asked for on the step, spent when it proves.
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
      // A page that already holds a session resumes that instead.
      if (!another || kept.accessId) return;
      proveOnConnectRef.current = accountChoice.prove === true;
      if (isMounted() && stageRef.current.stage === "intro") await start();
    },
    [requestId]
  );

  // The passkey just connected signs the challenge at once. Should the browser refuse a second
  // passkey prompt from the same press, the proof fails as a declined one does and the step keeps
  // its Sign to Continue, as before. Checked after every commit, not on a change of account: the
  // sign-in can reach this page in a render React drops, which records the new account without
  // running the effects that depend on it. `prove` owns its own failures and later state.
  //
  // An account new to this device remounts every screen right after the commit that brings it,
  // and this page's effects still run once before it goes. The proof waits a microtask and is
  // dropped if the page is gone by then: the remounted page reads the mark and proves instead.
  useEffect(() => {
    if (!proveOnConnectRef.current) return;
    const { stage } = stageRef.current;
    // A page that opened past the account step, recognized, has nothing left to sign there.
    if (stage !== "connect") {
      if (stage !== "intro" && stage !== "opening") proveOnConnectRef.current = false;
      return;
    }
    if (!account.account || !challengeRef.current) return;
    let current = true;
    queueMicrotask(() => {
      if (!current || !proveOnConnectRef.current) return;
      proveOnConnectRef.current = false;
      void prove();
    });
    return () => {
      current = false;
    };
  });

  // Only the account step is returned to: its challenge is still unused. Anywhere else the page
  // keeps its place, and what it shows still belongs to the account that proved it.
  const markAccountChoice = useCallback(
    (from: Address | null, proves = false) => {
      if (stageRef.current.stage !== "connect") return;
      const stored = readCeremony(requestId);
      // A choice that began by letting an account go keeps naming that account.
      const kept = from === null && stored?.accountChoice ? stored.accountChoice.from : from;
      writeCeremony(requestId, { ...stored, accountChoice: { from: kept, prove: proves } });
    },
    [requestId, stageRef]
  );

  const letGo = account.changeAccount;
  const changeAccount = useCallback(async () => {
    const from = connectedRef.current;
    const released = await letGo();
    if (released && from) markAccountChoice(from);
    clearError();
    return released;
  }, [clearError, letGo, markAccountChoice]);

  // The account about to be connected or created may be another than this device last saw,
  // which remounts the page as letting one go does.
  const choosing =
    <Args extends unknown[], Result>(act: (...args: Args) => Result, proves = false) =>
    (...args: Args): Result => {
      markAccountChoice(connectedRef.current, proves);
      proveOnConnectRef.current = proves && stageRef.current.stage === "connect";
      return act(...args);
    };

  return {
    changeAccount,
    connectPasskey: choosing(account.connectPasskey, true),
    connectWallet: choosing(account.connectWallet),
    createAccount: choosing(account.createAccount, true),
  };
}
