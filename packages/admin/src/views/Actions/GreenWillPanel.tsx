import { EmptyState } from "@green-goods/shared/components/ListPrimitives";
import { DEFAULT_CHAIN_ID } from "@green-goods/shared/config/default-chain";
import { useEnsName } from "@green-goods/shared/hooks/blockchain/useEnsName";
import { useGreenWillBadgeDefinitions } from "@green-goods/shared/hooks/greenwill/useGreenWillBadgeDefinitions";
import { useGreenWillBadges } from "@green-goods/shared/hooks/greenwill/useGreenWillBadges";
import { useGreenWillRecentGrants } from "@green-goods/shared/hooks/greenwill/useGreenWillRecentGrants";
import type { Address } from "@green-goods/shared/types/domain";
import { formatDate } from "@green-goods/shared/utils/time";
import { RiAwardLine, RiErrorWarningLine, RiLoader4Line } from "@remixicon/react";
import { useState } from "react";
import { useIntl } from "react-intl";
import { isAddress } from "viem";
import { AdminCard, AdminCardTitle } from "@/components/AdminCard";
import { AdminTextField } from "@/components/AdminTextField";
import { EnsAddressText, formatEnsAddressName } from "@/components/EnsAddressText";

function badgeTitle(intl: ReturnType<typeof useIntl>, slug: string) {
  switch (slug) {
    case "genesis":
      return intl.formatMessage({
        id: "app.profile.badges.genesis.title",
        defaultMessage: "Genesis",
      });
    case "first-work":
      return intl.formatMessage({
        id: "app.profile.badges.firstWork.title",
        defaultMessage: "First Work",
      });
    case "first-support":
      return intl.formatMessage({
        id: "app.profile.badges.firstSupport.title",
        defaultMessage: "First Support",
      });
    default:
      return slug;
  }
}

