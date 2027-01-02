import { DEFAULT_CHAIN_ID } from "@green-goods/shared/config/default-chain";
import { queryKeys } from "@green-goods/shared/config/query-keys/registry";
import type { Address } from "@green-goods/shared/types/domain";
import type { GardenRole } from "@green-goods/shared/utils/blockchain/garden-roles";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import {
  withDataRouter,
  withSeededQueryClient,
  withWagmi,
} from "../../../../shared/.storybook/decorators";
import { AddMembersDialog, type AddMembersDialogProps } from "./AddMembersDialog";
import type { StagedMember } from "./addMembersEntry";

// Fictional people. Rosa gardens here; Kofi stewards (which also made him an
// evaluator and a gardener); the other two are new to the garden.
const ROSA = "0x18c4a9f3b2d1e0f9a8b7c6d5e4f3a2b1c0d9ea67" as Address;
const KOFI = "0xa5e1f0c2b3d4e5f60718293a4b5c6d7e8f901ee0" as Address;
const NEW_A = "0xc2d4e6f8a0b1c3d5e7f9a1b2c3d4e5f6a7b8f0c1" as Address;
const NEW_B = "0x7f3e2d1c0b9a8f7e6d5c4b3a29181716151413f2" as Address;
const NEW_C = "0x9d3a6b4c7e2f1a5b9c8d7e6f4a3b2c1d0e9f8a76" as Address;
const GARDEN = "0x0a1b2c3d4e5f60718293a4b5c6d7e8f901234567" as Address;

const roleMembers: Record<GardenRole, Address[]> = {
  owner: [],
  steward: [KOFI],
  evaluator: [KOFI],
  gardener: [KOFI, ROSA],
  funder: [],
  community: [],
};

const NOTHING_LANDED = {
  added: [],
  alreadyHeld: [],
  refused: [],
  notSent: [],
  notBatchable: [],
  unknown: [],
};

// A rail that can send a list under one signature, with nothing unsettled.
const listedBatch = {
  account: GARDEN,
  hold: null,
  saved: [],
  lastReadAt: 0,
  isSettlingHold: false,
  checkAgain: fn(async () => undefined),
  moveOn: fn(async () => undefined),
  available: true,
  signaturesFor: (roles: readonly GardenRole[]) => Math.ceil(roles.length / 10),
  add: fn(async () => NOTHING_LANDED),
} satisfies AddMembersDialogProps["batch"];

const body = () => within(document.body);

async function enter(address: Address) {
  const input = await body().findByLabelText(/Ethereum address or ENS name/);
  await userEvent.clear(input);
  await userEvent.click(input);
  await userEvent.paste(address);
}

async function pickRole(role: GardenRole) {
  await userEvent.selectOptions(await body().findByLabelText("Role"), role);
}

async function stage() {
  await userEvent.click(await body().findByRole("button", { name: "Add to List" }));
}

/** The dialog fades in from opacity 0, so a field hint is checked once it can be seen. */
async function expectHintShown(hint: RegExp) {
  await waitFor(() => expect(body().getByText(hint)).toBeVisible());
}

const meta: Meta<typeof AddMembersDialog> = {
  title: "Admin/Workflows/Garden/AddMembersDialog",
  component: AddMembersDialog,
  tags: ["autodocs", "storybook-ci"],
  decorators: [
    // Adding by email reads the steward's account for their read grant, as the Hub does, and
    // the Hub always runs inside the wallet provider.
    withWagmi,
    // The dirty-close guard blocks navigation through `useBlocker`, which only
    // a data router provides.
    withDataRouter("/community/members"),
    withSeededQueryClient([
      [queryKeys.ens.name(ROSA.toLowerCase()), "rosa.eth"],
      [queryKeys.ens.name(KOFI.toLowerCase()), "kofi.eth"],
      [queryKeys.ens.name(NEW_A.toLowerCase()), null],
      [queryKeys.ens.name(NEW_B.toLowerCase()), null],
      // The chain's answers for every entry the stories type: Rosa wears the
      // gardener hat and nothing else; the new people wear none.
      [
        queryKeys.role.roleHat(
          GARDEN.toLowerCase(),
          ROSA.toLowerCase(),
          "gardener",
          DEFAULT_CHAIN_ID
        ),
        true,
      ],
      [
        queryKeys.role.roleHat(
          GARDEN.toLowerCase(),
          ROSA.toLowerCase(),
          "steward",
          DEFAULT_CHAIN_ID
        ),
        false,
      ],
      [
        queryKeys.role.roleHat(
          GARDEN.toLowerCase(),
          NEW_A.toLowerCase(),
          "gardener",
          DEFAULT_CHAIN_ID
        ),
        false,
      ],
      [
        queryKeys.role.roleHat(
          GARDEN.toLowerCase(),
          NEW_B.toLowerCase(),
          "gardener",
          DEFAULT_CHAIN_ID
        ),
        false,
      ],
      [
        queryKeys.role.roleHat(
          GARDEN.toLowerCase(),
          NEW_B.toLowerCase(),
          "funder",
          DEFAULT_CHAIN_ID
        ),
        false,
      ],
      ...[NEW_A, NEW_B, NEW_C].map(
        (address) =>
          [
            queryKeys.role.roleHat(
              GARDEN.toLowerCase(),
              address.toLowerCase(),
              "steward",
              DEFAULT_CHAIN_ID
            ),
            false,
          ] as const
      ),
    ]),
  ],
  parameters: {
    docs: {
      description: {
        component:
          "Multi-add member dialog: role select + address/ENS input staging into a fixed-height list (the dialog never grows), committed as one batch. Each person keeps the role picked when they were added, and someone who already holds that role cannot be staged, so the wallet is never asked to sign for nothing. Failed writes stay staged for retry. Opens from Manage Members.",
      },
    },
  },
  args: {
    open: true,
    onClose: fn(),
    onAdd: fn(async () => ({ success: true })),
    gardenAddress: GARDEN,
    roleMembers,
    isLoading: false,
    tone: "community",
  },
};

