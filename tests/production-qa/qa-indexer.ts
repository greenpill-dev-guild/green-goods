import { expect, type Page } from "@playwright/test";

export async function deployedIndexer(page: Page) {
  const endpoint = () =>
    page.evaluate(
      () =>
        performance
          .getEntriesByType("resource")
          .map((r) => new URL(r.name))
          .find(
            (u) =>
              u.protocol === "https:" &&
              u.hostname === "indexer.hyperindex.xyz" &&
              u.pathname.endsWith("/v1/graphql")
          )?.href
    );
  await expect
    .poll(endpoint, { message: "the deployed website's indexer", timeout: 30_000 })
    .toBeTruthy();
  return (await endpoint())!;
}

export async function query<T>(
  page: Page,
  endpoint: string,
  document: string,
  variables: Record<string, string | string[]>
): Promise<T> {
  const response = await page.request.post(endpoint, { data: { query: document, variables } });
  expect(response.ok()).toBe(true);
  const result = await response.json();
  expect(result.errors).toBeUndefined();
  return result.data;
}
