// Раздел «доски» (beta) — холст в стиле FigJam, хранится в обычных Markdown-файлах (`доски/*.md`).
// Нижняя стеклянная панель инструментов адаптирована из референса Единство UI (885:129395) под стиль <notes>
// с точечными иконками. Стикеры без эффекта стекла (плоские карточки).

import type { Api, Folder, Note } from "./api";
import { icon } from "./icons";
import { blurIn } from "./motion";

export type BoardTool = "cursor" | "hand" | "pen" | "marker" | "eraser" | "sticky" | "shape" | "text" | "table" | "comment";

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
  kind: "pen" | "marker";
  color: string;
  points: [number, number][];
}

export interface BoardDoc {
  title: string;
  items: BoardItem[];
  strokes: BoardStroke[];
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

/** Разбор Markdown-файла доски: читает блок ```board ... ``` и остаётся понятным в любом редакторе. */
export function parseBoardMarkdown(md: string, fallbackTitle: string): BoardDoc {
  const heading = md.match(/^#\s+(.+)$/m)?.[1]?.trim() || fallbackTitle;
  const fenced = md.match(/```board\s*\n([\s\S]*?)```/);
  if (fenced) {
    try {
      const data = JSON.parse(fenced[1]) as Partial<BoardDoc>;
      return {
        title: data.title || heading,
        items: Array.isArray(data.items) ? data.items : [],
        strokes: Array.isArray(data.strokes) ? data.strokes : [],
      };
    } catch { /* битый блок — начинаем с пустой доски */ }
  }
  return { title: heading, items: [], strokes: [] };
}

/** Сохранение доски в чистый Markdown: сверху человекочитаемое резюме, ниже машиночитаемый блок ```board. */
export function serializeBoardMarkdown(doc: BoardDoc): string {
  const lines = [`# ${doc.title}`, ""];
  for (const item of doc.items) {
    const label = { sticky: "стикер", shape: "фигура", text: "текст", table: "таблица", comment: "комментарий" }[item.kind];
    lines.push(`- **${label}:** ${item.text.replace(/\n+/g, " / ").trim() || "…"}`);
  }
  if (doc.strokes.length) lines.push(`- **штрихи:** ${doc.strokes.length}`);
  lines.push("", "```board", JSON.stringify({ title: doc.title, items: doc.items, strokes: doc.strokes }, null, 2), "```", "");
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
  let doc: BoardDoc = {
    title: "идеи и схемы",
    items: [
      { id: "s1", kind: "sticky", x: 110, y: 90, w: 190, h: 130, text: "главный сценарий\nв markdown", color: STICKY_COLORS[0] },
      { id: "s2", kind: "shape", x: 360, y: 105, w: 200, h: 100, text: "хранилище .md" },
      { id: "s3", kind: "text", x: 110, y: 270, w: 240, h: 48, text: "двойной клик — править текст" },
    ],
    strokes: [],
  };
  let saveTimer: number | null = null;
  let dirty = false;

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
      <div class="beta-head"><span>доски</span><em class="beta-tag">beta</em></div>
      ${list.map((n) => `<button class="row${activePath === n.path ? " selected" : ""}" style="padding-left:8px" data-board="${esc(n.path)}">${icon("board")}<span>${esc(n.title)}</span></button>`).join("")}
      <button class="row quiet-row" style="padding-left:8px" data-board-act="new">${icon("plus")}<span>новая доска</span></button>`;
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

    const step = Math.max(14, Math.round(24 * zoom));
    stage.style.backgroundSize = `${step}px ${step}px`;
    stage.style.backgroundPosition = `${pan.x % step}px ${pan.y % step}px`;
    stage.dataset.tool = tool;
    world.style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`;
    if (zoomLabel) zoomLabel.textContent = `${Math.round(zoom * 100)}%`;

    svg.innerHTML = doc.strokes
      .map((s) => `<path data-stroke="${esc(s.id)}" d="${strokePath(s.points)}" fill="none" stroke="${esc(s.color)}" stroke-width="${s.kind === "marker" ? 14 : 2.5}" stroke-opacity="${s.kind === "marker" ? 0.38 : 0.9}" stroke-linecap="round" stroke-linejoin="round"/>`)
      .join("");

    itemsLayer.innerHTML = doc.items.map((it) => {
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
    host.onCrumb(activePath ? `доски / ${doc.title}` : "доски · beta");
    paintSidebar();
    root.innerHTML = `
      <div class="board-root">
        <div class="board-top">
          <div class="board-title-wrap">
            <input class="board-title" value="${esc(doc.title)}" aria-label="название доски" />
            <span class="beta-tag">beta · markdown</span>
          </div>
          <div class="board-zoom">
            <button class="icon-button" data-zoom="out" title="отдалить">−</button>
            <span class="board-zoom-val">100%</span>
            <button class="icon-button" data-zoom="in" title="приблизить">+</button>
            <button class="quiet-pill" data-zoom="reset">1:1</button>
          </div>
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
          <div class="board-dock-group">
            <button class="dock-btn${tool === "pen" ? " active" : ""}" data-tool="pen" title="карандаш (P)">${icon("pen")}</button>
            <button class="dock-btn${tool === "marker" ? " active" : ""}" data-tool="marker" title="маркер (M)">${icon("marker")}</button>
            <button class="dock-btn${tool === "eraser" ? " active" : ""}" data-tool="eraser" title="ластик (E)">${icon("eraser")}</button>
            <button class="dock-btn dock-sticky${tool === "sticky" ? " active" : ""}" data-tool="sticky" title="стикер (S)">${icon("sticky")}</button>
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
    const titleInput = root.querySelector<HTMLInputElement>(".board-title")!;
    titleInput.addEventListener("input", () => { doc.title = titleInput.value; host.onCrumb(`доски / ${doc.title}`); scheduleSave(); });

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
        doc.items = doc.items.filter((i) => i.id !== del.dataset.del);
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
      const item = doc.items.find((i) => i.id === box.dataset.item);
      if (!item) return;
      const ta = document.createElement("textarea");
      ta.className = "board-inline-edit";
      ta.value = item.text;
      box.innerHTML = "";
      box.append(ta);
      ta.focus();
      ta.select();
      const finish = () => {
        item.text = ta.value;
        paintCanvas();
        scheduleSave();
      };
      ta.addEventListener("blur", finish);
      ta.addEventListener("keydown", (ke) => { if (ke.key === "Escape") ta.blur(); });
    });

    stage.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if ((e.target as HTMLElement).closest(".board-inline-edit, .board-item-del")) return;

      // Перетаскивание элемента в режиме курсора
      const box = (e.target as HTMLElement).closest<HTMLElement>(".board-item");
      if (tool === "cursor" && box) {
        const item = doc.items.find((i) => i.id === box.dataset.item);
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

      // Панорамирование (рука или клик по пустому фону в режиме курсора)
      if (tool === "hand" || (tool === "cursor" && !box)) {
        const startX = e.clientX, startY = e.clientY, ox = pan.x, oy = pan.y;
        const move = (me: PointerEvent) => { pan.x = ox + (me.clientX - startX); pan.y = oy + (me.clientY - startY); paintCanvas(); };
        const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); };
        addEventListener("pointermove", move);
        addEventListener("pointerup", up);
        return;
      }

      const [wx, wy] = toWorld(stage, e.clientX, e.clientY);

      // Ластик: удаляет ближайший штрих
      if (tool === "eraser") {
        const before = doc.strokes.length;
        doc.strokes = doc.strokes.filter((s) => !s.points.some(([px, py]) => Math.hypot(px - wx, py - wy) < 22));
        if (doc.strokes.length !== before) { paintCanvas(); scheduleSave(); }
        return;
      }

      // Рисование карандашом или маркером
      if (tool === "pen" || tool === "marker") {
        const stroke: BoardStroke = {
          id: uid(),
          kind: tool,
          color: tool === "marker" ? "#E54D33" : "#1D1D1F",
          points: [[wx, wy]],
        };
        doc.strokes.push(stroke);
        paintCanvas();
        const move = (me: PointerEvent) => {
          stroke.points.push(toWorld(stage, me.clientX, me.clientY));
          paintCanvas();
        };
        const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); scheduleSave(); };
        addEventListener("pointermove", move);
        addEventListener("pointerup", up);
        return;
      }

      // Добавление элемента (стикер / фигура / текст / таблица / комментарий)
      const defaults: Record<BoardItem["kind"], Partial<BoardItem>> = {
        sticky: { w: 184, h: 128, text: "новый стикер", color: STICKY_COLORS[doc.items.length % STICKY_COLORS.length] },
        shape: { w: 180, h: 96, text: "блок схемы" },
        text: { w: 200, h: 42, text: "подпись" },
        table: { w: 260, h: 92, text: "этап | статус\nидея | готово" },
        comment: { w: 210, h: 72, text: "комментарий" },
      };
      const kind = tool as BoardItem["kind"];
      const d = defaults[kind];
      doc.items.push({ id: uid(), kind, x: Math.round(wx - (d.w ?? 160) / 2), y: Math.round(wy - (d.h ?? 80) / 2), w: d.w!, h: d.h!, text: d.text!, color: d.color });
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
      items: [{ id: uid(), kind: "sticky", x: 120, y: 100, w: 190, h: 130, text: "первая мысль", color: STICKY_COLORS[0] }],
      strokes: [],
    };
    await host.backend.write(path, serializeBoardMarkdown(fresh));
    await host.reload();
    await openBoard(path);
  }

  sidebar.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-board],[data-board-act]");
    if (!b || !root.isConnected) return;
    if (b.dataset.boardAct === "new") void createBoard();
    else if (b.dataset.board) void openBoard(b.dataset.board);
  };

  const existing = collectBoards(host.tree());
  if (existing.length && (!activePath || !existing.some((n) => n.path === activePath))) {
    void openBoard(existing[0].path);
  } else {
    render();
  }
}
