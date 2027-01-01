# Official design guidance

Start with the product, its target platforms and versions, and the task. On each job open the
current official topic pages that bear on it. Follow links from these starting points or find a
better match. Search with public pattern names only. A home page, search snippet or remembered
rule cannot settle a decision.

## Where to look

- For **Apple platforms**, use [Apple HIG](https://developer.apple.com/design/human-interface-guidelines).
  Read the platform overview and the relevant foundations, patterns and components, including
  the platform considerations on each page. For Markdown, append `.md` to the topic URL.
- For **Android**, use [Android design](https://developer.android.com/design/ui/mobile) for the device,
  navigation and adaptive layouts. Open [Material 3](https://m3.material.io/) in a browser with
  JavaScript for the system and components.
- For **Windows**, use [Windows design](https://learn.microsoft.com/en-us/windows/apps/design/guidelines-overview)
  and the native control pages. [Fluent 2](https://fluent2.microsoft.design/) has separate guidance
  by implementation. Check which one the product uses.
- For **Linux desktops**, match the environment, e.g. [GNOME](https://developer.gnome.org/hig/)
  or [KDE](https://develop.kde.org/hig/).
- For the **web**, consult the product's design system, [WCAG](https://www.w3.org/TR/WCAG22/) for accessibility
  criteria and [ARIA APG](https://www.w3.org/WAI/ARIA/apg/patterns/) for widget behaviour.
- For **other media**, start with the host's conventions and first-party guidance for the medium.
  Where there is no governing system, choose a strong match for the task.

Where the host leaves visual decisions open, study a system that solves the same problem well.
On the web this includes layout and visual hierarchy even when accessibility is already settled.
Try [IBM Design Language](https://www.ibm.com/design/language/) for grids and visual hierarchy,
[Carbon](https://carbondesignsystem.com/) for data-heavy work, [Primer](https://primer.style/)
for developer tools or [GOV.UK](https://design-system.service.gov.uk/patterns/) for forms and
recovery. [Google Design](https://design.google/) explains the reasoning behind product choices.
Borrow the reasoning where it fits. Keep one visual language and still study shipping products
as `materials.md` requires.

## Use it

1. Before laying out a screen, check what should stand out, where navigation and frequent
   actions belong, and how the layout adapts. As controls and states emerge, open their specific
   guidance. Check when to use a pattern and when to leave it out. Prefer standard controls
   and adaptive styles where they fit the job.
2. Respect the owner's intent, the product's established identity and accessibility requirements.
   For platform conventions, follow the target's guidance over another system, a screenshot or
   a generic baseline. Check each supported platform where they differ. Distinguish requirements
   from recommendations. Explain a deliberate departure and how it still serves the user.
3. In the relevant existing contract entry, pair the topic URL with the decision and an
   observable check. Reuse it across like cases. In an audit keep this in the working notes and
   cite the relevant topic with the finding. If a page is unreadable, try its official text view,
   a browser or another first-party source. Report any remaining uncertainty and the assumption
   used. Never claim a check passed from reading alone.

For an iPad inbox, consult [Split views](https://developer.apple.com/design/human-interface-guidelines/split-views.md).
Open a message, narrow the window and widen it again. Can the reader still tell which message
is open? Check the selected row against the detail and look for panes squeezed beyond use.
