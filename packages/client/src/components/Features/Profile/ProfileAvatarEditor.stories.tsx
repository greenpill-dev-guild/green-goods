import { DEFAULT_CHAIN_ID } from "@green-goods/shared/config/default-chain";
import { useOnlineStatus } from "@green-goods/shared/hooks/app/useOnlineStatus";
import {
  useProfileAvatarEditor,
  useResolvedProfileAvatar,
} from "@green-goods/shared/hooks/profile/useProfileAvatar";
import type { Address } from "@green-goods/shared/types/domain";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, mocked, screen, userEvent, within } from "storybook/test";
import {
  FIXTURE_IMAGE_AGROFORESTRY,
  FIXTURE_IMAGE_BANNER,
  FIXTURE_IMAGE_PROFILE,
  STORYBOOK_NOW_SECONDS,
} from "../../../../../shared/.storybook/fixtures";
import { ProfileAvatarEditor } from "./ProfileAvatarEditor";
import { resetHookMocks } from "../../../../../shared/.storybook/moduleMocks";
import { stagedWorkPhoto } from "../../../../../shared/.storybook/workPhotoFixtures";

const ACCOUNT = "0x2aa64E6d80390F5C017F0313cB908051BE2FD35e" as Address;
const FALLBACK_AVATAR = FIXTURE_IMAGE_BANNER;

type Editor = ReturnType<typeof useProfileAvatarEditor>;
type Resolved = ReturnType<typeof useResolvedProfileAvatar>;

// The draft is one of the shared Storybook fixture photos, as a JPEG file on the phone.
const DRAFT_FILE = stagedWorkPhoto("garden-portrait.jpg", 0, FIXTURE_IMAGE_AGROFORESTRY);

function editor(overrides: Partial<Editor> = {}): Editor {
  return {
    uploadPolicy: null,
    address: ACCOUNT,
    record: null,
    draft: null,
    stage: "idle" as Editor["stage"],
    error: null,
    isSaving: false,
    save: fn(async () => undefined) as unknown as Editor["save"],
    clear: fn(async () => undefined) as unknown as Editor["clear"],
    continueAfterReconnect: fn(
      async () => undefined
    ) as unknown as Editor["continueAfterReconnect"],
    discardDraft: fn(async () => undefined) as unknown as Editor["discardDraft"],
    refetch: fn(async () => undefined) as unknown as Editor["refetch"],
    ...overrides,
  };
}

function resolved(source: "app" | "fallback"): Resolved {
  return {
    avatarUri: source === "app" ? FIXTURE_IMAGE_PROFILE : FALLBACK_AVATAR,
    source,
    record: null,
    isLoading: false,
    error: null,
  } as Resolved;
}

const savedDraft = {
  chainId: DEFAULT_CHAIN_ID,
  address: ACCOUNT,
  fileData: null,
  action: "set" as const,
  updatedAt: STORYBOOK_NOW_SECONDS * 1000,
  file: DRAFT_FILE,
};

function withAvatar({
  source = "fallback",
  online = true,
  ...overrides
}: Partial<Editor> & { source?: "app" | "fallback"; online?: boolean } = {}) {
  return () => {
    mocked(useProfileAvatarEditor).mockReturnValue(editor(overrides));
    mocked(useResolvedProfileAvatar).mockReturnValue(resolved(source));
    mocked(useOnlineStatus).mockReturnValue(online);
    return resetHookMocks(useProfileAvatarEditor, useResolvedProfileAvatar, useOnlineStatus);
  };
}

async function openSheet(name = "Profile Photo") {
  await userEvent.click(await screen.findByRole("button", { name: "Edit Profile Photo" }));
  return within(await screen.findByRole("dialog", { name }));
}

/**
 * The profile photo sheet at the half tier (DL-014, DL-028). Four regions hold still across every
 * state: the shared header (title only), an 80px preview of the current photo, the fallback, or
 * the unpublished draft, a two-line status slot (the privacy notice by default), and the shared
 * bar with at most two actions (DL-016): Choose Photo when none is set; Replace Photo over an
 * outlined red Remove Photo once one is; Try Again over Choose a Different Photo when a chosen
 * photo failed to publish, with the draft's own discard control beside its pill. Remove asks
 * through the shared confirmation stacked over the sheet. The editor hooks are mocked per story.
 */
