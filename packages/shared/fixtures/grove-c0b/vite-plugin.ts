import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

/** What the page loads. manifest.json and package.py are for the extension package only. */
const PAGE_FILES = ["index.html", "fixture.js", "offline.js"];
const LINK_ID = "grove-c0b-link";

// index.html also serves the website, so only the installed App shows the link. It sits outside
// #root and above the boot screen, so it still opens the page when the App itself cannot start.
// An open sheet or dialog hides it, because it would cover the sheet's own buttons on a phone.
const LINK_STYLE = `
#${LINK_ID} { display: none; }
html[data-boot-presentation="pwa"]:not(:has([role="dialog"], [role="alertdialog"])) #${LINK_ID} {
  display: block;
  position: fixed;
  z-index: 10000;
  left: 12px;
  bottom: calc(env(safe-area-inset-bottom, 0px) + 84px);
}
#${LINK_ID} a {
  display: flex;
  align-items: center;
  min-height: 44px;
  padding: 0 16px;
  border: 1px solid;
  border-radius: 9999px;
  background: Canvas;
  color: CanvasText;
  font: 500 14px/20px system-ui, sans-serif;
  text-decoration: none;
}
`;

const read = (name: string) =>
  readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), name));

/**
 * Adds the Grove C0b storage fixture to a site's build output, byte for byte, under `directory`.
 * `appLink` also puts its link in the App's shell, which the App's worker keeps for offline opens.
 * The Vite configs decide which builds get it: alpha only (PRD-1657).
 */
export function groveC0bFixturePlugin({
  directory,
  appLink = false,
}: {
  directory: string;
  appLink?: boolean;
}): Plugin {
  return {
    name: "green-goods-grove-c0b-fixture",
    apply: "build",
    generateBundle() {
      for (const name of PAGE_FILES) {
        this.emitFile({ type: "asset", fileName: `${directory}/${name}`, source: read(name) });
      }
    },
    transformIndexHtml() {
      if (!appLink) return [];
      return [
        { tag: "style", children: LINK_STYLE, injectTo: "head" },
        {
          tag: "div",
          attrs: { id: LINK_ID },
          children: read("app-link.html").toString("utf8"),
          injectTo: "body",
        },
      ];
    },
  };
}
