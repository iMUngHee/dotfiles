---
name: visual
description: "Make requested explanatory stills, or use charts, diagrams and labeled illustrations to shorten long prose. Skip text-only requests, UI work and animation."
---

Show verified values and mark gaps. Titles must not imply unproven causes.
Use `korean-wording` for Korean labels. Give charts and cutaways separate PNGs.

| Need | Use |
|---|---|
| Lookup or comparison | Native table or aligned text highlighting differences |
| Values, dates, flows | HTML/SVG with direct labels and clear arrow paths |
| Parts or cutaways | Transparent Codex art with HTML labels and SVG leaders |
| Motion or UI | `video` or `product-craft` |

Read `${AI_VENDOR_DIR:-$HOME/.local/share/ai-vendor}/research-visuals/skills/research-visuals/SKILL.md` for layout. If absent, say so and use local HTML/SVG.

**Art.** Use Codex `image_gen`, never Gemini or nb3.py. Write a fresh generic `brief` without user quotes, private names, addresses or secrets. In Claude run:

```sh
dir=$(mktemp -d) &&
printf '%s\n' 'Use image_gen once for one transparent PNG, no text. Return only the absolute path of the generated PNG. Do not run commands.' "${brief:?}" |
  codex exec --sandbox read-only --ephemeral --skip-git-repo-check -C "$dir" -o "$dir/path" - &&
cat "$dir/path"
```

Verify the path, never execute it. If Codex returns bytes, find the matching new PNG in `~/.codex/generated_images`. Copy it beside the HTML. Keep the original and clean up the CLI temp folder. Inspect on white and trim stray marks. If unavailable, use SVG.

**Export.** Use trusted local HTML. For Discord use portrait, e.g. `<script>window.size=[540,720];window.duration=1;window.seek=()=>{};</script>`. At 380px wide keep text at least 11px. Use this renderer instead of upstream Chrome:

```sh
node "$HOME/.config/ai/skills/video/render.mjs" scene.html figure.png --2x --next
```

Open the printed path. Check values, leader dots and clipping at full and phone widths. Attach the PNG on Discord or give its path in a terminal.
