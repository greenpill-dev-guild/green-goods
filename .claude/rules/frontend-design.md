---
paths:
  - "packages/admin/**/*.{ts,tsx}"
  - "packages/client/**/*.{ts,tsx}"
---

# Frontend Design Rules

Rules for all frontend code in admin and client packages.

## Rule 1: Header Consistency (admin canvas routes)

Admin views render their header through `CanvasRouteFrame` + `CanvasRouteHeader` (PageHeader
under the hood — views no longer import `PageHeader` directly). Never hand-roll h1/p headers.
Client views use the client shell patterns (`SiteHeader` / `AppShell`), not PageHeader.

```tsx
// Bad
<h1 className="text-2xl font-bold">{title}</h1>
<p className="text-gray-500">{description}</p>

// Good — canvas route composition
import { CanvasRouteFrame, CanvasRouteHeader } from "@/components/Layout";
<CanvasRouteFrame>
  <CanvasRouteHeader title={title} description={description} />
  {/* route content */}
</CanvasRouteFrame>
```

## Rule 2: Action Bar Separation

Actions go in the header's `actions` slot (a separate row, never beside the title). View-level
actions flow through `ViewAction` + `AdminViewActions` on desktop and the same action set via
`useViewActions` for the tablet/mobile FAB speed dial — do not duplicate them inline in route
bodies.

```tsx
// Bad — actions beside title
<div className="flex items-center justify-between">
  <h1>{title}</h1>
  <button>Create</button>
</div>

// Good — actions in the header slot
<CanvasRouteHeader title={title} actions={<AdminViewActions actions={viewActions} />} />
```

## Rule 3: Container Queries

Use `@container` / `@[Npx]:` for width-responsive components, not viewport breakpoints, when the component's layout depends on its own container width.

```tsx
// Bad — viewport breakpoint for card internal layout
"sm:flex-row sm:w-56"

// Good — container query
"@[480px]:flex-row @[480px]:w-56"
```

## Rule 4: Text Overflow

All user-generated text MUST have `truncate` or `line-clamp-*` AND a `title` attribute for hover tooltip.

```tsx
// Bad
<p className="truncate">{gardenName}</p>

// Good
<p className="truncate" title={gardenName}>{gardenName}</p>
```

## Rule 5: No Action Duplication

View-level actions in the `CanvasRouteHeader` `actions` slot / `AdminViewActions` (or the tab bar) are canonical. Do not create shortcut cards that duplicate them.

An empty state's Create button repeats a header action only while that header action is hidden: Review's Assessments and Hypercerts keep their empty-state Create below 1024px and hide it from 1024px (DL-138).

## Rule 6: Flex Height

Use `flex-1` on cards that should expand vertically within a flex container.

## Rule 7: Filter Alignment (card header rows)

`AdminCardHeader`, the header row of the shared card that `AdminCard` draws (DL-118), defaults to `items-center`; when stacking with `flex-col`, always add `items-start`.

```tsx
<AdminCardHeader className="flex-col items-start gap-3">
```

## Rule 8: Thumbnails

Entity references in lists (gardens, actions) include small thumbnails — 40px for generic lists — using `ImageWithFallback` or letter fallbacks. Shipped variants are sanctioned: `GardenChip`'s 22px avatar (the garden's banner with DL-124's code change), `ReviewWorkCard`'s media mosaic, the shared `ItemRow`'s lead, the item's own square photo as tall as the row or a 56px icon tile (DL-102), the shared media card's 104px banner on the action picker and the installed app's garden card (DL-111, with its code change), and, with DL-112's code change, a person's 56px round avatar (`PersonRow`).

## Rule 9: Typography Utilities

Text takes its size from the type scale, never from a raw Tailwind size (`text-xs` … `text-2xl`). That scale is the type roles: shared components use them on both surfaces (root `DESIGN.md` § Typography), and in admin each is at the Hub's density (`packages/admin/DESIGN.md` § Typography):

- `type-title-lg` 22/28 for dialog, sheet, and flow titles. The headline value in the shared `StatTile` also takes this role (DL-136) · `type-title-md` 16/24 for route headers, pinned flow step titles through `FlowStepHeader` (DL-219, superseding DL-063), card and section titles, and state titles (the state block, DL-106) · `type-title-sm` 14/20. Titles are weight 600.
- `type-body` 14px body · `type-label` 14px labels (500), every button size · `type-label-sm` 12px label (500) · `type-meta` 12px meta and supporting text · `type-meta-sm` 11px for chips and the smallest supporting lines.
- `type-field` for field text and checkbox and choice labels: 16px on touch widths, 14px from 640px (DL-030).

