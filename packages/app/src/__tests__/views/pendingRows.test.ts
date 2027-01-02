import type { PendingProof } from "@green-goods/shared/hooks/app-ui/commitment/usePendingProof";
import messages from "@green-goods/shared/i18n/en.json";
import es from "@green-goods/shared/i18n/es.json";
import pt from "@green-goods/shared/i18n/pt.json";
import type { Work } from "@green-goods/shared/types/domain";
import { createIntl } from "react-intl";
import { describe, expect, it } from "vitest";
import {
  decisionRow,
  type PendingRowContext,
  proofRow,
  submissionRow,
} from "../../views/Home/WorkDashboard/buildPendingRows";
import {
  filterPendingRows,
  type PendingPlace,
  pendingFilterOptions,
  sortPendingRows,
} from "../../views/Home/WorkDashboard/pendingRows";

const intl = createIntl({ locale: "en", messages });
const context: PendingRowContext = {
  intl,
  isOnline: true,
  pausedForDataSaver: false,
  sendsFromTap: false,
  actionTitle: () => undefined,
  isLinked: () => false,
};

const place = (
  name: string,
  kind: PendingPlace["kind"],
  source: PendingPlace["source"],
  at: number
) => ({
  name,
  kind,
  source,
  at,
});

function queuedWork(submissionState: string, blockedReason?: string): Work {
  return {
    id: `job-${submissionState}`,
    title: "Compost Turn",
    actionUID: 1,
    gardenerAddress: "0x1111111111111111111111111111111111111111",
    gardenAddress: "0x2222222222222222222222222222222222222222",
    feedback: "",
    metadata: JSON.stringify({ submissionState, blockedReason }),
    media: [],
    createdAt: 1_790_000_000,
    status: "offline",
  };
}

function proof(overrides: Partial<PendingProof>): PendingProof {
  return {
    id: "proof-1",
    source: "queued",
    commitmentId: 7n,
    garden: "0x2222222222222222222222222222222222222222",
    savedGarden: "0x2222222222222222222222222222222222222222",
    commitment: null,
    title: "Repair the north fence panel",
    savedAt: Date.now(),
    contents: { photos: 2, videos: 0, documents: 0, voiceNotes: 0, links: 0, words: false },
    waitingReason: null,
    failed: false,
    sending: false,
    discardable: true,
    firstPhoto: null,
    ...overrides,
  };
}

describe("Pending order and filters", () => {
  it("lists what needs you first, then what's ready, drafts, checks and reviews; work before proof, newest first", () => {
    const sorted = sortPendingRows([
      place("mulch log", "review", "work", 10),
      place("fence proof", "upload", "proof", 60),
      place("edging", "checking", "work", 20),
      place("mulching draft", "draft", "work", 40),
      place("compost", "upload", "work", 50),
      place("workshop draft", "draft", "proof", 45),
      place("herbs", "upload", "work", 30),
      place("seed library", "needs", "work", 5),
    ]);

    expect(sorted.map((row) => row.name)).toEqual([
      "seed library",
      "compost",
      "herbs",
      "fence proof",
      "mulching draft",
      "workshop draft",
      "edging",
      "mulch log",
    ]);
  });

  it("offers All and only the states the list holds, keeping the one in use", () => {
    const rows = [place("a", "upload", "work", 1), place("b", "draft", "proof", 2)];

    expect(pendingFilterOptions(rows, "all")).toEqual(["all", "upload", "editing"]);
    expect(pendingFilterOptions(rows, "review")).toEqual(["all", "upload", "editing", "review"]);
    expect(filterPendingRows(rows, "editing").map((row) => row.name)).toEqual(["b"]);
  });
});

