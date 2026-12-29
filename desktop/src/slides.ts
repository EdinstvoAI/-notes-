// Раздел «презентации» (beta) — структура 1:1 с Заметками из Figma:
// слева чистое дерево папок и презентаций (без разграничителей и лишних кнопок),
// обзор папки с карточками 184×133 и «новой папкой», а внутри презентации — понятная лента слайдов внизу
// и переключение «показ / markdown». Хранение — обычные Markdown-файлы (`презентации/**/*.md`).

import type { Api, Folder, Note } from "./api.ts";
import { renderMermaidSVG, sanitizeWidgetHTML } from "./editor.ts";
import { icon } from "./icons.ts";
import { isEditableTarget, matchShortcut } from "./hotkeys.ts";
import { renderLatexMath } from "./math.ts";
import { showMenu } from "./menu.ts";
import { blurIn } from "./motion.ts";
import { parseWidgetFile, STARTER_WIDGETS, WIDGETS_ROOT } from "./widgets.ts";

export interface SlidesHost {
  backend: Api;
  tree(): Folder | null;
  reload(): Promise<void>;
  onCrumb(text: string): void;
  onAction(fn: () => void): void;
  onCrumbClick(fn: () => void): void;
  onExportPdf?(title: string, slidesHtml: { layout: string; html: string }[]): void;
}

const ROOT = "презентации";
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const FOLDER_SHAPE = `<svg viewBox="0 0 184 133" aria-hidden="true"><path fill="currentColor" d="M20 0h42c6 0 11 3 14 8l6 10c2 3 6 5 10 5h72c11 0 20 9 20 20v70c0 11-9 20-20 20H20c-11 0-20-9-20-20V20C0 9 9 0 20 0Z"/></svg>`;

const DEMO_DECK = `<!-- layout: center -->
# новая презентация

короткий подзаголовок

---

## главная мысль

- первый пункт
- второй пункт
- третий пункт`;

export function splitSlides(md: string): string[] {
  const parts = md.replace(/\r\n/g, "\n").split(/\n\s*---\s*\n/).map((s) => s.trim()).filter(Boolean);
  return parts.length ? parts : ["# новый слайд"];
}

