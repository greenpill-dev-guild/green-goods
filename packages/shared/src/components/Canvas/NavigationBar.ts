import type { ViewAction } from "./viewActions.types";

export interface ToolbarSlot {
  id: string;
  label: string;
  labelId: string;
  icon: React.ComponentType<{ className?: string }>;
  path: string;
  visible: boolean;
  mobileOnly?: boolean;
  desktopOnly?: boolean;
}

/** A view action as the speed dial shows it, disabled reason included. */
export type FabAction = Pick<
  ViewAction,
  "id" | "icon" | "label" | "labelId" | "disabled" | "disabledReasonId" | "disabledReason"
>;

export interface FabConfig {
  actions: FabAction[];
  onAction: (actionId: string) => void;
}

export interface NavigationBarProps {
  slots: ToolbarSlot[];
  activePath: string;
  onNavigate: (path: string) => void;
  /** FAB config — desktop docks with nav, mobile floats above nav. */
  fab?: FabConfig | null;
}
