/** @vitest-environment happy-dom */

import type { Address, Work } from "@green-goods/shared/types/domain";
import enMessages from "@green-goods/shared/i18n/en.json";
import { IntlProvider } from "react-intl";
import { describe, expect, it } from "vitest";
import { SubmissionDetails } from "@/views/Garden/WorkDetail/SubmissionDetails";
import { renderWithProviders, screen } from "../test-utils";

const GARDENER = "0x1111111111111111111111111111111111111111" as Address;
const GARDEN = "0x2222222222222222222222222222222222222222" as Address;

const work: Work = {
  id: "work-1",
  title: "Weekly waste collection",
  actionUID: 7,
  gardenerAddress: GARDENER,
  gardenAddress: GARDEN,
  feedback: "",
  metadata: "{}",
  media: [],
  createdAt: 1_700_000_000_000,
  status: "pending",
};

describe("SubmissionDetails", () => {
  it.each(["en", "pt", "es"])("formats the submission timestamp in %s", (locale) => {
    renderWithProviders(
      <IntlProvider locale={locale} messages={enMessages}>
        <SubmissionDetails work={work} gardenName="North Beds Garden" metadata={null} />
      </IntlProvider>
    );
    const expected = new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(work.createdAt);
    expect(screen.getByText(expected)).toBeInTheDocument();
  });

  it("shows the promise unit when the upload counts toward one", () => {
    renderWithProviders(
      <SubmissionDetails
        work={work}
        gardenName="North Beds Garden"
        actionTitle="Food waste pickup"
        metadata={null}
        promiseUnits="25 buckets"
      />
    );
    expect(screen.getByText("Counts as")).toBeInTheDocument();
    expect(screen.getByText("25 buckets")).toBeInTheDocument();
  });

  it("says nothing about a unit when the work is not linked to a promise", () => {
    renderWithProviders(
      <SubmissionDetails
        work={work}
        gardenName="North Beds Garden"
        actionTitle="Food waste pickup"
        metadata={null}
      />
    );
    expect(screen.queryByText("Counts as")).not.toBeInTheDocument();
  });

  it("says nothing about a unit when the linked promise has none", () => {
    renderWithProviders(
      <SubmissionDetails
        work={work}
        gardenName="North Beds Garden"
        actionTitle="Food waste pickup"
        metadata={null}
        promiseUnits=""
      />
    );
    expect(screen.queryByText("Counts as")).not.toBeInTheDocument();
    expect(screen.getByText("Food waste pickup")).toBeInTheDocument();
  });

  it("shows the unit with the gardener's note", () => {
    renderWithProviders(
      <SubmissionDetails
        work={{ ...work, feedback: "Four buckets from the north lane." }}
        gardenName="North Beds Garden"
        actionTitle="Food waste pickup"
        metadata={null}
        promiseUnits="25 buckets"
      />
    );
    expect(screen.getByText("25 buckets")).toBeInTheDocument();
    expect(screen.getByText("Four buckets from the north lane.")).toBeInTheDocument();
  });
});
