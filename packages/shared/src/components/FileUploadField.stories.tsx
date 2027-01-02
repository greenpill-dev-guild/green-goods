import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import {
  FIXTURE_IMAGE_AGROFORESTRY,
  FIXTURE_IMAGE_BANNER,
  FIXTURE_IMAGE_EDU,
  FIXTURE_IMAGE_WASTE,
} from "../../.storybook/fixtures";
import { stagedWorkPhoto } from "../../.storybook/workPhotoFixtures";
import { FileUploadField } from "./FileUploadField";

const PREVIEW_FILES = [
  stagedWorkPhoto("garden-team-photo.jpg", 842_000, FIXTURE_IMAGE_BANNER),
  stagedWorkPhoto("seedling-closeup.jpg", 1_480_000, FIXTURE_IMAGE_AGROFORESTRY),
];

const INTERACTIVE_PREVIEW_FILES = [
  stagedWorkPhoto("garden-overview.jpg", 842_000, FIXTURE_IMAGE_EDU),
  stagedWorkPhoto("compost-bed.jpg", 1_240_000, FIXTURE_IMAGE_WASTE),
];

async function expectDecodedPreviews(canvas: ReturnType<typeof within>, expectedCount: number) {
  await waitFor(() => {
    const previews = canvas.getAllByRole("img") as HTMLImageElement[];
    expect(previews).toHaveLength(expectedCount);
    for (const preview of previews) {
      expect(preview.complete).toBe(true);
      expect(preview.naturalWidth).toBeGreaterThan(0);
    }
  });
}

function StatefulPreview({
  initialFiles,
  multiple = true,
}: {
  initialFiles: File[];
  multiple?: boolean;
}) {
  const [files, setFiles] = useState<File[]>(initialFiles);

  return (
    <FileUploadField
      label="Garden media"
      helpText="Upload images that document work completed in the field."
      accept="image/*"
      multiple={multiple}
      currentFiles={files}
      onFilesChange={setFiles}
      onRemoveFile={(index) => setFiles((current) => current.filter((_, item) => item !== index))}
    />
  );
}

const meta: Meta<typeof FileUploadField> = {
  title: "Shared/Form/FileUploadField",
  component: FileUploadField,
  tags: ["autodocs", "storybook-ci"],
  argTypes: {
    accept: {
      control: "text",
      description: "Accepted file input pattern.",
    },
    multiple: {
      control: "boolean",
      description: "Allow selecting more than one file.",
    },
    showPreview: {
      control: "boolean",
      description: "Show a preview list of currently selected files.",
    },
    compress: {
      control: "boolean",
      description: "Enable image compression before calling onFilesChange.",
    },
    disabled: {
      control: "boolean",
      description: "Disable the trigger button and hidden input.",
    },
    label: {
      control: "text",
      description: "Optional field label.",
    },
    helpText: {
      control: "text",
      description: "Optional helper copy displayed under the label.",
    },
    currentFiles: {
      control: false,
      description: "Currently attached files shown in the preview list.",
    },
    onFilesChange: {
      control: false,
      description: "Called with the next selected file list.",
    },
    onRemoveFile: {
      control: false,
      description: "Called when a previewed file is removed.",
    },
  },
};

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    label: "Attach evidence",
    helpText: "PNG, JPG, or WebP. Keep uploads under 10MB.",
    accept: "image/*",
    multiple: true,
    showPreview: true,
    onFilesChange: fn(),
  },
};

export const WithPreview: Story = {
  args: {
    label: "Garden media",
    helpText: "Upload images that document work completed in the field.",
    accept: "image/*",
    multiple: true,
    showPreview: true,
    onFilesChange: fn(),
  },
  render: () => <StatefulPreview initialFiles={PREVIEW_FILES} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText("garden-team-photo.jpg")).toBeVisible();
    await expect(canvas.getByText("seedling-closeup.jpg")).toBeVisible();
    await expectDecodedPreviews(canvas, 2);
  },
};

export const SingleFileNoPreview: Story = {
  args: {
    label: "Upload agreement",
    helpText: "PDF or image upload accepted.",
    accept: ".pdf,image/*",
    multiple: false,
    showPreview: false,
    onFilesChange: fn(),
  },
};

export const Disabled: Story = {
  args: {
    label: "Upload media",
    helpText: "Uploads are locked while the submission is being processed.",
    accept: "image/*",
    multiple: true,
    disabled: true,
    onFilesChange: fn(),
  },
};

export const InteractivePreview: Story = {
  args: {
    label: "Garden media",
    helpText: "Upload images that document work completed in the field.",
    accept: "image/*",
    multiple: true,
    showPreview: true,
    onFilesChange: fn(),
  },
  render: () => <StatefulPreview initialFiles={INTERACTIVE_PREVIEW_FILES} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText("garden-overview.jpg")).toBeVisible();
    await expectDecodedPreviews(canvas, 2);
    const removeButtons = canvas.getAllByRole("button", { name: /remove/i });
    await userEvent.click(removeButtons[0]);
    await expect(canvas.queryByText("garden-overview.jpg")).not.toBeInTheDocument();
    await expect(canvas.getByText("compost-bed.jpg")).toBeVisible();
    await expectDecodedPreviews(canvas, 1);
  },
};
