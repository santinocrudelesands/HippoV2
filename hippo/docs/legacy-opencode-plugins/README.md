## Legacy OpenCode Hippo Plugins

These files were moved out of the active project OpenCode config on 2026-07-20.

They target the older Hippo HTTP router at `http://localhost:8766/mcp` and do not use the HippoV2 local MCP configuration in `/opt/hippo/.opencode/opencode.json`.

Archived files:

- `hold-rating.tsx`: TUI plugin that bound F8 to a hold-to-rate memory capture flow.
- `hippo-auto.js`: standard OpenCode plugin for optional automatic Hippo recall/capture hooks.
- `tui.json`: previous TUI config that loaded `hold-rating.tsx`.
- `package.json`: plugin dependency manifest used by the archived TUI plugin.

The active OpenCode config no longer loads these plugins.
