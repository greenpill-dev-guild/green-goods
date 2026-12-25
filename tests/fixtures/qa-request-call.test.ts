import { describe, expect, it } from "vitest";
import { encodeFunctionData, zeroAddress, zeroHash, type Abi } from "viem";
import pooling from "../../packages/contracts/abis/ICommitmentPoolingModule.json";
import { acceptsGardenRequest } from "./qa-request-call";

const request = {
  poolId: 5n,
  cycleId: 8n,
  commitmentSeriesId: 0n,
  creationRequestKey: zeroHash,
  direction: 1,
  commitmentType: 0,
  claimType: 0,
  claimMode: 1,
  contributorPolicy: 0,
  onBehalfOf: zeroAddress,
  domainTags: [],
  requirements: [{ actionUID: 0n, requiredCount: 1 }],
  unitLabel: "hours",
  targetUnits: 1n,
  requiresAssessment: false,
  dueDate: 100n,
  metadataCID: "example",
  needUID: zeroHash,
  counterCommitmentId: 0n,
  confirmers: [],
  confirmationThreshold: 1,
  protocolFallbackEnabled: false,
  consideration: { rail: 0, source: zeroAddress, token: zeroAddress, amount: 0n },
  declaredUnitValue: 0n,
  declaredValueBasis: "",
};
function accepts(change: Partial<typeof request> = {}) {
  const data = encodeFunctionData({
    abi: pooling as Abi,
    functionName: "createCommitment",
    args: [{ ...request, ...change }],
  });
  return acceptsGardenRequest(data, 5n, 8n, 0n);
}
describe("protocol Request creation scope", () => {
  it("accepts a single institutional Request, including action UID zero", () =>
    expect(accepts()).toBe(true));
  it.each([
    { claimType: 1 },
    { poolId: 6n },
    { cycleId: 9n },
    { claimMode: 0 },
    { direction: 0 },
    { targetUnits: 2n },
    { unitLabel: "visits" },
    { requirements: [{ actionUID: 1n, requiredCount: 1 }] },
    { consideration: { ...request.consideration, amount: 1n } },
  ])("refuses a different creation term %o", (change) => expect(accepts(change)).toBe(false));
});
