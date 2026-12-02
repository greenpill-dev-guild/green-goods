import { context, preview } from "./qa-local-commitment";
import { expect, test } from "./qa-test";
for (const id of ["ADM-125", "ADM-140"] as const) {
  test("QA-LOCAL-PREVIEW-" + id + " Review the local promise before creation", async ({ qa }) => {
    await preview(qa, id, await context());
    expect(qa.broadcasts).toEqual([]);
  });
}
