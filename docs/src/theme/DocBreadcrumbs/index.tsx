import {useContext, type ReactNode} from "react";
import Link from "@docusaurus/Link";
import {useLocation} from "@docusaurus/router";
import OriginalDocBreadcrumbs from "@theme-original/DocBreadcrumbs";

import {DocsSidebarsContext} from "./SidebarsContext";
import {findGuideOutlineFromSidebars, type OutlineEntry} from "./outline";
import styles from "./styles.module.css";

function OutlineEntries({entries, nested = false}: {entries: readonly OutlineEntry[]; nested?: boolean}): ReactNode {
  return (
    <ul className={nested ? styles.nestedList : styles.list}>
      {entries.map((entry) => (
        <li className={styles.item} key={entry.href ?? entry.label}>
          {entry.href ? (
            <Link
              className={styles.link}
              to={entry.href}
              aria-current={entry.isCurrent ? "page" : undefined}
            >
              {entry.label}
            </Link>
          ) : (
            <span className={styles.groupLabel}>{entry.label}</span>
          )}
          {entry.children && <OutlineEntries entries={entry.children} nested />}
        </li>
      ))}
    </ul>
  );
}

function MobileGuideOutline(): ReactNode {
  const docsSidebars = useContext(DocsSidebarsContext);
  const {pathname} = useLocation();
  const outline = findGuideOutlineFromSidebars(docsSidebars, pathname);

  if (!outline) return null;

  const progressText =
    outline.currentPosition !== null
      ? `${outline.currentPosition} of ${outline.totalPages}`
      : `${outline.totalPages} pages`;

  return (
    <nav className={styles.guideOutline} aria-label={`${outline.label} section`}>
      <details key={pathname} className={styles.disclosure}>
        <summary className={styles.summary}>
          <span className={styles.summaryTitle}>
            <span className={styles.summaryLabel}>In {outline.label}</span>
          </span>
          <span className={styles.summaryMeta}>
            <span>{progressText}</span>
            <svg
              className={styles.chevron}
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
              focusable="false"
            >
              <path
                d="M5 7.5L10 12.5L15 7.5"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
        </summary>
        <OutlineEntries entries={outline.entries} />
      </details>
    </nav>
  );
}

export default function DocBreadcrumbs(): ReactNode {
  return (
    <>
      <OriginalDocBreadcrumbs />
      <MobileGuideOutline />
    </>
  );
}
