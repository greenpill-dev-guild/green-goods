# Warm Earth: Design Language

> Material expression through spatial structure. The warmth of color, shape, and spring physics wrapped in the geometric precision of hierarchy and concentricity.

**Warm Earth** is Green Goods' design language: a synthesis of [M3 Expressive](https://m3.material.io/) and [Liquid Glass](https://developer.apple.com/design/) that creates interfaces feeling alive, friendly, and spatially precise. It builds on the existing Adaptive Surface paradigm and Z-layer model. Those foundations remain, and the Warm Earth language adds the visual/interaction identity.

This file is the detailed Warm Earth implementation guide. The root `DESIGN.md` YAML front matter is the canonical DesignMD token source; this file, sibling sub-files (`surfaces.md`), generated artifacts, and runtime CSS are projections that explain or consume that source for implementation.

---

## Philosophy

### Sources

**Material 3 Expressive brings the soul**: warmth, color, spring-based animation, organic shapes, friendliness. Backed by 46 user studies and 18,000 participants proving that expressive UIs are preferred across all age groups, spotted key elements up to 4x faster, and dramatically erased the usability age gap.

**Apple's Liquid Glass brings the skeleton**: concentricity, structural precision, content-forward hierarchy, source-anchored interaction. We take its mathematical shape nesting and clear layer separation, not its translucent material.

**Green Goods adds the meaning**: regenerative principles, ecological time, capability over extraction. The interface is a garden tool, not a financial terminal. Every element serves communities documenting real-world impact.

### Three Qualities

Every surface, component, and interaction in Green Goods expresses:

1. **Warmth**: Higher chroma colors, spring-based motion, shape morphing on interaction, organic loading shapes. The interface feels friendly and alive, not sterile and flat.

2. **Clarity**: Concentricity, clear layer separation, content-forward hierarchy, scroll edge effects. Structure is self-evident, never decorated into existence.

