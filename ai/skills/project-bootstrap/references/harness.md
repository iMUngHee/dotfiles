# What the repository holds

Keep one editable source per decision. Link human and agent guidance to it. Add files only for independent upkeep.

| Readers need | Home |
| --- | --- |
| Purpose, layout, commands, workflow and links to [architecture](architecture.md) and [conventions](conventions.md#writing-conventions) | Existing AGENTS.md or README contributor section. Create an entry if missing. |
| Setup, gate, workflow, release and reasons | Contributor guide. Split when examples and reasons bury rules. |
| Commands, settings, environment, APIs and schemas | User or API docs. Separate relied-on surfaces with inventory checks. |
| Decisions, measurements, sources and limits | ARCHITECTURE, ADRs or research. Split when too long or evidence needs rechecking. |
| Path-specific instructions | Scoped rules pointing to ARCHITECTURE only when needed during edits |
| Repeatable checked procedures | Propose [project skills](maintenance.md#project-skills) on the map |

## Writing the guidance

Keep the entry short. Trace a sample change to its owner, supported extension and working example. Separate current design from migration proposals, decisions from references and evidence. Give runtime and package manager versions and activation for hooks and gate.

End each rule in a [tagged list](../assets/check-contract.md#rule-tags) with `[check: name]` for actual gate coverage or `[unchecked: reason]` for review judgment or external enforcement. Cite the proof for external enforcement. Exercise documented paths and compare boundaries with code.

## Keeping it true

Update documents and contract fixtures alongside decisions, interfaces and examples. Use [repository checks](gate.md#repository-checks) and review intent and ownership separately.

## Agent guidance source and loaders

Reuse manifests, handwritten files or generators. Preserve tool-specific instructions and append only missing material to handwritten AGENTS.md. Where Claude supports imports, CLAUDE.md can just contain `@AGENTS.md`. For linked entries check link and target and prove identical plain copies fail.

Use the repository's existing mechanism to expose shared skills through both `.agents/skills/<name>` and `.claude/skills/<name>`. Inspect both or report missing discovery.

For new two-tool layouts needing generated files, follow these steps only with existing Node 22.16+ and relative symlink support. Otherwise use the simple layout above.

1. Inspect the destination, then copy [agents-build.mjs](../assets/agents-build.mjs) to `scripts/`. The repository maintains it.
2. Edit `.ai/PROJECT.md` with links relative to the repository root. It copies unchanged into root AGENTS.md and CLAUDE.md. Optional sources are `.ai/rules/*.md` and `.ai/skills/<name>/SKILL.md`.
3. For scoped rules start with YAML containing only `paths:` and indented dash patterns, optionally quoted. Otherwise use plain Markdown.
4. Run `node scripts/agents-build.mjs`, rerun, then run `node scripts/agents-build.mjs --check`. Verify idempotence, discovery through Claude rule links and both skill links, and the 32 KiB generated AGENTS.md limit.
