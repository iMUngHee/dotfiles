# Materials

Collect these before deciding anything visual. The surface is assembled from them.

## References

A reference is a real, shipping product that does the same kind of job in the same medium and
is widely regarded as well made. A mood, an adjective or a design-system doc page is not one.

**Find at least three.** Use whatever the session has: web search, a browser, a
reference-library tool or connector if one is installed, the product's own site, store page,
press kit or repository README. Good places to look by medium are listed in `media.md`.

- Match the **job** first (a manga reader studies readers; a link-and-play video tool studies
  players and launchers), then the medium (a desktop window studies desktop windows, not web
  pages).
- A product the owner named or showed is the first reference. It tells you their taste more
  reliably than anything they wrote.
- Look at the owner's other apps too: this one should feel related to them, and the owner will
  assume the features they have.
- Make the three differ from each other in structure, so the choice between them is real.
- Do not let what is easiest to fetch choose for you. Vendor screenshots, store listings,
  press kits, documentation and review articles carry full-size captures of products you cannot
  install. Say which strong candidates you could not capture and why.

**Capture them.** Save screenshots under `.agents/design/refs/` in the project, named for the
product and the screen, at the largest size you can get, with the URL each came from. Capture a live
web product yourself at the widths that matter. A reference you only read about does not count.

**Read each one for what it actually does**: what occupies the window, in what proportions, what
is absent, and every row of the table in `interface.md`, sampled or read from the styles. Write
values such as `#0f1115` background, 1px `#ffffff14` separators, 13/20 body, 8px radius, never
"calm, restrained borders".

Where the product and platform leave room, **carry look and structure** through palette
relationships, type scale, spacing, component shapes and layout patterns. Do not carry logos,
product names, brand marks, proprietary illustrations, icon sets whose licence does not allow
reuse, or a signature screen reproduced whole. Inside an existing product,
its own palette, accent and typeface outrank the reference's: carry layout, density and component
shape, and map the reference's colour roles onto the colours the product already has. The result has
the reference's quality and is recognisably its own product.

## Design system or component library

When the project already has components and tokens, use them, and only extend them.

When it has none and the stack has a mature library, adopt one instead of drawing buttons and
dialogs by hand. Missing hover states and broken focus come from hand-built controls.

1. Find what the stack offers: the toolkit's own first-party components, then the well-known
   community libraries. Look up what is current and how it is installed; do not rely on memory.
2. Check the **licence and terms** before using anything. Some systems are published for reading but
   licensed only for the vendor's own platform. Such a system may still serve as a visual reference.
3. Prefer one that implements the target platform's behaviour and adaptive styles and lets
   you theme the remaining choices to match the direction.
4. Record the choice, version and licence in the contract's Implementation Bridge.

When nothing suitable exists for the toolkit, say so, and build the few components the
surface needs as a small consistent set: one definition per component, reused everywhere.

## Assets

On a text-only surface, follow [the medium](media.md). Use words or glyphs for status,
box drawing for borders and a clear message for an empty state.

For graphical surfaces, list each visual asset in the contract before building.

| Asset | Where it appears | Size(s) | Source |
| --- | --- | --- | --- |

Typical rows: app icon, window or favicon sizes, navigation and action icons, status glyphs,
empty-state illustration, placeholder for missing media, loading indicator, logo mark.

Sources, in order of preference:

1. **An existing icon set** for interface icons: one set for the whole surface, so grid, stroke and
   optical size agree. Check its licence. Never mix sets, and never use font glyphs, emoji or text
   characters as icons, because they sit on a different baseline.
2. **Draw it yourself as vector** when it is geometric: marks, simple illustrations, patterns,
   diagrams, placeholders. Then render it at the sizes it will be used at, look at it, fix what is
   off, and render again. Vector marks fall apart at small sizes.
3. **Generate it** with an image-generation tool when the session has one, for anything
   textured, illustrative or photographic, such as an app icon with depth or an empty-state scene.
   Give it the chosen reference and palette as the brief, look at the result at target sizes, and
   iterate. When this session has no such tool but another available session does, ask that session
   for it with the same brief.
4. **Ask the owner** only for what none of the above can make: their own logo, photographs,
   licensed artwork.

A graphical surface still needs work if it uses only grey text for an empty state, a default
toolkit app icon or letters in place of button icons.