function inlineMd(text: string): string {
  // Сначала выделяем inline-формулы LaTeX $...$, чтобы не экранировать их MathML.
  const parts = text.split(/(\$(?!\s)[^$\n]+?(?<!\s)\$)/g);
  return parts.map((part, idx) => {
    if (idx % 2 === 1) {
      const tex = part.slice(1, -1);
      const res = renderLatexMath(tex, false);
      return res.ok ? `<span class="math-inline">${res.html}</span>` : `<span class="math-err" title="${esc(res.error)}">${esc(part)}</span>`;
    }
    return esc(part)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/\*(.+?)\*/g, "<em>$1</em>")
      .replace(/~~(.+?)~~/g, "<del>$1</del>")
      .replace(/`([^`]+)`/g, "<code>$1</code>");
  }).join("");
}

export function slideLayout(slideMd: string): "default" | "center" | "columns" | "stat" {
  const m = /<!--\s*layout:\s*(center|columns|stat)\s*-->/i.exec(slideMd);
  return m ? (m[1].toLowerCase() as "center" | "columns" | "stat") : "default";
}

const isTblRow = (l: string) => /^\s*\|?.+\|.+\|?\s*$/.test(l);
const isTblSep = (l: string) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(l);
const splitRow = (l: string) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

/** Рендер слайда Markdown (#54, #56, #71): заголовки, списки (ul/ol), цитаты, картинки, диаграммы, GFM-таблицы, LaTeX, 2 колонки и статический HTML без JS. */
export function renderSlideHTML(slideMd: string, widgetCodes?: Map<string, string>): string {
  const layout = slideLayout(slideMd);
  const cleaned = slideMd.replace(/<!--\s*layout:[\s\S]*?-->/gi, "").trim();
  // Поддержка явного разделителя колонок `:::` в макете columns (#71).
  if (layout === "columns" && /\n:::\n/.test(cleaned)) {
    const [headAndLeft, ...restCols] = cleaned.split(/\n:::\n/);
    const headMatch = /^(#{1,3}\s+.+)\n+([\s\S]*)$/.exec(headAndLeft.trim());
    const heading = headMatch ? renderSlideBody(headMatch[1], widgetCodes) : "";
    const leftBody = headMatch ? headMatch[2] : headAndLeft;
    const cols = [leftBody, ...restCols].map((c) => `<div class="slide-col">${renderSlideBody(c, widgetCodes)}</div>`).join("");
    return `${heading}<div class="slide-cols">${cols}</div>`;
  }
  return renderSlideBody(cleaned, widgetCodes);
}

function renderSlideBody(slideBody: string, widgetCodes?: Map<string, string>): string {
  const lines = slideBody.split("\n");
  const out: string[] = [];
  let listTag: "ul" | "ol" | null = null;
  const closeList = () => { if (listTag) { out.push(`</${listTag}>`); listTag = null; } };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) { closeList(); i++; continue; }

    // Блочная математика $$ ... $$
    if (line.startsWith("$$")) {
      closeList();
      if (line.endsWith("$$") && line.length > 4) {
        const res = renderLatexMath(line.slice(2, -2), true);
        out.push(res.ok ? `<div class="slide-math">${res.html}</div>` : `<div class="math-err">${esc(res.error)}</div>`);
        i++; continue;
      }
      let j = i + 1;
      const body: string[] = [];
      while (j < lines.length && !lines[j].trim().startsWith("$$")) { body.push(lines[j]); j++; }
      const res = renderLatexMath(body.join("\n"), true);
      out.push(res.ok ? `<div class="slide-math">${res.html}</div>` : `<div class="math-err">${esc(res.error)}</div>`);
      i = j < lines.length ? j + 1 : j;
      continue;
    }

    // Диаграммы, статический HTML-виджет (```mermaid/diagram/scheme/html/widget — строго без JS и сети, #54, #71)
    const fence = /^```(html|widget|mermaid|diagram|scheme)\s*$/i.exec(line);
    if (fence) {
      closeList();
      const kind = fence[1].toLowerCase();
      let j = i + 1;
      const body: string[] = [];
      while (j < lines.length && !/^```\s*$/.test(lines[j].trim())) { body.push(lines[j]); j++; }
      const rawBody = body.join("\n");
      if (kind === "mermaid" || kind === "diagram" || kind === "scheme") {
        const res = renderMermaidSVG(rawBody);
        out.push(res.ok
          ? `<div class="slide-diagram">${res.svg}</div>`
          : `<div class="math-err">схема: ${esc(res.error)}</div>`);
      } else {
        let rawHtml = rawBody;
        if (kind === "widget") {
          const id = rawHtml.match(/^(?:id|name):\s*(.+)$/im)?.[1]?.trim() ?? "";
          rawHtml = (id && widgetCodes?.get(id.toLowerCase())) || `<div style="padding:10px;opacity:.6">виджет «${esc(id || "?")}»</div>`;
        }
        const clean = sanitizeWidgetHTML(rawHtml);
        out.push(clean.ok
          ? `<div class="slide-html-widget md-html-sandbox">${clean.html}</div>`
          : `<div class="math-err">HTML-виджет: ${esc(clean.error)}</div>`);
      }
      i = j < lines.length ? j + 1 : j;
      continue;
    }

    // GFM-таблица (#54)
    if (isTblRow(line) && i + 1 < lines.length && isTblSep(lines[i + 1])) {
      closeList();
      const headers = splitRow(lines[i]);
      const aligns = splitRow(lines[i + 1]).map((c) => c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "left");
      let j = i + 2;
      const rows: string[][] = [];
      while (j < lines.length && lines[j].trim() && isTblRow(lines[j])) { rows.push(splitRow(lines[j])); j++; }
      const th = headers.map((h, k) => `<th style="text-align:${aligns[k] ?? "left"}">${inlineMd(h)}</th>`).join("");
      const trs = rows.map((r) => `<tr>${headers.map((_, k) => `<td style="text-align:${aligns[k] ?? "left"}">${inlineMd(r[k] ?? "")}</td>`).join("")}</tr>`).join("");
      out.push(`<table class="slide-table"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table>`);
      i = j;
      continue;
    }

    const img = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(line);
    if (img) {
      closeList();
      const src = img[2].trim();
      const alt = img[1].trim();
      out.push(`<figure class="slide-img"><img src="${esc(src)}" alt="${esc(alt)}" />${alt ? `<figcaption>${esc(alt)}</figcaption>` : ""}</figure>`);
      i++; continue;
    }
    if (line.startsWith("# ")) { closeList(); out.push(`<h1>${inlineMd(line.slice(2))}</h1>`); }
    else if (line.startsWith("## ")) { closeList(); out.push(`<h2>${inlineMd(line.slice(3))}</h2>`); }
    else if (line.startsWith("### ")) { closeList(); out.push(`<h3>${inlineMd(line.slice(4))}</h3>`); }
    else if (line.startsWith("> ")) { closeList(); out.push(`<blockquote>${inlineMd(line.slice(2))}</blockquote>`); }
    else if (/^[-*]\s+/.test(line)) {
      if (listTag !== "ul") { closeList(); out.push("<ul>"); listTag = "ul"; }
      out.push(`<li>${inlineMd(line.replace(/^[-*]\s+/, ""))}</li>`);
    } else if (/^\d+\.\s+/.test(line)) {
      if (listTag !== "ol") { closeList(); out.push("<ol>"); listTag = "ol"; }
      out.push(`<li>${inlineMd(line.replace(/^\d+\.\s+/, ""))}</li>`);
    } else {
      closeList();
      out.push(`<p>${inlineMd(line)}</p>`);
    }
    i++;
  }
  closeList();
  return out.join("");
}

