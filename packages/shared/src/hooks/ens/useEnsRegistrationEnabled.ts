import { useSyncExternalStore } from "react";
import {
  isEnsRegistrationEnabled,
  subscribeToEnsRegistration,
} from "../../modules/ens/registration-rollout";

const disabled = () => false;

export function useEnsRegistrationEnabled(): boolean {
  return useSyncExternalStore(subscribeToEnsRegistration, isEnsRegistrationEnabled, disabled);
}
