declare global {
  /**
   * Chromium PWA install prompt (not in standard DOM lib types).
   * @see https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeinstallprompt_event
   */
  interface BeforeInstallPromptEvent extends Event {
    readonly platforms: string[];
    readonly userChoice: Promise<{
      outcome: "accepted" | "dismissed";
      platform: string;
    }>;
    prompt(): Promise<void>;
  }
}

// Ensures file is treated as a module
export {};
