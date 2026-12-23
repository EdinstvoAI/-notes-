Release **`<notes>` 2.2.0** on macOS (Apple Silicon) and Windows (x64) — one shared Rust + Tauri codebase. Plain Markdown files in a folder you own, git history, on-device speech recognition, boards, presentations, widgets, formulas, and PDF export.

### What's new in 2.2.0
- **Resizable Embedded Widgets (#66):** S/M/L/Auto size presets and interactive edge/corner resize handles for widgets inside notes, persisted right in the Markdown block without losing widget state.
- **MCP Editing (#65):** edit notes (with optimistic version-conflict protection), update tasks, and manage widgets directly from Claude Code, Codex, and Cursor via `--mcp`.
- **AI Educational Skills Catalog (#67):** 10 categorized skill groups (study, work, analytics, planning, creative, dev) with SVG diagrams, folder knowledge organization, and widget helpers.
- **Boards Quality (#70):** richer styling and full Markdown round-trip for text color, stroke width, rotation, bold/italic formatting, and freehand stroke widths.
- **Presentations Quality (#71):** Mermaid diagrams on slides, two-column grid layouts (`:::`), ordered lists, and richer inline formatting.

### Install
- **macOS (Apple Silicon):** open `notes_2.2.0_aarch64.dmg` and drag `<notes>` to Applications. First launch: **Right-click → Open** (or *System Settings → Privacy & Security → Open Anyway*). If macOS reports the app is damaged, run `xattr -cr /Applications/notes.app`.
- **Windows 10 / 11 (x64):** run `notes_2.2.0_x64-setup.exe`. On SmartScreen, click **More info → Run anyway**.
