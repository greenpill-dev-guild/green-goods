import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { type ActionConfig, type ActionMetricOutput, ConfigValidator, metricOutputProblems } from "./validation";

const ACTIONS = JSON.parse(readFileSync(path.join(__dirname, "../../config/actions.json"), "utf8")) as {
  actions: ActionConfig[];
};

function findAction(slug: string): ActionConfig {
  const action = ACTIONS.actions.find((candidate) => candidate.slug === slug);
  if (!action) throw new Error(`Missing configured action "${slug}"`);
  return action;
}

const milestone = findAction("solar.install_milestone");
const transferReceipt = findAction("waste.transfer_receipt");
const upcycleBatch = findAction("waste.upcycle_batch");

function withOutputs(action: ActionConfig, metricOutputs: ActionMetricOutput[]): ActionConfig {
  return { ...action, metricOutputs };
}

describe("metric outputs", () => {
  it("counts each number of every configured action once with disjoint conditions", () => {
    const problems = ACTIONS.actions.flatMap((action) =>
      metricOutputProblems(action).map((problem) => `${action.slug}: ${problem}`),
    );
    expect(problems).toEqual([]);
    expect(new ConfigValidator().validateActionsConfig(ACTIONS)).toBe(true);
  });

  it("refuses one milestone number counted as kW, kWh and Mbps whatever its type", () => {
    const unsplit = withOutputs(milestone, [
      { key: "installedCapacityKw", unit: "kW", aggregation: "sum", derivedFrom: ["milestoneValue"] },
      { key: "batteryCapacityKwh", unit: "kWh", aggregation: "sum", derivedFrom: ["milestoneValue"] },
      { key: "internetMbps", unit: "Mbps", aggregation: "latest", derivedFrom: ["milestoneValue"] },
    ]);
    expect(metricOutputProblems(unsplit)).toHaveLength(3);
    expect(metricOutputProblems(unsplit)[0]).toContain("installedCapacityKw (kW) and batteryCapacityKwh (kWh)");
  });

  it("refuses two outputs in the same unit that read one input with no splitting condition", () => {
    const unsplitTransfer = withOutputs(transferReceipt, [
      { key: "verifiedDiversionKg", unit: "kg", aggregation: "sum", derivedFrom: ["amountTransferredKg"] },
      { key: "disposalKg", unit: "kg", aggregation: "sum", derivedFrom: ["amountTransferredKg"] },
    ]);
    expect(metricOutputProblems(unsplitTransfer)).toEqual([
      'verifiedDiversionKg (kg) and disposalKg (kg) both read "amountTransferredKg" with no condition that keeps them apart',
    ]);

    const unsplitBatch = withOutputs(upcycleBatch, [
      { key: "compostProduced", unit: "kg", aggregation: "sum", derivedFrom: ["outputKg"] },
      { key: "upcycleOutput", unit: "kg", aggregation: "sum", derivedFrom: ["outputKg"] },
    ]);
    expect(metricOutputProblems(unsplitBatch)).toEqual([
      'compostProduced (kg) and upcycleOutput (kg) both read "outputKg" with no condition that keeps them apart',
    ]);
  });

  it("refuses same-unit outputs whose conditions overlap, omit one side, or name no options", () => {
    const overlapping = withOutputs(transferReceipt, [
      {
        key: "verifiedDiversionKg",
        unit: "kg",
        aggregation: "sum",
        derivedFrom: ["amountTransferredKg"],
        when: { disposition: ["Recycled", "Mixed"] },
      },
      {
        key: "disposalKg",
        unit: "kg",
        aggregation: "sum",
        derivedFrom: ["amountTransferredKg"],
        when: { disposition: ["Landfilled", "Mixed"] },
      },
    ]);
    expect(metricOutputProblems(overlapping)).toHaveLength(1);

    const halfConditioned = withOutputs(transferReceipt, [
      {
        key: "verifiedDiversionKg",
        unit: "kg",
        aggregation: "sum",
        derivedFrom: ["amountTransferredKg"],
        when: { disposition: ["Recycled", "Composted"] },
      },
      {
        key: "disposalKg",
        unit: "kg",
        aggregation: "sum",
        derivedFrom: ["amountTransferredKg"],
      },
    ]);
    expect(metricOutputProblems(halfConditioned)).toHaveLength(1);

    const emptyCondition = withOutputs(upcycleBatch, [
      {
        key: "compostProduced",
        unit: "kg",
        aggregation: "sum",
        derivedFrom: ["outputKg"],
        when: { batchType: [] },
      },
      {
        key: "upcycleOutput",
        unit: "kg",
        aggregation: "sum",
        derivedFrom: ["outputKg"],
        when: { batchType: ["Upcycled product"] },
      },
    ]);
    expect(metricOutputProblems(emptyCondition)).toEqual([
      'compostProduced: its condition on "batchType" names no options',
      'compostProduced (kg) and upcycleOutput (kg) both read "outputKg" with no condition that keeps them apart',
    ]);
  });

  it("refuses a multi-select input as a splitting condition", () => {
    const multiSelectAction: ActionConfig = {
      ...upcycleBatch,
      uiConfig: {
        details: {
          inputs: [
            { key: "outputKg", type: "number" },
            { key: "batchType", type: "select", multiple: true, options: ["Compost", "Upcycled product"] },
          ],
        },
      },
      metricOutputs: [
        {
          key: "compostProduced",
          unit: "kg",
          aggregation: "sum",
          derivedFrom: ["outputKg"],
          when: { batchType: ["Compost"] },
        },
        {
          key: "upcycleOutput",
          unit: "kg",
          aggregation: "sum",
          derivedFrom: ["outputKg"],
          when: { batchType: ["Upcycled product"] },
        },
      ],
    };
    expect(metricOutputProblems(multiSelectAction)).toEqual([
      'compostProduced (kg) and upcycleOutput (kg) both read "outputKg" with no condition that keeps them apart',
    ]);
  });

  it("refuses a type condition that overlaps, or names no real option", () => {
    const overlapping = withOutputs(milestone, [
      {
        key: "installedCapacityKw",
        unit: "kW",
        aggregation: "sum",
        derivedFrom: ["milestoneValue"],
        when: { milestoneType: ["Solar kW installed", "Battery kWh added"] },
      },
      {
        key: "batteryCapacityKwh",
        unit: "kWh",
        aggregation: "sum",
        derivedFrom: ["milestoneValue"],
        when: { milestoneType: ["Battery kWh added"] },
      },
    ]);
    expect(metricOutputProblems(overlapping)).toHaveLength(1);

    const misspelt = withOutputs(milestone, [
      {
        key: "installedCapacityKw",
        unit: "kW",
        aggregation: "sum",
        derivedFrom: ["milestoneValue"],
        when: { milestoneType: ["Solar kW"] },
      },
    ]);
    expect(metricOutputProblems(misspelt)).toEqual([
      'installedCapacityKw: "Solar kW" is not an option of "milestoneType"',
    ]);
  });

  it("lets a percentage read the same number as a count", () => {
    const rated = withOutputs(milestone, [
      { key: "participantsTrained", unit: "people", aggregation: "sum", derivedFrom: ["milestoneValue"] },
      { key: "attendanceRate", unit: "%", aggregation: "avg", derivedFrom: ["milestoneValue"] },
    ]);
    expect(metricOutputProblems(rated)).toEqual([]);
  });

  it("reports malformed outputs instead of throwing a TypeError", () => {
    const missingDerivedFrom = withOutputs(milestone, [
      { key: "installedCapacityKw", unit: "kW", aggregation: "sum" } as unknown as ActionMetricOutput,
    ]);
    expect(metricOutputProblems(missingDerivedFrom)).toEqual(["installedCapacityKw: missing derivedFrom"]);

    const stringDerivedFrom = withOutputs(milestone, [
      {
        key: "installedCapacityKw",
        unit: "kW",
        aggregation: "sum",
        derivedFrom: "milestoneValue",
      } as unknown as ActionMetricOutput,
    ]);
    expect(metricOutputProblems(stringDerivedFrom)).toEqual([
      "installedCapacityKw: derivedFrom must be an array of input keys",
    ]);

    const stringWhenValue = withOutputs(milestone, [
      {
        key: "installedCapacityKw",
        unit: "kW",
        aggregation: "sum",
        derivedFrom: ["milestoneValue"],
        when: { milestoneType: "Solar kW installed" },
      } as unknown as ActionMetricOutput,
      {
        key: "batteryCapacityKwh",
        unit: "kWh",
        aggregation: "sum",
        derivedFrom: ["milestoneValue"],
        when: { milestoneType: ["Battery kWh added"] },
      },
    ]);
    expect(metricOutputProblems(stringWhenValue)).toEqual([
      'installedCapacityKw: its condition on "milestoneType" must be an array of options',
      'installedCapacityKw (kW) and batteryCapacityKwh (kWh) both read "milestoneValue" with no condition that keeps them apart',
    ]);

    const malformedOptions = withOutputs(milestone, [
      {
        key: "capacity",
        unit: "kW",
        aggregation: "sum",
        derivedFrom: ["milestoneValue"],
        when: { milestoneType: [{ toString: null }, ["Solar kW installed"]] },
      } as unknown as ActionMetricOutput,
    ]);
    expect(metricOutputProblems(malformedOptions)).toEqual([
      'capacity: option 0 on "milestoneType" must be a string',
      'capacity: option 1 on "milestoneType" must be a string',
    ]);

    const nonObjectWhen = withOutputs(milestone, [
      {
        key: "installedCapacityKw",
        unit: "kW",
        aggregation: "sum",
        derivedFrom: ["milestoneValue"],
        when: "Solar kW installed",
      } as unknown as ActionMetricOutput,
    ]);
    expect(metricOutputProblems(nonObjectWhen)).toEqual([
      "installedCapacityKw: its condition must be an object mapping select inputs to option arrays",
    ]);

    const nonArrayOutputs = {
      ...milestone,
      metricOutputs: "not-an-array" as unknown as ActionMetricOutput[],
    };
    expect(metricOutputProblems(nonArrayOutputs)).toEqual(["metricOutputs must be an array"]);
  });

  it("pins the exact category splits for waste.transfer_receipt and waste.upcycle_batch", () => {
    const conditionsByKey = (action: ActionConfig) => {
      expect(metricOutputProblems(action)).toEqual([]);
      return Object.fromEntries((action.metricOutputs ?? []).map((output) => [output.key, output.when]));
    };

    expect(conditionsByKey(transferReceipt)).toEqual({
      verifiedDiversionKg: { disposition: ["Recycled", "Composted"] },
      disposalKg: { disposition: ["Landfilled", "Incinerated", "Hazardous disposal"] },
    });
    expect(conditionsByKey(upcycleBatch)).toEqual({
      compostProduced: { batchType: ["Compost"] },
      upcycleOutput: { batchType: ["Upcycled product", "Biochar", "Mulch"] },
    });
  });
});
