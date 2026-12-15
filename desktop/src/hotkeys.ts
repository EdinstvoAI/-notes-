// Кроссплатформенная обработка горячих клавиш для macOS и Windows (#68).
// Использует физический KeyboardEvent.code (KeyK, KeyN, ...), чтобы сочетания
// работали в любой раскладке (EN, RU и др.), и отсекает AltGr (Ctrl+Alt на Windows)
// и IME-композицию.

export interface KeyLike {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
}

export interface ShortcutSpec {
  /** Латинская буква (например "k", "n", "w", "z", "e", "t") или спецклавиша ("Escape"). */
  key: string;
  /** Требуется основной модификатор: ⌘ на macOS, Ctrl на Windows/Linux. */
  mod?: boolean;
  /** Требуется Shift (false — Shift НЕ должен быть нажат; undefined — не важно). */
  shift?: boolean;
}

export function isMacOS(os?: string): boolean {
  if (os) return os === "macos" || os === "darwin";
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || "");
}

/**
 * Проверяет основной модификатор (⌘ на macOS, Ctrl на Windows/Linux).
 * На Windows AltGr синтезирует ctrlKey+altKey — отсекаем такие события.
 */
export function hasPrimaryMod(e: KeyLike, os?: string): boolean {
  if (e.isComposing) return false;
  if (e.altKey) return false;
  if (os) {
    return isMacOS(os) ? Boolean(e.metaKey && !e.ctrlKey) : Boolean(e.ctrlKey && !e.metaKey);
  }
  return Boolean(e.ctrlKey || e.metaKey);
}

/**
 * Сверяет нажатую клавишу независимо от раскладки клавиатуры (EN/RU).
 * Для латинских букв сначала сверяет физический `code` (`KeyK`), с фолбэком на `key`.
 */
export function matchKeyCode(e: KeyLike, expected: string): boolean {
  if (expected.length === 1 && /^[a-z]$/i.test(expected)) {
    const code = `Key${expected.toUpperCase()}`;
    if (e.code) return e.code === code;
    return e.key.toLowerCase() === expected.toLowerCase();
  }
  return e.key === expected || e.code === expected;
}

/** Единая проверка сочетания клавиш для Windows и macOS. */
export function matchShortcut(e: KeyLike, spec: ShortcutSpec, os?: string): boolean {
  if (e.isComposing) return false;
  if (spec.mod) {
    if (!hasPrimaryMod(e, os)) return false;
  } else if (spec.mod === false) {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
  }
  if (spec.shift === true && !e.shiftKey) return false;
  if (spec.shift === false && e.shiftKey) return false;
  return matchKeyCode(e, spec.key);
}

/** Безопасная проверка, что фокус сейчас в поле ввода или редактируемой области. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const node = target as { nodeType?: number; parentElement?: Element | null; closest?: (sel: string) => Element | null };
  const el = typeof node.closest === "function" ? node : node.parentElement;
  if (!el || typeof el.closest !== "function") return false;
  return Boolean(el.closest('input, textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"], .note-text'));
}

/** Подпись сочетания под текущую ОС: ⌘K на macOS, Ctrl+K на Windows/Linux. */
export function modHint(os: string, key: string): string {
  return isMacOS(os) ? `⌘${key.toUpperCase()}` : `Ctrl+${key.toUpperCase()}`;
}
