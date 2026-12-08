// Раздел «доски» (beta) — холст в стиле FigJam со страницами, хранится в Markdown (`доски/*.md`).
// Нижняя стеклянная панель инструментов 1:1 по референсу Единство UI (885:129395):
// курсор/рука, карандаш/фломастер/маркер/ластик/стикеры в держателях, фигуры/текст, таблица/комментарий.
// Стикеры на холсте — плоские, без стекла.

import type { Api, Folder, Note } from "./api";
import { icon } from "./icons";
import { blurIn } from "./motion";

export type BoardTool =
  | "cursor" | "hand" | "pen" | "fineliner" | "marker" | "eraser"
  | "sticky" | "shape" | "text" | "table" | "comment";

export interface BoardItem {
  id: string;
  kind: "sticky" | "shape" | "text" | "table" | "comment";
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color?: string;
}

export interface BoardStroke {
  id: string;
  kind: "pen" | "fineliner" | "marker";
  color: string;
  points: [number, number][];
}

export interface BoardPage {
  id: string;
  name: string;
  items: BoardItem[];
  strokes: BoardStroke[];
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
}

const FOLDER = "доски";
const STICKY_COLORS = ["#FFE4DE", "#FFF3C4", "#DDF3E4", "#E2EEFF"];
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const uid = () => Math.random().toString(36).slice(2, 9);

/** Объёмные SVG-инструменты нижней панели по референсу 885:129395. */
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

