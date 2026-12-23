Release **`<notes>` 2.4.2** on macOS (Apple Silicon) and Windows (x64) — one shared Rust + Tauri codebase. Plain Markdown files in a folder you own, git history, on-device speech recognition, boards, presentations, widgets, formulas, and PDF export.

### What's new in 2.4.2
- **Hidden Service Folders (`_notes_widgets`, `_notes_*`):** hid `_notes_*` system folders from the Notes sidebar, overview, and search (`⌘K` / `Ctrl+K`) so widget files never leak into Notes.
- Includes all `v2.4.0`–`v2.4.1` fixes: presentation widgets, editor blur, drag-and-drop, `trash()` protection, folder rename, `saveTimer` race fix, ICS `9:00` fix, transcription progress, and Dependabot security updates.

### Install
- **macOS (Apple Silicon):** open `notes_2.4.2_aarch64.dmg` and drag `<notes>` to Applications. First launch: **Right-click → Open** (or *System Settings → Privacy & Security → Open Anyway*). If macOS reports the app is damaged, run `xattr -cr /Applications/notes.app`.
- **Windows 10 / 11 (x64):** run `notes_2.4.2_x64-setup.exe`. On SmartScreen, click **More info → Run anyway**.
