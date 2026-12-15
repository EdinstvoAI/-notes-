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

/** Является ли папка корневой служебной папкой другого раздела. Подпапки (depth > 0) не скрываются. */
export function isServiceRootFolder(name: string, depth: number): boolean {
  return depth === 0 && SERVICE_FOLDERS.has(name.trim().toLowerCase());
}

/** Запрещает создавать/переименовывать/переносить пользовательскую папку с зарезервированным именем в корень хранилища. */
export function isReservedRootFolderName(parent: string, name: string): boolean {
  return parent.trim() === "" && SERVICE_FOLDERS.has(name.trim().toLowerCase());
}

export function reservedFolderWarning(name: string): string {
  return `имя «${name.trim()}» зарезервировано для системного раздела — выберите другое`;
}
