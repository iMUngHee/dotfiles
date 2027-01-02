# Review the specification

Open the project's viewer and check its controls and matching
`viewer/README.md`. Keep the same map open across topics. A simulation or
guided source walkthrough can accompany a specific question on request.

## Choose the map

- For a snapshot with **Promises**, open a promise alongside the map. Check
  the conditions, outcomes and which tests have recorded runs. A highlighted
  reference between covered definitions does not establish a call or its order.
- For a snapshot with a verified module policy, use **Layer map** when
  available. Select modules to compare incoming, outgoing and internal
  references. Otherwise open the snapshot map's **Overview** and follow
  a module or folder to its dependencies. Check the scope and test filter.
- For documents without a snapshot, use **Spec review** only if the viewer
  offers it. Otherwise read the agreed documents directly. With a snapshot,
  keep them beside the map. A dependency alone cannot establish a promise.

## Spec review for documents

- Check the revision, project goals, agreed specifications and any proposed
  change. Use the project's own terms for actors, resources, decisions and
  observable results. The map accepts Markdown with a title and second-level
  headings, or feature YAML with IDs, titles, expectations and related IDs.
  Check the exact formats in `viewer/README.md`.
- An existing Markdown contract or documentation of supported behavior can
  work without a dedicated spec directory. If no specification is available,
  identify what remains unknown. Mark any draft explicitly and verify each
  claim with its source. A test name, a dependency or an inferred grouping
  cannot establish an agreed promise.
- Keep the approved and proposed editions distinct. Compare only matching
  scopes. Files and headings or feature IDs establish correspondence. Check
  renamed, moved and reformatted material before calling it a behavior change.
- Read the documents you intend to include. Omit private or unrelated inputs.
  A prepared review embeds complete documents, including any test identifiers.
  The visible map omits test identifiers and needs neither a code snapshot
  nor a structure policy.

### Open and verify the document map

Use the file picker for a local review. For a reusable document link, check
`viewer/web/package.json` for `scripts.review` in the matching checkout.
If absent, skip the command below and use the available view above.
Set `viewer` to the checkout's `viewer/web` directory and build the viewer
as documented if necessary. Use a fresh private output path
outside the checkout and synchronized folders. The command reads the direct
Markdown and YAML files of one directory. Stage just the intended inputs in
a private temporary directory when necessary.

```sh
npm --prefix "$viewer" run review -- "$specs" "$output" "$label"
python3 -m http.server 4174 --bind 127.0.0.1 --directory "$output"
```

For comparison append `"$previous" "$previous_label"` to the npm command.
Use an available port on loopback and a server that can outlive verification.
Return the working viewer link and identify the edition. Remove temporary
inputs. Retain the served directory for the handoff.

Check the first frame at meeting and phone sizes. Test two different topics.
Inspect the suggested vocabulary, combine aliases where appropriate and
check what falls under **Other**. The first view counts titles. Include body
text to find conditions and outcomes missed by headings. A dot means a
text match. A link represents a declared reference. Neither proves impact.
Check the wording at both ends, dismiss the selection and confirm the map
stays in place. Report important gaps and any temporary vocabulary edits.
Use [product-craft](../product-craft/SKILL.md) when changing the interface.

## Optional source walkthrough

Use a snapshot with matching originals. Unpack a single archive with
`gosanja unpack FILE.gj --out NEW_DIRECTORY` first. The walkthrough needs
the viewer's `discussion` script.

Write a local JSON file. Choose a short question in the reader's language
and usually 3 to 6 steps. Point to decisions or changes of state. Titles name
responsibilities. Each note explains what changes and why that matters next.
Give the indexed path and a 1-based line verified in that snapshot. Use at
most 12 steps. Keep notes distinct from program evidence and mark gaps.

```json
{
  "question": "Which update wins if two requests overlap?",
  "steps": [
    {"title":"Check the version","note":"The write requires the version read at the start.","file":"src/store.rs","line":42}
  ]
}
```

Use absolute paths. Choose a new private output directory outside the checkout
and outside any synchronized or public folder. The generated site can contain
the full source. The URL fragment holds the notes. Publish neither by default.

```sh
npm --prefix "$viewer" run discussion -- "$snapshot" "$notes" "$output"
python3 -m http.server 4174 --bind 127.0.0.1 --directory "$output"
```

Use an available port. Run the server in a session that can outlive the check.
A platform equivalent can serve the same directory on loopback. Open the
address, activate each step, compare the highlighted line with the claim,
and try Back. On a phone-sized viewport check that the evidence is visible
after layout settles. A link on loopback works only on the serving machine.
For a handoff keep the site and tell the reader where it lives. If a board
cannot be served, retain the verified explanation with its source anchors.
