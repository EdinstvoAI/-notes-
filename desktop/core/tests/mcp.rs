// По образцу NotesCore/Tests/NotesCoreTests/MCPServerTests.swift.
use notes_core::mcp::Server;
use notes_core::Vault;
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::HashSet;
use std::fs;

fn vault() -> (tempfile::TempDir, Vault) {
    let d = tempfile::tempdir().unwrap();
    fs::create_dir_all(d.path().join("проекты")).unwrap();
    fs::write(d.path().join("проекты/план.md"), "# План\nкупить хлеб").unwrap();
    let v = Vault::open(d.path()).unwrap();
    (d, v)
}
fn server(v: &Vault) -> Server<'_> { Server { vault: v, allow_writes: true, hidden: HashSet::new(), log: None } }
fn call(s: &Server, name: &str, args: Value) -> (String, bool) {
    let r: Value = serde_json::from_str(&s.handle(&json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":name,"arguments":args}}).to_string()).unwrap()).unwrap();
    (r["result"]["content"][0]["text"].as_str().unwrap().to_string(), r["result"]["isError"] == json!(true))
}

#[test]
fn handshake() {
    let (_d, v) = vault();
    let s = server(&v);
    assert!(s.handle(r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}"#).unwrap().contains("serverInfo"));
    assert!(s.handle(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#).is_none());
    assert!(s.handle(r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#).unwrap().contains("search_notes"));
}

#[test]
fn tools() {
    let (d, v) = vault();
    let s = server(&v);
    assert!(call(&s, "search_notes", json!({"query":"хлеб"})).0.contains("проекты/план.md"));
    assert_eq!(call(&s, "read_note", json!({"path":"проекты/план.md"})).0, "# План\nкупить хлеб");
    assert!(call(&s, "create_note", json!({"title":"план","folder":"проекты","text":"новое"})).0.contains("план 2.md"));
    assert_eq!(fs::read_to_string(d.path().join("проекты/план.md")).unwrap(), "# План\nкупить хлеб");
    call(&s, "add_task", json!({"title":"позвонить","note":"проекты/план.md","due":"2026-11-04 15:00"}));
    assert!(call(&s, "list_tasks", json!({})).0.contains("[ ] позвонить 📅 2026-11-04 15:00"));
}

#[test]
fn sandbox() {
    let (_d, v) = vault();
    let s = server(&v);
    for p in ["../секрет.md", ".git/config.md", ".safe/safe.md", "проекты/план.txt", "C:/Windows/x.md", "проекты\\..\\..\\x.md"] {
        assert!(call(&s, "read_note", json!({"path": p})).1, "{p}");
    }
}

#[cfg(unix)]
#[test]
fn symlink_outside_not_read() {
    let (d, v) = vault();
    let out = tempfile::tempdir().unwrap();
    fs::write(out.path().join("s.md"), "секрет").unwrap();
    std::os::unix::fs::symlink(out.path().join("s.md"), d.path().join("ссылка.md")).unwrap();
    let s = server(&v);
    assert!(call(&s, "read_note", json!({"path":"ссылка.md"})).1);
    assert!(!call(&s, "search_notes", json!({"query":"секрет"})).0.contains("секрет"));
}

#[test]
fn read_only_and_log_without_text() {
    let (d, v) = vault();
    let lines = RefCell::new(Vec::<String>::new());
    let s = Server { vault: &v, allow_writes: false, hidden: HashSet::new(), log: Some(Box::new(|t, p, _| lines.borrow_mut().push(format!("{t} {p}")))) };
    assert!(!s.handle(r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#).unwrap().contains("create_note"));
    assert!(call(&s, "create_note", json!({"title":"x","text":"тайна"})).1);
    assert!(!d.path().join("x.md").exists());
    call(&s, "read_note", json!({"path":"проекты/план.md"}));
    assert_eq!(lines.borrow().last().unwrap(), "read_note проекты/план.md");
    assert!(!lines.borrow().join("").contains("тайна"));
}

#[test]
fn hidden_folder() {
    let (_d, v) = vault();
    let s = Server { vault: &v, allow_writes: true, hidden: HashSet::from(["проекты".to_string()]), log: None };
    assert_eq!(call(&s, "search_notes", json!({"query":"хлеб"})).0, "ничего не нашлось");
    assert!(call(&s, "read_note", json!({"path":"проекты/план.md"})).1);
    assert!(call(&s, "create_note", json!({"title":"x","folder":"проекты"})).1);
    assert!(!call(&s, "list_notes", json!({})).0.contains("проекты"));
}

fn make_dir_link(target: &std::path::Path, link: &std::path::Path) {
    #[cfg(unix)]
    std::os::unix::fs::symlink(target, link).unwrap();
    #[cfg(windows)]
    {
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .status()
            .unwrap();
        assert!(status.success(), "mklink /J failed");
    }
}

/// #26: create_note и add_task не создают файлы вне хранилища через ссылку и несуществующую подпапку.
#[test]
fn write_through_external_link_with_missing_subdirs_blocked() {
    let (d, v) = vault();
    let outside = tempfile::tempdir().unwrap();
    make_dir_link(outside.path(), &d.path().join("alias"));
    let s = server(&v);

    assert!(call(&s, "create_note", json!({"folder":"alias/newdir","title":"audit","text":"DUMMY"})).1);
    assert!(!outside.path().join("newdir").exists());

    assert!(call(&s, "add_task", json!({"title":"task","note":"alias/newdir/tasks.md"})).1);
    assert!(!outside.path().join("newdir").exists());
}

/// #27: смена регистра, alias на закрытую папку, alias на dot-папку и цепочка ссылок не обходят hidden.
#[test]
fn hidden_folder_cannot_be_bypassed_by_case_or_alias() {
    let (d, v) = vault();
    fs::create_dir_all(d.path().join("private")).unwrap();
    fs::write(d.path().join("private/hidden.md"), "HIDDEN_DUMMY").unwrap();
    fs::create_dir_all(d.path().join(".secret")).unwrap();
    fs::write(d.path().join(".secret/s.md"), "DOT_DUMMY").unwrap();

    make_dir_link(&d.path().join("private"), &d.path().join("public-alias"));
    make_dir_link(&d.path().join("public-alias"), &d.path().join("chain-alias"));
    make_dir_link(&d.path().join(".secret"), &d.path().join("dot-alias"));

    let s = Server { vault: &v, allow_writes: true, hidden: HashSet::from(["private".to_string()]), log: None };

    // Смена регистра
    assert!(call(&s, "read_note", json!({"path":"PRIVATE/hidden.md"})).1);
    assert!(call(&s, "list_notes", json!({"folder":"PRIVATE"})).1);
    assert!(call(&s, "create_note", json!({"title":"x","folder":"PRIVATE/sub"})).1);

    // Прямой alias и цепочка ссылок
    assert!(call(&s, "read_note", json!({"path":"public-alias/hidden.md"})).1);
    assert!(call(&s, "read_note", json!({"path":"chain-alias/hidden.md"})).1);
    assert!(call(&s, "create_note", json!({"title":"x","folder":"public-alias/newdir"})).1);
    assert!(call(&s, "add_task", json!({"title":"t","note":"public-alias/newdir/a.md"})).1);

    // Alias на dot-папку
    assert!(call(&s, "read_note", json!({"path":"dot-alias/s.md"})).1);

    // Разрешённые заметки остаются доступны
    assert!(!call(&s, "read_note", json!({"path":"проекты/план.md"})).1);
}

/// #65: редактирование заметок с проверкой версий, переименование, управление задачами и виджетами.
#[test]
fn edit_note_version_conflict_tasks_and_widgets() {
    let (_d, v) = vault();
    let s = server(&v);

    // Получаем актуальную версию заметки
    let (info_raw, is_err) = call(&s, "note_version", json!({"path":"проекты/план.md"}));
    assert!(!is_err);
    let info: Value = serde_json::from_str(&info_raw).unwrap();
    let ver = info["version"].as_str().unwrap().to_string();

    // Устаревшая версия → явный конфликт без перезаписи
    let (err_msg, conflict) = call(&s, "edit_note", json!({
        "path": "проекты/план.md",
        "mode": "replace_text",
        "find": "хлеб",
        "replace": "молоко",
        "expected_version": "0000000000000000"
    }));
    assert!(conflict);
    assert!(err_msg.contains("конфликт"));
    assert_eq!(call(&s, "read_note", json!({"path":"проекты/план.md"})).0, "# План\nкупить хлеб");

    // Точечное редактирование с верной версией
    let (_ok_msg, is_err) = call(&s, "edit_note", json!({
        "path": "проекты/план.md",
        "mode": "replace_text",
        "find": "купить хлеб",
        "replace": "купить кофе",
        "expected_version": ver
    }));
    assert!(!is_err);
    assert_eq!(call(&s, "read_note", json!({"path":"проекты/план.md"})).0, "# План\nкупить кофе");

    // Задачи: добавление, отметка выполненной, переименование, удаление с confirm
    assert!(!call(&s, "add_task", json!({"title":"проверить отчёт","note":"проекты/план.md"})).1);
    assert!(!call(&s, "update_task", json!({"note":"проекты/план.md","title":"проверить отчёт","done":true,"new_title":"отчёт готов"})).1);
    assert!(call(&s, "read_note", json!({"path":"проекты/план.md"})).0.contains("- [x] отчёт готов"));
    // Без confirm: true удаление запрещено
    assert!(call(&s, "delete_task", json!({"note":"проекты/план.md","title":"отчёт готов"})).1);
    assert!(!call(&s, "delete_task", json!({"note":"проекты/план.md","title":"отчёт готов","confirm":true})).1);
    assert!(!call(&s, "read_note", json!({"path":"проекты/план.md"})).0.contains("отчёт готов"));

    // Виджет: вставка и точечное обновление размеров без порчи текста заметки
    assert!(!call(&s, "insert_widget", json!({"name":"таймер","note":"проекты/план.md","state":"{\"sec\":60}"})).1);
    assert!(!call(&s, "update_widget_instance", json!({"name":"таймер","note":"проекты/план.md","width":520,"height":240})).1);
    let after = call(&s, "read_note", json!({"path":"проекты/план.md"})).0;
    assert!(after.contains("# План\nкупить кофе"));
    assert!(after.contains("width: 520"));
    assert!(after.contains("height: 240"));
    assert!(after.contains("state: {\"sec\":60}"));

    // Переименование заметки
    let (ren_msg, is_err) = call(&s, "rename_note", json!({"path":"проекты/план.md","title":"новый план"}));
    assert!(!is_err, "{ren_msg}");
    assert!(ren_msg.contains("проекты/новый план.md"));

    // В режиме read_only все новые пишущие инструменты запрещены
    let ro = Server { vault: &v, allow_writes: false, hidden: HashSet::new(), log: None };
    assert!(call(&ro, "edit_note", json!({"path":"проекты/новый план.md","mode":"append","text":"x"})).1);
    assert!(call(&ro, "rename_note", json!({"path":"проекты/новый план.md","title":"другое"})).1);
    assert!(call(&ro, "update_task", json!({"note":"проекты/новый план.md","title":"x","done":true})).1);
    assert!(call(&ro, "delete_task", json!({"note":"проекты/новый план.md","title":"x","confirm":true})).1);
    assert!(call(&ro, "update_widget_instance", json!({"name":"таймер","note":"проекты/новый план.md","width":400})).1);

    // Закрытые папки недоступны для новых инструментов
    let hid = Server { vault: &v, allow_writes: true, hidden: HashSet::from(["проекты".to_string()]), log: None };
    assert!(call(&hid, "note_version", json!({"path":"проекты/новый план.md"})).1);
    assert!(call(&hid, "edit_note", json!({"path":"проекты/новый план.md","mode":"append","text":"x"})).1);
    assert!(call(&hid, "rename_note", json!({"path":"проекты/новый план.md","title":"x"})).1);
}
