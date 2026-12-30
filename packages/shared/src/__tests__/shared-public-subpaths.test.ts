import { COMMITMENT_EVIDENCE_VERSION } from "@green-goods/shared/commitment-pooling";
import {
  PUBLIC_PROMISE_KEPT_MIN_DISTINCT_PROVIDERS,
  PUBLIC_PROMISE_KEPT_MIN_DUE,
} from "@green-goods/shared/modules/commitment-pooling/disclosure";
import {
  campaignCopyFromMessageIds,
  enMessage,
  evmavericksPreviewCopy,
  greenpillNycPreviewCopy,
  OCTANT_VAULT_CAMPAIGN_COPY_MESSAGE_IDS,
} from "@green-goods/shared/modules/vault-crowdfunding/copy";
import { hasTransactionHash } from "@green-goods/shared/modules/vault-crowdfunding/manifest";
import { normalizeAddressLike } from "@green-goods/shared/public-contracts/core";
import { describe, expect, it } from "vitest";

describe("declared Shared consumer subpaths", () => {
  it("preserves consumer access to version and disclosure policy", () => {
    expect(COMMITMENT_EVIDENCE_VERSION).toBe(1);
    expect(PUBLIC_PROMISE_KEPT_MIN_DUE).toBe(5n);
    expect(PUBLIC_PROMISE_KEPT_MIN_DISTINCT_PROVIDERS).toBe(3n);
  });

  it("lets a declared-subpath consumer construct the existing localized campaign copy", () => {
    const ids = OCTANT_VAULT_CAMPAIGN_COPY_MESSAGE_IDS["greenpill-nyc"];
    expect(campaignCopyFromMessageIds(ids)).toEqual(greenpillNycPreviewCopy);
    expect(greenpillNycPreviewCopy.headline).toBe(enMessage(ids.headline));
    expect(evmavericksPreviewCopy).toEqual(
      campaignCopyFromMessageIds(OCTANT_VAULT_CAMPAIGN_COPY_MESSAGE_IDS.evmavericks)
    );
  });

  it("keeps public proof normalization and rejection boundaries available", () => {
    expect(normalizeAddressLike(" 0xABC ")).toBe("0xabc");
    expect(hasTransactionHash(`0x${"a".repeat(64)}`)).toBe(true);
    expect(hasTransactionHash(`0x${"a".repeat(63)}`)).toBe(false);
    expect(hasTransactionHash(undefined)).toBe(false);
  });
});
