import { commitmentPoolingKeys } from "@green-goods/shared/config/query-keys/commitment-pooling";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import type { Meta, StoryObj } from "@storybook/react";
import { daysAgo } from "../../../../../../shared/.storybook/fixtures";
import { STORY_JOAO, storyCommitmentDialog } from "../poolStoryFixtures";
import { CommitmentTimeline } from "./CommitmentTimeline";

const dialog = storyCommitmentDialog();
const [latest] = dialog.events;

const meta: Meta<typeof CommitmentTimeline> = {
  title: "Admin/Pool/CommitmentTimeline",
  component: CommitmentTimeline,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          'Everything that has happened to a commitment, newest first, in the words a member would use. Steward language never appears here: a dispute reads as a review. Each event reads in the viewer\'s own time (PRD-1025 D3): "Today, 3:42 PM", "Yesterday", a weekday this week, then the date and time, with the year only when it isn\'t this one; one "Times in" label names the zone, and hovering a time shows the full moment.',
      },
    },
  },
  args: { events: dialog.events },
  decorators: [
    (Story) => (
      <div className="max-w-xl p-4" data-tone="garden">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof CommitmentTimeline>;

export const Recorded: Story = {};

function ReviewedReasons({ children }: { children: ReactNode }) {
  const [client] = useState(() => {
    const cache = new QueryClient();
    cache.setQueryData(commitmentPoolingKeys.reason("story-dispute"), {
      version: 1,
      reason: "The delivery record is missing.",
    });
    cache.setQueryData(commitmentPoolingKeys.reason("story-resolution"), {
      version: 1,
      reason: "The steward checked the signed delivery record.",
    });
    return cache;
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

export const ReviewedAndKept: Story = {
  decorators: [
    (Story) => (
      <ReviewedReasons>
        <Story />
      </ReviewedReasons>
    ),
  ],
  args: {
    events: [
      { ...latest, id: "e-6", eventType: "FULFILLED", actor: STORY_JOAO, timestamp: daysAgo(0) },
      {
        ...latest,
        id: "e-5",
        eventType: "DISPUTE_RESOLVED",
        data: "story-resolution",
        actor: STORY_JOAO,
        timestamp: daysAgo(1),
      },
      {
        ...latest,
        id: "e-4",
        eventType: "DISPUTED",
        data: "story-dispute",
        actor: STORY_JOAO,
        timestamp: daysAgo(2),
      },
      ...dialog.events,
    ],
  },
};

export const NothingYet: Story = {
  args: { events: [] },
};
