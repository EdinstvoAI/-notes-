# Changelog

## 2.4.3 — 2026-12-29

Stability, macOS Keychain, editor, transcription, and security maintenance release for `<notes>` on macOS and Windows.

### macOS Keychain and Sync
- Eliminated repeated macOS login keychain password prompts (`#111`) by migrating to modern `SecItem*` APIs in `MacBridge.swift` (`SecItemCopyMatching` without `kSecReturnData` for existence checks, in-place `SecItemUpdate`, direct `SecItemDelete`) plus a process-wide in-memory secret cache.
- Canonicalized vault root paths in the file watcher (`watch.rs`) so external edits under symlinked paths (including `/var` → `/private/var` on macOS) are never silently dropped.

### Data Safety, Editor, and Widgets
- Fixed debounced `saveTimer` race conditions across Widgets, Boards, Slides, and Notes (title rename, delete, tag edits, quick-insert) so rapid switches or deletes never overwrite another file or resurrect deleted items.
- Fixed Markdown corruption in the editor: `rawLineText` on input and table edits, preserving `target|` in `[[target|alias]]`, unescaping `<`/`>` in `{{expr}}`, preserving widget `width`/`height` on `notes-widget-state`, preventing `blur` from resetting widget iframes on click, and preserving `background-color` in dark widget themes.
- Added full support for multi-line YAML `tags:` lists in frontmatter without corrupting existing keys.

### Video, Speakers, Rust Core, MCP, and UI
- Synchronized and made `transcripts/index.json` writes atomic, prevented deleted in-progress transcriptions from resurrecting, fixed video drag-and-drop onto `.drop-zone`, and fixed speaker context menu sorting and event propagation.
- Hardened `Vault::folder` against mutual directory symlink cycles, prevented `Vault::set_done` slice panics on short/non-ASCII lines, prevented `append_task` and MCP `insert_widget` from wiping notes on read errors, blocked hidden dotfile creation/renaming in MCP, and fixed case-insensitive task matching.
- Fixed Slides PDF context menu bubbling, Settings async sidebar overwrites and hotkey `keydown` listener leak, macOS `askInput` for custom sections, root folder rename reserved-name check, vault switch cache resets, and EN/SR `placeholder` translations.

## 2.4.2 — 2026-12-23