Card subtitles are `type-body` (14px). Headline numbers use `StatTile` (12px / 500 label, 22px / 600 value, optional 12px delta); lists of facts use `FactRow` at 12/14 (DL-136).

The roles are Tailwind utilities, so a weight, leading, or tracking utility adjusts them (`type-body font-medium`) and responsive variants work (`type-meta sm:type-body`). The Material `text-title-*`, `text-body-*`, and `text-label-*` aliases and the `label-*`, `body-*`, and `subheading-*` classes are retired; `check:design-tokens` fails on them and on the shared theme's other sizes (`text-paragraph-*`, `text-title-h*`, and the like) anywhere in `packages/admin/src` and `packages/shared/src`, and on a raw size anywhere in `packages/admin/src`, stories included.

Mind the role split: `type-label-sm text-text-soft` is the **eyebrow / metadata** token (card overlines, section meta); it is **not** a form-field label. A fact's label beside its value is the shared `FactRow`'s, on `type-label-sm` in the sub ink (DL-109). The title that labels a control goes through `FormField`, or a setting's `FactRow` (see Rule 15).

## Rule 10: Icon Sizing Convention

- `h-3.5 w-3.5` — inline badges only
- `h-4 w-4` — standard UI icons (buttons, menu items, list icons)
- `h-5 w-5` — prominent icons (stat cards, section headers, nav items)
- `h-6 w-6` — large icons (empty states, main nav)

## Rule 11: Grid Breakpoints

Always include `sm:` breakpoint. Never skip from single-column to `md:` 2-column.

```tsx
// Bad
"grid-cols-1 md:grid-cols-3"

// Good
"grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
```

## Rule 12: Accessibility — Status Indicators

Status indicators must not rely on color alone. Use icons alongside color (WCAG 1.4.1). Use `StatusBadge` for generic status. `ReviewWorkCard`'s semantic status chip pairs are the sanctioned Review exception — colors there are always icon/text-paired or text-labeled, never color-only.

## Rule 13: Dark Mode — Semantic Tokens Only

Never use raw Tailwind colors (`bg-neutral-*`, `text-gray-*`). Always use semantic tokens (`bg-bg-sub`, `text-text-strong`).

In admin, views color through the Warm Earth aliases (`text-text-strong`, `text-text-sub`, `bg-bg-white`, `border-stroke-soft`, …). The M3 role tokens (`rgb(var(--m3-*))`) and `--admin-surface-*` belong inside the `Admin*` primitives (the field family included), the shell (`components/Shell`), and `ActionFlowShell`; `check:design-tokens` fails on a raw `--m3-*` color anywhere else in `packages/admin/src`, stories included. Workspace tone (`--tone-*`) keeps to Rule 18's budget.

## Rule 14: Modal Mobile Safety

Use the project dialog primitives — they own mobile safety. `AdminDialog` (admin) and
`DialogShell` (client/shared) already cap width to the viewport and present as a bottom sheet
on narrow viewports; `AdminDialog`'s `standard` and `confirm` variants draw the shared
`SheetHeader` at every width (flows and the palette keep their own header), and every
dialog's footer the shared `SheetActions` (DL-117, DL-190); consumers must NOT restate `max-w-*` overrides (the admin
`AdminDialogStandard.guard` test fails ad-hoc `max-w-*` on AdminDialog). Only a hand-rolled
modal (avoid building these) needs `max-w-[calc(100vw-2rem)] sm:max-w-lg` to survive 375px.

A Hub dialog's or flow's footer is the shared `SheetActions` bar (DL-189): 40px buttons 8px apart,
the main action on top when they stack below 640px and rightmost from it, Cancel outlined, Back
beside the way on in one row (`layout="steps"`), and a note or a send's progress in the bar's
`note` slot. An inspector whose actions are ways on with no main one passes several `secondary`
actions.

