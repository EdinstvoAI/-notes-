// Служебные корневые папки разделов Notes:
// скрываются в дереве и обзоре «Заметок», и защищены от случайного создания/переноса в корень
// пользователем, чтобы папка не «пропадала» и не смешивалась с данными других разделов.

export const SERVICE_FOLDERS = new Set([
  "виджеты",
  "доски",
  "презентации",
  "расшифровки",
  "шаблоны",
  "разделы",
]);

export function isServiceRootName(name: string): boolean {
  const norm = name.trim().toLowerCase();
  return SERVICE_FOLDERS.has(norm) || norm.startsWith("_notes_");
}

/** Является ли папка корневой служебной папкой другого раздела (`виджеты`, `_notes_widgets` и т. п.). Подпапки (depth > 0) не скрываются. */
export function isServiceRootFolder(name: string, depth: number): boolean {
  return depth === 0 && isServiceRootName(name);
}

/** Принадлежит ли путь внутри хранилища корневой служебной папке (`_notes_widgets/...`, `виджеты/...`). Файлы в корне (`_notes_draft.md`) не считаются папкой. */
export function isServicePath(path: string): boolean {
  const norm = path.replace(/\\/g, "/").replace(/^\/+/, "");
  const slash = norm.indexOf("/");
  if (slash < 0) return false;
  const first = norm.slice(0, slash);
  return first !== "" && isServiceRootName(first);
}

/** Запрещает создавать/переименовывать/переносить пользовательскую папку с зарезервированным именем в корень хранилища. */
export function isReservedRootFolderName(parent: string, name: string): boolean {
  return parent.trim() === "" && isServiceRootName(name);
}

export function reservedFolderWarning(name: string): string {
  return `имя «${name.trim()}» зарезервировано для системного раздела — выберите другое`;
}
