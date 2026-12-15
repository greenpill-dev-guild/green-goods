import { GardenChip } from "@green-goods/shared/components/Canvas/GardenChip";
import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import { useArrivalState } from "@green-goods/shared/hooks/app/useArrivalState";
import { useBrowserNavigation } from "@green-goods/shared/hooks/app/useBrowserNavigation";
import { scrollAppToTop } from "@green-goods/shared/hooks/app/useScrollToTop";
import { useAuthState } from "@green-goods/shared/hooks/auth/useAuth";
import { usePrimaryAddress } from "@green-goods/shared/hooks/auth/usePrimaryAddress";
import { useGardens } from "@green-goods/shared/hooks/blockchain/useBaseLists";
import { useDashboardNavigation } from "@green-goods/shared/hooks/client-ui/useDashboardNavigation";
import { useActiveGarden } from "@green-goods/shared/hooks/garden/useActiveGarden";
import { useAwaitingJoinRequests } from "@green-goods/shared/hooks/garden/useAwaitingJoinRequests";
import { useExitPresence } from "@green-goods/shared/hooks/utils/useExitPresence";
import { useTimeout } from "@green-goods/shared/hooks/utils/useTimeout";
import { useUIStore } from "@green-goods/shared/stores/useUIStore";
import { compareAddresses } from "@green-goods/shared/utils/blockchain/address";
import {
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useIntl } from "react-intl";
import { Outlet, useLocation, useNavigate } from "react-router-dom";

import { getPwaSheetExitMs } from "@/components/Pwa/sheetStyles";
import { APP_ROUTES } from "@/config/pwaRouting";
import { AddedGardensToast } from "./AddedGardensToast";
import {
  type ArrivalActionKind,
  arrivalToastSpec,
  hasArrivalPassed,
  markArrivalPassed,
} from "./arrivalToast";
import { CommitmentsSheetIcon } from "./CommitmentsSheet/Icon";
import { DeferredLauncher } from "./DeferredLauncher";
import {
  CommitmentsSheet,
  CommitmentsSheetLauncher,
  GardenSwitcherSheet,
  NotificationsLauncher,
  WalletSheet,
} from "./DeferredSurfaces";
import type { GardenVisitState } from "./Garden";
import { HomeHeader } from "./HomeHeader";
import { HomeProfileButton } from "./HomeProfileButton";
import { HomeError, HomeLoading, HomeNoActiveGarden } from "./HomeStates";
import { awaitingGardens, switcherRows } from "./homeGardens";
import { followHomePlace, type HomePlace, restoreHomePlace } from "./homePlace";
import { HomeJournal } from "./Journal";
import { HomeShownContext } from "./Journal/homeShown";
import { NotificationsIcon } from "./Notifications/Icon";
import { WalletSheetIcon } from "./WalletSheet/Icon";
import { WorkDashboardIcon } from "./WorkDashboard/Icon";

/**
 * Home in the member's active garden (DL-123 to DL-125). The header carries the garden chip and
 * the launchers; the body follows `useActiveGarden`: a remembered garden goes straight in while
 * the account's gardens load, a failed read keeps the state block, no active garden opens the
 * page that finds or picks one with no launchers or app bar (DL-155), and a chosen garden opens
 * its journal. A pick there or in
 * the switcher changes the active garden, and so does joining an open garden (DL-147): Explore, a
 * request's row or a link visits.
 */
