// @shared-graph isolate: @hypercerts-org/sdk sets BigInt.prototype.toJSON when it loads.
import { describe, it, expect } from "vitest";
import {
  greenGoodsExtensionSchema,
  outcomeMetricsSchema,
  attestationRefSchema,
  validateMetadata,
} from "../../../lib/hypercerts/validation";

function createValidScopeDefinition() {
  return {
    name: "Work scope",
    value: ["gardening", "planting"],
    display_value: "Gardening, Planting",
  };
}

function createValidTimeframeDefinition() {
  return {
    name: "Work timeframe",
    value: [1704067200, 1704153600] as [number, number],
    display_value: "Jan 1, 2024 - Jan 2, 2024",
  };
}

function createValidOutcomeMetrics() {
  return {
    predefined: {
      trees_planted: {
        value: 100,
        unit: "trees",
        aggregation: "sum",
        label: "Trees Planted",
      },
    },
    custom: {},
  };
}

function createValidGreenGoodsExtension() {
  return {
    gardenId: "garden-123",
    attestationRefs: [
      {
        uid: "0x0000000000000000000000000000000000000000000000000000000000000001",
        title: "Work Approval 1",
        domain: "agroforestry",
      },
    ],
    sdgs: [13, 15],
    capitals: ["living", "social"],
    outcomes: createValidOutcomeMetrics(),
    domain: "agroforestry",
    protocolVersion: "1.0.0",
  };
}

function createValidHypercertMetadata() {
  // Note: The zod schema expects contributors and rights as ScopeDefinition,
  // but the SDK expects them as string arrays. This function creates data
  // that passes the Zod schema.
  return {
    name: "Test Hypercert",
    description: "Description of the hypercert",
    image: "ipfs://QmTest123",
    external_url: "https://example.com",
    hypercert: {
      work_scope: createValidScopeDefinition(),
      impact_scope: { name: "Impact scope", value: ["all"] },
      work_timeframe: createValidTimeframeDefinition(),
      impact_timeframe: {
        name: "Impact timeframe",
        value: [1704067200, 0] as [number, number],
        display_value: "Jan 1, 2024 - Indefinite",
      },
      contributors: { name: "Contributors", value: ["0x1234..."] },
      rights: { name: "Rights", value: ["Public Display"] },
    },
    hidden_properties: createValidGreenGoodsExtension(),
  };
}

// SDK-compatible metadata (for validateMetadata tests)
// The SDK expects contributors and rights as scope definitions (objects), not arrays
function createSDKCompatibleMetadata() {
  return {
    name: "Test Hypercert",
    description: "Description of the hypercert",
    image: "ipfs://QmTest123",
    external_url: "https://example.com",
    hypercert: {
      work_scope: createValidScopeDefinition(),
      impact_scope: { name: "Impact scope", value: ["all"] },
      work_timeframe: createValidTimeframeDefinition(),
      impact_timeframe: {
        name: "Impact timeframe",
        value: [1704067200, 0] as [number, number],
        display_value: "Jan 1, 2024 - Indefinite",
      },
      contributors: { name: "Contributors", value: ["0x0000000000000000000000000000000000000001"] },
      rights: { name: "Rights", value: ["Public Display"] },
    },
  };
}

describe("attestationRefSchema", () => {
  it("validates correct attestation ref", () => {
    const ref = {
      uid: "0x0000000000000000000000000000000000000000000000000000000000000001",
      title: "Work Approval",
    };
    const result = attestationRefSchema.safeParse(ref);
    expect(result.success).toBe(true);
  });

  it("validates with optional domain", () => {
    const ref = {
      uid: "0x0000000000000000000000000000000000000000000000000000000000000001",
      title: "Work Approval",
      domain: "agroforestry",
    };
    const result = attestationRefSchema.safeParse(ref);
    expect(result.success).toBe(true);
  });

  it("rejects invalid UID format (wrong length)", () => {
    const ref = {
      uid: "0x001",
      title: "Work Approval",
    };
    const result = attestationRefSchema.safeParse(ref);
    expect(result.success).toBe(false);
  });

  it("rejects invalid UID format (no 0x prefix)", () => {
    const ref = {
      uid: "0000000000000000000000000000000000000000000000000000000000000001",
      title: "Work Approval",
    };
    const result = attestationRefSchema.safeParse(ref);
    expect(result.success).toBe(false);
  });

  it("rejects empty title", () => {
    const ref = {
      uid: "0x0000000000000000000000000000000000000000000000000000000000000001",
      title: "",
    };
    const result = attestationRefSchema.safeParse(ref);
    expect(result.success).toBe(false);
  });
});

