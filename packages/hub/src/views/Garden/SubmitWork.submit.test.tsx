import enMessages from "@green-goods/shared/i18n/en";
import { createTestQueryClient } from "@green-goods/shared/testing/query-client";
import { type Action, Domain, type WorkInput } from "@green-goods/shared/types/domain";
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { IntlProvider } from "react-intl";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SubmitWorkPanel } from "./SubmitWork";

const gardenAddress = "0xAbCdEf1234567890aBcDeF1234567890aBcDeF12";
const actionId = "42161-42";

const {
  mockState,
  mockMutate,
  mockToastError,
  mockToastInfo,
  mockToastSuccess,
  mockUseWorkMutation,
  mockValidationFormError,
  mockImageCompressor,
} = vi.hoisted(() => ({
  mockState: {
    actions: [] as Action[],
    actionsLoading: false,
    selectedGarden: null as { id: string; tokenAddress: string; name: string } | null,
    workMutationOptions: null as null | Record<string, unknown>,
    // How the send reads at the next render: pending, settled, and with what.
    mutation: {} as Record<string, unknown>,
  },
  mockMutate: vi.fn(),
  mockToastError: vi.fn(),
  mockToastInfo: vi.fn(),
  mockToastSuccess: vi.fn(),
  mockUseWorkMutation: vi.fn(),
  mockValidationFormError: vi.fn(),
  mockImageCompressor: {
    shouldCompress: vi.fn(() => false),
    compressImages: vi.fn(
      async (files: File[], _options: unknown, onProgress?: (progress: number) => void) => {
        onProgress?.(100);
        return files.map((file) => ({
          file,
          originalSize: file.size,
          compressedSize: file.size,
          compressionRatio: 0,
        }));
      }
    ),
  },
}));

const heicToMocks = vi.hoisted(() => ({
  heicTo: vi.fn(),
  isHeic: vi.fn(),
}));

vi.mock("@green-goods/shared/modules/work/work-submission", () => ({
  validateWorkSubmissionContext: (
    gardenAddress: string | null,
    actionUID: number | null,
    images: File[],
    options?: { minRequired?: number }
  ) => {
    if (!gardenAddress) return ["Garden must be selected before submitting work"];
    if (actionUID === null) return ["Action must be selected before submitting work"];
    const minRequired = options?.minRequired ?? 0;
    if (images.length < minRequired) {
      return [
        minRequired === 1
          ? "At least one media item is required"
          : `At least ${minRequired} media items are required`,
      ];
    }
    return [];
  },
}));

vi.mock("@green-goods/shared/components/Alert", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    Alert: ({
      children,
      action,
      variant,
    }: {
      children: React.ReactNode;
      action?: React.ReactNode;
      variant?: string;
    }) =>
      React.createElement(
        "div",
        { role: variant === "error" ? "alert" : "status" },
        children,
        action
      ),
  };
});

vi.mock("@green-goods/shared/components/Canvas/SheetBody", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    SheetBody: ({ children }: { children: React.ReactNode }) =>
      React.createElement("div", null, children),
  };
});

vi.mock("@green-goods/shared/components/Canvas/SheetFooter", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    SheetFooter: ({ children }: { children: React.ReactNode }) =>
      React.createElement("div", null, children),
  };
});

vi.mock("@green-goods/shared/components/FileUploadField", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    FileUploadField: ({
      onFilesChange,
      currentFiles = [],
      onRemoveFile,
      disabled,
      label,
      helpText,
      accept,
      multiple,
    }: {
      onFilesChange: (files: File[]) => void;
      currentFiles?: File[];
      onRemoveFile?: (index: number) => void;
      disabled?: boolean;
      label?: string;
      helpText?: string;
      accept?: string;
      multiple?: boolean;
    }) =>
      React.createElement(
        "div",
        null,
        label ? React.createElement("label", null, label) : null,
        helpText ? React.createElement("p", null, helpText) : null,
        React.createElement("input", {
          type: "file",
          accept,
          multiple,
          disabled,
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
            onFilesChange(Array.from(event.target.files ?? []));
          },
        }),
        currentFiles.map((file, index) =>
          React.createElement(
            "button",
            {
              key: `${file.name}-${index}`,
              type: "button",
              onClick: () => onRemoveFile?.(index),
            },
            file.name
          )
        )
      ),
  };
});

vi.mock("@green-goods/shared/components/Form/ControlPrimitives", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    NativeSelect: ({
      invalid: _invalid,
      surface: _surface,
      ...props
    }: React.SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean; surface?: string }) =>
      React.createElement("select", props),
    Textarea: ({
      invalid: _invalid,
      surface: _surface,
      ...props
    }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
      invalid?: boolean;
      surface?: string;
    }) => React.createElement("textarea", props),
    TextInput: ({
      invalid: _invalid,
      surface: _surface,
      ...props
    }: React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean; surface?: string }) =>
      React.createElement("input", props),
  };
});

vi.mock("@green-goods/shared/components/Toast/presets/validation", () => ({
  validationToasts: {
    formError: mockValidationFormError,
  },
}));

vi.mock("@green-goods/shared/components/Toast/toast.service", () => ({
  toastService: {
    error: mockToastError,
    info: mockToastInfo,
    success: mockToastSuccess,
  },
}));

