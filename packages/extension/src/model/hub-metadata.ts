import { ENCODER_MODEL_ID, ENCODER_REVISION, ENCODER_WEIGHTS } from "./encoder-model";

interface HubModel {
  id?: string;
  sha?: string;
  lastModified?: string;
  cardData?: { license?: string };
  tags?: string[];
  safetensors?: { parameters?: Record<string, number>; total?: number };
  siblings?: Array<{ rfilename: string; size?: number; lfs?: { sha256?: string; size?: number } }>;
}

// Both URLs name the pinned commit. The bare `api/models/<id>` describes whatever `main` is today.
export const HUB_METADATA_URL = `https://huggingface.co/api/models/${ENCODER_MODEL_ID}/revision/${ENCODER_REVISION}?blobs=true`;
export const HUB_README_URL = `https://huggingface.co/${ENCODER_MODEL_ID}/raw/${ENCODER_REVISION}/README.md`;

// Reads the model's public metadata at the pinned revision and throws unless the hub describes
// exactly that commit and those weights. A redirect (a renamed repository) is refused, not followed.
export async function readHubMetadata(fetchHub: (url: string, init: RequestInit) => Promise<Response> = (url, init) => fetch(url, init)) {
  const read = async (url: string) => {
    const response = await fetchHub(url, { cache: "no-store", credentials: "omit", redirect: "error" });
    if (!response.ok) throw new Error(`hub metadata: ${url} answered ${response.status}`);
    return response;
  };
  const body = (await (await read(HUB_METADATA_URL)).json()) as HubModel;
  const expect = (name: string, actual: unknown, expected: unknown) => {
    if (actual !== expected) throw new Error(`hub metadata: ${name} is ${String(actual)}, not the pinned ${String(expected)}`);
  };
  expect("model id", body.id, ENCODER_MODEL_ID);
  expect("commit sha", body.sha, ENCODER_REVISION);
  const siblings = body.siblings ?? [];
  const weights = siblings.find((sibling) => sibling.rfilename === ENCODER_WEIGHTS.file);
  expect(`${ENCODER_WEIGHTS.file} sha256`, weights?.lfs?.sha256, ENCODER_WEIGHTS.sha256);

  const readme = await (await read(HUB_README_URL)).text();
  return {
    id: body.id,
    sha: body.sha,
    lastModified: body.lastModified ?? null,
    license: body.cardData?.license ?? null,
    licenseTags: (body.tags ?? []).filter((tag) => tag.startsWith("license:")),
    safetensors: body.safetensors ?? null,
    onnxFiles: siblings.filter((sibling) => sibling.rfilename.startsWith("onnx/")).map((sibling) => ({ file: sibling.rfilename, size: sibling.size ?? sibling.lfs?.size ?? null, sha256: sibling.lfs?.sha256 ?? null })),
    otherFiles: siblings.filter((sibling) => /^(config|tokenizer|tokenizer_config|special_tokens_map)\.json$/.test(sibling.rfilename)).map((sibling) => ({ file: sibling.rfilename, size: sibling.size ?? null })),
    readmePrefixLines: readme.split("\n").filter((line) => /search_(query|document):/.test(line)).slice(0, 12),
    readmeTransformersJs: readme.match(/```(?:js|javascript)\n([\s\S]*?)```/)?.[1] ?? null,
  };
}