function plural(n: number, one: string, few: string, many: string) {
  const t = n % 100;
  if (t >= 11 && t <= 14) return `${n} ${many}`;
  const d = n % 10;
  return `${n} ${d === 1 ? one : d >= 2 && d <= 4 ? few : many}`;
}

function findDir(root: Folder | null, path: string): Folder | null {
  if (!root) return null;
  const base = root.folders.find((f) => f.name.toLowerCase() === ROOT);
  if (!base) return null;
  if (!path || path === base.path) return base;
  const walk = (f: Folder): Folder | null => {
    if (f.path === path) return f;
    for (const c of f.folders) { const h = walk(c); if (h) return h; }
    return null;
  };
  return walk(base);
}

function firstNote(f: Folder | null): Note | null {
  if (!f) return null;
  if (f.notes.length) return f.notes[0];
  for (const c of f.folders) { const h = firstNote(c); if (h) return h; }
  return null;
}

let selection: { kind: "folder"; path: string } | { kind: "deck"; path: string } = { kind: "folder", path: ROOT };
const expanded = new Set<string>();
/** Открытые презентации — вкладки сверху, как у заметок. */
const openDecks: string[] = [];
const deckName = (p: string) => p.split("/").pop()?.replace(/\.md$/i, "") ?? "презентация";

