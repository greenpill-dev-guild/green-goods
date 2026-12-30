/**
 * Action Form Schema Tests
 *
 * Tests the createActionSchema Zod validation for creating actions.
 * Covers required fields, nested instruction config, and edge cases.
 */

import { describe, expect, it } from "vitest";
import { type CreateActionFormData, createActionSchema } from "../../../hooks/action/useActionForm";
import { Domain } from "../../../types/domain";

function createValidFormData(
  overrides: Partial<CreateActionFormData> = {}
): Record<string, unknown> {
  return {
    title: "Plant Trees",
    slug: "agro.plant_trees",
    domain: 1,
    startTime: new Date("2025-01-01"),
    endTime: new Date("2025-12-31"),
    capitals: [1, 2],
    media: [new File(["content"], "photo.jpg", { type: "image/jpeg" })],
    instructionConfig: {
      description: "Plant native trees in the garden area",
      uiConfig: {
        media: {
          title: "Upload Photos",
          description: "Take photos of planted trees",
          maxImageCount: 5,
          minImageCount: 1,
          required: true,
          needed: ["before", "after"],
          optional: ["during"],
        },
        details: {
          title: "Details",
          description: "Provide planting details",
          feedbackPlaceholder: "How did it go?",
          inputs: [
            {
              key: "species",
              title: "Tree species",
              placeholder: "e.g., Oak",
              type: "text",
              required: true,
              options: [],
            },
          ],
        },
        review: {
          title: "Review",
          description: "Review your submission before sending",
        },
      },
    },
    ...overrides,
  };
}

