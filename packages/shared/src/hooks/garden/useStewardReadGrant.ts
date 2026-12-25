/**
 * useStewardReadGrant Hook
 *
 * The one signature a steward makes at Hub sign-in so the Community page lists who is asking to
 * join without a signature of its own (PRD-1694). The signature is traded for a steward read
 * grant (`useJoinRequestCountGrantStore`), which the queue and the count read with. The service
 * checks the account's role in each garden on every read, so the grant reads nothing where the
 * account is not a steward.
 *
 * With `requestOnSignIn`, the Hub's steward gate asks once per account and chain in this page's
 * life when no usable grant is kept. A steward who declines is not asked again until the page
 * loads again; the Community page offers the same signature on request.
 *
 * @module hooks/garden/useStewardReadGrant
 */

import { useCallback, useEffect } from "react";
import { useSignMessage } from "wagmi";
import {
  createAccountMessageSigner,
  resolveAccountFactoryArgs,
} from "../../modules/auth/account-message-signer";
import {
  assertSmartAccountClient,
  assertSmartAccountClientResolverActive,
} from "../../modules/auth/smartAccountClientResolver";
import { logger } from "../../modules/app/logger";
import {
  GardenJoinRequestTransportError,
  gardenJoinRequestTransport,
} from "../../modules/garden-join-requests";
import {
  buildGardenJoinStewardGrantMessage,
  type GardenJoinStewardGrantProof,
} from "../../public-contracts/join-requests";
import {
  joinRequestCountGrantScope,
  usableStewardGrant,
  useJoinRequestCountGrantStore,
} from "../../stores/useJoinRequestCountGrantStore";
import { useStewardGrantRequestStore } from "../../stores/useStewardGrantRequestStore";
import { isSmartAccountAuthMode } from "../../types/auth";
import type { Address } from "../../types/domain";
import { isCancelledTxError } from "../../utils/errors/tx-error-classifier";
import { useAuth } from "../auth/useAuth";
import { usePrimaryAddress } from "../auth/usePrimaryAddress";
import { useCurrentChain } from "../blockchain/useChainConfig";

const PROOF_LIFETIME_SECONDS = 300;

/** Scopes asked for in this page's life, so a decline or a failure is not asked again at once. */
const askedOnSignIn = new Set<string>();
/** One request per scope at a time, however many components ask. */
const inFlight = new Map<string, Promise<boolean>>();

export interface StewardReadGrant {
  /** This browser keeps a usable steward read grant for the signed-in account. */
  hasGrant: boolean;
  /** When the kept grant lapses (seconds), which also tells one grant from the next. */
  grantExpiresAt: number | undefined;
  /** A signature or the grant request is in progress, whichever component started it. */
  isRequesting: boolean;
  /** Why the last request failed, until the next one; a declined signature is no failure. */
  error: Error | null;
  /** Ask for the signature and keep the grant it earns. False if declined or refused. */
  request: () => Promise<boolean>;
}

export function useStewardReadGrant(options: { requestOnSignIn?: boolean } = {}): StewardReadGrant {
  const chainId = useCurrentChain();
  const accountAddress = usePrimaryAddress() as Address | null;
  const { authMode, walletRestore, smartAccountClient, resolveSmartAccountClient, isReady } =
    useAuth();
  const { signMessageAsync } = useSignMessage();
  const scope = joinRequestCountGrantScope(chainId, accountAddress);
  const grantExpiresAt = useJoinRequestCountGrantStore(
    (state) => usableStewardGrant(state.stewardGrantByScope, scope)?.expiresAt
  );
  const hasGrant = grantExpiresAt !== undefined;
  const isRequesting = useStewardGrantRequestStore((state) =>
    scope ? state.requestsByScope[scope]?.pending === true : false
  );
  const error = useStewardGrantRequestStore((state) =>
    scope ? (state.requestsByScope[scope]?.error ?? null) : null
  );

  const request = useCallback(async (): Promise<boolean> => {
    if (!scope || !accountAddress) return false;
    const running = inFlight.get(scope);
    if (running) return running;
    const generation = useJoinRequestCountGrantStore.getState().generation;
    const requests = useStewardGrantRequestStore.getState();
    requests.start(scope);
    const attempt = (async () => {
      let account = smartAccountClient?.account;
      if (isSmartAccountAuthMode(authMode)) {
        assertSmartAccountClientResolverActive(resolveSmartAccountClient);
        const client =
          smartAccountClient?.chain?.id === chainId
            ? smartAccountClient
            : await resolveSmartAccountClient?.(chainId);
        if (!client) throw new Error("Reconnect your passkey account before continuing.");
        assertSmartAccountClient(client, chainId, accountAddress);
        account = client.account;
      }
      const issuedAt = Math.floor(Date.now() / 1000);
      const unsigned: Omit<GardenJoinStewardGrantProof, "signature" | "factory" | "factoryData"> = {
        version: 1,
        chainId,
        origin: window.location.origin,
        accountAddress:
          accountAddress.toLowerCase() as GardenJoinStewardGrantProof["accountAddress"],
        nonce: randomNonce(),
        issuedAt,
        expiresAt: issuedAt + PROOF_LIFETIME_SECONDS,
      };
      const signer = createAccountMessageSigner({
        authMode,
        walletRestore,
        signMessage: signMessageAsync,
        account,
      });
      const signature = await signer(buildGardenJoinStewardGrantMessage(unsigned));
      const factoryArgs = isSmartAccountAuthMode(authMode)
        ? await resolveAccountFactoryArgs(account)
        : undefined;
      const grant = await gardenJoinRequestTransport.stewardGrant({
        ...unsigned,
        signature,
        ...(factoryArgs?.factory && factoryArgs.factoryData
          ? {
              factory: factoryArgs.factory as GardenJoinStewardGrantProof["accountAddress"],
              factoryData: factoryArgs.factoryData,
            }
          : {}),
      });
      const store = useJoinRequestCountGrantStore.getState();
      // Sign-out, or another account, during the signature has the last word.
      if (store.generation !== generation) {
        requests.finish(scope, null);
        return false;
      }
      store.keepStewardGrant(scope, grant);
      requests.finish(scope, null);
      return true;
    })()
      .catch((error: unknown) => {
        // A declined signature is a choice: nothing to show. Anything else is shown and logged.
        requests.finish(
          scope,
          isCancelledTxError(error)
            ? null
            : error instanceof Error
              ? error
              : new Error("Could not keep the steward read grant.")
        );
        if (!isCancelledTxError(error)) {
          logger.warn("Could not keep the steward read grant", {
            source: "useStewardReadGrant",
            status: error instanceof GardenJoinRequestTransportError ? error.status : undefined,
            errorCode:
              error instanceof GardenJoinRequestTransportError ? error.errorCode : undefined,
            errorName: error instanceof Error ? error.name : typeof error,
          });
        }
        return false;
      })
      .finally(() => inFlight.delete(scope));
    inFlight.set(scope, attempt);
    return attempt;
  }, [
    scope,
    accountAddress,
    authMode,
    walletRestore,
    smartAccountClient,
    resolveSmartAccountClient,
    chainId,
    signMessageAsync,
  ]);

  const shouldAsk = Boolean(options.requestOnSignIn && isReady && scope && !hasGrant);
  useEffect(() => {
    if (!shouldAsk || !scope || askedOnSignIn.has(scope)) return;
    askedOnSignIn.add(scope);
    void request();
  }, [shouldAsk, scope, request]);

  return { hasGrant, grantExpiresAt, isRequesting, error, request };
}

function randomNonce(): `0x${string}` {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
