//! Синхронизация хранилища с GitHub без `libgit2` — напрямую через GitHub REST / Git Data API.
//! Используется на iPadOS/iOS, где `libgit2` + OpenSSL не собираются.
//! Хранилище остаётся обычной папкой с `.md` файлами; служебное состояние синхронизации
//! хранится в `app_data_dir` (вне хранилища заметок).

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

use notes_core::git::{Change, Kind, Pull, Version};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

const UA: &str = "notes-ipad/2.0";

#[derive(Debug, Default, Serialize, Deserialize)]
struct SyncState {
    last_commit: Option<String>,
    /// rel_path -> (remote_blob_sha, local_sha256_hex)
    files: BTreeMap<String, (String, String)>,
}

/// Извлекает `owner/repo` из `https://github.com/owner/repo` или `https://github.com/owner/repo.git`.
pub fn parse_repo_slug(remote: &str) -> Option<String> {
    let rest = remote
        .trim()
        .strip_prefix("https://github.com/")?
        .trim_end_matches('/')
        .trim_end_matches(".git");
    let (owner, repo) = rest.split_once('/')?;
    if owner.is_empty() || repo.is_empty() || repo.contains('/') {
        return None;
    }
    Some(format!("{owner}/{repo}"))
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn b64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(n & 63) as usize] as char } else { '=' });
    }
    out
}

fn b64_decode(input: &str) -> Result<Vec<u8>, String> {
    let mut buf = Vec::with_capacity(input.len() * 3 / 4);
    let mut acc: u32 = 0;
    let mut bits: u32 = 0;
    for b in input.bytes() {
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' | b'\n' | b'\r' | b' ' | b'\t' => continue,
            _ => return Err("некорректный base64 от GitHub".into()),
        };
        acc = (acc << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            buf.push(((acc >> bits) & 0xff) as u8);
        }
    }
    Ok(buf)
}

fn gh_get(url: &str, token: &str) -> Result<Value, String> {
    let resp = ureq::get(url)
        .set("Authorization", &format!("Bearer {token}"))
        .set("Accept", "application/vnd.github+json")
        .set("User-Agent", UA)
        .call()
        .map_err(|e| format!("GitHub GET: {e}"))?;
    resp.into_json::<Value>().map_err(|e| e.to_string())
}

fn gh_post(url: &str, token: &str, body: Value) -> Result<Value, String> {
    let resp = ureq::post(url)
        .set("Authorization", &format!("Bearer {token}"))
        .set("Accept", "application/vnd.github+json")
        .set("User-Agent", UA)
        .send_json(body)
        .map_err(|e| format!("GitHub POST: {e}"))?;
    resp.into_json::<Value>().map_err(|e| e.to_string())
}

fn gh_patch(url: &str, token: &str, body: Value) -> Result<Value, String> {
    let resp = ureq::request("PATCH", url)
        .set("Authorization", &format!("Bearer {token}"))
        .set("Accept", "application/vnd.github+json")
        .set("User-Agent", UA)
        .send_json(body)
        .map_err(|e| format!("GitHub PATCH: {e}"))?;
    resp.into_json::<Value>().map_err(|e| e.to_string())
}

fn is_ignored(rel: &str) -> bool {
    let lower = rel.to_lowercase();
    rel.split('/').any(|part| part.starts_with('.'))
        || lower.ends_with(".mp4")
        || lower.ends_with(".mov")
        || lower.ends_with(".m4a")
        || lower.ends_with(".mp3")
        || lower.ends_with(".wav")
}

fn scan_local(root: &Path, dir: &Path, out: &mut BTreeMap<String, Vec<u8>>) -> Result<(), String> {
    let Ok(entries) = fs::read_dir(dir) else { return Ok(()) };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(rel) = path.strip_prefix(root) else { continue };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        if is_ignored(&rel_str) {
            continue;
        }
        if path.is_dir() {
            scan_local(root, &path, out)?;
        } else if path.is_file() {
            if let Ok(bytes) = fs::read(&path) {
                out.insert(rel_str, bytes);
            }
        }
    }
    Ok(())
}

