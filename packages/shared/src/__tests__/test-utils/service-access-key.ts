import type { ServiceAccessKey } from "../../modules/commitment-pooling/service-access-types";

/** The booking the voucher tests read and act on. */
export const key: ServiceAccessKey = {
  sourceChainId: 42161,
  coreModule: "0x0000000000000000000000000000000000000100",
  commitmentId: 1024n,
  buyer: "0x0000000000000000000000000000000000000200",
};
