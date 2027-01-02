import { createStore, del, get, promisifyRequest, set, update } from "idb-keyval";
import type { ClaimPayment } from "@green-goods/shared/hooks/cookie-jar/useCampaignCookieJar";
import type {
  StewardReflection,
  StewardVoiceNote,
} from "@green-goods/shared/public-contracts/steward-pilot";
import type { Address } from "@green-goods/shared/types/domain";
import type { TrianglePoint } from "./StewardTriangle";

export type SurveyDraft = {
  step: number;
  mode: "voice" | "text";
  story: string;
  recording: { file: File; note: StewardVoiceNote } | null;
  priorities: TrianglePoint | null;
  topic: TrianglePoint | null;
  progress: number | null;
};
export type ClaimRecovery = {
  reflection: StewardReflection;
  file?: File;
  payment: ClaimPayment | null;
};
type Sealed = { key: CryptoKey; iv: Uint8Array<ArrayBuffer>; cipher: ArrayBuffer; id: string };
const store = createStore("gg-weekly-claims-v3", "claims");
const encoder = new TextEncoder();

// Keep each account's private material encrypted at rest, including voice bytes.
// The browser persists a non-exportable key, never plaintext or a wallet secret.
async function seal(scope: string, id: string, metadata: unknown, file?: File): Promise<Sealed> {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const header = encoder.encode(JSON.stringify(metadata));
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, header.byteLength);
  const plain = await new Blob([length, header, ...(file ? [file] : [])]).arrayBuffer();
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(scope) },
    key,
    plain
  );
  return { key, iv, cipher, id };
}

async function open<T>(scope: string) {
  const entry = await get<Sealed>(scope, store);
  if (!entry) return null;
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: entry.iv, additionalData: encoder.encode(scope) },
    entry.key,
    entry.cipher
  );
  const end = new DataView(plain).getUint32(0) + 4;
  const data = JSON.parse(new TextDecoder().decode(plain.slice(4, end))) as T;
  return { data, bytes: plain.slice(end), revision: entry.iv };
}

// Each write seals a fresh snapshot. Decryption and receipt checks can take
// time, so compare its IV inside the delete transaction, never before it.
async function releaseSnapshot(scope: string, id: string, revision: Sealed["iv"]) {
  let removed = false;
  await store("readwrite", (records) => {
    const read = records.get(scope);
    read.onsuccess = () => {
      const current = read.result as Sealed | undefined;
      if (
        current?.id !== id ||
        current.iv.length !== revision.length ||
        !current.iv.every((v, i) => v === revision[i])
      )
        return;
      records.delete(scope);
      removed = true;
    };
    return promisifyRequest(records.transaction);
  });
  return removed;
}

export type TransferHold = {
  id: string;
  to: Address;
  amount: string;
  reference?: ClaimPayment["broadcastReference"];
};

// One reviewed transfer per account and token, including across tabs. A late
// wallet reply may update its own hold, never remove a newer one.
export function stewardTransferStorage(chain: number, token: Address, account: Address) {
  const scope = ["transfer", chain, token.toLowerCase(), account.toLowerCase()].join(":");
  return {
    async read() {
      const snapshot = await open<TransferHold>(scope);
      return snapshot ? { ...snapshot.data, revision: snapshot.revision } : null;
    },
    release(snapshot: TransferHold & { revision: Sealed["iv"] }) {
      return releaseSnapshot(scope, snapshot.id, snapshot.revision);
    },
    async record(intent: TransferHold) {
      const sealed = await seal(scope, intent.id, intent);
      await update<Sealed>(
        scope,
        (current) => {
          if (current && current.id !== intent.id)
            throw new Error("Transfer awaiting confirmation");
          return sealed;
        },
        store
      );
    },
    async clear(id: string) {
      await update<Sealed | undefined>(
        scope,
        (current) => (current?.id === id ? undefined : current),
        store
      );
    },
  };
}

export function stewardClaimStorage(chain: number, jar: Address, account: Address) {
  const scope = [chain, jar.toLowerCase(), account.toLowerCase()].join(":");
  const draftKey = "draft:" + scope;
  const paymentKey = "payment:" + scope;
  let generation = 0;
  return {
    async readDraft(): Promise<SurveyDraft | null> {
      const result = await open<Omit<SurveyDraft, "recording"> & { note?: StewardVoiceNote }>(
        draftKey
      );
      if (!result) return null;
      const { note, ...draft } = result.data;
      return {
        ...draft,
        recording: note
          ? { note, file: new File([result.bytes], "voice", { type: note.mime }) }
          : null,
      };
    },
    async draft({ recording, ...fields }: SurveyDraft) {
      const revision = ++generation;
      // Invalidate an in-flight seal before deleting a discarded recording.
      if (
        !recording &&
        !fields.story &&
        !fields.priorities &&
        !fields.topic &&
        fields.progress === null &&
        fields.step === 0 &&
        fields.mode === "voice"
      ) {
        await del(draftKey, store);
        return;
      }
      const sealed = await seal(
        draftKey,
        "draft",
        { ...fields, note: recording?.note },
        recording?.file
      );
      if (revision === generation) await set(draftKey, sealed, store);
    },
    async readPayment(): Promise<ClaimRecovery | null> {
      const result = await open<ClaimRecovery>(paymentKey);
      if (!result) return null;
      const { audio } = result.data.reflection;
      return {
        ...result.data,
        file: audio ? new File([result.bytes], "voice", { type: audio.mime }) : undefined,
      };
    },
    async checkpoint({ file, ...data }: ClaimRecovery) {
      const sealed = await seal(paymentKey, data.reflection.nonce, data, file);
      await update<Sealed>(
        paymentKey,
        (current) => {
          // Only the initial, pre-wallet reservation can create a payment.
          // Late receipts must never reopen a nonce another tab has delivered.
          if (data.payment && current?.id !== sealed.id)
            throw new Error("Payment no longer active");
          if (!data.payment && current) throw new Error("Payment already in progress");
          return sealed;
        },
        store
      );
    },
    async releaseUnpaid(nonce: string) {
      const snapshot = await open<ClaimRecovery>(paymentKey);
      if (!snapshot || snapshot.data.payment || snapshot.data.reflection.nonce !== nonce)
        return false;
      return releaseSnapshot(paymentKey, nonce, snapshot.revision);
    },
    async clear(nonce: string, delivered: boolean) {
      // Keep the ownership check and both deletes in one IndexedDB transaction.
      await store("readwrite", (claims) => {
        const request = claims.get(paymentKey);
        request.onsuccess = () => {
          if (request.result?.id !== nonce) return;
          if (delivered) {
            generation++;
            claims.delete(draftKey);
          }
          claims.delete(paymentKey);
        };
        return promisifyRequest(claims.transaction);
      });
    },
  };
}