describe("Pending rows", () => {
  it("says why blocked work can't upload in a few words, and lets it be discarded", () => {
    const row = submissionRow(queuedWork("blocked", "NotActiveAction"), true, context);

    expect(row).toMatchObject({ kind: "needs", discardable: true });
    expect(row.type === "work" && row.card).toMatchObject({
      pill: "Can't upload",
      status: "Action ended",
      statusTone: "error",
    });
  });

  it("names every send that gave up Didn't send, a reverted one included (DL-177)", () => {
    const didntSend = { pill: "Didn't send", status: "Nothing was sent" };
    // A send that used up its tries, one the chain reverted, and one Upload all flagged because
    // the batch it rode in reverted: no single item explains that, so the record never refused it.
    for (const work of [
      queuedWork("retry-required"),
      queuedWork("reverted"),
      queuedWork("blocked", "batch-reverted"),
    ]) {
      const row = submissionRow(work, true, context);
      expect(row.type === "work" && row.card).toEqual(expect.objectContaining(didntSend));
      expect(row.type === "work" && row.card.statusTone).toBeUndefined();
    }
    for (const status of [
      { state: "reverted" as const },
      { state: "blocked" as const, reason: "batch-reverted" },
    ]) {
      const row = decisionRow(
        { ...queuedWork("ready"), id: "0xabc", status: "pending" },
        { jobId: "approval-1", status, savedAt: 1 },
        context
      );
      expect(row.type === "decision" && row.card).toEqual(expect.objectContaining(didntSend));
    }
    // A check that refused the item alone is a refusal, not a send that gave up.
    const refused = submissionRow(queuedWork("blocked", "reverted"), true, context);
    expect(refused.type === "work" && refused.card).toMatchObject({
      pill: "Can't upload",
      status: "The record refused it",
      statusTone: "error",
    });
  });

  it("never offers to discard work that may already be sent, or that is being prepared online", () => {
    const checking = submissionRow(queuedWork("checking-submission"), true, context);
    expect(checking).toMatchObject({ kind: "checking", discardable: false });
    expect(checking.type === "work" && checking.card.locked).toBe(true);

    expect(submissionRow(queuedWork("preparing"), true, context)).toMatchObject({
      kind: "upload",
      discardable: false,
    });
    expect(
      submissionRow(queuedWork("preparing"), true, { ...context, isOnline: false })
    ).toMatchObject({ kind: "upload", discardable: true });
    expect(submissionRow(queuedWork("reverted"), true, context)).toMatchObject({
      kind: "needs",
      discardable: false,
    });
  });

  it("says how far a work's upload is, and what it waits for when nothing is uploading", () => {
    const row = (state: string, overrides: Partial<PendingRowContext> = {}) => {
      const built = submissionRow(queuedWork(state), true, { ...context, ...overrides });
      if (built.type !== "work") throw new Error("expected a work row");
      return built.card;
    };
    const uploading: Partial<PendingRowContext> = {
      preparationOf: () => "working",
      uploadProgressOf: () => ({ uploaded: 2, total: 3 }),
    };

    // No count until the upload has one, and none for work with no files.
    expect(row("preparing").status).toBe("Preparing to upload");
    for (const uploadProgressOf of [() => undefined, () => ({ uploaded: 0, total: 0 })])
      expect(row("preparing", { uploadProgressOf }).status).toBe("Preparing to upload");
    expect(row("preparing", uploading).status).toBe("2 of 3 files uploaded");

    // A stopped upload names what it waits for, never a count that looks under way.
    const waits = {
      retrying: "Couldn't get it ready",
      connection: "Waiting for a steady connection",
      "data-saver": "Paused for Data Saver",
      "app-update": "Waiting for an app update",
    } as const;
    for (const [wait, status] of Object.entries(waits))
      expect(
        row("preparing", { ...uploading, preparationOf: () => wait as keyof typeof waits }).status
      ).toBe(status);
    expect(row("preparing", { ...uploading, isOnline: false }).status).toBe(
      "Uploads when you're connected"
    );

    // Every file uploaded is still not sent: only the work's own state moves it on.
    const allUploaded = { ...uploading, uploadProgressOf: () => ({ uploaded: 3, total: 3 }) };
    expect(row("preparing", allUploaded)).toMatchObject({
      pill: "To upload",
      status: "3 of 3 files uploaded",
    });
    expect(row("ready", allUploaded)).toMatchObject({
      pill: "To upload",
      status: "Nothing sent yet",
    });
    expect(row("checking-submission", allUploaded).status).toBe("Checking whether it was sent");
  });

  it.each([
    ["en", messages, "1 of 1 file uploaded", "2 of 3 files uploaded"],
    ["es", es, "1 de 1 archivo subido", "2 de 3 archivos subidos"],
    // "Enviado" also means sent in Portuguese, and uploaded files are not sent work.
    ["pt", pt, "1 de 1 arquivo carregado", "2 de 3 arquivos carregados"],
  ])("counts uploaded files in %s", (locale, words, one, some) => {
    const status = (uploaded: number, total: number) => {
      const row = submissionRow(queuedWork("preparing"), true, {
        ...context,
        intl: createIntl({ locale, messages: words }),
        uploadProgressOf: () => ({ uploaded, total }),
      });
      return row.type === "work" && row.card.status;
    };
    expect([status(1, 1), status(2, 3)]).toEqual([one, some]);
  });

  it("lists sent work as in review, and a review still on its way as being checked", () => {
    const sent = { ...queuedWork("ready"), id: "0xabc", status: "pending" as const };
    expect(submissionRow(sent, false, context)).toMatchObject({ kind: "review" });

    const decision = decisionRow(
      sent,
      { jobId: "approval-1", status: { state: "sent" }, savedAt: 1 },
      context
    );
    expect(decision).toMatchObject({ kind: "checking", type: "decision" });
  });

  it("sorts a review saved here by when it was saved, not by the work's own date", () => {
    const olderWork = { ...queuedWork("ready"), id: "0xold", createdAt: 1_000 };
    const savedNow = 1_000_000_000_000;
    const review = decisionRow(
      olderWork,
      { jobId: "approval-2", status: { state: "ready" }, savedAt: savedNow },
      context
    );
    expect(review.at).toBe(savedNow);
  });

  it("names proof by its promise and holds it while it sends or is checked", () => {
    const draft = proofRow(proof({ source: "draft", firstPhoto: null }), context);
    expect(draft).toMatchObject({ kind: "draft", source: "proof" });
    expect(draft.type === "proof" && draft.card.status).toBe("2 photos · not added yet");

    const sending = proofRow(proof({ sending: true, discardable: false }), context);
    expect(sending.type === "proof" && sending.card).toMatchObject({
      kind: "upload",
      locked: true,
      status: "Uploading now…",
    });

    const checking = proofRow(proof({ waitingReason: "awaiting-confirmation" }), context);
    expect(checking).toMatchObject({ kind: "checking" });
  });

  it("never tells a wallet reader that queued proof sends or checks itself", () => {
    // The background flush sends and checks proof for a passkey or embedded
    // reader. A wallet reader does both from the promise the row opens.
    const card = (reader: Partial<PendingRowContext>, overrides: Partial<PendingProof> = {}) => {
      const row = proofRow(proof(overrides), { ...context, ...reader });
      return row.type === "proof" ? row.card : null;
    };
    const wallet = { sendsFromTap: true };
    const offline = { isOnline: false };
    const sent = { waitingReason: "awaiting-confirmation", discardable: false };

    expect(card({})?.status).toBe("Nothing sent yet");
    expect(card(wallet)?.status).toBe("Not sent. Open it to send");
    expect(card(offline)?.status).toBe("Sends when you're connected");
    expect(card({ ...wallet, ...offline })?.status).toBe("Send it when you're connected");

    expect(card({}, sent)).toMatchObject({ status: "Checking whether it was sent", locked: true });
    expect(card(wallet, sent)).toMatchObject({
      kind: "checking",
      status: "Open it to check whether it was sent",
      locked: false,
    });
    expect(card(offline, sent)?.status).toBe("Checks again when you're connected");
    expect(card({ ...wallet, ...offline }, sent)?.status).toBe("Check again when you're connected");
  });

  // A Safe only proposed it: work, a review and proof each say who they wait for (PRD-1564).
  it("says a send a Safe only proposed waits for the Safe's signers, on every kind of row", () => {
    const safe = "Waiting for the Safe's signers";
    const work = {
      ...queuedWork("awaiting-confirmation"),
      metadata: JSON.stringify({
        submissionState: "awaiting-confirmation",
        awaiting: "safe-signers",
      }),
    };
    const workRow = submissionRow(work, true, context);
    expect(workRow.type === "work" && workRow.card).toMatchObject({
      kind: "checking",
      status: safe,
    });

    const decision = decisionRow(
      { ...work, id: "0xabc", status: "pending" as const },
      { jobId: "approval-1", status: { state: "sent", awaiting: "safe-signers" }, savedAt: 1 },
      context
    );
    expect(decision.type === "decision" && decision.card).toMatchObject({ status: safe });

    const proposed = proof({ waitingReason: "awaiting-confirmation", awaiting: "safe-signers" });
    const proofCard = proofRow(proposed, { ...context, sendsFromTap: true });
    expect(proofCard.type === "proof" && proofCard.card).toMatchObject({
      status: safe,
      locked: false,
    });
  });
});

