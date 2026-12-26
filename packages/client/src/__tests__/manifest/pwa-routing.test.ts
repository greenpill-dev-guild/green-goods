import { describe, expect, it } from "vitest";
import {
  APP_ROUTES,
  PWA_APP_SCOPE,
  PWA_DEV_SERVICE_WORKER_SCRIPT,
  PUBLIC_PWA_ORIGIN,
  PWA_MANIFEST_ID,
  createPwaRoutingConfig,
} from "../../config/pwaRouting";

describe("PWA routing manifest config", () => {
  it("names the production site as the App's public home", () => {
    expect(PUBLIC_PWA_ORIGIN).toBe("https://www.greengoods.app");
  });

  it("serves the dev service worker from the origin root, not relative to nested routes", () => {
    expect(PWA_DEV_SERVICE_WORKER_SCRIPT.startsWith("/")).toBe(true);
    expect(PWA_DEV_SERVICE_WORKER_SCRIPT).toBe("/dev-sw.js?dev-sw");
  });

  it("keeps browser-origin PWA ownership under /home with stable app identity", () => {
    const config = createPwaRoutingConfig(false);

    expect(config.assetBasePath).toBe("/");
    expect(config.manifestId).toBe(PWA_MANIFEST_ID);
    expect(config.manifestScope).toBe(PWA_APP_SCOPE);
    expect(config.serviceWorkerScriptUrl).toBe("/sw.js");
    expect(config.startUrl).toBe("/home/");
    expect(config.startUrl.startsWith(config.manifestScope)).toBe(true);
    expect(APP_ROUTES.home.startsWith(config.manifestScope)).toBe(true);
    expect(config.shortcutUrl(APP_ROUTES.home)).toBe("/home/");
    expect(config.shortcutUrl(APP_ROUTES.garden)).toBe("/home/garden");
    expect(config.shortcutUrl(APP_ROUTES.profile)).toBe("/home/profile");
  });

  it("keeps IPFS builds relative while mapping app routes through the hash router", () => {
    const config = createPwaRoutingConfig(true);

    expect(config.assetBasePath).toBe("./");
    expect(config.manifestId).toBe(PWA_MANIFEST_ID);
    expect(config.manifestScope).toBe("./");
    expect(config.serviceWorkerScriptUrl).toBe("./sw.js");
    expect(config.startUrl).toBe("./#/home");
    expect(config.shortcutUrl(APP_ROUTES.garden)).toBe("./#/home/garden");
    expect(config.shortcutUrl(APP_ROUTES.profile)).toBe("./#/home/profile");
  });
});
