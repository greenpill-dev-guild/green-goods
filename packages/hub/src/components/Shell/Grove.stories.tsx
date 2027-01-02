import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";
import { withCanvasFrame } from "../../../../shared/.storybook/decorators";
import { CanvasRouteFrame } from "../Layout/CanvasRouteFrame";
import { GroveHeader } from "./Grove";

const meta = {
  title: "Admin/Shell/Grove",
  component: GroveHeader,
  tags: ["autodocs", "storybook-ci"],
  decorators: [
    (Story) => (
      <CanvasRouteFrame>
        <Story />
      </CanvasRouteFrame>
    ),
    withCanvasFrame({ heightClassName: "min-h-[160px]", workspace: "review" }),
  ],
} satisfies Meta<typeof GroveHeader>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Overview: Story = {
  args: { onManage: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("heading", { name: "Grove" })).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Manage Grove" }));
    await expect(args.onManage).toHaveBeenCalledOnce();
  },
};

export const Management: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("heading", { name: "Manage Grove" })).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Manage Grove" })).toBeNull();
  },
};
