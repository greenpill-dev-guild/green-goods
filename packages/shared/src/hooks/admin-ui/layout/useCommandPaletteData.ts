import type { Action, Garden } from "../../../types/domain";
import { type UserRole } from "../../gardener/useRole";
import { useMemo } from "react";
import type { IntlShape } from "react-intl";
import { ADMIN_COMMAND_ROUTES, type AdminWorkspacePermission } from "../navigation/workspaceViews";
import {
  type AssessmentCommandItem,
  buildCommandPaletteResults,
  type SearchResult,
} from "./commandPalette.results";

export interface CommandPaletteGroup {
  category: SearchResult["category"];
  label: string;
  items: SearchResult[];
}

const CATEGORY_LABELS: Record<SearchResult["category"], { id: string; defaultMessage: string }> = {
  "quick-actions": {
    id: "app.admin.nav.searchQuickActions",
    defaultMessage: "Quick Actions",
  },
  pages: { id: "app.admin.nav.searchPages", defaultMessage: "Pages" },
  gardens: { id: "app.admin.nav.searchGardens", defaultMessage: "Gardens" },
  actions: { id: "app.admin.nav.searchActions", defaultMessage: "Actions" },
  assessments: { id: "app.admin.nav.searchAssessments", defaultMessage: "Assessments" },
};

const RESULT_CATEGORY_ORDER: SearchResult["category"][] = [
  "quick-actions",
  "pages",
  "gardens",
  "actions",
  "assessments",
];

interface CommandPaletteDataOptions {
  query: string;
  formatMessage: IntlShape["formatMessage"];
}

export interface CommandPaletteDataSource {
  eligibleGardens: Garden[];
  actions: Action[];
  assessments: AssessmentCommandItem[];
  role: UserRole;
  permissions: Record<AdminWorkspacePermission, boolean>;
}

export function groupCommandPaletteResults(
  results: SearchResult[],
  formatMessage: IntlShape["formatMessage"]
): CommandPaletteGroup[] {
  return RESULT_CATEGORY_ORDER.flatMap((category) => {
    const items = results.filter((result) => result.category === category);
    return items.length > 0
      ? [
          {
            category,
            label: formatMessage(CATEGORY_LABELS[category]),
            items,
          },
        ]
      : [];
  });
}

export function useCommandPaletteDataFromSource({
  query,
  formatMessage,
  data,
}: CommandPaletteDataOptions & { data: CommandPaletteDataSource }) {
  const results = useMemo(
    () =>
      buildCommandPaletteResults({
        query,
        role: data.role,
        permissions: data.permissions,
        formatMessage,
        staticRoutes: ADMIN_COMMAND_ROUTES,
        eligibleGardens: data.eligibleGardens,
        actions: data.actions,
        assessments: data.assessments,
      }),
    [
      data.actions,
      data.assessments,
      data.eligibleGardens,
      data.permissions,
      data.role,
      formatMessage,
      query,
    ]
  );

  const groups = useMemo(
    () => groupCommandPaletteResults(results, formatMessage),
    [formatMessage, results]
  );

  return {
    eligibleGardens: data.eligibleGardens,
    groups,
    results,
  };
}
