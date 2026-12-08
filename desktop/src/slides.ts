// Раздел «презентации» (beta) — папки и презентации слева, слайды в обычных Markdown-файлах (`презентации/**/*.md`).
// Переключение «показ / markdown» + плавные анимации переходов в стиле <notes>.

import type { Api, Folder, Note } from "./api";
import { icon } from "./icons";
import { blurIn } from "./motion";

export interface SlidesHost {
  backend: Api;
  tree(): Folder | null;
  reload(): Promise<void>;
  onCrumb(text: string): void;
}

const FOLDER = "презентации";
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const DEMO_DECK = `# <notes>

локальные заметки, задачи, доски и презентации

---

## почему markdown

- файлы лежат в твоей папке
- история в git без своего сервера
- открывается в любом редакторе

---

## плавные переходы

- переключение слайдов стрелками ← →
- редактирование исходника рядом
- всё в одном открытом формате`;

/** Разбивает Markdown-документ на слайды по строке `---`. */
export function splitSlides(md: string): string[] {
  const parts = md.replace(/\r\n/g, "\n").split(/\n\s*---\s*\n/).map((s) => s.trim()).filter(Boolean);
  return parts.length ? parts : ["# новый слайд"];
}

function inlineMd(text: string): string {
  return esc(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

/** Рендер одного слайда из Markdown в чистую HTML-вёрстку презентации. */
export function renderSlideHTML(slideMd: string): string {
  const lines = slideMd.split("\n");
  const out: string[] = [];
  let inList = false;
  const closeList = () => { if (inList) { out.push("</ul>"); inList = false; } };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { closeList(); continue; }
    if (line.startsWith("# ")) { closeList(); out.push(`<h1>${inlineMd(line.slice(2))}</h1>`); }
    else if (line.startsWith("## ")) { closeList(); out.push(`<h2>${inlineMd(line.slice(3))}</h2>`); }
    else if (line.startsWith("### ")) { closeList(); out.push(`<h3>${inlineMd(line.slice(4))}</h3>`); }
    else if (/^[-*]\s+/.test(line)) {
      if (!inList) { out.push("<ul>"); inList = true; }
      out.push(`<li>${inlineMd(line.replace(/^[-*]\s+/, ""))}</li>`);
    } else {
      closeList();
      out.push(`<p>${inlineMd(line)}</p>`);
    }
  }
  closeList();
  return out.join("");
}

function findRoot(folder: Folder | null): Folder | null {
  if (!folder) return null;
  return folder.folders.find((f) => f.name.toLowerCase() === FOLDER) ?? null;
}

function firstNote(folder: Folder | null): Note | null {
  if (!folder) return null;
  if (folder.notes.length) return folder.notes[0];
  for (const child of folder.folders) {
    const hit = firstNote(child);
    if (hit) return hit;
  }
  return null;
}

let activePath: string | null = null;
const expanded = new Set<string>();

export function mountSlides(root: HTMLElement, sidebar: HTMLElement, host: SlidesHost) {
  let raw = DEMO_DECK;
  let title = "презентация";
  let index = 0;
  let mode: "present" | "edit" = "present";
  let saveTimer: number | null = null;

  const slides = () => splitSlides(raw);

  const scheduleSave = () => {
    if (!activePath) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = window.setTimeout(async () => {
      saveTimer = null;
      if (activePath) await host.backend.write(activePath, raw).catch(() => {});
    }, 500);
  };

  function treeHTML(folder: Folder | null, depth = 0): string {
    if (!folder) return "";
    const pad = 8 + depth * 14;
    let html = "";
    for (const child of folder.folders) {
      const open = expanded.has(child.path);
      html += `<button class="row" style="padding-left:${pad}px" data-sfolder="${esc(child.path)}">${icon("folder")}<span>${esc(child.name)}</span></button>`;
      if (open) html += treeHTML(child, depth + 1);
    }
    for (const n of folder.notes) {
      html += `<button class="row${activePath === n.path ? " selected" : ""}" style="padding-left:${pad}px" data-deck="${esc(n.path)}">${icon("slides")}<span>${esc(n.title)}</span></button>`;
    }
    return html;
  }

  function paintSidebar() {
    const dir = findRoot(host.tree());
    const list = slides();
    sidebar.innerHTML = `
      ${treeHTML(dir)}
      <button class="row quiet-row" style="padding-left:8px" data-deck-act="new">${icon("plus")}<span>новая презентация</span></button>
      <button class="row quiet-row" style="padding-left:8px" data-deck-act="new-folder">${icon("folder")}<span>новая папка</span></button>
      <hr class="pins-line" />
      <div class="beta-head"><span>слайды</span><em class="beta-tag">beta</em></div>
      ${list.map((s, i) => {
        const label = s.split("\n")[0].replace(/^#+\s*/, "").trim() || `слайд ${i + 1}`;
        return `<button class="row${i === index ? " selected" : ""}" style="padding-left:8px" data-slide="${i}"><small class="count">${i + 1}</small><span>${esc(label)}</span></button>`;
      }).join("")}`;
  }

  function render() {
    const list = slides();
    if (index >= list.length) index = list.length - 1;
    if (index < 0) index = 0;
    host.onCrumb(activePath ? `презентации / ${title}` : "презентации");
    paintSidebar();
    root.innerHTML = `
      <div class="slides-root">
        <div class="slides-head">
          <h1>${esc(title)} <span class="beta-tag">beta</span></h1>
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
        ${mode === "present"
          ? `<div class="slide-stage"><article class="slide-card blur-in">${renderSlideHTML(list[index])}</article></div>`
          : `<textarea class="slide-editor" spellcheck="false">${esc(raw)}</textarea>`}
      </div>`;

    const ed = root.querySelector<HTMLTextAreaElement>(".slide-editor");
    if (ed) {
      ed.addEventListener("input", () => {
        raw = ed.value;
        paintSidebar();
        scheduleSave();
      });
    }
  }

  const go = (delta: number) => {
    const list = slides();
    const next = Math.max(0, Math.min(list.length - 1, index + delta));
    if (next === index) return;
    index = next;
    render();
  };

  root.onclick = (e) => {
    const m = (e.target as HTMLElement).closest<HTMLElement>("[data-smode]");
    if (m) { mode = m.dataset.smode as "present" | "edit"; render(); return; }
    const n = (e.target as HTMLElement).closest<HTMLElement>("[data-snav]");
    if (n) { go(n.dataset.snav === "next" ? 1 : -1); }
  };

  const onKey = (e: KeyboardEvent) => {
    if (!root.isConnected) { removeEventListener("keydown", onKey); return; }
    if (mode !== "present" || document.activeElement?.tagName === "TEXTAREA") return;
    if (e.key === "ArrowRight" || e.key === " ") { e.preventDefault(); go(1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
  };
  addEventListener("keydown", onKey);

  async function openDeck(path: string) {
    activePath = path;
    title = path.split("/").pop()?.replace(/\.md$/i, "") ?? "презентация";
    raw = (await host.backend.read(path).catch(() => "")) || DEMO_DECK;
    index = 0;
    render();
    blurIn(root);
  }

  async function createDeck() {
    try { await host.backend.createFolder("", FOLDER); } catch { /* папка уже есть */ }
    const path = await host.backend.create(FOLDER, "новая презентация");
    await host.backend.write(path, DEMO_DECK);
    await host.reload();
    await openDeck(path);
  }

  async function createDeckFolder() {
    try { await host.backend.createFolder("", FOLDER); } catch { /* папка уже есть */ }
    const created = await host.backend.createFolder(FOLDER, "папка");
    expanded.add(created);
    await host.reload();
    paintSidebar();
  }

  sidebar.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-deck],[data-deck-act],[data-slide],[data-sfolder]");
    if (!b || !root.isConnected) return;
    if (b.dataset.deckAct === "new") void createDeck();
    else if (b.dataset.deckAct === "new-folder") void createDeckFolder();
    else if (b.dataset.sfolder) {
      const p = b.dataset.sfolder;
      if (expanded.has(p)) expanded.delete(p); else expanded.add(p);
      paintSidebar();
    } else if (b.dataset.deck) void openDeck(b.dataset.deck);
    else if (b.dataset.slide !== undefined) { index = Number(b.dataset.slide); mode = "present"; render(); }
  };

  const first = firstNote(findRoot(host.tree()));
  if (first && !activePath) void openDeck(first.path);
  else render();
}