fn load_state(path: &Path) -> SyncState {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_state(path: &Path, state: &SyncState) {
    if let Some(p) = path.parent() {
        let _ = fs::create_dir_all(p);
    }
    if let Ok(json) = serde_json::to_string_pretty(state) {
        let _ = fs::write(path, json);
    }
}

fn conflict_name(rel: &str, date: &str) -> String {
    if let Some(stem) = rel.strip_suffix(".md") {
        format!("{stem} (конфликт {date}).md")
    } else {
        format!("{rel} (конфликт {date})")
    }
}

/// Двусторонняя синхронизация папки хранилища с веткой `main` репозитория `owner/repo` через GitHub REST API.
pub fn sync_vault(
    vault_root: &Path,
    repo: &str,
    token: &str,
    state_path: &Path,
    date: &str,
) -> Result<Pull, String> {
    let mut state = load_state(state_path);
    let mut local_files = BTreeMap::new();
    scan_local(vault_root, vault_root, &mut local_files)?;

    // 1. Получаем HEAD ветки main (если ветка пустая — создадим первый коммит через Contents API).
    let ref_url = format!("https://api.github.com/repos/{repo}/git/ref/heads/main");
    let head_sha = match gh_get(&ref_url, token) {
        Ok(v) => v["object"]["sha"].as_str().map(str::to_string),
        Err(_) => None,
    };

    let Some(base_commit) = head_sha else {
        // Пустой репозиторий: инициализируем README/первую заметку через Contents API.
        for (rel, bytes) in &local_files {
            let put_url = format!("https://api.github.com/repos/{repo}/contents/{rel}");
            let _ = ureq::put(&put_url)
                .set("Authorization", &format!("Bearer {token}"))
                .set("Accept", "application/vnd.github+json")
                .set("User-Agent", UA)
                .send_json(json!({
                    "message": "начало истории (iPad)",
                    "content": b64_encode(bytes),
                    "branch": "main",
                }));
        }
        return Ok(Pull::UpToDate);
    };

    // 2. Читаем дерево ветки main рекурсивно.
    let commit_obj = gh_get(&format!("https://api.github.com/repos/{repo}/git/commits/{base_commit}"), token)?;
    let base_tree_sha = commit_obj["tree"]["sha"].as_str().ok_or("нет tree.sha у коммита")?.to_string();
    let tree_obj = gh_get(&format!("https://api.github.com/repos/{repo}/git/trees/{base_tree_sha}?recursive=1"), token)?;

    let mut remote_files: BTreeMap<String, String> = BTreeMap::new();
    if let Some(arr) = tree_obj["tree"].as_array() {
        for item in arr {
            if item["type"].as_str() == Some("blob") {
                if let (Some(p), Some(sha)) = (item["path"].as_str(), item["sha"].as_str()) {
                    if !is_ignored(p) {
                        remote_files.insert(p.to_string(), sha.to_string());
                    }
                }
            }
        }
    }

    let mut all_paths = BTreeSet::new();
    all_paths.extend(local_files.keys().cloned());
    all_paths.extend(remote_files.keys().cloned());
    all_paths.extend(state.files.keys().cloned());

    let mut pulled_any = false;
    let mut conflicts: Vec<String> = Vec::new();
    let mut tree_entries: Vec<Value> = Vec::new();
    let mut next_state_files: BTreeMap<String, (String, String)> = BTreeMap::new();

    for rel in all_paths {
        let local_bytes = local_files.get(&rel);
        let local_hash = local_bytes.map(|b| sha256_hex(b));
        let remote_sha = remote_files.get(&rel);
        let prev = state.files.get(&rel);

        let local_changed = match (&local_hash, prev) {
            (Some(h), Some((_, prev_h))) => h != prev_h,
            (Some(_), None) => true,
            (None, Some(_)) => true,
            (None, None) => false,
        };
        let remote_changed = match (remote_sha, prev) {
            (Some(s), Some((prev_s, _))) => s != prev_s,
            (Some(_), None) => true,
            (None, Some(_)) => true,
            (None, None) => false,
        };

        match (local_bytes, remote_sha) {
            (Some(lb), Some(rsha)) if local_changed && remote_changed => {
                // Конфликт: скачиваем удалённую версию, сравниваем байты; если разные — сохраняем копию.
                let blob = gh_get(&format!("https://api.github.com/repos/{repo}/git/blobs/{rsha}"), token)?;
                let rbytes = b64_decode(blob["content"].as_str().unwrap_or(""))?;
                if &rbytes != lb {
                    let copy_rel = conflict_name(&rel, date);
                    let copy_full = vault_root.join(&copy_rel);
                    if let Some(p) = copy_full.parent() { let _ = fs::create_dir_all(p); }
                    fs::write(&copy_full, &rbytes).map_err(|e| e.to_string())?;
                    conflicts.push(rel.clone());
                    // Пушим и локальную версию, и конфликтную копию
                    let new_blob = gh_post(&format!("https://api.github.com/repos/{repo}/git/blobs"), token, json!({
                        "content": b64_encode(lb), "encoding": "base64"
                    }))?;
                    let new_sha = new_blob["sha"].as_str().ok_or("нет sha нового blob")?.to_string();
                    tree_entries.push(json!({ "path": rel, "mode": "100644", "type": "blob", "sha": new_sha }));
                    next_state_files.insert(rel, (new_sha, sha256_hex(lb)));
                    let copy_blob = gh_post(&format!("https://api.github.com/repos/{repo}/git/blobs"), token, json!({
                        "content": b64_encode(&rbytes), "encoding": "base64"
                    }))?;
                    let copy_sha = copy_blob["sha"].as_str().ok_or("нет sha копии")?.to_string();
                    tree_entries.push(json!({ "path": copy_rel, "mode": "100644", "type": "blob", "sha": copy_sha }));
                    next_state_files.insert(copy_rel, (copy_sha, sha256_hex(&rbytes)));
                } else {
                    next_state_files.insert(rel, (rsha.clone(), sha256_hex(lb)));
                }
            }
            (None, Some(rsha)) if !local_changed || prev.is_none() => {
                // Новый или обновлённый файл на GitHub → скачиваем локально.
                let blob = gh_get(&format!("https://api.github.com/repos/{repo}/git/blobs/{rsha}"), token)?;
                let rbytes = b64_decode(blob["content"].as_str().unwrap_or(""))?;
                let full = vault_root.join(&rel);
                if let Some(p) = full.parent() { let _ = fs::create_dir_all(p); }
                fs::write(&full, &rbytes).map_err(|e| e.to_string())?;
                pulled_any = true;
                next_state_files.insert(rel, (rsha.clone(), sha256_hex(&rbytes)));
            }
            (Some(_), Some(rsha)) if remote_changed && !local_changed => {
                // Изменился только на GitHub → обновляем локально.
                let blob = gh_get(&format!("https://api.github.com/repos/{repo}/git/blobs/{rsha}"), token)?;
                let rbytes = b64_decode(blob["content"].as_str().unwrap_or(""))?;
                let full = vault_root.join(&rel);
                if let Some(p) = full.parent() { let _ = fs::create_dir_all(p); }
                fs::write(&full, &rbytes).map_err(|e| e.to_string())?;
                pulled_any = true;
                next_state_files.insert(rel, (rsha.clone(), sha256_hex(&rbytes)));
            }
            (Some(lb), _) if local_changed => {
                // Создан или изменён локально → пушим на GitHub.
                let new_blob = gh_post(&format!("https://api.github.com/repos/{repo}/git/blobs"), token, json!({
                    "content": b64_encode(lb), "encoding": "base64"
                }))?;
                let new_sha = new_blob["sha"].as_str().ok_or("нет sha нового blob")?.to_string();
                tree_entries.push(json!({ "path": rel, "mode": "100644", "type": "blob", "sha": new_sha }));
                next_state_files.insert(rel, (new_sha, sha256_hex(lb)));
            }
            (None, Some(_)) if local_changed => {
                // Удалён локально → удаляем в новом дереве на GitHub (sha: null).
                tree_entries.push(json!({ "path": rel, "mode": "100644", "type": "blob", "sha": Value::Null }));
            }
            (Some(_), None) if remote_changed && !local_changed => {
                // Удалён на GitHub → удаляем локально.
                let _ = fs::remove_file(vault_root.join(&rel));
                pulled_any = true;
            }
            (Some(lb), Some(rsha)) => {
                next_state_files.insert(rel, (rsha.clone(), sha256_hex(lb)));
            }
            _ => {}
        }
    }

    // 3. Если есть локальные изменения — создаём коммит и двигаем ветку main.
    let mut final_commit = base_commit.clone();
    if !tree_entries.is_empty() {
        let new_tree = gh_post(&format!("https://api.github.com/repos/{repo}/git/trees"), token, json!({
            "base_tree": base_tree_sha,
            "tree": tree_entries,
        }))?;
        let new_tree_sha = new_tree["sha"].as_str().ok_or("нет sha нового дерева")?;
        let new_commit = gh_post(&format!("https://api.github.com/repos/{repo}/git/commits"), token, json!({
            "message": format!("синхронизация с iPad ({date})"),
            "tree": new_tree_sha,
            "parents": [base_commit],
        }))?;
        let new_commit_sha = new_commit["sha"].as_str().ok_or("нет sha нового коммита")?.to_string();
        gh_patch(&ref_url, token, json!({ "sha": new_commit_sha, "force": false }))?;
        final_commit = new_commit_sha;
    }

    state.last_commit = Some(final_commit);
    state.files = next_state_files;
    save_state(state_path, &state);

    if !conflicts.is_empty() {
        Ok(Pull::Merged { conflicts })
    } else if pulled_any {
        Ok(Pull::FastForward)
    } else {
        Ok(Pull::UpToDate)
    }
}

fn parse_iso8601_unix(s: &str) -> i64 {
    // Формат GitHub: "2026-12-15T20:44:34Z"
    let b = s.as_bytes();
    if b.len() < 19 { return 0; }
    let num = |a: usize, len: usize| -> Option<i64> { std::str::from_utf8(&b[a..a + len]).ok()?.parse().ok() };
    let (Some(y), Some(m), Some(d), Some(hh), Some(mm), Some(ss)) = (num(0, 4), num(5, 2), num(8, 2), num(11, 2), num(14, 2), num(17, 2)) else { return 0 };
    let y_adj = y - i64::from(m <= 2);
    let era = y_adj.div_euclid(400);
    let yoe = y_adj - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    days * 86_400 + hh * 3600 + mm * 60 + ss
}

/// История коммитов репозитория на GitHub для экрана «Синхронизация» на iPadOS.
pub fn history(repo: &str, token: &str, limit: usize) -> Result<Vec<Version>, String> {
    let url = format!("https://api.github.com/repos/{repo}/commits?sha=main&per_page={limit}");
    let arr = gh_get(&url, token)?;
    let mut out = Vec::new();
    if let Some(list) = arr.as_array() {
        for item in list {
            let id = item["sha"].as_str().unwrap_or("").to_string();
            let message = item["commit"]["message"].as_str().unwrap_or("").lines().next().unwrap_or("").to_string();
            let date = item["commit"]["author"]["date"].as_str().map(parse_iso8601_unix).unwrap_or(0);
            let parents = item["parents"].as_array().map(|ps| {
                ps.iter().filter_map(|p| p["sha"].as_str().map(str::to_string)).collect()
            }).unwrap_or_default();
            out.push(Version { id, message, date, parents, files: Vec::<Change>::new() });
        }
    }
    Ok(out)
}

/// Прочитать содержимое файла в указанном коммите через GitHub Contents API.
pub fn file_at(repo: &str, token: &str, sha: &str, path: &str) -> Result<Option<String>, String> {
    let url = format!("https://api.github.com/repos/{repo}/contents/{path}?ref={sha}");
    let Ok(v) = gh_get(&url, token) else { return Ok(None) };
    let Some(content) = v["content"].as_str() else { return Ok(None) };
    let bytes = b64_decode(content)?;
    Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
}

#[allow(dead_code)]
fn _kind_placeholder() -> Kind { Kind::Modified }
