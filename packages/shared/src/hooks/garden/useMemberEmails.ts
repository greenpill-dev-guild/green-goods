/**
 * Members' emails in the Hub: set up the account of someone a steward adds by email, read the
 * emails a garden's stewards may see beside its members, and tell each person added by email
 * once the add has landed.
 *
 * Every call goes through the steward read grant kept from Hub sign-in (PRD-1694), so nothing
 * here asks for a signature, and the agent checks on each call that the account stewards the
 * garden. Without a grant nothing is read and adding by email asks the steward to sign in again.
 * Emails are personal data: they live in the private query namespace (never persisted, dropped at
 * sign-out) and are never logged.
 *
 * @module hooks/garden/useMemberEmails
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { isAddress } from "viem";
import { isOpenfortSignInEnabled } from "../../config/openfort";
import { gardenJoinRequestKeys } from "../../config/query-keys/garden-join-requests";
import { logger } from "../../modules/app/logger";
import type { Address as ContractAddress } from "../../public-contracts/funding-types";
import {
  MEMBER_EMAIL_READ_LIMIT,
  type MemberEmailLocale,
  type MemberEmailRole,
  normalizeMemberEmail,
} from "../../public-contracts/member-emails";
import {
  joinRequestCountGrantScope,
  usableStewardGrant,
  useJoinRequestCountGrantStore,
} from "../../stores/useJoinRequestCountGrantStore";
import type { Address } from "../../types/domain";
import { resolveEnsAddress } from "../../utils/blockchain/ens";
import { usePrimaryAddress } from "../auth/usePrimaryAddress";
import { useCurrentChain } from "../blockchain/useChainConfig";
import { useEnsAddress } from "../blockchain/useEnsAddress";
import { useGardenJoinRequestAvailabilityState } from "./useGardenJoinRequestAvailability";

// One line, so the policy scan reads it as the literal import it is.
const loadMemberEmails = () => import("../../modules/garden-join-requests/member-emails");

// Add Members offers email only while email sign-in is on, since the person signs in with it,
// and while the agent says it can add by email.
export function useMemberEmailEntryAvailable(): boolean {
  const { memberEmails } = useGardenJoinRequestAvailabilityState();
  return isOpenfortSignInEnabled() && memberEmails;
}

function useGrantSubject() {
  const chainId = useCurrentChain();
  const account = usePrimaryAddress();
  const grantScope = joinRequestCountGrantScope(chainId, account);
  const hasGrant = useJoinRequestCountGrantStore((state) =>
    Boolean(usableStewardGrant(state.stewardGrantByScope, grantScope))
  );
  return { chainId, accountKey: account ?? "none", grantScope, hasGrant };
}

/** What went wrong, for logs: a code and a name, never the email. */
function failureFields(error: unknown) {
  const { status, errorCode, reason } = (error ?? {}) as {
    status?: number;
    errorCode?: string;
    reason?: string;
  };
  return {
    status,
    errorCode,
    reason,
    errorName: error instanceof Error ? error.name : typeof error,
  };
}

interface GardenMemberEmails {
  /** Lower-cased address to email, for the members whose email this garden's stewards may see. */
  emails: Record<string, string>;
  isLoading: boolean;
  isError: boolean;
}

const NO_EMAILS: Record<string, string> = {};

/**
 * The emails the stewards of `gardenId` may see for `members`. Reads nothing without a steward
 * read grant, a garden, or members; `enabled: false` reads nothing and shows none either.
 */
