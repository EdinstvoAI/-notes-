//! Расшифровки видео и аудио — как `VideoModel` на маке: файл → распознавание на этом компьютере →
//! расшифровка в данных приложения (не в хранилище); в хранилище — только когда человек нажал
//! «сохранить как заметку» (`расшифровки/название.md`).

use notes_speech::{media, Transcript};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Emitter};

#[derive(Clone, Serialize, Deserialize)]
pub struct Item {
    pub id: String,
    pub title: String,
    pub source: String,
    /// «2026-11-02 14:30»
    pub added: String,
    pub duration: f64,
    /// null — ещё распознаём.
    pub words: Option<usize>,
    #[serde(default)]
    pub error: Option<String>,
    /// Папка расшифровок (как на маке) — только в списке приложения; в хранилище — «расшифровки/папка/».
    #[serde(default)]
    pub folder: Option<String>,
    /// Какой моделью расшифровано — в шапку заметки.
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub saved_note: Option<String>,
    /// Прогресс распознавания (0–100) и этап (#110).
    #[serde(default)]
    pub progress: Option<u8>,
    #[serde(default)]
    pub stage: Option<String>,
}

fn dir(app: &AppHandle) -> PathBuf {
    crate::platform::settings::data_dir(&app).join("transcripts")
}

pub fn list(app: &AppHandle) -> Vec<Item> {
    let mut items: Vec<Item> = std::fs::read_to_string(dir(app).join("index.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    items.sort_by(|a, b| b.added.cmp(&a.added));
    items
}

fn save_list(app: &AppHandle, items: &[Item]) {
    let _ = std::fs::create_dir_all(dir(app));
    let _ = std::fs::write(dir(app).join("index.json"), serde_json::to_string(items).unwrap_or_default());
}

fn update(app: &AppHandle, item: Item) {
    let mut items = list(app);
    items.retain(|i| i.id != item.id);
    items.push(item);
    save_list(app, &items);
}

pub fn get(app: &AppHandle, id: &str) -> Option<Transcript> {
    serde_json::from_str(&std::fs::read_to_string(dir(app).join(format!("{id}.json"))).ok()?).ok()
}

pub fn put(app: &AppHandle, id: &str, t: &Transcript) -> Result<(), String> {
    std::fs::create_dir_all(dir(app)).map_err(|e| e.to_string())?;
    std::fs::write(dir(app).join(format!("{id}.json")), serde_json::to_string(t).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

pub fn delete(app: &AppHandle, id: &str) {
    let mut items = list(app);
    items.retain(|i| i.id != id);
    save_list(app, &items);
    let _ = std::fs::remove_file(dir(app).join(format!("{id}.json")));
}

/// Добавить файл: сразу строка «распознаём…», дальше — в фоне; итог — событием `video`.
pub fn add(app: AppHandle, path: String, added: String) -> Result<Item, String> {
    let p = PathBuf::from(&path);
    let id = format!("{:x}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
    let item = Item {
        id: id.clone(),
        title: p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "расшифровка".into()),
        source: p.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(),
        added,
        duration: 0.0,
        words: None,
        error: None,
        folder: None,
        model: None,
        saved_note: None,
        progress: Some(5),
        stage: Some("подготовка файла…".into()),
    };
    update(&app, item.clone());
    let mut working = item.clone();
    std::thread::spawn(move || {
        let emit_progress = |app: &AppHandle, w: &mut Item, pct: u8, stage: &str| {
            w.progress = Some(pct);
            w.stage = Some(stage.into());
            update(app, w.clone());
            let _ = app.emit("video", w.clone());
        };
        let result = (|| -> Result<Transcript, String> {
            emit_progress(&app, &mut working, 15, "декодируем аудио…");
            let samples = media::decode(&p)?;
            working.duration = samples.len() as f64 / notes_speech::SAMPLE_RATE as f64;
            let store = crate::dictation::store(&app);
            let (which, lang) = crate::dictation::chosen(&app);
            working.model = Some(which.id().to_string());
            if !store.is_installed(which) {
                return Err("модель не скачана: настройки → надиктовка".into());
            }
            emit_progress(&app, &mut working, 35, "загружаем модель…");
            let model = notes_speech::load(which, &store.folder(which), &lang)?;
            emit_progress(&app, &mut working, 55, "распознаём речь…");
            let mut t = Transcript { segments: model.segments(&samples), ..Default::default() };
            // Спикеры — если их модели скачаны (настройки → надиктовка), как на маке (#109).
            let speakers = notes_speech::speakers::Speakers::new(&store.root);
            if speakers.is_installed() {
                emit_progress(&app, &mut working, 85, "определяем спикеров…");
                if let Ok(turns) = speakers.turns(&samples) {
                    t.assign(&turns);
                }
            }
            Ok(t)
        })();
        match result {
            Ok(t) => {
                working.words = Some(t.words());
                working.progress = Some(100);
                working.stage = None;
                let _ = put(&app, &working.id, &t);
            }
            Err(e) => {
                working.error = Some(e);
                working.progress = None;
                working.stage = None;
            }
        }
        update(&app, working.clone());
        let _ = app.emit("video", working);
    });
    Ok(item)
}

pub fn set_folder(app: &AppHandle, id: &str, folder: Option<String>) {
    let mut items = list(app);
    if let Some(i) = items.iter_mut().find(|i| i.id == id) {
        i.folder = folder.filter(|f| !f.trim().is_empty());
    }
    save_list(app, &items);
}

/// Поиск по расшифровкам, как на маке: все слова запроса (без регистра, ё = е) — в тексте или названии.
/// (id, название, отрывок со словом).
pub fn search(app: &AppHandle, query: &str) -> Vec<(String, String, String)> {
    let norm = |s: &str| s.to_lowercase().replace('ё', "е");
    let q = norm(query);
    let words: Vec<&str> = q.split_whitespace().collect();
    if words.is_empty() {
        return Vec::new();
    }
    list(app).into_iter().filter_map(|i| {
        let t = get(app, &i.id)?;
        let text = t.text();
        let hay = norm(&format!("{} {text}", i.title));
        if !words.iter().all(|w| hay.contains(w)) {
            return None;
        }
        let snippet = t.segments.iter().find(|s| norm(&s.text).contains(words[0])).map(|s| s.text.chars().take(140).collect()).unwrap_or_default();
        Some((i.id, i.title, snippet))
    }).take(8).collect()
}

pub fn remember_note(app: &AppHandle, id: &str, path: &str) {
    if let Some(mut item) = list(app).into_iter().find(|i| i.id == id) {
        item.saved_note = Some(path.into()); update(app, item);
    }
}
