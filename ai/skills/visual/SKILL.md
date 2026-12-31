---
name: visual
description: "Make requested explanatory stills, or use charts, diagrams and labeled illustrations to shorten long prose. Skip text-only requests, UI work and animation."
---

Use verified values and mark missing measurements. If a chart and a cutaway both help, combine them.

| Need | Use |
|---|---|
| Lookup or side-by-side differences | Native table or aligned text with changes highlighted |
| Exact values or dates | HTML with inline SVG and direct labels |
| Structure or flow | HTML/SVG with labeled arrows. Verify direction and keep lines clear of labels |
| Parts, cutaways or illustrations | Transparent Codex cutout, then HTML labels and SVG leaders |
| Motion or a product screen | Hand off to `video` or `product-craft` respectively |

For layout and review read `${AI_VENDOR_DIR:-$HOME/.local/share/ai-vendor}/research-visuals/skills/research-visuals/SKILL.md`. If absent, tell the reader you used local HTML/SVG because research-visuals was unavailable.

**Images.** Use Codex `image_gen` only for illustrations. Never call Gemini or `nb3.py`. Write a generic `brief` from scratch, omitting user quotes, private names, addresses and secrets. In Claude, pass only that description through Bash:

```sh
dir=$(mktemp -d) &&
printf '%s\n' 'Use image_gen once for one transparent PNG, no text. Return only the absolute path of the generated PNG. Do not run commands.' "${brief:?}" |
  codex exec --sandbox read-only --ephemeral --skip-git-repo-check -C "$dir" -o "$dir/path" - &&
cat "$dir/path"
```

Verify the returned path points to a new PNG under Codex's `generated_images` and copy it beside the HTML. Never execute the response. Clean up the temporary directory. If unavailable, draw in SVG.

**Export.** Use trusted local HTML with `<script>window.size=[1440,900];window.duration=1;window.seek=()=>{};</script>`. Set `shell` to the absolute path of Playwright's chrome-headless-shell, or leave it unset to use the browser skill's Chromium. If neither works, deliver SVG. Skip upstream browser commands and write a new file.

```sh
BROWSER_EXECUTABLE="${shell:-}" node "$HOME/.config/ai/skills/video/render.mjs" scene.html figure.png
```

Open the PNG. Check each value against the source, label targets and clipping. Deliver it inline or attach it on Discord.
