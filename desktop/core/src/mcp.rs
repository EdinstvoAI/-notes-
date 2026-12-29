//! Локальный MCP-сервер — порт `MCPServer.swift` (03.11.2026): нейронка (Claude, Codex, Cursor) работает
//! с хранилищем по stdio, JSON-RPC построчно, без сети. Пишет только новое — заметку или строку задачи;
//! чужой текст не переписывает. Коммит делает приложение, как после любой правки снаружи.

use crate::names::compare_key;
use crate::Vault;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::io::{BufRead, Write};
use std::path::Path;

pub const MAX_READ: usize = 200_000;
const VERSION: &str = "2025-06-18";
const WRITE_TOOLS: [&str; 9] = [
    "create_note",
    "edit_note",
    "rename_note",
    "add_task",
    "update_task",
    "delete_task",
    "create_widget",
    "insert_widget",
    "update_widget_instance",
];

/// Стабильный FNV-1a 64-bit хэш содержимого заметки для обнаружения конфликтов редактирования (#65).
pub fn content_version(text: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in text.as_bytes() {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

pub struct Server<'a> {
    pub vault: &'a Vault,
    /// «Только чтение» в разделе MCP: инструменты записи не видны и не работают.
    pub allow_writes: bool,
    /// Папки верхнего уровня, закрытые для нейронок: их не видно ни в поиске, ни в списке, ни по пути.
    pub hidden: HashSet<String>,
    /// Журнал: инструмент, путь или запрос, длина ответа — без текста заметок.
    pub log: Option<Box<dyn Fn(&str, &str, usize) + 'a>>,
}

impl Server<'_> {
    /// Читает запросы до конца ввода: нейронка закрыла канал — выходим.
    pub fn run(&self, input: impl BufRead, mut output: impl Write) {
        for line in input.lines().map_while(Result::ok) {
            if line.trim().is_empty() {
                continue;
            }
            if let Some(reply) = self.handle(&line) {
                let _ = writeln!(output, "{reply}");
                let _ = output.flush();
            }
        }
    }

    /// Одна строка запроса → одна строка ответа; None — уведомление.
    pub fn handle(&self, line: &str) -> Option<String> {
        let Ok(request) = serde_json::from_str::<Value>(line) else {
            return Some(json!({"jsonrpc": "2.0", "id": null, "error": {"code": -32700, "message": "parse error"}}).to_string());
        };
        let id = request.get("id")?.clone();
        let params = request.get("params").cloned().unwrap_or(json!({}));
        let mut reply = json!({"jsonrpc": "2.0", "id": id});
        match request["method"].as_str().unwrap_or("") {
            "initialize" => reply["result"] = json!({
                "protocolVersion": params["protocolVersion"].as_str().unwrap_or(VERSION),
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "notes", "version": "1.0.0"},
                "instructions": "Markdown-заметки пользователя. Пути — от корня хранилища, с .md.",
            }),
            "ping" => reply["result"] = json!({}),
            "tools/list" => reply["result"] = json!({"tools": tools().into_iter()
                .filter(|t| self.allow_writes || !WRITE_TOOLS.contains(&t["name"].as_str().unwrap_or(""))).collect::<Vec<_>>()}),
            "tools/call" => {
                let name = params["name"].as_str().unwrap_or("");
                let args = &params["arguments"];
                let target = ["path", "note", "query", "title", "folder"].iter()
                    .find_map(|k| args[k].as_str()).unwrap_or("");
                let (text, error) = match self.call(name, args) {
                    Ok(t) => (t, false),
                    Err(e) => (e, true),
                };
                if let Some(log) = &self.log {
                    log(name, target, if error { 0 } else { text.chars().count() });
                }
                reply["result"] = json!({"content": [{"type": "text", "text": text}]});
                if error {
                    reply["result"]["isError"] = json!(true);
                }
            }
            other => reply["error"] = json!({"code": -32601, "message": format!("unknown method {other}")}),
        }
        Some(reply.to_string())
    }

    fn call(&self, name: &str, args: &Value) -> Result<String, String> {
        if WRITE_TOOLS.contains(&name) && !self.allow_writes {
            return Err("запись выключена: включено «только чтение»".into());
        }
        let s = |k: &str| args[k].as_str().unwrap_or("").to_string();
        let need = |k: &str| -> Result<String, String> {
            let v = s(k);
            if v.trim().is_empty() { Err(format!("нужен параметр {k}")) } else { Ok(v) }
        };
        match name {
            "search_notes" => {
                let limit = args["limit"].as_u64().unwrap_or(20) as usize;
                let hits: Vec<_> = self.vault.search(&need("query")?, 200).into_iter()
                    .filter(|h| self.inside(&h.note.path)).take(limit).collect();
                Ok(if hits.is_empty() { "ничего не нашлось".into() }
                   else { hits.iter().map(|h| format!("{} — {}", h.note.path, h.snippet)).collect::<Vec<_>>().join("\n") })
            }
            "list_notes" => {
                let folder = self.check(&s("folder"), true)?;
                let mut notes = vec![];
                collect(&self.vault.tree(), &mut notes);
                let prefix = if folder.is_empty() { String::new() } else { format!("{folder}/") };
                let mut notes: Vec<_> = notes.into_iter().filter(|n| n.path.starts_with(&prefix) && self.inside(&n.path)).collect();
                notes.sort_by(|a, b| b.modified.cmp(&a.modified));
                Ok(if notes.is_empty() { "заметок нет".into() } else { notes.iter().map(|n| n.path.clone()).collect::<Vec<_>>().join("\n") })
            }
            "read_note" => {
                let path = self.check(&need("path")?, false)?;
                let text = self.vault.read(&path).map_err(|e| e.to_string())?;
                Ok(if text.chars().count() > MAX_READ { text.chars().take(MAX_READ).collect::<String>() + "\n…(обрезано)" } else { text })
            }
            "note_version" => {
                let path = self.check(&need("path")?, false)?;
                let text = self.vault.read(&path).map_err(|e| e.to_string())?;
                let ver = content_version(&text);
                let widgets = extract_widget_blocks(&text);
                Ok(json!({
                    "path": path,
                    "version": ver,
                    "bytes": text.len(),
                    "widgets": widgets,
                }).to_string())
            }
            "create_note" => {
                let title = need("title")?.trim().replace(['/', '\\'], "-");
                if title.is_empty() || title.starts_with('.') {
                    return Err("некорректное название заметки (скрытые файлы запрещены)".into());
                }
                let folder = self.check(&s("folder"), true)?;
                std::fs::create_dir_all(self.vault.resolve(&folder).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
                // Папки уже на диске: ссылку могли подменить между проверкой и созданием — проверяем снова.
                let folder = self.check(&folder, true)?;
                // «план 2» и т. д.: существующую заметку не перезаписываем никогда.
                let note = self.vault.create_note(&folder, &title).map_err(|e| e.to_string())?;
                let note = self.check(&note, false)?;
                let text = s("text");
                self.vault.write(&note, &text).map_err(|e| e.to_string())?;
                Ok(format!("создана {note} (version: {})", content_version(&text)))
            }
            "edit_note" => {
                let path = self.check(&need("path")?, false)?;
                let current = self.vault.read(&path).map_err(|e| e.to_string())?;
                let cur_ver = content_version(&current);
                let expected = s("expected_version");
                if !expected.trim().is_empty() && expected.trim() != cur_ver {
                    return Err(format!("конфликт версий: ожидалась {expected}, актуальная {cur_ver}. Прочитайте заметку заново."));
                }
                let mode = s("mode");
                let mode = if mode.trim().is_empty() { "replace_text" } else { mode.trim() };
                let updated = match mode {
                    "overwrite" => s("text"),
                    "append" => {
                        let add = need("text")?;
                        if current.trim_end().is_empty() { add } else { format!("{}\n\n{add}", current.trim_end()) }
                    }
                    "prepend" => {
                        let add = need("text")?;
                        if current.trim_start().is_empty() { add } else { format!("{add}\n\n{}", current.trim_start()) }
                    }
                    "replace_text" => {
                        let find = need("find")?;
                        let replace = s("replace");
                        let count = current.matches(&find).count();
                        if count == 0 {
                            return Err("фрагмент find не найден в заметке".into());
                        }
                        if count > 1 && args["replace_all"].as_bool() != Some(true) {
                            return Err(format!("фрагмент find встретился {count} раз; уточните контекст или передайте replace_all: true"));
                        }
                        if args["replace_all"].as_bool() == Some(true) {
                            current.replace(&find, &replace)
                        } else {
                            current.replacen(&find, &replace, 1)
                        }
                    }
                    other => return Err(format!("неизвестный режим mode: {other} (поддерживаются replace_text, append, prepend, overwrite)")),
                };
                self.vault.write(&path, &updated).map_err(|e| e.to_string())?;
                Ok(format!("обновлена {path} (version: {})", content_version(&updated)))
            }
            "rename_note" => {
                let path = self.check(&need("path")?, false)?;
                // Убеждаемся, что заметка существует.
                let _ = self.vault.read(&path).map_err(|e| e.to_string())?;
                let title = s("title");
                let clean_title = if !title.trim().is_empty() {
                    let t = title.trim().replace(['/', '\\'], "-");
                    if t.starts_with('.') {
                        return Err("некорректное название заметки (скрытые файлы запрещены)".into());
                    }
                    Some(t)
                } else {
                    None
                };
                // Валидируем целевую папку ДО любых изменений на диске.
                let folder = s("folder");
                let move_requested = !folder.trim().is_empty() || args.get("folder").and_then(|v| v.as_str()) == Some("");
                let checked_folder = if move_requested { Some(self.check(&folder, true)?) } else { None };
                let mut current_path = path;
                if let Some(t) = clean_title {
                    current_path = self.vault.rename(&current_path, &t).map_err(|e| e.to_string())?;
                }
                if let Some(target_folder) = checked_folder {
                    if !target_folder.is_empty() {
                        std::fs::create_dir_all(self.vault.resolve(&target_folder).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
                    }
                    let target_folder = self.check(&target_folder, true)?;
                    if let Some(moved) = self.vault.move_into(&current_path, &target_folder).map_err(|e| e.to_string())? {
                        current_path = moved;
                    }
                }
                let new_text = self.vault.read(&current_path).unwrap_or_default();
                Ok(format!("переименована в {current_path} (version: {})", content_version(&new_text)))
            }
            "list_tasks" => {
                let all = args["include_done"].as_bool() == Some(true);
                let tasks: Vec<_> = self.vault.tasks().into_iter().filter(|(p, t)| (all || !t.done) && self.inside(p)).collect();
                Ok(if tasks.is_empty() { "задач нет".into() } else {
                    tasks.iter().map(|(p, t)| {
                        let due = t.date.as_ref().map(|d| format!(" 📅 {d}{}", t.time.as_ref().map(|x| format!(" {x}")).unwrap_or_default())).unwrap_or_default();
                        format!("{} {}{due} — {p}", if t.done { "[x]" } else { "[ ]" }, t.title)
                    }).collect::<Vec<_>>().join("\n")
                })
            }
            "add_task" => {
                let title = need("title")?;
                let note = self.check(&need("note")?, false)?;
                let due = s("due");
                let (date, time) = match parse_due(due.trim()) {
                    Some(d) => d,
                    None if due.trim().is_empty() => (None, None),
                    None => return Err("due: ГГГГ-ММ-ДД или ГГГГ-ММ-ДД ЧЧ:ММ".into()),
                };
                if let Some(dir) = self.vault.resolve(&note).map_err(|e| e.to_string())?.parent() {
                    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
                }
                let note = self.check(&note, false)?;
                self.vault.append_task(&note, &title, date.as_deref(), time.as_deref(), None).map_err(|e| e.to_string())?;
                Ok(format!("задача добавлена в {note}"))
            }
            "update_task" => {
                let note = self.check(&need("note")?, false)?;
                let match_title = need("title")?;
                let found = self.vault.tasks().into_iter()
                    .find(|(p, t)| (p == &note || p.eq_ignore_ascii_case(&note)) && t.title == match_title)
                    .ok_or_else(|| format!("задача «{match_title}» не найдена в {note}"))?;
                let (actual_note, mut task) = found;
                if let Some(done) = args["done"].as_bool() {
                    self.vault.set_done(&actual_note, task.line, &task.raw, done).map_err(|e| e.to_string())?;
                    // Обновляем raw после изменения чекбокса для последующих операций.
                    if let Some((_, next)) = self.vault.tasks().into_iter().find(|(p, t)| p == &actual_note && t.line == task.line) {
                        task = next;
                    }
                }
                let due = s("due");
                if !due.trim().is_empty() {
                    let (date, time) = parse_due(due.trim())
                        .ok_or_else(|| "due: ГГГГ-ММ-ДД или ГГГГ-ММ-ДД ЧЧ:ММ".to_string())?;
                    self.vault.set_due(&actual_note, task.line, &task.raw, date.as_deref(), time.as_deref(), task.minutes).map_err(|e| e.to_string())?;
                    if let Some((_, next)) = self.vault.tasks().into_iter().find(|(p, t)| p == &actual_note && t.line == task.line) {
                        task = next;
                    }
                }
                let new_title = s("new_title");
                if !new_title.trim().is_empty() {
                    self.vault.set_task_title(&actual_note, task.line, &task.raw, new_title.trim()).map_err(|e| e.to_string())?;
                }
                Ok(format!("задача обновлена в {actual_note}"))
            }
            "delete_task" => {
                if args["confirm"].as_bool() != Some(true) {
                    return Err("для удаления задачи требуется явное подтверждение: confirm: true".into());
                }
                let note = self.check(&need("note")?, false)?;
                let match_title = need("title")?;
                let (actual_note, task) = self.vault.tasks().into_iter()
                    .find(|(p, t)| (p == &note || p.eq_ignore_ascii_case(&note)) && t.title == match_title)
                    .ok_or_else(|| format!("задача «{match_title}» не найдена в {note}"))?;
                self.vault.delete_task(&actual_note, task.line, &task.raw).map_err(|e| e.to_string())?;
                Ok(format!("задача «{match_title}» удалена из {actual_note}"))
            }
            "list_widgets" => {
                let dir = self.check("виджеты", true)?;
                let mut notes = vec![];
                collect(&self.vault.tree(), &mut notes);
                let prefix = format!("{dir}/");
                let list: Vec<_> = notes.into_iter().filter(|n| n.path.starts_with(&prefix) && self.inside(&n.path)).collect();
                Ok(if list.is_empty() { "виджетов нет".into() }
                   else { list.iter().map(|n| n.title.clone()).collect::<Vec<_>>().join("\n") })
            }
            "read_widget" => {
                let raw_name = need("name")?.replace(['/', '\\'], "-");
                let path = self.check(&format!("виджеты/{raw_name}.md"), false)?;
                self.vault.read(&path).map_err(|e| e.to_string())
            }
            "create_widget" => {
                let raw_name = need("name")?.replace(['/', '\\'], "-");
                let code = need("html")?;
                let desc = s("description");
                let net = args["network"].as_bool() == Some(true);
                let dir = self.check("виджеты", true)?;
                std::fs::create_dir_all(self.vault.resolve(&dir).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
                let path = self.check(&format!("{dir}/{raw_name}.md"), false)?;
                let content = format!(
                    "# {raw_name}\n\nversion: 1.0\nnetwork: {}\n{}\n```html\n{}\n```\n",
                    if net { "true" } else { "false" },
                    if desc.trim().is_empty() { String::new() } else { format!("description: {}\n", desc.trim()) },
                    code.trim()
                );
                self.vault.write(&path, &content).map_err(|e| e.to_string())?;
                Ok(format!("виджет сохранён: {path}"))
            }
            "insert_widget" => {
                let raw_name = need("name")?.replace(['/', '\\'], "-");
                let note = self.check(&need("note")?, false)?;
                let state = s("state");
                let state_json = if state.trim().is_empty() { "{}".to_string() } else { state.trim().to_string() };
                let existing = match self.vault.read(&note) {
                    Ok(t) => t,
                    Err(crate::vault::VaultError::NotFound) => String::new(),
                    Err(crate::vault::VaultError::Io(ref e)) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
                    Err(e) => return Err(e.to_string()),
                };
                let mut lines = vec![format!("id: {raw_name}")];
                if let Some(w) = args["width"].as_u64() { lines.push(format!("width: {}", w.clamp(240, 824))); }
                if let Some(h) = args["height"].as_u64() { lines.push(format!("height: {}", h.clamp(80, 720))); }
                lines.push(format!("state: {state_json}"));
                let block = format!("\n\n```widget\n{}\n```\n", lines.join("\n"));
                let updated = format!("{}{block}", existing.trim_end());
                self.vault.write(&note, &updated).map_err(|e| e.to_string())?;
                Ok(format!("виджет «{raw_name}» вставлен в {note}"))
            }
            "update_widget_instance" => {
                let raw_name = need("name")?.replace(['/', '\\'], "-");
                let note = self.check(&need("note")?, false)?;
                let current = self.vault.read(&note).map_err(|e| e.to_string())?;
                let cur_ver = content_version(&current);
                let expected = s("expected_version");
                if !expected.trim().is_empty() && expected.trim() != cur_ver {
                    return Err(format!("конфликт версий: ожидалась {expected}, актуальная {cur_ver}"));
                }
                let width = args["width"].as_u64().map(|w| w.clamp(240, 824));
                let height = args["height"].as_u64().map(|h| h.clamp(80, 720));
                let state = args.get("state").and_then(|v| v.as_str()).map(|x| x.trim().to_string()).filter(|x| !x.is_empty());
                let updated = patch_widget_block(&current, &raw_name, width, height, state.as_deref())
                    .ok_or_else(|| format!("блок виджета «{raw_name}» не найден в {note}"))?;
                self.vault.write(&note, &updated).map_err(|e| e.to_string())?;
                Ok(format!("виджет «{raw_name}» обновлён в {note} (version: {})", content_version(&updated)))
            }
            _ => Err(format!("нет инструмента {name}")),
        }
    }

    /// Путь от корня. Наружу нельзя (`..`, абсолютный, ссылка наружу — и для папок, которых ещё нет),
    /// скрытые и закрытые папки — тоже; файл — только `.md`. Правила видимости проверяем и по
    /// запрошенному пути, и по настоящему: ссылка `public → private` или `PRIVATE` на томе без учёта
    /// регистра закрытую папку не открывают (#26, #27). Возвращает чистый путь через `/`.
    pub fn check(&self, path: &str, directory: bool) -> Result<String, String> {
        let clean = path.replace('\\', "/").trim_matches(|c| c == '/' || c == ' ').to_string();
        if Path::new(&clean).is_absolute() || clean.contains(':') {
            return Err(format!("путь вне хранилища: {path}"));
        }
        let real = self.vault.real_relative(&clean).map_err(|_| format!("путь вне хранилища: {path}"))?;
        for p in [clean.as_str(), real.as_str()] {
            if p.split('/').any(|c| c.starts_with('.')) {
                return Err(format!("скрытый путь: {path}"));
            }
            let first = compare_key(p.split('/').next().unwrap_or(""));
            if (p.contains('/') || directory) && self.hidden.iter().any(|h| compare_key(h) == first) {
                return Err(format!("папка закрыта для нейронок: {}", p.split('/').next().unwrap_or("")));
            }
            if !directory && !p.to_lowercase().ends_with(".md") {
                return Err(format!("нужен путь к .md: {path}"));
            }
        }
        Ok(clean)
    }

    fn inside(&self, path: &str) -> bool {
        self.check(path, false).is_ok()
    }
}

fn collect(f: &crate::vault::Folder, out: &mut Vec<crate::vault::Note>) {
    out.extend(f.notes.iter().cloned());
    for sub in &f.folders {
        collect(sub, out);
    }
}

fn parse_due(text: &str) -> Option<(Option<String>, Option<String>)> {
    let ok_date = |d: &str| d.len() == 10 && d.as_bytes()[4] == b'-' && d.as_bytes()[7] == b'-' && d.chars().filter(|c| c.is_ascii_digit()).count() == 8;
    let ok_time = |t: &str| t.len() == 5 && t.as_bytes()[2] == b':' && t.chars().filter(|c| c.is_ascii_digit()).count() == 4;
    match text.split_once(' ') {
        Some((d, t)) if ok_date(d) && ok_time(t) => Some((Some(d.into()), Some(t.into()))),
        None if ok_date(text) => Some((Some(text.into()), None)),
        _ => None,
    }
}

fn extract_widget_blocks(markdown: &str) -> Vec<Value> {
    let mut out = Vec::new();
    let mut in_widget = false;
    let mut cur_id = String::new();
    let mut cur_w: Option<u64> = None;
    let mut cur_h: Option<u64> = None;
    for line in markdown.lines() {
        let trimmed = line.trim();
        if !in_widget {
            if trimmed.eq_ignore_ascii_case("```widget") {
                in_widget = true;
                cur_id.clear();
                cur_w = None;
                cur_h = None;
            }
            continue;
        }
        if trimmed == "```" {
            out.push(json!({ "id": cur_id, "width": cur_w, "height": cur_h }));
            in_widget = false;
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("id:") { cur_id = rest.trim().to_string(); }
        else if let Some(rest) = trimmed.strip_prefix("width:") { cur_w = rest.trim().parse().ok(); }
        else if let Some(rest) = trimmed.strip_prefix("height:") { cur_h = rest.trim().parse().ok(); }
    }
    out
}

fn patch_widget_block(
    markdown: &str,
    target_id: &str,
    width: Option<u64>,
    height: Option<u64>,
    state: Option<&str>,
) -> Option<String> {
    let lines: Vec<&str> = markdown.lines().collect();
    let mut out: Vec<String> = Vec::with_capacity(lines.len());
    let mut i = 0;
    let mut patched = false;
    while i < lines.len() {
        if !patched && lines[i].trim().eq_ignore_ascii_case("```widget") {
            let start = i;
            i += 1;
            let mut body: Vec<String> = Vec::new();
            while i < lines.len() && lines[i].trim() != "```" {
                body.push(lines[i].to_string());
                i += 1;
            }
            let has_close = i < lines.len();
            let block_id = body.iter().find_map(|l| l.trim().strip_prefix("id:").map(|x| x.trim().to_string())).unwrap_or_default();
            if compare_key(&block_id) == compare_key(target_id) {
                patched = true;
                let mut next_body: Vec<String> = body.into_iter().filter(|l| {
                    let t = l.trim();
                    if width.is_some() && t.starts_with("width:") { return false; }
                    if height.is_some() && t.starts_with("height:") { return false; }
                    if state.is_some() && t.starts_with("state:") { return false; }
                    true
                }).collect();
                if let Some(w) = width { next_body.push(format!("width: {w}")); }
                if let Some(h) = height { next_body.push(format!("height: {h}")); }
                if let Some(st) = state { next_body.push(format!("state: {st}")); }
                out.push(lines[start].to_string());
                out.extend(next_body);
                if has_close { out.push("```".to_string()); i += 1; }
            } else {
                out.push(lines[start].to_string());
                out.extend(body);
                if has_close { out.push("```".to_string()); i += 1; }
            }
            continue;
        }
        out.push(lines[i].to_string());
        i += 1;
    }
    if patched {
        let mut joined = out.join("\n");
        if markdown.ends_with('\n') { joined.push('\n'); }
        Some(joined)
    } else {
        None
    }
}

fn tool(name: &str, about: &str, props: &[(&str, &str)], required: &[&str], flags: &[(&str, &str)]) -> Value {
    let mut p = serde_json::Map::new();
    for (k, d) in props { p.insert((*k).into(), json!({"type": "string", "description": d})); }
    for (k, d) in flags { p.insert((*k).into(), json!({"type": "boolean", "description": d})); }
    json!({"name": name, "description": about, "inputSchema": {"type": "object", "properties": p, "required": required}})
}

pub fn tools() -> Vec<Value> {
    vec![
        tool("search_notes", "Найти заметки по словам: все слова должны встретиться. Ответ — путь и отрывок.", &[("query", "слова для поиска")], &["query"], &[]),
        tool("list_notes", "Список заметок, свежие сверху.", &[("folder", "папка от корня; пусто — всё хранилище")], &[], &[]),
        tool("read_note", "Текст заметки целиком (Markdown).", &[("path", "путь к .md от корня")], &["path"], &[]),
        tool("note_version", "Получить актуальную хэш-версию заметки и список её встроенных виджетов перед редактированием.", &[("path", "путь к .md от корня")], &["path"], &[]),
        tool("create_note", "Создать новую заметку. Существующую не перезаписывает — добавит номер к названию.",
             &[("title", "название, оно же имя файла"), ("text", "Markdown"), ("folder", "папка от корня; пусто — корень")], &["title"], &[]),
        tool("edit_note", "Редактировать существующую заметку: replace_text (точечная замена find → replace), append, prepend или overwrite. Передайте expected_version из note_version для защиты от конфликтов.",
             &[("path", "путь к .md от корня"), ("mode", "replace_text | append | prepend | overwrite"), ("find", "искомый фрагмент для replace_text"), ("replace", "новый фрагмент для replace_text"), ("text", "текст для append/prepend/overwrite"), ("expected_version", "ожидаемая версия из note_version")], &["path"], &[("replace_all", "заменить все вхождения в режиме replace_text")]),
        tool("rename_note", "Переименовать заметку и/или переместить её в другую разрешённую папку.",
             &[("path", "текущий путь к .md от корня"), ("title", "новое название без .md"), ("folder", "новая папка от корня (опционально)")], &["path"], &[]),
        tool("list_tasks", "Задачи из всех заметок (строки «- [ ]»).", &[], &[], &[("include_done", "показать и выполненные")]),
        tool("add_task", "Дописать задачу в конец заметки; заметки нет — создаст.",
             &[("title", "текст задачи"), ("note", "путь к .md от корня"), ("due", "ГГГГ-ММ-ДД или ГГГГ-ММ-ДД ЧЧ:ММ")], &["title", "note"], &[]),
        tool("update_task", "Обновить существующую задачу в заметке: статус done, срок due и/или название new_title.",
             &[("note", "путь к .md от корня"), ("title", "текущий текст задачи"), ("new_title", "новый текст задачи"), ("due", "ГГГГ-ММ-ДД или ГГГГ-ММ-ДД ЧЧ:ММ")], &["note", "title"], &[("done", "выполнена ли задача")]),
        tool("delete_task", "Удалить задачу из заметки (требует confirm: true).",
             &[("note", "путь к .md от корня"), ("title", "текст задачи")], &["note", "title"], &[("confirm", "явное подтверждение удаления (true)")]),
        tool("list_widgets", "Список сохранённых HTML-виджетов в библиотеке «виджеты/».", &[], &[], &[]),
        tool("read_widget", "Прочитать код и метаданные HTML-виджета из «виджеты/».", &[("name", "имя виджета без .md")], &["name"], &[]),
        tool("create_widget", "Создать или обновить локальный HTML-виджет в «виджеты/<name>.md» в фирменной дизайн-системе <notes>. Обязательно: 1) адаптивная вёрстка (flex/grid, без жёсткой ширины); 2) встроенные классы <notes> (.n-card, .n-row, .n-title, .n-sub, .n-muted, .n-stat, .n-input, .n-pill, .n-pill.primary, .n-badge) и CSS-переменные светлой/тёмной темы (--ink, --muted, --bg, --surface, --surface-2, --line, --edge, --accent: #e54d33, --accent-soft), не хардкодь цвета; 3) состояние храни через window.notesWidget.state / window.notesWidget.setState(obj). Сеть по умолчанию выключена.",
             &[("name", "имя виджета"), ("html", "адаптивный HTML/CSS/JS в стиле <notes> с классами .n-* и CSS-переменными темы"), ("description", "краткое описание")], &["name", "html"], &[("network", "разрешить сеть в CSP")]),
        tool("insert_widget", "Вставить экземпляр виджета блоком ```widget в конец заметки.",
             &[("name", "имя виджета"), ("note", "путь к .md от корня"), ("state", "начальный JSON состояния экземпляра")], &["name", "note"], &[]),
        tool("update_widget_instance", "Точечно обновить размеры (width, height) и/или state встроенного виджета в заметке без изменения соседних блоков.",
             &[("name", "имя виджета"), ("note", "путь к .md от корня"), ("state", "новый JSON состояния"), ("expected_version", "ожидаемая версия из note_version")], &["name", "note"], &[]),
    ]
}
