# Design Review Checklist

Unified PR review flow combining the design lenses. Run in order: each lens builds on the previous, and Lens 0 comes first.

---

## When to Use

- **Every PR** that touches UI components, views, or styles
- **Quick pass** (5 min): Lenses 0, 1 + 4 (Clarity, Regenerative, Compliance)
- **Full pass** (15 min): All lenses in order
- **New view/feature**: Full pass + Paradigm Validation (bottom of this file)

---

## Lens 0: Clarity and Scope

> Can someone tell where they are, what they are acting on, and what will happen?

Run the five-minute review in root [`DESIGN.md` § Interface Principles](../../../DESIGN.md#interface-principles) ("How we follow them"). It is the source; this lens only puts it first. The pass fails if any of its six questions fails: the five-second read, one primary action, no scope leaks or silent scope-changing tabs, designed in-between states, on-system values without color-only status, and explicit context for every mount of a shared organism.

---

## Lens 1: Regenerative Design

> Does this design regenerate or extract?

| # | Check | Pass | Fix if Fail |
|---|-------|------|-------------|
| 1.1 | **Value flow visible?** User can trace how their action connects to the system | | Add contextual text showing chain: "Your submission → steward review → assessment → funding" |
| 1.2 | **Succession-appropriate?** Feature complexity matches garden maturity | | Use progressive disclosure: hide advanced controls behind expansion, not removal |
| 1.3 | **Edge-enriched?** If at a stakeholder boundary, designed for bidirectional learning | | Add context from both sides: rejection shows steward's reasoning + past approved examples |
| 1.4 | **Failure as succession?** Error/empty/rejection states guide toward renewal | | Replace "Error" with actionable context. Replace empty states with "Here's how to get started" |
| 1.5 | **Growth-agnostic?** No engagement gamification, urgency manufacturing, or FOMO | | Remove countdown timers, streak indicators, competitive leaderboards, re-engagement cues |
| 1.6 | **Capability-building?** Increases independence, not dependency | | Ask: "If the platform disappeared, would this feature's value persist?" If no, redesign |
| 1.7 | **Regen aesthetic?** Solarpunk visual language, not degen financial terminal | | Use earth tones + natural light; replace PnL-style red/green with semantic status colors |
| 1.8 | **Honorable Harvest?** Takes only needed data, gives value back | | Audit data collection: remove fields not required for the feature's core function |

---

## Lens 2: Spatial Readiness

> Does this design use depth and material intentionally?

| # | Check | Pass | Fix if Fail |
|---|-------|------|-------------|
| 2.1 | **Paradigm declared?** Surface type chosen (Command / Ambient / Data Landscape / Conversational) | | Choose paradigm using the Decision Matrix below. Add comment to component: `// Paradigm: Command Surface` |
| 2.2 | **Surface solid?** No translucency or backdrop blur on a surface that carries content or controls | | Use an opaque fill and let the shadow tier carry depth; only the Hub's nav dock is translucent (DL-108). See `surfaces.md`. Admin: blur outside the admin chrome files fails `check:design-tokens` |
| 2.3 | **Depth hierarchy?** Z-axis used for information priority (Z0–Z4) | | Primary content at Z2 (main pane), contextual at Z1 (recessed), alerts at Z3 (elevated). See `surfaces.md`. Admin: depth is backed by the single `--m3-elevation-0/1/2` ladder plus the warm chrome shadow |
| 2.4 | **Hit targets ≥ 44px?** All interactive elements large enough for touch/gaze | | Use the shared `Button` / `IconButton` / `Chip` sizes, which keep a 44–48px hit area at every height (DL-023). Custom pressables use `min-h-11 min-w-11` (44px) |
| 2.5 | **Rounded corners scale?** Larger elements have larger radii; buttons share one corner per surface | | Client runtime scale (not stock Tailwind): tag `rounded-md` (8px), inner content `var(--radius-squircle)` (12px), field and item row `rounded-lg` (16px), card 24px from `.gg-card` (DL-102), panel `rounded-xl` (20px), modal `rounded-2xl` (24px), a bottom sheet's top corners 16px (`--radius-lg`, DL-104). Buttons: every emphasis 16px in the app and a capsule on the website, icon circle, chip capsule (DL-026, DL-029, DL-089), never a radius class on a button or field. Admin: badge 8, dialog/pane 16, pill 9999, and the shared card's 24px (DL-102) |
| 2.6 | **Progressive disclosure?** Information layers: glance → scan → engage → deep dive | | Surface summary first. Details on click/expand. Full data behind navigation |
| 2.7 | **Container-query aware?** Components adapt to container, not viewport | | Replace `@media` with `@container` where component may appear in different layout contexts |
| 2.8 | **Motion respects reduced-motion?** Animations degrade gracefully | | Wrap animations in `@media (prefers-reduced-motion: no-preference)`. Use `motion-safe:` prefix |

---

## Lens 3: Ecosystem Awareness

> Whose experience composes with whose?

| # | Check | Pass | Fix if Fail |
|---|-------|------|-------------|
| 3.1 | **Archetypes mapped?** Can name at least 3 user archetypes this surface serves | | Review the 15 archetypes in `ecosystem.md`. A card seen by Direct (gardener), Governing (steward), and Oblique (researcher) needs different emphasis |
| 3.2 | **Cascade visible?** Governing actions show blast radius before confirmation | | Add: "This will affect N gardeners" or "Rejecting this removes it from the assessment" before destructive actions |
| 3.3 | **Autonomic actors surfaced?** On-chain state, sync status, and resolver activity are visible | | Show sync badges (queued/syncing/confirmed), transaction status, indexer freshness |
| 3.4 | **Surrogate supported?** Can a steward act on behalf of a gardener? | | Check if flows work when user ≠ author (e.g., steward submitting for a gardener without a phone) |
| 3.5 | **Multi-archetype transitions?** UI adapts when user changes role (gardener → steward) | | Role-switch should update available actions without full navigation. Use role context from Hats |

---

## Lens 4: Compliance & Accessibility

> Does this meet WCAG 2.1 AA and Green Goods standards?

| # | Check | Pass | Fix if Fail |
|---|-------|------|-------------|
| 4.1 | **Labels on all inputs?** Every form field has a visible or sr-only label | | Add `<label>` or `aria-label`. Never rely on placeholder alone |
| 4.2 | **Error associations?** Validation errors linked via `aria-describedby` | | Add `id` to error message, `aria-describedby={errorId}` to input |
| 4.3 | **Color not sole indicator?** State conveyed through icon + color + text | | Add icon or text alongside color changes. Never red/green alone |
| 4.4 | **Focus management?** Modals trap focus, dismissal returns focus | | Use Radix Dialog (handles automatically). For custom overlays, add focus trap |
| 4.5 | **Keyboard navigable?** All actions reachable without mouse | | Test with Tab/Shift+Tab/Enter/Escape. Add `tabIndex` if needed |
| 4.6 | **Dark mode tested?** Component renders correctly in both themes | | Check in Storybook via theme toggle. Verify contrast ratios in both modes |
| 4.7 | **Responsive tested?** Works at every size the matrix in root [`DESIGN.md` § Viewport and Language Checks](../../../DESIGN.md#viewport-and-language-checks) marks for the surface: 320px, 375px, 768px, and 1280px on every surface, and a phone held sideways (844 × 390), 1024px, and 1440px where it marks them | | Use Storybook's viewport and Language toolbars; for a size the toolbar does not list (320px and sideways on most stories), resize the browser. Check container queries, not just media queries |
| 4.8 | **i18n ready?** All user-facing strings use `intl.formatMessage()`, and the header, hero, and controls hold their text at the matrix's sizes, in the languages it names for each | | Replace hardcoded strings. Update en.json, es.json, pt.json. Let a longer label wrap or its container grow; do not shorten a translation to fit |
| 4.9 | **Storybook story exists?** Component has story with loading/error/empty variants | | Create story file. Include `tags: ["autodocs"]`, add play functions for interactions |
| 4.10 | **Offline state handled?** Component degrades gracefully without connectivity | | Show cached data with freshness indicator. Queue actions for background sync |
| 4.11 | **Admin: single elevation ladder?** Only `--m3-elevation-0/1/2` (+ warm chrome shadow on floating chrome, the shared sheet's float shadow on a phone dialog or the phone side sheet, DL-104, and the shared card's faint shadow, DL-102) | | Replace any other shadow token or ad-hoc `box-shadow` with the ladder |
| 4.12 | **Admin: radius set?** Only 4/8/12/16/9999px, plus 24px for the shared card (DL-102) | | Snap to the nearest admin step (no 20 or 28px); a card takes its 24px from `.gg-card` |
| 4.13 | **Admin: tone budget?** Workspace tone appears only in its 6 sanctioned uses (active tab, active nav pill, one filled header action, nav-shell FAB fill, the tab rail's count badges, DL-099, a selected filter chip, DL-101), plus the faint canvas wash; the focus role, which also marks a list's open record (DL-103), is not counted | | Return extra tone usage to neutral ink/stone |
| 4.14 | **Admin: hover discipline?** Elevation step or neutral 8% ink layer only, the ink layer alone on a card or item row (DL-102), and a shared button's own hover, its tone's measured hover step on the filled one (DL-115): no lift, no glow, no hue shift | | Replace transform/glow hovers with elevation 1→2 or `rgb(var(--m3-on-surface)/0.08)`; a card's hover is the ink layer, never an elevation step, and a shared button keeps the shared hover (its tone's measured `--tone-action-hover` step on the filled one, DL-115), never an elevation step |
| 4.15 | **Buttons: Title Case labels?** Buttons are the shared `Button` and `IconButton` (pill and circle), which admin views render directly with DL-119's code change, naming their size; action labels are Title Case in en (DL-012: es/pt keep native casing); the chosen option in a set is an `AdminFilterChip`, not a button | | Name the size and emphasis on a view's shared `Button`; move a set's chosen option onto `AdminFilterChip`; fix sentence-case action labels |

---

## Paradigm Decision Matrix

Use when starting a new view or refactoring an existing one.

```
Q1: Is this a primary action area where the user DOES things?
    → Yes: Command Surface (high density, high contrast, controls visible)
    → No: Q2

Q2: Is this monitoring/status that the user GLANCES at?
    → Yes: Ambient Display (low prominence, peripheral, never demands attention)
    → No: Q3

Q3: Is this data exploration (charts, history, comparisons)?
    → Yes: Data Landscape (variable density, zoomable overview-to-detail)
    → No: Q4

Q4: Is this AI/guidance interaction?
    → Yes: Conversational (minimal chrome, content-forward)
    → No: Default to Command Surface
```

### Paradigm → Token → Component Mapping

Every paradigm sits on solid surfaces (DL-108); the paradigm sets density and primitives, not translucency.

| Paradigm | Density | Key Radix Primitives | Example Green Goods Surface |
|----------|---------|---------------------|---------------------------|
| **Command Surface** | High: controls visible | Dialog, Select, DropdownMenu, Toggle | Admin dashboard, review queue, garden config |
| **Ambient Display** | Low: glanceable | Tooltip, HoverCard, Progress | Sync status badge, garden health indicator |
| **Data Landscape** | Variable: zooms | Tabs, Accordion, ScrollArea | Assessment history, impact analytics, cross-garden view |
| **Conversational** | Sparse: message-focused | None | GreenWill agent interaction, guided onboarding |

### Paradigm → Tailwind Token Strategy

| Paradigm | Background | Border | Text | Shadow |
|----------|-----------|--------|------|--------|
| **Command** (admin) | Solid `rgb(var(--admin-surface-0))` | `--stroke-sub-300` hairline | `--text-strong-950` (high contrast) | `--m3-elevation-1` |
| **Ambient** (client) | Solid `var(--color-material-solid)` | `var(--border-material)` | `--text-sub-600` | None |
| **Data Landscape** | `--bg-white-0` canvas | `--stroke-sub-300` hairline | `--text-strong-950` | Variable by depth (`--shadow-elevation-*`) |
| **Conversational** | Transparent | None | `--text-strong-950` | None |

---

## Review Order Summary

```
0. CLARITY (Lens 0): Where am I, what am I acting on, what happens next?
   ↓ Catches: scope leaks, unnamed write targets, silent multi-step flows,
     undesigned in-between states (DESIGN.md § Interface Principles)
1. REGENERATIVE (Lens 1): Is this design aligned with regen principles?
   ↓ Catches: gamification, extraction patterns, degen aesthetics
2. SPATIAL (Lens 2): Is depth/material used intentionally?
   ↓ Catches: flat/generic UI, missing progressive disclosure
3. ECOSYSTEM (Lens 3): Does this consider multi-user cascades?
   ↓ Catches: single-user tunnel vision, hidden blast radius
4. COMPLIANCE (Lens 4): Does this meet a11y/i18n/responsive standards?
   ↓ Catches: accessibility violations, missing stories, hardcoded strings
5. INTERACTION (admin surfaces): Does this follow interaction-patterns.md?
   ↓ Catches: left-aligned action clusters, tab-varying view actions, dialog
     shell changes mid-flow, flows without visible entries, banner-as-status,
     invented components outside the shipped palette
```

**Lens 5 is mandatory for every admin design round (shipped console, prototypes, or
AI-generated output) and runs as an explicit checklist pass against
[interaction-patterns.md](./interaction-patterns.md) before publishing.** A green prototype
build does not substitute for it (2026-08-16 lesson: validators check structure, not design).

---

## Closing the Loop: Automated Enforcement

Each lens has a manual review pass. Some lenses also have automation that runs today; the rest are on the roadmap. Treat rows marked **Wired** as real CI defenders. Treat **Proposed** / **Partial** as gaps to fill, not as guarantees that anything will catch a regression.

| Lens | Manual Review | Automation | Status |
|------|--------------|-----------|--------|
| **1: Regenerative** | Value-flow, succession, recovery, motivation, capability, and aesthetic checks | `bun run check --only vocabulary` scans `packages/*/src/i18n/*.json` for `linter_enforced.terms` from `scripts/data/banned-vocabulary.json`, and the agent's copy tests hold its chat copy to the same list; prompt-only admin/client vocabulary is guidance, not a runtime check | **Wired** |
| **2: Spatial** | Paradigm declared, surfaces solid | Chromatic visual regression on paradigm-tagged stories; `@container` coverage lint | **Proposed** |
| **3: Ecosystem** | Archetype mapping, cascade visibility, surrogate flows | Playwright role-based flows (gardener / steward / evaluator / funder); vitest surrogate-path tests; indexer archetype-span checks | **Proposed** |
| **4: Compliance** | WCAG 2.1 AA, i18n readiness, responsive breakpoints | `@storybook/addon-a11y` (installed, not CI-gating); viewport tests at the matrix's sizes (root `DESIGN.md` § Viewport and Language Checks); i18n-key coverage lint; `prefers-reduced-motion` vitest matcher | **Partial** (addon installed, no CI gate) |
| **Cross-cutting** | Token consistency across docs and implementation | `bun run check --only design-tokens`: spec ↔ `theme.css` (shared) + `packages/hub/src/styles/admin-m3-tokens.css` / `admin-m3-components.css` + `token_version` declared in `design/SKILL.md` | **Wired** |

### Quick wiring reference: currently runnable

```bash
# Lens 1: lint-enforced banned vocabulary in user-facing i18n strings
bun run check --only vocabulary

# Cross-cutting: Warm Earth token spec ↔ theme.css + admin-m3-tokens.css/admin-m3-components.css + version coupling
bun run check --only design-tokens
```

### Roadmap: not yet wired

To move rows out of **Proposed** / **Partial**:

- **Lens 4 (Storybook a11y gate)**: add a `test-storybook` script to `packages/shared/package.json` backed by `@storybook/addon-a11y` (v10.2.8 is already installed); fail CI on violations.
- **Lens 2 (Chromatic visual regression)**: add a `chromatic` script, tag stories with `tags: ["paradigm-command" | "paradigm-ambient" | …]`, run on paradigm-tagged stories. No `paradigm-*` tags exist today.
- **Lens 2 (`@container` coverage)**: adopt `eslint-plugin-css-query` or equivalent (not installed).
- **Lens 4 (i18n key coverage)**: adopt or build a lightweight lint that diffs keys across `en.json` / `es.json` / `pt.json`. No `intl-lint` package currently installed.
- **Lens 4 (viewport tests)**: Storybook `@viewport` at the sizes and languages in root `DESIGN.md` § Viewport and Language Checks, which depends on the `test-storybook` script above.
- **Lens 3 (archetype-spanning Playwright flows)**: Playwright is in the stack; missing is the gardener / steward / evaluator / funder + surrogate coverage.

### Why automate

A checklist agents run once per PR catches what we remember. Automated checks catch what we forget. The combination is the whole system: manual review for judgment, CI for vigilance. Keep this table honest: every row marked **Wired** must execute without error from a clean checkout.

**Implementation notes**:
- `lint:vocab` runs `scripts/design/check-vocab.sh` against `packages/*/src/i18n/*.json` and reads `linter_enforced`, `renamed_terms`, and `us_spelling` (English values only) from `scripts/data/banned-vocabulary.json`; `docs/scripts/docs-audit.mjs` reads `us_spelling` for docs prose. The agent's copy tests (`i18n.test.ts` and `locale-terms.test.ts`) read its chat copy through `packages/agent/scripts/chat-copy.mjs`, the same blocks the em dash check reads, and apply `us_spelling` to the English copy, `linter_enforced` and `renamed_terms` to every language, and `locale_terms` to Spanish and Portuguese. Biome's linter is disabled repo-wide so a shell grep is the practical substitute; select it for i18n/vocabulary changes and run it in Design CI.
- `check:design-tokens` runs `scripts/design/check-tokens.sh`, which verifies every spec'd Warm Earth token (springs, materials, border) exists in its source (`theme.css` for shared/client tokens; `packages/hub/src/styles/admin-m3-tokens.css` + `admin-m3-components.css` for admin M3/tone tokens) AND that `token_version` is declared in `design/SKILL.md`.

---

## Related

- Regenerative rationale and sources: `docs/docs/builders/architecture/design.mdx`
- Spatial patterns: [surfaces.md](./surfaces.md)
- Ecosystem archetypes: [ecosystem.md](./ecosystem.md)
- Implementation details: [implementation.md](./implementation.md)
- Green Goods personas: `docs/docs/builders/architecture/personas.mdx`
