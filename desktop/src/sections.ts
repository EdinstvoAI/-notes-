// Управление видимостью опциональных разделов Notes (#72).
// Заметки, календарь и настройки всегда остаются доступными; отключение только скрывает раздел из навигации
// и никогда не удаляет файлы пользователя.

export interface OptionalSectionMeta {
  id: string;
  title: string;
  description: string;
  /** Встроенный раздел загружается лениво (отдельным чанком при первом открытии), не утяжеляя старт. */
  lazy: boolean;
}

export interface CustomSectionManifest {
  id: string;
  title: string;
  description: string;
  path: string;
  code: string;
}

export const CUSTOM_SECTIONS_ROOT = "разделы";
export const PROTECTED_SECTIONS = new Set(["notes", "calendar", "settings"]);

export const OPTIONAL_SECTIONS: OptionalSectionMeta[] = [
  { id: "tasks", title: "задачи", description: "список задач из заметок; календарь при этом продолжает работать", lazy: true },
  { id: "video", title: "видео", description: "расшифровка видео и аудио в текст", lazy: true },
  { id: "boards", title: "доски", description: "холсты со стикерами, фигурами и схемами", lazy: true },
  { id: "slides", title: "презентации", description: "слайды из Markdown-файлов", lazy: true },
  { id: "widgets", title: "виджеты", description: "библиотека локальных HTML-виджетов", lazy: true },
  { id: "safe", title: "пароли", description: "зашифрованный сейф с пин-кодом", lazy: true },
  { id: "sync", title: "синхронизация", description: "история версий git и отправка на GitHub", lazy: true },
  { id: "mcp", title: "mcp", description: "подключение локальных AI-агентов", lazy: true },
];

/** Разбирает подключаемый раздел из `разделы/<имя>.md` — 0 байт в основном бандле, грузится по требованию (#72). */
export function parseCustomSectionManifest(markdown: string, path: string): CustomSectionManifest {
  const fallback = path.split("/").pop()?.replace(/\.md$/i, "") || "раздел";
  const title = markdown.match(/^#\s+(.+)$/m)?.[1]?.trim() || fallback;
  const description = markdown.match(/^description:\s*(.+)$/im)?.[1]?.trim() || "подключаемый раздел из хранилища";
  const code = markdown.match(/```html\s*\n([\s\S]*?)```/i)?.[1]?.trim() ?? "";
  const id = `custom:${fallback.toLowerCase()}`;
  return { id, title, description, path, code };
}

export function createCustomSectionTemplate(name: string): string {
  return `# ${name}\n\ndescription: Подключаемый раздел Notes (загружается по требованию, не увеличивает бандл)\n\n\`\`\`html\n<div class="n-card">\n  <h2 class="n-title">${name}</h2>\n  <p class="n-muted">Этот раздел хранится в «разделы/${name}.md» и загружается только при открытии.</p>\n</div>\n\`\`\`\n`;
}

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
