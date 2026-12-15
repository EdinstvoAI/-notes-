// Связанные фрагменты и связи между документами в чистом Markdown (#52):
// - Внутренние ссылки: [[путь/заметка]], [[путь/заметка#Заголовок]], [[путь/заметка^block-id]]
// - Связанные экземпляры (transclusion): ![[путь/заметка]], ![[путь/заметка#Заголовок]], ![[путь/заметка^block-id]]
// - Стабильные идентификаторы блоков (^block-id), защита от циклов и обработка удалённого источника.

export interface LinkTarget {
  raw: string;
  path: string;
  heading?: string;
  blockId?: string;
}

export interface EmbedResolution {
  ok: boolean;
  target: LinkTarget;
  content?: string;
  error?: string;
}

export interface Backlink {
  from: string;
  kind: "link" | "embed";
  target: LinkTarget;
}

export function normalizeDocPath(raw: string): string {
  const clean = raw.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  if (!clean) return "";
  return clean.toLowerCase().endsWith(".md") ? clean : `${clean}.md`;
}

export function parseLinkTarget(raw: string): LinkTarget {
  const trimmed = raw.trim().split("|")[0].trim();
  const blockIdx = trimmed.indexOf("^");
  const hashIdx = trimmed.indexOf("#");
  if (blockIdx >= 0) {
    const pathPart = trimmed.slice(0, blockIdx).replace(/#$/, "").trim();
    const blockId = trimmed.slice(blockIdx + 1).trim();
    return { raw, path: normalizeDocPath(pathPart), blockId: blockId || undefined };
  }
  if (hashIdx >= 0) {
    const pathPart = trimmed.slice(0, hashIdx).trim();
    const heading = trimmed.slice(hashIdx + 1).trim();
    return { raw, path: normalizeDocPath(pathPart), heading: heading || undefined };
  }
  return { raw, path: normalizeDocPath(trimmed) };
}

/**
 * Извлекает фрагмент документа по стабильному `^block-id` или по `#Заголовок`.
 * Поддерживает абзацы, списки, GFM-таблицы и fenced-блоки (с `^id` в конце блока или на следующей строке).
 */
export function extractFragment(markdown: string, target: Pick<LinkTarget, "heading" | "blockId">): string | null {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");

  if (target.blockId) {
    const idRe = new RegExp(`(?:^|\\s)\\^${target.blockId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`);
    const idx = lines.findIndex((l) => idRe.test(l));
    if (idx < 0) return null;

    // Если маркер ^id стоит на отдельной строке — берём предыдущий связный блок (таблицу, fenced-блок, абзац).
    const markerOnly = lines[idx].trim() === `^${target.blockId}`;
    let end = markerOnly ? idx - 1 : idx;
    while (end >= 0 && lines[end].trim() === "") end--;
    if (end < 0) return null;

    // Fenced-блок ``` ... ```
    if (/^```\s*$/.test(lines[end].trim())) {
      let start = end - 1;
      while (start >= 0 && !/^```/.test(lines[start].trim())) start--;
      if (start >= 0) return lines.slice(start, end + 1).join("\n");
    }

    // Непрерывный блок строк (таблица, список, многострочный абзац)
    let start = end;
    while (start > 0 && lines[start - 1].trim() !== "" && !/^#{1,6}\s/.test(lines[start - 1].trim())) {
      start--;
    }
    const slice = lines.slice(start, end + 1);
    if (!markerOnly) {
      slice[slice.length - 1] = slice[slice.length - 1].replace(idRe, "").trimEnd();
    }
    return slice.join("\n").trim();
  }

  if (target.heading) {
    const want = target.heading.toLowerCase();
    let start = -1;
    let level = 0;
    for (let i = 0; i < lines.length; i++) {
      const hm = /^(#{1,6})\s+(.+)$/.exec(lines[i].trim());
      if (hm && hm[2].trim().toLowerCase() === want) {
        start = i;
        level = hm[1].length;
        break;
      }
    }
    if (start < 0) return null;
    let end = lines.length;
    for (let i = start + 1; i < lines.length; i++) {
      const hm = /^(#{1,6})\s+/.exec(lines[i].trim());
      if (hm && hm[1].length <= level) { end = i; break; }
    }
    return lines.slice(start, end).join("\n").trim();
  }

  return markdown.trim();
}

/**
 * Разрешает связанный экземпляр `![[...]]` с защитой от циклических ссылок и удалённого источника.
 */
export function resolveEmbed(
  rawTarget: string,
  reader: (path: string) => string | undefined,
  stack: Set<string> = new Set(),
): EmbedResolution {
  const target = parseLinkTarget(rawTarget);
  const key = `${target.path.toLowerCase()}${target.blockId ? `^${target.blockId}` : target.heading ? `#${target.heading.toLowerCase()}` : ""}`;
  if (!target.path) return { ok: false, target, error: "пустая ссылка на источник" };
  if (stack.has(key) || stack.has(target.path.toLowerCase())) {
    return { ok: false, target, error: `циклическая ссылка: ${target.raw}` };
  }
  const source = reader(target.path);
  if (source === undefined) {
    return { ok: false, target, error: `источник не найден или удалён: ${target.path}` };
  }
  const frag = extractFragment(source, target);
  if (frag === null) {
    const suffix = target.blockId ? `^${target.blockId}` : target.heading ? `#${target.heading}` : "";
    return { ok: false, target, error: `фрагмент не найден: ${target.path}${suffix}` };
  }

  // Проверяем вложенные ![[...]] внутри фрагмента на циклы.
  const nextStack = new Set(stack);
  nextStack.add(key);
  nextStack.add(target.path.toLowerCase());
  const nestedRe = /^!\[\[([^\]]+)\]\]$/gm;
  let m: RegExpExecArray | null;
  while ((m = nestedRe.exec(frag))) {
    const nested = resolveEmbed(m[1], reader, nextStack);
    if (!nested.ok && nested.error?.startsWith("циклическая ссылка")) {
      return { ok: false, target, error: nested.error };
    }
  }

  return { ok: true, target, content: frag };
}

/** Находит все входящие ссылки (`[[...]]`) и встроенные экземпляры (`![[...]]`) на указанный документ. */
export function findBacklinks(targetPath: string, notes: { path: string; text: string }[]): Backlink[] {
  const want = normalizeDocPath(targetPath).toLowerCase();
  const out: Backlink[] = [];
  const re = /(!)?\[\[([^\]]+)\]\]/g;
  for (const note of notes) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(note.text))) {
      const target = parseLinkTarget(m[2]);
      if (target.path.toLowerCase() === want) {
        out.push({ from: note.path, kind: m[1] ? "embed" : "link", target });
      }
    }
  }
  return out;
}