vi.mock("@green-goods/shared/hooks/hub-ui/garden/useSubmitWorkController", async () => {
  const submitWorkController = await vi.importActual<
    typeof import("@green-goods/shared/hooks/hub-ui/garden/useSubmitWorkController")
  >("@green-goods/shared/hooks/hub-ui/garden/useSubmitWorkController");
  return {
    getMinRequiredWorkImages: submitWorkController.getMinRequiredWorkImages,
    useSubmitWorkController: submitWorkController.useSubmitWorkController,
  };
});

vi.mock("@green-goods/shared/hooks/auth/useUser", () => ({
  useUser: () => ({ authMode: "wallet", primaryAddress: gardenAddress }),
}));

vi.mock("@green-goods/shared/hooks/blockchain/useBaseLists", () => ({
  useGardens: () => ({
    data: [
      {
        id: gardenAddress,
        name: "Green Goods Community Garden",
        domainMask: 1 << Domain.AGRO,
      },
    ],
  }),
  useActions: () => ({
    data: mockState.actions,
    isLoading: mockState.actionsLoading,
  }),
}));

vi.mock("@green-goods/shared/hooks/garden/useAdminGardenWorkspaceSelection", () => ({
  useAdminGardenWorkspaceSelection: () => ({
    selectedGarden: mockState.selectedGarden,
  }),
}));

vi.mock("@green-goods/shared/hooks/garden/useGardenPermissions", () => ({
  useGardenPermissions: () => ({ canManageGarden: () => true }),
}));

vi.mock("@green-goods/shared/hooks/ui/useMediaQuery", () => ({
  useMediaQuery: () => true,
  useFocusAfterFlip: () => undefined,
}));

vi.mock("@green-goods/shared/hooks/utils/useBeforeUnloadWhilePending", () => ({
  useBeforeUnloadWhilePending: () => undefined,
}));

vi.mock("@green-goods/shared/hooks/utils/useStepFocus", () => ({
  useStepFocus: () => ({ current: null }),
}));

vi.mock("@green-goods/shared/hooks/work/useWorkMutation", () => ({
  useWorkMutation: mockUseWorkMutation,
}));

vi.mock("@green-goods/shared/modules/app/logger", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@green-goods/shared/modules/app/logger")>();
  return {
    ...actual,
    logger: {
      ...actual.logger,
      error: vi.fn(),
    },
  };
});

vi.mock("@green-goods/shared/modules/job-queue/queue-policy", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@green-goods/shared/modules/job-queue/queue-policy")>();
  return {
    ...actual,
    isOfflineTxHash: (txHash: string) => txHash.startsWith("0xoffline_"),
  };
});

vi.mock("@green-goods/shared/modules/work/media-processing", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@green-goods/shared/modules/work/media-processing")>()),
  // Clip metadata is covered by the intake hook's tests; this suite proves flow progression.
  validateWorkVideo: async () => true,
  normalizeWorkMediaFiles: async (files: File[]) => {
    const accepted = [];
    const rejected = [];
    const converted = [];
    for (const file of files) {
      if (file.type === "text/plain") {
        rejected.push({
          file,
          reason: "unsupported",
          metadata: {},
        });
        continue;
      }
      if (file.type === "image/heic" || file.name.endsWith(".heic")) {
        const isHeic = await heicToMocks.isHeic(file);
        if (!isHeic) {
          rejected.push({ file, reason: "unsupported", metadata: {} });
          continue;
        }
        const blob = await heicToMocks.heicTo({
          blob: file,
          type: "image/jpeg",
          quality: 0.85,
        });
        const convertedFile = new File([blob], file.name.replace(/\.[^.]+$/, ".jpg"), {
          type: "image/jpeg",
          lastModified: file.lastModified,
        });
        accepted.push({
          file: convertedFile,
          originalFile: file,
          converted: true,
          metadata: {},
        });
        converted.push({ originalFile: file, file: convertedFile, metadata: {} });
        continue;
      }
      accepted.push({ file, originalFile: file, converted: false, metadata: {} });
    }
    return { accepted, rejected, converted };
  },
}));

vi.mock("@green-goods/shared/providers/Auth", () => ({
  useAuthState: () => ({ isAuthenticated: true, authMode: "wallet" }),
}));

vi.mock("@green-goods/shared/utils/action/parsers", () => ({
  findActionByUID: (actions: Action[], uid: number | null) =>
    uid === null
      ? null
      : (actions.find((action) => Number(action.id.split("-").pop()) === uid) ?? null),
  parseActionUID: (compositeId: string | undefined | null) => {
    if (!compositeId) return null;
    const uid = Number(String(compositeId).split("-").pop());
    return Number.isFinite(uid) ? uid : null;
  },
}));

vi.mock("@green-goods/shared/utils/action/translations", () => ({
  localizeAction: (action: Action) => action,
}));

vi.mock("@green-goods/shared/utils/blockchain/address", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@green-goods/shared/utils/blockchain/address")>();
  return {
    ...actual,
    compareAddresses: (a: string | null | undefined, b: string | null | undefined) =>
      Boolean(a && b && a.toLowerCase() === b.toLowerCase()),
  };
});

vi.mock("@green-goods/shared/utils/navigation/admin-routes", () => ({
  adminRoutes: {
    gardenSettings: () => "/garden/settings",
    review: () => "/review",
  },
}));

