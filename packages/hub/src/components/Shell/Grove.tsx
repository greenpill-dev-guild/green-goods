import { Button } from "@green-goods/shared/components/Button";
import { useIntl } from "react-intl";
import { CanvasRouteHeader } from "../Layout/CanvasRouteFrame";
import groveSymbol from "./grove-symbol.svg";

export interface GroveEntry {
  page: "inactive" | "grove" | "manage";
  needsAttention: boolean;
  onOpen: () => void;
}

export function GroveIcon({ selected, size = 18 }: { selected: boolean; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 18 18" fill="currentColor">
      {selected ? (
        <path
          fillRule="evenodd"
          d="M9 1C6.867 1 5.302 2.204 4.712 4.352C2.5 4.733 1 6.675 1 9C1 11.525 2.91 13.571 5.267 13.571C6.326 13.571 7.205 13.3 7.933 12.718C7.933 14.821 7.596 15.507 6.668 16.284C6.376 16.528 6.511 17 6.98 17L9 17L11.02 17C11.489 17 11.624 16.528 11.332 16.284C10.404 15.507 10.067 14.821 10.067 12.718C10.795 13.3 11.674 13.571 12.733 13.571C15.09 13.571 17 11.525 17 9C17 6.675 15.5 4.733 13.288 4.352C12.698 2.204 11.133 1 9 1Z M9 3C6.6 4.237 6.6 5.85 9 7.088C11.4 5.85 11.4 4.237 9 3Z M3.35 7.131C5.76 6.298 8.15 7.512 7.965 10.596C5.454 11.109 3.901 9.648 3.35 7.131Z M14.65 7.131C12.24 6.298 9.85 7.512 10.035 10.596C12.546 11.109 14.099 9.648 14.65 7.131Z"
        />
      ) : (
        <>
          <path
            d="M6.38 12.55C3.99 13.13 1.75 11.39 1.75 8.93C1.75 6.92 3.22 5.29 5.23 5C5.6 2.97 7.1 1.75 9 1.75S12.4 2.97 12.77 5C14.78 5.29 16.25 6.92 16.25 8.93C16.25 11.39 14.01 13.13 11.62 12.55"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="butt"
            strokeLinejoin="round"
          />
          <path d="M9 3.85C7.18 4.97 7.18 6.2 9 7.35C10.82 6.2 10.82 4.97 9 3.85Z" />
          <path d="M4.75 6.9C6.84 7.05 8 7.9 9 9.5C10 7.9 11.16 7.05 13.25 6.9C12.63 9.34 11.12 10.48 9 10.8C6.88 10.48 5.37 9.34 4.75 6.9Z" />
          <path d="M8.25 10H9.75V12.4C9.75 14 10.12 14.88 11.09 15.95C11.36 16.25 11.26 16.57 10.91 16.64Q9 17.01 7.09 16.64C6.74 16.57 6.64 16.25 6.91 15.95C7.88 14.88 8.25 14 8.25 12.4Z" />
        </>
      )}
    </svg>
  );
}

export function GroveHeader({ onManage }: { onManage?: () => void }) {
  const { formatMessage } = useIntl();
  const manage = formatMessage({ id: "hub.grove.manage", defaultMessage: "Manage Grove" });
  return (
    <CanvasRouteHeader
      variant="canvas"
      title={onManage ? "Grove" : manage}
      titleIcon={<img src={groveSymbol} alt="" width={32} height={32} />}
      actions={
        onManage && (
          <Button
            type="button"
            emphasis="secondary"
            onClick={onManage}
            leadingIcon={<GroveIcon selected size={17} />}
          >
            {manage}
          </Button>
        )
      }
    />
  );
}
