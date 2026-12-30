/** @vitest-environment happy-dom */
import type { Work } from "@green-goods/shared/types/domain";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { IntlProvider } from "react-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

const queue = vi.hoisted(() => ({
  row: null as Element | null,
  answer: { url: null as string | null, count: 0 },
}));
const ref = (element: Element | null) => {
  queue.row = element;
};
vi.mock("@green-goods/shared/hooks/work/useQueuedWorkMedia", () => ({
  useQueuedWorkThumbnail: () => ({ ref, ...queue.answer }),
}));
vi.mock("@green-goods/shared/hooks/ens/useAddressDisplayName", () => ({
  useAddressDisplayName: () => ({ display: "0x11" }),
}));

import { MinimalWorkCard } from "../../components/Cards/Work/MinimalWorkCard";
import { PendingRowCard } from "../../views/Home/WorkDashboard/PendingRowCard";
import type { PendingRow } from "../../views/Home/WorkDashboard/buildPendingRows";

const work = (media: string[] = []) =>
  ({
    id: "job-1",
    title: "Mulched the beds",
    actionUID: 1,
    gardenerAddress: "0x1111111111111111111111111111111111111111",
    gardenAddress: "0x2222222222222222222222222222222222222222",
    feedback: "",
    metadata: "{}",
    media,
    createdAt: 1,
    status: "offline",
  }) as Work;
const pendingRow = (media?: string[]) =>
  ({
    type: "work",
    id: "job-1",
    work: work(media),
    discardable: false,
    card: {
      kind: "upload",
      pill: "To upload",
      title: "Mulched the beds",
      meta: "Saved today",
      status: "Ready",
    },
  }) as unknown as PendingRow;
const show = (card: ReactNode) =>
  render(
    <IntlProvider locale="en" onError={() => {}}>
      {card}
    </IntlProvider>
  ).container;
const photo = (container: Element) => container.querySelector("img")?.getAttribute("src");

beforeEach(() => {
  queue.row = null;
  queue.answer = { url: null, count: 0 };
});

describe.each([
  ["Pending", (media?: string[]) => <PendingRowCard row={pendingRow(media)} onOpen={() => {}} />],
  ["work", (media?: string[]) => <MinimalWorkCard work={work(media)} onClick={() => {}} />],
])("a queued work's %s row", (_name, card) => {
  it("shows its text before its photo, and is the element the queue watches", () => {
    const container = show(card());
    expect(screen.getByText("Mulched the beds")).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
    expect(queue.row).toBe(container.querySelector(".gg-item-row"));
  });

  it("shows the queue's photo, and prefers the record's own once it has one", () => {
    queue.answer = { url: "blob:queued", count: 5 };
    expect(photo(show(card()))).toBe("blob:queued");
    expect(photo(show(card(["https://photos.example/a.jpg"])))).toBe(
      "https://photos.example/a.jpg"
    );
  });
});

it("counts every queued file on the work row while only one is read", () => {
  queue.answer = { url: "blob:queued", count: 5 };
  expect(show(<MinimalWorkCard work={work()} onClick={() => {}} />).textContent).toContain(
    "5 media items"
  );
});
