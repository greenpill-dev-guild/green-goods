import { sha256, stringToBytes } from "viem";
import type { Address } from "../types/domain";

export const WEEKLY_STEWARD_PILOT = {
  chainId: 42161,
  owner: "0x1B9Ac97Ea62f69521A14cbe6F45eb24aD6612C19" as Address,
  amount: "24",
  interval: 7n * 86_400n,
  recordingSeconds: 90,
  recordingBytes: 2 * 1024 * 1024,
  // Divisible by three so both triangles can represent an exact equal mix.
  triangleTotal: 30,
} as const;

export interface StewardVoiceNote {
  mime: "audio/webm" | "audio/mp4";
  digest: string;
}

/** Check the container on both sides of the upload. Never put the recording in the claim. */
export function describeStewardAudio(bytes: Uint8Array): StewardVoiceNote | null {
  if (bytes.length < 12 || bytes.length > WEEKLY_STEWARD_PILOT.recordingBytes) return null;
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const webm = header.getUint32(0) === 0x1a45dfa3;
  const mp4 = header.getUint32(4) === 0x66747970; // ftyp
  if (!webm && !mp4) return null;
  return { mime: webm ? "audio/webm" : "audio/mp4", digest: sha256(bytes) };
}

/** Keep stories out of transaction data. A random nonce prevents guessing short answers. */
export interface StewardReflection {
  nonce: string;
  story: string;
  audio?: StewardVoiceNote;
  communityNeeds: number;
  existingPlans: number;
  unexpectedChallenges: number;
  connecting: number;
  practical: number;
  sharing: number;
  progress: number;
}

export function parseStewardReflection(input: unknown): StewardReflection | null {
  if (!input || typeof input !== "object") return null;
  const {
    nonce,
    story,
    audio,
    communityNeeds,
    existingPlans,
    unexpectedChallenges,
    connecting,
    practical,
    sharing,
    progress,
  } = input as Partial<StewardReflection>;
  const score = (n: unknown, max: number = WEEKLY_STEWARD_PILOT.triangleTotal): n is number =>
    typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= max;
  if (
    typeof nonce !== "string" ||
    !/^[0-9a-f]{32}$/.test(nonce) ||
    typeof story !== "string" ||
    (audio === undefined
      ? !story.trim()
      : story !== "" ||
        !audio ||
        (audio.mime !== "audio/webm" && audio.mime !== "audio/mp4") ||
        typeof audio.digest !== "string" ||
        !/^0x[0-9a-f]{64}$/.test(audio.digest)) ||
    story.length > 800 ||
    !score(communityNeeds) ||
    !score(existingPlans) ||
    !score(unexpectedChallenges) ||
    communityNeeds + existingPlans + unexpectedChallenges !== WEEKLY_STEWARD_PILOT.triangleTotal ||
    !score(connecting) ||
    !score(practical) ||
    !score(sharing) ||
    connecting + practical + sharing !== WEEKLY_STEWARD_PILOT.triangleTotal ||
    !score(progress, 10)
  )
    return null;
  return {
    nonce,
    story: story.trim(),
    ...(audio && { audio: { mime: audio.mime, digest: audio.digest } }),
    communityNeeds,
    existingPlans,
    unexpectedChallenges,
    connecting,
    practical,
    sharing,
    progress,
  };
}

export function reflectionPurpose(reflection: StewardReflection, jar: Address, account: Address) {
  const answers = parseStewardReflection(reflection);
  if (!answers) throw new Error("Invalid steward reflection");
  const input = JSON.stringify([jar.toLowerCase(), account.toLowerCase(), answers]);
  return "Steward v3 " + sha256(stringToBytes(input)).slice(2);
}
