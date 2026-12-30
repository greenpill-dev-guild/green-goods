/**
 * Comprehensive navigator polyfills for Vitest environment.
 * Ensures clipboard, serviceWorker, and other browser-only APIs exist during tests.
 *
 * Safe to import in both jsdom and node environments — all polyfills
 * are guarded behind a `typeof navigator !== "undefined"` check.
 */

const noopAsync = async () => void 0;
const noop = () => undefined;

if (typeof navigator !== "undefined") {
  if (!("clipboard" in navigator)) {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      enumerable: true,
      value: {
        writeText: noopAsync,
        readText: async () => "",
      },
    });
  }

  if (!("languages" in navigator)) {
    Object.defineProperty(navigator, "languages", {
      configurable: true,
      enumerable: true,
      value: ["en-US"],
    });
  }

  if (!("permissions" in navigator)) {
    Object.defineProperty(navigator, "permissions", {
      configurable: true,
      enumerable: true,
      value: {
        query: noopAsync,
      },
    });
  }

  if (!("serviceWorker" in navigator)) {
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      enumerable: true,
      value: {
        register: noopAsync,
        ready: Promise.resolve({
          pushManager: {
            subscribe: noopAsync,
          },
        }),
        getRegistrations: async () => [],
        getRegistration: async () => undefined,
        addEventListener: noop,
        removeEventListener: noop,
      },
    });
  }

  if (!("onLine" in navigator)) {
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      enumerable: true,
      value: true,
      writable: true,
    });
  }

  if (!("geolocation" in navigator)) {
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      enumerable: true,
      value: {
        getCurrentPosition: noop,
        watchPosition: noop,
        clearWatch: noop,
      },
    });
  }

  if (!("storage" in navigator)) {
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      enumerable: true,
      value: {
        estimate: () =>
          Promise.resolve({
            quota: 1024 * 1024 * 100, // 100MB
            usage: 1024 * 1024 * 20, // 20MB
          }),
        persist: () => Promise.resolve(true),
        persisted: () => Promise.resolve(true),
      },
    });
  }
}

export {};
