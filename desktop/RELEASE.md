Release **`<notes>` 2.4.0** on macOS (Apple Silicon) and Windows (x64) — one shared Rust + Tauri codebase. Plain Markdown files in a folder you own, git history, on-device speech recognition, boards, presentations, widgets, formulas, and PDF export.

### What's new in 2.4.0
- **Folder Renaming & Save Safety (#103, #107):** fixed `Vault::rename` returning `NotFound` for folders, preserved folder tags on rename, and eliminated `saveTimer` race conditions when switching notes rapidly.
- **Rust Backend & ICS Hardening (#106):** fixed ICS export panic on single-digit hours like `9:00` and malformed dates, hardened file watcher against `.tmp-notes`, `.sb-`, and `_notes_*` service paths.
- **Video Transcription Progress & Speakers (#109, #110):** real-time stage and percentage progress reporting during audio/video decoding, model loading, transcription, and speaker diarization.
- **UI, Modals & Lock Screen Safety (#101, #105, #112):** replaced `window.prompt` with native-styled glass `askInput` modal with aligned pill buttons, blocked global hotkeys over lock/onboarding overlays, aligned PDF export actions, and improved right-panel contrast and separation.

### Install
- **macOS (Apple Silicon):** open `notes_2.4.0_aarch64.dmg` and drag `<notes>` to Applications. First launch: **Right-click → Open** (or *System Settings → Privacy & Security → Open Anyway*). If macOS reports the app is damaged, run `xattr -cr /Applications/notes.app`.
- **Windows 10 / 11 (x64):** run `notes_2.4.0_x64-setup.exe`. On SmartScreen, click **More info → Run anyway**.
