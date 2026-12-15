// Формулировки под ОС: на маке — Finder, ⌘, Touch ID и Связка ключей, на Windows — Проводник, Ctrl, Windows Hello,
// на iPadOS — Файлы, ⌘, Face ID / Touch ID.
// По userAgent, а не по классу body: шапка рисуется раньше, чем приложение узнаёт ОС у Tauri.
const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
const touchPoints = typeof navigator !== "undefined" ? navigator.maxTouchPoints ?? 0 : 0;
export const isIOS = /\b(iPad|iPhone|iPod)\b/.test(ua) || (/Mac/.test(ua) && touchPoints > 1);
export const isMac = /Mac/.test(ua) && !isIOS;
export const os = (windows: string, mac: string, ios?: string) => (isIOS ? (ios ?? mac) : isMac ? mac : windows);
export const hello = os("windows hello", "touch id", "face id / touch id");
