/**
 * The commitment view's act and band resolution.
 *
 * These are the guards for the defect class the seat axis exists to prevent:
 * an act offered to a seat that cannot perform it, and a sentence written to
 * the wrong person. Both shipped before, and neither typechecked its way out.
 */

import {
  canLinkWork,
  MAX_LINKED_WORKS_PER_COMMITMENT,
  selectCommitmentActKind,
} from "@green-goods/shared/commitment-pooling";
import { describe, expect, it } from "vitest";
import {
  canJoinTeam,
  commitmentActForKind,
  takeUpMode,
} from "../../views/Home/Garden/Commitment/commitmentActions";
import { selectStatusBand } from "../../views/Home/Garden/Commitment/statusBand";

const base = {
  derivedState: "ACTIVE" as const,
  claimMode: "OPEN" as const,
  contributorPolicy: "OPEN" as const,
  contributorsFrozen: false,
  contributorCount: 1,
};

/** The act the commitment page draws: the shared rule picks the kind, the client words it. */
const selectCommitmentAct = (input: Parameters<typeof selectCommitmentActKind>[0]) =>
  commitmentActForKind(selectCommitmentActKind(input));

describe("the act a commitment offers", () => {
  it("offers nothing at all to a reader who is not signed in", () => {
    expect(selectCommitmentAct({ commitment: base, seat: null })).toBeNull();
  });

  it("never offers a provider the confirmation of their own commitment", () => {
    const act = selectCommitmentAct({
      commitment: { ...base, derivedState: "READY_FOR_CONFIRMATION" },
      seat: "provider",
    });
    expect(act).toBeNull();
  });

  it("offers confirmation only to the confirmer, and only when it is ready", () => {
    expect(
      selectCommitmentAct({
        commitment: { ...base, derivedState: "READY_FOR_CONFIRMATION" },
        seat: "confirmer",
      })?.kind
    ).toBe("confirm");
    expect(
      selectCommitmentAct({ commitment: { ...base, derivedState: "ACTIVE" }, seat: "confirmer" })
    ).toBeNull();
  });

  it("never lets someone on the team send or confirm", () => {
    expect(
      selectCommitmentAct({
        commitment: { ...base, derivedState: "EVIDENCE_SUBMITTED" },
        seat: "contributor",
      })
    ).toBeNull();
    expect(
      selectCommitmentAct({
        commitment: { ...base, derivedState: "READY_FOR_CONFIRMATION" },
        seat: "contributor",
      })
    ).toBeNull();
  });

  it("lets the team add proof while the commitment is still moving", () => {
    for (const seat of ["provider", "contributor"] as const) {
      expect(selectCommitmentAct({ commitment: base, seat })?.kind).toBe("addProof");
    }
  });

  it("lets only the lead send it, because sending settles the team", () => {
    expect(
      selectCommitmentAct({
        commitment: { ...base, derivedState: "EVIDENCE_SUBMITTED" },
        seat: "provider",
      })?.kind
    ).toBe("sendForConfirmation");
  });

  it("offers withdrawal to whoever made it, on either direction", () => {
    expect(
      selectCommitmentAct({
        commitment: { ...base, derivedState: "OFFERED" },
        seat: "provider",
        isCreator: true,
      })
    ).toMatchObject({ kind: "withdraw", destructive: true });
    expect(
      selectCommitmentAct({
        commitment: { ...base, derivedState: "REQUESTED" },
        seat: "confirmer",
        isCreator: true,
      })
    ).toMatchObject({ kind: "withdraw", destructive: true });
  });

  it("does not offer withdrawal to a named confirmer who did not create it", () => {
    expect(
      selectCommitmentAct({
        commitment: { ...base, derivedState: "OFFERED" },
        seat: "confirmer",
        isCreator: false,
      })
    ).toBeNull();
  });

  it("asks rather than takes when the garden reviews who takes things up", () => {
    expect(
      selectCommitmentAct({
        commitment: { ...base, derivedState: "OFFERED", claimMode: "APPROVAL_GATED" },
        seat: "bystander",
        isMember: true,
        clock: { now: 1_800_000_000n, cycleEndTimes: new Map() },
      })?.kind
    ).toBe("askToTakeUp");
    expect(
      selectCommitmentAct({
        commitment: { ...base, derivedState: "OFFERED" },
        seat: "bystander",
        isMember: true,
        clock: { now: 1_800_000_000n, cycleEndTimes: new Map() },
      })?.kind
    ).toBe("takeUp");
  });

  it("offers a visitor nothing to take up, and nothing while membership is still being read", () => {
    for (const isMember of [false, undefined]) {
      expect(
        selectCommitmentAct({
          commitment: { ...base, derivedState: "OFFERED" },
          seat: "bystander",
          isMember,
        })
      ).toBeNull();
    }
  });

  it("offers nothing once a commitment has stopped moving", () => {
    for (const derivedState of ["FULFILLED", "RECONCILED", "CANCELLED", "DISPUTED"] as const) {
      for (const seat of ["provider", "confirmer", "contributor", "bystander"] as const) {
        expect(selectCommitmentAct({ commitment: { ...base, derivedState }, seat })).toBeNull();
      }
    }
  });

  it("labels making a settled commitment again by its direction, for the person who made it", () => {
    const expired = { ...base, derivedState: "EXPIRED" as const };
    expect(
      selectCommitmentAct({
        commitment: { ...expired, direction: "OFFER" },
        seat: "provider",
        isCreator: true,
      })
    ).toMatchObject({ kind: "offerAgain", labelId: "app.commitment.act.offerAgain" });
    expect(
      selectCommitmentAct({
        commitment: { ...expired, direction: "REQUEST" },
        seat: "confirmer",
        isCreator: true,
      })
    ).toMatchObject({ kind: "askAgain", labelId: "app.commitment.act.askAgain" });
    // Whoever took a request up holds the provider seat, and the words are not theirs.
    expect(
      selectCommitmentAct({ commitment: { ...expired, direction: "REQUEST" }, seat: "provider" })
    ).toBeNull();
  });

  it("withholds the act while one is already waiting to send", () => {
    expect(
      selectCommitmentAct({ commitment: base, seat: "provider", hasPendingJob: true })
    ).toBeNull();
  });

  it("keeps creator request recreation separate from a member's reviewed take-up", () => {
    const recreate = selectCommitmentAct({
      commitment: { ...base, derivedState: "EXPIRED", direction: "REQUEST" },
      seat: "confirmer",
      isCreator: true,
    });
    expect(recreate?.kind).toBe("askAgain");
    expect(takeUpMode(recreate)).toBeNull();
    const memberRequest = selectCommitmentAct({
      commitment: {
        ...base,
        derivedState: "REQUESTED",
        direction: "REQUEST",
        claimMode: "APPROVAL_GATED",
      },
      seat: "bystander",
      isMember: true,
      clock: { now: 1_800_000_000n, cycleEndTimes: new Map() },
    });
    expect(memberRequest?.kind).toBe("askToTakeUp");
    expect(takeUpMode(memberRequest)).toBe("reviewed");
  });
});