describe("createActionSchema", () => {
  it("allows a single day and rejects reversed calendar dates before submission", () => {
    const startTime = new Date("2026-06-10T15:00:00Z");
    const parse = (day: string) =>
      createActionSchema.safeParse(createValidFormData({ startTime, endTime: new Date(day) }));
    expect(parse("2026-06-10").success).toBe(true);
    const reversed = parse("2026-06-09");
    expect(reversed.success).toBe(false);
    if (!reversed.success) expect(reversed.error.issues[0]?.path).toEqual(["endTime"]);
  });

  describe("valid data", () => {
    it("accepts a fully valid form", () => {
      const result = createActionSchema.safeParse(createValidFormData());
      expect(result.success).toBe(true);
    });

    it("coerces string dates", () => {
      const data = createValidFormData({
        startTime: "2025-01-01" as unknown as Date,
        endTime: "2025-12-31" as unknown as Date,
      });
      const result = createActionSchema.safeParse(data);
      expect(result.success).toBe(true);
    });
  });

  describe("title validation", () => {
    it("rejects empty title", () => {
      const data = createValidFormData({ title: "" });
      const result = createActionSchema.safeParse(data);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe("Title is required");
      }
    });

    it("rejects missing title", () => {
      const data = createValidFormData();
      delete (data as Record<string, unknown>).title;
      const result = createActionSchema.safeParse(data);
      expect(result.success).toBe(false);
    });
  });

  describe("slug validation", () => {
    it("rejects empty slug", () => {
      const data = createValidFormData({ slug: "" });
      const result = createActionSchema.safeParse(data);
      expect(result.success).toBe(false);
      if (!result.success) {
        const slugIssue = result.error.issues.find((i) => i.path.includes("slug"));
        expect(slugIssue?.message).toBe("Slug is required");
      }
    });

    it("rejects invalid slug format", () => {
      const data = createValidFormData({ slug: "waste-repair-event" });
      const result = createActionSchema.safeParse(data);
      expect(result.success).toBe(false);
      if (!result.success) {
        const slugIssue = result.error.issues.find((i) => i.path.includes("slug"));
        expect(slugIssue?.message).toBe('Slug must use format "domain.action_name"');
      }
    });

    // Each row is a pair of the ontology's domain-to-slug-prefix mapping.
    it.each([
      { name: "SOLAR", domain: Domain.SOLAR, prefix: "solar" },
      { name: "AGRO", domain: Domain.AGRO, prefix: "agro" },
      { name: "EDU", domain: Domain.EDU, prefix: "edu" },
      { name: "WASTE", domain: Domain.WASTE, prefix: "waste" },
    ])("rejects a $name slug that lacks the $prefix prefix", ({ domain, prefix }) => {
      const otherPrefix = prefix === "waste" ? "solar" : "waste";
      const data = { ...createValidFormData(), domain, slug: `${otherPrefix}.repair_event` };
      const result = createActionSchema.safeParse(data);
      expect(result.success).toBe(false);
      if (!result.success) {
        const slugIssue = result.error.issues.find((i) => i.path.includes("slug"));
        expect(slugIssue?.message).toBe(
          `Slug must start with "${prefix}." for the selected domain`
        );
      }
    });
  });

  describe("domain validation", () => {
    it("rejects invalid domain", () => {
      const data = createValidFormData({ domain: 99 as unknown as 0 });
      const result = createActionSchema.safeParse(data);
      expect(result.success).toBe(false);
      if (!result.success) {
        const domainIssue = result.error.issues.find((i) => i.path.includes("domain"));
        expect(domainIssue?.message).toBe("Select a valid domain");
      }
    });
  });

  describe("capitals validation", () => {
    it("rejects empty capitals array", () => {
      const data = createValidFormData({ capitals: [] });
      const result = createActionSchema.safeParse(data);
      expect(result.success).toBe(false);
      if (!result.success) {
        const capitalIssue = result.error.issues.find((i) => i.path.includes("capitals"));
        expect(capitalIssue?.message).toBe("Select at least one capital");
      }
    });

    it("accepts multiple capitals", () => {
      const data = createValidFormData({ capitals: [1, 2, 3] });
      const result = createActionSchema.safeParse(data);
      expect(result.success).toBe(true);
    });
  });

  describe("media validation", () => {
    it("rejects empty media array", () => {
      const data = createValidFormData({ media: [] });
      const result = createActionSchema.safeParse(data);
      expect(result.success).toBe(false);
      if (!result.success) {
        const mediaIssue = result.error.issues.find((i) => i.path.includes("media"));
        expect(mediaIssue?.message).toBe("At least one image required");
      }
    });

    it("accepts multiple media files", () => {
      const files = [
        new File(["a"], "photo1.jpg", { type: "image/jpeg" }),
        new File(["b"], "photo2.jpg", { type: "image/jpeg" }),
      ];
      const data = createValidFormData({ media: files });
      const result = createActionSchema.safeParse(data);
      expect(result.success).toBe(true);
    });
  });

  describe("instructionConfig validation", () => {
    it("rejects missing instruction config", () => {
      const data = createValidFormData();
      delete (data as Record<string, unknown>).instructionConfig;
      const result = createActionSchema.safeParse(data);
      expect(result.success).toBe(false);
    });

    it("validates nested media config", () => {
      const data = createValidFormData();
      const config = data.instructionConfig as Record<string, unknown>;
      const uiConfig = config.uiConfig as Record<string, unknown>;
      delete uiConfig.media;
      const result = createActionSchema.safeParse(data);
      expect(result.success).toBe(false);
    });

    it("accepts optional input fields", () => {
      const data = createValidFormData();
      const config = data.instructionConfig as Record<
        string,
        Record<string, Record<string, unknown>>
      >;
      config.uiConfig.details.inputs = [
        {
          key: "species",
          title: "Tree species",
          placeholder: "e.g., Oak",
          type: "text",
          required: true,
          options: [],
        },
      ];
      const result = createActionSchema.safeParse(data);
      expect(result.success).toBe(true);
    });

    it("accepts shared WorkInput field definitions", () => {
      const data = createValidFormData();
      const config = data.instructionConfig as Record<
        string,
        Record<string, Record<string, unknown>>
      >;
      config.uiConfig.details.inputs = [
        {
          key: "itemCategoriesRepaired",
          title: "Item categories repaired",
          placeholder: "Select all categories repaired",
          type: "multi-select",
          required: false,
          options: ["Electronics", "Clothing/Textiles", "Other"],
        },
        {
          key: "notes",
          title: "Notes/feedback",
          placeholder: "Share any notes from the event",
          type: "textarea",
          required: false,
          options: [],
        },
      ];

      const result = createActionSchema.safeParse(data);

      expect(result.success).toBe(true);
    });

    it("preserves optional quickLog flag through schema parsing for custom slugs", () => {
      const data = createValidFormData({
        domain: Domain.WASTE,
        slug: "waste.custom_compost_dropoff",
      }) as CreateActionFormData;
      data.instructionConfig.uiConfig.details.quickLog = true;

      const result = createActionSchema.safeParse(data);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.instructionConfig.uiConfig.details.quickLog).toBe(true);
      }
    });
  });

  describe("type inference", () => {
    it("inferred type matches CreateActionFormData", () => {
      const data = createValidFormData();
      const result = createActionSchema.safeParse(data);
      if (result.success) {
        const formData: CreateActionFormData = result.data;
        expect(formData.title).toBe("Plant Trees");
        expect(formData.slug).toBe("agro.plant_trees");
        expect(formData.domain).toBe(1);
        expect(formData.capitals).toEqual([1, 2]);
        expect(formData.instructionConfig.description).toBe(
          "Plant native trees in the garden area"
        );
      }
    });
  });
});