export function useGardenMemberEmails(
  gardenId: string | undefined,
  members: readonly Address[],
  options: { enabled?: boolean } = {}
): GardenMemberEmails {
  const { chainId, accountKey, grantScope, hasGrant } = useGrantSubject();
  const garden = gardenId?.toLowerCase();
  const membersKey = useMemo(
    () => [...new Set(members.map((member) => member.toLowerCase()))].sort().join(","),
    [members]
  );
  const enabled = options.enabled !== false && hasGrant && Boolean(garden) && membersKey.length > 0;
  const read = useQuery({
    queryKey: gardenJoinRequestKeys.memberEmails(chainId, garden ?? "none", accountKey, membersKey),
    enabled,
    queryFn: async ({ signal }) => {
      const { MemberEmailGrantError, readMemberEmails } = await loadMemberEmails();
      const addresses = membersKey.split(",") as ContractAddress[];
      const emails: Record<string, string> = {};
      try {
        for (let start = 0; start < addresses.length; start += MEMBER_EMAIL_READ_LIMIT) {
          signal.throwIfAborted();
          Object.assign(
            emails,
            await readMemberEmails(grantScope, {
              chainId,
              garden: garden as ContractAddress,
              addresses: addresses.slice(start, start + MEMBER_EMAIL_READ_LIMIT),
            })
          );
        }
      } catch (error) {
        // No grant, one that lapsed, or no steward role now: no emails, and that answer replaces
        // any the cache holds.
        const roleRefused =
          (error as { errorCode?: unknown })?.errorCode === "garden_role_required";
        if (error instanceof MemberEmailGrantError || roleRefused) return {};
        logger.warn("Could not read members' emails", failureFields(error));
        throw error;
      }
      return emails;
    },
    staleTime: 60_000,
    retry: false,
    networkMode: "online",
  });
  // Shown only while the read may run: a steward who lost the role sees none from the cache.
  return {
    emails: enabled ? (read.data ?? NO_EMAILS) : NO_EMAILS,
    isLoading: read.isLoading,
    isError: enabled && read.isError,
  };
}

/**
 * Set up, or find, the account an email signs in with, for a steward adding someone by email to
 * `gardenId`. Throws `MemberEmailGrantError` without a usable grant, and the transport's error
 * (with its `errorCode`) when the service refuses.
 */
export function useMemberEmailAccount(gardenId: string | undefined) {
  const { chainId, accountKey, grantScope } = useGrantSubject();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (email: string) => {
      if (!gardenId) throw new Error("No garden is selected.");
      const { resolveMemberEmailAccount } = await loadMemberEmails();
      return resolveMemberEmailAccount(grantScope, {
        chainId,
        garden: gardenId.toLowerCase() as ContractAddress,
        email,
      });
    },
    onError: (error) => logger.warn("Could not set up an account by email", failureFields(error)),
  });
  const { mutateAsync, isPending, reset } = mutation;
  const resolveEmail = useCallback(
    async (email: string) => {
      const result = await mutateAsync(email);
      // The new email shows beside the member once the add lands; read it again then.
      if (gardenId) {
        void queryClient.invalidateQueries({
          queryKey: gardenJoinRequestKeys.memberEmailsForGarden(chainId, gardenId, accountKey),
        });
      }
      return result;
    },
    [accountKey, chainId, gardenId, mutateAsync, queryClient]
  );
  return { resolveEmail, isResolving: isPending, reset };
}

/**
 * Tell each person added by email that the add has landed: one notice per role and garden, which
 * the agent sends at most once. A notice that fails is logged and never blocks the add, which has
 * already landed on chain.
 */
export function useMemberEmailNotices(gardenId: string | undefined) {
  const { chainId, accountKey, grantScope } = useGrantSubject();
  const queryClient = useQueryClient();
  return useCallback(
    async (rows: readonly { address: Address; role: MemberEmailRole }[], locale: string) => {
      if (!gardenId || rows.length === 0) return;
      const { sendMemberEmailNotice } = await loadMemberEmails();
      const noticeLocale: MemberEmailLocale = locale.startsWith("es")
        ? "es"
        : locale.startsWith("pt")
          ? "pt"
          : "en";
      const results = await Promise.allSettled(
        rows.map((row) =>
          sendMemberEmailNotice(grantScope, {
            chainId,
            garden: gardenId.toLowerCase() as ContractAddress,
            address: row.address as ContractAddress,
            role: row.role,
            locale: noticeLocale,
          })
        )
      );
      for (const result of results) {
        if (result.status === "rejected") {
          logger.warn("Could not send an added-member notice", failureFields(result.reason));
        }
      }
      void queryClient.invalidateQueries({
        queryKey: gardenJoinRequestKeys.memberEmailsForGarden(chainId, gardenId, accountKey),
      });
    },
    [accountKey, chainId, gardenId, grantScope, queryClient]
  );
}

