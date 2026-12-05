import { expect, type Page } from "@playwright/test";
import { activeInjection } from "../fixtures/qa-injection";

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
  const post = async (body: { query: string; variables: Record<string, unknown> }) => {
    const response = await page.request.post(endpoint, { data: body });
    expect(response.ok()).toBe(true);
    return response.json();
  };
  // A case running with injected state (GREEN_GOODS_QA_INJECT=1) reads what its page reads.
  const injection = activeInjection();
  const result = injection
    ? await injection.answer(endpoint, document, variables, post)
    : await post({ query: document, variables });
  expect(result.errors).toBeUndefined();
  return result.data as T;
}
