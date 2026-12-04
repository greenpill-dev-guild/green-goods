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
  it("ROLL-001 rejects a revised price even when the predicted token address is unchanged", () => {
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
  });

  it("ROLL-001 binds the proposed pool inventory to the approved revision", () => {
    const manifest = memberReleaseFixture();
    const previous = buildCLCReleasePlan(manifest, memberPlannerArtifact(), revision);
    manifest.members.assets[0].poolInventory = "3000000";
    expect(() =>
      validateCLCReleasePlan(previous, manifest, memberPlannerArtifact(), revision)
    ).toThrow("mismatch");
    const current = buildCLCReleasePlan(manifest, memberPlannerArtifact(), revision);
    expect(() =>
      validateCLCReleasePlan(current, manifest, memberPlannerArtifact(), revision)
    ).not.toThrow();
  });

  it("ROLL-001 identifies the member whose source authority is missing", () => {
    const manifest = memberReleaseFixture();
    const [issuer, other] = manifest.members.assets;
    const gap = (id: string) => "members.assets." + id + ".sourceAuthority";
    expect(inspectCLCMemberManifest(manifest).activationMissing).not.toContain(gap(issuer.id));
    issuer.sourceAuthority = null;
    const result = inspectCLCMemberManifest(manifest);
    expect(result.activationMissing).toContain(gap(issuer.id));
    expect(result.activationMissing).not.toContain(gap(other.id));
  });

  it("ROLL-001 rejects a plan that declares activation without signing, readback and authorization", () => {
    const manifest = memberReleaseFixture();
    const plan = buildCLCReleasePlan(manifest, memberPlannerArtifact(), revision);
    expect(plan.activationMissing).toContain("members.actualMemberSigningAndReadback");
    expect(plan.activationMissing).toContain("members.explicitActivationAuthorization");
    expect(plan.activationIncluded).toBe(false);
    expect(plan.liveBroadcast).toBe(false);
    const premature = { ...plan, activationMissing: [], activationIncluded: true };
    expect(() =>
      validateCLCReleasePlan(premature, manifest, memberPlannerArtifact(), revision)
    ).toThrow("mismatch");
  });
});
