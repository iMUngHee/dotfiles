# Port a scene to fframes

Keep the HTML for preview. Use a new directory and the [fframes CLI](https://fframes.studio/).

```sh
cargo install --locked cargo-fframes
cargo fframes new my-video
cd my-video
```

Read the generated project instructions. Match the scene's dimensions, duration and 30 fps. Port the drawing in `seek(t)` to SVG in Rust, using frame time in seconds for `t`. Preserve the viewBox, layer order, easing and licensed fonts. Leave playback controls in HTML.

Run `cargo run --release -- render`. Compare a rendered frame with a PNG from the HTML at the same frame number divided by 30. Check timing, clipping and font metrics before handing over the video.
