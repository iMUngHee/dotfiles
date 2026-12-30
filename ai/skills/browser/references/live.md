# Real-time control

Monitor `node "$browser" run URL POLICY.js --headless --seconds 30 --limit 100` in foreground (default limits, omit `--headless` to watch). The temporary profile closes on exit. Opening allows 10 seconds. Commands on the open page get 4.

Use the first JSON line's ID with `node "$browser" status ID` or `node "$browser" halt ID`. Stop with Ctrl+C or Escape. Reserve Escape for stopping and never return it as a policy action. Pointer motion, wheel and touch signal handoff. Check final JSON for cause, attempts (`actions`) and discarded decisions. Halt may overlap input. Delivery can fail or go unacknowledged.

Write or review a trusted local synchronous function. It reads DOM or 2D canvas without mutation in the main frame's isolated world.

```js
() => {
  if (document.querySelector("[data-finished]")) return {done:true};
  const target = document.querySelector("button.active[data-round]");
  if (target) return {key:target.dataset.round, click:"button.active[data-round]"};
}
```

- Return nothing to wait, `{done:true}` for verified success or actions keyed by a stable unique string per event (include round for repeats). Keys work once per run. Arrays favor highest numeric `priority` (default 0).
- `click` takes CSS or viewport `[x,y]`, `press` one key like `"ArrowUp"`. Two decisions must match. DOM and canvas clicks recheck at delivery. Keep decisions repeatable.
- `--screen` passes latest JPEG viewport as `ImageData` (1024×768) first. Sample color ranges on canvas and screen. Checks can share frames. Frames over 40 ms old since receipt refresh before input. Even fresh frames risk misses at 50 ms per target. Prefer direct state for speed.
- Same-document history continues. Inspect before restarting after dialogs, popups, document replacement, disconnect, timeout or action limit.
