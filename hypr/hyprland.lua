-- Learn how to configure Hyprland: https://wiki.hypr.land/Configuring/Start/

-- Omarchy's bootstrap keeps path setup out of this user config.
dofile((os.getenv("OMARCHY_PATH") or "/usr/share/omarchy") .. "/default/hypr/bootstrap.lua")

-- Disable all Omarchy default bindings. Add your own in hypr/bindings.lua.
-- omarchy_default_bindings = false
--
-- Or disable only bindings for Omarchy's preinstalled apps/web apps while
-- keeping core window-manager bindings:
-- omarchy_preinstalled_bindings = false

-- Load Omarchy defaults.
require("default.hypr.omarchy")

-- Put your personal overrides in these files. They're loaded after Omarchy's
-- defaults so package updates can improve the defaults without rewriting your
-- ~/.config/hypr files.
require("hypr.monitors")
require("hypr.input")
require("hypr.bindings")
require("hypr.looknfeel")
require("hypr.autostart")

-- Toggle config flags dynamically.
require("default.hypr.toggles")

-- Machine-local settings, untracked and absent by default.
require("default.hypr.require_optional").module("hypr.private")

-- Add any other personal Hyprland configuration below.
-- o.window("qemu", { workspace = "5" })

-- The tabs an agent opens in the personal browser gather in a window of their own, see
-- ai/skills/browser/scripts/window.js. It opens on an empty workspace and leaves the focus where it is.
o.window({ initial_title = "에이전트 창.*" }, { no_initial_focus = true, workspace = "empty silent" })