describe("reward agreement for an existing queued claim", () => {
  it("offers only agreement-blocked claims a recovery mode", () => {
    for (const queued of [
      { kind: "workLink", waitingReason: "reward-agreement-required" },
      { kind: "claim", waitingReason: "awaiting-confirmation" },
      { kind: "claim", waitingReason: "reward-paused" },
    ])
      expect(takeUpMode(null, queued, "OPEN")).toBeNull();
    expect(
      takeUpMode(
        { kind: "askAgain", labelId: "" },
        { kind: "claim", waitingReason: "reward-agreement-required" },
        "OPEN"
      )
    ).toBeNull();
  });
});

describe("garden work with evidence submitted", () => {
  it("keeps adding proof rather than offering a send the chain refuses", () => {
    // submitForConfirmation reverts WorkApprovalRequired for every
    // DomainImpact commitment; the approvals move it on their own.
    const gardenWork = {
      ...base,
      derivedState: "EVIDENCE_SUBMITTED" as const,
      commitmentType: "DOMAIN_IMPACT" as const,
    };
    expect(selectCommitmentAct({ commitment: gardenWork, seat: "provider" })?.kind).toBe(
      "addProof"
    );
    expect(selectCommitmentAct({ commitment: gardenWork, seat: "contributor" })?.kind).toBe(
      "addProof"
    );
    const service = { ...gardenWork, commitmentType: "SUPPORT_SERVICE" as const };
    expect(selectCommitmentAct({ commitment: service, seat: "provider" })?.kind).toBe(
      "sendForConfirmation"
    );
  });
});

