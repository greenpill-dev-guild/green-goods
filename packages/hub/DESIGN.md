---
version: alpha
name: Green Goods Hub Dialect
description: The Green Goods Hub dialect, the installed app's Warm Earth language at a denser setting. Extends the Warm Earth core DesignMD tokens.
extends: ../../DESIGN.md
surface: admin
dialect: hub
typography:
  body-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
  label-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
  app-title:
    fontFamily: Plus Jakarta Sans
    fontSize: 22px
    fontWeight: 600
    lineHeight: 28px
---

# Green Goods Hub: Design Brief

> Surface-specific creative direction for the Green Goods Hub. Use with the root `DESIGN.md`; lint this overlay and the root file separately.

## Surface Identity

| Mode | Audiences | Metaphor | Paradigm | Navigation |
|------|-----------|----------|----------|------------|
| **Desktop Hub** | Stewards, evaluators | Tending the garden, clipboard in hand | Command Surface | AppBar (top) + NavigationBar (bottom) + FabButton |

**Hub litmus test:** If inappropriate for Linear, GitHub, or Stripe's dashboard, it's inappropriate here.

---

## Creative Direction

**Physical metaphor:** The operations room of a community garden collective. A well-organized potting shed, with every tool in its place. Functional, purposeful, warm but not decorative.

**Key difference from the installed app:** the same language at a denser setting. Stewards meet the app's face, linen canvas and warm charcoal ink here, set tighter, with pill buttons, a tone per workspace and the Hub's own navigation. Nothing editorial: no serif headlines, no lookbook layouts. This is where the *work* happens.

---

## One Language, a Denser Setting

The Hub speaks the installed app's Warm Earth language at a denser setting. Its strict Material 3 rule is retired (DL-095): nothing here follows Material 3 because it is Material 3. Stewards use both surfaces in one sitting, so the pieces they meet on both should look and behave as one, while density, pill buttons, workspace tones and the navigation still tell them which surface they are on.

**Shared with the installed app.** Where Shared has the piece, the Hub renders it and tunes it through its own token block; it never restyles it (DL-031). So far:

- The face and the type roles: Plus Jakarta Sans, with one set of role names at each surface's sizes (DL-096, § Typography).
- The ground: the linen canvas with white cards, and one warm dark ladder (DL-097, § Workspace Tinting).
- The control-grade outline on fields, chips and secondary buttons, and one solid focus ring in each surface's focus role (DL-098).
- One count badge, the shared `CountBadge`, on the workspace tone's accent here (DL-099, § Workspace Tinting).
- The app's equal-width tabs: the tinted active cell under its accent label and underline, at the Hub's 36px height (DL-100, § Admin Component Pattern).
- Capsule chips with one selected fill: `AdminFilterChip` is the shared `Chip`, a 32px capsule that a selection fills with the workspace tone's action pair, the app's selected look in the tone (DL-101, DL-116).
- One card surface and one item row: the shared `.gg-card` with the app's 24px corner, edge and faint shadow, and the shared `ItemRow` for every record in a list, the row you look at and open (DL-102, § Card and selection grammar).
- One fact row: a review, a record's details and a settings list show the shared `FactRow`, a label beside its value in divided rows, at the Hub's 12px labels and 14px values, with a setting's control in the right slot (DL-109, § Card and selection grammar).
- The person row: lists of people on the shared `PersonRow`, an item row led by the person's avatar, with their highest role as its one chip, one count, and their name from the shared address display (DL-112, § Card and selection grammar).
- The phone sheet: below 640px every dialog and the side sheet take the app's bottom sheet material, grip and header, at the Hub's own 22px title (DL-104, § Admin Component Pattern).
- One field anatomy and one control: the label above an outlined box at the Hub's 8px corner and heights, with one 16px message line reserved only when the field has a hint, a counter, or can show an error (DL-105, DL-216, § Hub M3 1a Invariants). The box is the shared `TextInput`, `Textarea` or `NativeSelect` on the admin surface, inside the field family's label and message line, so its outline, focus ring, error border and disabled fill are the app's (DL-116).
- The active-tab pill on both bottom bars: the workspace tone's container here, the green container in the app (DL-107, § Navigation).
- Solid surfaces: every card, sheet, dialog and menu is opaque on both, and the Hub's nav dock below is the one translucent piece (DL-108).
- One action picker: with DL-111's code change, Submit Work picks its action from the shared `ActionPicker`, media cards with the action's banner in one listbox, laid out as the Hub's grid (DL-111, § Card and selection grammar); until that lands, the Choose step stays an `AdminSelectableCard` grid.

Each shared piece that follows joins this list with its decision-log row.

**The Hub's own dials**, kept because they were chosen for stewards (DL-095):

- **Density**: the compact control metric (buttons 28/32/40, each tier with a 44px finger box) and 14px body and labels (DL-011, DL-030; § Hub M3 1a Invariants).
- **Pill buttons**: every button is a pill, and the FAB is a capsule at both sizes (DL-010).
- **Workspace tones**: Review, Garden, Community and Actions each carry their own tone, spent on a fixed budget (§ Workspace Tinting); the active nav pill is drawn in it.
- **Inline filters**: filter chips and sort sit in the toolbar, so Pending and Approved stay one tap apart (DL-082).
- **Motion**: the Standard scheme on the spring tokens; a hover is an elevation step or the neutral ink layer, never a lift, and a card or item row takes the ink layer only (DL-102).
- **Navigation**: the AppBar, the NavigationBar dock and its FAB (§ Navigation).

**What leaves with the rule.** Each piece that Material 3 used to justify is replaced by the shared piece in its own change: the gray count chip gives way to the shared count badge (DL-099), the underline tab rail to the app's equal-width tabs (DL-100), the 8px chip to the capsule chip (DL-101), elevation as a card's surface and the 12px card corner to the shared card (DL-102), the warm gray phone sheet to the app's bottom sheet (DL-104), and the filled field with an underline to the outlined field with the label above (DL-105). Until its replacement lands, a piece keeps the anatomy this guide gives it.

**Tokens keep their names.** The `--m3-*` tokens are an internal layer under the shared names the views read, and a name changes only when a change has to touch it. Shape, depth and motion read from that layer and the admin aliases beside it:

- State layers: hover (8%), focus (12%), pressed (12%), dragged (16%)
- Shape scale: none (0px), xs (4px), sm (8px), md (12px), lg (16px), full (9999px), plus the shared card's 24px corner (`--gg-card-radius`, DL-102): cards take 24px and item rows 16px, the installed app's cards. No 20 or 28px shapes (`--m3-shape-xl` is deleted). Use admin-prefixed `--admin-radius-*` tokens for these shapes; admin **remaps** the shared `--radius-*` aliases onto this scale (`rounded-xl`/`rounded-2xl` resolve to 16px) rather than inheriting the Warm Earth runtime values.
- Single elevation ladder: `--m3-elevation-0/1/2`, plus the warm `--admin-chrome-shadow` reserved for floating chrome (nav dock, FAB). Below 640px a dialog or the side sheet is the installed app's bottom sheet and casts its float shadow (DL-104). A card's surface is its fill, edge and faint shadow (`--gg-card-shadow`, DL-102), not an elevation step. The old 0-5 scale and `--e1/e2/e3` aliases are deleted.
- **Spring motion (`--spring-*`)** is the only easing; the admin motion roles below alias it.
- **Controlled Chrome**: the nav dock (NavigationBar + FAB) is the only translucent surface, a flat `rgb(var(--admin-surface-0) / 0.85)` with a 12px backdrop blur, a warm ambient shadow (`--admin-chrome-shadow`), and a 1px ink ring. The AppBar, MainSheet, and route frame are transparent, so content sits directly on the canvas. Dialogs, side sheets, menus, route cards, forms, tables, lists, and dense content stay solid (DL-108).
- **Admin motion roles** are tokenized through runtime aliases: route content uses `--admin-motion-route-content-*`, canvas tone changes use `--admin-motion-canvas-tone-*`, FAB menus use `--admin-motion-fab-menu`, and interactive state changes use `--admin-motion-state`.

**Enforcement:** `bun run check --only design-tokens` fails if admin source adds glass, backdrop blur, or decorative gradients outside the approved chrome CSS boundary: `src/index.css` plus `src/styles/admin-m3-tokens.css` (tokens + Controlled Chrome material rules), `src/styles/admin-m3-components.css` (admin-owned component skins and motion), and `src/styles/admin-layout.css` (the layout and surface classes admin components render, including the media scrims; Storybook imports it too, so stories lay out as the product does). The old `admin-m3-overrides.css` is deleted.

---

## Canvas Grid Layout

CSS Grid with named areas:

```
┌──────────────────────────────────────────┐
│  canvas-area-top                         │  ← AppBar (Z3): garden context,
│  (AppBar)                                │    search, settings, avatar
├──────┬───────────────────────┬───────────┤
│      │                       │           │
│      │     MainSheet         │           │  ← MainSheet (Z2): workspace content
│      │     (content zone)    │           │    Stays at rest when dialogs open
│      │                       │           │
├──────┴───────────────────────┴───────────┤
│  canvas-area-bottom                      │  ← NavigationBar (Z3): workspace
│  (NavigationBar + FabButton)             │    switching + primary FAB action
└──────────────────────────────────────────┘
```

- **Overlays:** every workspace action and detail/inspection flow is a centered `AdminDialog` (the old side-sheet renderers are deleted), except the page a garden jar's or a position's row opens in place beneath it (DL-113); their Deposit, Withdraw and Claim and their editors' confirmations stay dialogs. Creation flows and inspectors keep the left-inspector channel: views publish a descriptor through `useLeftSheetConfig`, and `LeftInspectorDialog` renders it as an `AdminDialog` carrying the workspace tone. The three global AppBar surfaces (profile/settings/notifications) route through the right-sheet registry into the `AdminSideSheet` inspector (right-docked within the canvas chrome bounds on desktop, a bottom sheet on mobile). Profile and settings are separate sheet contents on desktop; the tabbed account surface (Profile | Settings) is reserved for the mobile account route.
- **MainSheet recession:** retired. The canvas stays at rest; depth comes from the dialog's own scrim (the `isReceded` prop is no longer passed).
- **Phone gutter:** below 600px the page has one 12px side inset, `--admin-main-inline-gutter-mobile`, and the shell applies it once: the AppBar row and the main scroll area take it, so the GardenChip, the route header, the tab rail, and every card share one edge. Nothing inside adds to it. The route frame's side padding starts at 600px (24px, then 32px from 1024px), and a view never wraps its page content in its own `px-*`. A card's padding is the only other inset. A dialog is a full-width sheet at that size and keeps its own 16px.

---

## Typography

- **Plus Jakarta Sans** across everything: titles (600), body (400), labels (500)
- The type roles, at the Hub's density: `type-title-lg` 22/28 for dialog and flow titles and the app bar · `type-title-md` 16/24 for the route header, flow step titles via `FlowStepHeader` (title only, pinned above the fields; DL-219), every card title, section titles via `AdminCardTitle`, and every state's title (DL-106) · `type-title-sm` 14/20 for selectable-card and work-card titles and compact review values · `type-body` 14px body and `type-label` 14px labels (every button size, DL-030) · `type-label-sm` 12px labels and `type-meta` 12px meta and field messages · field labels at the field title's 14px / 500, above the control (`gg-field-label`, DL-105) · `type-meta-sm` 11px for chips and the smallest supporting lines · `type-field` for field text and checkbox and choice labels, 16px on touch widths and 14px from 640px. The installed app uses the same roles at its own sizes. The chrome already declares the workspace, so the route header is a waypoint, not a headline. No display or headline ramp: nothing in the Hub takes a display size.
- Every size comes from these roles (the `type-*` utilities in shared `theme.css`, set to the Hub's values in `src/index.css`). The Material `text-title-*`, `text-body-*`, and `text-label-*` aliases and the `label-*`, `body-*`, and `subheading-*` classes are retired, and the Hub's theme no longer defines them; `check:design-tokens` fails on them, on the shared theme's other sizes (`text-paragraph-*`, `text-title-h*`, and the like), and on a raw Tailwind size anywhere in `src/`, stories included (frontend-design Rule 9). The shared components the Hub draws (the garden chip, the header's meta line, status pills, record cards, empty states) use the same roles.
- Utility copy, status language, and task framing, not marketing copy. The things in a pool are promises in every label ("Seed Promises", "10 promises", "Add 5 Promises"), Pool names only the container, and code keeps "commitment" (DL-071). The Garden workspace's tab for them is Promises: its card for the people asking to take promises up is Review Promises ("Nothing to review." when empty, "To review" in What needs you), its list card is Offers and Requests (DL-196), and Pool Status and Pool Funding keep the container's name, as do the routes and the code (DL-077).
- Labels and timestamps are the most important typographic element (stewards scan metadata). Times read in the viewer's zone: a timeline says "Today, 3:42 PM", "Yesterday, 9:05 AM", then the date and time, with the year only when it isn't this one; a queue age stays relative (DL-044), with the full moment in its `<time>` title; a due date in a row adds its time within 48 hours ("due tomorrow, 3:42 PM"); an exact deadline gives date, time and zone. Each section that lists times carries one "Times in PDT" label, and each `<time>` a machine-readable `datetime` (DL-069).
- Every person or garden named in a line of text or a decision row takes one style, 14px semibold, whether it is a profile name, a Green Goods or ENS name, or a short address (`PersonName`, DL-070), and a person's name comes from the shared address display, so it reads the same everywhere. A person row names the person in its 13px card title (DL-112).