vi.mock("@green-goods/shared/utils/work/image-compression", () => ({
  imageCompressor: mockImageCompressor,
}));

function createAction(mediaInfo: Partial<NonNullable<Action["mediaInfo"]>> = {}): Action {
  return {
    id: actionId,
    slug: "agro.site_assessment_before",
    title: "Site Assessment (Before)",
    startTime: 0,
    endTime: 0,
    instructions: "Document site condition before work.",
    capitals: [],
    media: [],
    domain: Domain.AGRO,
    createdAt: 0,
    description: "Before assessment",
    inputs: [
      {
        key: "plot",
        title: "Plot code",
        placeholder: "Plot A",
        type: "text",
        required: true,
        options: [],
      },
    ],
    mediaInfo: {
      title: "Before photos",
      required: true,
      minImageCount: 1,
      maxImageCount: 3,
      ...mediaInfo,
    },
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolver) => {
    resolve = resolver;
  });
  return { promise, resolve };
}

// The flow is a stepper: Action → Media → Details → Review. A single eligible
// action auto-selects and lands on the Media step (the chooser is skipped).
async function clickNext(user: ReturnType<typeof userEvent.setup>) {
  // Next is disabled while media is preparing; wait for it to settle.
  await waitFor(() => expect(screen.getByRole("button", { name: "Next" })).not.toBeDisabled());
  await user.click(screen.getByRole("button", { name: "Next" }));
}

async function fillRequiredField(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText(/Plot code/), "Plot A");
}

// From the Media step, advance through Details (filling the required field) to the
// Review step, where the Submit button lives.
async function advanceToReview(
  user: ReturnType<typeof userEvent.setup>,
  { fill = true }: { fill?: boolean } = {}
) {
  await clickNext(user); // Media → Details
  if (fill) await fillRequiredField(user);
  await clickNext(user); // Details → Review (validates the work form)
}

async function submitWork(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Submit Work" }));
}

function uploadFile(container: HTMLElement, fileName = "before.png", type = "image/png") {
  const input = container.querySelector('input[type="file"]');
  expect(input).not.toBeNull();
  const file = new File(["photo"], fileName, { type });
  fireEvent.change(input as HTMLInputElement, { target: { files: [file] } });
  return file;
}

function setNavigatorOnline(isOnline: boolean) {
  onlineManager.setOnline(isOnline);
  Object.defineProperty(window.navigator, "onLine", {
    configurable: true,
    get: () => isOnline,
  });
}

function TestProviders({ children }: { children: ReactNode }) {
  const queryClient = createTestQueryClient();

  return (
    <QueryClientProvider client={queryClient}>
      <IntlProvider locale="en" messages={enMessages}>
        <MemoryRouter initialEntries={["/review/work/submit"]}>{children}</MemoryRouter>
      </IntlProvider>
    </QueryClientProvider>
  );
}

