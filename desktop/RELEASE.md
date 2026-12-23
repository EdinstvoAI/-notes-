Release **`<notes>` 2.4.1** on macOS (Apple Silicon) and Windows (x64) — one shared Rust + Tauri codebase. Plain Markdown files in a folder you own, git history, on-device speech recognition, boards, presentations, widgets, formulas, and PDF export.

### What's new in 2.4.1
- **Slides, Editor & Drag-and-Drop (#104, #113, #115, #116):** fixed presentation widget rendering (`id:` and `name:` syntax), prevented editor blur from resetting interactive blocks, and hardened drag-and-drop cancellation/selection handling.
- **Vault Safety (#102, #118):** blocked `trash()` on vault root, hidden folders (`.git`, `.safe`), and `_notes_*` service folders.
- **Security Updates (#120–#127):** updated `vite` (0 npm vulnerabilities) and Cargo lockfile crates `cookie` (0.18.4) and `zip` (9.10.1).
- Includes all `v2.4.0` improvements: folder rename fix, `saveTimer` race fix, ICS `9:00` fix, real-time transcription progress, glass `askInput` modal, lock-screen hotkey guard, and improved right-panel contrast.

### Install
- **macOS (Apple Silicon):** open `notes_2.4.1_aarch64.dmg` and drag `<notes>` to Applications. First launch: **Right-click → Open** (or *System Settings → Privacy & Security → Open Anyway*). If macOS reports the app is damaged, run `xattr -cr /Applications/notes.app`.
- **Windows 10 / 11 (x64):** run `notes_2.4.1_x64-setup.exe`. On SmartScreen, click **More info → Run anyway**.
