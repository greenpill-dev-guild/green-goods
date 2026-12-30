/**
 * @vitest-environment happy-dom
 *
 * A flow's status row names its progress bar after its title, so a screen reader says what
 * is progressing, not only how far.
 */
// TEST-QUALITY: allow-small-test-file - the bar's name is the one contract this row adds beyond its text

import { describe, expect, it } from "vitest";
import { FlowStatusRow } from "../../../components/Layout/FlowStatusRow";
import { render, screen } from "../../test-utils";

describe("FlowStatusRow", () => {
  it("names its progress bar after the row's title, and draws none without progress", () => {
    const view = render(
      <FlowStatusRow tone="info" busy title="Sending removals" description="2 of 4" progress={50} />
    );
    expect(screen.getByRole("progressbar", { name: "Sending removals" })).toHaveAttribute(
      "aria-valuenow",
      "50"
    );

    view.rerender(<FlowStatusRow tone="success" title="Removed" description="4 of 4" />);
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});