describe("a work for a promise taken up in the same tap (decision 18)", () => {
  const held = (stage: "pending" | "failed"): PendingRowContext => ({
    ...context,
    takeUpStage: () => stage,
  });

  it("says the take-up goes first while it is on its way, and how a wallet reader sends it", () => {
    const row = submissionRow(queuedWork("ready"), true, held("pending"));
    expect(row.type === "work" && row.card).toMatchObject({
      kind: "upload",
      pill: "To upload",
      status: "Takes up the promise first",
    });

    const wallet = submissionRow(queuedWork("ready"), true, {
      ...held("pending"),
      sendsFromTap: true,
    });
    expect(wallet.type === "work" && wallet.card.status).toBe("Open it to take up the promise");
  });

  it("names the take-up as the stage that failed, and keeps the work discardable", () => {
    const row = submissionRow(queuedWork("ready"), true, held("failed"));

    expect(row).toMatchObject({ kind: "needs", discardable: true });
    expect(row.type === "work" && row.card).toMatchObject({
      pill: "Can't upload",
      status: "Couldn't take up the promise",
      statusTone: "error",
    });
  });

  it("names the link as the stage that failed once the work is in review", () => {
    const sent: Work = { ...queuedWork("none"), id: "0xwork", status: "pending" };
    const row = submissionRow(sent, false, { ...context, linkFailed: () => true });

    expect(row.type === "work" && row.card).toMatchObject({
      kind: "review",
      pill: "In review",
      status: "Couldn't link it to the promise",
      statusTone: "error",
    });
  });
});
