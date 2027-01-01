# design-contract.md

The contract is the surface's working memory: what the next agent needs in order to continue it
without re-deriving anything. It holds no approval records, ids, hashes or status tables.

## Rules

- One contract per surface, next to the code it governs: the repository root for a single-app
  repository, the app's directory otherwise. A nearer contract overrides a parent's sections it
  restates.
- Keep the section names and order below; other tooling and older contracts rely on them.
  Leave out a section that has nothing in it yet, except that an App-depth contract fills
  all of them.
- Write values and concrete rules. Keep the official topic URL and observable check beside
  the decision they support. Name adaptive styles by role and the conditions they respond to.
- A private contract keeps the owner's words as they said them. In a public repository put their
  meaning in place of the words. When you do that in an existing record, keep the rest of it: the
  decision, who made it, its date, scope, identifiers and status.
- Read the obligation tables, approval tokens and gate records of an older contract as evidence of
  what was decided. Do not extend or rewrite them, beyond replacing quoted words as above. Add new
  entries in the form below.
- When the build changes a decision, change the contract in the same piece of work.
- Write the contract only as part of work the owner asked for. An audit writes nothing.

## Template

```markdown
# design-contract.md

## Scope & Inheritance
What this covers (paths, windows, screens), the parent contract if any, the owner, last
updated. Medium, toolkit, and the host ceiling.

## Surface Type & Craft Profile
What kind of app this is and what it is optimising for. The references studied, with URL
and screenshot path, and which one the direction is taken from.

## Product Context
Who uses it, for what jobs, what success looks like, what is out of scope. What the owner has
already said about this surface and others like it, in their words (what they meant, in a public
repository) and without anything private.

## UX Model
The goal, how it is checked, the argument against it, what was dropped for it and how far the
build got. Screens and how they connect. The object × action rows. The journeys, as replayable
steps.

## Data & State Model
What each object holds that the user sees, and how large the owner's real material is. The
states of each screen with their words and way out.

## Interaction Model
Keyboard map, pointer behaviour, destructive actions and their undo or confirmation,
validation and feedback timing.

## Visual System
The direction in one line naming its reference. The value table: colour, type, shape, depth,
spacing, density, icons, motion — each value with its source.

## Component Rules
For each component kind, name the standard control or capture it follows, how it looks in each
state using the values above, and which library component realises it.

## Responsive & Accessibility
Behaviour at the smallest and largest supported size and at scaled displays; themes
supported; contrast, focus and target-size values; reduce-motion behaviour.

## Performance & Formatting
What must feel instant and how waiting is shown. Formats for dates, numbers, durations,
sizes.

## Microcopy
The words: labels, empty states, errors with their recovery, confirmations.

## Do / Don't
The few guardrails specific to this surface.

## Artifact Ledger
List reference files and captures by path and purpose. After criticism, record the owner's next
choice for future work instead of adding a check.

## Implementation Bridge
Library and version, where tokens or theme resources live, the asset inventory with sources
and how each asset is rebuilt, how to run with realistic fixtures and reach each state, the
review commands.

## Decision Log & Open Questions
Dated lines: what was decided, by whom (the owner's words, or what they meant in a public
repository; or "delegated: chosen by <agent> because <reason>"), and what is still open. The
current **Decided for you** list.
```

## Depth

- **Touch-up**: add or amend only the lines the change touches, plus a Decision Log entry.
- **Screen**: the sections the new screen needs — at least UX Model additions (matrix rows,
  journeys), states, Component Rules for new kinds, and the asset rows.
- **App**: every section.
