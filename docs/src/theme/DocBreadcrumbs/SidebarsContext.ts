import {createContext} from "react";

import type {SidebarItem} from "./outline";

export type DocsSidebarsMap = Readonly<Record<string, readonly SidebarItem[]>>;

/**
 * Carries Docusaurus's resolved sidebar trees from DocVersionRoot down to DocBreadcrumbs
 * without importing the transitive `@docusaurus/plugin-content-docs/client` package directly.
 */
export const DocsSidebarsContext = createContext<DocsSidebarsMap | null>(null);
