/** @vitest-environment node */
import { beforeEach, describe, expect, it } from "vitest";
import { PICKER_HANDOFF_MAX_AGE_MS, pickerHandoff } from "../../../modules/work/picker-handoff";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => void values.delete(key),
    setItem: (key, value) => void values.set(key, value),
  };
}

// The earlier page opened the camera at 1000; the phone closed it and this page started at 9000.
const OPENED = 1_000;
const PAGE_STARTED = 9_000;
const NOW = 10_000;

describe("pickerHandoff", () => {
  let storage: Storage;
  beforeEach(() => {
    storage = memoryStorage();
  });

  it("reports a picker an earlier page opened and never saw return, once, to its own flow", () => {
    pickerHandoff.begin("work", "camera", storage, OPENED);

    expect(pickerHandoff.takeLost("proof", storage, NOW, PAGE_STARTED)).toBeNull();
    // Coming back to the front, or leaving, does not erase what the earlier page left.
    pickerHandoff.end(storage, PAGE_STARTED);
    expect(pickerHandoff.takeLost("work", storage, NOW, PAGE_STARTED)).toEqual({
      source: "camera",
      ageMs: NOW - OPENED,
    });
    expect(pickerHandoff.takeLost("work", storage, NOW, PAGE_STARTED)).toBeNull();
  });

  it("never reports a picker this page opened, and clears it when it returns", () => {
    pickerHandoff.begin("proof", "gallery", storage, PAGE_STARTED + 500);
    expect(pickerHandoff.takeLost("proof", storage, NOW, PAGE_STARTED)).toBeNull();

    pickerHandoff.end(storage, PAGE_STARTED);
    // A reload after this cannot read the returned picker as a closed app.
    expect(pickerHandoff.takeLost("proof", storage, NOW + 1, NOW)).toBeNull();
  });

  it("drops a handoff too old to explain this start, and an unreadable one", () => {
    pickerHandoff.begin("work", "documents", storage, OPENED);
    expect(
      pickerHandoff.takeLost("work", storage, OPENED + PICKER_HANDOFF_MAX_AGE_MS + 1, PAGE_STARTED)
    ).toBeNull();

    storage.setItem("gg:media-picker-handoff", '{"surface":"work","source":"drone"}');
    expect(pickerHandoff.takeLost("work", storage, NOW, PAGE_STARTED)).toBeNull();
    expect(storage.length).toBe(0);
  });

  it("stays quiet when storage refuses writes, as in some private windows", () => {
    const refusing: Storage = {
      ...memoryStorage(),
      setItem: () => {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      },
    };

    expect(() => pickerHandoff.begin("work", "camera", refusing, OPENED)).not.toThrow();
    expect(pickerHandoff.takeLost("work", refusing, NOW, PAGE_STARTED)).toBeNull();
    expect(() => pickerHandoff.end(refusing, PAGE_STARTED)).not.toThrow();
  });
});
