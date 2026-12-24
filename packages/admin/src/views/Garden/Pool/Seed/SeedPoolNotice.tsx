import { Alert } from "@green-goods/shared/components/Alert";
import { useIntl } from "react-intl";
import type { OpenSeedCycles } from "./seedStepModel";

export interface SeedPoolNoticeProps {
  poolOpen: boolean;
  /** The season and campaigns a promise may join, or null while they are not read. */
  openCycles: OpenSeedCycles | null;
}

/**
 * What the pool can't take right now, said above the first answer: nothing while it is closed,
 * and only promises that run on their own while no season or campaign is open.
 */
export function SeedPoolNotice({ poolOpen, openCycles }: SeedPoolNoticeProps) {
  const { formatMessage } = useIntl();
  if (!poolOpen)
    return (
      <Alert variant="warning">
        {formatMessage({
          id: "hub.garden.pool.seed.poolNotOpen",
          defaultMessage: "The pool is not open, so nothing can be seeded into it yet.",
        })}
      </Alert>
    );
  if (!openCycles || openCycles.season || openCycles.campaigns.length > 0) return null;
  return (
    <Alert variant="warning">
      {formatMessage({
        id: "hub.garden.pool.seed.noOpenCycle",
        defaultMessage:
          "No season or campaign is open, so new promises run on their own. Start or open one first to tie them to it.",
      })}
    </Alert>
  );
}
