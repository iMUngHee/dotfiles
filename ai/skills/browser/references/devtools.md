# Background tabs and DevTools

Follow [the main skill](../SKILL.md) for approval, isolation, Safari, setup, session IDs and cleanup. Start `node "$browser" --devtools attach brave` or `node "$browser" --devtools open URL` for background tabs or email login. See `--devtools --help`. A DevTools token selects this driver automatically. Keep the engine and profile fixed.

## Attach and group

Named Chromium attachment needs a running browser exposing an approved endpoint in its standard profile. Support varies. Missing endpoints fail. Use a dedicated headless profile for unattended CLI work. Windows detects Whale, otherwise prefers Brave Origin, Edge, standard Brave then Chrome. Linux prefers Brave Origin then Chromium or Chrome. Visible Mac open and list detect Safari and Whale. `--browser whale open` uses a dedicated profile.

Each attachment shares the connection but issues a new ID. Keep the original ID including any dot and suffix. Use `close_page PAGE` only for disposable tabs and popups you created. Losing the ID leaves those tabs protected. Stopping affects every client.

Group independent commands per shell call, stopping for decisions. Keep submissions and irreversible actions separate.

```sh
node "$browser" --session "$id" open "$url1" "$url2" --brief
node "$browser" --session "$id" click-read 2 1_7 3 2_9 --css article
node "$browser" --session "$id" focus 2
```

Prefer PowerShell 7. In 5.1 native arguments can lose double quotes. Set `[Console]::OutputEncoding = [Text.Encoding]::UTF8` before capturing Unicode.

- In-session `open URL ... --brief` opens up to 10 background tabs. `--show` reveals the first success. Check `list_pages` when unsure. Leave watched results in front.
- `brief PAGE ... [--match TEXT] [--limit N]` counts recognized headings and controls, shows UIDs and states, deduplicates links and hides queries and input values. Use `take_snapshot PAGE` for custom controls, editors or frames. UIDs belong to that page until navigation. Prefixes needn't match page numbers.
- `read-links PAGE UID UID ... [--css CSS]` reads up to 10 safe links by URL in parallel, reporting source UIDs. Click buttons, downloads and scripted links. `click PAGE UID --read [CSS]` follows one destination including a single popup. If navigation wasn't observed, check for late popups before using the result.
- Use `click-read` for independent links on distinct pages and `read-many PAGE ... [--css CSS]` for open tabs. Match by page ID regardless of order. Any group failure exits 1, including sign-in or verification. Keep successes and retry only incomplete reads when allowed.

## Chromium inputs

Keep all authentication data out of arguments and logs.

- `click PAGE UID`, `hover PAGE UID`, `press_key PAGE KEY`, `back PAGE` and `drag PAGE FROM_UID TO_UID` act on one page. Group only independent fields with distinct UIDs in `fill PAGE UID TEXT [UID TEXT ...]` (visible select label, `true` or `false` for checkboxes). Check for partial fills on error. Focus the editor and place the caret before `type PAGE TEXT` (one Unicode line). Verify insertion.
- Input changes show `+` current, `-` previous and mark changed fields without values. Verify delayed, reordered or visual results by brief, snapshot or screenshot. `read PAGE [CSS] --until TEXT` waits for visible text. `--until-gone TEXT` waits up to 8 seconds for progress to disappear, returning immediately if absent. Verify the result.
- `upload PAGE UID FILE` targets the input or chooser and may send immediately. Get the user's authorization for both file and destination before selecting the file. Compare a fresh snapshot to approved values before submitting.
- Use `click PAGE UID --until TEXT` only for a known, distinctive confirmation. It skips the click if the text is present, otherwise clicks once and waits up to 8 seconds. Verify at destination. Never replay an uncertain submission or a click interrupted by a dialog (exit 1). Review the prompt before `dialog PAGE dismiss` or `dialog PAGE accept [TEXT]`, optionally with `--until TEXT`. Confirm external changes only with the user's authorization.
- Headless screenshots activate the tab. On desktop `focus PAGE` before capturing hidden tabs when switching is appropriate. Inspect `screenshot PAGE PATH` and multiply PNG coordinates by reported x/y scales for CSS pixels. `click PAGE X,Y` requires coordinate support at launch. `drag PAGE X,Y X,Y ...` sends up to 256 synthetic points that apps may ignore. Verify with another screenshot.

## Reads and recovery

`read PAGE [CSS] [--html]` and `fetch URL [CSS] [--html]` return visible matches in document order (default body includes same-origin framesets). Use snapshots for iframe, cross-origin or shadow content. Continue unchanged reads and snapshots after 20,000 characters with `--offset N`. Fetch returns full output.

Single `open URL` shares read/fetch exit codes and keeps the tab. On 0 with incomplete content narrow the selector. On 1 stop on HTTP 403 in isolated and live sessions. Never switch browsers to retry a 403. Otherwise check HTTP, selector, tab or installation and refresh stale snapshots. On 10 let the user sign in on that visible tab. If session fetch closed it, use `--session ID open URL --show` there. Report required login for headless or unattended work. On 11 stop for user verification.

The vendored Chrome DevTools CLI requires Node ^20.19, ^22.12 or >=23. Live runs use its Puppeteer.
