import { Button } from "@green-goods/shared/components/Button";
import React from "react";
import { useIntl } from "react-intl";

/** The next older page of the member's own work, offered while the record holds one. */
export interface OlderWork {
  isLoading: boolean;
  onShow: () => void;
}

export const ShowOlderWork: React.FC<OlderWork> = ({ isLoading, onShow }) => {
  const intl = useIntl();
  return (
    <Button type="button" emphasis="secondary" loading={isLoading} onClick={onShow}>
      {intl.formatMessage({
        id: "app.garden.work.showOlder",
        defaultMessage: "Show older work",
      })}
    </Button>
  );
};
