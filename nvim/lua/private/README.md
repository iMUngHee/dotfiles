# private/

This directory is git-ignored. Create the following files locally when needed.

## plugins.lua

Loaded by `plugins/99_private.lua`. Returns a list of machine-local lazy.nvim plugin specs; absent means nothing local to add.

```lua
return {
  -- { "author/plugin.nvim", opts = {} },
}
```