const Home: React.FC = () => {
  const routerNavigate = useNavigate();
  const navigate = useCallback(
    (path: string, state?: GardenVisitState) =>
      routerNavigate(path, { viewTransition: true, state }),
    [routerNavigate]
  );
  const location = useLocation();
  const intl = useIntl();
  const isHomeRoute = location.pathname.replace(/\/$/, "") === APP_ROUTES.home;

  const { status, gardenId, garden, myGardens, selectGarden } = useActiveGarden();
  const primaryAddress = usePrimaryAddress();
  const normalizedAddress = primaryAddress?.toLowerCase() ?? null;

  // The gardens the app lists: where a request waits.
  const { data: listed = [] } = useGardens();
  const listedIds = useMemo(() => listed.map(({ id }) => id), [listed]);
  const awaitingIds = useAwaitingJoinRequests(listedIds);
  const { rows, activeMembership } = useMemo(() => {
    const myGardenIds = new Set(myGardens.gardens.map(({ garden: g }) => g.id.toLowerCase()));
    const awaiting = awaitingGardens(listed, awaitingIds, myGardenIds);
    return {
      rows: switcherRows(myGardens.gardens, awaiting, gardenId),
      activeMembership:
        myGardens.gardens.find(({ garden: g }) => compareAddresses(g.id, gardenId))?.membership ??
        null,
    };
  }, [awaitingIds, gardenId, listed, myGardens.gardens]);

  // The arrival toast: uploads still on this phone, and where they are listed (PWA Home step 12).
  const arrival = useArrivalState();
  const dashboardNavigation = useDashboardNavigation();

  // UI state from store
  const openWorkDashboard = useUIStore((s) => s.openWorkDashboard);
  const isWorkDashboardOpen = useUIStore((s) => s.isWorkDashboardOpen);
  const isWalletSheetOpen = useUIStore((s) => s.isWalletSheetOpen);
  const openWalletSheet = useUIStore((s) => s.openWalletSheet);
  const closeWalletSheet = useUIStore((s) => s.closeWalletSheet);
  const isCommitmentsSheetOpen = useUIStore((s) => s.isCommitmentsSheetOpen);
  const openCommitmentsSheet = useUIStore((s) => s.openCommitmentsSheet);
  const closeCommitmentsSheet = useUIStore((s) => s.closeCommitmentsSheet);
  const closeGardenSheet = useUIStore((s) => s.closeGardenSheet);
  const closeTakePartSheet = useUIStore((s) => s.closeTakePartSheet);
  const gardenSwitcherRequested = useUIStore((s) => s.gardenSwitcherRequested);
  const clearGardenSwitcherRequest = useUIStore((s) => s.clearGardenSwitcherRequest);

  // A link opens the wallet on its Vouchers tab: a received voucher reward's See Your Vouchers.
  const [walletStart, setWalletStart] = useState<"vouchers" | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (!isHomeRoute || params.get("wallet") !== "vouchers") return;
    params.delete("wallet");
    setWalletStart("vouchers");
    openWalletSheet();
    const search = params.toString();
    routerNavigate({ search: search ? `?${search}` : "" }, { replace: true });
  }, [isHomeRoute, location.search, openWalletSheet, routerNavigate]);
  // Once that wallet closes, the next one opens where the reader left it.
  const walletWasOpen = useRef(false);
  useEffect(() => {
    if (walletWasOpen.current && !isWalletSheetOpen) setWalletStart(null);
    walletWasOpen.current = isWalletSheetOpen;
  }, [isWalletSheetOpen]);

  const [isSwitcherOpen, setIsSwitcherOpen] = useState(false);
  const openSwitcher = useCallback(() => setIsSwitcherOpen(true), []);
  const closeSwitcher = useCallback(() => setIsSwitcherOpen(false), []);
  // The bell's sheet (DL-130) is Home's drawer like the others: it closes with them. It belongs to
  // the account and garden it was opened for, and is open only while both still hold.
  const notificationsScope = gardenId
    ? `${normalizedAddress ?? ""}:${gardenId.toLowerCase()}`
    : null;
  const [notificationsOpenFor, setNotificationsOpenFor] = useState<string | null>(null);
  // A changed account or garden closes the sheet in this render, so the new scope's launcher never
  // mounts it open, and its sheet never marks that scope's events seen; an effect would run after
  // the sheet's own. Dropping the old key keeps it closed if the first scope comes back.
  if (notificationsOpenFor !== null && notificationsOpenFor !== notificationsScope) {
    setNotificationsOpenFor(null);
  }
  const isNotificationsOpen =
    notificationsOpenFor !== null && notificationsOpenFor === notificationsScope;
  const openNotifications = useCallback(
    () => setNotificationsOpenFor(notificationsScope),
    [notificationsScope]
  );
  const closeNotifications = useCallback(() => setNotificationsOpenFor(null), []);

  // Each sheet stays mounted until its exit has played; unmounting it on close
  // removed it before the slide-out could run.
  const isSwitcherPresent = useExitPresence(isSwitcherOpen, getPwaSheetExitMs);
  const isWalletSheetPresent = useExitPresence(isWalletSheetOpen, getPwaSheetExitMs);
  const isCommitmentsSheetPresent = useExitPresence(isCommitmentsSheetOpen, getPwaSheetExitMs);

  // Ensure proper re-rendering on browser navigation
  useBrowserNavigation();

  // A toast asked for the switcher, about an upload waiting in another garden: it opens once
  // Home shows, never over a garden page Home holds open, and the member picks there.
  useEffect(() => {
    if (!gardenSwitcherRequested || !isHomeRoute) return;
    clearGardenSwitcherRequest();
    openSwitcher();
  }, [clearGardenSwitcherRequest, gardenSwitcherRequested, isHomeRoute, openSwitcher]);

  // Home keeps its place under the pages it opens: the journal stays mounted out of sight, and
  // coming back puts the scroller and focus where they were.
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const attachContent = useCallback((node: HTMLDivElement | null) => {
    contentRef.current = node;
    setScroller(node?.closest<HTMLElement>("#app-scroll") ?? null);
  }, []);
  const place = useRef<HomePlace>({ scrollTop: 0, opener: null, away: false });
  useEffect(() => {
    const content = contentRef.current;
    if (!content || !scroller) return;
    return followHomePlace(content, scroller, place.current);
  }, [scroller]);
  // Another garden opens at its top, with no row of the last one to hand focus back to. A join on
  // a page under Home moves the garden while the scroller is still that page's.
  const placeGardenKey = gardenId?.toLowerCase();
  useLayoutEffect(() => {
    if (!placeGardenKey) return;
    place.current.scrollTop = 0;
    place.current.opener = null;
    if (!place.current.away) scrollAppToTop();
  }, [placeGardenKey]);
  // A layout effect, so leaving stops the following before the shell's reset, and the restore
  // is scheduled before the first paint of Home shown again. `away` clears only once the place
  // is back: StrictMode's second run must restore as well.
  useLayoutEffect(() => {
    if (!isHomeRoute) {
      place.current.away = true;
      return;
    }
    const content = contentRef.current;
    if (!place.current.away || !content || !scroller) return;
    return restoreHomePlace(content, scroller, place.current);
  }, [isHomeRoute, scroller]);

  // Auth state for welcome message
  const { isAuthenticated } = useAuthState();
  const hasShownArrivalRef = useRef(false);
  const { set: scheduleArrival, clear: cancelArrival } = useTimeout();

  // Close home drawers when navigating away, or as Your Work opens over Home (a toast's Review
  // can open it over one). The section sheet (DL-128) and the open promises close with them.
  useEffect(() => {
    if (!isHomeRoute || isWorkDashboardOpen) {
      closeWalletSheet();
      closeSwitcher();
      closeNotifications();
      closeGardenSheet();
      closeTakePartSheet();
    }
  }, [
    closeGardenSheet,
    closeNotifications,
    closeSwitcher,
    closeTakePartSheet,
    closeWalletSheet,
    isHomeRoute,
    isWorkDashboardOpen,
  ]);

  // Home names itself as where the visit came from, so the garden's Back steps back here.
  const visitGarden = useCallback(
    (id: string) => {
      closeSwitcher();
      navigate(`${APP_ROUTES.home}/${id}`, { returnTo: APP_ROUTES.home });
    },
    [closeSwitcher, navigate]
  );
  const openExplore = useCallback(() => {
    closeSwitcher();
    navigate(APP_ROUTES.explore);
  }, [closeSwitcher, navigate]);
  const pickGarden = useCallback(
    (id: string) => {
      selectGarden(id);
      closeSwitcher();
    },
    [closeSwitcher, selectGarden]
  );

  // A row of the first-login page goes with the pick, and the chip only arrives with the garden,
  // so focus waits for the chip that now names it (DL-155).
  const chipTakesFocus = useRef(false);
  const pickOnPage = useCallback(
    (id: string) => {
      chipTakesFocus.current = true;
      selectGarden(id);
    },
    [selectGarden]
  );
  useLayoutEffect(() => {
    if (status !== "ready" || !chipTakesFocus.current) return;
    chipTakesFocus.current = false;
    contentRef.current
      ?.querySelector<HTMLElement>("[data-component='GardenChip']")
      ?.focus({ preventScroll: true });
  }, [status]);

  // Resolve an arrival action to its concrete client side effect.
  const runArrivalAction = useCallback(
    (action: ArrivalActionKind) => {
      switch (action) {
        case "openWorkDashboardPending":
          openWorkDashboard("pending");
          return;
        case "openGardenSwitcher":
          // The switcher opens on Home, wherever the member has gone since; it switches nothing.
          dashboardNavigation.openGardenSwitcher();
          return;
      }
    },
    [dashboardNavigation, openWorkDashboard]
  );

  // A child screen (Explore, a garden) opens under Home, so Home stays mounted and a toast
  // still waiting on its delay would land on that screen. Leaving Home cancels it; the
  // arrival stays passed.
  useLayoutEffect(() => {
    if (!isHomeRoute) cancelArrival();
  }, [cancelArrival, isHomeRoute]);

  // The toast reads the arrival as it shows: a garden switch during its delay moves where the
  // uploads are listed, and uploads sent meanwhile leave nothing to say.
  const latestArrival = useRef(arrivalToastSpec(arrival, status === "none"));
  useEffect(() => {
    latestArrival.current = arrivalToastSpec(arrival, status === "none");
  }, [arrival, status]);

  // Once per tab and account, only on the Home the session opened on. An unresolved queue
  // waits; a failed garden read can still announce uploads without inventing a destination.
  useEffect(() => {
    if (!isAuthenticated || !isHomeRoute || hasShownArrivalRef.current) return;
    if (!normalizedAddress || arrival.kind === "pending") return;

    if (arrival.kind === "none" && status === "loading") return;
    if (hasArrivalPassed(normalizedAddress)) {
      hasShownArrivalRef.current = true;
      return;
    }

    // Mark it passed BEFORE scheduling so re-renders / remounts this session don't re-fire.
    markArrivalPassed(normalizedAddress);
    hasShownArrivalRef.current = true;
    if (!latestArrival.current) return;

    scheduleArrival(() => {
      const spec = latestArrival.current;
      if (!spec) return;
      const action = spec.action;
      toastService.info({
        title: intl.formatMessage({ id: spec.titleId }),
        message: intl.formatMessage({ id: spec.messageId }, spec.values),
        duration: 6000,
        action:
          action && spec.actionLabelId
            ? {
                label: intl.formatMessage({ id: spec.actionLabelId }),
                onClick: () => runArrivalAction(action),
                dismissOnClick: true,
              }
            : undefined,
        suppressLogging: true,
      });
    }, 700);
  }, [
    arrival.kind,
    status,
    intl,
    isAuthenticated,
    isHomeRoute,
    normalizedAddress,
    runArrivalAction,
    scheduleArrival,
  ]);

  // The header's lead: the chip once a garden is entered, which opens the switcher. Before that
  // there is no chip to cut a name off (DL-155): a member choosing reads the page's title, and
  // a member of no garden sees the directory, so Home's title stays for assistive tech.
  let lead: ReactNode;
  if (status === "choose") {
    lead = (
      <h1 className="truncate type-title-md text-text-strong">
        {intl.formatMessage({ id: "app.home.chooser.title" })}
      </h1>
    );
  } else if (status === "error" || gardenId === null) {
    lead = (
      <h1 className={gardenId === null ? "sr-only" : "truncate type-title-md text-text-strong"}>
        {intl.formatMessage({ id: "app.home" })}
      </h1>
    );
  } else if (status === "loading") {
    // The garden's name arrives with the list; the chip's place holds still meanwhile.
    lead = (
      <span
        aria-hidden="true"
        data-skeleton="garden-chip"
        className="h-8 w-36 max-w-full rounded-full bg-bg-soft-200"
      />
    );
  } else {
    lead = (
      <GardenChip
        gardens={myGardens.gardens.map(({ garden: g }) => ({ id: g.id, name: g.name }))}
        selectedGarden={
          garden
            ? { id: garden.id, name: garden.name, bannerImage: garden.bannerImage ?? "" }
            : null
        }
        onSelectGarden={(chosen) => chosen && pickGarden(chosen.id)}
        onOpen={openSwitcher}
        emptyLabel={intl.formatMessage({ id: "app.home.chooser.title" })}
      />
    );
  }

  let body: ReactNode;
  switch (status) {
    case "loading":
      body = <HomeLoading remembered={Boolean(gardenId)} />;
      break;
    case "error":
      body = <HomeError onRetry={myGardens.refetch} />;
      break;
    case "none":
    case "choose":
      body = (
        <HomeNoActiveGarden
          rows={rows}
          onExplore={openExplore}
          onPick={pickOnPage}
          onVisit={visitGarden}
        />
      );
      break;
    case "ready":
      // The journal stays mounted, out of sight, while a page it opened shows, so its rows and
      // layout are there to come back to. Its sheets open from its own state or from flags Home
      // closes on leaving, never from the Endowment flag a garden page reads.
      body =
        garden && activeMembership ? (
          <HomeJournal garden={garden} membership={activeMembership} />
        ) : null;
      break;
  }

  return (
    <article className="mb-6">
      <div ref={attachContent} hidden={!isHomeRoute}>
        <HomeHeader
          lead={lead}
          // The launchers wait for a garden, as the app bar does; while the account's gardens
          // load with none remembered, nothing shows that could turn out wrong (DL-155).
          launchers={
            gardenId === null ? (
              status === "loading" ? null : (
                <HomeProfileButton onClick={() => navigate(APP_ROUTES.profile)} />
              )
            ) : (
              <>
                <WalletSheetIcon onClick={openWalletSheet} />
                <DeferredLauncher
                  placeholder={<CommitmentsSheetIcon onClick={openCommitmentsSheet} actCount={0} />}
                >
                  <CommitmentsSheetLauncher onClick={openCommitmentsSheet} />
                </DeferredLauncher>
                <WorkDashboardIcon />
                {/* The bell reads the active garden's events: a remembered one while the list
                  loads, or the chosen one (DL-130). */}
                <DeferredLauncher
                  placeholder={<NotificationsIcon onClick={openNotifications} />}
                  requested={isNotificationsOpen}
                >
                  <NotificationsLauncher
                    // A new account or garden gets a launcher of its own, so a closing sheet
                    // never slides out over the next scope's events.
                    key={notificationsScope}
                    gardenId={gardenId}
                    gardenName={garden?.name}
                    open={isNotificationsOpen}
                    onOpen={openNotifications}
                    onClose={closeNotifications}
                  />
                </DeferredLauncher>
              </>
            )
          }
        />
        {/* The journal's sections close their sheets as Home stops showing or Your Work opens. */}
        <HomeShownContext value={isHomeRoute && !isWorkDashboardOpen}>
          <div className={status === "ready" ? "pt-2" : "padded pt-2"}>{body}</div>
        </HomeShownContext>
      </div>
      <Outlet />
      <AddedGardensToast home={isHomeRoute} onSwitch={pickGarden} onChoose={openSwitcher} />
      {isSwitcherPresent ? (
        <Suspense fallback={null}>
          <GardenSwitcherSheet
            isOpen={isSwitcherOpen}
            onClose={closeSwitcher}
            rows={rows}
            onPick={pickGarden}
            onVisit={visitGarden}
            onExplore={openExplore}
          />
        </Suspense>
      ) : null}
      {isWalletSheetPresent ? (
        <Suspense fallback={null}>
          <WalletSheet
            isOpen={isWalletSheetOpen}
            onClose={closeWalletSheet}
            startTab={walletStart ?? undefined}
          />
        </Suspense>
      ) : null}
      {isCommitmentsSheetPresent ? (
        <Suspense fallback={null}>
          <CommitmentsSheet isOpen={isCommitmentsSheetOpen} onClose={closeCommitmentsSheet} />
        </Suspense>
      ) : null}
    </article>
  );
};

export default Home;
