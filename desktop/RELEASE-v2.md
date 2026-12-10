**Platform**
* macOS and Windows now share the Tauri 2 application codebase and the Edinstvo Glass interface.

**Notes**
* Added Markdown formatting, tables, Mermaid, HTML widgets, inline LaTeX and parametric documents with safe formula parsing.
* Added Boards and Slides: Boards support sticky notes, shapes, formulas, widgets and connections; Slides support Markdown, tables, HTML widgets and layout templates.
* Added a local widget library, image comparison modes and PDF export for notes and presentations.
* Press ⌘Z to undo note edits, file actions and task check-offs.

**Sync**
* Vault history now includes version browsing, file-level revert, full-vault restore and a graph view.
* GitHub sync uses device-code sign-in and keeps the GitHub token in platform secure storage.
* Conflicts preserve both versions as separate files instead of overwriting one side.

**Search**
* ⌘K searches notes, tasks, calendar events, videos and transcript text in one list.
* Semantic search is available with multilingual-e5-small.

**Dictation**
* Hold ⌥Space on macOS or Ctrl+Alt+Space on Windows to dictate, then release.
* GigaAM v3 handles Russian with punctuation; Whisper handles 99 languages.
* Dictated text can be copied to the clipboard or pasted into the focused field.

**Tasks and calendar**
* Markdown task lines with dates and times become calendar tasks.
* Apple Calendar integration supports events, calendars and task synchronization through EventKit.
* Day, week and month views support drag, move and resize actions.
* Export tasks to `.ics` for macOS and Windows calendar applications.

**Video and audio**
* Transcribe local video and audio with GigaAM or Whisper.
* Rename speakers, save transcripts as Markdown notes and export them to `.srt`.
* Video decoding now correctly selects the audio track.

**Apple Intelligence**
* Optional Apple Foundation Models summarize notes and extract tasks from transcripts on-device.

**Privacy and look**
* Password, 2FA and secret storage stays outside the notes repository.
* PIN, Touch ID or Windows Hello unlock the password safe; credentials stay in Keychain or the platform credential store.
* MCP exposes notes and actions to Claude Code, Codex and Cursor with read-only or write policies.
* Added local HTML widget sandboxes, native window controls and consistent macOS and Windows interface layouts.

**Fixes**
* Closed path traversal, MCP policy bypass and GitHub token exposure issues.
* Fixed calendar dragging, theme transitions, glass rendering, window closing and startup performance.
* Added native macOS and Windows UI tours and platform-specific regression checks.

**Install**
1. Download `notes.dmg` below, open it and drag `<notes>` into Applications.
2. This build is signed for development and not notarized yet. On first launch macOS will block it: open System Settings → Privacy & Security, scroll down and click Open Anyway.

Requires macOS 27 or later.
