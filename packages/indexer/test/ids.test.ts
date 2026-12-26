import assert from "node:assert/strict";

import {
  getKarmaProjectAccessId,
  getKarmaSyncRecordId,
  getGardenVaultId,
  getGardenVaultIndexId,
  getVaultAddressIndexId,
  getVaultDepositId,
  getVaultEventId,
  getYieldAllocationId,
} from "../src/handlers/ids";

describe("ID helpers", () => {
  const CHAIN = 42161;
  const GARDEN = "0xGardenAddr";
  const ASSET = "0xAssetAddr";

  it("getGardenVaultId normalizes addresses", () => {
    assert.equal(
      getGardenVaultId(CHAIN, GARDEN, ASSET),
      `${CHAIN}-${GARDEN.toLowerCase()}-${ASSET.toLowerCase()}`
    );
  });

  it("getGardenVaultIndexId normalizes garden", () => {
    assert.equal(getGardenVaultIndexId(CHAIN, GARDEN), `${CHAIN}-${GARDEN.toLowerCase()}`);
  });

  it("getVaultDepositId normalizes vault and depositor", () => {
    assert.equal(
      getVaultDepositId(CHAIN, "0xVAULT", "0xDEPOSITOR"),
      `${CHAIN}-0xvault-0xdepositor`
    );
  });

  it("getVaultAddressIndexId normalizes vault", () => {
    assert.equal(getVaultAddressIndexId(CHAIN, "0xVAULT"), `${CHAIN}-0xvault`);
  });

  it("getVaultEventId uses txHash and logIndex", () => {
    assert.equal(getVaultEventId(CHAIN, "0xTX", 5), `${CHAIN}-0xTX-5`);
  });

  it("getVaultEventId handles bigint logIndex", () => {
    assert.equal(getVaultEventId(CHAIN, "0xTX", 5n), `${CHAIN}-0xTX-5`);
  });

  it("getYieldAllocationId uses txHash and logIndex", () => {
    assert.equal(getYieldAllocationId(CHAIN, "0xTX", 3), `${CHAIN}-0xTX-3`);
  });

  it("getKarmaSyncRecordId is chain-aware and replay-safe", () => {
    assert.equal(getKarmaSyncRecordId(CHAIN, "0xTX", 9n), `${CHAIN}-0xTX-9`);
  });

  it("getKarmaProjectAccessId normalizes garden and account", () => {
    assert.equal(
      getKarmaProjectAccessId(CHAIN, GARDEN, "0xACCOUNT"),
      `${CHAIN}-${GARDEN.toLowerCase()}-0xaccount`
    );
  });
});
