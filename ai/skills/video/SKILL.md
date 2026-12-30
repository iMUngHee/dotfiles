---
name: video
description: Make a video or animation on request, or show a process in motion when timing or order matters. Export HTML to MP4 or PNG. Skip when text or a still suffices.
argument-hint: "<scene.html> <output.mp4 | output.png> [seconds for PNG]"
disable-model-invocation: false
---

# Video

Honor a requested video, animation or frame export. For an explanation, use motion only when the viewer needs to see timing, order or transitions. Otherwise, answer with text or a still.

Start with HTML. Use the supplied scene or build one around the change the viewer needs to understand. Show the cause and its result. Label any compressed time. Keep the playable HTML for an explanation and export the requested format for a file.

## Export a scene

Other tools can call the same script directly.

```sh
node "$HOME/.config/ai/skills/video/render.mjs" scene.html clip.mp4
node "$HOME/.config/ai/skills/video/render.mjs" scene.html frame.png 2.5
```

Use trusted HTML. It opens offline in a fresh Chromium profile. Files beside it load. A script error or a file that does not load, such as one from the network, stops the export. Keep any interactive preview. At `#render`, hide controls and stop autoplay. Set these on `window` before page load completes:

- `duration`: positive seconds.
- `size`: optional `[width, height]` in even pixels, default `[1920, 1080]`.
- `seek(seconds)`: draw from absolute time, including at zero. Return a promise if drawing is asynchronous.

Use a new output path. PNG defaults to zero seconds. MP4 is silent H.264 at 30 fps. Use Node 22.12+ and the browser skill's Chromium and driver. MP4 also needs FFmpeg with libx264.

For advanced rendering in Rust, follow [the fframes guide](fframes.md).