---

Headline numbers use the shared `StatTile` at `type-title-lg` (22px / 600), the one metric exception to the title roles above. Its label is 12px / 500 and its optional delta 12px. Lists of facts keep `FactRow` at 12/14, and every card subtitle uses `type-body` (14px) (DL-136).

## Workspace Tinting

The canvas is the same warm linen as the installed app, `#FAF8F5` (`--m3-surface-container-low` in light, the warm dark floor `--m3-surface` in dark), and never changes color per workspace. Cards are white in light and sit ten points of lightness above the canvas in dark, with an 8% ring, so a card never blends into the ground (the dark ladder is the shared Earth ramp in `theme.css`, DL-097). Each workspace's tonal palette (defined in `admin-m3-tokens.css`) appears in exactly six places:

1. **Active tab**: the `AdminTabRail`'s active cell, a 10% tint of `--tone-on-surface-accent` under the accent label and its 2px underline (DL-100).
2. **Active nav pill**: the NavigationBar active item, via `--tone-primary-container` / `--tone-on-primary-container`.
3. **At most one filled header action**: the single `--tone-action` filled button per route. A review surface such as Review fills none: its whole action set renders outlined, and the declared primary still sorts rightmost and fills the FAB (DL-043).
4. **The FAB**: the nav-shell `FabButton`, the workspace's primary action, filled with `--tone-action` and labeled in `--tone-on-action`.
5. **Count badges**: the shared `CountBadge` on an `AdminTabRail` tab where something waits on the steward, active or not, filled with `--tone-on-surface-accent` and inked with `--tone-on-action` (DL-099, DL-134).
6. **A selected filter chip**: `AdminFilterChip` while it is selected, filled with `--tone-action` and labeled in `--tone-on-action`, the installed app's selected look in the workspace tone (DL-101).

One atmospheric allowance on top: a faint top-of-canvas wash from `--tone-surface-tint-color` (5% light / 10% dark) fading to transparent by 320px. Everything else on the canvas stays neutral ink and stone. The focus role (`--tone-focus-ring`, below) is not one of the six: it rings focus and marks the record a list has open (DL-098, DL-103).

Color roles:

- `--tone-action` is for filled action backgrounds and a selected filter chip's fill.
- `--tone-on-action` is the text/icon color on filled action backgrounds and a selected filter chip, and the count badge's ink.
- `--tone-primary-container` / `--tone-on-primary-container` are the active-selection container pair (the nav pill).
- `--tone-on-surface-accent` is for colored text/icons on solid surfaces, fills the count badge (DL-099), and at 10% tints the active tab's cell (DL-100). It equals the action fill in every tone but Community, where it is orange-800 (white at 7.09:1 on the Hub's amber ramp) beside the orange-700 fill (5.02:1).
- `--tone-focus-ring` is the Hub's value of the one focus role; it resolves to action tone in light mode and on-surface accent in dark mode, and the shared controls draw it as one solid 2px ring (DL-098). A card or row also draws it as the border that marks the record its list has open: 3px on the shared media card and item row (DL-102, DL-103), and the older 2px `--edge-focus` on `WorkbenchCard` until it moves onto them; `WorkbenchRow`, which nothing renders, keeps it until step 19's code change deletes it. The installed app sets the same role to its green.
- `--tone-surface-tint-color` feeds only the canvas wash.
- `--m3-outline` is the control-grade boundary for fields, chips, and outlined buttons; the shared fields, chips and secondary buttons draw it through `--gg-control-outline` (DL-098).
- `--m3-outline-variant` is a decorative hairline, not a control boundary.
- Deleted tone roles (do not reintroduce): `--tone-canvas`, `--tone-strength`, `--tone-tint`, `--tone-tint-2`, `--tone-accent`, `--tone-secondary`, `--tone-outline`, `--tone-surface-variant`.

---

## Admin Component Pattern

