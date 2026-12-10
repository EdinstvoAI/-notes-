Release **`<notes>` 2.0** on macOS (Apple Silicon) and Windows (x64) — one shared Rust + Tauri codebase. Plain Markdown files in a folder you own, git history, on-device speech recognition, boards, presentations, widgets, formulas, and PDF export.

### What's new in 2.0.0
- **Notes & Markdown:** graphical cell-by-cell table editing (pure GFM Markdown on disk), offline LaTeX math (`$...$` / `$$...$$`), parametric documents (`params` + `{{= expr}}`), image comparison on hover (slider / opacity / side-by-side), fixed blur-gradient header, and vector PDF export (`File → Export to PDF…`, right-click, or `⌘⇧E` / `Ctrl+Shift+E`).
- **Boards (`доски/*.md`):** infinite canvas with freehand markers, sticky notes, cards, connectors, color palette, comment pins, LaTeX math, widgets, and pages.
- **Presentations (`презентации/*.md`):** 16:9 smooth slides, wireframe templates, GFM tables, static HTML widgets, widget library picker, and PDF export.
- **Widgets & MCP (`виджеты/*.md`):** offline CSP sandbox, built-in `<notes>` design system tokens & `.n-*` UI classes, light/dark adaptation, and 10 MCP tools for Claude Code, Codex, and Cursor (`--mcp`).
- **Tasks, Calendar & Voice:** day/week/month calendar with Apple Calendar sync (macOS) and `.ics` export (Windows), local dictation (GigaAM v3 / Whisper), and offline video/audio transcription with speakers.
- **Performance & Installers:** 52% smaller initial JS bundle, 60 fps search & section switching, full launch animation, LTO release build, branded macOS `.dmg` and Windows NSIS `.exe` installers.
- **Permissions:** clear Apple Calendar access state and request/recovery actions; microphone access status on macOS and a Windows privacy settings shortcut; visible dictation errors.

### Install
- **macOS (Apple Silicon):** open `notes_2.0.0_aarch64.dmg` and drag `<notes>` to Applications. First launch: **Right-click → Open** (or *System Settings → Privacy & Security → Open Anyway*). If macOS reports the app is damaged, run `xattr -cr /Applications/notes.app`.
- **Windows 10 / 11 (x64):** run `notes_2.0.0_x64-setup.exe`. On SmartScreen, click **More info → Run anyway**.
