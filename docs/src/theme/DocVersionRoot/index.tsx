import {type ReactNode} from "react";
import OriginalDocVersionRoot from "@theme-original/DocVersionRoot";
import type {Props} from "@theme/DocVersionRoot";

import {DocsSidebarsContext, type DocsSidebarsMap} from "@site/src/theme/DocBreadcrumbs/SidebarsContext";

export default function DocVersionRoot(props: Props): ReactNode {
  const docsSidebars = (props.version as {docsSidebars?: DocsSidebarsMap} | undefined)?.docsSidebars ?? null;

  return (
    <DocsSidebarsContext.Provider value={docsSidebars}>
      <OriginalDocVersionRoot {...props} />
    </DocsSidebarsContext.Provider>
  );
}
