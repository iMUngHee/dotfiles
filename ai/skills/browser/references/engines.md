# Driver choices

- Default Chromium uses [agent-browser CDP](https://agent-browser.dev/cdp-mode). Pin after connecting to avoid opening a blank personal tab. Reselecting can invalidate [snapshot refs](https://agent-browser.dev/snapshots). Keep tab IDs, refresh refs on switches and batch discovered controls as JSON for Unicode, quotes, spaces and Windows paths. Version 0.45.1 disconnects after 5 seconds. `scripts/approval.js` waits for approval and passes the connection to the daemon.
- `--devtools` or a DevTools token selects [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp) for background tabs, parallel navigation and email login. Reuse the [approved connection](https://developer.chrome.com/blog/chrome-devtools-mcp-debug-your-browser-session). Changing drivers can lose tabs, prompt again or replay actions.
- Resident [Puppeteer](https://github.com/puppeteer/puppeteer) avoids CLI round trips for [live control](live.md). Static forms cannot predict frame rates.
- Personal Safari uses Apple Events and JavaScript for Automation. [Isolated WebDriver windows](https://webkit.org/blog/6900/webdriver-support-in-safari-10/) and WebKit tests cannot verify access to existing tabs or logins.

## Alternatives

- Local [Browser Use](https://github.com/browser-use/browser-harness) groups Python operations and needed fewest CLI calls for multi-tab shopping (one model run per tool, hosted agent excluded).
- [Playwright CLI](https://github.com/microsoft/playwright-cli) supports attachment and code reuse. Separate warm Brave instances on Windows with known form selectors gave single-command medians of 819 ms for Playwright CLI, 235.5 for agent-browser and 96 for resident Puppeteer without CLI startup.
- Untimed options include [PinchTab](https://github.com/pinchtab/pinchtab) (multi-instance HTTP service), CDP clients [gsd-browser](https://github.com/gsd-build/gsd-browser) and [Rodney](https://github.com/simonw/rodney), and [Stagehand](https://github.com/browserbase/stagehand) for AI automation.
- Headless [Lightpanda](https://github.com/lightpanda-io/browser) documents WSL2 on Windows. Agent-browser 0.45.1 help flags accessibility, frame and screenshot limits in experimental Obscura. Neither replaces an open Brave or Safari tab.

## browser.js medians

Windows, headless Brave Origin 159, separate temporary profiles, warm local HTTP fixtures, 6 alternating runs per case. Includes command launch and output. Excludes model planning, startup of browsers, approval and external network delays. Both drivers discovered form controls in a shown tab and used 4 calls.

| Task | DevTools ms | agent-browser ms |
|---|---:|---:|
| Open, read static article, close | 657.5 | 186.5 |
| Fill 2 fields, click, read, close | 1926 | 620 |
| Wait for 1400 ms delay | 1954.5 | 1673 |
| Open index, find, open and read 4 links, leave tabs open | 2235.5 | 672 |

Grouping the form took 542 ms in 3 calls. All 54 trials returned expected text. Live rendering, server and model delays limit comparisons.

## Regression checks

After syncing both packages run `node --test --test-concurrency=1 ai/skills/browser/tests/*.test.mjs` from repo root. For short tests set `BROWSER_TEMPORARY_IDLE_SECONDS` to 1–600 whole seconds. Commands after open also count. DevTools may take 5 seconds more to exit.

In disposable browsers check stops on stale tabs, uncertain submissions and denied permission. Check late rows survive DOM recycling and scrolling reports why it stopped. Test a reserved tab, cookie and 2 independent client IDs before personal profiles.
