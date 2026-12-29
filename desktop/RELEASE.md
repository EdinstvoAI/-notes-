Release **`<notes>` 2.4.3** on macOS (Apple Silicon) and Windows (x64) — one shared Rust + Tauri codebase. Plain Markdown files in a folder you own, git history, on-device speech recognition, boards, presentations, widgets, formulas, and PDF export.

### What's new in 2.4.3
- **macOS Keychain (`#111`):** eliminated repeated login keychain password prompts via modern `SecItem*` APIs, metadata-only existence checks, in-place updates, and in-process secret caching.
- **Data safety across Notes, Boards, Slides, Widgets & Video:** fixed `saveTimer` cross-file overwrite and deleted-file resurrection bugs, plus atomic synchronized `transcripts/index.json` writes and video drag-and-drop onto `.drop-zone`.
- **Editor & Tags:** preserved `[[target|alias]]` targets, fixed `{{expr}}` comparisons, preserved widget `width`/`height` on state updates, prevented widget iframe reset on click, and supported multi-line YAML `tags:` lists.
- **Core, MCP, UI & i18n:** guarded symlink cycles and read-error overwrites in Rust/MCP, fixed Slides PDF context menu, Settings sidebar/hotkey leaks, and EN/SR input placeholder translations.

### Install
- **macOS (Apple Silicon):** open `notes_2.4.3_aarch64.dmg` and drag `<notes>` to Applications. First launch: **Right-click → Open** (or *System Settings → Privacy & Security → Open Anyway*). If macOS reports the app is damaged, run `xattr -cr /Applications/notes.app`.
- **Windows 10 / 11 (x64):** run `notes_2.4.3_x64-setup.exe`. On SmartScreen, click **More info → Run anyway**.
