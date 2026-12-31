# Port to [fframes](https://fframes.studio/)

Keep the interactive HTML preview.

```sh
cargo install --locked cargo-fframes
cargo fframes new my-video --yes --backend cpu
cd my-video
```

Leave out `--backend cpu` for the faster GPU renderer. Port `seek(t)` to SVG in `src/lib.rs`, with
`t` from `frame.seconds()`. Match dimensions, duration and 30 fps. Preserve the viewBox, layer order
and easing. Put licensed fonts in `media/` and use their family names. Leave controls in HTML.

```sh
cargo run --release -- inspect
cargo run --release -- frame 45
cargo run --release -- render
```

`render` succeeds even when a font or its characters are missing, so fix every `inspect` finding,
warnings too. Compare `frames/N.png` to the HTML PNG at N/30 seconds. Check timing, clipping and font
metrics before delivering `out.mp4`. Then delete `target`.
