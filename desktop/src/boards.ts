// Раздел «доски» (beta) — структура 1:1 с Заметками из Figma (дерево папок слева, обзор с карточками папок
// и «новой папкой», кнопка создания справа сверху). Страницы доски — внутри зоны самого холста.
// Хранение — обычные Markdown-файлы (`доски/**/*.md`). Нижняя стеклянная панель — по 885:129395.

import type { Api, Folder, Note } from "./api.ts";
import { icon } from "./icons.ts";
import { renderLatexMath } from "./math.ts";
import { blurIn } from "./motion.ts";
import { buildWidgetIframeDoc, parseWidgetFile, WIDGETS_ROOT } from "./widgets.ts";

export type BoardTool =
  | "cursor" | "hand" | "pen" | "fineliner" | "marker" | "eraser"
  | "sticky" | "shape" | "text" | "math" | "table" | "comment";

export interface BoardItem {
  id: string;
  kind: "sticky" | "shape" | "text" | "math" | "table" | "comment" | "widget";
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color?: string;
  textColor?: string;
  strokeWidth?: number;
  rotate?: number;
  bold?: boolean;
  italic?: boolean;
}

export interface BoardStroke {
  id: string;
  kind: "pen" | "fineliner" | "marker";
  color: string;
  width?: number;
  points: [number, number][];
}

export interface BoardConnection {
  id: string;
  from: string;
  to: string;
  color?: string;
}

export interface BoardPage {
  id: string;
  name: string;
  items: BoardItem[];
  strokes: BoardStroke[];
  connections?: BoardConnection[];
}

export interface BoardDoc {
  title: string;
  pages: BoardPage[];
}

export interface BoardsHost {
  backend: Api;
  tree(): Folder | null;
  reload(): Promise<void>;
  onCrumb(text: string): void;
  onAction(fn: () => void): void;
  onCrumbClick(fn: () => void): void;
}

const ROOT = "доски";
const STICKY_COLORS = ["#FFE4DE", "#FFF3C4", "#DDF3E4", "#E2EEFF"];
const PALETTE = ["#1D1D1F", "#E54D33", "#FFB84D", "#34C759", "#3B82F6", "#A855F7", "#FFF3C4", "#FFE4DE", "#DDF3E4", "#E2EEFF"];
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const uid = () => Math.random().toString(36).slice(2, 9);

const FOLDER_SHAPE = `<svg viewBox="0 0 184 133" aria-hidden="true"><path fill="currentColor" d="M20 0h42c6 0 11 3 14 8l6 10c2 3 6 5 10 5h72c11 0 20 9 20 20v70c0 11-9 20-20 20H20c-11 0-20-9-20-20V20C0 9 9 0 20 0Z"/></svg>`;

const TOOL_ART = {
  pen: `<svg viewBox="0 0 38 56" fill="none">
    <ellipse cx="19" cy="24" rx="14" ry="5" fill="#EBEBEF"/>
    <path d="M5 24h28v32H5z" fill="url(#pg1)"/>
    <path d="M15 22V14l4-9 4 9v8" fill="#1D1D1F"/>
    <path d="M15 14l4-9 4 9h-8z" fill="#F4F4F6"/>
    <path d="M17.4 8.6L19 5l1.6 3.6h-3.2z" fill="#1D1D1F"/>
    <defs><linearGradient id="pg1" x1="5" y1="24" x2="33" y2="24" gradientUnits="userSpaceOnUse"><stop stop-color="#F6F6F8"/><stop offset=".5" stop-color="#fff"/><stop offset="1" stop-color="#EAEAEF"/></linearGradient></defs>
  </svg>`,
  fineliner: `<svg viewBox="0 0 38 56" fill="none">
    <ellipse cx="19" cy="24" rx="14" ry="5" fill="#EBEBEF"/>
    <path d="M5 24h28v32H5z" fill="url(#pg2)"/>
    <rect x="14" y="15" width="10" height="10" rx="2" fill="#E54D33"/>
    <path d="M15.5 15L19 6l3.5 9h-7z" fill="#F4F4F6"/>
    <path d="M17.8 9.2L19 6l1.2 3.2h-2.4z" fill="#E54D33"/>
    <defs><linearGradient id="pg2" x1="5" y1="24" x2="33" y2="24" gradientUnits="userSpaceOnUse"><stop stop-color="#F6F6F8"/><stop offset=".5" stop-color="#fff"/><stop offset="1" stop-color="#EAEAEF"/></linearGradient></defs>
  </svg>`,
  marker: `<svg viewBox="0 0 38 56" fill="none">
    <ellipse cx="19" cy="24" rx="14" ry="5" fill="#EBEBEF"/>
    <path d="M5 24h28v32H5z" fill="url(#pg3)"/>
    <rect x="13" y="13" width="12" height="12" rx="3" fill="#2A2A2E"/>
    <path d="M15 13l1.5-6h5L23 13h-8z" fill="#FFB84D"/>
    <defs><linearGradient id="pg3" x1="5" y1="24" x2="33" y2="24" gradientUnits="userSpaceOnUse"><stop stop-color="#F6F6F8"/><stop offset=".5" stop-color="#fff"/><stop offset="1" stop-color="#EAEAEF"/></linearGradient></defs>
  </svg>`,
  eraser: `<svg viewBox="0 0 38 56" fill="none">
    <ellipse cx="19" cy="24" rx="14" ry="5" fill="#EBEBEF"/>
    <path d="M5 24h28v32H5z" fill="url(#pg4)"/>
    <rect x="12" y="7" width="14" height="18" rx="4" fill="#D8D8DE"/>
    <rect x="12" y="17" width="14" height="8" rx="1" fill="#2A2A2E"/>
    <rect x="16" y="19.5" width="6" height="1.5" rx=".75" fill="#fff"/>
    <defs><linearGradient id="pg4" x1="5" y1="24" x2="33" y2="24" gradientUnits="userSpaceOnUse"><stop stop-color="#F6F6F8"/><stop offset=".5" stop-color="#fff"/><stop offset="1" stop-color="#EAEAEF"/></linearGradient></defs>
  </svg>`,
  sticky: `<svg viewBox="0 0 64 56" fill="none">
    <rect x="10" y="7" width="44" height="32" rx="4" transform="rotate(-3 10 7)" fill="#FFC1B4"/>
    <path d="M4 24h56v32H4z" rx="4" fill="url(#pg5)"/>
    <path d="M4 24h56" stroke="#E9E9EE"/>
    <defs><linearGradient id="pg5" x1="4" y1="24" x2="60" y2="56" gradientUnits="userSpaceOnUse"><stop stop-color="#FAFAFC"/><stop offset="1" stop-color="#F0F0F4"/></linearGradient></defs>
  </svg>`,
};