export default meta;
type Story = StoryObj<typeof AddMembersDialog>;

/** One existing member, one explicit role choice, with no staging step. */
export const AddRole: Story = {
  args: { memberAddress: ROSA },
  play: async () => {
    await expect(await body().findByRole("button", { name: "Add role" })).toBeDisabled();
    await expect(body().queryByRole("radio", { name: "Gardener" })).not.toBeInTheDocument();
    await userEvent.click(body().getByRole("radio", { name: "Steward" }));
    await expect(body().getByRole("button", { name: "Add Steward Role" })).toBeEnabled();
    await expect(body().queryByRole("group", { name: "Members to add" })).not.toBeInTheDocument();
  },
};

export const FailedRoleRetry: Story = {
  args: { memberAddress: ROSA, onAdd: fn(async () => ({ success: false })) },
  play: async () => {
    await userEvent.click(await body().findByRole("radio", { name: "Steward" }));
    await userEvent.click(body().getByRole("button", { name: "Add Steward Role" }));
    await waitFor(() => expect(body().getByText("Failed to add member")).toBeVisible());
    await expect(body().getByRole("button", { name: "Add Steward Role" })).toBeEnabled();
    await expect(body().getByRole("radio", { name: "Steward" })).toBeDisabled();
  },
};

export const Default: Story = {};

/** Rosa already gardens here, so Gardener is refused with a reason, not an error. */
export const DuplicateBlocked: Story = {
  play: async () => {
    await enter(ROSA);
    await expectHintShown(/is already a Gardener/);
    await expect(body().getByRole("button", { name: "Add to List" })).toBeDisabled();
  },
};