interface TypedMemberEntry {
  /** The field's text, as typed. */
  input: string;
  /** Replace the text; `checked` when it arrives whole (pasted), so a bad entry is named at once. */
  setInput: (value: string, options?: { checked?: boolean }) => void;
  /** The steward left the field: an entry that resolves to nobody can be named now. */
  markLeft: () => void;
  /** Name the entry as resolving to nobody: left or pasted, never while half-typed. */
  errorShown: boolean;
  trimmed: string;
  isHexAddress: boolean;
  /** The typed email, trimmed and lower-cased, while email entry is on; else null. */
  email: string | null;
  /** The text is a name that needs an ENS lookup. */
  isEnsName: boolean;
  resolvingEns: boolean;
  /** The email's account is being set up or looked up. */
  settingUpAccount: boolean;
  /** What the typed text is known to resolve to now, without waiting. */
  address: Address | null;
  /** An email whose account Add to List has yet to set up: a valid entry, not an error. */
  awaitingAccount: boolean;
  /** Text that resolves to nobody, once any lookup has answered. */
  unresolved: boolean;
  /** The message id for such text: it names email only while email entry is on. */
  invalidMessageId: string;
  /** What the field's status line says about the entry, by the status line's own names. */
  status: {
    typed: string;
    isHexAddress: boolean;
    resolvedAddress: Address | null;
    isEnsName: boolean;
    isResolvingEns: boolean;
    isEmail: boolean;
    isSettingUpAccount: boolean;
  };
  /** The typed text's address, or the message id that says why there is none. */
  resolve: () => Promise<{ address: Address } | { failureId: string }>;
}

/**
 * What a steward has typed into Add Members resolves to: a 0x address as typed, an ENS name by
 * lookup, or, while email entry is on, the account the email signs in to (`emailAccount`, from
 * `useMemberEmailAccount`), set up when it has none and kept while the dialog lives, so each email
 * is looked up once.
 */
export function useTypedMemberEntry(
  initialInput: string,
  {
    emailEntry,
    emailAccount,
  }: {
    emailEntry: boolean;
    emailAccount: Pick<ReturnType<typeof useMemberEmailAccount>, "resolveEmail" | "isResolving">;
  }
): TypedMemberEntry {
  const [input, setInputText] = useState(initialInput);
  const [checked, setChecked] = useState(false);
  const trimmed = input.trim();
  const isHexAddress = trimmed ? isAddress(trimmed) : false;
  const email = emailEntry ? normalizeMemberEmail(trimmed) : null;
  const [emailAccounts, setEmailAccounts] = useState<Record<string, Address>>({});
  const isEnsName = trimmed.length > 2 && !isHexAddress && !email;
  const { data: ensAddress, isFetching: resolvingEns } = useEnsAddress(isEnsName ? trimmed : null, {
    enabled: isEnsName,
  });
  let address: Address | null = null;
  if (isHexAddress) address = trimmed as Address;
  else if (email) address = emailAccounts[email] ?? null;
  else if (ensAddress && isAddress(ensAddress)) address = ensAddress as Address;

  const resolve = async (): Promise<{ address: Address } | { failureId: string }> => {
    const ensFailed = { failureId: "app.admin.roles.error.ensResolutionFailed" };
    if (!trimmed) return ensFailed;
    if (isHexAddress) return { address: trimmed as Address };
    if (email) {
      const known = emailAccounts[email];
      if (known) return { address: known };
      try {
        const account = (await emailAccount.resolveEmail(email)).address as Address;
        setEmailAccounts((current) => ({ ...current, [email]: account }));
        return { address: account };
      } catch (failure) {
        const { memberEmailFailureId } = await loadMemberEmails();
        return { failureId: memberEmailFailureId(failure) };
      }
    }
    try {
      const lookup = ensAddress ?? (await resolveEnsAddress(trimmed));
      return lookup && isAddress(lookup) ? { address: lookup as Address } : ensFailed;
    } catch (error) {
      logger.error("Failed to resolve ENS address for add-members dialog", {
        error,
        name: trimmed,
      });
      return ensFailed;
    }
  };

  const unresolved = Boolean(trimmed) && !resolvingEns && !address && !email;
  return {
    input,
    setInput: (value, options) => {
      setInputText(value);
      setChecked(options?.checked ?? false);
    },
    markLeft: () => setChecked(Boolean(trimmed)),
    errorShown: checked && unresolved,
    trimmed,
    isHexAddress,
    email,
    isEnsName,
    resolvingEns,
    settingUpAccount: emailAccount.isResolving,
    address,
    awaitingAccount: email !== null && !address,
    unresolved,
    invalidMessageId: emailEntry
      ? "admin.addMember.enterValidEntry"
      : "admin.addMember.enterValidAddress",
    status: {
      typed: trimmed,
      isHexAddress,
      resolvedAddress: address,
      isEnsName,
      isResolvingEns: resolvingEns,
      isEmail: email !== null,
      isSettingUpAccount: emailAccount.isResolving,
    },
    resolve,
  };
}
