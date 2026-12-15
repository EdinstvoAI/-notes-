// Управление видимостью опциональных разделов Notes (#72).
// Заметки, календарь и настройки всегда остаются доступными; отключение только скрывает раздел из навигации
// и никогда не удаляет файлы пользователя.

export interface OptionalSectionMeta {
  id: string;
  title: string;
  description: string;
}

export const PROTECTED_SECTIONS = new Set(["notes", "calendar", "settings"]);

export const OPTIONAL_SECTIONS: OptionalSectionMeta[] = [
  { id: "tasks", title: "задачи", description: "список задач из заметок; календарь при этом продолжает работать" },
  { id: "video", title: "видео", description: "расшифровка видео и аудио в текст" },
  { id: "boards", title: "доски", description: "холсты со стикерами, фигурами и схемами" },
  { id: "slides", title: "презентации", description: "слайды из Markdown-файлов" },
  { id: "widgets", title: "виджеты", description: "библиотека локальных HTML-виджетов" },
  { id: "safe", title: "пароли", description: "зашифрованный сейф с пин-кодом" },
  { id: "sync", title: "синхронизация", description: "история версий git и отправка на GitHub" },
  { id: "mcp", title: "mcp", description: "подключение локальных AI-агентов" },
];

const OPTIONAL_IDS = new Set(OPTIONAL_SECTIONS.map((s) => s.id));

/** Фильтрует список отключённых разделов: защищённые (notes, calendar, settings) и неизвестные игнорируются. */
export function normalizeDisabledSections(raw?: string[]): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of raw) {
    if (typeof id !== "string") continue;
    if (PROTECTED_SECTIONS.has(id) || !OPTIONAL_IDS.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function isSectionEnabled(id: string, disabled?: string[]): boolean {
  if (PROTECTED_SECTIONS.has(id)) return true;
  return !normalizeDisabledSections(disabled).includes(id);
}