Bugfix release for `<notes>` on macOS and Windows.
- Hid `_notes_*` service folders (such as `_notes_widgets`) from the Notes sidebar, overview, and search (`⌘K` / `Ctrl+K`) (#102).

## 2.4.1 — 2026-12-23

Security and bugfix maintenance release for `<notes>` on macOS and Windows.
- Fixed presentation widget rendering (`id:` and `name:` syntax) and prevented editor blur from resetting interactive blocks (#104, #115, #116).
- Hardened `trash()` against root, hidden (`.git`, `.safe`), and `_notes_*` service paths (#102, #118) and improved drag-and-drop cancellation/selection handling (#113).
- Resolved Dependabot security advisories in `vite` (0 npm vulnerabilities) and updated Cargo lockfile dependencies `cookie`, `zip`, and `glib` (#120–#127).

## 2.4.0 — 2026-12-23

Stability, backend hardening, transcription progress, and UI polish release for `<notes>` on macOS and Windows.

### Storage, Backend, and Sync
- Fixed folder renaming in `Vault::rename` (no longer returns `NotFound` or appends `.md`) and remapped folder tags on rename (#103, #107).
- Eliminated `saveTimer` race conditions by flushing pending edits before note switches and binding each write to its captured path/text (#103).
- Fixed ICS export panic on single-digit hours (`9:00`) and malformed dates; hardened file watcher against `.tmp-notes`, `.sb-`, and `_notes_*` paths (#106).

### Transcription and UI
- Added real-time stage and percentage progress reporting during video/audio transcription and speaker diarization (#109, #110).
- Replaced `window.prompt` with an aligned glass `askInput` modal (#101), blocked global shortcuts over lock/onboarding screens (#105), aligned PDF export buttons, and improved right-panel visual separation (#112).

## 2.3.0 — 2026-12-23

Feature release for `<notes>` on macOS (Apple Silicon) and Windows (x64).

### Customization, Docs, and Localization
- Toggleable optional sections in Settings without deleting files, plus custom lazy-loaded section manifests (#72).
- Built-in offline documentation in Settings → Documentation with full-text search across core topics.
- Synchronized English (`en`) and Serbian (`sr-Latn`) translations across all new UI elements.

## 2.2.0 — 2026-12-23

Feature release for `<notes>` on macOS (Apple Silicon) and Windows (x64).

### Widgets, MCP, and AI Skills
- Resizable embedded widgets inside notes with S/M/L/Auto presets and drag handles, preserving widget state and PDF placeholder compatibility (#66).
- Extended MCP server (`--mcp`) with note editing (version-conflict safe), task updates, and widget editing tools (#65).
- Categorized AI Skills catalog (10 categories) covering educational materials, folder knowledge organization, SVG diagrams, and widgets (#67).

### Boards and Presentations
- Improved Boards formatting with full Markdown round-trip for text color, stroke width, rotation, bold, italic, and freehand stroke widths (#70).
- Improved Presentations with Mermaid diagrams on slides, two-column layouts (`:::`), ordered lists, and inline formatting (#71).

## 2.1.0 — 2026-12-23

Feature release for `<notes>` on macOS (Apple Silicon) and Windows (x64).

### Notes and Navigation
- Redesigned folder and note tree/overview interaction with cyclic move protection (#75).
- Explicit tag system for notes (frontmatter) and folders with overview tag filtering and automatic tag remapping on folder move (#74).
- Linked fragments: internal `[[note]]` links, live `![[note^id]]` embeds (paragraphs and tables), backlinks, and cycle detection (#52).
- Expanded offline Mermaid diagrams in notes (`flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `mindmap`), diagram titles, and malformed diagram isolation (#64).

### Theme and Updates
- Smooth light/dark theme transitions across the app and embedded widgets (#60).
- Built-in update checker in Settings → About via public GitHub Releases API with SemVer comparison and direct download links (#77).

## 2.0.1 — 2026-12-23

Bugfix and security maintenance release on top of 2.0.0.

### Fixes and security
- Native PDF export via Tauri `print_page` (`window.print()`) on macOS and Windows with improved print contrast (#76, #108).
- Hide service root folders (`виджеты`, `доски`, `презентации`, `расшифровки`, `шаблоны`, `разделы`) in the notes sidebar and guard against name collisions.
- Cross-platform hotkeys (#68) and smoother Windows animations (#69).
- Apple Calendar permission status and request flow in Settings (#63).
- Safe security audit fixes F-01..F-05 (#73).
- Hardened macOS DMG GitHub Actions runner (#62).

## 2.0.0 — 2026-12-11

Release for `<notes>` 2.0 on macOS (Apple Silicon) and Windows (x64) from one shared Rust + Tauri codebase. Plain Markdown files in a folder you own, git history, on-device speech recognition, boards, presentations, widgets, formulas, and PDF export.

### Notes and Markdown
- Graphical cell-by-cell table editing right inside notes (`+`/`−` row and column, `Enter` navigation) while keeping pure GFM Markdown on disk.
- Offline LaTeX math rendering (`$...$` and `$$...$$`) to native MathML across notes, boards, slides, and PDF export.
- Parametric documents (`params` blocks + `{{var}}` / `{{= expr}}` with `SUM`, `AVG`, `MIN`, `MAX`, `ROUND`, `ABS`, `IF`, `SQRT` and cycle detection, no `eval`).
- Interactive image comparison mode on hover over any note image (slider, opacity, side-by-side).
- Fixed note and folder header with full-height blur gradient fade while scrolling.
- Vector PDF export for notes and presentations via File menu, sidebar right-click, or `⌘⇧E` / `Ctrl+Shift+E`.

### Boards, Presentations, and Widgets
- Infinite Boards stored in `доски/*.md` with freehand markers, sticky notes, cards, connectors, color palette, comment pins, LaTeX math, widgets, and pages.
- 16:9 Presentations stored in `презентации/*.md` with wireframe layout templates, GFM tables, static HTML widgets, widget library picker, and PDF export.
- Local HTML Widgets library (`виджеты/*.md`) with offline CSP sandbox, built-in `<notes>` design tokens & `.n-*` UI classes, light/dark theme adaptation, and 4 MCP tools (`list_widgets`, `read_widget`, `create_widget`, `insert_widget`).

### Performance, Launch, and Installers
- 52% smaller initial JS bundle (`main.js` 238 KB → 114 KB) via lazy-loaded sections and parallel IPC startup.
- Eliminated WebGL glass context churn on sheet controls and CPU blur in loops: 60 fps search (`⌘K`), section transitions, and full launch animation.
- Rust release profile with thin LTO (`notes.app` reduced from 55 MiB to 50 MiB).
- Branded macOS `.dmg` (matching native `<notes>` artwork) and branded Russian/English Windows NSIS `.exe` installer.
- Native Retina `@2x` template `<n>` menu bar icon on macOS.

### Permissions and dictation
- Show Apple Calendar permission state in Settings and provide the system prompt or a direct route to System Settings after an earlier denial.
- Show microphone permission state on macOS and the Windows privacy settings route; surface recording failures in the app.

### Downloads
- Apple Silicon macOS: `.dmg`.
- Windows x64: `.exe`.

## 1.1.4-beta — 2026-11-25

Tauri beta for macOS and Windows with shared Edinstvo Glass materials.

### Settings and models
- Settings open immediately while platform checks load independently, with timeout and retry.
- Installed dictation models are selected only when their files are present.
- Git, credential storage and biometric availability checks run outside the UI thread.

### Interface and onboarding
- Shared glass materials track moving controls and use the page background for sheets.
- Fix header sizing, tooltips near window edges, folder button size and onboarding transitions.
- Improve the GitHub sign-in card in dark mode and clarify CSV import.

### Windows and macOS
- Use the app header for window dragging on Windows and add branded NSIS installer artwork.
- Include macOS Touch ID, Apple Calendar and the menu bar panel in the shared Tauri app.
- Keep the password safe local and outside the notes repository on both platforms.

### Downloads
- Apple Silicon macOS: `.dmg`.
- Windows x64: `.exe`.
- These are beta builds: macOS is ad-hoc signed without notarization; Windows is unsigned.
- Physical Windows Hello and running the Windows installer remain manual checks.

## 1.0.0 — 2026-11-01

First release. A notes app for macOS 27+: plain Markdown files in a folder, history in git,
everything on your Mac.

### Notes
- Markdown notes in an ordinary folder that opens in any other editor.
- Tabs for open notes, folders, drag and drop, pin, duplicate, move, move to Trash.
- Templates and a daily note.
- ⌘Z for trash, move, duplicate, paste, new notes and task check-off.

### Sync
- The folder is a git repo: hourly commits, so any edit can be undone.
- Optional GitHub sign-in with a device code, no password: history goes to a private repo.
- Pulls changes from another Mac without losing text. On a conflict both versions are kept.

### Search
- One search (⌘K) for notes, tasks, events, videos and words in transcripts.
- Optional semantic search with the built-in Apple model.

### Dictation
- Hold a hotkey, talk, release: the text is on the clipboard.
- Optional paste into the focused text field.
- On-device speech recognition: GigaAM (Russian, with punctuation) or Whisper (99 languages).
  Models are downloaded on demand.
- An animated glass orb that reacts to your voice.

### Tasks and calendar
- `- [ ] task 📅 date` lines in notes become tasks. Dated tasks go to Apple Calendar.
- Day, week and month views: drag to create, move and resize, calendar colors, now line.
- Create, rename, recolor and delete calendars.

### Video and audio
- Drop a video or audio file to transcribe it on this Mac.
- Speakers: who says what, with renaming.
- Save a transcript as a note. Export to .srt. Folders for transcripts.

### Apple Intelligence (optional)
- Note summaries.
- Tasks from a transcript, sent to the calendar.

### Privacy and look
- PIN code and Touch ID. Tokens and PIN live in the Keychain.
- No servers or accounts of our own. The network is used only for GitHub and model downloads.
- Light and dark theme, app icon follows the theme.
- English, Russian and Serbian (Latin).
