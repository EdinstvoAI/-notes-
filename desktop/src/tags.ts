// Единая система тегов для заметок (YAML frontmatter `tags: [...]`) и папок (#74).
// Только явные теги, назначенные пользователем (без автотегов из текста).
// Теги заметок хранятся прямо в .md файлах, поэтому сохраняются при перемещении, переименовании,
// синхронизации и экспорте. Теги папок хранятся отдельно и не изменяют теги дочерних файлов молча.

export function normalizeTag(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, "")
    .replace(/[,\[\]]+/g, "")
    .replace(/\s+/g, "-")
    .toLowerCase();
}

export function uniqueTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    const n = normalizeTag(t);
    if (!n || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out;
}

/** Извлекает только явно назначенные теги заметки из YAML frontmatter (`tags: [a, b]`), без автотегов из текста. */
export function parseNoteTags(markdown: string): string[] {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  if (!fm) return [];
  const line = fm[1].match(/^tags:\s*\[([^\]]*)\]/im);
  if (!line) return [];
  const found: string[] = [];
  for (const part of line[1].split(",")) {
    const t = normalizeTag(part.replace(/^["']|["']$/g, ""));
    if (t) found.push(t);
  }
  return uniqueTags(found);
}

/** Обновляет список тегов в YAML frontmatter заметки, не повреждая остальной текст и блоки. */
export function setNoteTags(markdown: string, nextTags: string[]): string {
  const tags = uniqueTags(nextTags);
  const fmRe = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/;
  const fm = fmRe.exec(markdown);
  const tagLine = `tags: [${tags.join(", ")}]`;

  if (fm) {
    const lines = fm[1].split(/\r?\n/).filter((l) => !/^tags:\s*/i.test(l.trim()));
    if (tags.length) lines.push(tagLine);
    const rest = markdown.slice(fm[0].length);
    if (!lines.length) return rest;
    return `---\n${lines.join("\n")}\n---\n${rest}`;
  }

  if (!tags.length) return markdown;
  return `---\n${tagLine}\n---\n${markdown}`;
}

/** Переименовывает явно заданный тег в frontmatter заметки, не затрагивая текст заметки. */
export function renameTagInMarkdown(markdown: string, fromRaw: string, toRaw: string): string {
  const from = normalizeTag(fromRaw);
  const to = normalizeTag(toRaw);
  if (!from || !to || from === to) return markdown;
  const cur = parseNoteTags(markdown);
  if (!cur.includes(from)) return markdown;
  const next = uniqueTags(cur.map((t) => (t === from ? to : t)));
  return setNoteTags(markdown, next);
}

/** Обновляет ключи карты тегов папок при переименовании или перемещении папки. */
export function remapFolderTags(
  map: Record<string, string[]> | undefined,
  oldPath: string,
  newPath: string,
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!map) return out;
  const prefix = `${oldPath}/`;
  for (const [k, v] of Object.entries(map)) {
    if (k === oldPath) out[newPath] = uniqueTags(v);
    else if (k.startsWith(prefix)) out[`${newPath}/${k.slice(prefix.length)}`] = uniqueTags(v);
    else out[k] = uniqueTags(v);
  }
  return out;
}
