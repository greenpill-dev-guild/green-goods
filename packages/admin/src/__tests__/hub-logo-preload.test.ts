// TEST-QUALITY: allow-small-test-file - one cross-file contract between index.html and ConnectPrompt.tsx for the Hub connect logo preload.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const adminRoot = resolve(__dirname, "../..");
const html = readFileSync(resolve(adminRoot, "index.html"), "utf8");
const connectPromptPath = resolve(adminRoot, "src/components/Layout/ConnectPrompt.tsx");
const connectPrompt = readFileSync(connectPromptPath, "utf8");

const PRELOAD_HREF = /\bhref="%BASE_URL%([^"]+)"/;
const PROMPT_SRC = /\bsrc=\{`\$\{import\.meta\.env\.BASE_URL\}([^`]+)`\}/;

const linkTags = html.match(/<link\b[^>]*>/g) ?? [];
const imgTags = connectPrompt.match(/<img\b[^>]*>/g) ?? [];
const isImagePreload = (tag: string) => /\brel="preload"/.test(tag) && /\bas="image"/.test(tag);
const preloadTag = linkTags.find(isImagePreload);
const logoImgTag = imgTags.find((tag) => tag.includes('data-testid="hub-connect-logo"'));

describe("Hub connect logo preload", () => {
  it("preloads the same logo image that ConnectPrompt renders", () => {
    const preloadImage = preloadTag?.match(PRELOAD_HREF)?.[1];
    const promptImage = logoImgTag?.match(PROMPT_SRC)?.[1];

    expect(preloadImage).toBeTruthy();
    expect(promptImage).toBe(preloadImage);
    if (preloadImage) {
      expect(existsSync(resolve(adminRoot, "public", preloadImage))).toBe(true);
    }
  });

  it("sets high fetch priority on both the preload link and the ConnectPrompt img", () => {
    expect(preloadTag).toMatch(/\bfetchpriority="high"/);
    expect(logoImgTag).toMatch(/\bfetchPriority="high"/);
  });
});