The Hub's controls are the shared family on its compact metric. Views render the shared `Button` and `IconButton` directly, tuned by the Hub's tokens (DL-115; with DL-119's code change no adapter stands in front of them), and the **Admin* wrappers** that remain are composites over shared pieces, each kept by its decision row: the field family with its label and message layout, `AdminInputChip`, `AdminCheckbox` and `AdminChoiceGroup` (DL-116), the `AdminDialog` shell (DL-117), and `AdminCard` over `.gg-card` with the pieces DL-118 lists. Around them sit admin-owned shell and layout families that intentionally do not carry the prefix: the Shell forks (`AppBar`, `NavigationBar`, `MainSheet`, `FabButton`), `CanvasLayout` and the `Canvas*` route-state surfaces, the `Account*` panels, the `ActionFlow*` flow chrome, and named singletons (`PageHeader`, `CommandPalette`, `ConnectShell`, `LeftInspectorDialog`).

Wrappers (22 once DL-109's code change retires `AdminSettingRow` for the shared `FactRow`, and DL-119's retires `AdminButton` and `AdminIconButton`): AdminCard, AdminCheckbox, AdminChoiceGroup, AdminConfirmDialog, AdminDialog, AdminFieldGroup, AdminFilterChip, AdminInlineField, AdminInputChip, AdminLinearProgress, AdminListRow, AdminReasonDialog, AdminSearchToolbar, AdminSelect, AdminSelectableCard, AdminSideSheet, AdminSortSelect, AdminTabRail, AdminTextArea, AdminTextField, AdminTooltip, AdminViewActions. (AdminSelect is the form select added 2026-08-29. It lives in `AdminTextField.tsx` beside AdminTextArea; the toolbar `AdminSortSelect` stays toolbar-only. AdminFieldGroup carries the family's label/hint/error anatomy for group-shaped fields (checkbox grids, repeating rows, upload wells). AdminCard also exports AdminCardHeader/Body/Footer slots, which retired the legacy shared `Card` from admin production code (2026-08-30). AdminBadge, AdminFab, and AdminListItem were deleted 2026-08-29 for having zero production consumers; the dock FAB is `Shell/FabButton`. AdminListRow, added 2026-09-30, is the list row that opens its record; unlike AdminListItem it owns only the row's box, so a row of any content can adopt it.)

Where a shared piece fits, the wrapper draws it in place and keeps its name and props, so its call sites do not change (DL-118): `AdminCard` and its slots are the shared card surface, and `AdminListRow` takes the shared row corner. `AdminSelectableCard`, `AdminTabRail`, `AdminTooltip`, `AdminLinearProgress`, `AdminViewActions`, `AdminLoadingScreen` and `AdminSignIn` have no shared counterpart and stay the Hub's.

**Adoption is enforced**: the wrapper-adoption sweep in `check:design-tokens` fails any new shared field primitive (`TextInput`/`Textarea`/`NativeSelect`/`FormField`/local re-wraps), raw `<button>`, or legacy `Card` render in `packages/hub/src` outside the audited baseline (13 sanctioned residue sites: state-layer row/card buttons, the avatar identity tile, stepper dots). The wrappers' own files are outside the sweep, which is where the field family renders the shared controls (DL-116). Typography is enforced the same way: every size comes from the `type-*` roles (§ Typography), and the type sweep fails on a raw Tailwind size, a retired Material alias or named class, or any other shared-scale size.

### Card and selection grammar

- **One card surface** (DL-102): every card is the installed app's card, the shared `.gg-card`: white on the linen canvas or the lifted card in dark, a 1px edge in both themes, a faint shadow in light, and the 24px corner. `AdminCard`'s elevated and outlined variants draw it; its filled variant keeps its tint on the 24px corner with no edge. A card never lifts on hover; it takes the neutral ink layer. Cards in a list sit 12px apart (`--gg-list-gap`).
- **The item row** (DL-102): one record in a list, the row you look at and open, is the shared `ItemRow`, 88px in every state and language: the item's photo or a centered 56px icon tile, a one-line 13px title, its one pill under the title, one 11px detail line of at most two details (with an optional third garden join date for member rows, DL-206), and its one action in the right slot, or, on a row with none, the amount the item carries (DL-113); a work row adds the 2px status edge; a selected row takes the focus role's 3px edge, which marks the open record and sits outside the tone budget (DL-098). On a phone (below 600px) Review's queue lists work rows in place of `ReviewWorkCard`'s photo grid; from 600px it keeps the card grid. A decision row keeps its two paired acts (interaction-patterns § 5), and a row whose height follows its content stays `AdminListRow`. Assessments and hypercerts are item rows wherever they are listed (Review's record tabs, the garden's Impact tab and its panels): the record's icon, its title, no pill, and its date, then the assessment's domain or the works the hypercert bundles (DL-111).
- **Promises** (DL-110, DL-220): Offers and Requests lists each promise as the shared commitment row, `CommitmentRow`: the offer or request icon in the tile, one pill (the state in the Hub's words, "Past due" when it can be expired, or while it lasts "Confirming…", "Not sent" or "Didn't send"), the 2px edge in the pill's tone, and a detail line reading kind, who holds it, and time left ("due tomorrow", "due in 3 days" within a week, a date beyond). Promise rows show no reward line when there is none. On a phone, the reward moves into the detail line ("Request · due Dec 8 · 50 G$ reward") so the title gets the full row, and the right slot holds only an act as a 40px icon button. Copies made together are one row with their number on the tile and the available count in the pill. The row's act takes its right slot: Expire Now… on a past-due promise, Finish Creating (n) on a group whose copies didn't send, and Discard with Send Now on a promise still queued on this device, whose act phase line leads its details while an act runs, else why it cannot go, else its units, since it has no dialog yet. On a row narrower than 480px, Expire Now… is its icon and a queued promise's two acts stack (DL-120). The Review Promises card and Review's Confirm queue stay decision rows. Kept This Season keeps its number and adds campaigns to its note ("of 30 · 2 more in campaigns").
- **The person row** (DL-112): a list of people (the member directory, a garden's supporters) is the shared `PersonRow`, the item row led by the person's 56px round avatar, their photo or a person glyph on the row's quiet fill, the glyph also holding the circle while their photo is looked up (DL-161). Its title is the name the shared address display resolves, its one pill is the person's highest role as a neutral chip, and its detail line holds the list's facts, such as how many roles the person holds when it is more than one or a funder's yield (the gardens they support when their deposits are in several assets, whose yields never add up, DL-114). In a garden member directory, its owners and stewards see the last recorded contribution in place of the membership date on compact rows, with a short localized label and the complete date; any role count stays secondary, and the row keeps its compact height. Other readers keep their existing membership facts. Member details preserve the membership dates and add the full Last recorded contribution fact only for that garden's owners and stewards; no record and unavailable records have different wording (DL-187). A directory row keeps Manage Roles as its one action, an icon button in the right slot. Decision rows (people asking to join, people asking to take a promise up) keep their two acts, Manage Roles keeps a check chip for each role and reviews the picked pairs before anything is signed (DL-049, DL-173), the Add Members queue shows the role each person is about to be given, a promise's roster keeps each person's assigned rows and credits, and the group inspector's rows stay promise rows, with their proof timing, confirmer, reward, repeat and state. Where row space permits, append the selected garden's join date after contribution and any role count. Secondary facts drop whole as space narrows; details retain both dates (DL-206).
- **Jars and vaults** (DL-113): a garden's cookie jar on Community → Payouts, an endowment position on Community → Endowment and a campaign cookie jar are item rows with no action on the row. The row names the asset (a campaign jar, its title) and takes one pill (a garden jar's Paused, then Limit too low in place of Active; a campaign jar's Needs review when its details could not be read; a position's only when deposits are off), one detail (what a claim pays, or how many have deposited) and, in the action's right slot, the amount: the value with its asset, never cut, over what it is. The row opens its page in place, right under it on the card surface at the row's 16px corner, with what the row leaves out: a jar's address, limit and cooldown editors, signer note, funding, Deposit and Claim; a position's contract, yield, harvests, Deposit, Withdraw, harvest and pause. The page stays mounted while it is closed, so a write in flight keeps its state. A campaign jar's row opens its Manage dialog.
- **The fact row** (DL-109): the facts about one thing, on a review before a send, a record's detail panel or a settings list, are the shared `FactRow` in a `FactList`: the label beside its value in divided rows, the labels in one column as wide as the longest (up to 40%) at 12px in the sub ink and the value at 14px and weight 500, wrapping rather than cut. The list is a card of its own, or sits inset in the dialog section, card or status box that frames it. A review's Edit or a link out takes a row's right slot; a setting is a row with no value whose control takes the slot and whose label reads as a field title (Rule 15). It replaces `AdminSettingRow` and the local detail, info and review rows; a dialog's write target (`PoolTarget`) and a row that opens a record keep their own anatomy.
- `WorkbenchCard` (a shared Canvas primitive from `@green-goods/shared`, not an Admin* wrapper) is for the Actions workspace's actions, which stewards scan and compare in a grid; assessment and hypercert records are item rows (DL-111).
- `ReviewWorkCard`, the Review workspace's work card, is the shared media card (`MediaCard`, the card for an object with a picture of its own) with the work's photo mosaic as its picture and the domain and photo count as marks on it. From 600 to 1023px it stacks the mosaic on top, and on a phone the queue takes the work row (F7); from 1024px it lies wide, with a 192px mosaic column and the title, status, action, gardener and age beside it. The queue keeps at most two columns, even when sparse; each card grows with its column, with a 14px title and 12px meta. Every card in the queue keeps one height (DL-103, amended by DL-135).
- **Headline metrics** use the shared `StatTile`: a 12px / 500 label in the sub ink, a 22px / 600 value, and an optional 12px delta. Garden Health, Endowment balances and the Promises stats strip share it; list facts stay `FactRow` (DL-136).
- **Garden activity** uses the shared `ItemRow`: a work photo or event icon, title, status pill when known, and a detail line naming the actor and action. The whole row opens its item. The full feed groups events under localized day labels, shows twenty before Show More, and omits the category mark while a category filter is active (DL-142).
- `AdminCard` is for compact modules, stats, settings, status panels, and supporting detail regions.
- `ActionPicker` (shared, with DL-111's code change; until then Submit Work's `ActionChooserGrid` renders `AdminSelectableCard` radios) is how Submit Work picks an action, the same picker the installed app uses: a media card per action with its banner and its domain on it (an action whose domain the app does not know takes a neutral banner with no mark, listed as Other), a one-line title and what the action asks for, in one listbox with one tab stop, named for what it picks (`aria-label`): its cards are one list in reading order that wraps into two columns from 36rem (the listbox keeps its default vertical orientation), each card exposes whether it is chosen (`aria-selected`), the arrow keys move through that order and wrap, Home and End go to the first and last card, and Space, Enter or a press chooses (moving never chooses, because a choice resets the work); the chosen card takes the focus role's 3px border, outside the tone budget. The Hub lays it as a grid, two to a row once the flow dialog is 36rem wide (DL-111).
- `AdminSelectableCard` is for richer exclusive or multi-select choices where the option needs a title, description, icon, or metadata; once DL-111's code change lands, an action is picked with `ActionPicker`.
- `AdminListRow` is for a list row that opens its record: the whole row is the button, on the shared row's corner (`--gg-row-radius`, DL-118); its height follows its content, so it is not the shared `ItemRow`, and the open record is marked current. Actions stay the shared `Button`; choices stay `AdminSelectableCard`.
- `AdminChoiceGroup` is for compact single-select preferences and context switches inside dense panels.
- `AdminTabRail` is the exclusive mode/tab control for route-local views. Anatomy: the installed app's equal-width tabs at the Hub's 36px height (DL-100): equal cells on a hairline stone rule, the active cell tinted at 10% under the accent label and a 2px underline, and the shared `CountBadge` (DL-099) only where something waits on the steward: Review's Work (pending) and Confirm queues, Health's open alerts and the people asking to join a garden (DL-134). A total (members, payouts, the actions per domain) sits in the panel's own header line ("11 members"), and a flag (no approved work in 30 days, no endowment) shows no badge. The queue of people asking to join reads only through the steward's signature, so its badge holds what the last check found and never asks for one. Labels are 12px below 640px and 14px from 640px, at weight 500 whether selected or not. Below 640px the row fills the width; from 640px it is at most 180px per tab and keeps to the left. A cell never clips its label: one that needs more than its share takes it, and a row that cannot hold its cells scrolls with its edge fade (D18). Shared has no tabs piece, so the rail stays the Hub's (DL-118).
- `AdminFilterChip` is the compact filter grammar for toggles inside toolbars: the shared `Chip` (DL-116), a 32px capsule, outlined at rest, that a selection fills with the workspace tone's action pair, the installed app's selected look (DL-101), keeping the Hub's 44px finger box in layout. A selected chip shows its fill and `aria-pressed`, never a check mark, so selecting it never changes its width (DL-065).
- `AdminInputChip` holds something the steward chose and can take back out, such as a person named as a confirmer: a 32px outlined capsule with an optional avatar and a remove button. It stays the Hub's own, since the shared `Chip` is a button and a button cannot hold its remove button (DL-116).
- `EmptyState` (shared) is the state block for an empty list, a loading screen with words, a failed read, a feature that is not ready yet, and a route that cannot open: a 56px round tile, a 16px title, one line, and a shared `Button`. Its calm tile is neutral, never the workspace tone; a failure is announced (DL-106). It sits in its context's frame (a card body, a dialog, the route's space) and draws none of its own.
- Avoid new direct shared `Card` usage in admin route work unless the route is intentionally consuming an existing shared, non-admin surface.

Hub modals use `AdminDialog` or `AdminConfirmDialog` (DL-215). On desktop (640px and up) dialogs render centered on the Hub's own surface across three widths: **Small** (448px, `size="small"`) for confirms and short forms (Decline Membership, Manage Roles), **Medium** (672px, `size="medium"`) for details, lists, and search (Promise, Pool Details, Reserve Details, Campaigns, Search), and **Flow** (1024px, `size="flow"`) for multi-step work (Seed Promises, Submit Work, Create Assessment, Create Hypercert). Small and Medium dialogs fit their content up to 85% of the window (`85dvh`), then the body scrolls with header and actions pinned; Flow dialogs are always 85% tall (`85dvh`). The command palette (`variant="palette"`) is Medium and pinned 96px from the top. Below 640px every dialog is a full-width bottom sheet using the shared DL-014 height tiers (reused, not changed): **compact** (content-sized, up to 50%) for confirms, **tall** (70%) for Small and Medium dialogs (Manage Roles, details, search), and **full** (85%) for flows, the review queue, and notifications. At every width a structured dialog's header is the shared `SheetHeader` (DL-117): the Hub's 22px title, an optional target line under the title for what a consequential act writes to, the description and Close on the title's line, no leading icon, and a hairline under the header only while the body scrolls; flows and the command palette keep their own header. Below 640px the sheet takes the installed app's material and grip (DL-104), which marks the sheet and does not drag it. Pinned actions sit below the scrollable body via `SheetActions` (DL-117, DL-189, DL-190), and focus returns to the opener on close. `DialogShell` remains for shared or non-admin surfaces, not Hub modals. The three global AppBar surfaces (Profile, Settings, Notifications) are the one side-sheet exception: they render in `AdminSideSheet` (right-docked from under the AppBar to above the dock on desktop and scrolling inside with a pinned header; full-width bottom sheet on mobile), locked to `CanvasLayout` by `AdminSideSheetStandard.guard`.

### Lists scrolling inside cards

Long lists scroll inside their card at a fixed height with the scrollbar hidden, while the card header, filters, and search stay put (`AdminCard` `scrollable` + `AdminCardBody` `scrollable`, DL-217). Never use Previous / Next pagination anywhere in the Hub.

- **Applies to:** Members (card fills down to the dock and its list scrolls inside, replacing the 10-per-page pager), Supporters (rail card shows about four 88px rows and scrolls inside, no Show All, header keeps the total), Offers and Requests, Review Promises, the Activity day list, and Endowment History.
- **Phones:** a list shows 10 rows then Show More; the review queue shows 3 then opens a sheet.
- **Page-only lists:** Review's queue is the page's only content, so it uses page scroll between the AppBar and the dock with no visible scrollbar.
- **Finished seasons and campaigns:** always reachable. The Campaigns footer reads "1 open, 2 finished" and shows "Show All N" whenever anything is hidden, where N counts open, waiting, and finished cycles. The Campaigns dialog (Medium, 672px) lists Open, Waiting to Open, and Finished, each finished row with Archive….
- **Tab balance and filters:** the left column holds what grows; the rail holds what waits on you, then status. Below 1024px the right rail stacks under the main column in phone order (what waits on you first). Activity filters apply to both the calendar marks and the day list. Impact combines Work by Domain and Work by Action in one main-column card (actions grouped under their domain with domain totals), while the rail keeps Records, People in Kept Promises, and Evidence Collected. Notices such as Deposits Paused live inside the Status card, never as loose text.

### Loading skeletons

Each tab's loading state is its real layout with every card drawn as a skeleton inside its real frame at its loaded size: same columns, header, padding, card heights, 88px item rows, and 56px leads (DL-218). Fixed-height cards keep their height, and no spinners are shown.

- **Real chrome, skeleton content:** the workspace title and tabs render as real elements; header actions, stats, and card content render as skeletons. Expose one screen-reader status per loading view (for example, "Loading Promises").
- **Zero layout shift (`AdminCardSkeleton`):** every placeholder bar sits inside a box the exact height of the text line it replaces (`12/16`, `14/20`, `16/24`, `22/28`) so loaded text lands where the bar stood, and list rows match the 88px item row.
- **Tokens and motion:** skeleton fill (`--admin-skeleton-fill`) is `#ECE9E2` on `#FFFFFF` in light mode and `#4A4138` on `#2A221B` in dark mode. Bars run a 1.6s opacity pulse (`--admin-skeleton-pulse-duration`, `.admin-skeleton-bar`) that stops under `prefers-reduced-motion`.

### Flows and two-answer questions

- **Flow chrome (`ActionFlowShell` + `FlowStepHeader`):** flow dialogs are 1024px wide and 85% tall (`85dvh`) on desktop and use the `full` sheet tier (85%) on phones (DL-215, DL-219). `FlowStepHeader` renders the step title only at 16px/600 (`type-title-md`); step descriptions live in the desktop step list only. The step list, pinned step title (`ActionFlowShell` `stepTitle`), and footer stay pinned while only the fields scroll. On a phone the sheet header reads "Step 1 of 4 · What". Sending, sent, and failed states keep the shipped review-step status copy and `FlowSendFooter` actions (Try Again on failure; Done and Create Another / Submit Another after sending).
- **Two-answer questions:** two options render as two cards filling the row (halves), three in thirds, and four in quarters or 2x2 when labels would wrap (DL-219). Long option lists use dropdowns, never cards.

### Field message line and control geometry

- **Field message line (Hub only, DL-216):** reserve one 16px line (`--gg-field-message-lines: 1`) under an admin field only when the field has a hint, a character counter, or can show an error (required or validated). The error replaces the hint in that line so the form does not move. A field with none of these reserves no space. Keep error copy to one line; longer copy wraps and may push content below it. This supersedes DL-105's two-line reservation in the Hub; the installed app keeps two lines.
- **Field inset and trailing icon:** 14px inset to field text, 20px in the search palette. Trailing icons sit in a 36px box centered on the row; a select keeps 14px from chevron to edge.

---

### Edit Garden layout

Edit Garden fits a 900px-tall desktop viewport without scrolling its body: Name and Location share a row, the description has three lines, Open joining and Limit gardeners share one `FactList`, and domains use filter chips. The banner uploader sits in the identity card beside the form. Field message lines follow DL-216 (one 16px line reserved only where hint, counter, or validation exists). On phones the form stacks and the dialog body scrolls above its pinned footer. This layout is specific to Edit Garden.

## Workspace Scope and Consequential Writes

This is the admin's application of the root [Interface Principles](../../DESIGN.md#interface-principles) (4, 9, 12, 15). The principles are the source; this section names the admin pieces that carry them.

- **The GardenChip sets the scope.** Every workspace (Review, Garden, Community, Actions) acts only on the garden the AppBar's GardenChip shows. No tab, card, or dialog writes to another garden's records.
- **The protocol lives in its own garden.** The protocol pool is the Green Goods Community Garden's pool. Its console is that garden's Garden → Promises tab, like any garden's, and the protocol's operations (settlement, protocol funding, protocol confirmations, garden creators) appear in that garden's Community → Coordination tab and nowhere else.
- **Campaign cookie jars are protocol surfaces too** (DL-046). They span gardens, so they sit in that same garden: a Campaign Cookie Jars card on its Community → Payouts, shown to the protocol team only (`isProtocolTeam`, DL-174). Creating one is a flow dialog like every other create, and the `/cookies` URLs redirect to the card. `useIsProtocolGarden` is the one test both Community surfaces share.
- **Who may create a garden is decided there too** (DL-174). The Garden Creators card, last on that Coordination tab, lists the accounts on the deployment registry's allowlist, which may create a garden (the registry's owner may too); whoever creates one becomes its owner. The registry decides who sees the card: only an account it says may manage the list (the registry's owner and the Community Garden's owners and stewards). It renders nothing for anyone else, and a registry too old to answer hides it from everyone. The list is the chain's answer, never the request just sent: a `PersonRow` per account, two to a row once the card is 560px wide, with Remove as each row's one action. Add Creator sits in the card's header, or in its empty state while the list is empty, and opens a small dialog with one address field. Remove confirms first, naming the account and saying the gardens it created stay as they are. A change that may still land counts as sent: its dialog closes instead of offering to send it again. The list reads the chain again 2, 5 and 15 seconds after a send, so a change that lands later shows only on a later read.
- **One home per organism.** `GardenPoolTab` mounts only in the Garden workspace. Its protocol context comes from the pool it reads (`poolType`), never from where it is mounted. Mounting a writing organism anywhere else is a design decision to record, not a convenience.
- **Name the target.** Every pool write dialog names its pool with `PoolTarget`: a quiet "Writing to" line for a garden's pool, a warning for the protocol pool. A flow with a step rail puts the line at the foot of the rail, and on one line under the stepper on narrow screens (`ActionFlowShell`'s `target`); a dialog without a rail names it under its title through the dialog's `target`, the shared header's target line on phones (DL-104); the protocol pool's warning also stays at the top of the body (DL-066).
- **Show every signature.** A flow that sends several writes shows them all in `SetupProgressList`, each with a `TxStepMarker`: how many prompts are coming, which one the wallet is waiting on, which are confirming or done, where a run stopped, and a done state the steward closes. The same marker drives hypercert minting, so progress reads the same everywhere.
- **Say what every wait is for.** This is the Hub's side of the waiting rule in the quality contract (PRD-1495). Within 2 seconds a wait names what it waits for, and a send's stage is said in the shared words (`modules/transactions/send-stage`): "Confirm in your wallet" while the wallet is asked, "Confirming…" while the network confirms, "Still confirming…" once a send outlasts its 120 second receipt wait (it went out, and the steward can leave), and the Safe's signers once the wallet answers with a Safe proposal. The act phase line, the setup rows, the garden settings save and Submit Work take these words, not words of their own; the promise row's pill keeps "Confirming…" for an act on its way (DL-110). A wait on the wallet has no cut-off: at 20 seconds it says to open the wallet and offers Cancel where the act can stop waiting. Nothing reads as failed while a send may still land.