describe("SubmitWorkPanel submit behavior", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setNavigatorOnline(true);
    mockState.selectedGarden = {
      id: gardenAddress,
      tokenAddress: gardenAddress,
      name: "Green Goods Community Garden",
    };
    mockState.actions = [createAction()];
    mockState.actionsLoading = false;
    mockState.workMutationOptions = null;
    mockState.mutation = {};
    mockUseWorkMutation.mockImplementation((options) => {
      mockState.workMutationOptions = options;
      return {
        mutate: mockMutate,
        isPending: false,
        isSuccess: false,
        isError: false,
        data: undefined,
        error: null,
        lastSubmissionOutcome: null,
        getLastSubmissionOutcome: () => mockState.mutation.lastSubmissionOutcome ?? null,
        reset: vi.fn(),
        ...mockState.mutation,
      };
    });
    heicToMocks.isHeic.mockResolvedValue(false);
    heicToMocks.heicTo.mockResolvedValue(new Blob(["jpeg"], { type: "image/jpeg" }));
    mockImageCompressor.shouldCompress.mockReturnValue(false);
    mockImageCompressor.compressImages.mockImplementation(
      async (files: File[], _options: unknown, onProgress?: (progress: number) => void) => {
        onProgress?.(100);
        return files.map((file) => ({
          file,
          originalSize: file.size,
          compressedSize: file.size,
          compressionRatio: 0,
        }));
      }
    );
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test-preview");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  });

  it("renders a safe missing-garden state without a submit surface", async () => {
    mockState.selectedGarden = null;

    render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    expect(await screen.findByText("Garden not found")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Submit Work" })).not.toBeInTheDocument();
    expect(mockMutate).not.toHaveBeenCalled();
  });

  it("blocks required-media actions before opening the wallet", async () => {
    const user = userEvent.setup();

    render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    // On the Media step (single action auto-selected), advancing without the
    // required photo is gated inline — Details never opens, the mutation never runs.
    await clickNext(user);
    expect(await screen.findByText(/Add at least 1 media item to continue/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Plot code/)).not.toBeInTheDocument();
    expect(mockMutate).not.toHaveBeenCalled();
  });

  it("treats required media with no minImageCount as requiring one image", async () => {
    mockState.actions = [createAction({ required: true, minImageCount: undefined })];
    const user = userEvent.setup();

    render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    // required with no explicit count ⇒ 1 photo; the Media gate enforces it inline.
    await clickNext(user);
    expect(await screen.findByText(/Add at least 1 media item to continue/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Plot code/)).not.toBeInTheDocument();
    expect(mockMutate).not.toHaveBeenCalled();
  });

  it("reports dirty to the host when media is staged, clean again when removed", async () => {
    const onDirtyChange = vi.fn();
    const { container } = render(
      <TestProviders>
        <SubmitWorkPanel layout="page" onDirtyChange={onDirtyChange} />
      </TestProviders>
    );

    // Auto-selecting the only action is one recoverable click — not dirty.
    await waitFor(() => {
      expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    });

    const fileInput = container.querySelector('input[type="file"]');
    expect(fileInput).not.toBeNull();
    const file = new File(["img"], "photo.png", { type: "image/png" });
    fireEvent.change(fileInput as HTMLInputElement, { target: { files: [file] } });

    // Staged media = user-meaningful content → the host's discard guard arms.
    await waitFor(() => {
      expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    });

    fireEvent.click(await screen.findByRole("button", { name: "Remove photo.png" }));
    await waitFor(() => {
      expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    });
  });

  it("restores staged-photo dirtiness after awaiting work is confirmed reverted", async () => {
    const onDirtyChange = vi.fn();
    const panel = () => (
      <TestProviders>
        <SubmitWorkPanel layout="page" onDirtyChange={onDirtyChange} />
      </TestProviders>
    );
    const { container, rerender } = render(panel());
    uploadFile(container, "photo.png", "image/png");
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));
    mockState.mutation = {
      isSuccess: true,
      data: "0xoffline_confirmation-job",
      lastSubmissionOutcome: {
        kind: "awaiting-confirmation",
        txHash: "0xoffline_confirmation-job",
      },
    };
    rerender(panel());
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
    mockState.mutation = { ...mockState.mutation, isSuccess: false, isPending: true };
    rerender(panel());
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    mockState.mutation = {
      ...mockState.mutation,
      isSuccess: false,
      isPending: false,
      isError: true,
      lastSubmissionOutcome: null,
    };
    rerender(panel());
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));
  });

  it("allows optional media actions with minImageCount 0 to submit without images", async () => {
    mockState.actions = [createAction({ required: false, minImageCount: 0 })];
    const user = userEvent.setup();

    render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    await advanceToReview(user);
    await submitWork(user);

    await waitFor(() => {
      expect(mockMutate).toHaveBeenCalledWith({
        draft: expect.objectContaining({ media: [] }),
        images: [],
      });
    });
    expect(mockValidationFormError).not.toHaveBeenCalled();
    expect(mockUseWorkMutation).toHaveBeenLastCalledWith(
      expect.objectContaining({
        authMode: "wallet",
        gardenAddress,
        actionUID: 42,
        userAddress: gardenAddress,
        completeClientFlow: false,
        allowOfflineQueue: false,
      })
    );
  });

  it("blocks required-media actions until the configured minImageCount is met", async () => {
    mockState.actions = [createAction({ required: true, minImageCount: 2 })];
    const user = userEvent.setup();

    const { container } = render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    // One photo, two required ⇒ the count beside the uploader says so, and the
    // Media gate blocks the advance until the minimum is met; the mutation never runs.
    uploadFile(container);
    expect(await screen.findByText("1 of 2 media items")).toBeInTheDocument();
    await clickNext(user);
    expect(await screen.findByText(/Add at least 2 media items to continue/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Plot code/)).not.toBeInTheDocument();
    expect(mockMutate).not.toHaveBeenCalled();

    // The second photo meets the action's requirement: the count says so and Next opens Details.
    uploadFile(container, "after.png");
    expect(await screen.findByText("2 media items added")).toBeInTheDocument();
    await clickNext(user);
    expect(await screen.findByLabelText(/Plot code/)).toBeInTheDocument();
  });

  it("offers supported videos and lets a photo plus video meet the minimum", async () => {
    mockState.actions = [createAction({ required: true, minImageCount: 2 })];
    const user = userEvent.setup();

    const { container } = render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    const picker = container.querySelector('input[type="file"]');
    expect(picker?.getAttribute("accept")).toContain("video/mp4");
    expect(picker?.getAttribute("accept")).toContain("video/webm");
    uploadFile(container);
    uploadFile(container, "walkthrough.mp4", "video/mp4");
    expect(await screen.findByRole("button", { name: "Remove walkthrough.mp4" })).toBeVisible();
    expect(screen.getByText("2 media items added")).toBeInTheDocument();
    await clickNext(user);
    expect(await screen.findByLabelText(/Plot code/)).toBeInTheDocument();
  });

  // The details step over the real work form: when its errors show, and which fields hold Next.
  describe("details step", () => {
    // Every input type the step renders, once required and once optional.
    const DETAIL_TYPES = ["number", "text", "textarea", "select", "band", "multi-select"] as const;
    type DetailType = (typeof DETAIL_TYPES)[number];

    function detailInput(type: DetailType, required: boolean): WorkInput {
      const title = `${required ? "Required" : "Optional"} ${type}`;
      return {
        key: title.replace(/\W+/g, "_").toLowerCase(),
        title,
        placeholder: "",
        type,
        required,
        // An option carries its field's title, so it names one field only.
        options:
          type === "select" || type === "multi-select" ? [`${title} one`, `${title} two`] : [],
        bands: type === "band" ? [`${title} low`, `${title} high`] : undefined,
      };
    }

    const REQUIRED = DETAIL_TYPES.map((type) => detailInput(type, true));
    const OPTIONAL = DETAIL_TYPES.map((type) => detailInput(type, false));

    async function openDetails(user: ReturnType<typeof userEvent.setup>, inputs: WorkInput[]) {
      // Optional media, so Next on the Media step opens Details with nothing staged.
      mockState.actions = [{ ...createAction({ required: false, minImageCount: 0 }), inputs }];
      render(
        <TestProviders>
          <SubmitWorkPanel layout="page" />
        </TestProviders>
      );
      await clickNext(user); // Media → Details
      await screen.findByLabelText("Time Spent (hours)");
    }

    // The control a steward fills, found by the field's own name with or without its mark.
    function field(input: WorkInput) {
      const name = new RegExp(`^${input.title}( \\*)?$`);
      return input.type === "multi-select"
        ? screen.getByRole("group", { name })
        : screen.getByLabelText(name);
    }

    function labelText(input: WorkInput) {
      const label =
        input.type === "multi-select"
          ? field(input).querySelector("legend")
          : document.querySelector(`label[for="${input.key}"]`);
      return label?.textContent;
    }

    async function fill(user: ReturnType<typeof userEvent.setup>, input: WorkInput) {
      if (input.type === "number") await user.type(field(input), "3");
      else if (input.type === "select") await user.selectOptions(field(input), input.options[0]);
      else if (input.type === "band") await user.selectOptions(field(input), input.bands![0]);
      else if (input.type === "multi-select") {
        await user.click(within(field(input)).getByRole("button", { name: input.options[0] }));
      } else await user.type(field(input), "A1");
    }

    it("validates, edits and submits repeating rows with readable review values", async () => {
      const user = userEvent.setup();
      const input: WorkInput = {
        key: "breakdown",
        title: "Category Breakdown",
        type: "repeater",
        required: true,
        options: [],
        placeholder: "",
        repeaterFields: [
          {
            key: "category",
            title: "Category",
            type: "text",
            required: true,
            options: [],
            placeholder: "",
          },
          {
            key: "weight",
            title: "Weight (kg)",
            type: "number",
            required: true,
            options: [],
            placeholder: "",
          },
        ],
      };
      await openDetails(user, [input]);
      expect(
        screen.getByRole("group", { name: /Category Breakdown/ }).querySelector("legend")
      ).toHaveTextContent("*");
      await clickNext(user);
      expect(screen.getByText("This field is required")).toBeVisible();
      await user.click(screen.getByRole("button", { name: /^Add$/ }));
      await user.type(screen.getByLabelText(/Category \*/), "Plastic");
      await clickNext(user);
      expect(screen.getByLabelText(/Weight \(kg\)/)).toHaveAttribute("aria-invalid", "true");
      await user.type(screen.getByLabelText(/Weight \(kg\)/), "12");
      await user.click(screen.getByRole("button", { name: /^Add$/ }));
      await user.click(screen.getByRole("button", { name: "Remove Category Breakdown 2" }));
      await clickNext(user);
      expect(await screen.findByText("Plastic")).toBeVisible();
      expect(screen.getByText("12")).toBeVisible();
      expect(screen.queryByText(/\[object Object\]/)).not.toBeInTheDocument();
      await submitWork(user);
      await waitFor(() => expect(mockMutate).toHaveBeenCalledTimes(1));
      expect(mockMutate.mock.calls[0]?.[0]).toMatchObject({
        draft: { details: { breakdown: [{ category: "Plastic", weight: 12 }] } },
      });
    });

    it("opens with no errors showing and marks only the required fields", async () => {
      const user = userEvent.setup();
      await openDetails(user, [...REQUIRED, ...OPTIONAL]);

      expect(screen.queryAllByRole("alert")).toHaveLength(0);
      for (const input of [...REQUIRED, ...OPTIONAL]) {
        expect(field(input), input.title).not.toHaveAccessibleDescription();
      }
      expect(screen.getByText("* Required field")).toBeVisible();
      // The mark is held to its label by a no-break space.
      for (const input of REQUIRED) expect(labelText(input)).toBe(`${input.title}\u00a0*`);
      for (const input of OPTIONAL) expect(labelText(input)).toBe(input.title);
      expect(document.querySelector('label[for="timeSpentMinutes"]')?.textContent).toBe(
        "Time Spent (hours)"
      );
    });

    it("shows a field's error once the steward has left that field", async () => {
      const user = userEvent.setup();
      await openDetails(user, [...REQUIRED, ...OPTIONAL]);
      const [number, text, , , , chips] = REQUIRED;

      // A value being typed is not judged until its field is left.
      await user.type(field(number), "-4");
      expect(screen.queryAllByRole("alert")).toHaveLength(0);
      await user.tab();
      await waitFor(() => expect(field(number)).toHaveAccessibleDescription("Enter 0 or more"));

      // Focus landed on the next field; leaving it empty for a chip flags it in turn.
      expect(field(text)).toHaveFocus();
      const chip = within(field(chips)).getByRole("button", { name: chips.options[0] });
      await user.click(chip);
      await waitFor(() =>
        expect(field(text)).toHaveAccessibleDescription("This field is required")
      );

      // The chips are cleared again, and flagged only once focus leaves their group.
      await user.click(chip);
      expect(field(chips)).not.toHaveAccessibleDescription();
      await user.click(screen.getByLabelText("Feedback"));
      await waitFor(() =>
        expect(field(chips)).toHaveAccessibleDescription("This field is required")
      );

      expect(screen.getAllByRole("alert")).toHaveLength(3);
    });

    it("shows every required field's error after Next and stays on the step", async () => {
      const user = userEvent.setup();
      await openDetails(user, [...REQUIRED, ...OPTIONAL]);

      await clickNext(user);

      await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(REQUIRED.length));
      for (const input of REQUIRED) {
        expect(field(input), input.title).toHaveAccessibleDescription("This field is required");
      }
      for (const input of OPTIONAL) {
        expect(field(input), input.title).not.toHaveAccessibleDescription();
      }
      // The steward is taken to the first field that needs a value.
      expect(field(REQUIRED[0])).toHaveFocus();
      expect(screen.queryByRole("button", { name: "Submit Work" })).not.toBeInTheDocument();
    });

    it("takes focus into a chip group when that is the field that needs a value", async () => {
      const user = userEvent.setup();
      const chips = detailInput("multi-select", true);
      await openDetails(user, [chips]);

      await clickNext(user);

      const first = within(field(chips)).getByRole("button", { name: chips.options[0] });
      await waitFor(() => expect(first).toHaveFocus());
      expect(field(chips)).toHaveAccessibleDescription("This field is required");
    });

    it("moves on once every required field has a value, with every optional one empty", async () => {
      const user = userEvent.setup();
      await openDetails(user, [...REQUIRED, ...OPTIONAL]);

      for (const input of REQUIRED) await fill(user, input);
      await clickNext(user);
      await submitWork(user);

      await waitFor(() => expect(mockMutate).toHaveBeenCalledTimes(1));
      const { details } = mockMutate.mock.calls[0][0].draft;
      expect(details).toMatchObject({
        required_number: 3,
        required_text: "A1",
        required_select: "Required select one",
        required_multi_select: ["Required multi-select one"],
      });
      // An empty number is no value, not NaN.
      expect(details.optional_number).toBeUndefined();
    });

    it("submits a comma as a decimal and refuses a number it can't read one way", async () => {
      const user = userEvent.setup();
      const number = detailInput("number", true);
      await openDetails(user, [number]);
      const time = screen.getByLabelText("Time Spent (hours)");
      const refusal = "Enter a number like 1.5 or 1500, with up to two decimals";

      await user.type(field(number), "1,500");
      await user.type(time, "1,500");
      await clickNext(user);
      await waitFor(() => expect(field(number)).toHaveAccessibleDescription(refusal));
      expect(time).toHaveAccessibleDescription(refusal);
      expect(screen.queryByRole("button", { name: "Submit Work" })).not.toBeInTheDocument();

      for (const input of [field(number), time]) {
        await user.clear(input);
        await user.type(input, "1,5");
      }
      await clickNext(user);
      expect(await screen.findByText("1.5 h")).toBeVisible();
      await submitWork(user);

      await waitFor(() => expect(mockMutate).toHaveBeenCalledTimes(1));
      expect(mockMutate.mock.calls[0][0].draft).toMatchObject({
        timeSpentMinutes: 90,
        details: { required_number: 1.5 },
      });
    });

    it("opens clean again once the step has been left and reopened", async () => {
      const user = userEvent.setup();
      await openDetails(user, REQUIRED);

      await clickNext(user); // Details holds: every required field is empty
      await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(REQUIRED.length));

      await user.click(screen.getByRole("button", { name: "Back" }));
      await clickNext(user); // Media → Details

      await screen.findByLabelText("Time Spent (hours)");
      expect(screen.queryAllByRole("alert")).toHaveLength(0);
    });
  });

  it("submits through the shared mutation when required media is present", async () => {
    const user = userEvent.setup();

    const { container } = render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    const file = uploadFile(container);
    await advanceToReview(user);
    await submitWork(user);

    await waitFor(() => {
      expect(mockMutate).toHaveBeenCalledWith({
        draft: expect.objectContaining({
          actionUID: 42,
          details: expect.objectContaining({ plot: "Plot A" }),
          media: [file],
          title: "Site Assessment (Before)",
        }),
        images: [file],
      });
    });
  });

  it("does not submit just by reaching the review step", async () => {
    const user = userEvent.setup();

    const { container } = render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    uploadFile(container);
    await advanceToReview(user);

    expect(await screen.findByRole("button", { name: "Submit Work" })).toBeInTheDocument();
    expect(mockMutate).not.toHaveBeenCalled();
  });

  it("does not submit an optional-media action when review is reached with no files", async () => {
    mockState.actions = [createAction({ required: false, minImageCount: 0 })];
    const user = userEvent.setup();

    const { container } = render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    await advanceToReview(user);

    expect(await screen.findByRole("button", { name: "Submit Work" })).toBeEnabled();
    const form = container.querySelector("form");
    expect(form).not.toBeNull();
    fireEvent.submit(form as HTMLFormElement);
    expect(mockMutate).not.toHaveBeenCalled();
  });

  it("compresses normalized media before submitting", async () => {
    const user = userEvent.setup();
    const compressedFile = new File(["compressed"], "large-compressed.jpg", {
      type: "image/jpeg",
    });
    mockImageCompressor.shouldCompress.mockReturnValue(true);
    mockImageCompressor.compressImages.mockResolvedValue([
      {
        file: compressedFile,
        originalSize: 12 * 1024 * 1024,
        compressedSize: compressedFile.size,
        compressionRatio: 99,
      },
    ]);

    const { container } = render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    const rawFile = uploadFile(container, "large.png", "image/png");

    await waitFor(() => {
      expect(mockImageCompressor.compressImages).toHaveBeenCalledWith(
        [rawFile],
        expect.objectContaining({
          maxSizeMB: 0.8,
          maxWidthOrHeight: 2048,
          initialQuality: 0.8,
          useWebWorker: true,
        }),
        expect.any(Function)
      );
    });

    await advanceToReview(user);
    await submitWork(user);

    await waitFor(() => {
      expect(mockMutate).toHaveBeenCalledWith({
        draft: expect.objectContaining({
          media: [compressedFile],
        }),
        images: [compressedFile],
      });
    });
  });

  it("normalizes HEIC media before submitting", async () => {
    heicToMocks.isHeic.mockResolvedValue(true);
    const user = userEvent.setup();

    const { container } = render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    uploadFile(container, "garden.heic", "image/heic");

    await waitFor(() => {
      expect(heicToMocks.heicTo).toHaveBeenCalled();
    });

    await advanceToReview(user);
    await submitWork(user);

    await waitFor(() => {
      expect(mockMutate).toHaveBeenCalledWith({
        draft: expect.objectContaining({
          media: [expect.objectContaining({ name: "garden.jpg", type: "image/jpeg" })],
        }),
        images: [expect.objectContaining({ name: "garden.jpg", type: "image/jpeg" })],
      });
    });
  });

  it("blocks action switches and cancel while media is preparing", async () => {
    mockState.actions = [
      createAction(),
      {
        ...createAction(),
        id: "42161-43",
        slug: "agro.site_assessment_after",
        title: "Site Assessment (After)",
      },
    ];
    const user = userEvent.setup();
    const compressedFile = new File(["compressed"], "large-compressed.jpg", {
      type: "image/jpeg",
    });
    const compression =
      createDeferred<
        Array<{
          file: File;
          originalSize: number;
          compressedSize: number;
          compressionRatio: number;
        }>
      >();
    mockImageCompressor.shouldCompress.mockReturnValue(true);
    mockImageCompressor.compressImages.mockImplementation(
      async (_files: File[], _options: unknown, onProgress?: (progress: number) => void) => {
        onProgress?.(20);
        return compression.promise;
      }
    );

    const { container } = render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    // Two eligible actions → chooser shown; select one (select-in-place) then Next
    // to enter the Media step.
    await user.click(screen.getByRole("option", { name: /Site Assessment \(Before\)/ }));
    await clickNext(user);
    uploadFile(container, "large.png", "image/png");

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    });

    act(() => {
      compression.resolve([
        {
          file: compressedFile,
          originalSize: 12 * 1024 * 1024,
          compressedSize: compressedFile.size,
          compressionRatio: 99,
        },
      ]);
    });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Back" })).not.toBeDisabled();
      expect(screen.getByRole("button", { name: "Next" })).not.toBeDisabled();
    });
  });

  it("rejects unsupported media before the shared mutation is called", async () => {
    const user = userEvent.setup();

    const { container } = render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    uploadFile(container, "notes.txt", "text/plain");

    expect(
      await screen.findByText("That file is not a supported photo or video.")
    ).toBeInTheDocument();
    expect(mockToastInfo).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Some files were not added",
      })
    );

    // No valid image was added, so advancing from Media is gated and the
    // mutation never runs.
    await clickNext(user);
    expect(await screen.findByText(/Add at least 1 media item to continue/)).toBeInTheDocument();
    expect(mockMutate).not.toHaveBeenCalled();
  });

  it("does not report success when the shared mutation returns an offline queue hash", async () => {
    // The mutation settles as a success, but with a queued stand-in for a hash.
    mockState.mutation = {
      isSuccess: true,
      data: "0xoffline_stranded",
      lastSubmissionOutcome: { kind: "queued", txHash: "0xoffline_stranded" },
    };

    render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    act(() => {
      const handleSuccess = mockState.workMutationOptions?.onSuccess as
        | ((txHash: string) => void)
        | undefined;
      handleSuccess?.("0xoffline_stranded");
    });

    expect(mockToastError).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Work was not submitted",
        message: "Reconnect and submit again from the Hub so the transaction can be confirmed.",
        context: "admin work submission",
      })
    );
    expect(mockToastSuccess).not.toHaveBeenCalled();
    // Nothing was sent, so the flow does not end on Done.
    expect(screen.queryByRole("button", { name: "Done" })).not.toBeInTheDocument();
  });

  it("blocks offline admin submissions instead of queuing them", async () => {
    mockState.actions = [createAction({ required: false, minImageCount: 0 })];
    setNavigatorOnline(false);
    const user = userEvent.setup();

    render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    await advanceToReview(user);
    await submitWork(user);

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "You're offline",
          message: "Reconnect to the internet before submitting work.",
          context: "admin work submission",
        })
      );
    });
    expect(mockMutate).not.toHaveBeenCalled();
  });

  it("says each stage of the send in the Review's status row", async () => {
    mockState.actions = [createAction({ required: false, minImageCount: 0 })];
    const user = userEvent.setup();

    render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );
    await advanceToReview(user);
    expect(screen.getByText("Submits this work for review")).toBeInTheDocument();

    mockState.mutation = { isPending: true };
    act(() => {
      const onProgress = mockState.workMutationOptions?.onProgress as
        | ((stage: string, message: string) => void)
        | undefined;
      onProgress?.("uploading", "Uploading media...");
    });

    expect(screen.getByText("Submitting the work")).toBeInTheDocument();
    expect(screen.getByText("Uploading media...")).toBeInTheDocument();

    mockState.mutation = {};
    act(() => {
      const onSettled = mockState.workMutationOptions?.onSettled as (() => void) | undefined;
      onSettled?.();
    });

    expect(screen.queryByText("Uploading media...")).not.toBeInTheDocument();
  });

  it("says a sent submission in the Review's status row, not in a toast", async () => {
    mockState.actions = [createAction({ required: false, minImageCount: 0 })];
    const user = userEvent.setup();
    // A new element each time: the same one would not render again.
    const panel = () => (
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    const { rerender } = render(panel());
    await advanceToReview(user);
    const txHash = `0x${"ab".repeat(32)}`;
    mockState.mutation = {
      isSuccess: true,
      data: txHash,
      lastSubmissionOutcome: { kind: "direct", txHash },
    };
    act(() => {
      const handleSuccess = mockState.workMutationOptions?.onSuccess as
        | ((txHash: string) => void)
        | undefined;
      handleSuccess?.(txHash);
    });
    rerender(panel());

    expect(screen.getByText("Work submitted successfully")).toBeInTheDocument();
    expect(mockToastSuccess).not.toHaveBeenCalled();
    // What was sent is a record now: no section reopens for editing.
    const edits = screen.getAllByRole("button", { name: /^Edit / });
    expect(edits.length).toBeGreaterThan(0);
    for (const edit of edits) expect(edit).toBeDisabled();
  });

  it("auto-selects the only eligible action and lands on the Media step", async () => {
    render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    // Single action → no chooser; auto-selected onto the Media step. The Plot code
    // field lives on the later Details step, so it is not visible yet.
    expect(await screen.findByRole("button", { name: "Next" })).toBeInTheDocument();
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Plot code/)).not.toBeInTheDocument();
  });

  it("shows the action chooser when multiple actions are eligible", async () => {
    mockState.actions = [
      createAction(),
      {
        ...createAction(),
        id: "42161-43",
        slug: "agro.site_assessment_after",
        title: "Site Assessment (After)",
      },
    ];
    const user = userEvent.setup();

    render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    expect(screen.getAllByRole("option")).toHaveLength(2);
    expect(screen.queryByLabelText(/Plot code/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("option", { name: /Site Assessment \(After\)/ }));

    // Select-in-place: the chooser stays on the Action step with the card marked;
    // the footer Next then advances to Media (chooser gone).
    expect(screen.getByRole("option", { name: /Site Assessment \(After\)/ })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(screen.getAllByRole("option")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
  });

  it("shows a loading state instead of the empty state while actions load", async () => {
    mockState.actions = [];
    mockState.actionsLoading = true;

    render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    expect(
      screen.queryByText("No actions available for this garden's domains")
    ).not.toBeInTheDocument();
  });

  it("pins step titles in ActionFlowShell and preserves media requirement and action title meta lines", async () => {
    mockState.actions = [
      {
        ...createAction({ title: "Upload Photos", required: false, minImageCount: 0 }),
        title: "Tree Planting",
        details: { title: "Planting Details", description: "", feedbackPlaceholder: "" },
        inputs: [],
      },
    ];
    const user = userEvent.setup();

    const { container } = render(
      <TestProviders>
        <SubmitWorkPanel layout="page" />
      </TestProviders>
    );

    // Single eligible action skips straight to Media.
    expect(await screen.findByRole("button", { name: "Next" })).toBeInTheDocument();
    const stepHeader = container.querySelector('[data-region="action-flow-step-header"]');
    const stepBody = container.querySelector('[data-region="action-flow-body"]');
    expect(stepHeader).not.toBeNull();
    expect(stepBody).not.toBeNull();
    expect(within(stepHeader as HTMLElement).getByRole("heading", { level: 2 })).toHaveTextContent(
      "Upload Photos"
    );
    expect(within(stepBody as HTMLElement).getByText("Media optional")).toBeInTheDocument();
    expect(stepBody?.querySelector('[data-component="FlowStepHeader"]')).toBeNull();

    // Advance to Details: pinned step title updates and action title renders in body.
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(within(stepHeader as HTMLElement).getByRole("heading", { level: 2 })).toHaveTextContent(
      "Planting Details"
    );
    expect(within(stepBody as HTMLElement).getByText("Tree Planting")).toBeInTheDocument();
    expect(stepBody?.querySelector('[data-component="FlowStepHeader"]')).toBeNull();
  });
});