export function GreenWillPanel() {
  const intl = useIntl();
  const [lookupValue, setLookupValue] = useState("");
  const lookupAddress = lookupValue.trim();
  const hasLookupInput = lookupAddress.length > 0;
  const isLookupAddressValid = hasLookupInput && isAddress(lookupAddress);
  const lookupAddressInvalid = hasLookupInput && !isLookupAddressValid;
  const lookupEnabled = isLookupAddressValid;
  const lookupEnsAddress = isLookupAddressValid ? (lookupAddress as Address) : null;
  const { data: lookupEnsName } = useEnsName(lookupEnsAddress);
  const lookupDisplayAddress = lookupEnsAddress
    ? formatEnsAddressName(lookupEnsAddress, lookupEnsName)
    : lookupAddress;

  const {
    badgeDefinitions,
    isLoading: isDefinitionsLoading,
    isError: isDefinitionsError,
  } = useGreenWillBadgeDefinitions({ chainId: DEFAULT_CHAIN_ID });
  const {
    grants,
    isLoading: isGrantsLoading,
    isError: isGrantsError,
  } = useGreenWillRecentGrants({
    chainId: DEFAULT_CHAIN_ID,
    limit: 5,
  });
  const {
    earnedBadges,
    isLoading: isLookupLoading,
    isError: isLookupError,
    error: lookupError,
  } = useGreenWillBadges(isLookupAddressValid ? lookupAddress : undefined, {
    enabled: lookupEnabled,
  });

  const lookupErrorMessage =
    lookupError && typeof lookupError === "object" && "message" in lookupError
      ? String((lookupError as { message?: unknown }).message ?? "")
      : "";

  const badgeLookupFeedback = (() => {
    if (!hasLookupInput) {
      return {
        message: intl.formatMessage({
          id: "admin.greenWill.lookupPrompt",
          defaultMessage: "Enter an address to inspect badge ownership.",
        }),
        role: "status" as const,
        tone: "sub" as const,
      };
    }

    if (lookupAddressInvalid) {
      return {
        message: intl.formatMessage({
          id: "admin.greenWill.invalidAddress",
          defaultMessage: "Enter a valid Ethereum address.",
        }),
        role: "alert" as const,
        tone: "error" as const,
      };
    }

    if (isLookupLoading) {
      return {
        message: intl.formatMessage({
          id: "admin.greenWill.lookupLoading",
          defaultMessage: "Loading badge ownership...",
        }),
        role: "status" as const,
        tone: "sub" as const,
      };
    }

    if (isLookupError) {
      return {
        message: intl.formatMessage(
          {
            id: "admin.greenWill.lookupError",
            defaultMessage:
              "Could not load badge ownership.{message, select, __none__ {} other { Technical hint: {message}}}",
          },
          { message: lookupErrorMessage || "__none__" }
        ),
        role: "alert" as const,
        tone: "error" as const,
      };
    }

    return {
      message: intl.formatMessage(
        {
          id: "admin.greenWill.lookupResult",
          defaultMessage: "{count} badge {count, plural, one {found} other {found}} for {address}",
        },
        { count: earnedBadges.length, address: lookupDisplayAddress }
      ),
      role: "status" as const,
      tone: "sub" as const,
    };
  })();

  const badgeLookupFeedbackClassName =
    badgeLookupFeedback.tone === "error"
      ? "type-body text-error-dark"
      : "type-body text-text-sub-600";

  return (
    <AdminCard variant="filled" density="compact" className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10">
          <RiAwardLine className="h-5 w-5 text-primary" />
        </div>
        <div className="min-w-0">
          <AdminCardTitle as="h2">
            {intl.formatMessage({
              id: "admin.greenWill.title",
              defaultMessage: "GreenWill",
            })}
          </AdminCardTitle>
          <p className="type-body text-text-sub-600">
            {intl.formatMessage({
              id: "admin.greenWill.description",
              defaultMessage:
                "Read-only badge registry state for Arbitrum definitions, grants, and address ownership.",
            })}
          </p>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <AdminCard variant="filled" density="compact" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="type-body font-medium text-text-strong-950">
              {intl.formatMessage({
                id: "admin.greenWill.registry",
                defaultMessage: "Registry",
              })}
            </h3>
            <span className="type-meta text-text-sub-600">
              {intl.formatMessage(
                {
                  id: "admin.greenWill.definitionCount",
                  defaultMessage: "{count} badge {count, plural, one {class} other {classes}}",
                },
                { count: badgeDefinitions.length }
              )}
            </span>
          </div>

          {isDefinitionsLoading ? (
            <EmptyState
              busy
              icon={<RiLoader4Line className="animate-spin motion-reduce:animate-none" />}
              title={intl.formatMessage({
                id: "admin.greenWill.loadingDefinitions",
                defaultMessage: "Loading badge definitions...",
              })}
            />
          ) : isDefinitionsError ? (
            <EmptyState
              tone="error"
              icon={<RiErrorWarningLine />}
              title={intl.formatMessage({
                id: "admin.greenWill.definitionsError",
                defaultMessage: "Could not load GreenWill badge definitions.",
              })}
            />
          ) : (
            <div className="space-y-3">
              {badgeDefinitions.map((definition) => (
                <div
                  key={definition.badgeId}
                  className="flex items-center justify-between gap-3 rounded-lg border border-stroke-soft-200 bg-bg-white-0 px-3 py-2"
                >
                  <div>
                    <p className="type-body font-medium text-text-strong-950">
                      {badgeTitle(intl, definition.slug)}
                    </p>
                    <p className="type-meta text-text-sub-600">{definition.slug}</p>
                  </div>
                  <div className="text-right type-meta text-text-sub-600">
                    <p>
                      {intl.formatMessage(
                        {
                          id: "admin.greenWill.holders",
                          defaultMessage: "{count} {count, plural, one {holder} other {holders}}",
                        },
                        { count: definition.holderCount }
                      )}
                    </p>
                    <p>
                      {intl.formatMessage(
                        {
                          id: "admin.greenWill.grants",
                          defaultMessage: "{count} {count, plural, one {grant} other {grants}}",
                        },
                        { count: definition.grantCount }
                      )}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </AdminCard>

        <AdminCard variant="filled" density="compact" className="flex flex-col gap-3">
          <h3 className="type-body font-medium text-text-strong-950">
            {intl.formatMessage({
              id: "admin.greenWill.recentGrants",
              defaultMessage: "Recent grants",
            })}
          </h3>

          {isGrantsLoading ? (
            <EmptyState
              busy
              icon={<RiLoader4Line className="animate-spin motion-reduce:animate-none" />}
              title={intl.formatMessage({
                id: "admin.greenWill.loadingGrants",
                defaultMessage: "Loading recent grants...",
              })}
            />
          ) : isGrantsError ? (
            <EmptyState
              tone="error"
              icon={<RiErrorWarningLine />}
              title={intl.formatMessage({
                id: "admin.greenWill.grantsError",
                defaultMessage: "Could not load GreenWill grant history.",
              })}
            />
          ) : (
            <div className="space-y-3">
              {grants.map((grant) => (
                <div
                  key={grant.id}
                  className="rounded-lg border border-stroke-soft-200 bg-bg-white-0 px-3 py-2"
                >
                  <p className="type-body font-medium text-text-strong-950">
                    <EnsAddressText address={grant.owner as Address} />
                  </p>
                  <p className="type-meta text-text-sub-600">
                    {badgeTitle(
                      intl,
                      badgeDefinitions.find((definition) => definition.badgeId === grant.badgeId)
                        ?.slug ?? "unknown"
                    )}
                    {" · "}
                    {formatDate(grant.timestamp, { locale: intl.locale })}
                  </p>
                </div>
              ))}
            </div>
          )}
        </AdminCard>
      </div>

      <AdminCard variant="filled" density="compact" className="flex flex-col gap-3">
        <h3 className="type-body font-medium text-text-strong-950">
          {intl.formatMessage({
            id: "admin.greenWill.lookup",
            defaultMessage: "Address lookup",
          })}
        </h3>

        <AdminTextField
          id="greenwill-lookup-address"
          label={intl.formatMessage({
            id: "admin.greenWill.lookupLabel",
            defaultMessage: "Lookup address",
          })}
          value={lookupValue}
          onChange={(event) => setLookupValue(event.target.value)}
          placeholder={intl.formatMessage({
            id: "admin.greenWill.lookupPlaceholder",
            defaultMessage: "0x...",
          })}
          inputProps={{
            "aria-describedby": "greenwill-lookup-feedback",
            "aria-invalid": lookupAddressInvalid || undefined,
          }}
        />

        <p
          id="greenwill-lookup-feedback"
          className={badgeLookupFeedbackClassName}
          role={badgeLookupFeedback.role}
        >
          {badgeLookupFeedback.message}
        </p>

        {lookupEnabled && !isLookupLoading && !isLookupError && earnedBadges.length > 0 ? (
          <div className="space-y-3">
            {earnedBadges.map((badge) => (
              <div
                key={badge.badgeId}
                className="rounded-lg border border-stroke-soft-200 bg-bg-white-0 px-3 py-2"
              >
                <p className="type-body font-medium text-text-strong-950">
                  {badgeTitle(intl, badge.slug)}
                </p>
                <p className="type-meta text-text-sub-600">
                  {intl.formatMessage(
                    {
                      id: "admin.greenWill.lookupIssuedAt",
                      defaultMessage: "Issued {date}",
                    },
                    {
                      date: badge.ownership
                        ? formatDate(badge.ownership.issuedAt, { locale: intl.locale })
                        : "—",
                    }
                  )}
                </p>
              </div>
            ))}
          </div>
        ) : null}
      </AdminCard>
    </AdminCard>
  );
}
