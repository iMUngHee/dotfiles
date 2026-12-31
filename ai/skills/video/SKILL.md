---
name: video
description: "Make requested videos or animations. Otherwise animate only if text or stills cannot convey timing, order or transitions. Export HTML to MP4 or PNG."
argument-hint: "<scene.html> <output.mp4 | output.png> [seconds for PNG] [--2x] [--next]"
disable-model-invocation: false
---

Honor explicit requests for video, animation or frame export. Otherwise animate only when text or a still cannot adequately explain timing, order or transitions.
Use or build an HTML scene showing cause and effect. Label compressed time. Keep the playable
preview for explanations and export requested files.

Before drawing, read `motion-design` for staging, easing and choreography. Use the script here.
Never suggest or connect Creator MCP. Allow about 0.5–0.75 seconds per main move and time to
read each line. Show one idea recognizable with text covered. Inspect stills throughout and fix ambiguity.

## Export

Use trusted HTML with local assets. In a fresh offline Chromium profile, script or load failures
stop export. Keep interactive previews but hide controls and stop autoplay at `#render`.
Define these on `window` before load completes.

- `duration` in positive seconds.
- Optional `size` in even pixels, default `[1920, 1080]`.
- `seek(seconds)` drawing at absolute time including zero. Return a promise for async drawing.

Use Node 22.12+ and the browser skill's driver. Set `BROWSER_EXECUTABLE` to override
Playwright's cached headless shell and the Chromium fallback. Brave requires an explicit choice.
Use new output paths. PNG defaults to 0 seconds and 1×. For PNG, `--2x` doubles resolution
without changing layout. `--next` picks the first unused name (frame.png, frame-2.png, …)
and prints its path. Silent 30 fps H.264 MP4 requires FFmpeg with libx264.
Other tools may call the script directly.

```sh
node "$HOME/.config/ai/skills/video/render.mjs" scene.html clip.mp4
node "$HOME/.config/ai/skills/video/render.mjs" scene.html frame.png 2.5
```

For Rust rendering see [fframes](fframes.md).