---

## Navigation

- **AppBar** (top context bar, Z3): GardenChip selector (with DL-124's code change, the garden's banner as its avatar, the app's chip apart from size), search, settings, notifications, avatar
- **NavigationBar** (bottom, Z3): Workspace tabs (Review, Garden, Community, Actions). Symbol-first. Role-adaptive visibility via permissions. The active tab carries a pill of the workspace tone's container behind its icon, with its label in ink at weight 600. The installed app's bottom bar draws the same pill in its green, and each bar keeps its own chrome (DL-107).
- **FAB** (`Shell/FabButton`): Per-workspace primary action, a capsule at both sizes (`rounded-full`): 48px circle in the dock, 56px extended capsule with label when floating on mobile (DL-010; capsule = the 9999 step of the admin radius set). Closed, it shows a plus in every workspace, in the workspace tone, whether it fires one act or opens a speed dial; a dial shows a close icon while open, and its rows name each act beside the act's own icon (DL-078). Integrated into NavigationBar via FabProvider.
- **Profile and Settings (DL-220):** On desktop, Profile redirects to Review and opens the `AdminSideSheet` account inspector with profile content; Profile and Settings run from under the AppBar to above the dock and scroll inside with a pinned header. On a phone, the header holds only the garden chip and notifications, and Profile and Settings are tabs of the Profile item in the bottom bar. Profile holds identity, Wallet, Your Gardens, and Steward Access (a titled "Steward access" section asking to steward another garden with "Request Access to Another Garden", excluding gardens already owned or stewarded, DL-139), with Disconnect as one full-width red row with a logout icon at the bottom. Settings holds Theme, Language, Network, and About; Refresh is an About row ("Reload the Hub. You stay signed in.") with an icon button. Never put two buttons side by side.
- **Garden tabs**: Health, Promises, Activity, Impact, with Promises present when the account can access it (DL-144).
- **Controlled Chrome**: only the NavigationBar/FAB dock is translucent, with flat `rgb(var(--admin-surface-0) / 0.85)`, a 12px blur, a warm ambient shadow, and a 1px ink ring (every dialog surface, menu and the account side sheet are solid, DL-108). The AppBar root and MainSheet are transparent while child controls can carry their own solid/hover states. Page content, tables, forms, and route cards do not use glass.

---

## Hub M3 1a Invariants

- **Single elevation ladder**: `--m3-elevation-0/1/2` plus `--admin-chrome-shadow` for floating nav/FAB chrome, and below 640px the shared sheet's float shadow on a dialog or the side sheet (DL-104); nothing else casts shadow, except the card's own faint shadow, which belongs to the shared card surface (DL-102).
- **Radius set**: 4/8/12/16/24/9999px only, the 24px step being the shared card's corner (DL-102); no 20 or 28px shapes anywhere in admin.
- **Six-use tone budget**: workspace tone appears only in the active tab, the active nav pill, at most one filled header action (none on a review surface, DL-043), the nav-shell FAB fill, the tab rail's count badges (DL-099, DL-134) and a selected filter chip (DL-101), plus the faint canvas wash; the focus role, which also marks the record a list has open (DL-103), is not counted.
- **Hover rule**: hovers are an elevation step-up or the neutral ink layer `rgb(var(--m3-on-surface) / 0.08)`, painted beneath the label on a filled control (`m3-state-layer-beneath`) so a hovered or pressed label keeps its rest contrast; a card or item row takes the ink layer only and never lifts (DL-102); a shared button takes the shared hover, its filled emphasis stepping to its tone's measured hover fill (`--tone-action-hover`, DL-009) and the others to the weak fill (DL-115); a selected filter chip answers a hover or a press with the ink layer beneath its label, at the Hub's state opacities (DL-122); never translate/scale lifts or hue shifts.
- **Views render the shared Button and IconButton (DL-115, DL-119)**: with DL-119's code change, a view renders the shared `Button` and `IconButton` directly, and `AdminButton` and `AdminIconButton` are gone (until it lands, those adapters render the same pieces): the primary in the workspace tone, the secondary on the control outline, the tertiary as text, the danger tone for a destructive act, and the compact, sm and lg sizes on the 28/32/40 tiers. A call site names its size, says `type` on a button that is not a link, sizes a leading glyph (16px at 28px, 18px otherwise) and gives an icon button's name as its tooltip too; a link drawn as either is `asChild`. Pill-shaped, Title Case action labels in en (DL-012; es/pt keep native casing). The chosen option in a set is an `AdminFilterChip`, not a button.
- **Shared pieces ride the shared family (DL-031)**: the shared components the Hub renders (FileUploadField, DatePicker, ConfidenceSelector, AudioRecorder, ImagePreviewDialog, toast actions, AssetSelector, AddressDisplay, Alert) keep their shared `Button` / `IconButton` / `Chip` / control anatomy; `index.css` sets the family's `--gg-*` tokens (pills, one 14px / 500 label, lg and md on 40, sm on 32, compact on 28, a 44px finger box) and `surface="admin"` puts a shared field on the responsive field tier and the switch on the M3 52 × 32 track. The same block keeps the buttons still while pressed, the icon buttons round with an 18px glyph, and a disabled button on the neutral pair (a 12% ink fill under a 38% ink label, no dim), with an aria-disabled one keeping its pointer for a hover reason (DL-115). A shared piece marks the buttons it lays out itself (`data-piece-control`), so they keep the app's layout, with no reserved margin and no height cap (DL-119). Never restyle a shared piece from admin; move the token.
- **Compact Hub metric (DL-011, DL-030)**: control heights ride the 28/32/36/40/44 scale, with buttons 28/32/40 (sm/md/lg, one 14px label, a 44px finger box on every tier: on the buttons, the shared hit box on `--gg-hit-block` with its reach reserved as margin (DL-115, DL-119), and `admin-hit-target` below 40px and `admin-hit-target-lg` on the 40px tier on the Hub's own compact controls, close buttons and AppBar icons), fields 44 with 16px text on touch widths (matching the installed app) and 40 with 14px text from 640px, outlined, with the label above and one 16px message line reserved only when a hint, counter, or validation exists (DL-105, DL-216), inline field 32 on the md-button axis, toolbar pills and tabs 36, chips 32, identity pill 36. Shell chrome (AppBar 56, FAB 48/56 per DL-010, nav dock) sits deliberately outside this scale.

---

## Do's and Don'ts

**Do:**
- Start from layout and flow before reaching for Card
- Use status language: "3 pending reviews" not "You have work to do!"
- Keep one dominant workspace surface per route
- Use the Review route (`/review`) as reference composition for new Hub surfaces
- Take the shared piece where Shared has one, and tune it through the Hub's tokens, never a restyle (DL-031)
- Use solid material for any text-dense surface (forms, tables, review panels)
- Reserve the Controlled Chrome dock material (flat 85% surface, 12px blur, warm shadow, ink ring) for the floating nav/FAB chrome only
- Route motion through the admin motion roles instead of one-off durations
- Check layouts at the sizes and in the languages root [`DESIGN.md` § Viewport and Language Checks](../../DESIGN.md#viewport-and-language-checks) marks for the Hub, including its conditions for a phone held sideways and for 1024px

**Don't:**
- Use editorial serif fonts (this is the potting shed, not the gallery)
- Add decorative gradients or hero imagery behind routine UI
- Write homepage, campaign, or executive-summary copy
- Nest multiple layers of rounded bordered panels
- Add side padding around a view's page content below 600px (the shell's 12px phone gutter is the only one)
- Apply glass, blur, or translucency to anything but the nav dock: route cards, menus, forms, tables, records, and dense content stay solid (DL-108)
- Use Inter (admin uses Plus Jakarta Sans)
- Justify a choice by Material 3 alone: the rule is retired (DL-095)