3. **Purpose**: Every element serves the mission. No engagement hacking. No dark patterns. The regenerative checks in [review-checklist.md § Lens 1](./review-checklist.md#lens-1-regenerative-design) apply to visual expression too: solarpunk warmth, not trading-floor urgency.

### What We Do NOT Take

**From M3 Expressive** (skipped): 35 iconic shapes (we use garden-themed shapes selectively), 5 button sizes (we use 3), button groups, split buttons, FAB menu, carousel, slider (future work if needed).

**From Liquid Glass** (skipped): the translucent material itself (Green Goods surfaces are solid, and the Hub's nav dock is the one translucent piece, DL-108), platform-specific macOS density rules, SF Symbols dependency, SwiftUI-specific APIs. We take the principles, not the Apple-platform implementation.

---

## Shape System

### Three Shape Types

Adapted from Apple's Liquid Glass, these three types create geometric harmony across all UI elements:

| Type | Behavior | When to Use | Examples |
|------|----------|-------------|----------|
| **Fixed** | Constant corner radius regardless of context | Small elements that don't nest | Avatars, badges, status dots, chips |
| **Capsule** | Radius = half the container height | Elements that signal interactivity at a glance | Chips, pills, sliders, nav active indicators, icon buttons |
| **Concentric** | Radius = parent radius - padding | Elements nested inside containers | Cards inside panels, content inside cards, inputs inside dialogs |

### Concentricity Rule

When an element lives inside a container, its corner radius derives from the parent's radius minus the padding between them. This eliminates "pinched" or "flared" corners that create visual tension.

```text
child_radius = parent_radius - padding

┌─────────────────────────────────┐  Panel: 20px radius
│ padding: 4px                    │
│  ┌───────────────────────────┐  │  Card: 20px - 4px = 16px radius
│  │ padding: 4px              │  │
│  │  ┌─────────────────────┐  │  │  Content: 16px - 4px = 12px radius
│  │  │                     │  │  │
│  │  └─────────────────────┘  │  │
│  └───────────────────────────┘  │
└─────────────────────────────────┘
```

**Fallback pattern**: Components that work both nested and standalone use a concentric shape with a fallback radius. The concentric value adapts when nested; the fallback kicks in when the component stands alone:

```typescript
// Conceptual pattern: adapts to context
const cardRadius = isNested
  ? parentRadius - padding   // concentric: derives from parent
  : 16;                      // fallback: standalone default
```

### Radius Scale

Token names come from root `DESIGN.md` (`rounded.*`), not stock Tailwind. In client and shared code the
Tailwind classes resolve to that runtime scale: `rounded-md` 8px, `rounded-lg` 16px, `rounded-xl` 20px,
`rounded-2xl` 24px (admin remaps `rounded-xl` and `rounded-2xl` to 16px). The 12px step has no Tailwind
class; use `var(--radius-squircle)`. Buttons and fields never take a radius class: their shared primitives
own the shape (DL-022, DL-026, DL-029, DL-089). Naming stock Tailwind classes here once let the secondary corner
drift from 12px to 20px.

| Element | Radius | Runtime token | Shape Type | Concentric Parent |
|---------|--------|---------------|------------|-------------------|
| Status dots, tiny badges | 4px | `rounded` | Fixed | None |
| Tags and text badges | 8px | `--radius-md` · `rounded-md` | Fixed | None |
| Actions inside a field, a pressed app button | 12px | `--radius-squircle` | Concentric | Field (16px) - 4px |
| Fields (DL-022), item rows (DL-102) | 16px | `--radius-lg` · `rounded-lg` · `.gg-control` · `--gg-row-radius` | Concentric | Panel (20px) - 4px |
| Cards on both surfaces (DL-102) | 24px | `--gg-card-radius` · `.gg-card` | Fixed | None |
| Content inset in a card | 24px less the inset | `--gg-card-radius` less the inset | Concentric | Card (24px) - inset |
| Panels | 20px | `--radius-xl` · `rounded-xl` | Concentric | Page (24px) - 4px |
| Modals, centered dialogs | 24px | `--radius-2xl` · `rounded-2xl` | Concentric | Viewport edge |
| Bottom sheets on both surfaces, top corners (DL-104) | 16px | `--radius-lg` · `[data-sheet-surface]` | Fixed | None |
| Icon buttons | circle | `.gg-icon-button` | Capsule | None |
| Chips (filters, choices) | capsule | `.gg-chip` · `--radius-full` | Capsule | None |
| Buttons in the installed app, every emphasis (DL-029) | 16px | `--gg-button-radius` → `--radius-lg` | Fixed | matches the field beside it |
| Buttons on the public website, every emphasis and size (DL-089) | capsule | `--gg-button-radius` → `--radius-full` | Capsule | None |

### Button Corners and Emphasis

Emphasis is carried by fill, outline, and color. The corner belongs to the surface, so a primary and the secondary beside it always share one shape (DL-026): in the app that shape is the field's (DL-029), and on the website it is the capsule (DL-089):

| Element | Installed app | Public website | Morph on Press | Use |
|---------|---------------|----------------|----------------|-----|
| **Primary** (filled; the error fill when destructive) | 16px | Capsule | One step tighter in the app: 12px; none on the website | CTAs, hero actions, "Create Garden" |
| **Secondary** (outlined, "Cancel" included) | 16px | Capsule | One step tighter in the app: 12px; none on the website | Second actions, "Cancel" (DL-016), "Add Link" |
| **Tertiary** (text) | No container at rest; 16px fill on hover and focus | Capsule fill on hover and focus | None | Inline actions, a rare third action; 44px hit area |
| **Icon buttons** | Circle | Circle | Tightens to the 12px squircle | Close, back, share, menu, remove |
| **Chips** | Capsule | Capsule | None | Filters and choices; selected uses the action fill (DL-017), the workspace tone's in the Hub (DL-101) |

**Rule (DL-026; values DL-029 for the app, DL-089 for the website)**: one button corner per surface. In the installed app it is the 16px field corner (`rounded.lg`), so a button and the field beside it share one shape; the 32px compact size keeps that corner's proportion rather than its number, 12px at rest and 8px pressed (`--gg-button-radius-compact`, `--gg-button-radius-compact-pressed`; DL-038), because 16px on a 32px button is a full capsule and stopped reading as one of the app's buttons. On the public website buttons are capsules (`rounded.full`) at every size, at rest and while pressed (DL-089); its editorial cards, dialogs, and panels stay square. The website's shell carries `data-site="website"`, and the corner tokens (`--gg-button-radius`, `--gg-button-radius-pressed`, and their `-compact` pair) sit on `:root`, so dialogs and sheets that portal out of the shell match the page. Labels are regular weight in the app and semibold on the website (`--gg-button-weight`). The shared `Button` (`emphasis`), `IconButton`, and `Chip` encode this and have no shape prop and no legacy `variant`; client code never hand-rolls a button (DL-025). The capsule-primary rule (DL-003) is superseded: applied everywhere, it mismatched every button pair.

**Admin note**: Hub buttons are pills (the shared `Button` at the Hub's density, DL-119, with Title Case action labels per DL-012), sized on the DL-011 compact metric (28/32/40 with a 44px finger box on every tier and one 14px label, DL-030), and the admin FAB follows the capsule rule at both sizes (`rounded-full`: 48px dock circle, 56px extended floating capsule; DL-010). Admin radii are the fixed 4/8/12/16/9999 set plus the shared card's 24px corner (`--gg-card-radius`, DL-102), with no 20 or 28px steps. The capsule is that set's 9999 step, and the Hub's chips take it as the app's do: a selected filter chip fills with the workspace tone's action pair (DL-101).

### Shape Morphing

Interactive elements shift shape on engagement. This creates physical, tactile feedback: the "Expressive touch" from M3 that makes interfaces feel alive.

**Buttons** (DL-001, built in DL-026; values DL-029 and DL-089):
- In the installed app, primary and secondary buttons tighten one step on press and spring back on release: 16px to 12px, and 12px to 8px at the compact size (DL-038). Website buttons are capsules and keep that shape while pressed (DL-089)
- A pressed button also takes its hover fill, because touch has no hover: without it a tap changed nothing visible but the corner (DL-039)
- Icon buttons tighten from a circle to the 12px squircle
- All use `--spring-spatial-fast` for the morph transition; under `prefers-reduced-motion` they keep their resting shape

**Cards** (complements lift-and-press):
- Hover: scale(1.008) + green shadow glow (lift-and-press)
- Press: scale(0.985). In the installed app every card or row that opens something (`data-pressable="card"` or `"row"`) presses in through one rule in the client's `animation.css` (DL-039); the public website's cards stay still
- Combined: the card feels like it's being pressed into the surface

**Haptics** (DL-039, DL-041): the installed app answers every press from one listener (`installPressHaptics`, mounted by `PwaRuntime`, so sign-in answers too). The listener reads what the markup already says: tabs (the app bar's included, as `data-pressable="tab"`), chips, switches, radios and checkboxes (native or ARIA), and anything with a pressed state (`aria-pressed`, such as a card that toggles a choice) get the selection tap; buttons, links, and every other declared pressable (card, row, media, trigger, fab) get the light tap. Text fields, dropdowns, scrims, and disabled controls stay silent. A new control answers without asking, so a control never calls a press haptic itself; outcome haptics (success, error, warning) stay with the code that knows the outcome. Settings offers a Vibration switch, shown only where the device can vibrate (iPhones have no Vibration API). The Hub and the public website install nothing.

**Admin carve-out**: the card motion above is client canon. Admin cards never lift, scale, glow, or step up in elevation: a card is the shared card surface (DL-102), and its hover and press feedback is the neutral ink layer `rgb(var(--m3-on-surface)/0.08)` only.

**Shipped CSS** (shared `theme.css`, components layer; abridged):
```css
/* One corner per surface for every emphasis (DL-026; values DL-029, DL-089) */
:root {
  --gg-button-radius: var(--radius-lg);
  --gg-button-radius-pressed: var(--radius-squircle);
}
:root:has([data-site="website"]) {
  --gg-button-radius: var(--radius-full);
  --gg-button-radius-pressed: var(--radius-full);
}
.gg-button[data-emphasis] {
  border-radius: var(--gg-button-radius);
}
.gg-button[data-emphasis="primary"]:active,
.gg-button[data-emphasis="secondary"]:active {
  border-radius: var(--gg-button-radius-pressed);
}

/* Compact keeps the proportion: 12px at rest, 8px pressed (DL-038) */
.gg-button[data-size="compact"][data-emphasis] {
  border-radius: var(--gg-button-radius-compact);
}

/* Card or row that opens something: client animation.css (DL-039) */
:root:not(:has([data-site="website"])) :is([data-pressable="card"], [data-pressable="row"]):active {
  scale: 0.985;
}
```

### Common Shape Pitfalls

From Apple's Liquid Glass talk, watch for these as you build:

1. **Pinched corners**: Inner element radius too small relative to outer. Fix: make it concentric.
2. **Flared corners**: Inner radius larger than outer minus padding. Fix: set the inner radius to the outer radius minus the padding (the rule below).
3. **Near device edges**: On phone, use capsule + extra margin near screen edge. On tablet/desktop, use concentric shape aligned to window edge.
4. **Mixing shape types**: Don't put a capsule (a chip or pill) inside a fixed-radius container if the radii clash. The capsule's geometry naturally supports concentricity.

### Concentricity Reference (copy this shape)

The rule is `child_radius = parent_radius − padding`. A concrete before/after with real numbers:

```css
/* ❌ Before (flared corners): the child's 24px radius exceeds what the
   parent's geometry allows (24px parent − 16px padding = 8px budget). */
.parent { border-radius: 24px; padding: 16px; }   /* design-guard: allow-radius-literal (pedagogical arithmetic) */
.child  { border-radius: 24px; }                   /* design-guard: allow-radius-literal (pedagogical arithmetic) */

/* ✅ After (concentric): child radius = parent radius − padding. */
.parent { border-radius: 24px; padding: 16px; }    /* design-guard: allow-radius-literal (pedagogical arithmetic) */
.child  { border-radius: 8px; }                    /* design-guard: allow-radius-literal (pedagogical arithmetic) */

/* ✅ Token form: derive instead of hardcoding the arithmetic. */
.child  { border-radius: calc(var(--radius-2xl) - var(--space-4)); }
```

Sanity check while building: at any nesting level, the visual gap between the
child's corner curve and the parent's corner curve should be even all the way
around the bend. If the gap pinches (child too square) or flares (child too
round), re-derive from the formula rather than eyeballing a token.

---

## Motion System

### Spring Tokens

All animation uses named spring tokens. No hardcoded `cubic-bezier` or `duration` values in component code. Springs produce fluid, natural motion that responds gracefully to interruption.

| Token | CSS Value | Duration | Use |
|-------|-----------|----------|-----|
| `--spring-spatial` | `cubic-bezier(0.16, 1, 0.3, 1)` | 300ms | Layout shifts, navigation, expand/collapse, sheets |
| `--spring-spatial-fast` | `cubic-bezier(0.34, 1.56, 0.64, 1)` | 200ms | Button press, toggles, micro-interactions |
| `--spring-spatial-slow` | `cubic-bezier(0.16, 1, 0.3, 1)` | 400ms | Hero transitions, page morphs, view transitions |
| `--spring-spatial-exit` | `cubic-bezier(0.3, 0, 1, 1)` | 200ms | A surface leaving the screen from rest: a closing sheet or drawer (DL-033) |
| `--spring-effects` | `cubic-bezier(0.2, 0, 0, 1)` | 250ms | Opacity, color, blur, material transitions |
| `--spring-effects-fast` | `cubic-bezier(0.2, 0, 0, 1)` | 150ms | Hover states, focus rings, tooltip appearance |
| `--spring-effects-slow` | `cubic-bezier(0.2, 0, 0, 1)` | 500ms | Loading indicators, progress bars, ambient pulse |

**Implementation** (shipped in `packages/shared/src/styles/theme.css`):
```css
:root {
  --spring-spatial: cubic-bezier(0.16, 1, 0.3, 1) 300ms;
  --spring-spatial-fast: cubic-bezier(0.34, 1.56, 0.64, 1) 200ms;
  --spring-spatial-slow: cubic-bezier(0.16, 1, 0.3, 1) 400ms;
  --spring-spatial-exit: cubic-bezier(0.3, 0, 1, 1) 200ms;
  --spring-effects: cubic-bezier(0.2, 0, 0, 1) 250ms;
  --spring-effects-fast: cubic-bezier(0.2, 0, 0, 1) 150ms;
  --spring-effects-slow: cubic-bezier(0.2, 0, 0, 1) 500ms;
}
```

Each token is a `cubic-bezier(...) duration` pair, usable directly as a transition shorthand: `transition: transform var(--spring-spatial-fast);`. Reduced motion is handled globally, so do not gate per-component.

**Entering and leaving (DL-033).** The three spatial tokens decelerate: the motion starts at speed and settles into place, which suits a surface arriving or moving on screen. `--spring-spatial-exit` is the one token that accelerates. A surface that leaves the screen from rest starts slowly and is at full speed as it crosses the edge, so its deceleration is never seen. A surface that already has speed, such as a sheet thrown by a flick, leaves on `--spring-spatial` instead, because a curve that starts from rest would stall it under the finger. The exit duration stays within `--spring-spatial-duration`, which sheet consumers time their unmount on.

### Motion Schemes

Two schemes control the personality of motion across the interface:

| Scheme | When | Feel | Spring Character |
|--------|------|------|-----------------|
| **Standard** | Productivity, data-dense, steward workspace (the Hub) | Efficient, professional, minimal overshoot | Spatial tokens as defined above |
| **Expressive** | Hero moments, celebrations, onboarding, ritual | Playful, bouncy, delightful overshoot | Spatial tokens with +50% duration and higher overshoot |

**Standard** is the default for the Hub: stewards scanning a review queue need motion that aids, not entertains. **Expressive** activates for hero moments (see § Hero Moments): garden creation, first submission, hypercert minting.

The motion scheme is set at the surface level, not per-component. A "Ritual" paradigm surface uses Expressive; a "Command Surface" uses Standard.

### Component Motion Map

Motion is built into components, not applied externally:

| Component | Motion | Spring Token |
|-----------|--------|-------------|
| **Buttons** | App: shape morph on press (the corner tightens one step). Website: capsule, no morph | `--spring-spatial-fast` |
| **Cards** | Client: hover lift (scale 1.008) + press (scale 0.985 + radius tighten). Admin: no lift, scale, glow or elevation step, only the neutral 8% ink layer (DL-102) | `--spring-spatial-fast` |
| **Client/PWA sheets** | Slide up from the bottom edge in one move, never past rest; follow the finger on a drag; accelerate out from rest, or leave at speed on a flick (DL-033) | `--spring-spatial-slow` in · `--spring-spatial-exit` out · `--spring-spatial` for a settle or a flick |
| **Navigation** | Active indicator slides with spring transition | `--spring-spatial` |
| **Progress (wavy)** | Organic wave motion on track | `--spring-effects-slow` |
| **Loading indicator** | Organic shape rotation/pulse | `--spring-effects-slow` |
| **Floating toolbar** | Spring entrance, dock transition | `--spring-spatial` |
| **View transitions** | Cross-fade + scale morph between routes | `--spring-spatial-slow` |
| **Focus rings** | Fade-in on keyboard focus | `--spring-effects-fast` |
| **Tooltips** | Scale + fade from trigger | `--spring-effects-fast` |

### Reduced Motion

All spring animation degrades gracefully for `prefers-reduced-motion: reduce`:

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
```

Shape morphing, focus variation, and scroll edge effects are purely visual polish: the interface remains fully functional with instant transitions. No information is conveyed through motion alone.

---

## Color Direction

### Role Hierarchy

Green Goods uses a **four-role volume hierarchy** anchored in the root `DESIGN.md`. The roles describe *how much of the screen each color occupies*, not a palette ranking:

| Role | Volume | Color | Internal Token | Job |
|------|--------|-------|----------------|-----|
| **Neutral (canvas)** | 80-90% | Warm linen: #FAF8F5 / dark #110C08 | `--bg-canvas` (the ground), `--bg-white-0` (cards), `--bg-weak-50` | Background, breathing room |
| **Primary (ink)** | 8-15% | Warm charcoal: #292524 / dark #F5F5F4 | `--text-strong-950` | Headings, body, core content |
| **Secondary (stone)** | 3-5% | Earth stone: #78716C / dark #A8A29E | `--text-sub-600`; `--text-soft-400` is neutral-550 #6B6560 in light, which clears 4.5:1 on linen and tinted rows where #78716C did not (DL-223) | Metadata, borders, labels |
| **Tertiary (accent)** | 1-3% | Garden green: #1FC16B | `--color-primary` | CTAs, active states, value-flow moments |

**Rule:** Tertiary (green) is third in volume but first in visual pull. The bright flower draws the eye *because* everything else is quiet. Flooding the screen with green is the #1 degen-aesthetic failure mode.

> **Enforcement honesty:** the volume hierarchy is a **review-time principle: there is no automated checker yet.** `check:design-tokens` catches raw color literals and material-boundary violations, and the PWA token audit flags specific bright-green contrast risks, but nothing measures per-screen color volume. Reviewers apply the 80/8/3/1 split by eye during the design-review lenses; treat any screen where green reads as a surface rather than an accent as a finding.

> **Token-name caveat:** the codebase label `--color-primary` is an internal string: it resolves to the **tertiary role** (green as accent). This file, root `DESIGN.md`, and AI-prompt vocabulary all use role names. The internal token stays as-is; no rename needed.

### Supporting Accents

Situational, not core hierarchy. Used where state communication needs a dedicated hue:

| Accent | Hex | Use |
|--------|-----|-----|
| **Amber** | `#D97706` | Warnings, seasonal indicators, secondary warmth |
| **Sky** | `#3B82F6` | Information, external links, evaluation/assessment context |

**State colors:** Information (Sky), Warning (Amber), Error (red), Success (Tertiary green).

### Expressive Color Principles

From M3 Expressive: colors should be brighter, richer, more diverse. The upgrade path from Green Goods' current RGB tokens:

1. **Higher chroma**: OKLCH color space unlocks more vibrant, perceptually uniform colors across all hues. Current RGB triplets are the bridge; OKLCH tokens are the destination.
2. **Brighter content colors**: Text and icons on tinted surfaces (on-container treatment) use higher-chroma values for visual pop without sacrificing readability.
3. **Diverse hue range**: Dynamic color produces wider variation, so users choosing soft neutrals AND juicy vibrance both get rich experiences.

### Tonal Surface Hierarchy

Group related content using tonal surface variants, not just cards and borders:

| Surface Level | Use | Visual |
|---------------|-----|--------|
| `surface` | Page background | Lightest tone |
| `surface-container` | Content groups, sections | Slightly elevated tone |
| `surface-container-high` | Emphasized groups, active states | Noticeable tonal lift |

This creates nuanced hierarchy that guides users through the screen without relying on borders or shadows alone.

### Dynamic Garden Theming

Each garden can derive an accent palette from its visual identity. This is M3's dynamic color adapted for Green Goods' multi-tenancy:

| Context | Palette Source |
|---------|---------------|
| Admin dashboard (default) | Green Goods brand: primary green |
| Garden detail view | Derived from garden's banner image |
| Client PWA | Adapts to the garden the user operates in |
| Admin workspace wash | One faint top wash (`--tone-surface-tint-color`, 5% light / 10% dark, fading to transparent by 320px) over the constant linen canvas (per-workspace canvas tinting is retired) |

**Implementation note**: Dynamic garden theming is aspirational. The brand palette is the baseline. Garden-derived palettes are a future enhancement when the garden profile system supports banner images.

### Dark Mode Palette (Admin)

Dark mode is a **deliberate palette, not a light inversion**. Three rules carry it. The warm surface ladder is the Earth ramp in shared `theme.css`, and both surfaces build on it (DL-097): the Hub through its `--m3-*` roles in `admin-m3-tokens.css`, the installed app through `--bg-canvas` and the Warm Earth surface tokens. The tones and the elevation ladder stay in admin-scoped files (`packages/admin/src/index.css`, `admin-m3-tokens.css`), and the public website keeps its own dark ground. Toggle is `[data-theme="dark"]` on `<html>`.

**1. Warm surface ladder (Warm Earth at low lightness).** Surfaces keep a constant warm hue (~65 OKLCH) with raised chroma so they read warm even when dark. Following the M3-dark convention, **higher elevation = lighter**: the card sits ten points of OKLCH lightness above the canvas (1.26:1), so separation comes from *tonal lift, not a drop shadow* (black shadows are invisible on near-black).

| Role (`--m3-*`) | Earth step | OKLCH intent | RGB triplet | Job (the installed app's token) |
|---|---|---|---|---|
| `surface` / `surface-dim` | `--earth-950` | `16% .012 65` | `17 12 8` | Canvas floor (`--bg-canvas`) |
| `surface-container-lowest` | `--earth-975` | `13% .010 65` | `10 7 4` | Sunken wells |
| `surface-container-low` | `--earth-925` | `19% .014 65` | `24 19 13` | Quiet grouping (`--bg-weak-50`, info cards) |
| `surface-container` | `--earth-850` | `26% .016 65` | `42 35 28` | **Default card** (`--bg-white-0`) |
| `surface-container-high` | `--earth-800` | `30% .018 65` | `52 44 36` | Centered dialog and docked side sheet inner (a phone sheet takes the card step, DL-104); chips and fills on a card (`--bg-soft-200`) |
| `surface-container-highest` / `surface-bright` | `--earth-750` | `34% .019 65` | `62 52 44` | Active / hover (`--bg-sub-300`) |

The dark card hairline on both surfaces is `--earth-700` (`67 61 55`, the ink at 12% over the card): the shared card surface's edge (DL-102).

**2. Ring-forward elevation.** Depth is a warm-white hairline ring (`--neutral-50` at low opacity, 8% on the resting card, stepping across the single `--m3-elevation-0/1/2` ladder) plus a small black blur only for chrome floating over content, never a black drop shadow as the primary cue. The dark canvas stays constant; the only workspace atmosphere is the same faint `--tone-surface-tint-color` top wash as light (10% in dark, fading to transparent by 320px). The per-workspace canvas hue wash is retired.

**3. Per-view accents (tonal, DL-009).** `--tone-primary` feeds `--m3-primary`, which components consume **both** as a fill **and** as on-surface text/icon/link color, so it stays **light** (the `-200` step). Since DL-009 (2026-08-29), dark **filled actions are tonal too**: `--tone-action` is the same `-200` step carrying `-900` ink (`--tone-on-action`), with hover one step *lighter* (`-100`), following the M3-dark convention (filled surfaces go light, text goes deep; higher = lighter). The pre-DL-009 dark strategy (deep fill + white text) is retired. Never set `--tone-primary` to a deep step: it would make tone-colored links/icons unreadable.

| Tone | Filled action (`-200` fill / `-900` ink) | Accent text on card | Container / on |
|---|---|---|---|
| hub (blue) | `blue-200`/`blue-900` · 7.81:1 (hover `blue-100` · 8.88) | `blue-200` · 11.7:1 | `blue-900` / `blue-100` |
| garden (green) | `green-200`/`green-900` · 5.95:1 (hover 6.39) | `green-200` · 14.4:1 | `green-900` / `green-100` |
| community (amber/gold) | `yellow-200`/`yellow-900` · 4.58:1 (tightest; hover 4.70) | `yellow-200` · 14.9:1 | `yellow-900` / `yellow-100` |
| actions (purple, DL-045) | `purple-200`/`purple-900` · 7.27:1 (hover `purple-100` · 8.73) | `purple-200` · 10.3:1 | `purple-900` / `purple-100` |
| home (stone) | `neutral-300`/`neutral-900` · 11.74:1 (hover `neutral-200` · 13.93) | `neutral-300` · 11.7:1 | `neutral-700` / `neutral-100` |

**Contrast invariant:** dark filled actions carry `-900` ink on `-200` tonal fills and MUST clear AA (≥4.5:1). The values above measure 4.58–11.74. The light-mode invariant is unchanged: deep fills with white text, ≥4.5. Accent-text `-200` steps clear AA on the `surface-container` card (≥10.3:1). A `check:design-tokens` dark-parity guard enforces light/dark tone-block parity and the single 2-level `--m3-elevation-0/1/2` ladder.

**Light mode follows the same discipline** (applied 2026-07-03 after a 190-pair audit):

- **Dual-safe light tones**: light garden is `green-800` (5.7:1 both as white-text fill and as text on white; green-600/700 failed one or both), light actions `purple-700` (7.93; DL-045 moved Actions off the error red), light home `neutral-600`, light community `orange-700`, which the Hub's amber ramp makes #B45309 (white at 5.02:1, its `orange-800` hover at 7.09:1). That ramp sits on `<body>` in the admin's `index.css`, so the canvas and the dialogs, side sheets and toasts it portals draw one orange; on the shared ramp those portals drew before, `orange-700` carried white at only 4.01:1, and Storybook mirrors the ramp for admin stories. The light `review` tone (Review's) already passed and is unchanged. The Hub's filled controls lay the neutral ink layer over their fill and beneath their label (Rule 18), so hover and press deepen a light fill and lift a dark one and never fall below the rest contrast (painted over the label too, the layer took Community's dark pair from 4.58:1 to 3.66:1); `WorkspaceToneContrast.guard` holds every tone at rest and in each state to AA, in both themes, through that ramp, and checks that Storybook's copy matches it.
- **Light surfaces are the linen ladder**: the M3 containers ride a warm linen family (constant hue ~85, chroma .005–.012, in `admin-m3-tokens.css`), not gray Tailwind neutrals; cards and sheets stay white. This mirrors dark's hue-65 ladder so both modes carry Warm Earth. The installed app takes the same ground (DL-097): white cards on the linen canvas, with a `neutral-200` card hairline (1.18:1 on linen).
- **`--tone-focus-ring`** is the only token for focus indicators: = `--tone-action` in light, = `--tone-on-surface-accent` in dark (deep fills measure 2.3–2.7 against dark surfaces, below the 3:1 non-text minimum). Never ring with `--tone-action` directly.
- **Control outline and focus (DL-098)**: the shared fields, chips and secondary buttons draw `--gg-control-outline` (neutral-500 in light, 4.80:1 on white; neutral-400 on the installed app's dark card, 6.14:1; the Hub's `--m3-outline`), and buttons, chips, fields and the switch draw focus as one solid 2px ring with a 2px offset in the surface's focus role, the Hub's `--tone-focus-ring` or the installed app's `--focus-ring` (`--primary-on-surface`, mint in dark), in place of the 3px halo (about 1.3:1). The public website keeps its hairline and its halo.
- **State roles:** `-dark` steps for text/icons (they flip per mode: `-950` in light, `-400` in dark), `-lighter`+`-dark` for badges, `-base` for fills and marks; `--error-base` also carries text, at red-700 in light (5.26:1 on white, DL-223). The Hub's light backstop that re-pointed `text-*-base` classes to deeper steps never applied and is gone; its dark-mode `text-primary-*` overrides in `index.css` stay (DL-223). The brand green `#1FC16B` (`--primary-base`) remains for soft highlights and brand decoration. Any green fill that carries text, a number, or a glyph (count badges, step markers, selected chips, pills, audio play/pause) uses the `--primary-action` / `--primary-action-foreground` pair: deep green with white content in light (DL-017), pale mint `tertiary-dark` (`#C2F5DA`) with near-black `on-tertiary-dark` (`#0C0A09`) ink in the dark PWA (16.34:1; DL-088). Dark PWA hover uses `tertiary-dark-hover` (`#84EBB4`). PWA green labels, icons, navigation indicators, selection borders, switches and native selection controls share `--primary-on-surface` (DL-086, DL-088; PRD-1150): `green-800` in light (5.72:1 on white), mint in dark (12.55:1 on the highest dark surface). The mint aliases are scoped to PWA presentation and Storybook app surfaces; public and admin retain their own palettes. `--primary-dark` stays deep and is not a PWA text role (DL-053). Domain and status roles retain their independent colors.
- **Client error fills:** a red fill that carries white text (the filled danger button, error badges) uses `--error-action` (`red-700`, 5.26:1) with hover and press on `--error-action-hover` (`red-800`, 6.98:1), in both themes (DL-053). In light `--error-base` is that same red-700, so red text and outlined or text danger buttons read 5.26:1 on white and 4.96:1 on linen (DL-223).
- **Client warning fills:** an orange fill that carries white text (the filled warning button, warning badges) uses `--warning-action` (`orange-800`, 4.93:1) with hover and press on `--warning-action-hover` (`orange-900`, 6.71:1), in every theme; `--warning-base` stays for borders, icons and tints (DL-223).
- **Client information fills:** a blue fill that carries white text (the information badge, the current submission stage) uses `--information-action` (`blue-500`, 5.10:1) in every theme, because the installed app's dark lifts `--information-base` for its icons (DL-097).
- **`--m3-error`** is `red-700`+white in light, `red-400`+ink in dark (the M3-dark error convention; 5.5:1 as text on the card, 7.1:1 under ink).
- **Colored text on the lifted card** (DL-097): lifting the dark card costs colored text about a fifth of its contrast, so three text roles take one lighter step in dark on both surfaces: `--error-base` red-400 (5.52:1 on the card), `--feature-dark` purple-300 (6.30:1) and `--information-base` blue-400 (5.41:1); a fill that carries white keeps its action role (`--error-action`, `--information-action`). **`--m3-outline`** is control-grade (≥3:1: form fields, chips, outlined buttons); `--m3-outline-variant` stays the decorative hairline.

---

## Component Patterns

Admin-relevant subset. Components not listed here (button groups, split button, FAB menu, carousel, slider, XS/XL buttons) are recognized in the Warm Earth vocabulary but deferred for future specification.

### Button System

Size sets the height; the surface sets the corner (see Button Corners and Emphasis). Buttons and fields
share one height scale, so a field and its action line up in a row (DL-023):

| Size | Height | Hit area | Use |
|------|--------|----------|-----|
| **lg** | 48px | 48px | Page-level primaries (Upload Work, Submit), public hero actions |
| **md** (default) | 44px | 44px | Sheets (`SheetActions`), forms, most actions |
| **sm** | 40px | 48px | Dense rows, inline secondary actions, public row actions |
| **compact** | 32px | 48px | Actions that sit in a line of text (DL-020), header icon buttons |

No action is shorter than 32px and no hit area is smaller than 44px. Fields use the same steps
(`controlSize` sm 40, md 44, lg 48), and a single-line field is exactly its step whatever its text:
display-size digits and editorial type sit centered inside it instead of growing it.

**Field anatomy** (DL-105): every field in the installed app and the Hub puts its label above the control at the field title's 14px / 500 (`gg-field-label`) and its hint, error or count on the message line under it (`gg-field-message`, 12/16px type), except `FileUploadField`, which still puts its help above the upload well. The line reserves the surface's message lines whether or not it shows a message, two on each, so a message that fits never moves the form and a longer one grows the line. Each surface keeps its corner and heights, and the public website keeps its underline field (DL-024).

**Primitives**: `Button` (`emphasis` primary / secondary / tertiary, `tone` default / danger / warning,
`size`, `loading` stays focusable), `IconButton` (a circle at the same four sizes, `aria-label`
required; a header launcher's count or status dot rides its `badge` slot), `Chip` (a 32px capsule
toggle with a 44px hit area), `Switch` (a 44 × 24 track with a 44px hit box), `CountBadge` (every
count on both surfaces, DL-099: a capsule 16px tall and at least 16px wide, with 11px numerals at
weight 600 on the action pair, the Hub's on its workspace tone's accent; a 2px ring of the
surface behind it on an icon or a control's edge and none beside a label; 99+ above 99, 9+ on the
app's bottom bar). All live in
`@green-goods/shared`. Composite pieces ride the same anatomy: `DatePicker` and `FileUploadField`
are field-shaped triggers (`gg-control`), `ConfidenceSelector` and `AssetSelector` are radio
chips, `AudioRecorder` and toasts use `Button`, `ImagePreviewDialog` uses `IconButton` (DL-031).

**Tab rows** (DL-100) share one anatomy on both surfaces: equal-width cells, the active cell tinted with its accent at 10% under the accent label and a 2px underline, and the `CountBadge` beside the label with no ring. Labels are 12px below 640px and 14px from 640px, at weight 500 whether selected or not. Each surface keeps its height and its overflow: the installed app's `StandardTabs` are 44px (48px from 640px) and let a long label take a second line; the Hub's `AdminTabRail` is 36px, keeps every label on one line in a cell never narrower than its content, and scrolls a row that cannot hold its cells. From 640px the Hub's row is at most 180px per tab and keeps to the left.

**Surface tokens**: every size reads one block token (`--gg-button-block-*`, `--gg-icon-size-*`)
plus `--gg-button-inline-*`, `--gg-hit-block`, and the label sizes `--gg-label-md/sm`, with the app
scale as the fallback, beside the corner and weight tokens. Fields read `--gg-field-message-lines`
for their message line (two by default). A surface moves the whole family by
setting the tokens, never by restyling a component (DL-031).

**Color variants** (from M3): Filled (primary), Outlined (secondary), Text (tertiary). A tonal fill is not a separate emphasis. Combined with shape, these give sufficient hierarchy without introducing more sizes.

**Admin carve-out**: the size/morph table above is client canon. Hub buttons are the shared `Button` and `IconButton`, which admin views render directly with DL-119's code change (until it lands, through `AdminButton` and `AdminIconButton`, which render the same pieces, DL-115): pill at every size on the 28/32/40 compact metric (DL-011), Title Case labels (DL-012), no press-morph and no press scale; the primary fills with `--tone-action`, hovering and pressing on its tone's measured `--tone-action-hover` step with no elevation (DL-009, DL-115), and a disabled button takes the neutral pair (a 12% ink fill under a 38% ink label) instead of a dim, over any color a call site adds (DL-119). Shared pieces the Hub renders keep the shared family, and admin `index.css` sets the family's tokens so a shared `Button` lands on the Hub tiers (lg and md → 40, sm → 32, compact → 28) as a pill with a 14px / 500 label and a 44px finger box; `surface="admin"` puts a shared field on the responsive field tier and the switch on the M3 52 × 32 track (DL-031).

### Floating Toolbar

Contextual page-level actions: client/spatial vocabulary, not a shipped admin surface. The Hub's primary actions live in the `AdminViewActions` header row and the nav-shell FAB.

- Desktop: always visible, docked to content zone edge or floating centered
- Mobile: replaced by bottom navigation bar
- Pairs with FAB for hero action emphasis
- Holds buttons, icon buttons, and search field
- Solid, like every surface but the Hub's nav dock (DL-108)
- Capsule shape (the toolbar itself is a capsule container; items inside are concentric)

### Sheets

> **Hub exception**: the Hub (`packages/admin`) has **retired workspace side sheets**: the shared sheet renderers are deleted and every workspace action and detail/inspection flow is a centered `AdminDialog` (full-viewport scrim; bottom-sheet on mobile). The one sanctioned side sheet is **`AdminSideSheet`**, reserved for the three global AppBar surfaces (Profile, Settings, Notifications): right-docked and solid on desktop, AdminDialog-identical bottom sheet on mobile. See [prompt-contract.md § Overlays](./prompt-contract.md). The sheet motion below applies to the **client PWA's own sheet patterns** (wallet drawer, `PwaSheet`, mobile detail flows); `SheetBody` / `SheetFooter` / `SheetDivider` survive as layout primitives *inside* an `AdminDialog` or `AdminSideSheet` body.

Client detail surfaces that slide from the edge, anchored to their trigger (source-anchored interaction):

| Type | Motion | Use |
|------|--------|-----|
| **Side sheet** (desktop) | `translateX(±100%→0)` with `--spring-spatial` | Client/PWA contextual sheets |
| **Bottom sheet** (mobile) | `translateY(100%→0)` with `--spring-spatial` | Same content, adapted for vertical screen |

Admin workspace action/detail flows open in centered `AdminDialog`; the admin canvas stays at rest, and depth comes from the dialog's scrim/elevation. The three global AppBar surfaces use solid `AdminSideSheet`. Installed-PWA sheets may use the shared scrim token when they interrupt the main flow.

### Navigation

| Component | Context | Shape | Behavior |
|-----------|---------|-------|----------|
| **Nav Bar** (bottom) | Mobile, 3-4 tabs | Capsule container, capsule active indicator | Symbol-first, tap to switch workspace |
| **Nav Rail** (side) | Tablet, desktop sidebar | Collapsible (icons only) / expandable (icons + labels) | Icon moves from above to beside label when expanded |
| **Floating Toolbar** | Desktop content zone | Capsule, solid | Contextual actions, always visible |

**Admin dock**: the Hub's bottom nav is a flat dock and the one translucent surface in Green Goods (DL-108): `rgb(var(--admin-surface-0)/0.85)` with 12px blur, a 1px ink ring, and the warm chrome shadow (`0 18px 44px rgb(var(--warm-shadow)/0.14)`); the active item is a tone primary-container pill. The Floating Toolbar row is client/spatial vocabulary. Admin ships no floating toolbar.

**App bar**: the installed app's bottom bar keeps its own chrome, a solid white bar with a hairline and 16px top corners, and takes the dock's active recipe in the app's green (DL-107): a 56 × 32 pill of `--primary-container` (green-100, green-900 in dark) behind the active tab's line icon, drawn in `--primary-container-foreground`, with the label in ink at weight 600. Every tab holds the pill's width, so no tab moves when the active one changes.

**Symbol-first rule** (from Liquid Glass): Persistent navigation uses symbols (icons). Text labels only when the icon is genuinely ambiguous. Don't pair a symbol with text in a way that looks like a single button. If you need text, let it sit on its own container.

**Grouping** (from Liquid Glass): Related bar items share one background. Items grouped using the correct API automatically share spatial relationship. Don't group symbols with text labels.

### Progress & Loading

| Component | Style | Use |
|-----------|-------|-----|
| **Linear progress** | Wavy track configuration | File upload, sync progress, pipeline completion |
| **Circular progress** | Wavy track configuration | Processing, ongoing operations |
| **Loading indicator** | Organic shapes (leaf, seed, sprout) | Content loading, pull-to-refresh |

Wavy progress makes the indicator feel alive and active: the progress isn't just filling a bar, it's growing. Organic loading shapes align with Green Goods' regenerative identity: a sprouting seed instead of a generic spinner.

**Accessibility**: Wavy styling is purely decorative. The progress value is communicated via `aria-valuenow`. Loading indicators use `aria-busy` and `aria-label`.

### States

Every empty, loading, failed and not-ready state on both surfaces is one state block, Shared's `EmptyState` (DL-106). Its sizes come from the type roles, so each surface draws it at its own density:

| Part | Spec | App (16px density) | Hub (14px density) |
|------|------|--------------------|------------------------|
| **Tile** | `.gg-state-mark`: a 56px circle with a 24px glyph; the glyph spins while content loads | 56px | 56px |
| **Title** | `type-title-md`, weight 600, lines balanced | 18/24 | 16/24 |
| **Line** | `type-body`, one description, no orphans | 16px | 14px |
| **Action** | The surface's own button, 14px under the line | Shared `Button` | Shared `Button` at the Hub's density |

**Color roles**: a calm tile reads `--gg-state-mark-fill` and `--gg-state-mark-ink`. Unset, they give the app's green (`--primary-on-surface` at 10% behind the full ink); the Hub sets a neutral ink tint (`--text-strong-950` at 6%) and its sub ink, because the workspace tone keeps to its budget (Rule 18). Setting that one pair to the tone's container and ink would turn it to the workspace tint. A warning takes `--warning-lighter` behind `--warning-base`, and a failure `--error-lighter` behind `--error-base`, on both surfaces.

**Behavior**: a failure is announced as an alert; calm and warning states are not live regions. `placement` keeps the app's anchors: `sheet` holds the tile and title at a sheet tab's upper-middle anchor (DL-036), `list` sets them 32px under a list's header row (DL-056), and `center` centers the block in its space. The block draws no frame of its own; it sits in its context's card, dialog or route space.

**Keeps its own anatomy**: logo and boot screens (DL-084), skeleton loading (DL-056), spinners with no words, notices beside content (`JoinToAct`, the reporting `StatusCard`, `SectionStateCard`), and one-line "none yet" notes inside a busy section.

---

## Material Behaviors

Behavioral patterns synthesized from Liquid Glass, applied to solid surfaces ([surfaces.md](./surfaces.md)): Green Goods takes the behavior, not the translucent material (DL-108).

### Focus Variation

As engagement deepens, a surface stays solid and what surrounds it changes:

- **Dimming layer** for modal interruption: a dialog or sheet opens over the shared scrim, which dims the page and redirects the user's attention.
- **Separation** for parallel client tasks: a side panel opens beside the page with no scrim, so the user stays aware of both contexts.

Admin carve-out: routine admin overlays are not parallel panels. Workspace action/detail flows use centered `AdminDialog`, and global AppBar surfaces use solid `AdminSideSheet`.

### Source-Anchored Interactions

Actions originate from their trigger element, not from screen edges or arbitrary positions. This creates spatial continuity: the user sees *where* the action came from.

| Interaction | Source | Motion |
|-------------|--------|--------|
| **Dropdown menus** | The button that opened them | Spring from button position |
| **Detail panels** | The card that was clicked | View transition morph (card → detail) |
| **Confirmation sheets** | The action button | Sheet slides from the button's side of the screen |
| **Toast notifications** | The action that caused them | Slide from the action's position |
| **Tooltips** | The element being described | Scale + fade from trigger |

**Rule** (from Liquid Glass): Apply the surface directly to the control, not its inner views. When making custom controls, the surface sits on the control itself, and the action sheet's source role is assigned to the control.

This extends the spatial architecture's "Spatial Origin Rule" (sheets open from the side where you triggered them) to all interactive surfaces.

### Scroll Edge Effects

Where pinned controls overlap scrolling content, replace a hard divider with a soft edge. Scroll edge effects clarify where UI ends and content begins, without adding visual clutter.

| Style | Use | Appearance |
|-------|-----|------------|
| **Soft** | Default on mobile/tablet. For pinned controls over scrolling content. | A short fade at the boundary |
| **Hard** | Desktop, admin, text-heavy interfaces. For controls without backgrounds or pinned headers. | Stronger, more opaque boundary |

**Rules** (from Liquid Glass):
- Scroll edge effects are NOT decorative. They only appear where floating UI elements overlap scrollable content.
- Don't mix or stack soft and hard on the same view.
- One scroll edge effect per scroll view. In split layouts, each pane can have its own.
- Scroll views automatically show an edge effect when pinned controls overlap them.

```css
/* Soft scroll edge: mask where pinned controls meet content */
.scroll-edge-soft {
  mask-image: linear-gradient(
    to bottom,
    transparent 0px,
    black 12px,
    black calc(100% - 12px),
    transparent 100%
  );
}

/* Hard scroll edge: stronger boundary */
.scroll-edge-hard {
  mask-image: linear-gradient(
    to bottom,
    transparent 0px,
    black 4px,
    black calc(100% - 4px),
    transparent 100%
  );
}
```

### Background Extension

Content can extend behind floating controls for immersion: it should feel continuous, not cropped by UI elements. The controls keep their own solid fill (DL-108).

| Pattern | Use |
|---------|-----|
| Garden banner behind the top controls | Client PWA: the controls sit over the banner on their own solid fill |
| Ambient color wash behind floating controls | Client ambient surfaces; in admin the only atmosphere is the faint workspace top wash over the constant linen canvas, with no margin tinting |

**Rule**: Text and controls must always layer above the extended background, each on its own solid fill: the content behind them is visible but not interactive.

**CSS approach sketch**:
```css
/* Content extends behind inset sidebar */
.content-extended {
  margin-left: calc(-1 * var(--sidebar-width));
  padding-left: var(--sidebar-width);
}

/* Sidebar floats above, solid */
.sidebar-floating {
  position: fixed;
  background: var(--color-material-solid);
}
```

---

## Structure & Layout

### Content-Forward Principle

From Liquid Glass: UI should support interaction where needed and remain unobtrusive when not. Controls exist to serve the content, not to compete with it.

In practice:
- Controls recede through size, placement, and quiet color, never through translucency (DL-108)
- Empty states are quiet, not attention-grabbing
- Toolbar and navigation recede during scroll or full-screen content modes
- Hero content (images, videos, celebrations) gets the room, with as few controls as the moment needs

### Symbol-First Navigation

From Liquid Glass: persistent navigation bars now rely more on symbols (icons) than text. This reduces visual noise and scales across screen sizes.

**Rules**:
- Persistent nav (bar, rail, toolbar) uses symbols. Text labels are secondary.
- Text labels only when the icon is genuinely ambiguous (e.g., "Select" vs "Edit": a pencil could mean either).
- Don't pair symbol with text in a way that reads as a single button.
- When actions are closely related (multiple copy variants), use the symbol once to introduce the group, then text for variants.
- The Hub already follows this in its nav dock and AppBar icon actions (admin has no floating toolbar).

**Grouping** (from Liquid Glass): Related bar items should share one background:
- Group by function and frequency: related actions together
- A primary action (like "Done") stays separate with tint color
- If a bar feels crowded, move secondary actions into a menu to keep things clean

---

## Hero Moments

### Definition

Hero moments are designated places where all style dimensions amplify simultaneously. They celebrate special functionality or frame content in a delightful way: the full breadth of Warm Earth combining for maximum expression.

| Dimension | Standard Surface | Hero Moment |
|-----------|-----------------|-------------|
| **Shape** | Functional squircles and capsules | Expressive/organic shapes |
| **Color** | Balanced role hierarchy (mostly canvas + ink) | Full chroma, vibrant tertiary accent |
| **Motion** | Standard spring scheme | Expressive spring scheme (bouncy, delightful) |
| **Typography** | Body/label weights | Display weight, variable fonts |

### Green Goods Hero Moments

| Moment | Context | Expression Level |
|--------|---------|-----------------|
| **Garden creation** | First garden wizard completion | Full: confetti/growth animation, expressive springs |
| **First work submission** | Gardener's first capture-verify-submit | High: celebratory confirmation, value chain lights up |
| **Hypercert minting** | Impact certificate created on-chain | Full: certificate reveal animation, chain confirmation |
| **Vault deposit** | Funder commits resources | High: flow visualization, amount animates into position |
| **Seasonal transitions** | Garden enters new season | Medium: ambient color shift, seasonal loading shapes |
| **Assessment completion** | Evaluator publishes assessment | Medium: assessment flows into impact chain |
| **Role milestone** | Capability badge earned | Medium: badge reveal with organic unfurl |

### Succession-Aware Expression

Match expressiveness to garden maturity (see [review-checklist.md § Lens 1](./review-checklist.md#lens-1-regenerative-design)):

| Garden Stage | Hero Moment Level | Why |
|-------------|-------------------|-----|
| **Pioneer** | Simple, encouraging | New communities need clarity, not spectacle. Clean confirmation, gentle celebration. |
| **Intermediate** | Moderate expression | Community is established. Celebrate milestones with spring physics and color. |
| **Climax** | Full expression | Mature community. The full Warm Earth treatment: expressive springs, organic shapes, rich color. |

This prevents over-designing for communities that need onboarding simplicity, while rewarding mature communities with the rich expressiveness they've grown into.

---

## Design Decisions Log

Decisions made during the Warm Earth synthesis (2026-04-07). This table is a frozen historical
snapshot, mirrored as DL-001–DL-006 in [decision-log.md](./decision-log.md), the living
append-only ledger where all ongoing design decisions land:

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Interaction model | Complement: lift-and-press (cards) + shape morph (buttons) | Different elements get different physics; richer tactile vocabulary |
| Motion system | Named spring tokens replacing hardcoded beziers | Semantic names enable motion scheme switching; consistent vocabulary |
| Button shape | One corner per surface, whatever the emphasis: 16px in the app, the capsule on the website (DL-026; values DL-029 and DL-089; superseding the capsule-primary rule) | A primary and its secondary sit side by side, so mixed shapes read as inconsistent; fill and color already carry emphasis |
| Component scope | Admin-relevant subset (3 button sizes, toolbar, sheets, nav, progress) | Focus on what the revamp needs now; extend vocabulary later |
| Document depth | Comprehensive standalone spec | language.md should be self-contained enough to guide implementation without jumping between files |
| Spatial arch integration | Deep: all beziers → tokens, radii → concentric types, full vocabulary alignment | Spatial architecture is the first consumer of Warm Earth; coherence matters |

---

## Related

- [SKILL.md](./SKILL.md): Adaptive Surface paradigm, material metaphors, decision tree
- [surfaces.md](./surfaces.md): Z-layer model, solid surfaces and the one translucent dock, adaptive density, progressive disclosure, scroll-linked depth
- [review-checklist.md](./review-checklist.md): Regenerative, spatial, ecosystem, and compliance checks
- [ecosystem.md](./ecosystem.md): 15 user archetypes, cascade awareness
- Warm Earth's sources are recorded in § Philosophy above; the former SKILL.md reading-list appendix (books, designers, studios) was removed in the 2026-07 round-2 consolidation
- [review-checklist.md](./review-checklist.md): Unified 4-lens PR review (Regenerative + Spatial + Ecosystem + Compliance)
- [`DESIGN.md`](../../../DESIGN.md): canonical Warm Earth tokens and surface-dialect routing
