/**
 * The rules around the emails stewards give when they add someone to a garden by email.
 *
 * A link from an email to a garden lasts while the person holds a role there. A link whose person
 * holds no role is kept for a grace period, because the add may still be on its way to the chain,
 * and dropped after it; the email goes with its last link. The read route applies this to the
 * accounts it reads, and a periodic sweep applies it to every link.
 */

import type { Address } from "@green-goods/shared/public-contracts";
import type { MemberEmailStore } from "./db/member-emails";
import type { GardenRoleChainReader } from "./garden-roles-chain";
import { logger } from "./logger";
import {
  createEncryptedRecordCipher,
  type EncryptedRecordCipher,
  parseRecordEncryptionKey,
} from "./record-encryption";

/** How long a link may wait for its person to hold a role before it is dropped. */
const MEMBER_EMAIL_LINK_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

/** How many links one sweep step reads; each garden among them is one batched chain read. */
const SWEEP_BATCH_SIZE = 200;

/** Throws at startup when the key is not 32 bytes, as the other record keys do. */
export function createMemberEmailCipher(secret: string): EncryptedRecordCipher {
  const key = parseRecordEncryptionKey(secret, "MEMBER_EMAILS_ENCRYPTION_KEY");
  return createEncryptedRecordCipher(key, "Invalid member email ciphertext");
}

/** The latest `addedAt` a link may have and still be dropped when its person holds no role. */
export function memberEmailGraceCutoff(nowMs: number, graceMs = MEMBER_EMAIL_LINK_GRACE_MS) {
  return new Date(nowMs - graceMs).toISOString();
}

/**
 * Check every link past its grace period against the chain, garden by garden, and drop those
 * whose person holds no role. A garden whose read fails keeps its links until the next sweep.
 */
export async function sweepMemberEmailLinks(input: {
  store: MemberEmailStore;
  chain: GardenRoleChainReader;
  chainId: number;
  now: number;
  graceMs?: number;
  batchSize?: number;
}): Promise<{ checked: number; droppedLinks: number; deletedEmails: number; failed: number }> {
  const cutoff = memberEmailGraceCutoff(input.now, input.graceMs);
  const batchSize = input.batchSize ?? SWEEP_BATCH_SIZE;
  const totals = { checked: 0, droppedLinks: 0, deletedEmails: 0, failed: 0 };
  let after: { garden: Address; address: Address } | undefined;
  while (true) {
    const links = input.store.linksAddedBefore(input.chainId, cutoff, batchSize, after);
    if (links.length === 0) break;
    after = links[links.length - 1];
    const byGarden = new Map<Address, Address[]>();
    for (const link of links) {
      byGarden.set(link.garden, [...(byGarden.get(link.garden) ?? []), link.address]);
    }
    for (const [garden, addresses] of byGarden) {
      let holding: Array<boolean | null>;
      try {
        holding = await input.chain.holdingAnyRole(garden, addresses);
      } catch (error) {
        totals.failed += addresses.length;
        logger.warn(
          { errorName: error instanceof Error ? error.name : typeof error },
          "Member email sweep could not read a garden's roles"
        );
        continue;
      }
      totals.checked += addresses.length;
      const unheld = addresses.filter((_, index) => holding[index] === false);
      const dropped = input.store.dropLinks(input.chainId, garden, unheld, cutoff);
      totals.droppedLinks += dropped.links;
      totals.deletedEmails += dropped.emails;
    }
    if (links.length < batchSize) break;
  }
  return totals;
}