describe("canJoinTeam", () => {
  it("invites only an unrelated reader, and only while the team is open", () => {
    expect(canJoinTeam({ commitment: base, seat: "bystander", isGardenMember: true })).toBe(true);
    expect(canJoinTeam({ commitment: base, seat: "provider", isGardenMember: true })).toBe(false);
    expect(
      canJoinTeam({
        commitment: { ...base, contributorsFrozen: true },
        seat: "bystander",
        isGardenMember: true,
      })
    ).toBe(false);
    expect(
      canJoinTeam({
        commitment: { ...base, contributorPolicy: "LEAD_MANAGED" },
        seat: "bystander",
        isGardenMember: true,
      })
    ).toBe(false);
  });

  it("does not invite anyone onto a commitment that has already ended", () => {
    expect(
      canJoinTeam({
        commitment: { ...base, derivedState: "FULFILLED" },
        seat: "bystander",
        isGardenMember: true,
      })
    ).toBe(false);
  });

  it("does not invite anyone onto a full roster", () => {
    // The contract caps every roster at forty (TooManyContributors).
    expect(
      canJoinTeam({
        commitment: { ...base, contributorCount: 40 },
        seat: "bystander",
        isGardenMember: true,
      })
    ).toBe(false);
  });

  it("does not invite someone with no role in the garden doing the work", () => {
    // An open team is open to the garden's people. The contract refuses a
    // contributor from outside it, so the button never appears for them.
    expect(canJoinTeam({ commitment: base, seat: "bystander", isGardenMember: false })).toBe(false);
  });
});

describe("canLinkWork", () => {
  const gardenWork = {
    ...base,
    commitmentType: "DOMAIN_IMPACT" as const,
  };

  it("lets the team link work while garden work is still moving", () => {
    expect(canLinkWork({ commitment: gardenWork, seat: "provider", linkedCount: 0 })).toBe(true);
    expect(
      canLinkWork({
        commitment: gardenWork,
        seat: "contributor",
        linkedCount: MAX_LINKED_WORKS_PER_COMMITMENT - 1,
      })
    ).toBe(true);
    expect(canLinkWork({ commitment: gardenWork, seat: "confirmer", linkedCount: 0 })).toBe(false);
    expect(
      canLinkWork({
        commitment: { ...gardenWork, commitmentType: "SUPPORT_SERVICE" },
        seat: "provider",
        linkedCount: 0,
      })
    ).toBe(false);
  });

  it("stops at the contract's ceiling, counting every active link", () => {
    // ProofLib.linkWork rejects the link past the bound (TooManyLinkedWorks), and
    // pending or rejected submissions hold a slot as much as approved ones.
    expect(MAX_LINKED_WORKS_PER_COMMITMENT).toBe(500);
    expect(canLinkWork({ commitment: gardenWork, seat: "provider", linkedCount: 120 })).toBe(true);
    expect(
      canLinkWork({
        commitment: gardenWork,
        seat: "provider",
        linkedCount: MAX_LINKED_WORKS_PER_COMMITMENT,
      })
    ).toBe(false);
  });
});