/** A steward typed an owner's address: the field says why no role is added (PRD-1619). */
export const OwnerLocked: Story = {
  args: { ownersLocked: true, roleMembers: { ...roleMembers, owner: [ROSA] } },
  play: async () => {
    await pickRole("steward");
    await enter(ROSA);
    await expectHintShown(/Only an owner can change an owner's roles/);
    await expect(body().getByRole("button", { name: "Add to List" })).toBeDisabled();
  },
};

/** Picking Steward for Rosa is a promotion: the field says what she holds today. */
export const PromotionHint: Story = {
  play: async () => {
    await pickRole("steward");
    await enter(ROSA);
    await expectHintShown(/is currently a Gardener/);
    await expect(body().getByRole("button", { name: "Add to List" })).toBeEnabled();
  },
};

/** Each row keeps its role; a mixed list is named by members, not by one role. */
export const MixedRoles: Story = {
  play: async () => {
    await enter(NEW_A);
    await stage();
    await pickRole("steward");
    await enter(ROSA);
    await stage();
    await pickRole("funder");
    await enter(NEW_B);
    await stage();
    await expect(await body().findByRole("button", { name: "Add 3 Members" })).toBeEnabled();
  },
};

export const AlreadyInList: Story = {
  play: async () => {
    await enter(NEW_A);
    await stage();
    await enter(NEW_A);
    await expectHintShown(/is already in the list as a Gardener/);
  },
};

/**
 * With email sign-in on, the field also takes an email: until Add to List sets up the person's
 * account, the field says what pressing it does, and the email is never an error.
 */
export const EmailEntry: Story = {
  args: { emailEntry: true },
  play: async () => {
    const input = await body().findByLabelText(/Email, ENS name or address/);
    await userEvent.click(input);
    await userEvent.paste("amara@example.org");
    await expectHintShown(/Add to List sets up their account/);
    await expect(input).toHaveAttribute("aria-invalid", "false");
    await expect(body().getByRole("button", { name: "Add to List" })).toBeEnabled();
  },
};

/** The Manage Roles path: opened for Rosa, the field starts with her. */
export const Prefilled: Story = {
  args: { initialAddress: ROSA },
};

export const HostWriteInFlight: Story = {
  args: {
    isLoading: true,
  },
};

/** A listed rail: the footer says the whole list takes one signature. */
export const OneSignature: Story = {
  args: { batch: listedBatch },
  play: async () => {
    await enter(NEW_A);
    await stage();
    await enter(NEW_B);
    await stage();
    await expect(await body().findByText("1 signature")).toBeVisible();
  },
};

/**
 * The chain would refuse one row, which would revert the whole call, so nothing
 * is signed. The reason stays on that row until the person changes the list.
 */
/** Four Steward grants exceed one signature's planned observer allowance. */
export const StewardCallbackSignatures: Story = {
  args: {
    batch: {
      ...listedBatch,
      signaturesFor: fn((roles: readonly GardenRole[]) =>
        Math.ceil(roles.filter((role) => role === "steward").length / 3)
      ),
    },
  },
  play: async () => {
    await pickRole("steward");
    for (const address of [ROSA, NEW_A, NEW_B, NEW_C]) {
      await enter(address);
      await stage();
    }
    await expect(await body().findByText("Up to 2 signatures")).toBeVisible();
    await expect(await body().findByRole("button", { name: /Add 4 Stewards/ })).toBeEnabled();
  },
};

export const RefusedRow: Story = {
  args: {
    batch: {
      ...listedBatch,
      add: fn(async (rows: readonly StagedMember[]) => ({
        ...NOTHING_LANDED,
        refused: [{ ...rows[0], reason: "This person can’t hold this role." }],
        notSent: rows.slice(1),
      })),
    },
  },
  play: async () => {
    await enter(NEW_A);
    await stage();
    await enter(NEW_B);
    await stage();
    await userEvent.click(await body().findByRole("button", { name: "Add 2 Gardeners" }));
    await expect(await body().findByText("This person can’t hold this role.")).toBeVisible();
    await expect(body().getByText(/so nothing was sent/)).toBeVisible();
  },
};

/**
 * The list is past its ceilings, which only the last check before signing can
 * find. Nothing went out, and the footer's count is corrected before anyone
 * is asked for more signatures than they were promised.
 */
export const NeedsMoreSignatures: Story = {
  args: {
    batch: {
      ...listedBatch,
      add: fn(async (rows: readonly StagedMember[]) => ({
        ...NOTHING_LANDED,
        notBatchable: [...rows],
      })),
    },
  },
  play: async () => {
    await enter(NEW_A);
    await stage();
    await enter(NEW_B);
    await stage();
    await userEvent.click(await body().findByRole("button", { name: "Add 2 Gardeners" }));
    await expect(
      await body().findByText(/can’t share one signature.*Press Add 2 Gardeners again/)
    ).toBeVisible();
    await expect(body().getByText("Up to 2 signatures")).toBeVisible();
  },
};

/** An earlier add has an unknown outcome: its rows stay locked and say what the chain shows. */
export const UnconfirmedAdd: Story = {
  args: {
    batch: {
      ...listedBatch,
      lastReadAt: 1,
      hold: {
        operationIds: ["held-add"],
        rows: [
          { address: NEW_A, role: "gardener" },
          { address: NEW_B, role: "gardener" },
        ],
        onChain: [
          { address: NEW_A, role: "gardener", wearsRole: true },
          { address: NEW_B, role: "gardener", wearsRole: false },
        ],
      },
    },
  },
  play: async () => {
    // Nothing here waits on a press, so the dialog may still be fading in.
    await waitFor(() =>
      expect(body().getByText("We couldn’t confirm the last people you added.")).toBeVisible()
    );
    await expect(await body().findByText("Not confirmed yet · On chain now")).toBeVisible();
    await expect(body().getByText("Not confirmed yet · Not on chain")).toBeVisible();
    await expect(body().getByRole("button", { name: "Move On" })).toBeEnabled();
  },
};

/** The first write fails: that person stays staged for retry, the rest are done. */
export const FailedRetry: Story = {
  args: {
    onAdd: fn(async (_role: GardenRole, address: Address) => ({ success: address !== NEW_A })),
  },
  play: async () => {
    await enter(NEW_A);
    await stage();
    await enter(NEW_B);
    await userEvent.click(await body().findByRole("button", { name: "Add 2 Gardeners" }));
    await expect(await body().findByText("Failed to add member")).toBeVisible();
  },
};
