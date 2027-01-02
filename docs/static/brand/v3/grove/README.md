# Grove brand kit

Use **Refined Soft Taper** for the Grove identity. The open canopy joins two loops above a tapered trunk. The paired leaves and central seed echo the Green Goods symbol. **S3 Raised Tips** fills the canopy and cuts the seed and leaves out of it, so the pair stays visible at small sizes.

![Refined Soft Taper with the Grove wordmark](primary/grove-logo-dark-green.svg)
![S3 Raised Tips with the Grove wordmark](solid/grove-solid-logo-dark-green.svg)

## Choose the artwork

| Artwork | Dark green | Black | Reversed white |
| --- | --- | --- | --- |
| Primary logo | [SVG](primary/grove-logo-dark-green.svg) | [SVG](primary/grove-logo-black.svg) | [SVG](primary/grove-logo-reverse.svg) |
| Primary symbol | [SVG](primary/grove-symbol-dark-green.svg) | [SVG](primary/grove-symbol-black.svg) | [SVG](primary/grove-symbol-reverse.svg) |
| Grove wordmark | [SVG](primary/grove-wordmark-dark-green.svg) | [SVG](primary/grove-wordmark-black.svg) | [SVG](primary/grove-wordmark-reverse.svg) |
| Solid logo | [SVG](solid/grove-solid-logo-dark-green.svg) | [SVG](solid/grove-solid-logo-black.svg) | [SVG](solid/grove-solid-logo-reverse.svg) |
| Solid symbol | [SVG](solid/grove-solid-symbol-dark-green.svg) | [SVG](solid/grove-solid-symbol-black.svg) | [SVG](solid/grove-solid-symbol-reverse.svg) |

Use **#367D44** on light surfaces, **#000000** for single-color printing and **#FFFFFF** on dark backgrounds. Keep the logo green distinct from interface colors such as the Hub action green **#1A7544**.

Both logos use the same wordmark. The SVGs contain editable paths for the symbol and each letter, so they need no installed font. Scale the artwork proportionally and keep the supplied spacing between the symbol and the name.

As a starting point, try the full logo at 96 px wide or larger with one trunk width of clear space around it. If the name gets hard to read, switch to the symbol. Small icons have their own spacing.

## Browser extension

Use the solid S3 PNG that matches the display size. Each has a transparent background. The 16 px and 24 px versions have their own drawings. The 32 px and 48 px versions share a drawing, and the 128 px export uses the full symbol.

| Color | 16 px | 24 px | 32 px | 48 px | 128 px |
| --- | --- | --- | --- | --- | --- |
| [Dark green](extension/dark-green/) | [PNG](extension/dark-green/grove-solid-icon-16-dark-green.png) | [PNG](extension/dark-green/grove-solid-icon-24-dark-green.png) | [PNG](extension/dark-green/grove-solid-icon-32-dark-green.png) | [PNG](extension/dark-green/grove-solid-icon-48-dark-green.png) | [PNG](extension/dark-green/grove-solid-icon-128-dark-green.png) |
| [Black](extension/black/) | [PNG](extension/black/grove-solid-icon-16-black.png) | [PNG](extension/black/grove-solid-icon-24-black.png) | [PNG](extension/black/grove-solid-icon-32-black.png) | [PNG](extension/black/grove-solid-icon-48-black.png) | [PNG](extension/black/grove-solid-icon-128-black.png) |
| [Reversed white](extension/reverse/) | [PNG](extension/reverse/grove-solid-icon-16-reverse.png) | [PNG](extension/reverse/grove-solid-icon-24-reverse.png) | [PNG](extension/reverse/grove-solid-icon-32-reverse.png) | [PNG](extension/reverse/grove-solid-icon-48-reverse.png) | [PNG](extension/reverse/grove-solid-icon-128-reverse.png) |

The small SVG drawings sit beside the PNGs. [Primary icons](primary/icons/) offer the same sizes and colors for layouts that call for the open canopy.

## Hub button

| State | Artwork | When to use it |
| --- | --- | --- |
| Inactive | [Outlined S3](hub/grove-hub-inactive-18.svg) | Another section is open. |
| Selected | [Solid S3](hub/grove-hub-selected-18.svg) | Grove or Manage Grove is open. |

Place the 18 px icon in a 36 px circle with a 44 px target. The outline uses a 1.5 px stroke. The labeled Manage Grove button uses the solid icon at 17 px. Embed the active state's SVG inline so `currentColor` inherits the Hub foreground. Give the button an accessible name.

The ring follows selection. A separate 9 px dot means something needs attention. Either icon can have a dot, and opening Grove alone leaves it in place. Keep both the ring and the dot outside the artwork.

The [export manifest](export-manifest.json) lists the artwork, file paths and dimensions. SVG dimensions describe the supplied canvas.
