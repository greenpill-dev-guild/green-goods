export type SidebarLinkItem = {
  type: "link";
  label: string;
  href: string;
  docId?: string;
  unlisted?: boolean;
};

export type SidebarCategoryItem = {
  type: "category";
  label: string;
  href?: string;
  linkUnlisted?: boolean;
  items: readonly SidebarItem[];
};

export type SidebarOtherItem = {
  type: string;
};

export type SidebarItem = SidebarLinkItem | SidebarCategoryItem | SidebarOtherItem;

export type OutlineEntry = {
  label: string;
  href?: string;
  isCurrent: boolean;
  children?: OutlineEntry[];
};

export type GuideOutline = {
  label: string;
  entries: OutlineEntry[];
  currentPosition: number | null;
  totalPages: number;
};

export function normalizeRoutePath(pathname: string): string {
  const clean = pathname.split("#")[0].split("?")[0].trim();
  if (!clean || clean === "/") return "/";
  const withLeadingSlash = clean.startsWith("/") ? clean : `/${clean}`;
  return withLeadingSlash.replace(/\/+$/, "") || "/";
}

function isSameRoute(candidate: string | undefined, activePath: string): boolean {
  if (typeof candidate !== "string" || candidate.length === 0) return false;
  return normalizeRoutePath(candidate) === normalizeRoutePath(activePath);
}

function isLinkItem(item: SidebarItem): item is SidebarLinkItem {
  return item.type === "link" && typeof (item as SidebarLinkItem).href === "string";
}

function isCategoryItem(item: SidebarItem): item is SidebarCategoryItem {
  return item.type === "category" && Array.isArray((item as SidebarCategoryItem).items);
}

function isRoutePrefix(prefix: string | undefined, pathname: string): boolean {
  if (typeof prefix !== "string" || prefix.length === 0) return false;
  const normalizedPrefix = normalizeRoutePath(prefix);
  const normalizedPath = normalizeRoutePath(pathname);
  if (normalizedPrefix === "/") return false;
  return normalizedPath.startsWith(`${normalizedPrefix}/`);
}

function categoryMatchPriority(category: SidebarCategoryItem, pathname: string): number {
  if (isSameRoute(category.href, pathname)) return 3;
  if (!categoryOwnsPath(category, pathname)) return 0;
  return isRoutePrefix(category.href, pathname) ? 2 : 1;
}

/**
 * Matches a category's own index link or a descendant doc link carrying a `docId`.
 * When multiple categories contain the same page (for example, a cross-guide `ref`
 * entry in Docusaurus 3.10+, which also carries `docId`), `categoryMatchPriority`
 * prefers the category whose own overview route prefixes the page's route.
 */
function categoryOwnsPath(category: SidebarCategoryItem, pathname: string): boolean {
  if (isSameRoute(category.href, pathname)) return true;

  for (const item of category.items) {
    if (isLinkItem(item) && item.docId && isSameRoute(item.href, pathname)) {
      return true;
    }
    if (isCategoryItem(item) && categoryOwnsPath(item, pathname)) {
      return true;
    }
  }

  return false;
}

function buildEntries(items: readonly SidebarItem[], pathname: string): OutlineEntry[] {
  const entries: OutlineEntry[] = [];

  for (const item of items) {
    if (isLinkItem(item)) {
      const isCurrent = isSameRoute(item.href, pathname);
      if (item.unlisted && !isCurrent) continue;
      entries.push({
        label: item.label,
        href: item.href,
        isCurrent,
      });
      continue;
    }

    if (isCategoryItem(item)) {
      const children = buildEntries(item.items, pathname);
      const isCurrent = isSameRoute(item.href, pathname);
      const href = item.href && (!item.linkUnlisted || isCurrent) ? item.href : undefined;
      if (!href && children.length === 0) continue;
      entries.push({
        label: item.label,
        href,
        isCurrent,
        children: children.length > 0 ? children : undefined,
      });
    }
  }

  return entries;
}

function measureEntries(entries: readonly OutlineEntry[]): {
  currentPosition: number | null;
  totalPages: number;
} {
  let totalPages = 0;
  let currentPosition: number | null = null;

  const visit = (nodes: readonly OutlineEntry[]) => {
    for (const node of nodes) {
      if (node.href) {
        totalPages += 1;
        if (node.isCurrent && currentPosition === null) {
          currentPosition = totalPages;
        }
      }
      if (node.children) {
        visit(node.children);
      }
    }
  };

  visit(entries);
  return {currentPosition, totalPages};
}

/**
 * Extracts the active top-level guide or section outline for the current route.
 * Returns `null` on standalone top-level pages outside any category, or when fewer
 * than two navigable pages exist in the section.
 */
export function findGuideOutline(
  sidebarItems: readonly SidebarItem[] | undefined,
  pathname: string,
): GuideOutline | null {
  if (!sidebarItems || sidebarItems.length === 0) return null;

  let activeCategory: SidebarCategoryItem | null = null;
  let bestPriority = 0;

  for (const item of sidebarItems) {
    if (!isCategoryItem(item)) continue;
    const priority = categoryMatchPriority(item, pathname);
    if (priority > bestPriority) {
      bestPriority = priority;
      activeCategory = item;
    }
  }
  if (!activeCategory) return null;

  const childEntries = buildEntries(activeCategory.items, pathname);
  const overviewCurrent = isSameRoute(activeCategory.href, pathname);
  const includeOverview =
    typeof activeCategory.href === "string" &&
    activeCategory.href.length > 0 &&
    (!activeCategory.linkUnlisted || overviewCurrent);

  const entries: OutlineEntry[] = includeOverview
    ? [
        {
          label: `${activeCategory.label} overview`,
          href: activeCategory.href,
          isCurrent: overviewCurrent,
        },
        ...childEntries,
      ]
    : childEntries;

  const {currentPosition, totalPages} = measureEntries(entries);
  if (totalPages < 2) return null;

  return {
    label: activeCategory.label,
    entries,
    currentPosition,
    totalPages,
  };
}

export function findGuideOutlineFromSidebars(
  docsSidebars: Readonly<Record<string, readonly SidebarItem[]>> | null | undefined,
  pathname: string,
): GuideOutline | null {
  if (!docsSidebars) return null;

  for (const sidebarItems of Object.values(docsSidebars)) {
    const outline = findGuideOutline(sidebarItems, pathname);
    if (outline) return outline;
  }

  return null;
}
