import { describe, expect, it, vi } from "vitest";
import { ENCODER_MODEL_ID, ENCODER_REVISION, ENCODER_WEIGHTS } from "../model/encoder-model";
import { HUB_METADATA_URL, HUB_README_URL, readHubMetadata } from "../model/hub-metadata";

// Synthetic responses in the hub API's shape. No test here contacts the hub.
const pinned = {
  id: ENCODER_MODEL_ID,
  sha: ENCODER_REVISION,
  cardData: { license: "apache-2.0" },
  tags: ["license:apache-2.0", "onnx"],
  siblings: [
    { rfilename: ENCODER_WEIGHTS.file, size: 30, lfs: { sha256: ENCODER_WEIGHTS.sha256, size: 30 } },
    { rfilename: "config.json", size: 2 },
  ],
};
const hub = (body: unknown, status = 200) =>
  vi.fn(async (url: string, _init: RequestInit) => (url === HUB_METADATA_URL ? Response.json(body, { status }) : new Response("Use `search_query: ` first\n```js\nexample();\n```\n")));

describe("hub metadata", () => {
  it("reads only the pinned revision, follows no redirect and returns what the sheet records", async () => {
    const fetchHub = hub(pinned);
    await expect(readHubMetadata(fetchHub)).resolves.toMatchObject({
      sha: ENCODER_REVISION,
      license: "apache-2.0",
      licenseTags: ["license:apache-2.0"],
      onnxFiles: [{ file: ENCODER_WEIGHTS.file, size: 30, sha256: ENCODER_WEIGHTS.sha256 }],
      otherFiles: [{ file: "config.json", size: 2 }],
      readmeTransformersJs: "example();\n",
    });
    expect(ENCODER_REVISION).toMatch(/^[0-9a-f]{40}$/);
    expect(fetchHub.mock.calls.map(([url]) => url)).toEqual([HUB_METADATA_URL, HUB_README_URL]);
    for (const [url, init] of fetchHub.mock.calls) {
      expect(url).toContain(`/${ENCODER_REVISION}`);
      expect(init).toMatchObject({ redirect: "error", credentials: "omit" });
    }
  });

  it.each([
    ["another commit", { ...pinned, sha: "0".repeat(40) }, "commit sha is 0000"],
    ["no commit", { ...pinned, sha: undefined }, "commit sha is undefined"],
    ["another model", { ...pinned, id: "someone/else" }, "model id is someone/else"],
    ["other weights", { ...pinned, siblings: [{ rfilename: ENCODER_WEIGHTS.file, lfs: { sha256: "bad" } }] }, "sha256 is bad"],
    ["no weights", { ...pinned, siblings: [] }, "sha256 is undefined"],
  ])("rejects a response for %s without reading further", async (_name, body, message) => {
    const fetchHub = hub(body);
    await expect(readHubMetadata(fetchHub)).rejects.toThrow(message);
    expect(fetchHub).toHaveBeenCalledTimes(1);
  });

  it("rejects an error answer and never retries against the default branch", async () => {
    const fetchHub = hub({ error: "Invalid rev id" }, 404);
    await expect(readHubMetadata(fetchHub)).rejects.toThrow("answered 404");
    expect(fetchHub).toHaveBeenCalledTimes(1);
  });
});