`AdminDialog`'s `actions` take the bar's props (`SheetActionsProps`), never buttons, and the dialog
draws the bar, so that slot cannot hold a hand-built footer (DL-190). `FormFlow`'s `actions` take
the same props for its page and sheet footers. Two paths stay open and are held by review: a flow's
`ActionFlowShell` `footer` is any node (the create flows pass `FlowSendFooter`, which draws the bar,
while a wallet-recovery footer still draws its own buttons), and a dialog's body can still pin a
`SheetFooter` of its own. Move either onto the bar when you touch it.
`AdminFieldActionAndFooter.guard` fails on a hand-stacked footer button (`w-full sm:w-auto`) in
`packages/admin/src` and anchors the `actions` type.

```tsx
// Good: the dialog draws the bar from its props
<AdminDialog
  open={open}
  onOpenChange={setOpen}
  title="Deposit"
  tone="community"
  actions={{
    note: signatureLine || null,
    primary: { label: "Deposit", onClick: deposit, disabled: !canDeposit, loading: isPending },
    secondary: { label: "Cancel", onClick: onClose, disabled: isPending },
  }}
>
  {/* the amount field */}
</AdminDialog>
```

Three things the bar does for every footer, so no caller repeats them:

- The `note` is the bar's one polite live region. Pass plain text or content with no `role="status"`
  of its own. While a note that comes and goes has nothing to say, pass `null`, not `undefined`:
  the region stays mounted and hidden, so the line can be announced when it appears.
- A loading action stays focusable and ignores activation, and `loading` wins over `disabled`:
  `disabled` makes an action natively disabled only while it is not loading.
- An action slot whose `type` or `form` changes is a new button. A press that swaps Try Again for a
  form's submit never lands on a button that has just become that submit.

## Rule 15: Form Fields

**Admin**: fields ride the admin field family — `AdminTextField` / `AdminTextArea` /
`AdminSelect` for single controls, `AdminInlineField` for the 32px inline axis, and
`AdminFieldGroup` for group-shaped fields (checkbox grids, repeating rows, upload wells). The
single controls and the inline field are the shared field at the Hub's density (DL-116): each
renders the shared `TextInput`, `Textarea` or `NativeSelect` on the admin surface inside its own
label, message line, icons and counter, so the box, its outline, the focus ring, the error border
and the disabled fill are the shared control's. `AdminFieldGroup` keeps its group shape, since
Shared has no group field. The family hands the control only layout: room for its icons, the 32px
inline axis, and, in `AdminSearchToolbar`'s pill, a box with no edge or fill of its own. Views
render the `Admin*` wrappers, never the controls: a shared `FormField`/`TextInput`/`Textarea`/
`NativeSelect` render in `packages/admin/src` outside the wrappers' own files fails the
wrapper-adoption sweep in `check:design-tokens`. For an inline **setting row** (field title
left, `Switch` or compact control right), use the shared `FactRow` with no value and the control as
its `action`, in a `FactList` (DL-109): its label reads as a field title.

**A button beside an admin field goes in the field's `action` slot** (DL-188). `AdminTextField`
and `AdminSelect` draw it in the control's own row, centered on the control at both field heights,
at the button's own size, with the message line under both. Never lay a button beside the whole
field and lift it with a margin (`mb-9`, `sm:mt-8`): the lift has to be worked out again for every
label, field height and message line, and the sites that got it wrong sat up to 8px off the
control's center. A button that acts on a list (Select Visible, Clear) sits with
the list's count, not beside its search field. In a file that renders `AdminTextField` or
`AdminSelect`, `AdminFieldActionAndFooter.guard` fails on `mb-9` and on a top or bottom margin at the
`sm`, `md`, `lg` or `xl` breakpoint, on any element. One file is exempt, for a button whose
neighboring field changes with the container's width. A lift written any other way passes the
guard, so review still holds the rule.

```tsx
// Bad: beside the whole field, lifted over the reserved message line
<div className="flex items-end gap-2">
  <AdminTextField label="Add a confirmer" className="flex-1" />
  <Button type="button" emphasis="secondary" size="compact" className="mb-9">
    Add
  </Button>
</div>

// Good: in the control's own row, centered on it
<AdminTextField
  label="Add a confirmer"
  action={
    <Button type="button" emphasis="secondary" size="compact">
      Add
    </Button>
  }
/>
```