/** Разбор Markdown-файла доски (поддерживает и старый формат без pages, и многостраничный). */
export function parseBoardMarkdown(md: string, fallbackTitle: string): BoardDoc {
  const heading = md.match(/^#\s+(.+)$/m)?.[1]?.trim() || fallbackTitle;
  const fenced = md.match(/```board\s*\n([\s\S]*?)```/);
  if (fenced) {
    try {
      const data = JSON.parse(fenced[1]) as { title?: string; pages?: BoardPage[]; items?: BoardItem[]; strokes?: BoardStroke[] };
      if (Array.isArray(data.pages) && data.pages.length) {
        return { title: data.title || heading, pages: data.pages };
      }
      return {
        title: data.title || heading,
        pages: [{ id: "p1", name: "страница 1", items: Array.isArray(data.items) ? data.items : [], strokes: Array.isArray(data.strokes) ? data.strokes : [] }],
      };
    } catch { /* битый блок */ }
  }
  return { title: heading, pages: [{ id: "p1", name: "страница 1", items: [], strokes: [] }] };
}

/** Сохранение многостраничной доски в чистый Markdown. */
export function serializeBoardMarkdown(doc: BoardDoc): string {
  const lines = [`# ${doc.title}`, ""];
  for (const p of doc.pages) {
    lines.push(`## ${p.name}`, "");
    for (const item of p.items) {
      const label = { sticky: "стикер", shape: "фигура", text: "текст", table: "таблица", comment: "комментарий" }[item.kind];
      lines.push(`- **${label}:** ${item.text.replace(/\n+/g, " / ").trim() || "…"}`);
    }
    if (p.strokes.length) lines.push(`- **штрихи:** ${p.strokes.length}`);
    lines.push("");
  }
  lines.push("```board", JSON.stringify(doc, null, 2), "```", "");
  return lines.join("\n");
}

function collectBoards(folder: Folder | null): Note[] {
  if (!folder) return [];
  const dir = folder.folders.find((f) => f.name.toLowerCase() === FOLDER);
  return dir ? dir.notes : [];
}

let activePath: string | null = null;

export function mountBoards(root: HTMLElement, sidebar: HTMLElement, host: BoardsHost) {
  let tool: BoardTool = "cursor";
  let pan = { x: 0, y: 0 };
  let zoom = 1;
  let pageIdx = 0;
  let doc: BoardDoc = {
    title: "доска",
    pages: [
      {
        id: "p1",
        name: "страница 1",
        items: [
          { id: "s1", kind: "sticky", x: 120, y: 110, w: 190, h: 130, text: "главный сценарий\nв markdown", color: STICKY_COLORS[0] },
          { id: "s2", kind: "shape", x: 370, y: 125, w: 200, h: 100, text: "хранилище .md" },
        ],
        strokes: [],
      },
      { id: "p2", name: "страница 2", items: [], strokes: [] },
    ],
  };
  let saveTimer: number | null = null;
  let dirty = false;

  const curPage = () => doc.pages[pageIdx] ?? doc.pages[0];

  const scheduleSave = () => {
    dirty = true;
    if (!activePath) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = window.setTimeout(async () => {
      saveTimer = null;
      if (!activePath || !dirty) return;
      dirty = false;
      await host.backend.write(activePath, serializeBoardMarkdown(doc)).catch(() => {});
    }, 500);
  };

  function paintSidebar() {
    const list = collectBoards(host.tree());
    sidebar.innerHTML = `
      ${list.map((n) => `<button class="row${activePath === n.path ? " selected" : ""}" style="padding-left:8px" data-board="${esc(n.path)}">${icon("board")}<span>${esc(n.title)}</span></button>`).join("")}
      <button class="row quiet-row" style="padding-left:8px" data-board-act="new">${icon("plus")}<span>новая доска</span></button>
      <hr class="pins-line" />
      <div class="beta-head"><span>страницы</span><em class="beta-tag">beta</em></div>
      ${doc.pages.map((p, i) => `<button class="row${i === pageIdx ? " selected" : ""}" style="padding-left:8px" data-bpage="${i}">${icon("file")}<span>${esc(p.name)}</span></button>`).join("")}
      <button class="row quiet-row" style="padding-left:8px" data-board-act="new-page">${icon("plus")}<span>новая страница</span></button>`;
  }

  function strokePath(pts: [number, number][]): string {
    if (!pts.length) return "";
    return "M " + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(" L ");
  }

  function paintCanvas() {
    const stage = root.querySelector<HTMLElement>(".board-stage");
    const world = root.querySelector<HTMLElement>(".board-world");
    const svg = root.querySelector<SVGSVGElement>(".board-strokes");
    const itemsLayer = root.querySelector<HTMLElement>(".board-items");
    const zoomLabel = root.querySelector<HTMLElement>(".board-zoom-val");
    if (!stage || !world || !svg || !itemsLayer) return;

    const p = curPage();
    const step = Math.max(14, Math.round(24 * zoom));
    stage.style.backgroundSize = `${step}px ${step}px`;
    stage.style.backgroundPosition = `${pan.x % step}px ${pan.y % step}px`;
    stage.dataset.tool = tool;
    world.style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`;
    if (zoomLabel) zoomLabel.textContent = `${Math.round(zoom * 100)}%`;

    svg.innerHTML = p.strokes
      .map((s) => {
        const w = s.kind === "marker" ? 16 : s.kind === "fineliner" ? 4 : 2;
        const op = s.kind === "marker" ? 0.36 : 0.92;
        return `<path data-stroke="${esc(s.id)}" d="${strokePath(s.points)}" fill="none" stroke="${esc(s.color)}" stroke-width="${w}" stroke-opacity="${op}" stroke-linecap="round" stroke-linejoin="round"/>`;
      })
      .join("");

    itemsLayer.innerHTML = p.items.map((it) => {
      const style = `left:${it.x}px;top:${it.y}px;width:${it.w}px;min-height:${it.h}px;${it.color ? `background:${esc(it.color)};` : ""}`;
      if (it.kind === "table") {
        const rows = (it.text || "колонка 1 | колонка 2\nзначение | значение").split("\n").map((r) => r.split("|").map((c) => c.trim()));
        return `<div class="board-item kind-table" data-item="${esc(it.id)}" style="${style}">
          <table>${rows.map((r, ri) => `<tr>${r.map((c) => (ri === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join("")}</tr>`).join("")}</table>
          <button class="board-item-del" data-del="${esc(it.id)}" title="удалить">×</button></div>`;
      }
      return `<div class="board-item kind-${it.kind}" data-item="${esc(it.id)}" style="${style}">
        <div class="board-item-text">${esc(it.text)}</div>
        <button class="board-item-del" data-del="${esc(it.id)}" title="удалить">×</button>
      </div>`;
    }).join("");
  }

  function paintToolbar() {
    root.querySelectorAll<HTMLElement>("[data-tool]").forEach((b) => {
      b.classList.toggle("active", b.dataset.tool === tool);
    });
  }

  function render() {
    host.onCrumb(`${doc.title} / ${curPage().name}`);
    paintSidebar();
    root.innerHTML = `
      <div class="board-root">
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
            <button class="dock-btn${tool === "shape" ? " active" : ""}" data-tool="shape" title="фигура (R)">${icon("shape")}</button>
            <button class="dock-btn${tool === "text" ? " active" : ""}" data-tool="text" title="текст (T)">${icon("text")}</button>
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

  function toWorld(stage: HTMLElement, clientX: number, clientY: number): [number, number] {
    const r = stage.getBoundingClientRect();
    return [(clientX - r.left - pan.x) / zoom, (clientY - r.top - pan.y) / zoom];
  }

  function bindStage() {
    const stage = root.querySelector<HTMLElement>(".board-stage")!;

    root.addEventListener("click", (e) => {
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
      const del = (e.target as HTMLElement).closest<HTMLElement>("[data-del]");
      if (del) {
        curPage().items = curPage().items.filter((i) => i.id !== del.dataset.del);
        paintCanvas();
        scheduleSave();
      }
    });

    stage.addEventListener("wheel", (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        zoom = Math.min(2.5, Math.max(0.4, +(zoom * (e.deltaY > 0 ? 0.92 : 1.08)).toFixed(2)));
      } else {
        pan.x -= e.deltaX;
        pan.y -= e.deltaY;
      }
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
      const finish = () => { item.text = ta.value; paintCanvas(); scheduleSave(); };
      ta.addEventListener("blur", finish);
      ta.addEventListener("keydown", (ke) => { if (ke.key === "Escape") ta.blur(); });
    });

    stage.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if ((e.target as HTMLElement).closest(".board-inline-edit, .board-item-del")) return;
      const p = curPage();

      const box = (e.target as HTMLElement).closest<HTMLElement>(".board-item");
      if (tool === "cursor" && box) {
        const item = p.items.find((i) => i.id === box.dataset.item);
        if (!item) return;
        const startX = e.clientX, startY = e.clientY, ox = item.x, oy = item.y;
        const move = (me: PointerEvent) => {
          item.x = Math.round(ox + (me.clientX - startX) / zoom);
          item.y = Math.round(oy + (me.clientY - startY) / zoom);
          box.style.left = `${item.x}px`;
          box.style.top = `${item.y}px`;
        };
        const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); scheduleSave(); };
        addEventListener("pointermove", move);
        addEventListener("pointerup", up);
        return;
      }

      if (tool === "hand" || (tool === "cursor" && !box)) {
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
        const color = tool === "marker" ? "#FFB84D" : tool === "fineliner" ? "#E54D33" : "#1D1D1F";
        const stroke: BoardStroke = { id: uid(), kind: tool, color, points: [[wx, wy]] };
        p.strokes.push(stroke);
        paintCanvas();
        const move = (me: PointerEvent) => { stroke.points.push(toWorld(stage, me.clientX, me.clientY)); paintCanvas(); };
        const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); scheduleSave(); };
        addEventListener("pointermove", move);
        addEventListener("pointerup", up);
        return;
      }

      const defaults: Record<BoardItem["kind"], Partial<BoardItem>> = {
        sticky: { w: 184, h: 128, text: "новый стикер", color: STICKY_COLORS[p.items.length % STICKY_COLORS.length] },
        shape: { w: 180, h: 96, text: "блок схемы" },
        text: { w: 200, h: 42, text: "подпись" },
        table: { w: 260, h: 92, text: "этап | статус\nидея | готово" },
        comment: { w: 210, h: 72, text: "комментарий" },
      };
      const kind = tool as BoardItem["kind"];
      const d = defaults[kind];
      p.items.push({ id: uid(), kind, x: Math.round(wx - (d.w ?? 160) / 2), y: Math.round(wy - (d.h ?? 80) / 2), w: d.w!, h: d.h!, text: d.text!, color: d.color });
      tool = "cursor";
      paintToolbar();
      paintCanvas();
      scheduleSave();
    });
  }

  async function openBoard(path: string) {
    activePath = path;
    const raw = await host.backend.read(path).catch(() => "");
    const title = path.split("/").pop()?.replace(/\.md$/i, "") ?? "доска";
    doc = parseBoardMarkdown(raw, title);
    pageIdx = 0;
    pan = { x: 0, y: 0 };
    zoom = 1;
    render();
    blurIn(root);
  }

  async function createBoard() {
    try { await host.backend.createFolder("", FOLDER); } catch { /* папка уже есть */ }
    const path = await host.backend.create(FOLDER, "новая доска");
    const title = path.split("/").pop()?.replace(/\.md$/i, "") ?? "новая доска";
    const fresh: BoardDoc = {
      title,
      pages: [{ id: "p1", name: "страница 1", items: [{ id: uid(), kind: "sticky", x: 120, y: 110, w: 190, h: 130, text: "первая мысль", color: STICKY_COLORS[0] }], strokes: [] }],
    };
    await host.backend.write(path, serializeBoardMarkdown(fresh));
    await host.reload();
    await openBoard(path);
  }

  sidebar.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-board],[data-board-act],[data-bpage]");
    if (!b || !root.isConnected) return;
    if (b.dataset.boardAct === "new") void createBoard();
    else if (b.dataset.boardAct === "new-page") {
      doc.pages.push({ id: uid(), name: `страница ${doc.pages.length + 1}`, items: [], strokes: [] });
      pageIdx = doc.pages.length - 1;
      pan = { x: 0, y: 0 };
      zoom = 1;
      render();
      scheduleSave();
    } else if (b.dataset.bpage !== undefined) {
      pageIdx = Number(b.dataset.bpage);
      pan = { x: 0, y: 0 };
      zoom = 1;
      render();
    } else if (b.dataset.board) void openBoard(b.dataset.board);
  };

  const existing = collectBoards(host.tree());
  if (existing.length && (!activePath || !existing.some((n) => n.path === activePath))) {
    void openBoard(existing[0].path);
  } else {
    render();
  }
}