describe("selectStatusBand", () => {
  it.each([
    "provider",
    "contributor",
    "confirmer",
  ] as const)("explains garden work approvals to the %s without instructing a manual send", (seat) => {
    const band = selectStatusBand({
      commitment: { derivedState: "EVIDENCE_SUBMITTED", commitmentType: "DOMAIN_IMPACT" },
      seat,
    });
    expect(band?.bodyId).toBe(
      seat === "confirmer"
        ? "app.commitment.band.work.reviewer"
        : "app.commitment.band.work.required"
    );
    expect(band?.named).toBeUndefined();
  });

  it("tells the provider they cannot confirm, rather than asking them to", () => {
    const band = selectStatusBand({
      commitment: { derivedState: "READY_FOR_CONFIRMATION" },
      seat: "provider",
    });
    expect(band?.bodyId).toBe("app.commitment.band.provider.ready.b");
    expect(band?.bodyId).not.toBe("app.commitment.band.confirmer.ready.b");
  });

  it("credits the confirmer with confirming, never with doing the work", () => {
    const confirmer = selectStatusBand({
      commitment: { derivedState: "FULFILLED" },
      seat: "confirmer",
    });
    const provider = selectStatusBand({
      commitment: { derivedState: "FULFILLED" },
      seat: "provider",
    });
    expect(confirmer?.bodyId).toBe("app.commitment.band.confirmer.fulfilled.b");
    expect(provider?.bodyId).toBe("app.commitment.band.provider.fulfilled.b");
    expect(confirmer?.bodyId).not.toBe(provider?.bodyId);
  });

  it("gives each seat its own sentence on the same stage", () => {
    const seen = new Set<string>();
    for (const seat of ["provider", "confirmer", "contributor"] as const) {
      const band = selectStatusBand({ commitment: { derivedState: "ACTIVE" }, seat });
      expect(band).not.toBeNull();
      seen.add(band?.bodyId ?? "");
    }
    expect(seen.size).toBe(3);
  });

  it("falls back to a neutral fact rather than another seat's sentence", () => {
    const band = selectStatusBand({ commitment: { derivedState: "EXPIRED" }, seat: "contributor" });
    expect(band?.bodyId).toBe("app.commitment.band.any.expired.b");
  });

  it("only tells a provider they can offer it again when that act is theirs", () => {
    const lapsed = { derivedState: "EXPIRED" } as const;
    // Whoever made the offer may offer it again, and the band says so.
    expect(
      selectStatusBand({ commitment: lapsed, seat: "provider", actKind: "offerAgain" })?.bodyId
    ).toBe("app.commitment.band.provider.expired.b");
    // Whoever took up someone else's request provided it too, but it is not theirs
    // to offer again: the band states the fact and promises nothing.
    expect(selectStatusBand({ commitment: lapsed, seat: "provider", actKind: null })?.bodyId).toBe(
      "app.commitment.band.any.expired.b"
    );
  });

  it("says nothing to an unauthenticated reader that claims a relationship", () => {
    const band = selectStatusBand({ commitment: { derivedState: "ACTIVE" }, seat: null });
    expect(band).toBeNull();
  });

  it("never says nobody offered while a take-up request waits on a steward", () => {
    const ask = { derivedState: "REQUESTED" } as const;
    expect(selectStatusBand({ commitment: ask, seat: "bystander" })?.bodyId).toBe(
      "app.commitment.band.bystander.requested.b"
    );
    // While the requests are unread, or their read failed, it says only that nobody took it on.
    expect(
      selectStatusBand({ commitment: ask, seat: "bystander", takeUpPending: null })?.bodyId
    ).toBe("app.commitment.band.bystander.offered.b");
    expect(
      selectStatusBand({ commitment: ask, seat: "bystander", takeUpPending: false })?.bodyId
    ).toBe("app.commitment.band.bystander.requested.b");
    // A pending request is a fact every seat reads the same way.
    for (const seat of ["bystander", "confirmer", null] as const) {
      expect(selectStatusBand({ commitment: ask, seat, takeUpPending: true })).toEqual({
        bodyId: "app.commitment.band.any.takeUpPending.b",
        tone: "waiting",
      });
    }
  });

  it("says an untaken promise is past due, and still names a waiting request", () => {
    for (const derivedState of ["OFFERED", "REQUESTED"] as const) {
      expect(
        selectStatusBand({ commitment: { derivedState }, seat: "provider", pastDue: true })?.bodyId
      ).toBe("app.commitment.band.any.pastDue.b");
      expect(
        selectStatusBand({
          commitment: { derivedState },
          seat: "bystander",
          pastDue: true,
          takeUpPending: true,
        })?.bodyId
      ).toBe("app.commitment.band.any.pastDuePending.b");
    }
    // Once someone took it up, its due date is the team's business, not a past-due notice.
    expect(
      selectStatusBand({ commitment: { derivedState: "ACTIVE" }, seat: "provider", pastDue: true })
        ?.bodyId
    ).toBe("app.commitment.band.provider.active.b");
  });
});
