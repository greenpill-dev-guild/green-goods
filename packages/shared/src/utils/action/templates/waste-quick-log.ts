import type { ActionInstructionConfig } from "../../../types/domain";

/** Short log action for small repeated food-scrap / compost bucket drop-offs (PRD-1780). */
export const wasteBucketDropoff: ActionInstructionConfig = {
  description:
    "Quickly log a food scraps or compost bucket drop-off with one photo and an estimated weight.",
  uiConfig: {
    media: {
      title: "Capture Bucket Photo",
      description: "Take one photo of the bucket or food scraps being dropped off.",
      maxImageCount: 1,
      minImageCount: 1,
      required: true,
      needed: ["Bucket or food scraps drop-off"],
      optional: [],
    },
    details: {
      title: "Drop-Off Details",
      description: "Enter the estimated weight for this drop-off.",
      feedbackPlaceholder: "Optional notes about the drop-off",
      quickLog: true,
      inputs: [
        {
          key: "estimatedWeightKg",
          title: "Estimated Weight (kg)",
          placeholder: "e.g., 2.5",
          type: "number",
          required: true,
          options: [],
          unit: "kg",
        },
      ],
    },
    review: {
      title: "Review Drop-Off",
      description: "Check the photo and weight, then submit.",
    },
  },
};
