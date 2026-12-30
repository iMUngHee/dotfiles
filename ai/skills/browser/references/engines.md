# Selecting a browser driver

Choose by the required browser, tab, and interaction. The default command uses the native agent-browser CLI with Chromium. An explicit DevTools command or an existing DevTools token selects Chrome DevTools MCP. The skills also keep a direct Puppeteer loop for continuous input and a separate Safari path. Changing engines partway through a task can lose the current tab, prompt again or repeat an action.

## Operational differences

- [agent-browser CDP sessions](https://agent-browser.dev/cdp-mode) support local attachments and tab pinning. Pin after connecting to avoid creating a blank tab in a personal window. Re-selecting the same tab can invalidate refs. Keep the tab ID and obtain new refs when switching. The [snapshot API](https://agent-browser.dev/snapshots) makes it possible to discover controls before grouping inputs. Send command arrays as JSON to preserve Unicode, quotes, spaces and Windows paths. Version 0.45.1 drops a connection after 5 seconds, too soon for a person to answer an approval prompt. `scripts/approval.js` waits for the approved connection and hands it to the daemon.
- [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp) remains useful for background tabs, simultaneous navigation and the existing dedicated sign-in flow. A connection to an existing user profile can require [browser approval](https://developer.chrome.com/blog/chrome-devtools-mcp-debug-your-browser-session). Reuse the existing session. Do not launch a second driver on a profile in use.
- [Puppeteer](https://github.com/puppeteer/puppeteer) in a persistent process avoids CLI round trips. Use [live control](live.md) for decisions based on frequent visual or DOM observations. Latency measurements on static forms do not establish a frame rate or a real-time guarantee.
- macOS personal Safari uses Apple Events and JavaScript for Automation. Safari WebDriver uses [isolated automation windows](https://webkit.org/blog/6900/webdriver-support-in-safari-10/). An isolated Safari test cannot confirm a user's existing login. WebKit engine testing also cannot establish personal Safari tab access.

## Alternatives evaluated

- [Browser Use](https://github.com/browser-use/browser-harness) can group complex operations in Python. It took the fewest CLI invocations in the multi-tab shopping exercise. That was a single model run per tool. The comparison used the local CLI, not its hosted agent.
- [Playwright CLI](https://github.com/microsoft/playwright-cli) supports attachment and reusable code. Its single-command form median was 819 ms against 235.5 ms for the agent-browser executable and 96 ms for resident Puppeteer on this Windows host. All three used known selectors in separate warm Brave instances. Puppeteer had no CLI startup cost. These numbers are separate from the skill measurements below.
- [PinchTab](https://github.com/pinchtab/pinchtab) provides a local HTTP service for multiple instances. [gsd-browser](https://github.com/gsd-build/gsd-browser) and [Rodney](https://github.com/simonw/rodney) are additional CDP clients. [Stagehand](https://github.com/browserbase/stagehand) provides higher-level AI automation. None was timed in this comparison.
- [Lightpanda](https://github.com/lightpanda-io/browser) targets headless automation and documents WSL2 for Windows. The installed agent-browser 0.45.1 help flags accessibility, frame and screenshot limitations in its experimental Obscura engine. A lightweight headless browser cannot replace an already open Brave or Safari tab.

## Measurements through browser.js

Windows, headless Brave Origin 159, separate temporary profiles, warm sessions attached to local HTTP fixtures, six alternating runs per case. Timings include command launch and output. They exclude model planning, browser startup, browser approval and network latency outside the fixture. The form uses discovered controls and four CLI calls on both drivers, with the tab shown to avoid background throttling.

| Task | DevTools median, ms | agent-browser median, ms |
| --- | ---: | ---: |
| Open, read a static article, close | 657.5 | 186.5 |
| Fill two fields, click, read result, close | 1926 | 620 |
| Wait for a 1400 ms delayed result | 1954.5 | 1673 |
| Open an index, find four links, open and read all four pages | 2235.5 | 672 |

The grouped form took 542 ms with three CLI calls. All 54 trials returned the expected text. The four-link task leaves its tabs open in both drivers. The results do not predict a speedup on a live site with slow rendering, a remote server, or a long model decision.

## Regression checks

For short idle tests, set `BROWSER_TEMPORARY_IDLE_SECONDS` to an integer from 1 to 600. The timeout applies to commands on the temporary browser, including commands after the first open. DevTools can take another 5 seconds to exit.

Run `node --test --test-concurrency=1 ai/skills/browser/tests/*.test.mjs` from the repository root after syncing both packages. Use a disposable browser for tests. Confirm that stale tabs, ambiguous submissions and permission denials stop the operation. For scrolling lists, verify that items arriving after a scroll survive DOM recycling and that the stop reason is reported. For personal sessions, test a reserved tab, a cookie, and two independent client IDs before trying a user profile.
