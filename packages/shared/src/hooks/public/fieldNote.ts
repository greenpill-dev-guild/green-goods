import type { EASWork } from "../../types/eas-responses";
import type { PublicFieldNote } from "./usePublicGardenDetail";

/** What a public page shows of one approved work. */
export function workToFieldNote(work: EASWork): PublicFieldNote {
  return {
    id: work.id,
    title: work.title,
    feedback: work.feedback,
    metadata: work.metadata,
    media: work.media,
    gardenerAddress: work.gardenerAddress,
    gardenAddress: work.gardenAddress,
    actionUID: work.actionUID,
    createdAt: work.createdAt,
  };
}
