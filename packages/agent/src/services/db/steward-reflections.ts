import type { Address } from "@green-goods/shared/types/domain";
import type { Database } from "bun:sqlite";
import type { StewardReflection } from "@green-goods/shared/public-contracts/steward-pilot";

export type ReflectionRecord = StewardReflection & {
  jar: Address;
  account: Address;
  txHash: string;
  claimedAt: number;
  purpose: string;
  audioBytes?: Uint8Array;
};
export function saveStewardReflection(db: Database, record: ReflectionRecord) {
  const {
    jar,
    account,
    txHash,
    claimedAt,
    purpose,
    story,
    communityNeeds,
    existingPlans,
    unexpectedChallenges,
    connecting,
    practical,
    sharing,
    progress,
  } = record;
  // Duplicate submissions of the same receipt are safe. Never replace a saved story.
  return Boolean(
    db
      .query(`INSERT INTO steward_reflections
      (jar,account,txHash,claimedAt,purpose,story,communityNeeds,existingPlans,unexpectedChallenges,progress,
       connecting,practical,sharing,audioMime,audioBytes)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(jar,account,txHash) DO UPDATE SET purpose=excluded.purpose
        WHERE steward_reflections.purpose=excluded.purpose RETURNING purpose`)
      .get(
        jar,
        account,
        txHash,
        claimedAt,
        purpose,
        story,
        communityNeeds,
        existingPlans,
        unexpectedChallenges,
        progress,
        connecting,
        practical,
        sharing,
        record.audio?.mime ?? null,
        record.audioBytes ?? null
      )
  );
}