export function parseBoardMarkdown(md: string, fallbackTitle: string): BoardDoc {
  const heading = md.match(/^#\s+(.+)$/m)?.[1]?.trim() || fallbackTitle;
  const fenced = md.match(/```board\s*\n([\s\S]*?)```/);
  if (fenced) {
    try {
      const data = JSON.parse(fenced[1]) as { title?: string; pages?: BoardPage[]; items?: BoardItem[]; strokes?: BoardStroke[] };
      if (Array.isArray(data.pages) && data.pages.length) return { title: data.title || heading, pages: data.pages };
      return {
        title: data.title || heading,
        pages: [{ id: "p1", name: "страница 1", items: Array.isArray(data.items) ? data.items : [], strokes: Array.isArray(data.strokes) ? data.strokes : [] }],
      };
    } catch { /* битый блок */ }
  }
  return { title: heading, pages: [{ id: "p1", name: "страница 1", items: [], strokes: [] }] };
}

export function serializeBoardMarkdown(doc: BoardDoc): string {
  const lines = [`# ${doc.title}`, ""];
  for (const p of doc.pages) {
    lines.push(`## ${p.name}`, "");
    for (const item of p.items) {
      const label = { sticky: "стикер", shape: "фигура", text: "текст", math: "формула", table: "таблица", comment: "комментарий", widget: "виджет" }[item.kind];
      lines.push(`- **${label}:** ${item.text.replace(/\n+/g, " / ").trim() || "…"}`);
    }
    if (p.strokes.length) lines.push(`- **штрихи:** ${p.strokes.length}`);
    for (const c of p.connections ?? []) {
      const a = p.items.find((i) => i.id === c.from)?.text.split("\n")[0] || c.from;
      const b = p.items.find((i) => i.id === c.to)?.text.split("\n")[0] || c.to;
      lines.push(`- **связь:** ${a} → ${b}`);
    }
    lines.push("");
  }
  lines.push("```board", JSON.stringify(doc, null, 2), "```", "");
  return lines.join("\n");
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

let selection: { kind: "folder"; path: string } | { kind: "board"; path: string } = { kind: "folder", path: ROOT };
const expanded = new Set<string>();
/** Открытые доски — вкладки сверху, как у заметок. */
const openBoards: string[] = [];
const boardName = (p: string) => p.split("/").pop()?.replace(/\.md$/i, "") ?? "доска";

export function mountBoards(root: HTMLElement, sidebar: HTMLElement, host: BoardsHost) {
  let tool: BoardTool = "cursor";
  let pan = { x: 0, y: 0 };
  let zoom = 1;
  let pageIdx = 0;
  let selectedId: string | null = null;
  let openCommentId: string | null = null;
  let activeColor = "#E54D33";
  let draftConn: { from: string; x: number; y: number } | null = null;
  const widgetDefs = new Map<string, ReturnType<typeof parseWidgetFile>>();
  async function loadBoardWidgets() {
    const dir = host.tree()?.folders.find((f) => f.name.toLowerCase() === WIDGETS_ROOT);
    if (!dir) return;
    for (const n of dir.notes) {
      const md = await host.backend.read(n.path).catch(() => "");
      widgetDefs.set(n.title.toLowerCase(), parseWidgetFile(md, n.title));
    }
  }
  let doc: BoardDoc = {
    title: "доска",
    pages: [
      {
        id: "p1",
        name: "страница 1",
        items: [
          { id: "s1", kind: "sticky", x: 120, y: 120, w: 190, h: 130, text: "главный сценарий\nв markdown", color: STICKY_COLORS[0] },
          { id: "s2", kind: "shape", x: 370, y: 135, w: 200, h: 100, text: "хранилище .md" },
        ],
        strokes: [],
      },
      { id: "p2", name: "страница 2", items: [], strokes: [] },
    ],
  };
  let saveTimer: number | null = null;
  let pendingSave: { path: string; text: string } | null = null;
  let openSeq = 0;
  let commitInlineEdit: (() => void) | null = null;

  const curPage = () => doc.pages[pageIdx] ?? doc.pages[0];

  const flushSave = async () => {
    const job = pendingSave;
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    pendingSave = null;
    if (job) await host.backend.write(job.path, job.text).catch(() => {});
  };

  const scheduleSave = () => {
    if (selection.kind !== "board") return;
    pendingSave = { path: selection.path, text: serializeBoardMarkdown(doc) };
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => { void flushSave(); }, 500);
  };

  /** Чистое дерево папок и досок слева — 1:1 с Заметками, без лишних строк и разграничителей. */
  function treeHTML(f: Folder | null, depth = 0): string {
    if (!f) return "";
    const pad = 8 + depth * 16;
    let html = "";
    for (const c of f.folders) {
      const sel = selection.kind === "folder" && selection.path === c.path;
      html += `<button class="row${sel ? " selected" : ""}" style="padding-left:${pad}px" data-bfolder="${esc(c.path)}">${icon("folder")}<span>${esc(c.name)}</span></button>`;
      if (expanded.has(c.path)) html += treeHTML(c, depth + 1);
    }
    for (const n of f.notes) {
      const open = selection.kind === "board" && selection.path === n.path;
      html += `<button class="row" style="padding-left:${pad}px" data-board="${esc(n.path)}">${icon("board")}<span>${esc(n.title)}</span></button>`;
      // Страницы открытой доски — ветками дерева под ней, как заметки в папке.
      if (open) {
        const cp = pad + 16;
        html += doc.pages.map((p, i) => `<button class="row board-page${i === pageIdx ? " selected" : ""}" style="padding-left:${cp}px" data-bpage="${i}">${icon("file")}<span>${esc(p.name)}</span></button>`).join("");
        html += `<button class="row board-page-add" style="padding-left:${cp}px" data-bpage-add>${icon("plus")}<span>страница</span></button>`;
      }
    }
    return html;
  }

  function paintSidebar() {
    sidebar.innerHTML = `
      <div class="side-quick">
        <button class="side-quick-btn" data-board-act="new-folder">${icon("folder")}<span>папка</span></button>
        <button class="side-quick-btn" data-board-act="new-board">${icon("plus")}<span>доска</span></button>
      </div>
      ${treeHTML(findDir(host.tree(), ROOT))}`;
  }

  function strokePath(pts: [number, number][]): string {
    if (!pts.length) return "";
    return "M " + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(" L ");
  }

  function itemEdgePoint(it: BoardItem, towardX: number, towardY: number): [number, number] {
    const cx = it.x + it.w / 2, cy = it.y + it.h / 2;
    const dx = towardX - cx, dy = towardY - cy;
    if (Math.abs(dx) * it.h > Math.abs(dy) * it.w) {
      return [dx >= 0 ? it.x + it.w : it.x, cy];
    }
    return [cx, dy >= 0 ? it.y + it.h : it.y];
  }

  function connPath(x1: number, y1: number, x2: number, y2: number): string {
    const dx = (x2 - x1) * 0.45;
    return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  }

  function paintSvg() {
    const svg = root.querySelector<SVGSVGElement>(".board-strokes");
    if (!svg) return;
    const p = curPage();
    const conns = (p.connections ?? []).map((c) => {
      const a = p.items.find((i) => i.id === c.from);
      const b = p.items.find((i) => i.id === c.to);
      if (!a || !b) return "";
      const [x1, y1] = itemEdgePoint(a, b.x + b.w / 2, b.y + b.h / 2);
      const [x2, y2] = itemEdgePoint(b, a.x + a.w / 2, a.y + a.h / 2);
      const col = esc(c.color || "#86868B");
      return `<path class="board-conn" data-conn="${esc(c.id)}" d="${connPath(x1, y1, x2, y2)}" fill="none" stroke="${col}" stroke-width="2" marker-end="url(#board-arrow)"/>`;
    }).join("");
    let draft = "";
    if (draftConn) {
      const a = p.items.find((i) => i.id === draftConn!.from);
      if (a) {
        const [x1, y1] = itemEdgePoint(a, draftConn.x, draftConn.y);
        draft = `<path d="${connPath(x1, y1, draftConn.x, draftConn.y)}" fill="none" stroke="#E54D33" stroke-width="2" stroke-dasharray="6 4" marker-end="url(#board-arrow)"/>`;
      }
    }
    const strokes = p.strokes.map((s) => {
      const baseW = s.kind === "marker" ? 16 : s.kind === "fineliner" ? 4 : 2;
      const w = s.width ?? baseW;
      const op = s.kind === "marker" ? 0.36 : 0.92;
      return `<path data-stroke="${esc(s.id)}" d="${strokePath(s.points)}" fill="none" stroke="${esc(s.color)}" stroke-width="${w}" stroke-opacity="${op}" stroke-linecap="round" stroke-linejoin="round"/>`;
    }).join("");
    svg.innerHTML = `<defs><marker id="board-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 1 1 L 9 5 L 1 9 z" fill="context-stroke" /></marker></defs>${conns}${draft}${strokes}`;
  }

  let activeStrokeWidth = 2;
  let paletteTarget: "fill" | "text" = "fill";

  function paintPalette() {
    const bar = root.querySelector<HTMLElement>(".board-palette");
    if (!bar) return;
    const isDraw = tool === "pen" || tool === "fineliner" || tool === "marker";
    const show = isDraw || tool === "sticky" || tool === "shape" || tool === "text" || selectedId !== null;
    bar.hidden = !show;
    if (!show) return;
    const sel = selectedId ? curPage().items.find((i) => i.id === selectedId) : null;
    const isTextOnly = sel?.kind === "text" || (!sel && tool === "text");
    const effectiveTarget = isTextOnly ? "text" : paletteTarget;
    const cur = sel ? (effectiveTarget === "text" ? (sel.textColor ?? "#1D1D1F") : (sel.color ?? activeColor)) : activeColor;
    const dots = PALETTE.map((c) =>
      `<button class="palette-dot${c.toLowerCase() === cur.toLowerCase() ? " active" : ""}" data-color="${c}" style="background:${c}" title="${c}"></button>`
    ).join("");
    let extras = "";
    if (isDraw) {
      const widths = tool === "marker" ? [10, 16, 24] : [2, 4, 8];
      extras = `<span class="palette-sep"></span>` + widths.map((w, idx) =>
        `<button class="palette-chip${activeStrokeWidth === w ? " active" : ""}" data-stroke-w="${w}" title="толщина ${w}px">${["S", "M", "L"][idx]}</button>`
      ).join("");
    } else if (sel && sel.kind !== "comment" && sel.kind !== "widget") {
      const targetToggle = sel.kind !== "text"
        ? `<span class="palette-sep"></span><button class="palette-chip${effectiveTarget === "fill" ? " active" : ""}" data-pal-target="fill" title="цвет фона">фон</button><button class="palette-chip${effectiveTarget === "text" ? " active" : ""}" data-pal-target="text" title="цвет текста">текст</button>`
        : "";
      const strokeCtrl = sel.kind === "shape" || sel.kind === "sticky"
        ? `<span class="palette-sep"></span>${[1, 2, 4].map((w) => `<button class="palette-chip${(sel.strokeWidth ?? 1) === w ? " active" : ""}" data-item-sw="${w}" title="обводка ${w}px">${w}px</button>`).join("")}`
        : "";
      const textCtrl = `<span class="palette-sep"></span>`
        + `<button class="palette-chip${sel.bold ? " active" : ""}" data-item-style="bold" title="жирный"><b>B</b></button>`
        + `<button class="palette-chip${sel.italic ? " active" : ""}" data-item-style="italic" title="курсив"><i>I</i></button>`
        + `<button class="palette-chip" data-item-rot="-15" title="повернуть влево">↺</button>`
        + `<button class="palette-chip" data-item-rot="0" title="сбросить поворот">${sel.rotate ?? 0}°</button>`
        + `<button class="palette-chip" data-item-rot="15" title="повернуть вправо">↻</button>`;
      extras = targetToggle + strokeCtrl + textCtrl;
    }
    bar.innerHTML = dots + extras;
  }

  function paintCanvas() {
    const stage = root.querySelector<HTMLElement>(".board-stage");
    const world = root.querySelector<HTMLElement>(".board-world");
    const itemsLayer = root.querySelector<HTMLElement>(".board-items");
    const zoomLabel = root.querySelector<HTMLElement>(".board-zoom-val");
    if (!stage || !world || !itemsLayer) return;

    const p = curPage();
    const step = Math.max(14, Math.round(24 * zoom));
    stage.style.backgroundSize = `${step}px ${step}px`;
    stage.style.backgroundPosition = `${pan.x % step}px ${pan.y % step}px`;
    stage.dataset.tool = tool;
    world.style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`;
    if (zoomLabel) zoomLabel.textContent = `${Math.round(zoom * 100)}%`;

    paintSvg();
    paintPalette();

    let commentNum = 0;
    const ports = `<i class="board-port n" data-port="n" title="соединить"></i><i class="board-port e" data-port="e" title="соединить"></i><i class="board-port s" data-port="s" title="соединить"></i><i class="board-port w" data-port="w" title="соединить"></i>`;
    itemsLayer.innerHTML = p.items.map((it) => {
      const sel = it.id === selectedId ? " selected" : "";
      if (it.kind === "comment") {
        commentNum += 1;
        const opened = openCommentId === it.id;
        return `<div class="board-pin-wrap" data-item="${esc(it.id)}" style="left:${it.x}px;top:${it.y}px">
          <button class="board-pin${opened ? " open" : ""}" data-pin="${esc(it.id)}" title="комментарий">${commentNum}</button>
          ${opened ? `<div class="board-comment-pop">
            <textarea class="board-comment-text" data-comment-edit="${esc(it.id)}" placeholder="комментарий…">${esc(it.text)}</textarea>
            <div class="board-comment-acts">
              <button class="quiet-pill" data-del="${esc(it.id)}">решено</button>
              <button class="quiet-pill" data-pin-close>закрыть</button>
            </div>
          </div>` : ""}
        </div>`;
      }
      const styleParts = [
        `left:${it.x}px`,
        `top:${it.y}px`,
        `width:${it.w}px`,
        `min-height:${it.h}px`,
        it.color ? `background:${esc(it.color)}` : "",
        it.textColor ? `color:${esc(it.textColor)}` : "",
        it.strokeWidth ? `border-width:${it.strokeWidth}px` : "",
        it.rotate ? `transform:rotate(${it.rotate}deg)` : "",
        it.bold ? "font-weight:700" : "",
        it.italic ? "font-style:italic" : "",
      ].filter(Boolean);
      const style = styleParts.join(";") + ";";
      if (it.kind === "math") {
        const res = renderLatexMath(it.text || "\\sum_{i=1}^{n} x_i", true);
        return `<div class="board-item kind-math${sel}" data-item="${esc(it.id)}" style="${style}">
          ${res.ok ? res.html : `<span class="math-err">${esc(res.error)}</span>`}
          ${ports}<button class="board-item-del" data-del="${esc(it.id)}" title="удалить">×</button></div>`;
      }
      if (it.kind === "widget") {
        const wdef = widgetDefs.get(it.text.trim().toLowerCase());
        const docHtml = wdef ? buildWidgetIframeDoc(wdef, {}, `board-${it.id}`) : `<div style="font:12px system-ui;padding:10px;opacity:.6">виджет «${esc(it.text)}»</div>`;
        return `<div class="board-item kind-widget${sel}" data-item="${esc(it.id)}" style="${style}">
          <div class="board-widget-bar">${icon("widgets", 12)}<span>${esc(it.text)}</span></div>
          <iframe class="board-widget-frame" sandbox="allow-scripts" srcdoc="${esc(docHtml)}"></iframe>
          ${ports}<button class="board-item-del" data-del="${esc(it.id)}" title="удалить">×</button></div>`;
      }
      if (it.kind === "table") {
        const rows = (it.text || "колонка 1 | колонка 2\nзначение | значение").split("\n").map((r) => r.split("|").map((c) => c.trim()));
        return `<div class="board-item kind-table${sel}" data-item="${esc(it.id)}" style="${style}">
          <table>${rows.map((r, ri) => `<tr>${r.map((c) => (ri === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join("")}</tr>`).join("")}</table>
          ${ports}<button class="board-item-del" data-del="${esc(it.id)}" title="удалить">×</button></div>`;
      }
      return `<div class="board-item kind-${it.kind}${sel}" data-item="${esc(it.id)}" style="${style}">
        <div class="board-item-text">${esc(it.text)}</div>
        ${ports}<button class="board-item-del" data-del="${esc(it.id)}" title="удалить">×</button>
      </div>`;
    }).join("");
    itemsLayer.querySelectorAll<HTMLTextAreaElement>("[data-comment-edit]").forEach((ta) => {
      ta.addEventListener("input", () => {
        const it = curPage().items.find((i) => i.id === ta.dataset.commentEdit);
        if (it) { it.text = ta.value; scheduleSave(); }
      });
    });
  }

  function paintToolbar() {
    root.querySelectorAll<HTMLElement>("[data-tool]").forEach((b) => b.classList.toggle("active", b.dataset.tool === tool));
    paintPalette();
  }

  function renderOverview(folder: Folder | null) {
    const isRoot = !folder || folder.path === ROOT;
    const title = isRoot ? "все доски" : folder.name;
    const folders = folder?.folders ?? [];
    const notes = folder?.notes ?? [];
    const total = folder?.note_count ?? 0;
    host.onCrumb(isRoot ? "все доски" : folder.path.replace(/^доски\//, "").replaceAll("/", " / "));
    paintSidebar();
    root.innerHTML = `<div class="overview">
      <h1>${esc(title)}</h1>
      <p class="counts">${plural(folders.length, "папка", "папки", "папок")} | ${plural(total, "доска", "доски", "досок")}</p>
      <div class="cards">
        ${folders.map((c) => `<button class="card" data-open-bfolder="${esc(c.path)}">${FOLDER_SHAPE}<b>${esc(c.name)}</b><small>${plural(c.note_count, "доска", "доски", "досок")}</small></button>`).join("")}
        <button class="card new-card" data-new-bfolder="${esc(folder?.path || ROOT)}">${FOLDER_SHAPE}${icon("plus", 24)}<b>новая папка</b></button>
      </div>
      ${notes.length ? `<h2 class="list-title">${isRoot ? "без папки" : "доски"}</h2>` + notes.map((n) =>
        `<button class="note-row" data-open-board="${esc(n.path)}">${icon("board")}<span>${esc(n.title)}</span></button>`).join("") : ""}
    </div>`;
    root.onclick = (e) => {
      const f = (e.target as HTMLElement).closest<HTMLElement>("[data-open-bfolder]");
      if (f) { selection = { kind: "folder", path: f.dataset.openBfolder! }; expanded.add(selection.path); render(); blurIn(root); return; }
      const b = (e.target as HTMLElement).closest<HTMLElement>("[data-open-board]");
      if (b) { void openBoard(b.dataset.openBoard!); return; }
      const nf = (e.target as HTMLElement).closest<HTMLElement>("[data-new-bfolder]");
      if (nf) { void createBoardFolder(nf.dataset.newBfolder!); }
    };
  }

  function renderBoard() {
    const rel = selection.kind === "board" ? selection.path : "";
    host.onCrumb("");
    paintSidebar();
    root.innerHTML = `
      <div class="board-root">
        <div class="sec-tabs board-tabs" role="tablist" aria-label="открытые доски">
          ${openBoards.map((p) => `<div class="tab${p === rel ? " active" : ""}" data-open-tab="${esc(p)}"><span>${esc(boardName(p))}</span><button class="tab-close" data-close-tab="${esc(p)}" title="закрыть">×</button></div>`).join("")}
        </div>
        <div class="board-zoom">
          <button class="icon-button" data-zoom="out" title="отдалить">−</button>
          <span class="board-zoom-val">100%</span>
          <button class="icon-button" data-zoom="in" title="приблизить">+</button>
          <button class="quiet-pill" data-zoom="reset">1:1</button>
        </div>
        <div class="board-stage" data-tool="${tool}">
          <div class="board-world">
            <svg class="board-strokes" width="4000" height="4000" viewBox="0 0 4000 4000"></svg>
            <div class="board-items"></div>
          </div>
        </div>
        <div class="board-palette" hidden role="toolbar" aria-label="цвет"></div>
        <div class="board-dock" role="toolbar" aria-label="инструменты доски">
          <div class="board-dock-group">
            <button class="dock-btn${tool === "cursor" ? " active" : ""}" data-tool="cursor" title="курсор (V)">${icon("cursor")}</button>
            <button class="dock-btn${tool === "hand" ? " active" : ""}" data-tool="hand" title="рука (H)">${icon("hand")}</button>
          </div>
          <div class="board-dock-group draw-tools">
            <button class="dock-tool-art${tool === "pen" ? " active" : ""}" data-tool="pen" title="карандаш (P)">${TOOL_ART.pen}</button>
            <button class="dock-tool-art${tool === "fineliner" ? " active" : ""}" data-tool="fineliner" title="фломастер (F)">${TOOL_ART.fineliner}</button>
            <button class="dock-tool-art${tool === "marker" ? " active" : ""}" data-tool="marker" title="маркер (M)">${TOOL_ART.marker}</button>
            <button class="dock-tool-art${tool === "eraser" ? " active" : ""}" data-tool="eraser" title="ластик (E)">${TOOL_ART.eraser}</button>
            <button class="dock-tool-art sticky-art${tool === "sticky" ? " active" : ""}" data-tool="sticky" title="стикер (S)">${TOOL_ART.sticky}</button>
          </div>
          <div class="board-dock-group">
            <button class="dock-btn${tool === "shape" ? " active" : ""}" data-tool="shape" title="фигура (R)">${icon("shape", 18)}</button>
            <button class="dock-btn${tool === "text" ? " active" : ""}" data-tool="text" title="текст (T)">${icon("text")}</button>
            <button class="dock-btn${tool === "math" ? " active" : ""}" data-tool="math" title="формула LaTeX (M)">${icon("math")}</button>
          </div>
          <div class="board-dock-group">
            <button class="dock-btn${tool === "table" ? " active" : ""}" data-tool="table" title="таблица">${icon("table")}</button>
            <button class="dock-btn${tool === "comment" ? " active" : ""}" data-tool="comment" title="комментарий (C)">${icon("comment")}</button>
          </div>
        </div>
      </div>`;
    paintCanvas();
    bindStage();
  }

  function render() {
    if (selection.kind === "folder") renderOverview(findDir(host.tree(), selection.path));
    else renderBoard();
  }

  function toWorld(stage: HTMLElement, clientX: number, clientY: number): [number, number] {
    const r = stage.getBoundingClientRect();
    return [(clientX - r.left - pan.x) / zoom, (clientY - r.top - pan.y) / zoom];
  }

  function bindStage() {
    const stage = root.querySelector<HTMLElement>(".board-stage")!;

    root.onclick = (e) => {
      const close = (e.target as HTMLElement).closest<HTMLElement>("[data-close-tab]");
      if (close) { closeBoard(close.dataset.closeTab!); return; }
      const tab = (e.target as HTMLElement).closest<HTMLElement>("[data-open-tab]");
      if (tab) { if (selection.kind !== "board" || tab.dataset.openTab !== selection.path) void openBoard(tab.dataset.openTab!); return; }
      const t = (e.target as HTMLElement).closest<HTMLElement>("[data-tool]");
      if (t) { tool = t.dataset.tool as BoardTool; stage.dataset.tool = tool; paintToolbar(); return; }
      const z = (e.target as HTMLElement).closest<HTMLElement>("[data-zoom]");
      if (z) {
        if (z.dataset.zoom === "in") zoom = Math.min(2.5, +(zoom + 0.15).toFixed(2));
        else if (z.dataset.zoom === "out") zoom = Math.max(0.4, +(zoom - 0.15).toFixed(2));
        else { zoom = 1; pan = { x: 0, y: 0 }; }
        paintCanvas();
        return;
      }
      const col = (e.target as HTMLElement).closest<HTMLElement>("[data-color]");
      if (col) {
        activeColor = col.dataset.color!;
        if (selectedId) {
          const it = curPage().items.find((i) => i.id === selectedId);
          if (it) {
            if (it.kind === "text" || paletteTarget === "text") it.textColor = activeColor;
            else it.color = activeColor;
            scheduleSave(); paintCanvas();
          }
        } else {
          paintPalette();
        }
        return;
      }
      const palTarget = (e.target as HTMLElement).closest<HTMLElement>("[data-pal-target]");
      if (palTarget) { paletteTarget = palTarget.dataset.palTarget as "fill" | "text"; paintPalette(); return; }
      const sw = (e.target as HTMLElement).closest<HTMLElement>("[data-stroke-w]");
      if (sw) { activeStrokeWidth = Number(sw.dataset.strokeW) || 2; paintPalette(); return; }
      const itemSw = (e.target as HTMLElement).closest<HTMLElement>("[data-item-sw]");
      if (itemSw && selectedId) {
        const it = curPage().items.find((i) => i.id === selectedId);
        if (it) { it.strokeWidth = Number(itemSw.dataset.itemSw) || 1; scheduleSave(); paintCanvas(); }
        return;
      }
      const itemStyle = (e.target as HTMLElement).closest<HTMLElement>("[data-item-style]");
      if (itemStyle && selectedId) {
        const it = curPage().items.find((i) => i.id === selectedId);
        if (it) {
          if (itemStyle.dataset.itemStyle === "bold") it.bold = !it.bold;
          if (itemStyle.dataset.itemStyle === "italic") it.italic = !it.italic;
          scheduleSave(); paintCanvas();
        }
        return;
      }
      const itemRot = (e.target as HTMLElement).closest<HTMLElement>("[data-item-rot]");
      if (itemRot && selectedId) {
        const it = curPage().items.find((i) => i.id === selectedId);
        if (it) {
          const delta = Number(itemRot.dataset.itemRot);
          it.rotate = delta === 0 ? 0 : (((it.rotate ?? 0) + delta + 180) % 360) - 180;
          scheduleSave(); paintCanvas();
        }
        return;
      }
      const pin = (e.target as HTMLElement).closest<HTMLElement>("[data-pin]");
      if (pin) {
        openCommentId = openCommentId === pin.dataset.pin ? null : pin.dataset.pin!;
        paintCanvas();
        return;
      }
      if ((e.target as HTMLElement).closest("[data-pin-close]")) { openCommentId = null; paintCanvas(); return; }
      const del = (e.target as HTMLElement).closest<HTMLElement>("[data-del]");
      if (del) {
        const id = del.dataset.del!;
        const p = curPage();
        p.items = p.items.filter((i) => i.id !== id);
        if (p.connections) p.connections = p.connections.filter((c) => c.from !== id && c.to !== id);
        if (selectedId === id) selectedId = null;
        if (openCommentId === id) openCommentId = null;
        paintCanvas();
        scheduleSave();
      }
    };

    stage.addEventListener("wheel", (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) zoom = Math.min(2.5, Math.max(0.4, +(zoom * (e.deltaY > 0 ? 0.92 : 1.08)).toFixed(2)));
      else { pan.x -= e.deltaX; pan.y -= e.deltaY; }
      paintCanvas();
    }, { passive: false });

    stage.addEventListener("dblclick", (e) => {
      const box = (e.target as HTMLElement).closest<HTMLElement>(".board-item");
      if (!box) return;
      const item = curPage().items.find((i) => i.id === box.dataset.item);
      if (!item) return;
      const ta = document.createElement("textarea");
      ta.className = "board-inline-edit";
      ta.value = item.text;
      box.innerHTML = "";
      box.append(ta);
      ta.focus();
      ta.select();
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        commitInlineEdit = null;
        item.text = ta.value;
        paintCanvas();
        scheduleSave();
      };
      commitInlineEdit = finish;
      ta.addEventListener("blur", finish);
      ta.addEventListener("keydown", (ke) => { if (ke.key === "Escape") ta.blur(); });
    });

    stage.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest(".board-inline-edit, .board-item-del, .board-comment-pop, .board-pin")) return;
      if (commitInlineEdit) commitInlineEdit();
      const p = curPage();
      const port = (e.target as HTMLElement).closest<HTMLElement>(".board-port");
      if (port) {
        const fromEl = port.closest<HTMLElement>(".board-item");
        if (!fromEl) return;
        const fromId = fromEl.dataset.item!;
        const [wx, wy] = toWorld(stage, e.clientX, e.clientY);
        draftConn = { from: fromId, x: wx, y: wy };
        paintSvg();
        const move = (me: PointerEvent) => {
          const [mx, my] = toWorld(stage, me.clientX, me.clientY);
          draftConn = { from: fromId, x: mx, y: my };
          paintSvg();
        };
        const up = (ue: PointerEvent) => {
          removeEventListener("pointermove", move);
          removeEventListener("pointerup", up);
          const targetEl = document.elementFromPoint(ue.clientX, ue.clientY)?.closest<HTMLElement>(".board-item");
          const toId = targetEl?.dataset.item;
          if (toId && toId !== fromId) {
            p.connections ??= [];
            if (!p.connections.some((c) => c.from === fromId && c.to === toId)) {
              p.connections.push({ id: uid(), from: fromId, to: toId, color: activeColor });
              scheduleSave();
            }
          }
          draftConn = null;
          paintSvg();
        };
        addEventListener("pointermove", move);
        addEventListener("pointerup", up);
        return;
      }
      const box = (e.target as HTMLElement).closest<HTMLElement>(".board-item");
      if (tool === "cursor" && box) {
        const item = p.items.find((i) => i.id === box.dataset.item);
        if (!item) return;
        if (selectedId !== item.id) { selectedId = item.id; paintCanvas(); }
        const liveBox = stage.querySelector<HTMLElement>(`.board-item[data-item="${item.id}"]`) ?? box;
        const startX = e.clientX, startY = e.clientY, ox = item.x, oy = item.y;
        const move = (me: PointerEvent) => {
          item.x = Math.round(ox + (me.clientX - startX) / zoom);
          item.y = Math.round(oy + (me.clientY - startY) / zoom);
          liveBox.style.left = `${item.x}px`;
          liveBox.style.top = `${item.y}px`;
          paintSvg();
        };
        const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); scheduleSave(); };
        addEventListener("pointermove", move);
        addEventListener("pointerup", up);
        return;
      }
      if (tool === "hand" || (tool === "cursor" && !box)) {
        if (selectedId || openCommentId) { selectedId = null; openCommentId = null; paintCanvas(); }
        const startX = e.clientX, startY = e.clientY, ox = pan.x, oy = pan.y;
        const move = (me: PointerEvent) => { pan.x = ox + (me.clientX - startX); pan.y = oy + (me.clientY - startY); paintCanvas(); };
        const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); };
        addEventListener("pointermove", move);
        addEventListener("pointerup", up);
        return;
      }
      const [wx, wy] = toWorld(stage, e.clientX, e.clientY);
      if (tool === "eraser") {
        const before = p.strokes.length;
        p.strokes = p.strokes.filter((s) => !s.points.some(([px, py]) => Math.hypot(px - wx, py - wy) < 22));
        if (p.strokes.length !== before) { paintCanvas(); scheduleSave(); }
        return;
      }
      if (tool === "pen" || tool === "fineliner" || tool === "marker") {
        const color = activeColor || (tool === "marker" ? "#FFB84D" : tool === "fineliner" ? "#E54D33" : "#1D1D1F");
        const stroke: BoardStroke = { id: uid(), kind: tool, color, width: activeStrokeWidth, points: [[wx, wy]] };
        p.strokes.push(stroke);
        paintSvg();
        const move = (me: PointerEvent) => { stroke.points.push(toWorld(stage, me.clientX, me.clientY)); paintSvg(); };
        const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); scheduleSave(); };
        addEventListener("pointermove", move);
        addEventListener("pointerup", up);
        return;
      }
      const defaults: Record<BoardItem["kind"], Partial<BoardItem>> = {
        sticky: { w: 184, h: 128, text: "новый стикер", color: STICKY_COLORS.includes(activeColor) ? activeColor : STICKY_COLORS[p.items.length % STICKY_COLORS.length] },
        shape: { w: 180, h: 96, text: "блок схемы", color: undefined },
        text: { w: 200, h: 42, text: "подпись" },
        math: { w: 220, h: 72, text: "\\frac{a + b}{2} = \\sqrt{ab}" },
        table: { w: 260, h: 92, text: "этап | статус\nидея | готово" },
        comment: { w: 28, h: 28, text: "" },
        widget: { w: 280, h: 160, text: "калькулятор" },
      };
      const kind = tool as BoardItem["kind"];
      const d = defaults[kind];
      const newId = uid();
      p.items.push({ id: newId, kind, x: Math.round(wx - (d.w ?? 160) / 2), y: Math.round(wy - (d.h ?? 80) / 2), w: d.w!, h: d.h!, text: d.text!, color: d.color });
      if (kind === "comment") openCommentId = newId;
      else selectedId = newId;
      tool = "cursor";
      paintToolbar();
      paintCanvas();
      scheduleSave();
    });
  }

  async function openBoard(path: string) {
    if (commitInlineEdit) commitInlineEdit();
    await flushSave();
    const seq = ++openSeq;
    selection = { kind: "board", path };
    if (!openBoards.includes(path)) openBoards.push(path);
    await loadBoardWidgets();
    const raw = await host.backend.read(path).catch(() => "");
    if (seq !== openSeq || !root.isConnected) return;
    const title = path.split("/").pop()?.replace(/\.md$/i, "") ?? "доска";
    doc = parseBoardMarkdown(raw, title);
    pageIdx = 0;
    pan = { x: 0, y: 0 };
    zoom = 1;
    renderBoard();
    blurIn(root);
  }

  function closeBoard(path: string) {
    if (commitInlineEdit) commitInlineEdit();
    void flushSave();
    const i = openBoards.indexOf(path);
    if (i < 0) return;
    openBoards.splice(i, 1);
    if (selection.kind === "board" && selection.path !== path) { renderBoard(); return; }
    if (openBoards.length) void openBoard(openBoards[Math.min(i, openBoards.length - 1)]);
    else { selection = { kind: "folder", path: path.split("/").slice(0, -1).join("/") || ROOT }; render(); blurIn(root); }
  }

  async function createBoard() {
    if (commitInlineEdit) commitInlineEdit();
    await flushSave();
    const folder = selection.kind === "folder" ? selection.path : selection.path.split("/").slice(0, -1).join("/") || ROOT;
    if (!findDir(host.tree(), ROOT)) { try { await host.backend.createFolder("", ROOT); } catch { /* уже есть */ } }
    const path = await host.backend.create(folder, "новая доска");
    const title = path.split("/").pop()?.replace(/\.md$/i, "") ?? "новая доска";
    const fresh: BoardDoc = {
      title,
      pages: [{ id: "p1", name: "страница 1", items: [{ id: uid(), kind: "sticky", x: 120, y: 120, w: 190, h: 130, text: "первая мысль", color: STICKY_COLORS[0] }], strokes: [] }],
    };
    await host.backend.write(path, serializeBoardMarkdown(fresh));
    await host.reload();
    await openBoard(path);
  }

  async function createBoardFolder(parent: string) {
    if (!findDir(host.tree(), ROOT)) { try { await host.backend.createFolder("", ROOT); } catch { /* уже есть */ } }
    const created = await host.backend.createFolder(parent || ROOT, "новая папка");
    expanded.add(created);
    await host.reload();
    render();
  }

  host.onAction(() => void createBoard());
  host.onCrumbClick(() => { selection = { kind: "folder", path: ROOT }; render(); blurIn(root); });

  sidebar.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-bfolder],[data-board],[data-board-act],[data-bpage],[data-bpage-add]");
    if (!b || !root.isConnected) return;
    if (b.dataset.bpage !== undefined) { pageIdx = Number(b.dataset.bpage); pan = { x: 0, y: 0 }; zoom = 1; renderBoard(); return; }
    if (b.hasAttribute("data-bpage-add")) {
      doc.pages.push({ id: uid(), name: `страница ${doc.pages.length + 1}`, items: [], strokes: [] });
      pageIdx = doc.pages.length - 1;
      pan = { x: 0, y: 0 }; zoom = 1;
      renderBoard();
      scheduleSave();
      return;
    }
    if (b.dataset.boardAct === "new-board") { void createBoard(); return; }
    if (b.dataset.boardAct === "new-folder") {
      const parent = selection.kind === "folder" ? selection.path : selection.path.split("/").slice(0, -1).join("/") || ROOT;
      void createBoardFolder(parent);
      return;
    }
    if (b.dataset.bfolder) {
      const p = b.dataset.bfolder;
      if (expanded.has(p)) expanded.delete(p); else expanded.add(p);
      selection = { kind: "folder", path: p };
      render();
      blurIn(root);
    } else if (b.dataset.board) {
      void openBoard(b.dataset.board);
    }
  };

  const base = findDir(host.tree(), ROOT);
  const first = firstNote(base);
  if (selection.kind === "folder" && first) {
    if (first.path.split("/").length > 2) expanded.add(first.path.split("/").slice(0, -1).join("/"));
    void openBoard(first.path);
  } else if (selection.kind === "board") {
    void openBoard(selection.path);
  } else {
    render();
  }
}
