# Official design guidance

Answer both questions on each job. Open current official topic pages for the versions in scope.
Search with public pattern names only. A home page, search snippet or remembered rule cannot
settle a decision.

## What problem does the user face?

Describe the decision in the user's terms before naming a control. Find another design system
that addresses the same difficulty and read its relevant topic, even when the target platform
already has an answer. Choose by the task, across platforms and media. Follow these leads or
find a closer match.

| Question | Places to start |
| --- | --- |
| What deserves attention, and what can recede? | [Apple HIG](https://developer.apple.com/design/human-interface-guidelines) on layout and toolbars, [IBM Design Language](https://www.ibm.com/design/language/) on grids and typography |
| Can people compare many items and act on the right ones? | [Carbon](https://carbondesignsystem.com/) on tables and selection, [Primer](https://primer.style/) on developer workflows |
| Can people spot a mistake, fix it or recover without losing work? | [GOV.UK](https://design-system.service.gov.uk/patterns/) on forms, Apple HIG on alerts and undo |
| What should remain visible when space or input changes? | [Android adaptive layouts](https://developer.android.com/develop/ui/compose/layouts/adaptive/canonical-layouts), Apple HIG on split views |

Use [Google Design](https://design.google/) for accounts of product decisions. Keep the
shipping product comparisons in `materials.md`.

## What do people expect on the target platform?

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

## Use it

1. Before laying out a screen, check what should stand out, where navigation and frequent
   actions belong, and how the layout adapts. As controls and states emerge, open their specific
   guidance. Check when to use a pattern and when to leave it out. Prefer standard controls
   and adaptive styles where they fit the job.
2. Ask what the other system helps a person notice, avoid or accomplish. Compare that approach
   with the proposed design on the same task. Carry useful ideas into the product's own visual
   language and native controls. Preserve the owner's intent and accessibility requirements.
   For platform conventions the target takes precedence over outside examples and generic
   baselines. Distinguish requirements from recommendations. Explain deliberate departures.
3. In the relevant existing contract entry, record which insight changed or confirmed the
   decision, the topic URL and an observable check. Reuse it across like cases. In an audit
   keep working notes and cite the relevant topic with the finding.

If a page is unreadable, try its official text view, a browser or another first-party source.
Report any remaining uncertainty and the assumption used. Never claim a check passed from
reading alone.

For an Android inbox, use [Carbon data tables](https://carbondesignsystem.com/components/data-table/usage/)
to question which messages a bulk action affects and [Apple alerts](https://developer.apple.com/design/human-interface-guidelines/alerts.md)
to question whether a reversible action warrants interruption. Try [Android's snackbar](https://developer.android.com/develop/ui/compose/components/snackbar)
for Undo. Select two of three messages, delete and undo. Check the affected set before and
after each step, including the untouched message.
