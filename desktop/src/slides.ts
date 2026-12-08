// Раздел «презентации» (beta) — слайды из обычных Markdown-файлов (`презентации/*.md`),
// разделённых строкой `---` (машиночитаемый формат, открывается любым редактором).
// Плавные анимации переходов в стиле <notes> (.blurReplace / --smooth).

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

локальные заметки, задачи, доски и презентации в markdown

---

## почему markdown

- файлы лежат в твоей папке
- история в git без своего сервера
- открывается в любом редакторе

---

## плавные переходы

- переключение слайдов стрелками ← →
- редактирование исходника прямо рядом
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

function collectDecks(folder: Folder | null): Note[] {
  if (!folder) return [];
  const dir = folder.folders.find((f) => f.name.toLowerCase() === FOLDER);
  return dir ? dir.notes : [];
}

let activePath: string | null = null;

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

  function paintSidebar() {
    const decks = collectDecks(host.tree());
    const list = slides();
    sidebar.innerHTML = `
      <div class="beta-head"><span>презентации</span><em class="beta-tag">beta</em></div>
      ${decks.map((n) => `<button class="row${activePath === n.path ? " selected" : ""}" style="padding-left:8px" data-deck="${esc(n.path)}">${icon("slides")}<span>${esc(n.title)}</span></button>`).join("")}
      <button class="row quiet-row" style="padding-left:8px" data-deck-act="new">${icon("plus")}<span>новая презентация</span></button>
      <hr class="pins-line" />
      ${list.map((s, i) => {
        const label = s.split("\n")[0].replace(/^#+\s*/, "").trim() || `слайд ${i + 1}`;
        return `<button class="row${i === index ? " selected" : ""}" style="padding-left:8px" data-slide="${i}"><small class="count">${i + 1}</small><span>${esc(label)}</span></button>`;
      }).join("")}`;
  }

  function render() {
    const list = slides();
    if (index >= list.length) index = list.length - 1;
    if (index < 0) index = 0;
    host.onCrumb(activePath ? `презентации / ${title}` : "презентации · beta");
    paintSidebar();
    root.innerHTML = `
      <div class="slides-root">
        <div class="slides-head">
          <div>
            <h1>${esc(title)} <span class="beta-tag">beta</span></h1>
            <p class="slides-sub">${list.length} слайдов · markdown (разделитель ---)</p>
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

  sidebar.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-deck],[data-deck-act],[data-slide]");
    if (!b || !root.isConnected) return;
    if (b.dataset.deckAct === "new") void createDeck();
    else if (b.dataset.deck) void openDeck(b.dataset.deck);
    else if (b.dataset.slide !== undefined) { index = Number(b.dataset.slide); mode = "present"; render(); }
  };

  const existing = collectDecks(host.tree());
  if (existing.length && (!activePath || !existing.some((n) => n.path === activePath))) {
    void openDeck(existing[0].path);
  } else {
    render();
  }
}
