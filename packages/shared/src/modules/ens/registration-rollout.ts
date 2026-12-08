let enabled = false;
const listeners = new Set<() => void>();

export const isEnsRegistrationEnabled = () => enabled;

export function subscribeToEnsRegistration(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setEnsRegistrationEnabled(value: boolean) {
  if (enabled === value) return;
  enabled = value;
  for (const listener of listeners) listener();
}
