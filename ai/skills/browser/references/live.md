# Real-time control

Run `node "$browser" run URL POLICY.js --headless --seconds 30 --limit 100` in a foreground process you can monitor. Omit `--headless` to watch on a desktop. This opens a fresh temporary profile and closes it on exit. Keep the ID from the first JSON line. From another terminal use `node "$browser" status ID` or `node "$browser" halt ID`. Ctrl+C also stops the run. Check the final JSON line for the stop reason, input attempts (`actions`) and discarded decisions. A halt request can arrive during an input.

Write or review a trusted local policy for the specific task. It runs in an isolated JavaScript world in the main frame. Return a decision synchronously. Read the DOM or 2D canvas without mutating the page. Example for a practice page that labels each successive target with a round number:

```js
() => {
  if (document.querySelector("[data-finished]")) return {done:true};
  const target = document.querySelector("button.active[data-round]");
  if (target) return {key:target.dataset.round, click:"button.active[data-round]"};
}
```

- Return nothing to wait, `{done:true}` on verified success, or an action with a unique string `key`. Reuse the same key across observations of one event. Include the round for a recurring target. Each key is consumed once per run.
- Choose `click` with a CSS selector or viewport coordinates `[x,y]`, or `press` with a single key like `"ArrowUp"`. An array chooses the highest numeric `priority` first (default 0). Input requires two matching decisions. DOM and canvas clicks recheck the decision at pointer delivery. Keep the policy repeatable. Use color ranges when sampling canvas pixels.
- For visual targets, `--screen` passes the latest streamed viewport as the first argument (`ImageData`, 1024×768). Use color ranges because the stream uses JPEG. Two checks may use the same frame. Frames older than 40 ms from receipt are refreshed before input. The visible target can still change in transit. At 50 ms per target even a fresh frame can lead to a wrong click. Prefer direct page state for fast targets. Reserve Escape for stopping. Pointer motion, wheel and touch also signal a handoff.
- Same-document history changes continue. Inspect the result before restarting after a dialog, popup, document replacement, disconnect, timeout or action limit. The defaults are 30 seconds and 100 attempts. An attempt can be blocked at delivery or reach the page without acknowledgement.