**Client**: use the `FormField` component from `@green-goods/shared` for label+input+error
patterns, with the shared `TextInput`, `Textarea`, `NativeSelect`, `Switch`,
`FormattedAmountInput`, `DatePicker`, and `FileUploadField` as the controls — never a raw
`<input>`, `<textarea>`, or `<select>` with its own classes (Rule 19). Fields are 16px on the
default surface and an underline on the public editorial surface (DL-022, DL-024). Mark required fields in both surfaces (the admin family renders
its own aria-hidden asterisk from `required` — never hardcode `" *"` into label strings).

**The installed app and the Hub** lay a field out one way (DL-105, DL-216): the label above an
outlined control, at the field title's 14px / 500, with a message line under it. The installed
app reserves two lines for a hint or an error, so a message that fits never moves the form
(DL-105). The Hub reserves one 16px line (`--gg-field-message-lines: 1`) only when the field
has a hint, a character counter, or can show an error (required or validated, with
`reserveMessage` on validated optional fields without a hint); a field with none of these
reserves no space (DL-216, superseding DL-064 and DL-105's two-line reservation in the Hub).
The admin family, `FormField`, `FormattedAmountInput` and `DatePicker` draw that line with the
shared `gg-field-message`, and the admin family and the date picker take the shared
`gg-field-label`; each surface keeps its own corner and heights. `FileUploadField` still puts
its help above the upload well.

**A field-input label is never a hand-rolled eyebrow.** Labeling an input, toggle, or
selectable-card group with `type-label-sm text-text-soft` (the eyebrow/metadata token) makes that
field read visibly smaller and grayer than the family labels next to it — the Garden Profile
dialog regressed exactly this way. Route every admin field label through the field family
(`AdminTextField`/`AdminFieldGroup`) or a setting's `FactRow`; client labels go through `FormField`.

```tsx
// Bad — hand-rolled eyebrow token as a field label
<p className="type-label-sm text-text-soft">Open joining</p>
<Switch ... />

<label>Name</label>
<input {...register('name')} />
{errors.name && <p>{errors.name.message}</p>}

// Good — canonical admin field family
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { AdminFieldGroup } from "@/components/AdminFieldGroup";
import { AdminTextField } from "@/components/AdminTextField";

<AdminTextField label="Name" required error={errors.name?.message} {...register("name")} />

<AdminFieldGroup label="Forms of capital" required error={error} contentClassName="grid grid-cols-2 gap-2">
  {options.map(...)}
</AdminFieldGroup>

<FactList frame="inset">
  <FactRow
    labelId="open-joining"
    label="Open joining"
    description="…"
    action={<Switch aria-labelledby="open-joining" ... />}
  />
</FactList>
```

## Rule 16: Alert/Error Boxes

Use the `Alert` component from `@green-goods/shared` for all error/warning/info boxes. Never use inline styled divs.

```tsx
// Bad
<div className="bg-warning-lighter border border-warning-light rounded-md p-4">
  <svg>...</svg>
  <p>Something went wrong</p>
</div>

// Good
<Alert variant="warning" title="Connection Issue">
  Something went wrong
</Alert>
```

## Rule 17: Don't redeclare context the chrome already declares

Persistent chrome (`AppBar` GardenChip, workspace title bar, breadcrumb) is the canonical declaration of which entity the steward is in. Views, page headers, toolbars, list rows, and cards must not restate that same entity. Re-declaration steals vertical space, dilutes the chrome's authority, and trains the eye to ignore the very element that should be ground truth.

```tsx
// Bad — AppBar GardenChip already shows "Tech and Sun Hub"
<PageHeader
  title="Work"
  description="Review work flowing through Tech and Sun Hub."
  metadata={<MetaStrip items={[{ label: garden.name }]} />}
/>
<ItemRow lead={lead} title={...} details={[garden.name, age]} />
<Card>
  <p>{gardenName}</p>  {/* visible-body duplication */}
</Card>

// Good — header speaks to the stage; rows speak to their own status; chrome owns the garden context
<PageHeader title="Work" description="Review and triage pending submissions." />
<ItemRow lead={lead} title={...} status={{ label: "Pending", tone: "warning" }} details={[gardener, age]} />
<Card>
  {/* Garden context inherited from chrome; no body line needed. Keep it in
      hover-title for accessibility if the card may be detached from chrome. */}
</Card>
```

When to redeclare:
- A list **mixes entities** (cross-garden feed, multi-workspace dashboard) — then the row must name its garden because chrome can't.
- A card may be **detached** from chrome (PDF export, email digest, screenshot share) — keep an accessible `title=""` attribute even if the visible line is removed for in-app contexts.
- The body **disambiguates** (e.g., "the garden's vault is X, the parent DAO's vault is Y") — declaring the qualifier is the whole point of the line.
- A dialog **commits an irreversible write** — it names its target first (`PoolTarget` for pool writes), because the chrome cannot prove which pool or record the dialog is about to change.

Otherwise: trust the chrome. Anti-pattern guard for review: search the rendered DOM for the active garden / workspace / entity name; if it appears more than once outside chrome, justify it or remove it.

## Rule 18: Hub M3 1a Invariants (admin)

The six enforceable invariants of the Hub finish — treat violations as design regressions:

- **Single elevation ladder** — `--m3-elevation-0/1/2` plus `--admin-chrome-shadow` (floating nav/FAB chrome) are the only shadows, besides the shared bottom sheet's float shadow on a dialog or the side sheet below 640px (DL-104) and the shared card's faint shadow (`--gg-card-shadow`, DL-102).
- **Admin radius set** — 4/8/12/16/9999px plus the shared card's 24px corner (`--gg-card-radius`, DL-102); no 20 or 28px radii (`rounded-xl`/`rounded-2xl` remap to 16px in admin, so a card takes its corner from `.gg-card`, never from a `rounded-*` utility). `AdminCard` is the shared card and `AdminListRow` takes the shared row's 16px corner (`--gg-row-radius`), while `AdminSelectableCard` keeps its 12px (DL-118).
- **Six-use tone budget** — workspace tone appears only in the active tab (its 10% accent tint, label and 2px underline, DL-100), the active nav pill, at most one filled `--tone-action` header action (none on a review surface such as Review, DL-043), the nav-shell FAB fill, the shared `CountBadge` on a rail tab where something waits on the steward, filled with `--tone-on-surface-accent` (DL-099; a total goes in the panel's own header line and a flag shows no badge, DL-134), and a selected `AdminFilterChip`, filled with `--tone-action` (DL-101), plus the faint canvas wash. The focus role (DL-098), which rings focus and marks the record a list has open (DL-103), is not counted.
- **Hover rule** — hovers are an elevation step-up or the neutral ink layer `rgb(var(--m3-on-surface) / 0.08)`, painted beneath the label on a filled control (`m3-state-layer-beneath`) so a hovered or pressed label keeps its rest contrast; a card or item row takes the ink layer only and never lifts (DL-102); a shared button takes the shared hover, its filled emphasis stepping to its tone's measured hover fill (`--tone-action-hover`, DL-009) and the others to the weak fill (DL-115); a selected filter chip answers a hover or a press with the ink layer beneath its label, at the Hub's state opacities (DL-122); never translate/scale lifts or hue shifts.
- **Admin views render the shared Button and IconButton directly**: with DL-119's code change, a view renders the shared `Button` (`emphasis` primary, secondary or tertiary, `tone="danger"` for a destructive act) and `IconButton`, and `AdminButton` and `AdminIconButton` are gone (until it lands, those adapters render the same pieces, DL-115). Sizes are compact, sm and lg, which the Hub's tokens set at 28, 32 and 40px with a 44px finger box. A call site names its size, says `type` on a button that is not a link, sizes a leading glyph (16px at 28px, 18px otherwise) and gives an icon button's name as its tooltip too; a link drawn as either is `asChild`. Pill shape, one 14px label at every size, Title Case action labels (en; DL-012). The chosen option in a set is an `AdminFilterChip`, not a button; `EmptyState` takes a ready `Button` element as its action, and a dialog's action bar is the shared `SheetActions` (DL-117, DL-190). Control heights ride the DL-011 compact metric (buttons 28/32/40 with a 44px finger box on every tier, fields 44 on touch widths and 40 from 640px, pills and tabs 36; DL-030).
- **Shared pieces ride the shared family** — the shared components the Hub renders (FileUploadField, DatePicker, ConfidenceSelector, AudioRecorder, ImagePreviewDialog, toast actions, AssetSelector, AddressDisplay, Alert, and the dialogs' `SheetHeader` and `SheetActions`, DL-117) keep their shared `Button` / `IconButton` / `Chip` / control anatomy, and `index.css` sets the family's `--gg-*` tokens so they land on the Hub metric: pills, one 14px label, lg and md on 40, sm on 32, compact on 28, a 44px finger box, and the responsive field tier through `surface="admin"` (DL-031). The same tokens keep the Hub's buttons still while pressed, its icon buttons round with an 18px glyph, and a disabled button on the neutral pair (a 12% ink fill under a 38% ink label) instead of a dim (DL-115). A shared piece marks the buttons it lays out itself (`data-piece-control`), so they keep the app's layout, with no reserved margin and no height cap (DL-119). Never restyle a shared piece from admin; move the token. Where a shared piece fits, the Hub's own wrapper draws it in place and keeps its name and props (`AdminCard` over `.gg-card`); a wrapper with no shared counterpart stays the Hub's (DL-118).

## Rule 19: Client Buttons and Controls Come From the Shared Family

In `packages/client`, every action is the shared `Button` (`emphasis` primary / secondary /
tertiary), `IconButton`, or `Chip`, and every field a shared field primitive (`TextInput`,
`Textarea`, `NativeSelect`, `Switch`, `FormattedAmountInput`, `DatePicker`, `FileUploadField`;
DL-025, DL-031). The primitive owns the corner, one per surface for every emphasis (DL-026): the
16px field corner in the app (DL-029) and the capsule on the public website, at rest and while
pressed (DL-089). The height comes from `size` on the shared scale 48 / 44 / 40 / 32 (DL-023).
Never pass a radius, height, or vertical padding class to them, and never a `variant`: the legacy
class contract is gone.

A raw element is allowed only when it declares why: a `<button>` with a `role` of `tab`, `switch`,
or `radio`, or a `data-pressable` of `card`, `row`, `scrim`, `media`, `trigger`, `fab`, or `tab` (a
whole card or list row that opens something, a sheet scrim, a photo, the trigger for a hidden
picker or popover, a floating action button and its speed-dial choices, a tab without tab ARIA);
an `<input>` of type `file`, `radio`, `checkbox`, `hidden`, or `range`. A link that looks like a
button is `<Button asChild>`. Radii stay on the scale: no `rounded-sm`, `rounded-3xl`, or
`rounded-4xl` in client source.

`bun run check --only react-patterns` enforces this rule (`rule-19-client-shared-controls` in
`scripts/quality/check-react-patterns.js`) and fails on any hit; there is no baseline.

```tsx
// Bad — a hand-rolled secondary that drifts from the system
<button className="rounded-lg border px-4 py-2.5 text-sm">{formatMessage({ id: "app.common.retry" })}</button>
<input className="w-full rounded-md border px-3 py-2" value={amount} onChange={onChange} />

// Good
import { Button } from "@green-goods/shared/components/Button";
import { IconButton } from "@green-goods/shared/components/IconButton";
import { TextInput } from "@green-goods/shared/components/Form/ControlPrimitives";

<Button emphasis="secondary" onClick={retry}>{formatMessage({ id: "app.common.retry" })}</Button>
<IconButton aria-label={formatMessage({ id: "app.common.close" })} icon={<RiCloseLine />} onClick={close} />
<TextInput value={amount} onChange={onChange} aria-label={formatMessage({ id: "app.send.amount" })} />

// Good — a whole card that opens a detail view declares itself
<button type="button" data-pressable="card" onClick={openWork} className="rounded-lg ...">…</button>
```

## Rule 20: Interface Principles Come First

Every rule in this file applies root `DESIGN.md` § Interface Principles (grounded in *Don't Make Me Think*, *Refactoring UI*, and *Atomic Design*). Read that section before designing or reviewing UI, and run its five-minute review on every UI change. A screen that passes every rule here but fails that review is not done.

- A control never acts outside the scope the page announces, and a tab never changes scope silently.
- A write that needs several signatures says how many up front, shows each one landing, and ends on a done state.
- An organism that writes is handed its target explicitly and has one home; any other mount is a recorded decision.

> Full surface context: [.claude/context/client.md](../context/client.md) / [.claude/context/admin.md](../context/admin.md); implementation runbook: [.claude/skills/design/implementation.md](../skills/design/implementation.md).
