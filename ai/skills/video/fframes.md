# Port to [fframes](https://fframes.studio/)

Keep the interactive HTML preview. Start in a new directory.

```sh
cargo install --locked cargo-fframes
cargo fframes new my-video
cd my-video
```

Follow the generated instructions. Port `seek(t)` to Rust SVG with `t` in seconds.
Match dimensions, duration and 30 fps. Preserve the viewBox, layer order, easing and licensed fonts.
Leave controls in HTML.

Run `cargo run --release -- render`. Compare frame N to the HTML PNG at N/30 seconds.
Check timing, clipping and font metrics before delivery.
