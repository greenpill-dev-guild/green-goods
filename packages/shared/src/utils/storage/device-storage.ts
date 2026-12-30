import type { StateStorage } from "zustand/middleware";
import { logger } from "../../modules/app/logger";

/**
 * Local storage read at call time, for a store that must keep working without it: a refused write
 * (a full quota, blocked storage) is logged as `failure`, and the value lasts for this session.
 */
export function createDeviceStorage(failure: string, source: string): StateStorage {
  return {
    getItem: (name) => {
      try {
        return localStorage.getItem(name);
      } catch {
        return null;
      }
    },
    setItem: (name, value) => {
      try {
        localStorage.setItem(name, value);
      } catch (error) {
        logger.warn(failure, { source, error });
      }
    },
    removeItem: (name) => {
      try {
        localStorage.removeItem(name);
      } catch {
        // Storage that cannot be read holds nothing to remove.
      }
    },
  };
}
