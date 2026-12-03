import { describe, expect, it } from "vitest";
import { inspectCLCMemberManifest } from "../../packages/contracts/script/utils/clc-member-inputs";
import {
  memberReleaseFixture,
  memberPlannerArtifact,
  memberFixtureRevision as revision,
} from "../../packages/contracts/script/utils/clc-member.fixtures";
import {
  buildCLCReleasePlan,
  validateCLCReleasePlan,
} from "../../packages/contracts/script/utils/clc-member-release";

describe("member issuer rollout rehearsal", () => {
  it("ROLL-001 rejects a stale release plan and keeps current member terms gated on source and activation authority", () => {
    const m = memberReleaseFixture();
    const original = buildCLCReleasePlan(m, memberPlannerArtifact(), revision);
    if (original.schemaVersion !== 2) throw new Error("Expected member plan");
    const member = m.members.assets[0];
    member.priceIndex = "3000000";
    const changed = buildCLCReleasePlan(m, memberPlannerArtifact(), revision);
    if (changed.schemaVersion !== 2) throw new Error("Expected member plan");
    expect(changed.memberAssets[0].token).toBe(original.memberAssets[0].token);
    expect(changed.manifestHash).not.toBe(original.manifestHash);
    expect(() => validateCLCReleasePlan(original, m, memberPlannerArtifact(), revision)).toThrow(
      "mismatch"
    );
    expect(changed.activationMissing).toContain("members.actualMemberSigningAndReadback");
    expect(changed.activationMissing).toContain("members.explicitActivationAuthorization");
    expect(changed.activationIncluded).toBe(false);
    expect(changed.liveBroadcast).toBe(false);
    const authorityGap = `members.assets.${member.id}.sourceAuthority`;
    expect(changed.activationMissing).not.toContain(authorityGap);
    member.sourceAuthority = null;
    expect(inspectCLCMemberManifest(m).activationMissing).toContain(authorityGap);
  });
});
