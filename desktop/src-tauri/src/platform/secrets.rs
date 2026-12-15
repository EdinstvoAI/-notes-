//! Секреты — только в хранилище паролей ОС: Диспетчер учётных данных Windows, Связка ключей macOS / iPadOS.
//! Ни в файлах, ни в реестре, ни в хранилище заметок (CLAUDE.md, «Нельзя никогда»).

fn service() -> String {
    if let Some(root) = super::settings::test_root() { return format!("ai.edinstvo.notes.test.{}", notes_core::safe::vault_tag(&root.to_string_lossy())); }
    "ai.edinstvo.notes".into()
}
const GITHUB: &str = "github-token";
const PIN: &str = "pin";
const REFRESH: &str = "github-refresh";

#[cfg(target_os = "ios")]
mod ios_kc {
    use std::ffi::{c_char, CStr, CString};

    unsafe extern "C" {
        fn notes_ios_keychain_set(service: *const c_char, account: *const c_char, value: *const c_char) -> i32;
        fn notes_ios_keychain_get(service: *const c_char, account: *const c_char) -> *mut c_char;
        fn notes_ios_keychain_del(service: *const c_char, account: *const c_char);
        fn notes_ios_free(ptr: *mut c_char);
    }

    pub fn set(service: &str, account: &str, value: &str) -> Result<(), String> {
        let s = CString::new(service).map_err(|e| e.to_string())?;
        let a = CString::new(account).map_err(|e| e.to_string())?;
        let v = CString::new(value).map_err(|e| e.to_string())?;
        let st = unsafe { notes_ios_keychain_set(s.as_ptr(), a.as_ptr(), v.as_ptr()) };
        if st == 0 { Ok(()) } else { Err(format!("iOS Keychain OSStatus {st}")) }
    }

    pub fn get(service: &str, account: &str) -> Option<String> {
        let s = CString::new(service).ok()?;
        let a = CString::new(account).ok()?;
        unsafe {
            let p = notes_ios_keychain_get(s.as_ptr(), a.as_ptr());
            if p.is_null() { return None; }
            let out = CStr::from_ptr(p).to_string_lossy().into_owned();
            notes_ios_free(p);
            Some(out)
        }
    }

    pub fn del(service: &str, account: &str) {
        if let (Ok(s), Ok(a)) = (CString::new(service), CString::new(account)) {
            unsafe { notes_ios_keychain_del(s.as_ptr(), a.as_ptr()) };
        }
    }
}

#[cfg(not(target_os = "ios"))]
fn set_secret(account: &str, value: &str) -> Result<(), String> {
    keyring::Entry::new(&service(), account).and_then(|e| e.set_password(value)).map_err(|e| e.to_string())
}

#[cfg(target_os = "ios")]
fn set_secret(account: &str, value: &str) -> Result<(), String> {
    ios_kc::set(&service(), account, value)
}

#[cfg(not(target_os = "ios"))]
fn get_secret(account: &str) -> Option<String> {
    keyring::Entry::new(&service(), account).ok()?.get_password().ok()
}

#[cfg(target_os = "ios")]
fn get_secret(account: &str) -> Option<String> {
    ios_kc::get(&service(), account)
}

#[cfg(not(target_os = "ios"))]
fn del_secret(account: &str) {
    if let Ok(e) = keyring::Entry::new(&service(), account) {
        let _ = e.delete_credential();
    }
}

#[cfg(target_os = "ios")]
fn del_secret(account: &str) {
    ios_kc::del(&service(), account);
}

pub fn save_token(token: &str) -> Result<(), String> { set_secret(GITHUB, token) }
pub fn token() -> Option<String> { get_secret(GITHUB) }
pub fn forget_token() { del_secret(GITHUB); }

/// Пинкод — его PBKDF2-хеш одной строкой (`notes_core::lock::PinHash::encoded`), сам пинкод нигде не лежит.
pub fn save_pin(encoded: &str) -> Result<(), String> { set_secret(PIN, encoded) }
pub fn pin() -> Option<String> { get_secret(PIN) }
pub fn forget_pin() { del_secret(PIN); }

/// Ключ продления токена GitHub и срок: «секунды ключ».
pub fn save_refresh(value: &str) -> Result<(), String> { set_secret(REFRESH, value) }
pub fn refresh() -> Option<String> { get_secret(REFRESH) }
pub fn forget_refresh() { del_secret(REFRESH); }
