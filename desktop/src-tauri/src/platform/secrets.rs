//! Секреты — только в хранилище паролей ОС: Диспетчер учётных данных Windows, Связка ключей macOS.
//! Ни в файлах, ни в реестре, ни в хранилище заметок (CLAUDE.md, «Нельзя никогда»).
//!
//! Кэш в памяти процесса избавляет от повторных обращений к Связке ключей на каждый опрос статуса,
//! фокус окна или push в GitHub (#111). На macOS используем современный `SecItem*` через `MacBridge.swift`:
//! проверка наличия (`has_token`, `has_pin`) не читает данные секрета, `SecItemUpdate` сохраняет ACL,
//! а удаление не дергает чтение пароля.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

fn service() -> String {
    if let Some(root) = super::settings::test_root() { return format!("ai.edinstvo.notes.test.{}", notes_core::safe::vault_tag(&root.to_string_lossy())); }
    "ai.edinstvo.notes".into()
}

const GITHUB: &str = "github-token";
const PIN: &str = "pin";
const REFRESH: &str = "github-refresh";

fn cache() -> &'static Mutex<HashMap<(String, String), Option<String>>> {
    static CACHE: OnceLock<Mutex<HashMap<(String, String), Option<String>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cache_get(service: &str, account: &str) -> Option<Option<String>> {
    cache().lock().ok()?.get(&(service.to_string(), account.to_string())).cloned()
}

fn cache_set(service: &str, account: &str, value: Option<String>) {
    if let Ok(mut map) = cache().lock() {
        map.insert((service.to_string(), account.to_string()), value);
    }
}

#[cfg(target_os = "macos")]
fn os_exists(service: &str, account: &str) -> Option<bool> {
    super::macos::call(serde_json::json!({
        "command": "secret_exists",
        "service": service,
        "account": account,
    }))
    .ok()?
    .as_bool()
}

#[cfg(target_os = "macos")]
fn os_get(service: &str, account: &str) -> Result<Option<String>, String> {
    let reply = super::macos::call(serde_json::json!({
        "command": "secret_get",
        "service": service,
        "account": account,
    }))?;
    if reply.get("found").and_then(|v| v.as_bool()) == Some(true) {
        Ok(reply.get("value").and_then(|v| v.as_str()).map(|s| s.to_string()))
    } else {
        Ok(None)
    }
}

#[cfg(target_os = "macos")]
fn os_set(service: &str, account: &str, value: &str) -> Result<(), String> {
    super::macos::call(serde_json::json!({
        "command": "secret_set",
        "service": service,
        "account": account,
        "value": value,
    }))
    .map(|_| ())
}

#[cfg(target_os = "macos")]
fn os_delete(service: &str, account: &str) {
    let _ = super::macos::call(serde_json::json!({
        "command": "secret_delete",
        "service": service,
        "account": account,
    }));
}

#[cfg(not(target_os = "macos"))]
fn os_get(service: &str, account: &str) -> Result<Option<String>, String> {
    let entry = keyring::Entry::new(service, account).map_err(|e| e.to_string())?;
    match entry.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(not(target_os = "macos"))]
fn os_set(service: &str, account: &str, value: &str) -> Result<(), String> {
    keyring::Entry::new(service, account)
        .and_then(|e| e.set_password(value))
        .map_err(|e| e.to_string())
}

#[cfg(not(target_os = "macos"))]
fn os_delete(service: &str, account: &str) {
    if let Ok(e) = keyring::Entry::new(service, account) {
        let _ = e.delete_credential();
    }
}

fn has_secret(account: &str) -> bool {
    let svc = service();
    if let Some(cached) = cache_get(&svc, account) {
        return cached.is_some();
    }
    #[cfg(target_os = "macos")]
    if let Some(exists) = os_exists(&svc, account) {
        if !exists {
            cache_set(&svc, account, None);
        }
        return exists;
    }
    get_secret(account).is_some()
}

fn get_secret(account: &str) -> Option<String> {
    let svc = service();
    if let Some(cached) = cache_get(&svc, account) {
        return cached;
    }
    // Кэшируем только однозначный ответ (найдено или записи точно нет):
    // если пользователь отменил окно Связки ключей, следующая попытка сможет повторить запрос.
    match os_get(&svc, account) {
        Ok(value) => {
            cache_set(&svc, account, value.clone());
            value
        }
        Err(_) => None,
    }
}

fn set_secret(account: &str, value: &str) -> Result<(), String> {
    let svc = service();
    os_set(&svc, account, value)?;
    cache_set(&svc, account, Some(value.to_string()));
    Ok(())
}

fn delete_secret(account: &str) {
    let svc = service();
    os_delete(&svc, account);
    cache_set(&svc, account, None);
}

pub fn save_token(token: &str) -> Result<(), String> {
    set_secret(GITHUB, token)
}

pub fn has_token() -> bool {
    has_secret(GITHUB)
}

pub fn token() -> Option<String> {
    get_secret(GITHUB)
}

pub fn forget_token() {
    delete_secret(GITHUB);
}

/// Пинкод — его PBKDF2-хеш одной строкой (`notes_core::lock::PinHash::encoded`), сам пинкод нигде не лежит.
pub fn save_pin(encoded: &str) -> Result<(), String> {
    set_secret(PIN, encoded)
}

pub fn has_pin() -> bool {
    has_secret(PIN)
}

pub fn pin() -> Option<String> {
    get_secret(PIN)
}

pub fn forget_pin() {
    delete_secret(PIN);
}

/// Ключ продления токена GitHub и срок: «секунды ключ».
pub fn save_refresh(value: &str) -> Result<(), String> {
    set_secret(REFRESH, value)
}

pub fn refresh() -> Option<String> {
    get_secret(REFRESH)
}

pub fn forget_refresh() {
    delete_secret(REFRESH);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_cache_updates_and_clears_per_service_and_account() {
        let svc = "ai.edinstvo.notes.unit.cache";
        cache_set(svc, GITHUB, Some("tok-1".into()));
        assert_eq!(cache_get(svc, GITHUB), Some(Some("tok-1".into())));
        assert_eq!(cache_get(svc, PIN), None);

        cache_set(svc, GITHUB, Some("tok-2".into()));
        assert_eq!(cache_get(svc, GITHUB), Some(Some("tok-2".into())));

        cache_set(svc, GITHUB, None);
        assert_eq!(cache_get(svc, GITHUB), Some(None));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_keychain_roundtrip_without_prompts() {
        let svc = "ai.edinstvo.notes.selftest.111";
        let acc = "roundtrip-check";
        os_delete(svc, acc);
        assert_eq!(os_exists(svc, acc), Some(false));
        assert_eq!(os_get(svc, acc).unwrap(), None);

        os_set(svc, acc, "first-secret").unwrap();
        assert_eq!(os_exists(svc, acc), Some(true));
        assert_eq!(os_get(svc, acc).unwrap().as_deref(), Some("first-secret"));

        // Повторная запись обновляет запись на месте через SecItemUpdate без пересоздания.
        os_set(svc, acc, "updated-secret").unwrap();
        assert_eq!(os_get(svc, acc).unwrap().as_deref(), Some("updated-secret"));

        os_delete(svc, acc);
        assert_eq!(os_exists(svc, acc), Some(false));
        assert_eq!(os_get(svc, acc).unwrap(), None);
    }
}
