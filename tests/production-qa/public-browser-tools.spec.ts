import type { Page } from "@playwright/test";
import { blocked, expect, test } from "./qa-test";

test.use({ identity: "visitor" });

const describePage = "green_goods_describe_public_page";
const navigate = "green_goods_navigate_public_route";
type Tool = { name: string };
type Registry = {
  getTools(): Promise<Tool[]>;
  executeTool(tool: Tool, input: Record<string, string>): Promise<string>;
  registerTool(tool: Tool, options: { signal: AbortSignal }): void | Promise<void>;
};
type PublicDocument = Document & { modelContext: Registry };

function toolNames(page: Page) {
  return page.evaluate(async () =>
    (await (document as PublicDocument).modelContext.getTools()).map((tool) => tool.name).sort()
  );
}

function invoke(page: Page, name: string, input: Record<string, string> = {}) {
  return page.evaluate(
    async ({ name, input }) => {
      const registry = (document as PublicDocument).modelContext;
      const tool = (await registry.getTools()).find((tool) => tool.name === name);
      if (!tool) throw new Error("Missing public tool: " + name);
      return JSON.parse(await registry.executeTool(tool, input));
    },
    { name, input }
  );
}

async function browseToGardens(page: Page) {
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.locator('a[href="/gardens"]').click();
  await expect(page).toHaveURL(new URL("/gardens", page.url()).href);
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
}

test("PUB-061 Public navigation works in an ordinary browser without WebMCP", async ({ qa }) => {
  await qa.browser.context.addInitScript(() => {
    for (const host of [document, navigator])
      Object.defineProperty(host, "modelContext", { value: undefined });
  });
  const page = await qa.openSite("/actions");
  await browseToGardens(page);
});

test.describe("Native browser tools", () => {
  test.use({ webMcpBrave: true });

  test("PUB-061 Brave lists the public tools, limits navigation and recovers after partial registration", async ({
    qa,
  }) => {
    const page = await qa.openSite("/actions");
    if (
      !(await page.evaluate(
        () => typeof (document as PublicDocument).modelContext?.getTools === "function"
      ))
    ) {
      blocked("this Brave build needs document.modelContext with native tool discovery");
    }
    await expect.poll(() => toolNames(page)).toEqual([describePage, navigate]);
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
    const headings = await page.locator("h1, h2").allTextContents();
    const summary = await invoke(page, describePage);
    expect(summary).toEqual({
      status: "ok",
      path: "/actions",
      title: await page.title(),
      description: expect.any(String),
      headings: headings
        .map((h) => h.trim().replace(/\s+/g, " "))
        .filter(Boolean)
        .slice(0, 8),
      publicOnly: true,
    });
    const initialUrl = page.url();
    for (const route of ["/admin", "https://example.invalid/"]) {
      const result = await invoke(page, navigate, { route });
      expect(result).toMatchObject({ status: "rejected" });
      expect(result.allowedRoutes).not.toContain(route);
      expect(page.url()).toBe(initialUrl);
    }
    // The successful tool reloads the document. Some browsers tear down its execution context
    // before returning the response. The committed navigation is the observable result.
    await Promise.all([
      page.waitForURL(new URL("/glossary", initialUrl).href),
      invoke(page, navigate, { route: "/glossary" }).catch((error: Error) => {
        if (!error.message.includes("Execution context was destroyed")) throw error;
      }),
    ]);
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();

    // Fail only the second registration on the next load. The first tool still registers
    // in Brave, so an empty native list after the failure proves rollback.
    await page.addInitScript((name) => {
      if (sessionStorage.getItem("qa-webmcp-attempted")) return;
      const registry = (document as PublicDocument).modelContext;
      const register = registry.registerTool.bind(registry);
      registry.registerTool = (tool, options) => {
        if (tool.name !== name) return register(tool, options);
        sessionStorage.setItem("qa-webmcp-attempted", "1");
        options.signal.addEventListener(
          "abort",
          () => {
            document.documentElement.dataset.qaRegistrationAborted = "true";
          },
          { once: true }
        );
        throw new Error("Controlled QA registration failure");
      };
    }, navigate);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-qa-registration-aborted", "true");
    await expect.poll(() => toolNames(page)).toEqual([]);
    await browseToGardens(page);
    await page.reload();
    await expect.poll(() => toolNames(page)).toEqual([describePage, navigate]);
    expect(await invoke(page, describePage)).toMatchObject({ path: "/gardens", publicOnly: true });
  });
});