const meta: Meta<typeof ProfileAvatarEditor> = {
  title: "Client/Sheets/ProfileAvatarEditor",
  component: ProfileAvatarEditor,
  tags: ["autodocs", "storybook-ci"],
  parameters: { layout: "fullscreen" },
  globals: { viewport: { value: "mobile" } },
  args: { fallbackAvatar: FALLBACK_AVATAR },
  decorators: [
    (Story) => (
      <div className="flex min-h-[640px] justify-center p-6">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof ProfileAvatarEditor>;

export const ChoosePhoto: Story = {
  beforeEach: withAvatar(),
  play: async () => {
    const sheet = await openSheet();
    await expect(sheet.getByRole("button", { name: "Choose Photo" })).toBeVisible();
    await expect(sheet.queryByRole("button", { name: "Remove Photo" })).not.toBeInTheDocument();
  },
};

export const PhotoSet: Story = {
  beforeEach: withAvatar({ source: "app" }),
  play: async () => {
    const sheet = await openSheet();
    const replace = sheet.getByRole("button", { name: "Replace Photo" });
    const remove = sheet.getByRole("button", { name: "Remove Photo" });
    await expect(remove).toHaveAttribute("data-emphasis", "secondary");
    await expect(remove).toHaveAttribute("data-tone", "danger");
    await expect(replace.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      remove.getBoundingClientRect().top
    );
  },
  parameters: { a11y: { test: "todo" } },
};

export const RemoveConfirm: Story = {
  beforeEach: withAvatar({ source: "app" }),
  play: async () => {
    const sheet = await openSheet();
    await expect(sheet.getByRole("img", { name: "Your current profile photo" })).toBeVisible();
    await userEvent.click(sheet.getByRole("button", { name: "Remove Photo" }));
    const confirm = within(
      await screen.findByRole("alertdialog", { name: "Remove profile photo?" })
    );
    const confirmRemove = confirm.getByRole("button", { name: "Remove Photo" });
    await expect(confirmRemove).toHaveAttribute("data-emphasis", "primary");
    await expect(confirmRemove).toHaveAttribute("data-tone", "danger");
    await expect(confirm.getByRole("button", { name: "Keep Photo" })).toBeVisible();
  },
  parameters: { a11y: { test: "todo" } },
};

export const Uploading: Story = {
  beforeEach: withAvatar({ isSaving: true, stage: "uploading" as Editor["stage"] }),
  play: async () => {
    const sheet = await openSheet();
    await expect(sheet.getByRole("button", { name: "Uploading photo…" })).toHaveAttribute(
      "aria-busy",
      "true"
    );
  },
};

export const DraftToRetry: Story = {
  beforeEach: withAvatar({ draft: savedDraft as Editor["draft"] }),
  play: async () => {
    const sheet = await openSheet();
    await expect(sheet.getByText("This draft photo has not been published.")).toBeVisible();
    await expect(sheet.getByRole("img", { name: "Unpublished profile photo draft" })).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Try Again" })).toBeEnabled();
    await expect(sheet.getByRole("button", { name: "Choose a Different Photo" })).toBeVisible();
    // The draft's discard control sits beside its pill, not in the bar (DL-028).
    const discard = sheet.getByRole("button", { name: "Discard Draft" });
    await expect(discard).toHaveAttribute("data-tone", "danger");
    await expect(discard.closest('[data-component="SheetActions"]')).toBeNull();
    await expect(
      sheet.getByRole("button", { name: "Try Again" }).closest('[data-component="SheetActions"]')
    ).not.toBeNull();
  },
};

export const RestoreFailed: Story = {
  beforeEach: withAvatar({ source: "app", error: new Error("draft restore failed") }),
  play: async () => {
    const sheet = await openSheet();
    await expect(sheet.getByRole("alert")).toHaveTextContent(/could not restore/i);
    await expect(sheet.getByRole("button", { name: "Replace Photo" })).toHaveAttribute(
      "aria-invalid",
      "true"
    );
  },
  parameters: { a11y: { test: "todo" } },
};

export const DraftWhileOffline: Story = {
  beforeEach: withAvatar({ draft: savedDraft as Editor["draft"], online: false }),
  play: async () => {
    const sheet = await openSheet();
    await expect(sheet.getByRole("button", { name: "Reconnect to publish" })).toBeDisabled();
  },
};