export function mountSlides(root: HTMLElement, sidebar: HTMLElement, host: SlidesHost) {
  let raw = DEMO_DECK;
  let title = "презентация";
  let index = 0;
  let dir: "next" | "prev" | "none" = "none";
  let mode: "present" | "edit" = "present";
  let pickerOpen = false;
  let saveTimer: number | null = null;

  const SLIDE_TEMPLATES: { id: string; name: string; wire: string; md: string }[] = [
    {
      id: "title",
      name: "титульный",
      wire: `<div class="tpl-wire center"><i class="w-h1"></i><i class="w-sub"></i></div>`,
      md: "<!-- layout: center -->\n# заголовок слайда\n\nкороткий подзаголовок",
    },
    {
      id: "bullets",
      name: "список",
      wire: `<div class="tpl-wire"><i class="w-h2"></i><i class="w-li"></i><i class="w-li"></i><i class="w-li short"></i></div>`,
      md: "## раздел\n\n- первый пункт\n- второй пункт\n- третий пункт",
    },
    {
      id: "columns",
      name: "две колонки",
      wire: `<div class="tpl-wire"><i class="w-h2"></i><div class="w-cols"><div><i class="w-li"></i><i class="w-li short"></i></div><div><i class="w-li"></i><i class="w-li short"></i></div></div></div>`,
      md: "<!-- layout: columns -->\n## сравнение\n\n- слева: идея 1\n- слева: идея 2\n:::\n- справа: итог 1\n- справа: итог 2",
    },
    {
      id: "diagram",
      name: "схема",
      wire: `<div class="tpl-wire"><i class="w-h2"></i><div class="w-img"></div></div>`,
      md: "## архитектура\n\n```mermaid\nflowchart LR\n  A[Идея] --> B[Прототип] --> C[Релиз]\n```",
    },
    {
      id: "image",
      name: "с картинкой",
      wire: `<div class="tpl-wire"><i class="w-h2"></i><div class="w-img"></div></div>`,
      md: "## экран\n\n![подпись](https://notes.makark.ru/preview.png)",
    },
    {
      id: "stat",
      name: "цифра",
      wire: `<div class="tpl-wire center"><i class="w-stat"></i><i class="w-sub"></i></div>`,
      md: "<!-- layout: stat -->\n# 98%\n\nглавный показатель квартала",
    },
    {
      id: "quote",
      name: "цитата",
      wire: `<div class="tpl-wire center"><div class="w-quote"><i></i><i class="short"></i></div></div>`,
      md: "> Простые файлы переживут любые приложения.\n\n### — автор",
    },
    {
      id: "table",
      name: "таблица",
      wire: `<div class="tpl-wire"><i class="w-h2"></i><div class="w-tbl"><i></i><i></i><i></i><i></i></div></div>`,
      md: "## показатели\n\n| метрика | Q1 | Q2 |\n| --- | ---: | ---: |\n| скорость | 120 мс | 45 мс |\n| охват | 64% | 92% |",
    },
    {
      id: "widget",
      name: "html-виджет",
      wire: `<div class="tpl-wire"><i class="w-h2"></i><div class="w-img"></div></div>`,
      md: "## карточка\n\n```html\n<div style=\"display:flex;gap:16px\">\n  <div style=\"flex:1;padding:14px;border-radius:12px;background:rgba(229,77,51,.1)\"><b>+42%</b><div>рост</div></div>\n  <div style=\"flex:1;padding:14px;border-radius:12px;background:rgba(0,0,0,.05)\"><b>0.4 с</b><div>отклик</div></div>\n</div>\n```",
    },
  ];
  const widgetCodes = new Map<string, string>();
  const widgetMeta: { name: string; description: string }[] = [];
  let pickerView: "templates" | "widgets" = "templates";
  let widgetInsertMode: "slide" | "editor" = "slide";
  async function loadWidgetCodes() {
    widgetCodes.clear();
    widgetMeta.length = 0;
    const seen = new Set<string>();
    const dir = host.tree()?.folders.find((f) => f.name.toLowerCase() === WIDGETS_ROOT);
    if (dir) {
      for (const n of dir.notes) {
        const md = await host.backend.read(n.path).catch(() => "");
        const def = parseWidgetFile(md, n.title);
        const key = n.title.toLowerCase();
        widgetCodes.set(key, def.code);
        widgetMeta.push({ name: n.title, description: def.description || "локальный виджет" });
        seen.add(key);
      }
    }
    for (const [k, def] of Object.entries(STARTER_WIDGETS)) {
      if (!seen.has(k.toLowerCase())) {
        widgetCodes.set(k.toLowerCase(), def.code);
        widgetMeta.push({ name: def.name, description: def.description });
      }
    }
  }

  const slides = () => splitSlides(raw);

  let pendingSave: { path: string; text: string } | null = null;
  let openSeq = 0;

  const flushSave = async () => {
    const job = pendingSave;
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    pendingSave = null;
    if (job) await host.backend.write(job.path, job.text).catch(() => {});
  };

  const scheduleSave = () => {
    if (selection.kind !== "deck") return;
    pendingSave = { path: selection.path, text: raw };
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => { void flushSave(); }, 500);
  };

  /** Чистое дерево папок и презентаций слева — 1:1 с Заметками. */
  function treeHTML(f: Folder | null, depth = 0): string {
    if (!f) return "";
    const pad = 8 + depth * 16;
    let html = "";
    for (const c of f.folders) {
      const sel = selection.kind === "folder" && selection.path === c.path;
      html += `<button class="row${sel ? " selected" : ""}" style="padding-left:${pad}px" data-sfolder="${esc(c.path)}">${icon("folder")}<span>${esc(c.name)}</span></button>`;
      if (expanded.has(c.path)) html += treeHTML(c, depth + 1);
    }
    for (const n of f.notes) {
      const sel = selection.kind === "deck" && selection.path === n.path;
      html += `<button class="row${sel ? " selected" : ""}" style="padding-left:${pad}px" data-deck="${esc(n.path)}">${icon("slides")}<span>${esc(n.title)}</span></button>`;
    }
    return html;
  }

  function paintSidebar() {
    sidebar.innerHTML = `
      <div class="side-quick">
        <button class="side-quick-btn" data-deck-act="new-folder">${icon("folder")}<span>папка</span></button>
        <button class="side-quick-btn" data-deck-act="new-deck">${icon("plus")}<span>презентация</span></button>
      </div>
      ${treeHTML(findDir(host.tree(), ROOT))}`;
  }

  function renderOverview(folder: Folder | null) {
    const isRoot = !folder || folder.path === ROOT;
    const heading = isRoot ? "все презентации" : folder.name;
    const folders = folder?.folders ?? [];
    const notes = folder?.notes ?? [];
    const total = folder?.note_count ?? 0;
    host.onCrumb(isRoot ? "все презентации" : folder.path.replace(/^презентации\//, "").replaceAll("/", " / "));
    paintSidebar();
    root.innerHTML = `<div class="overview">
      <h1>${esc(heading)}</h1>
      <p class="counts">${plural(folders.length, "папка", "папки", "папок")} | ${plural(total, "презентация", "презентации", "презентаций")}</p>
      <div class="cards">
        ${folders.map((c) => `<button class="card" data-open-sfolder="${esc(c.path)}">${FOLDER_SHAPE}<b>${esc(c.name)}</b><small>${plural(c.note_count, "презентация", "презентации", "презентаций")}</small></button>`).join("")}
        <button class="card new-card" data-new-sfolder="${esc(folder?.path || ROOT)}">${FOLDER_SHAPE}${icon("plus", 24)}<b>новая папка</b></button>
      </div>
      ${notes.length ? `<h2 class="list-title">${isRoot ? "без папки" : "презентации"}</h2>` + notes.map((n) =>
        `<button class="note-row" data-open-deck="${esc(n.path)}">${icon("slides")}<span>${esc(n.title)}</span></button>`).join("") : ""}
    </div>`;
    root.onclick = (e) => {
      const f = (e.target as HTMLElement).closest<HTMLElement>("[data-open-sfolder]");
      if (f) { selection = { kind: "folder", path: f.dataset.openSfolder! }; expanded.add(selection.path); render(); blurIn(root); return; }
      const d = (e.target as HTMLElement).closest<HTMLElement>("[data-open-deck]");
      if (d) { void openDeck(d.dataset.openDeck!); return; }
      const nf = (e.target as HTMLElement).closest<HTMLElement>("[data-new-sfolder]");
      if (nf) { void createDeckFolder(nf.dataset.newSfolder!); }
    };
  }

  function renderDeck() {
    const list = slides();
    if (index >= list.length) index = list.length - 1;
    if (index < 0) index = 0;
    const rel = selection.kind === "deck" ? selection.path : "";
    host.onCrumb("");
    paintSidebar();
    root.innerHTML = `
      <div class="slides-root">
        <div class="slides-top">
          <div class="sec-tabs" role="tablist" aria-label="открытые презентации">
            ${openDecks.map((p) => `<div class="tab${p === rel ? " active" : ""}" data-open-tab="${esc(p)}"><span>${esc(deckName(p))}</span><button class="tab-close" data-close-tab="${esc(p)}" title="закрыть">×</button></div>`).join("")}
          </div>
          <div class="slides-controls">
            <div class="cal-modes">
              <button class="cal-mode${mode === "present" ? " on" : ""}" data-smode="present">показ</button>
              <button class="cal-mode${mode === "edit" ? " on" : ""}" data-smode="edit">markdown</button>
            </div>
            <button class="icon-button" data-snav="prev" title="назад">${icon("chevronLeft")}</button>
            <span class="slides-counter">${index + 1} / ${list.length}</span>
            <button class="icon-button" data-snav="next" title="вперёд">${icon("chevronRight")}</button>
          </div>
        </div>
        <div class="slides-head">
          <h1>${esc(title)}</h1>
        </div>
        ${mode === "present"
          ? `<div class="slide-stage"><article class="slide-card layout-${slideLayout(list[index])}${dir === "next" ? " slide-in-next" : dir === "prev" ? " slide-in-prev" : ""}">${renderSlideHTML(list[index], widgetCodes)}</article></div>`
          : `<div class="slide-insert-bar">
              <span class="slide-insert-lbl">вставить в слайд:</span>
              <button class="slide-tpl-btn" data-ins="h2">заголовок</button>
              <button class="slide-tpl-btn" data-ins="bullet">пункт</button>
              <button class="slide-tpl-btn" data-ins="table">таблица</button>
              <button class="slide-tpl-btn" data-ins="math">формула</button>
              <button class="slide-tpl-btn" data-ins="widget">виджет</button>
              <button class="slide-tpl-btn" data-ins="quote">цитата</button>
            </div><textarea class="slide-editor" spellcheck="false">${esc(raw)}</textarea>`}
        ${pickerOpen ? `<div class="slide-picker" role="dialog" aria-label="${pickerView === "widgets" ? "библиотека виджетов" : "выбор макета слайда"}">
          <div class="slide-picker-head">
            <span>${pickerView === "widgets" ? "выберите виджет из библиотеки" : "выберите макет нового слайда"}</span>
            <div>
              ${pickerView === "widgets" && widgetInsertMode === "slide" ? `<button class="quiet-pill" data-picker-back>назад</button>` : ""}
              <button class="quiet-pill" data-picker-close>закрыть</button>
            </div>
          </div>
          ${pickerView === "widgets"
            ? `<div class="slide-widget-list">${widgetMeta.map((w) => `<button class="slide-widget-item" data-pick-widget="${esc(w.name)}">${icon("widgets")}<div><b>${esc(w.name)}</b><small>${esc(w.description)}</small></div></button>`).join("")}</div>`
            : `<div class="slide-picker-grid">${SLIDE_TEMPLATES.map((t) => `<button class="slide-tpl-card" data-tpl="${t.id}">${t.wire}<span>${t.name}</span></button>`).join("")}</div>`}
        </div>` : ""}
        <div class="slide-strip" role="tablist" aria-label="слайды">
          ${list.map((s, i) => {
            const label = s.split("\n")[0].replace(/^#+\s*/, "").replace(/^>\s*/, "").trim() || `слайд ${i + 1}`;
            return `<button class="slide-thumb${i === index ? " active" : ""}" data-slide="${i}"><small>${i + 1}</small><span>${esc(label)}</span></button>`;
          }).join("")}
          <button class="slide-thumb slide-thumb-add${pickerOpen ? " active" : ""}" data-add-slide title="добавить слайд">${icon("plus", 14)}<span>слайд</span></button>
        </div>
      </div>`;

    const ed = root.querySelector<HTMLTextAreaElement>(".slide-editor");
    if (ed) {
      ed.addEventListener("input", () => { raw = ed.value; scheduleSave(); });
    }

    root.onclick = (e) => {
      const close = (e.target as HTMLElement).closest<HTMLElement>("[data-close-tab]");
      if (close) { closeDeck(close.dataset.closeTab!); return; }
      const tab = (e.target as HTMLElement).closest<HTMLElement>("[data-open-tab]");
      if (tab) { if (tab.dataset.openTab !== rel) void openDeck(tab.dataset.openTab!); return; }
      const m = (e.target as HTMLElement).closest<HTMLElement>("[data-smode]");
      if (m) { dir = "none"; pickerOpen = false; mode = m.dataset.smode as "present" | "edit"; renderDeck(); return; }
      if ((e.target as HTMLElement).closest("[data-spdf]")) {
        const all = slides().map((s) => ({ layout: slideLayout(s), html: renderSlideHTML(s, widgetCodes) }));
        host.onExportPdf?.(title, all);
        return;
      }
      if ((e.target as HTMLElement).closest("[data-picker-close]")) { pickerOpen = false; pickerView = "templates"; renderDeck(); return; }
      if ((e.target as HTMLElement).closest("[data-picker-back]")) { pickerView = "templates"; renderDeck(); return; }
      const pickW = (e.target as HTMLElement).closest<HTMLElement>("[data-pick-widget]");
      if (pickW) {
        const wName = pickW.dataset.pickWidget!;
        const block = `\`\`\`widget\nid: ${wName}\n\`\`\``;
        if (widgetInsertMode === "editor" && ed) {
          const chunk = `\n${block}\n`;
          const pos = ed.selectionStart ?? raw.length;
          raw = raw.slice(0, pos) + chunk + raw.slice(ed.selectionEnd ?? pos);
        } else {
          raw = `${raw.trimEnd()}\n\n---\n\n## ${wName}\n\n${block}\n`;
          index = slides().length - 1;
          dir = "next";
        }
        pickerOpen = false;
        pickerView = "templates";
        scheduleSave();
        renderDeck();
        return;
      }
      const ins = (e.target as HTMLElement).closest<HTMLElement>("[data-ins]");
      if (ins && ed) {
        if (ins.dataset.ins === "widget") {
          void loadWidgetCodes().then(() => {
            widgetInsertMode = "editor";
            pickerView = "widgets";
            pickerOpen = true;
            renderDeck();
          });
          return;
        }
        const map: Record<string, string> = {
          h2: "\n## заголовок\n",
          bullet: "\n- новый пункт",
          table: "\n| колонка 1 | колонка 2 |\n| --- | --- |\n| значение | значение |\n",
          math: "\n$$\nE = mc^2\n$$\n",
          quote: "\n> цитата\n",
        };
        const chunk = map[ins.dataset.ins!] ?? "";
        const pos = ed.selectionStart ?? raw.length;
        raw = raw.slice(0, pos) + chunk + raw.slice(ed.selectionEnd ?? pos);
        ed.value = raw;
        ed.focus();
        ed.setSelectionRange(pos + chunk.length, pos + chunk.length);
        scheduleSave();
        return;
      }
      const tpl = (e.target as HTMLElement).closest<HTMLElement>("[data-tpl]");
      if (tpl) {
        if (tpl.dataset.tpl === "widget") {
          void loadWidgetCodes().then(() => {
            widgetInsertMode = "slide";
            pickerView = "widgets";
            pickerOpen = true;
            renderDeck();
          });
          return;
        }
        const found = SLIDE_TEMPLATES.find((t) => t.id === tpl.dataset.tpl);
        raw = `${raw.trimEnd()}\n\n---\n\n${found?.md ?? "## новый слайд"}\n`;
        index = slides().length - 1;
        dir = "next";
        pickerOpen = false;
        pickerView = "templates";
        mode = "present";
        scheduleSave();
        renderDeck();
        return;
      }
      const n = (e.target as HTMLElement).closest<HTMLElement>("[data-snav]");
      if (n) { go(n.dataset.snav === "next" ? 1 : -1); return; }
      const sl = (e.target as HTMLElement).closest<HTMLElement>("[data-slide]");
      if (sl) {
        const target = Number(sl.dataset.slide);
        if (target === index && mode === "present" && !pickerOpen) return;
        dir = target > index ? "next" : target < index ? "prev" : "none";
        index = target;
        if (pickerOpen) { pickerOpen = false; renderDeck(); return; }
        if (mode === "present") patchSlide();
        else { mode = "present"; renderDeck(); }
        return;
      }
      if ((e.target as HTMLElement).closest("[data-add-slide]")) {
        pickerOpen = !pickerOpen;
        pickerView = "templates";
        renderDeck();
      }
    };
  }

  function render() {
    if (selection.kind === "folder") renderOverview(findDir(host.tree(), selection.path));
    else renderDeck();
  }

  /** Плавное перелистывание без пересоздания WebGL-кнопок вокруг слайда. */
  function patchSlide() {
    const list = slides();
    const stage = root.querySelector<HTMLElement>(".slide-stage");
    const counter = root.querySelector<HTMLElement>(".slides-counter");
    if (!stage || mode !== "present") { renderDeck(); return; }
    const cls = dir === "next" ? " slide-in-next" : dir === "prev" ? " slide-in-prev" : "";
    stage.innerHTML = `<article class="slide-card layout-${slideLayout(list[index])}${cls}">${renderSlideHTML(list[index], widgetCodes)}</article>`;
    if (counter) counter.textContent = `${index + 1} / ${list.length}`;
    root.querySelectorAll<HTMLElement>(".slide-thumb[data-slide]").forEach((el) => {
      el.classList.toggle("active", Number(el.dataset.slide) === index);
    });
  }

  const go = (delta: number) => {
    const list = slides();
    const next = Math.max(0, Math.min(list.length - 1, index + delta));
    if (next === index) return;
    dir = delta > 0 ? "next" : "prev";
    index = next;
    patchSlide();
  };

  const onKey = (e: KeyboardEvent) => {
    if (!root.isConnected) { removeEventListener("keydown", onKey); return; }
    if (matchShortcut(e, { key: "e", mod: true, shift: true }) && selection.kind === "deck") {
      e.preventDefault();
      const all = slides().map((s) => ({ layout: slideLayout(s), html: renderSlideHTML(s, widgetCodes) }));
      host.onExportPdf?.(title, all);
      return;
    }
    if (selection.kind !== "deck" || mode !== "present" || isEditableTarget(e.target) || document.activeElement?.tagName === "TEXTAREA") return;
    if (e.key === "ArrowRight" || e.key === " ") { e.preventDefault(); go(1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
  };
  addEventListener("keydown", onKey);
  const onMenuExport = () => {
    if (!root.isConnected) { removeEventListener("notes-export-pdf", onMenuExport); return; }
    if (selection.kind !== "deck") return;
    const all = slides().map((s) => ({ layout: slideLayout(s), html: renderSlideHTML(s, widgetCodes) }));
    host.onExportPdf?.(title || deckName(selection.path), all);
  };
  addEventListener("notes-export-pdf", onMenuExport);

  sidebar.oncontextmenu = (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-deck]");
    if (!row || !root.isConnected) return;
    e.preventDefault();
    e.stopPropagation();
    const deckPath = row.dataset.deck!;
    showMenu(e.clientX, e.clientY, [
      {
        label: "Экспорт в PDF…",
        run: async () => {
          await openDeck(deckPath);
          const all = slides().map((s) => ({ layout: slideLayout(s), html: renderSlideHTML(s, widgetCodes) }));
          host.onExportPdf?.(deckName(deckPath), all);
        },
      },
    ]);
  };

  async function openDeck(path: string) {
    await flushSave();
    const seq = ++openSeq;
    selection = { kind: "deck", path };
    if (!openDecks.includes(path)) openDecks.push(path);
    title = deckName(path);
    await loadWidgetCodes();
    const loaded = await host.backend.read(path).catch(() => "");
    if (seq !== openSeq || !root.isConnected) return;
    raw = loaded || DEMO_DECK;
    index = 0;
    renderDeck();
    blurIn(root);
  }

  function closeDeck(path: string) {
    void flushSave();
    const i = openDecks.indexOf(path);
    if (i < 0) return;
    openDecks.splice(i, 1);
    if (selection.kind === "deck" && selection.path !== path) { renderDeck(); return; }
    if (openDecks.length) void openDeck(openDecks[Math.min(i, openDecks.length - 1)]);
    else { selection = { kind: "folder", path: path.split("/").slice(0, -1).join("/") || ROOT }; render(); blurIn(root); }
  }

  async function createDeck() {
    await flushSave();
    const folder = selection.kind === "folder" ? selection.path : selection.path.split("/").slice(0, -1).join("/") || ROOT;
    if (!findDir(host.tree(), ROOT)) { try { await host.backend.createFolder("", ROOT); } catch { /* уже есть */ } }
    const path = await host.backend.create(folder, "новая презентация");
    await host.backend.write(path, DEMO_DECK);
    await host.reload();
    await openDeck(path);
  }

  async function createDeckFolder(parent: string) {
    if (!findDir(host.tree(), ROOT)) { try { await host.backend.createFolder("", ROOT); } catch { /* уже есть */ } }
    const created = await host.backend.createFolder(parent || ROOT, "новая папка");
    expanded.add(created);
    await host.reload();
    render();
  }

  host.onAction(() => void createDeck());
  host.onCrumbClick(() => { selection = { kind: "folder", path: ROOT }; render(); blurIn(root); });

  sidebar.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-sfolder],[data-deck],[data-deck-act]");
    if (!b || !root.isConnected) return;
    if (b.dataset.deckAct === "new-deck") { void createDeck(); return; }
    if (b.dataset.deckAct === "new-folder") {
      const parent = selection.kind === "folder" ? selection.path : selection.path.split("/").slice(0, -1).join("/") || ROOT;
      void createDeckFolder(parent);
      return;
    }
    if (b.dataset.sfolder) {
      const p = b.dataset.sfolder;
      if (expanded.has(p)) expanded.delete(p); else expanded.add(p);
      selection = { kind: "folder", path: p };
      render();
      blurIn(root);
    } else if (b.dataset.deck) {
      void openDeck(b.dataset.deck);
    }
  };

  const first = firstNote(findDir(host.tree(), ROOT));
  if (selection.kind === "folder" && first) {
    if (first.path.split("/").length > 2) expanded.add(first.path.split("/").slice(0, -1).join("/"));
    void openDeck(first.path);
  } else if (selection.kind === "deck") {
    void openDeck(selection.path);
  } else {
    render();
  }
}
