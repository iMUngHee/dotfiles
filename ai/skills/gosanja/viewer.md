# A discussion with source evidence

Find the Gosanja checkout and its `viewer/web` package. Read the build
section of `viewer/README.md`. Use the installed matching CLI and built
viewer, or build the viewer as documented. Check that the package has a
`discussion` script. With a single .gj file, first run
`gosanja unpack FILE.gj --out NEW_DIRECTORY`. A thin snapshot needs matching
originals for reading code. Prefer a fresh index with originals for this task.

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
