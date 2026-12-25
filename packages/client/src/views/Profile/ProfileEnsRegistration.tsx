// Data Landscape. One stable Profile card shows the name, its state, and the next act.
import { Button } from "@green-goods/shared/components/Button";
import { useProfileEnsRegistration } from "@green-goods/shared/hooks/ens/useProfileEnsRegistration";
import type { Address } from "@green-goods/shared/types/domain";
import { useIntl } from "react-intl";
import { Card } from "@/components/Cards";

export default function ProfileEnsRegistration({
  account,
  userName,
}: {
  account: Address;
  userName: string;
}) {
  const intl = useIntl();
  const { status, claim, stillConfirming, canRegister } = useProfileEnsRegistration(
    account,
    userName
  );
  if (status.isPending || status.data?.status === "off") return null;

  const data = status.data;
  const checking = stillConfirming || data?.status === "confirming";
  const messages = {
    waiting: intl.formatMessage({ id: "app.profile.ens.confirming" }),
    submitting: intl.formatMessage({ id: "app.profile.ens.submitting" }),
    registered: intl.formatMessage({ id: "app.profile.ens.registered" }),
    ready: intl.formatMessage({ id: "app.profile.ens.ready" }),
    ineligible: intl.formatMessage({ id: "app.profile.ens.ineligible" }),
    later: intl.formatMessage({ id: "app.profile.ens.tryLater" }),
    unavailable: intl.formatMessage({ id: "app.profile.ens.unavailable" }),
    error: intl.formatMessage({ id: "app.profile.ens.error" }),
  };

  let message = messages.error;
  if (checking) message = messages.waiting;
  else if (claim.isPending) message = messages.submitting;
  else if (claim.isError) message = messages.error;
  else if (data?.status === "ready") message = messages.ready;
  else if (data?.status === "registered") message = messages.registered;
  else if (data?.status === "ineligible") message = messages.ineligible;
  else if (data?.status === "unavailable") message = messages.unavailable;
  else if (data?.status === "sponsorship-unavailable") {
    message = data.retryAt
      ? intl.formatMessage(
          { id: "app.profile.ens.retryAt" },
          {
            time: intl.formatDate(data.retryAt * 1000, { dateStyle: "medium", timeStyle: "short" }),
          }
        )
      : messages.later;
  }

  const name = data?.status === "registered" ? data.name + ".greengoods.eth" : userName;
  const canSubmit = data?.status === "ready" && !checking && !status.isError;
  const canCheck = checking || status.isError || data?.status === "sponsorship-unavailable";

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex min-w-0 flex-col gap-1">
        <h5 className="text-label-md text-text-strong-950">
          {intl.formatMessage({ id: "app.profile.ens.title" })}
        </h5>
        <p className="break-words text-label-sm text-text-strong-950">{name}</p>
        <p className="min-h-10 text-paragraph-sm text-text-sub-600" role="status">
          {message}
        </p>
      </div>
      <div className="flex min-h-11 flex-col">
        {canSubmit && (
          <Button
            type="button"
            disabled={!canRegister || claim.isPending || status.isFetching}
            onClick={() => claim.mutate()}
          >
            {intl.formatMessage({ id: "app.profile.ens.register" })}
          </Button>
        )}
        {canCheck && (
          <Button
            type="button"
            emphasis="secondary"
            disabled={status.isFetching || claim.isPending}
            onClick={() => void status.refetch()}
          >
            {intl.formatMessage({ id: "app.profile.ens.checkStatus" })}
          </Button>
        )}
      </div>
    </Card>
  );
}