describe("outcomeMetricsSchema", () => {
  it("validates correct outcome metrics", () => {
    const result = outcomeMetricsSchema.safeParse(createValidOutcomeMetrics());
    expect(result.success).toBe(true);
  });

  it("validates empty predefined and custom", () => {
    const metrics = { predefined: {}, custom: {} };
    const result = outcomeMetricsSchema.safeParse(metrics);
    expect(result.success).toBe(true);
  });

  it("validates all aggregation types", () => {
    const metrics = {
      predefined: {
        sum_metric: { value: 100, unit: "units", aggregation: "sum", label: "Sum" },
        count_metric: { value: 10, unit: "count", aggregation: "count", label: "Count" },
        avg_metric: { value: 50, unit: "units", aggregation: "average", label: "Average" },
        max_metric: { value: 99, unit: "units", aggregation: "max", label: "Max" },
      },
      custom: {},
    };
    const result = outcomeMetricsSchema.safeParse(metrics);
    expect(result.success).toBe(true);
  });

  it("rejects invalid aggregation type", () => {
    const metrics = {
      predefined: {
        bad_metric: { value: 100, unit: "units", aggregation: "invalid", label: "Bad" },
      },
      custom: {},
    };
    const result = outcomeMetricsSchema.safeParse(metrics);
    expect(result.success).toBe(false);
  });

  it("validates custom metrics without aggregation", () => {
    const metrics = {
      predefined: {},
      custom: {
        my_metric: { value: 42, unit: "widgets", label: "My Metric" },
      },
    };
    const result = outcomeMetricsSchema.safeParse(metrics);
    expect(result.success).toBe(true);
  });
});

describe("greenGoodsExtensionSchema", () => {
  it("validates correct extension", () => {
    const result = greenGoodsExtensionSchema.safeParse(
      createValidGreenGoodsExtension()
    );
    expect(result.success).toBe(true);
  });

  it("rejects empty gardenId", () => {
    const ext = { ...createValidGreenGoodsExtension(), gardenId: "" };
    const result = greenGoodsExtensionSchema.safeParse(ext);
    expect(result.success).toBe(false);
  });

  it("rejects empty attestationRefs", () => {
    const ext = { ...createValidGreenGoodsExtension(), attestationRefs: [] };
    const result = greenGoodsExtensionSchema.safeParse(ext);
    expect(result.success).toBe(false);
  });

  it("validates SDG numbers 1-17", () => {
    const ext = { ...createValidGreenGoodsExtension(), sdgs: [1, 17] };
    const result = greenGoodsExtensionSchema.safeParse(ext);
    expect(result.success).toBe(true);
  });

  it("rejects SDG number 0", () => {
    const ext = { ...createValidGreenGoodsExtension(), sdgs: [0] };
    const result = greenGoodsExtensionSchema.safeParse(ext);
    expect(result.success).toBe(false);
  });

  it("rejects SDG number 18", () => {
    const ext = { ...createValidGreenGoodsExtension(), sdgs: [18] };
    const result = greenGoodsExtensionSchema.safeParse(ext);
    expect(result.success).toBe(false);
  });

  it("validates optional karmaGapProjectId", () => {
    const ext = {
      ...createValidGreenGoodsExtension(),
      karmaGapProjectId: "project-123",
    };
    const result = greenGoodsExtensionSchema.safeParse(ext);
    expect(result.success).toBe(true);
  });

  it("rejects empty protocolVersion", () => {
    const ext = { ...createValidGreenGoodsExtension(), protocolVersion: "" };
    const result = greenGoodsExtensionSchema.safeParse(ext);
    expect(result.success).toBe(false);
  });
});

describe("validateMetadata", () => {
  // Note: The SDK's validateMetaData has strict schema validation.
  // Our validateMetadata combines SDK validation with custom Zod validation
  // for the hidden_properties extension.

  it("returns valid for SDK-compatible metadata without hidden_properties", () => {
    const metadata = createSDKCompatibleMetadata();
    const result = validateMetadata(metadata as any);
    expect(result.valid).toBe(true);
    expect(Object.keys(result.errors)).toHaveLength(0);
  });

  it("validates hidden_properties.gardenId when empty", () => {
    const metadata = {
      ...createSDKCompatibleMetadata(),
      hidden_properties: { ...createValidGreenGoodsExtension(), gardenId: "" },
    };
    const result = validateMetadata(metadata as any);
    // SDK rejects unknown field hidden_properties, and our Zod validation fails gardenId
    expect(result.valid).toBe(false);
    const errorKeys = Object.keys(result.errors);
    expect(errorKeys.some(k => k.includes("hidden_properties.gardenId"))).toBe(true);
  });

  it("returns formatted error messages for invalid SDG values", () => {
    const metadata = {
      ...createSDKCompatibleMetadata(),
      hidden_properties: {
        ...createValidGreenGoodsExtension(),
        sdgs: [0, 18], // Invalid SDG values
      },
    };
    const result = validateMetadata(metadata as any);
    expect(result.valid).toBe(false);
    // Should have error about SDG values
    const errorKeys = Object.keys(result.errors);
    expect(
      errorKeys.some((k) => k.includes("hidden_properties.sdgs"))
    ).toBe(true);
  });

  it("aggregates multiple validation errors", () => {
    const metadata = {
      ...createSDKCompatibleMetadata(),
      hidden_properties: {
        gardenId: "", // Invalid
        attestationRefs: [], // Invalid
        sdgs: [],
        capitals: [],
        outcomes: { predefined: {}, custom: {} },
        domain: "",
        protocolVersion: "", // Invalid
      },
    };
    const result = validateMetadata(metadata as any);
    expect(result.valid).toBe(false);
    expect(Object.keys(result.errors).length).toBeGreaterThan(1);
  });

  it("returns error object structure when SDK validation fails", () => {
    // SDK validates required fields, not empty strings
    const metadata = { name: "Valid" }; // Missing description and image
    const result = validateMetadata(metadata as any);
    expect(result.valid).toBe(false);
    expect(typeof result.errors).toBe("object");
    expect(Object.keys(result.errors).length).toBeGreaterThan(0);
  });
});
