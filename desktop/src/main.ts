// Главный экран — порт `NotesWindow.swift`: шапка из планок, три капсулы, стеклянный лист,
// путь капсулой, дерево слева, раздел справа. Окно 1200×760, сжимается до 820.

import { api, type Api, type Folder, type Note } from "./api";
import { os } from "./platform";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { lockApi, showUnlock } from "./lock";
import { blurIn, leaving } from "./motion";
export type { Note };
import { icon, type Glyph } from "./icons";
import { drawSlats, startLaunchScene } from "./slats";
import { startGlass, refreshGlass } from "./glass";
import { bindMarkdown, editorHTML, setLinkResolver, setWidgetResolver } from "./editor";
import { parseLinkTarget } from "./links";
import { closeSearch, openSearch, searchShown } from "./search";
import { isEditableTarget, matchShortcut } from "./hotkeys";
import { isReservedRootFolderName, isServiceRootFolder, reservedFolderWarning } from "./service-folders";
import { normalizeTag, parseNoteTags, remapFolderTags, setNoteTags, uniqueTags } from "./tags";
import { isSectionEnabled, normalizeDisabledSections } from "./sections";
import { showMenu, type MenuItem } from "./menu";
import { enableDrag, enableFileDrop, type DragHost } from "./drag";
import type { WidgetDef } from "./widgets";
import { languageFor, setLanguage } from "./i18n";
import type { Prefs } from "./api";

const WIDGETS_ROOT = "виджеты";
const exportPdf = async (opts: { title: string; kind: "note" | "slides"; markdown?: string; slides?: { layout: string; html: string }[] }) => {
  const { openPdfExport } = await import("./pdf");
  openPdfExport(opts);
};

type Section = "notes" | "tasks" | "calendar" | "video" | "boards" | "slides" | "widgets" | "safe" | "sync" | "mcp" | "settings";
type Selection = { kind: "folder"; path: string } | { kind: "note"; path: string } | { kind: "file"; path: string };

const SECTIONS: { id: Section; title: string; glyph: Glyph }[] = [
  { id: "notes", title: "заметки", glyph: "notes" },
  { id: "tasks", title: "задачи", glyph: "taskDone" },
  { id: "calendar", title: "календарь", glyph: "calendar" },
  { id: "video", title: "видео", glyph: "video" },
  { id: "boards", title: "доски", glyph: "board" },
  { id: "slides", title: "презентации", glyph: "slides" },
  { id: "widgets", title: "виджеты", glyph: "widgets" },
  { id: "safe", title: "пароли", glyph: "key" },
  // Синхронизация — своим разделом, статус в шапке не кликается (мак, 03.11.2026).
  { id: "sync", title: "синхронизация", glyph: "git" },
  { id: "mcp", title: "mcp", glyph: "spark" },
  { id: "settings", title: "настройки", glyph: "settings" },
];

const state = {
  section: "notes" as Section,
  tree: null as Folder | null,
  selection: { kind: "folder", path: "" } as Selection,
  expanded: new Set<string>(),
  text: "",
  saved: Date.now(),
  tabs: [] as string[],
  pins: [] as string[],
  /** Папка, в которой сейчас вписывают имя новой папки. */
  naming: null as string | null,
  /** Активный фильтр по тегу в разделе «заметки» (#74). */
  activeTag: null as string | null,
};
const noteTagsCache = new Map<string, string[]>();
function allKnownTags(): string[] {
  const all: string[] = [];
  for (const list of noteTagsCache.values()) all.push(...list);
  for (const list of Object.values(prefs.folderTags ?? {})) all.push(...list);
  return uniqueTags(all).sort();
}

let backend: Api;
const app = document.getElementById("app")!;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

// ——— тема: светлая/тёмная по системе, можно принудить ?theme=dark ———
const forced = new URLSearchParams(location.search).get("theme");
if (forced === "dark" || forced === "light") document.documentElement.dataset.theme = forced;
const isDark = () =>
  document.documentElement.dataset.theme === "dark" ||
  (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);

// ——— каркас окна: рисуется один раз, дальше меняются только части ———
app.innerHTML = `
  <canvas class="slats"></canvas>
  <header data-tauri-drag-region class="topbar arrive" style="transition-delay:.05s">
    <div data-tauri-drag-region class="group brand">
      <button class="logo" data-go="home">&lt;notes&gt;</button>
      <button class="search">${icon("search")}<span>поиск</span><kbd class="keycap">${os("Ctrl K", "⌘K")}</kbd></button>
    </div>
    <nav data-tauri-drag-region class="group sections"></nav>
    <div data-tauri-drag-region class="group sync">${icon("git")}<span class="sync-text">без git</span></div>
  </header>
  <div class="sidebar-sheet arrive" style="transition-delay:.12s"></div>
  <div class="sheet arrive" style="transition-delay:.15s"></div>
  <button class="crumb arrive" style="transition-delay:.2s"></button>
  <aside class="sidebar arrive" style="transition-delay:.2s"></aside>
  <main class="content arrive" style="transition-delay:.25s">
    <div class="actions"></div>
    <div class="page"></div>
  </main>`;

startGlass();

const $ = <T extends HTMLElement>(s: string) => app.querySelector<T>(s)!;
const slats = $<HTMLCanvasElement>(".slats");
const nav = $(".sections");
const crumb = $(".crumb");
const sidebar = $(".sidebar");
const actions = $(".actions");
let page = $(".page");

let slatsDark: boolean | null = null;
let slatsWidth = 0;
function paintSlats(force = false) {
  const w = app.clientWidth;
  const dark = isDark();
  if (!w) return;
  if (!force && slatsDark === dark && slatsWidth === w) return;
  // Смена темы: старые планки гаснут поверх новых за 0,5 с (ThemeCrossfade), а не меняются рывком.
  if (slatsDark !== null && slatsDark !== dark && slats.width) {
    const ghost = document.createElement("canvas");
    ghost.width = slats.width; ghost.height = slats.height;
    ghost.className = "slats slats-out";
    ghost.getContext("2d")!.drawImage(slats, 0, 0);
    slats.after(ghost);
    setTimeout(() => ghost.remove(), 500);
  }
  slatsDark = dark;
  slatsWidth = w;
  drawSlats(slats, w, 92, dark);
  // Капсулы шапки — жидкое стекло поверх только что нарисованных планок (glass.ts).
  requestAnimationFrame(refreshGlass);
}

// Шапка сжимается по очереди, как на маке: сначала текст синхронизации (значок остаётся), потом
// гибрид — значки и слово только у выбранного, потом одни значки. Ширину не считаем по формуле
// (на маке так и вышла кривая капсула), а меряем: влезло ли то, что нарисовано.
const topbar = $(".topbar");
// Подпись, которая вернулась в шапку, проявляется из размытия (.transition(.blurReplace) у подписи на маке).
const labelShown = new Map<string, boolean>();
function revealLabels(left = new Map<string, number>()) {
  nav.querySelectorAll<HTMLElement>(".section").forEach((b) => {
    const label = b.querySelector("span")!;
    const on = getComputedStyle(label).display !== "none";
    if (on && labelShown.get(b.dataset.section!) === false) blurIn(label);
    // Ушедшая подпись — копией в размытие, на том месте, где стояла.
    if (!on && labelShown.get(b.dataset.section!) && left.has(b.dataset.section!)) {
      const ghost = document.createElement("i");
      ghost.className = "label-out";
      ghost.textContent = label.textContent;
      ghost.style.left = `${left.get(b.dataset.section!)}px`;
      b.append(ghost);
      setTimeout(() => ghost.remove(), 350);
    }
    labelShown.set(b.dataset.section!, on);
  });
}
const FITS = ["full", "nosync", "hybrid", "icons"] as const;
void document.fonts.ready.then(() => fitHeader());
function fitHeader() {
  const left = new Map<string, number>();
  nav.querySelectorAll<HTMLElement>(".section").forEach((b) => { const l = b.querySelector("span")!; if (l.offsetWidth) left.set(b.dataset.section!, l.offsetLeft); });
  for (const fit of FITS) {
    topbar.dataset.fit = fit;
    // Сначала ужимаем синхронизацию и подписи разделов, и только в icons даём сжиматься поиску.
    const inner = topbar.clientWidth - 34;
    const brand = topbar.querySelector<HTMLElement>(".brand")!;
    const secs = topbar.querySelector<HTMLElement>(".sections")!;
    const sync = topbar.querySelector<HTMLElement>(".sync")!;
    const need = brand.offsetWidth + 15 + secs.offsetWidth + 15 + sync.offsetWidth;
    if (need <= inner + 0.5) break;
  }
  movePill();
  revealLabels(left);
}
let resizeFrame = 0;
new ResizeObserver(() => {
  // Скрытое или свёрнутое окно даёт размер 0×0 — не сжимаем шапку и не обнуляем навигацию (#35).
  if (!app.clientWidth || !app.clientHeight) return;
  if (resizeFrame) return;
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = 0;
    if (!app.clientWidth || !app.clientHeight) return;
    paintSlats(); fitHeader(); refreshGlass();
  });
}).observe(app);
const restoreWindow = () => {
  if (document.hidden || !app.clientWidth || !app.clientHeight) return;
  requestAnimationFrame(() => {
    renderNav(); paintSlats(); fitHeader(); refreshGlass();
  });
};
document.addEventListener("visibilitychange", restoreWindow);
window.addEventListener("focus", restoreWindow);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  // Системная смена темы — тоже наплывом, как ThemeCrossfade на маке (только если выбрана системная тема).
  if (!forced && prefs.theme !== "light" && prefs.theme !== "dark") {
    animateTheme();
    applyPrefs(prefs);
  }
});

// ——— шапка ———
function renderNav() {
  // Кнопки строим один раз и дальше только переключаем: так подсветка едет, а линза стекла
  // (glass.ts живёт внутри капсулы) не выкидывается — из-за innerHTML капсула пропадала.
  const built = nav.querySelectorAll(".section").length === SECTIONS.length;
  if (!built) {
    nav.innerHTML = `<span class="nav-hover"></span><span class="nav-pill"></span>` + SECTIONS.map((s) => `
    <button class="section" data-section="${s.id}">
      ${icon(s.glyph)}<span>${s.title}</span>
    </button>`).join("");
  }
  const disabled = new Set(normalizeDisabledSections(prefs.disabledSections));
  nav.querySelectorAll<HTMLElement>(".section").forEach((b) => {
    const id = b.dataset.section ?? "";
    const off = disabled.has(id);
    b.hidden = off;
    b.style.display = off ? "none" : "";
    b.classList.toggle("active", !off && id === state.section);
  });
  revealLabels();
}

// Наведение — одна плашка на группу, переезжает между кнопками (matchedGeometryEffect «hover» на маке), а в
// узкой шапке под значком сразу всплывает название (hoverHint): системная подсказка ждёт секунду.
const hint = document.createElement("div");
hint.className = "hover-hint";
document.body.append(hint);
function showHint(el: HTMLElement | null, text = "") {
  hint.classList.toggle("shown", !!el && !!text);
  if (!el || !text) return;
  hint.textContent = text;
  const r = el.getBoundingClientRect();
  // Под кнопкой у края окна плашка уходила за край и обрезалась (issue #11): держим её в окне с отступом 8.
  const half = hint.offsetWidth / 2, margin = 8;
  hint.style.left = `${Math.min(Math.max(r.left + r.width / 2, half + margin), innerWidth - half - margin)}px`;
  hint.style.top = `${r.bottom + 8}px`;
}
nav.addEventListener("mouseover", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>(".section");
  const hover = nav.querySelector<HTMLElement>(".nav-hover");
  if (!b || !hover) return;
  const first = !hover.classList.contains("shown");
  hover.style.transition = first ? "opacity .25s var(--smooth)" : "";
  hover.style.transform = `translateX(${b.offsetLeft}px)`;
  hover.style.width = `${b.offsetWidth}px`;
  hover.classList.toggle("shown", !b.classList.contains("active"));
  const compact = getComputedStyle(b.querySelector("span")!).display === "none";
  showHint(compact ? b : null, b.querySelector("span")!.textContent ?? "");
});
const syncBox = app.querySelector<HTMLElement>(".topbar .sync")!;
// Синхронизация без текста (узкая шапка) — статус подсказкой при наведении, как у мака.
syncBox.addEventListener("mouseenter", () => { const t = syncBox.querySelector<HTMLElement>(".sync-text")!; if (getComputedStyle(t).display === "none") showHint(syncBox, t.textContent ?? ""); });
syncBox.addEventListener("mouseleave", () => showHint(null));
nav.addEventListener("mouseleave", () => { nav.querySelector(".nav-hover")?.classList.remove("shown"); showHint(null); });
nav.addEventListener("click", () => { nav.querySelector(".nav-hover")?.classList.remove("shown"); showHint(null); });

// Подсветка раздела едет к новому, как withAnimation(.smooth(0.45)) на маке, а не перескакивает.
let pillAt: string | null = null;
function movePill(animate = true) {
  const pill = nav.querySelector<HTMLElement>(".nav-pill");
  const on = nav.querySelector<HTMLElement>(".section.active");
  if (!pill || !on) return;
  pill.style.transition = animate && pillAt !== null && pillAt !== state.section ? "" : "none";
  pill.style.transform = `translateX(${on.offsetLeft}px)`;
  pill.style.width = `${on.offsetWidth}px`;
  pillAt = state.section;
}

// ——— дерево ———
// Папка, раскрытая этим кликом: её строки въезжают (.unfold), остальные рисуются как есть.
let unfolding: string | null = null;
function findFolder(path: string, node = state.tree): Folder | null {
  if (!node) return null;
  if (node.path === path) return node;
  for (const f of node.folders) {
    const hit = findFolder(path, f);
    if (hit) return hit;
  }
  return null;
}

function rows(folder: Folder, depth: number): string {
  const pad = 8 + depth * 18;
  let html = state.naming === folder.path
    ? `<label class="row naming" style="padding-left:${pad}px">${icon("folder")}<input class="new-folder" placeholder="новая папка" spellcheck="false"></label>`
    : "";
  for (const f of folder.folders) {
    if (isServiceRootFolder(f.name, depth)) continue;
    const selected = state.selection.kind === "folder" && state.selection.path === f.path;
    html += `<button class="row${selected ? " selected" : ""}" style="padding-left:${pad}px" data-folder="${esc(f.path)}">
      ${icon("folder")}<span>${esc(f.name)}</span></button>`;
    if (state.expanded.has(f.path)) html += `<div class="fold${f.path === unfolding ? " unfold" : ""}" data-of="${esc(f.path)}">${rows(f, depth + 1)}</div>`;
  }
  for (const f of folder.files) {
    const selected = state.selection.kind === "file" && state.selection.path === f.path;
    html += `<button class="row file${selected ? " selected" : ""}" style="padding-left:${pad}px" data-file="${esc(f.path)}">
      ${icon("file")}<span>${esc(f.name)}</span></button>`;
  }
  for (const n of folder.notes) {
    const selected = state.selection.kind === "note" && state.selection.path === n.path;
    html += `<button class="row${selected ? " selected" : ""}" style="padding-left:${pad}px" data-note="${esc(n.path)}">
      ${icon("file")}<span>${esc(n.title)}</span></button>`;
  }
  return html;
}

function renderSidebar() {
  if (state.section === "notes") {
    // Закреплённые — над деревом, через линию (как на маке).
    const pins = state.pins.map((p) => {
      const selected = state.selection.kind === "note" && state.selection.path === p;
      return `<button class="row${selected ? " selected" : ""}" style="padding-left:8px" data-note="${esc(p)}" data-pinned>
        ${icon("file")}<span>${esc(p.split("/").pop()!.replace(/\.md$/, ""))}</span></button>`;
    }).join("");
    sidebar.innerHTML = (pins ? pins + `<hr class="pins-line">` : "") + (state.tree ? rows(state.tree, 0) : "");
    const input = sidebar.querySelector<HTMLInputElement>(".new-folder");
    if (input) {
      input.focus();
      let finished = false;
      const done = async (create: boolean) => {
        if (finished) return;
        finished = true;
        const parent = state.naming;
        state.naming = null;
        if (create && parent !== null && input.value.trim()) {
          const folderName = input.value.trim();
          if (isReservedRootFolderName(parent, folderName)) {
            toast(reservedFolderWarning(folderName));
            renderSidebar();
            return;
          }
          try {
            const path = await backend.createFolder(parent, folderName);
            undoable("новая папка", () => backend.trash(path));
            state.tree = await backend.tree();
            if (parent) state.expanded.add(parent);
            state.selection = { kind: "folder", path };
            render();
            return;
          } catch (e) {
            toast(`не удалось создать папку: ${e}`);
          }
        }
        renderSidebar();
      };
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); void done(true); }
        if (e.key === "Escape") { e.preventDefault(); void done(false); }
      });
      input.addEventListener("blur", () => void done(true), { once: true });
    }
  } else if (state.section === "tasks") {
    // Фильтры рисует сам экран задач (tasks.ts).
  } else if (state.section === "calendar") {
    // Список календарей рисует экран календаря (calendar.ts).
  } else {
    sidebar.innerHTML = "";
  }
}

// ——— путь ———
function crumbText(): string {
  if (state.section === "notes") {
    const path = state.selection.path.replace(/\.md$/, "");
    return path ? path.split("/").join(" / ") : "все заметки";
  }
  return SECTIONS.find((s) => s.id === state.section)!.title;
}

// ——— раздел ———
const plural = (n: number, one: string, few: string, many: string) => {
  const d = n % 10, h = n % 100;
  return d === 1 && h !== 11 ? one : d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
};

function when(seconds: number): string {
  const date = new Date(seconds * 1000);
  const time = date.toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" });
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return `сегодня в ${time}`;
  return `${date.toLocaleDateString("ru", { day: "numeric", month: "short" })} в ${time}`;
}

const folderSvg = `<svg viewBox="0 0 184 133" aria-hidden="true"><path fill="currentColor" d="M0 20 A20 20 0 0 1 20 0 H42.9 A20 20 0 0 1 62.9 20 V10.5 A20 20 0 0 0 82.9 30.5 H164 A20 20 0 0 1 184 50.5 V113 A20 20 0 0 1 164 133 H20 A20 20 0 0 1 0 113 Z"/></svg>`;

function overviewHTML(folder: Folder): string {
  const root = folder.path === "";
  const baseFolders = root ? folder.folders.filter((f) => !isServiceRootFolder(f.name, 0)) : folder.folders;
  const fTags = folder.path ? uniqueTags(prefs.folderTags?.[folder.path] ?? []) : [];
  const allTags = allKnownTags();
  const tagFilterBar = allTags.length ? `<div class="tag-bar tag-filter-bar">
    ${allTags.map((t) => `<button class="tag-chip${state.activeTag === t ? " on" : ""}" data-tag-filter="${esc(t)}">#${esc(t)}</button>`).join("")}
    ${state.activeTag ? `<button class="note-qbtn" data-tag-clear>сбросить</button>` : ""}
  </div>` : "";
  const folderTagBar = folder.path ? `<div class="tag-bar">
    ${fTags.map((t) => `<span class="tag-chip">#${esc(t)}<button class="tag-x" data-tag-rm-folder="${esc(folder.path)}" data-tag-val="${esc(t)}" title="снять тег">×</button></span>`).join("")}
    <button class="note-qbtn" data-tag-add-folder="${esc(folder.path)}">+ тег</button>
  </div>` : "";
  const visibleFolders = state.activeTag
    ? baseFolders.filter((f) => uniqueTags(prefs.folderTags?.[f.path] ?? []).includes(state.activeTag!))
    : baseFolders;
  const visibleNotes = state.activeTag
    ? folder.notes.filter((n) => (noteTagsCache.get(n.path) ?? []).includes(state.activeTag!) || fTags.includes(state.activeTag!))
    : folder.notes;
  const visibleNoteCount = state.activeTag
    ? visibleNotes.length
    : root
      ? folder.notes.length + baseFolders.reduce((sum, f) => sum + f.note_count, 0)
      : folder.note_count;
  return `<div class="overview overview-fixed">
    <header class="overview-head">
      <h1>${root ? "все заметки" : esc(folder.name)}</h1>
      <div class="counts">${visibleFolders.length} ${plural(visibleFolders.length, "папка", "папки", "папок")} | ${visibleNoteCount} ${plural(visibleNoteCount, "заметка", "заметки", "заметок")}</div>
      ${folderTagBar}
      ${root ? tagFilterBar : ""}
    </header>
    <div class="overview-scroll">
      <div class="cards">${visibleFolders.map((f) => {
        const st = uniqueTags(prefs.folderTags?.[f.path] ?? []);
        const badge = st.length ? `<div class="card-tags">${st.slice(0, 3).map((t) => `<span>#${esc(t)}</span>`).join("")}</div>` : "";
        return `
        <button class="card" data-folder="${esc(f.path)}">${folderSvg}<b>${esc(f.name)}</b>
          <small>${f.note_count} ${plural(f.note_count, "заметка", "заметки", "заметок")}</small>${badge}</button>`;
      }).join("")}
        <button class="card new-card" data-new-folder="${esc(folder.path)}">${folderSvg}${icon("plus", 24)}<b>новая папка</b></button>
      </div>
      ${visibleNotes.length ? `<div class="list-title">${root ? "без папки" : "заметки"}</div>
        ${visibleNotes.map((n: Note) => `<button class="note-row" data-note="${esc(n.path)}">${icon("file")}
          <span>${esc(n.title)}</span><small>${when(n.modified)}</small></button>`).join("")}` : ""}
    </div>
  </div>`;
}

function words(text: string) {
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

function noteHTML(path: string): string {
  const title = path.split("/").pop()!.replace(/\.md$/, "");
  const n = words(state.text);
  const nTags = parseNoteTags(state.text);
  noteTagsCache.set(path, nTags);
  const tagBar = `<div class="tag-bar">
    ${nTags.map((t) => `<span class="tag-chip">#${esc(t)}<button class="tag-x" data-tag-rm-note="${esc(path)}" data-tag-val="${esc(t)}" title="снять тег">×</button></span>`).join("")}
    <button class="note-qbtn" data-tag-add-note="${esc(path)}">+ тег</button>
  </div>`;
  return `<article class="note">
    <header class="note-head">
      <input class="note-title" value="${esc(title)}" placeholder="без названия" spellcheck="false">
      <div class="note-meta">изменено ${when(state.saved / 1000)} · ${n} ${plural(n, "слово", "слова", "слов")}</div>
      ${tagBar}
      <div class="note-quick-bar">
        <button class="note-qbtn" data-note-ins="table">+ таблица</button>
        <button class="note-qbtn" data-note-ins="diagram">+ схема</button>
        <button class="note-qbtn" data-note-ins="params">+ параметры</button>
        <button class="note-qbtn" data-note-ins="math">+ формула</button>
        <button class="note-qbtn" data-note-ins="photo">+ фото</button>
        <button class="note-qbtn" data-note-ins="widget">+ виджет</button>
      </div>
    </header>
    <div class="note-scroll">${editorHTML(state.text)}</div>
  </article>`;
}


let intelligenceReady = false;
function renderActions() {
  const buttons: [Glyph, string, string][] =
    state.section === "notes" ? [["microphone", "надиктовать", "dictate"], ["file", "новая заметка из шаблона", "templates"], ["newNote", "новая заметка", "new-note"]]
    : state.section === "tasks" ? [["microphone", "надиктовать", "dictate"], ["plus", "новая задача", "new-task"]]
    : state.section === "video" && backend.inTauri ? [["plus", "добавить видео или аудио", "add-video"]]
    : [];
  if (state.section === "notes" && state.selection.kind === "note" && prefs.intelligence && intelligenceReady) buttons.unshift(["spark", "кратко", "summary"]);
  actions.innerHTML = buttons.map(([g, help, act]) =>
    `<button class="icon-button" title="${help}" data-act="${act}">${icon(g)}</button>`).join("");
}

function contentHTML(): string {
  if (!state.tree) {
    return `<div class="placeholder"><h1>папка с заметками</h1>
      <p>Выберите папку: заметки останутся обычными файлами Markdown, а мак откроет ту же папку.</p>
      <button class="primary" data-act="pick">выбрать папку</button></div>`;
  }
  switch (state.section) {
    case "notes":
      if (state.selection.kind === "file") return `<div class="preview-root" data-path="${esc(state.selection.path)}"></div>`;
      return state.selection.kind === "note" ? noteHTML(state.selection.path)
        : overviewHTML(findFolder(state.selection.path) ?? state.tree);
    case "tasks": return `<div class="tasks-root"></div>`;
    case "calendar": return `<div class="cal-root"></div>`;
    case "video": return `<div class="video-root"></div>`;
    case "boards": return `<div class="boards-root"></div>`;
    case "slides": return `<div class="slides-root"></div>`;
    case "widgets": return `<div class="widgets-root"></div>`;
    case "safe": return `<div class="safe-root"></div>`;
    case "sync": return `<div class="sync-root"></div>`;
    case "mcp": return `<div class="mcp-root"></div>`;
    case "settings": return `<div class="settings-root"></div>`;
  }
}

// Смена раздела или заметки: старое уходит в размытие, новое из него проявляется — как на маке.
let lastKey = "";
let tasksScreen: { focusNew(): void } | null = null;
let sectionAction: (() => void) | null = null;
let sectionCrumbClick: (() => void) | null = null;
// Просмотр файла из хранилища (как Quick Look на маке): картинки, PDF, видео и аудио — прямо в листе;
// остальное (Word, Excel…) — «открыть в программе».
async function mountPreview(targetPage: HTMLElement = page) {
  const box = targetPage.querySelector<HTMLElement>(".preview-root");
  if (!box) return;
  const path = box.dataset.path!;
  const ext = path.split(".").pop()!.toLowerCase();
  const name = esc(path.split("/").pop()!);
  let media = "";
  if (backend.inTauri) {
    const { convertFileSrc, invoke } = await import("@tauri-apps/api/core");
    const src = convertFileSrc(await invoke<string>("absolute", { path }));
    if (["png", "jpg", "jpeg", "gif", "webp", "svg", "heic", "tiff"].includes(ext)) media = `<img src="${src}" alt="${name}">`;
    else if (ext === "pdf") media = `<iframe src="${src}" title="${name}"></iframe>`;
    else if (["mp4", "mov", "m4v"].includes(ext)) media = `<video src="${src}" controls></video>`;
    else if (["mp3", "m4a", "wav", "aiff", "flac"].includes(ext)) media = `<audio src="${src}" controls></audio>`;
    else if (["txt", "csv"].includes(ext)) media = `<pre>${esc(await backend.read(path).catch(() => ""))}</pre>`;
  }
  box.innerHTML = `<div class="preview"><h1>${name}</h1>
    <div class="video-actions"><button class="pill" data-act="open-default">открыть в программе</button></div>
    <div class="preview-body">${media || `<p class="video-sub">просмотра для этого файла нет</p>`}</div></div>`;
  box.querySelector("[data-act=open-default]")?.addEventListener("click", async () => {
    if (backend.inTauri) await (await import("@tauri-apps/api/core")).invoke("open_default", { path });
  });
}

async function mountSection(targetPage: HTMLElement) {
  void mountPreview(targetPage);
  const cal = targetPage.querySelector<HTMLElement>(".cal-root");
  if (cal) { const { mountCalendar } = await import("./calendar"); if (cal.isConnected) mountCalendar(cal, sidebar, { backend, openNote, tasks: visibleTasks }); return; }
  const tasks = targetPage.querySelector<HTMLElement>(".tasks-root");
  if (tasks) { const { mountTasks } = await import("./tasks"); if (tasks.isConnected) tasksScreen = mountTasks(tasks, sidebar, { backend, openNote, tasks: visibleTasks, onFilter: (t) => (crumb.textContent = t), undoable }); return; }
  tasksScreen = null;
  const video = targetPage.querySelector<HTMLElement>(".video-root");
  if (video) { const { mountVideo } = await import("./video"); if (video.isConnected) await mountVideo(video, sidebar, { openNote, reload, onCrumb: (t) => (crumb.textContent = t), inTauri: backend.inTauri }); return; }
  sectionAction = null;
  sectionCrumbClick = null;
  const boards = targetPage.querySelector<HTMLElement>(".boards-root");
  if (boards) {
    const { mountBoards } = await import("./boards");
    if (!boards.isConnected) return;
    mountBoards(boards, sidebar, {
      backend, tree: () => state.tree, reload, onCrumb: setSectionCrumb,
      onAction: (fn) => (sectionAction = fn), onCrumbClick: (fn) => (sectionCrumbClick = fn),
    });
    return;
  }
  const slides = targetPage.querySelector<HTMLElement>(".slides-root");
  if (slides) {
    const { mountSlides } = await import("./slides");
    if (!slides.isConnected) return;
    mountSlides(slides, sidebar, {
      backend, tree: () => state.tree, reload, onCrumb: setSectionCrumb,
      onAction: (fn) => (sectionAction = fn), onCrumbClick: (fn) => (sectionCrumbClick = fn),
      onExportPdf: (title, list) => void exportPdf({ title, kind: "slides", slides: list }),
    });
    return;
  }
  const widgets = targetPage.querySelector<HTMLElement>(".widgets-root");
  if (widgets) {
    const { mountWidgets } = await import("./widgets");
    if (!widgets.isConnected) return;
    mountWidgets(widgets, sidebar, {
      backend, tree: () => state.tree, reload: async () => { await reload(); await syncWidgetCache(); }, onCrumb: setSectionCrumb,
    });
    return;
  }
  const sync = targetPage.querySelector<HTMLElement>(".sync-root");
  if (sync) {
    const { mountSync } = await import("./sync");
    if (!sync.isConnected) return;
    await mountSync(sync, sidebar, { inTauri: backend.inTauri, error: () => syncError,
      pushNow: async () => { syncError = null; await syncWithGithub(); void refreshSync(); },
      hasRemote: async () => (await backend.githubStatus()).remote !== null,
      lastPush: () => prefs.lastSync ?? null,
      reload: async () => { await reload(); if (state.selection.kind === "note") state.text = await backend.read(state.selection.path).catch(() => ""); } });
    return;
  }
  const safeRoot = targetPage.querySelector<HTMLElement>(".safe-root");
  if (safeRoot) {
    const { mountSafe } = await import("./safe");
    if (!safeRoot.isConnected) return;
    await mountSafe(safeRoot, sidebar, { inTauri: backend.inTauri, prefs: () => prefs,
      setPrefs: async (p) => { applyPrefs(p); await backend.setPrefs(p); } });
    return;
  }
  const mcp = targetPage.querySelector<HTMLElement>(".mcp-root");
  if (mcp) {
    const { mountMcp } = await import("./mcp");
    if (!mcp.isConnected) return;
    await mountMcp(mcp, sidebar, { inTauri: backend.inTauri, prefs: () => prefs,
      setPrefs: async (p) => { applyPrefs(p); await backend.setPrefs(p); }, folders: () => (state.tree?.folders ?? []).map((f) => f.name) });
    return;
  }
  const settings = targetPage.querySelector<HTMLElement>(".settings-root");
  if (settings) {
    const { mountSettings } = await import("./settings");
    if (!settings.isConnected) return;
    await mountSettings(settings, sidebar, { backend, onCrumb: (t) => (crumb.textContent = t), apply: applyPrefs,
      pickVault: async () => {
        const tree = await backend.pickVault();
        if (tree) {
          noteTagsCache.clear(); noteTextCache.clear();
          state.tree = tree; state.tabs = []; state.activeTag = null; state.expanded.clear();
          state.selection = { kind: "folder", path: "" };
          await reload();
        }
        render();
      },
      ensureFolder, refreshSync, sync: async () => { await syncWithGithub(); await refreshSync(); }, askInput });
  }
}

let renderSeq = 0;
function renderContent() {
  const key = `${state.section}:${state.selection.kind}:${state.selection.path}:${!!state.tree}`;
  const html = contentHTML();
  if (key === lastKey) { page.innerHTML = html; bindEditor(); void mountSection(page); return; }
  lastKey = key;
  const seq = ++renderSeq;
  const old = page;
  const next = document.createElement("div");
  next.className = "page entering";
  next.innerHTML = html;
  old.after(next);
  page = next;
  bindEditor();
  // Сначала полностью монтируем раздел (DOM готов), затем плавный GPU-кроссфейд без рывка и резкости.
  void mountSection(next).then(() => {
    if (seq !== renderSeq || !next.isConnected) { next.remove(); return; }
    old.classList.add("leaving");
    requestAnimationFrame(() => next.classList.remove("entering"));
    setTimeout(() => {
      old.remove();
      // Убираем возможные осиротевшие .page при серии быстрых переключений разделов.
      for (const p of document.querySelectorAll<HTMLElement>(".content > .page")) {
        if (p !== page) p.remove();
      }
    }, 180);
  });
}

/** Капсула пути прячется, когда её место занимают вкладки открытого или шапка календаря: одна верхняя строка во всех разделах. */
function syncCrumbVisibility() {
  const tabsShown = state.section === "notes" && state.tabs.length > 0;
  crumb.hidden = tabsShown || !crumb.textContent;
}
function setSectionCrumb(text: string) {
  crumb.textContent = text;
  syncCrumbVisibility();
}

function render() {
  renderNav();
  fitHeader();
  crumb.textContent = crumbText();
  renderTabs();
  renderSidebar();
  renderActions();
  renderContent();
}

// ——— редактор: автосохранение через полсекунды тишины ———
let saveTimer = 0;
let pendingSave: { path: string; text: string } | null = null;
async function flushPendingSave() {
  if (!pendingSave) return;
  clearTimeout(saveTimer);
  saveTimer = 0;
  const item = pendingSave;
  pendingSave = null;
  await backend.write(item.path, item.text);
  if (state.selection.kind === "note" && state.selection.path === item.path) {
    state.saved = Date.now();
  }
}

/** Модалка ввода текста вместо window.prompt (работает в любом WebView, выровненные кнопки #101). */
function askInput(label: string, initial = ""): Promise<string | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "ask-overlay";
    overlay.innerHTML = `<div class="ask-modal" role="dialog" aria-modal="true">
      <div class="ask-title">${esc(label)}</div>
      <input class="ask-field" type="text" value="${esc(initial)}">
      <div class="ask-btns">
        <button class="ask-btn ask-cancel" type="button">отмена</button>
        <button class="ask-btn ask-ok" type="button">готово</button>
      </div>
    </div>`;
    document.body.append(overlay);
    const input = overlay.querySelector<HTMLInputElement>(".ask-field")!;
    const close = (val: string | null) => { overlay.remove(); resolve(val); };
    overlay.querySelector(".ask-cancel")!.addEventListener("click", () => close(null));
    overlay.querySelector(".ask-ok")!.addEventListener("click", () => close(input.value));
    overlay.addEventListener("click", (ev) => { if (ev.target === overlay) close(null); });
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); close(input.value); }
      else if (ev.key === "Escape") { ev.preventDefault(); close(null); }
    });
    requestAnimationFrame(() => { input.focus(); input.select(); });
  });
}

function bindEditor() {
  const editor = page.querySelector<HTMLElement>(".note-text");
  const title = page.querySelector<HTMLInputElement>(".note-title");
  if (!editor || !title || state.selection.kind !== "note") return;
  editor.spellcheck = prefs.spellcheck ?? true;
  bindMarkdown(editor, (text) => {
    state.text = text;
    const path = state.selection.path;
    noteTextCache.set(path, text);
    pendingSave = { path, text };
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(async () => {
      saveTimer = 0;
      const item = pendingSave;
      pendingSave = null;
      if (!item) return;
      await backend.write(item.path, item.text);
      if (state.selection.kind === "note" && state.selection.path === item.path) {
        state.saved = Date.now();
        const meta = page.querySelector(".note-meta");
        const n = words(item.text);
        if (meta) meta.textContent = `изменено ${when(state.saved / 1000)} · ${n} ${plural(n, "слово", "слова", "слов")}`;
      }
    }, 500);
  });
  // Заголовок — имя файла: Enter или уход фокуса переименовывают файл.
  const rename = async () => {
    const from = state.selection.path;
    const next = title.value.trim();
    if (!next || next === from.split("/").pop()!.replace(/\.md$/, "")) { title.value = from.split("/").pop()!.replace(/\.md$/, ""); return; }
    try {
      await flushPendingSave();
      const to = await backend.rename(from, next);
      state.tabs = state.tabs.map((p) => (p === from ? to : p));
      state.pins = state.pins.map((p) => (p === from ? to : p));
      await backend.setPins(state.pins);
      state.selection = { kind: "note", path: to };
      state.tree = await backend.tree();
      lastKey = `${state.section}:note:${to}:true`;
      title.value = to.split("/").pop()!.replace(/\.md$/, "");
      renderSidebar(); renderTabs(); crumb.textContent = crumbText();
    } catch {
      title.value = from.split("/").pop()!.replace(/\.md$/, "");
    }
  };
  title.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); editor.focus(); } });
  title.addEventListener("blur", rename);
  if (!state.text) title.select();
}

// ——— вкладки открытых заметок: капсулы в стиле пути, выбранная ярче, крестик при наведении ———
const tabsBar = document.createElement("div");
tabsBar.className = "tabs";
$(".content").prepend(tabsBar);

function renderTabs() {
  const show = state.section === "notes" && state.tabs.length > 0;
  tabsBar.hidden = !show;
  syncCrumbVisibility();
  if (!show) return;
  tabsBar.innerHTML = state.tabs.map((p) => {
    const active = state.selection.kind === "note" && state.selection.path === p;
    return `<div class="tab${active ? " active" : ""}" data-tab="${esc(p)}"><span>${esc(p.split("/").pop()!.replace(/\.md$/, ""))}</span>
      <button class="tab-close" data-close="${esc(p)}" title="закрыть">×</button></div>`;
  }).join("");
}

function closeTab(path: string) {
  const i = state.tabs.indexOf(path);
  if (i < 0) return;
  state.tabs.splice(i, 1);
  if (state.selection.kind !== "note" || state.selection.path !== path) { renderTabs(); return; }
  if (state.tabs.length) void openNote(state.tabs[Math.min(i, state.tabs.length - 1)]);
  else { state.selection = { kind: "folder", path: path.split("/").slice(0, -1).join("/") }; render(); }
}

const noteTextCache = new Map<string, string>();
setLinkResolver((path) => {
  const exact = noteTextCache.get(path);
  if (exact !== undefined) return exact;
  const lower = path.toLowerCase();
  for (const [k, v] of noteTextCache.entries()) {
    if (k.toLowerCase() === lower || k.toLowerCase().endsWith(`/${lower}`)) return v;
  }
  return undefined;
});

async function preloadEmbedSources(markdown: string) {
  const re = /^!\[\[([^\]]+)\]\]$/gm;
  const targets = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown))) {
    const p = parseLinkTarget(m[1]).path;
    if (p && !noteTextCache.has(p)) targets.add(p);
  }
  if (!targets.size) return;
  await Promise.all([...targets].map(async (p) => {
    try {
      const txt = await backend.read(p);
      noteTextCache.set(p, txt);
    } catch { /* удалённый или отсутствующий источник — покажет ошибку в блоке */ }
  }));
}

async function openNote(path: string) {
  await flushPendingSave();
  state.text = await backend.read(path);
  noteTextCache.set(path, state.text);
  await preloadEmbedSources(state.text);
  state.saved = (findNote(path)?.modified ?? Date.now() / 1000) * 1000;
  state.selection = { kind: "note", path };
  state.section = "notes";
  if (!state.tabs.includes(path)) state.tabs.push(path);
  render();
}

function findNote(path: string, node = state.tree): Note | null {
  if (!node) return null;
  return node.notes.find((n) => n.path === path) ?? node.folders.map((f) => findNote(path, f)).find(Boolean) ?? null;
}

// ——— клики ———
app.addEventListener("click", async (e) => {
  const linkEl = (e.target as HTMLElement).closest<HTMLElement>("[data-wikilink], [data-embed-open]");
  if (linkEl) {
    e.preventDefault();
    const targetPath = linkEl.dataset.wikilink ?? linkEl.dataset.embedOpen ?? "";
    if (targetPath) {
      try {
        await openNote(targetPath);
      } catch {
        toast(`документ не найден: ${targetPath}`);
      }
    }
    return;
  }
  const el = (e.target as HTMLElement).closest<HTMLElement>("button");
  const tab = (e.target as HTMLElement).closest<HTMLElement>(".tab");
  if (el?.dataset.close) { closeTab(el.dataset.close); return; }
  if (tab && !el) { await openNote(tab.dataset.tab!); return; }
  if (!el) return;
  if (el.dataset.tagFilter) {
    state.activeTag = state.activeTag === el.dataset.tagFilter ? null : el.dataset.tagFilter;
    if (state.activeTag && state.tree) {
      const notesToIndex: Note[] = [];
      const walk = (f: Folder) => { notesToIndex.push(...f.notes); f.folders.forEach(walk); };
      walk(state.tree);
      await Promise.all(notesToIndex.filter((n) => !noteTagsCache.has(n.path)).slice(0, 120).map(async (n) => {
        try { noteTagsCache.set(n.path, parseNoteTags(await backend.read(n.path))); } catch { /* ignore */ }
      }));
    }
    lastKey = "";
    render();
    return;
  }
  if (el.dataset.tagClear !== undefined) {
    state.activeTag = null;
    lastKey = "";
    render();
    return;
  }
  if (el.dataset.tagAddNote && state.selection.kind === "note") {
    const existing = allKnownTags();
    const raw = await askInput(existing.length ? `Новый тег (уже есть: ${existing.join(", ")}):` : "Введите тег:", "");
    const tag = normalizeTag(raw ?? "");
    if (!tag) return;
    const cur = parseNoteTags(state.text);
    clearTimeout(saveTimer); saveTimer = 0; pendingSave = null;
    state.text = setNoteTags(state.text, [...cur, tag]);
    noteTagsCache.set(state.selection.path, parseNoteTags(state.text));
    await backend.write(state.selection.path, state.text);
    lastKey = "";
    render();
    return;
  }
  if (el.dataset.tagRmNote && el.dataset.tagVal && state.selection.kind === "note") {
    const cur = parseNoteTags(state.text).filter((t) => t !== el.dataset.tagVal);
    clearTimeout(saveTimer); saveTimer = 0; pendingSave = null;
    state.text = setNoteTags(state.text, cur);
    noteTagsCache.set(state.selection.path, cur);
    await backend.write(state.selection.path, state.text);
    lastKey = "";
    render();
    return;
  }
  if (el.dataset.tagAddFolder) {
    const folderPath = el.dataset.tagAddFolder;
    const existing = allKnownTags();
    const raw = await askInput(existing.length ? `Тег для папки (уже есть: ${existing.join(", ")}):` : "Введите тег для папки:", "");
    const tag = normalizeTag(raw ?? "");
    if (!tag) return;
    const nextMap = { ...(prefs.folderTags ?? {}) };
    nextMap[folderPath] = uniqueTags([...(nextMap[folderPath] ?? []), tag]);
    const nextPrefs = { ...prefs, folderTags: nextMap };
    await backend.setPrefs(nextPrefs);
    applyPrefs(nextPrefs);
    lastKey = "";
    render();
    return;
  }
  if (el.dataset.tagRmFolder && el.dataset.tagVal) {
    const folderPath = el.dataset.tagRmFolder;
    const nextMap = { ...(prefs.folderTags ?? {}) };
    nextMap[folderPath] = (nextMap[folderPath] ?? []).filter((t) => t !== el.dataset.tagVal);
    if (!nextMap[folderPath].length) delete nextMap[folderPath];
    const nextPrefs = { ...prefs, folderTags: nextMap };
    await backend.setPrefs(nextPrefs);
    applyPrefs(nextPrefs);
    lastKey = "";
    render();
    return;
  }
  if (el.dataset.newFolder !== undefined) {
    // Карточка «новая папка» в обзоре — имя вписывается строкой в панели, как из меню.
    state.naming = el.dataset.newFolder;
    if (state.naming) state.expanded.add(state.naming);
    renderSidebar();
    return;
  }
  if (el.classList.contains("search")) { openSearch(); return; }
  if (el.dataset.section) {
    const changed = state.section !== el.dataset.section;
    const out = changed ? leaving(sidebar) : null;
    state.section = el.dataset.section as Section;
    render();
    out?.(sidebar.parentElement!);
    // Панель слева тоже уходит в размытие и проявляется новой, вместе с разделом (SectionSidebar .blurReplace).
    if (changed) blurIn(sidebar);
  } else if (el.dataset.folder !== undefined) {
    const path = el.dataset.folder;
    // Папка раскрывается и сворачивается плавно, 0,3 с — как .smooth(duration: 0.3) на маке.
    if (el.classList.contains("row") && state.expanded.has(path)) {
      const kids = [...sidebar.querySelectorAll<HTMLElement>(".fold")].find((d) => d.dataset.of === path);
      state.expanded.delete(path);
      state.selection = { kind: "folder", path };
      if (kids) {
        kids.style.height = `${kids.offsetHeight}px`;
        void kids.offsetHeight;
        kids.classList.add("folding");
        setTimeout(() => { if (state.section === "notes") render(); }, 300);
      } else render();
      return;
    }
    if (!state.expanded.has(path)) unfolding = path;
    state.expanded.add(path);
    state.selection = { kind: "folder", path };
    render();
    const opened = sidebar.querySelector<HTMLElement>(".fold.unfold");
    opened?.style.setProperty("--h", `${opened.scrollHeight}px`);
    unfolding = null;
  } else if (el.dataset.file) {
    state.selection = { kind: "file", path: el.dataset.file };
    render();
  } else if (el.dataset.note) {
    await openNote(el.dataset.note);
  } else if (el === crumb && sectionCrumbClick) {
    sectionCrumbClick();
  } else if (el.dataset.go === "home" || el === crumb) {
    state.section = "notes";
    state.selection = { kind: "folder", path: "" };
    render();
  } else if (el.dataset.act === "pick") {
    state.tree = await backend.pickVault();
    render();
  } else if (el.dataset.act === "add-video") {
    page.querySelector<HTMLElement>("[data-pick]")?.click();
  } else if (el.dataset.act === "new-board" || el.dataset.act === "new-slide") {
    sectionAction?.();
  } else if (el.dataset.noteIns && state.selection.kind === "note") {
    let chunk = "";
    if (el.dataset.noteIns === "photo") {
      const src = await askInput("Вставьте путь или URL изображения:", "https://notes.makark.ru/preview.png");
      if (!src?.trim()) return;
      chunk = `\n\n![фото](${src.trim()})\n`;
    } else if (el.dataset.noteIns === "widget") {
      const names = [...widgetCache.keys()];
      const pick = await askInput(names.length ? `Имя виджета (${names.join(", ")}):` : "Имя виджета из раздела «виджеты»:", names[0] ?? "калькулятор");
      if (!pick?.trim()) return;
      chunk = `\n\n\`\`\`widget\nid: ${pick.trim()}\nstate: {}\n\`\`\`\n`;
    } else {
      const snippets: Record<string, string> = {
        table: "\n\n| колонка 1 | колонка 2 |\n| --- | --- |\n| значение | значение |\n",
        diagram: "\n\n```mermaid\n%% title: Схема процесса\nflowchart TD\n  A[Идея] --> B{Проверить}\n  B -->|да| C[Готово]\n  B -->|нет| D[Доработать]\n```\n",
        params: "\n\n```params\nцена = 1500\nколичество = 12\nитого = цена * количество\n```\n\nИтого: {{итого}} ₽\n",
        math: "\n\n$$\nE = mc^2\n$$\n",
      };
      chunk = snippets[el.dataset.noteIns] ?? "";
    }
    clearTimeout(saveTimer); saveTimer = 0; pendingSave = null;
    state.text = `${state.text.trimEnd()}${chunk}`;
    await backend.write(state.selection.path, state.text);
    lastKey = "";
    render();
  } else if (el.dataset.act === "summary" && state.selection.kind === "note") {
    el.setAttribute("disabled", "");
    const path = state.selection.path;
    const before = state.text;
    try {
      clearTimeout(saveTimer); saveTimer = 0;
      await backend.write(path, before);
      const { invoke } = await import("@tauri-apps/api/core");
      const result = await invoke<string>("intelligence_apply", { path, expected: before, mode: "summary" });
      undoable("кратко", () => backend.write(path, before));
      if (state.selection.kind === "note" && state.selection.path === path && state.text === before) {
        state.text = result; lastKey = ""; render();
      }
    } catch (error) { toast(String(error)); }
    finally { el.removeAttribute("disabled"); }
  } else if (el.dataset.act === "dictate") {
    if (backend.inTauri) await (await import("@tauri-apps/api/core")).invoke("dictation_toggle");
  } else if (el.dataset.act === "new-task") {
    tasksScreen?.focusNew();
  } else if (el.dataset.act === "templates" && state.tree) {
    const r = el.getBoundingClientRect();
    showMenu(r.right - 220, r.bottom + 8, await templateItems(currentFolder()));
  } else if (el.dataset.act === "new-note" && state.tree) {
    const folder = state.selection.kind === "folder" ? state.selection.path : state.selection.path.split("/").slice(0, -1).join("/");
    const path = await backend.create(folder, "Новая заметка");
    undoable("новая заметка", () => backend.trash(path));
    state.tree = await backend.tree();
    if (folder) state.expanded.add(folder);
    await openNote(path);
  }
});

async function ensureFolder(name: string) {
  if (!state.tree?.folders.some((f) => f.path === name)) await backend.createFolder("", name);
}

// ——— настройки интерфейса: тема, размер текста, орфография ———
let prefs: Prefs = {};
let themeTimer = 0;
function animateTheme() {
  const root = document.documentElement;
  root.classList.add("theming");
  // Commit transition styles before changing the color tokens.
  void getComputedStyle(document.body).backgroundColor;
  clearTimeout(themeTimer);
  themeTimer = window.setTimeout(() => {
    root.classList.remove("theming");
    refreshGlass();
  }, 280);
}
function syncWidgetThemes(dark: boolean) {
  const theme = dark ? "dark" : "light";
  document.querySelectorAll<HTMLIFrameElement>("iframe.widget-frame, iframe.board-widget-frame").forEach((frame) => {
    frame.contentWindow?.postMessage({ type: "notes-theme", theme }, "*");
  });
}
function applyPrefs(next: Prefs) {
  const root = document.documentElement;
  const nextDark = next.theme === "dark" || (next.theme !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  const changed = !forced && isDark() !== nextDark;
  if (changed) animateTheme();
  prefs = next;
  if (!forced) {
    if (next.theme === "light" || next.theme === "dark") root.dataset.theme = next.theme;
    else delete root.dataset.theme;
  }
  syncWidgetThemes(isDark());
  setLanguage(languageFor(next.uiLanguage));
  if (backend?.inTauri) void import("@tauri-apps/api/core").then(({ invoke }) => invoke("set_app_icon", { dark: isDark() }).catch(() => {}));
  if (backend?.inTauri) void trayIcon();
  root.style.setProperty("--note-size", `${next.textSize ?? 15}px`);
  root.style.setProperty("--note-grow", `${(next.textSize ?? 15) - 15}px`);
  document.querySelectorAll<HTMLElement>(".note-text").forEach((e) => (e.spellcheck = next.spellcheck ?? true));
  if (!isSectionEnabled(state.section, next.disabledSections)) {
    state.section = "notes";
    lastKey = "";
  }
  renderNav();
  if (changed) requestAnimationFrame(() => paintSlats());
  else paintSlats();
}

// ——— история в git: версия по расписанию, статус — в капсуле шапки ———
// На маке капсула говорит «синхронизировано», потому что версии уходят на GitHub. Здесь пока только
// локальная история, поэтому честно: «сохранено N мин назад».
const agoText = (seconds: number) => {
  const minutes = Math.floor((Date.now() / 1000 - seconds) / 60);
  return minutes < 1 ? "только что" : minutes < 60 ? `${minutes} мин назад` : `${Math.floor(minutes / 60)} ч назад`;
};

/** Почему не отправилось — текстом; раньше причину не было видно нигде (мак, 03.11.2026). */
let syncError: string | null = null;
async function syncWithGithub() {
  try {
    const result = await backend.githubSync(now().date);
    syncError = null;
    applyPrefs({ ...prefs, lastSync: Date.now() });
    await backend.setPrefs(prefs);
    // Пришли правки с другого компьютера — перечитать дерево и открытую заметку.
    // Правили одно и то же на двух компьютерах — сказать, где лежит вторая версия (текст не потерян).
    if (result.kind === "merged" && result.conflicts.length) {
      toast(`был конфликт: ${result.conflicts.map((p) => p.split("/").pop()).join(", ")} — версия с другого компьютера лежит рядом, «(конфликт …)»`);
    }
    if (result.kind !== "upToDate") {
      await reload();
      if (state.selection.kind === "note") state.text = await backend.read(state.selection.path).catch(() => state.text);
      lastKey = "";
      render();
    }
  } catch (e) {
    syncError = String(e);
  }
}

async function refreshSync() {
  const text = $(".sync-text");
  if (!state.tree) { text.textContent = "без git"; return; }
  try {
    const s = await backend.gitStatus();
    if (!s.repo || s.last_commit === null) { text.textContent = "без git"; fitHeader(); return; }
    const gh = await backend.githubStatus();
    const minutes = Math.floor((Date.now() / 1000 - s.last_commit) / 60);
    // Пора сохранить версию — раз в N минут из настроек (по умолчанию час, как на маке).
    if (minutes >= (prefs.commitMinutes ?? 60) && (await backend.gitCommit())) return refreshSync();
    if (gh.signed_in && gh.remote) {
      // С GitHub — как на маке: «синхронизировано N мин назад»; раз в час забираем и отправляем.
      if (!prefs.lastSync || Date.now() - prefs.lastSync > (prefs.pushMinutes ?? 1440) * 60 * 1000) await syncWithGithub();
      text.title = syncError ?? "";
      text.textContent = syncError ? "не отправилось" : prefs.lastSync ? `синхронизировано ${agoText(prefs.lastSync / 1000)}` : "синхронизируем…";
    } else {
      // Только локальная история — честно «сохранено».
      text.textContent = `сохранено ${agoText(s.last_commit)}`;
    }
  } catch {
    text.textContent = "не сохранилось";
  }
  fitHeader();
}
setInterval(() => void refreshSync(), 30_000);

// «Задачи из папок» (как на маке): задачи из выключенных папок верхнего уровня не идут в задачи и календарь.
async function visibleTasks() {
  const off = new Set(prefs.excludedFolders ?? []);
  return (await backend.tasks()).filter((t) => !off.has(t.note.split("/")[0]) || !t.note.includes("/"));
}

/** Короткое сообщение внизу листа, само уходит через 6 с. */
function toast(text: string) {
  const el = Object.assign(document.createElement("div"), { className: "toast", textContent: text });
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add("shown"));
  setTimeout(() => { el.classList.remove("shown"); setTimeout(() => el.remove(), 400); }, 6000);
}

// ——— шаблоны: папка «шаблоны» хранилища, подстановки дата/время/название ———
const now = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
};
const currentFolder = () => (state.selection.kind === "folder" ? state.selection.path : state.selection.path.split("/").slice(0, -1).join("/"));

async function templateItems(folder: string): Promise<MenuItem[]> {
  const names = await backend.templates();
  const items: MenuItem[] = names.map((name) => ({ label: name, run: async () => {
    const { date, time } = now();
    const path = await backend.createFromTemplate(name, folder, date, time);
    await reload();
    if (folder) state.expanded.add(folder);
    await openNote(path);
  } }));
  if (!names.length) items.push({ label: "Шаблонов нет: добавьте .md в папку «шаблоны»", run: async () => {
    await ensureFolder("шаблоны");
    await reload(); state.expanded.add("шаблоны"); state.selection = { kind: "folder", path: "шаблоны" }; render();
  } });
  items.push("divider", { label: "Заметка дня", run: () => void openDaily() });
  return items;
}

async function openDaily() {
  const { date, time } = now();
  const path = await backend.daily(date, time);
  await reload();
  state.expanded.add("дневник");
  await openNote(path);
}

// ——— Ctrl+Z для действий с файлами (как ⌘Z на маке): удаление, перенос, дубль, новая заметка и папка.
// В тексте заметки Ctrl+Z — правка текста, это делает сам редактор.
const undoStack: { label: string; run: () => Promise<void> }[] = [];
function undoable(label: string, run: () => Promise<void>) {
  undoStack.push({ label, run });
  if (undoStack.length > 50) undoStack.shift();
}
async function undo() {
  const step = undoStack.pop();
  if (!step) return;
  try { await step.run(); } catch { /* файл уже убрали руками — нечего возвращать */ }
  await reload();
  lastKey = "";
  render();
}

// ——— меню правого клика: как NoteMenu на маке ———
const revealLabel = () => os("Показать в Проводнике", "Показать в Finder");
const under = (path: string, root: string) => path === root || path.startsWith(root + "/");

const widgetCache = new Map<string, WidgetDef>();
setWidgetResolver((name) => widgetCache.get(name.toLowerCase()));
async function syncWidgetCache() {
  widgetCache.clear();
  const dir = state.tree?.folders.find((f) => f.name.toLowerCase() === WIDGETS_ROOT);
  if (!dir || !dir.notes.length) return;
  const { parseWidgetFile } = await import("./widgets");
  for (const n of dir.notes) {
    const md = await backend.read(n.path).catch(() => "");
    widgetCache.set(n.title.toLowerCase(), parseWidgetFile(md, n.title));
  }
}

async function reload() {
  state.tree = await backend.tree();
  state.pins = await backend.pins();
  await syncWidgetCache();
}

function itemsFor(path: string, folder: boolean): MenuItem[] {
  const items: MenuItem[] = [];
  if (!folder) {
    const pinned = state.pins.includes(path);
    items.push({ label: pinned ? "Открепить" : "Закрепить", run: async () => {
      state.pins = pinned ? state.pins.filter((p) => p !== path) : [path, ...state.pins];
      await backend.setPins(state.pins);
      renderSidebar();
    } });
  } else {
    items.push({ label: "Новая заметка", run: async () => {
      const note = await backend.create(path, "Новая заметка");
      undoable("новая заметка", () => backend.trash(note));
      await reload();
      if (path) state.expanded.add(path);
      await openNote(note);
    } });
    items.push({ label: "Новая из шаблона…", run: async () => {
      const r = sidebar.getBoundingClientRect();
      showMenu(r.left + 60, r.top + 40, await templateItems(path));
    } });
    items.push({ label: "Новая папка", run: () => {
      state.naming = path;
      if (path) state.expanded.add(path);
      state.section = "notes";
      renderSidebar();
    } });
  }
  if (path) {
    items.push({ label: "Переименовать…", run: async () => {
      const curName = path.split("/").pop()!.replace(/\.md$/, "");
      const parentDir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
      const nextName = (await askInput(folder ? "Новое имя папки:" : "Новое имя заметки:", curName))?.trim();
      if (!nextName || nextName === curName) return;
      if (folder && isReservedRootFolderName(parentDir, nextName)) {
        toast(reservedFolderWarning(nextName));
        return;
      }
      try {
        await flushPendingSave();
        const renamed = await backend.rename(path, nextName);
        undoable("переименование", async () => { await backend.rename(renamed, curName); });
        state.tabs = state.tabs.map((p) => rebase(p, path, renamed));
        state.pins = state.pins.map((p) => rebase(p, path, renamed));
        await backend.setPins(state.pins);
        if (folder && prefs.folderTags) {
          prefs = { ...prefs, folderTags: remapFolderTags(prefs.folderTags, path, renamed) };
          await backend.setPrefs(prefs);
        }
        state.selection = { ...state.selection, path: rebase(state.selection.path, path, renamed) };
        state.expanded = new Set([...state.expanded].map((p) => rebase(p, path, renamed)));
        await reload();
        lastKey = "";
        render();
      } catch (err) {
        toast(`не удалось переименовать: ${err}`);
      }
    } });
    items.push({ label: "Дублировать", run: async () => {
      const copy = await backend.duplicate(path);
      undoable("дубль", () => backend.trash(copy));
      await reload(); render();
    } });
    if (!folder) {
      items.push({ label: "Экспорт в PDF…", run: async () => {
        const md = await backend.read(path).catch(() => "");
        void exportPdf({ title: path.split("/").pop()!.replace(/\.md$/, ""), kind: "note", markdown: md });
      } });
    }
    if (backend.inTauri) items.push({ label: revealLabel(), run: () => void backend.reveal(path) });
    items.push("divider");
    items.push({ label: "Удалить", danger: true, run: async () => {
      if (pendingSave && under(pendingSave.path, path)) { clearTimeout(saveTimer); saveTimer = 0; pendingSave = null; }
      await backend.trash(path);
      undoable("удаление", () => backend.untrash(path));
      state.tabs = state.tabs.filter((p) => !under(p, path));
      state.pins = state.pins.filter((p) => !under(p, path));
      await backend.setPins(state.pins);
      if (under(state.selection.path, path)) state.selection = { kind: "folder", path: path.split("/").slice(0, -1).join("/") };
      await reload();
      render();
    } });
  }
  return items;
}

app.addEventListener("contextmenu", (e) => {
  if (state.section !== "notes") return;
  const target = e.target as HTMLElement;
  if (target.closest(".note-text, .note-title, input")) return; // в тексте — меню правки ОС
  e.preventDefault();
  if (!state.tree) return;
  const el = target.closest<HTMLElement>("[data-note], [data-folder]");
  if (el?.dataset.note) showMenu(e.clientX, e.clientY, itemsFor(el.dataset.note, false));
  else if (el?.dataset.folder !== undefined) showMenu(e.clientX, e.clientY, itemsFor(el.dataset.folder, true));
  else if (target.closest(".sidebar, .overview")) showMenu(e.clientX, e.clientY, itemsFor(state.selection.kind === "folder" ? state.selection.path : "", true));
});

// ——— перетаскивание ———
const rebase = (p: string, from: string, to: string) => (under(p, from) ? to + p.slice(from.length) : p);
const dragHost: DragHost = {
  async move(path, folder) {
    const baseName = path.split("/").pop() ?? "";
    if (!baseName.toLowerCase().endsWith(".md") && isReservedRootFolderName(folder, baseName)) {
      toast(reservedFolderWarning(baseName));
      return;
    }
    const to = await backend.moveInto(path, folder);
    if (to === null) return;
    const from = path.split("/").slice(0, -1).join("/");
    undoable("перенос", async () => { await backend.moveInto(to, from); });
    // Открытая заметка, вкладки и закреплённые едут вместе с файлом.
    state.tabs = state.tabs.map((p) => rebase(p, path, to));
    state.pins = state.pins.map((p) => rebase(p, path, to));
    await backend.setPins(state.pins);
    if (prefs.folderTags && Object.keys(prefs.folderTags).length) {
      const remapped = remapFolderTags(prefs.folderTags, path, to);
      const nextPrefs = { ...prefs, folderTags: remapped };
      await backend.setPrefs(nextPrefs);
      applyPrefs(nextPrefs);
    }
    state.selection = { ...state.selection, path: rebase(state.selection.path, path, to) };
    state.expanded = new Set([...state.expanded].map((p) => rebase(p, path, to)));
    if (folder) state.expanded.add(folder);
    await reload();
    lastKey = `${state.section}:${state.selection.kind}:${state.selection.path}:true`;
    render();
    toast(folder ? `перенесено в «${folder.split("/").pop()}»` : "перенесено в корень");
  },
  async copyIn(paths, folder) {
    // На экране «видео» перетащенный файл — на расшифровку, а не в папку заметок.
    if (state.section === "video") { const { addFiles } = await import("./video"); await addFiles(paths); lastKey = ""; render(); return; }
    for (const p of paths) await backend.copyIn(p, folder);
    if (folder) state.expanded.add(folder);
    await reload();
    render();
  },
};
enableDrag(app, dragHost);

// При ресайзе окна временно гасим CSS-переходы раскладки, чтобы на Windows 10/11 не было «резинового» отставания (#69).
let resizeAnimTimer = 0;
window.addEventListener("resize", () => {
  document.documentElement.classList.add("resizing-window");
  clearTimeout(resizeAnimTimer);
  resizeAnimTimer = window.setTimeout(() => document.documentElement.classList.remove("resizing-window"), 160);
}, { passive: true });

// Ctrl+K — поиск (на маке ⌘K), Ctrl+N — новая заметка, Ctrl+W — закрыть вкладку, Ctrl+Shift+E — PDF (#68).
// Capture-фаза + проверка KeyboardEvent.code гарантируют работу на Windows (WebView2) и в русской раскладке.
window.addEventListener("keydown", (e) => {
  if (e.isComposing) return;
  // Не перехватываем глобальные хоткеи поверх экрана блокировки, онбординга или модалки ввода (#105).
  if (document.querySelector(".unlock, .unlock-sheet, .onboarding, .ask-overlay")) return;
  const currentOs = os("windows", "macos");
  if (e.key === "Escape" && searchShown()) { e.preventDefault(); closeSearch(); return; }
  if (matchShortcut(e, { key: "z", mod: true, shift: false }, currentOs) && !isEditableTarget(e.target)) {
    e.preventDefault();
    void undo();
    return;
  }
  if (matchShortcut(e, { key: "k", mod: true, shift: false }, currentOs)) {
    e.preventDefault();
    searchShown() ? closeSearch() : openSearch();
    return;
  }
  if (matchShortcut(e, { key: "e", mod: true, shift: true }, currentOs) && state.section === "notes" && state.selection.kind === "note") {
    e.preventDefault();
    const t = state.selection.path.split("/").pop()!.replace(/\.md$/, "");
    void exportPdf({ title: t, kind: "note", markdown: state.text });
    return;
  }
  if (matchShortcut(e, { key: "w", mod: true, shift: false }, currentOs) && state.selection.kind === "note") {
    e.preventDefault();
    closeTab(state.selection.path);
    return;
  }
  if (matchShortcut(e, { key: "n", mod: true, shift: false }, currentOs)) {
    e.preventDefault();
    actions.querySelector<HTMLButtonElement>('[data-act="new-note"]')?.click();
  }
}, true);

// ——— старт ———
async function openVideo(id: string) {
  if (!isSectionEnabled("video", prefs.disabledSections)) {
    toast("раздел «видео» выключен в настройках");
    return;
  }
  const { selectVideo } = await import("./video");
  selectVideo(id);
  state.section = "video";
  lastKey = "";
  render();
}
export const shell = { get backend() { return backend; }, get state() { return state; }, openNote, openVideo, app };
(async () => {
  backend = await api;
  if (backend.inTauri) {
    await listen<{ state: string; message?: string }>("dictation", ({ payload }) => {
      if (payload.state === "error") toast(payload.message ?? "надиктовка не запустилась");
    }).catch(() => {});
  }
  const params = new URLSearchParams(location.search);
  const demo = params.get("open");
  const tourOnboarding = !backend.inTauri && params.get("onboarding") === "1";

  // Параллельный старт всех независимых IPC-запросов (без последовательного водопада).
  const [osName, loadedPrefs, intel, initialLock, initialTree] = await Promise.all([
    backend.os(),
    backend.prefs(),
    backend.inTauri ? invoke<{ supported: boolean; reason: string | null }>("intelligence_state").catch(() => ({ supported: false, reason: null })) : Promise.resolve({ supported: false, reason: null }),
    backend.inTauri ? lockApi.state() : Promise.resolve(null),
    tourOnboarding ? Promise.resolve(null) : backend.lastVault(),
  ]);
  document.body.classList.add(backend.inTauri ? `tauri-${osName}` : "browser");
  applyPrefs(loadedPrefs);
  intelligenceReady = intel.supported && !intel.reason;
  state.tree = initialTree;

  // Полная сцена запуска (ONBOARDING.md §0): планки 4→20 + `<notes>` уезжает в шапку + лист выезжает снизу.
  const wantLaunch = backend.inTauri && !!state.tree && !demo && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const launch = wantLaunch ? startLaunchScene("app") : null;
  if (launch) app.classList.add("launching", "logo-flying");

  // Пинкод — до того, как показать заметки (как на маке: экран входа раньше главного).
  if (backend.inTauri && initialLock) {
    if (initialLock.needs_unlock) {
      if (launch) { await launch.ready; launch.reveal(); }
      await showUnlock(initialLock);
    } else if (initialLock.has_pin) {
      await lockApi.seen();
    }
    // Опрос блокировки экрана — только если настроен пинкод (не жжёт IPC каждую секунду впустую).
    let inactiveSince: number | null = null;
    let lastTick = Date.now();
    let checking = false;
    if (initialLock.has_pin) {
      setInterval(async () => {
        const now = Date.now(), slept = now - lastTick > 15000;
        lastTick = now;
        if (checking || document.querySelector(".unlock")) return;
        checking = true;
        try {
          const locked = await invoke<boolean>("screen_locked");
          if (locked || slept) {
            const current = await lockApi.state();
            if (current.has_pin && !document.querySelector(".unlock")) {
              await lockApi.force();
              await showUnlock(current, !locked);
            }
          }
        } finally { checking = false; }
      }, 1000);
    }
    addEventListener("blur", () => { inactiveSince = Math.floor(Date.now() / 1000); if (!document.querySelector(".unlock")) void lockApi.seen(); });
    addEventListener("focus", async () => {
      if (inactiveSince === null || document.querySelector(".unlock")) return;
      const since = inactiveSince;
      inactiveSince = null;
      if (await lockApi.neededOnReturn(since)) await showUnlock(await lockApi.state());
    });
  }

  // Первый вход: папки ещё нет — шаги как на маке (в браузере — только по ?onboarding=1 для сквозного тура).
  if (!state.tree && (backend.inTauri || tourOnboarding)) {
    const { runOnboarding } = await import("./onboarding");
    state.tree = await runOnboarding(backend);
  }
  if (state.tree) state.pins = await backend.pins();
  if (backend.inTauri) void enableFileDrop(dragHost);
  void refreshSync();
  // Правки снаружи (другой редактор, git, синхронизация): перечитать дерево; открытую заметку — если
  // своих несохранённых правок в ней нет, иначе своё не затираем (сохранится через полсекунды).
  if (backend.inTauri) {
    const { listen } = await import("@tauri-apps/api/event");
    void listen("menu-export-pdf", () => {
      if (state.section === "notes" && state.selection.kind === "note") {
        const t = state.selection.path.split("/").pop()!.replace(/\.md$/, "");
        void exportPdf({ title: t, kind: "note", markdown: state.text });
      } else if (state.section === "slides") {
        window.dispatchEvent(new CustomEvent("notes-export-pdf"));
      }
    });
    void listen<string[]>("vault-changed", async (e) => {
      await reload();
      const open = state.section === "notes" && state.selection.kind === "note" ? state.selection.path : null;
      if (open && e.payload.includes(open) && !saveTimer) {
        const fresh = await backend.read(open).catch(() => null);
        if (fresh === null) {
          // Заметку удалили или перенесли снаружи — закрываем.
          state.tabs = state.tabs.filter((p) => p !== open);
          state.selection = { kind: "folder", path: open.split("/").slice(0, -1).join("/") };
          render();
          return;
        }
        // Своё же сохранение — экран не трогаем (курсор остаётся где был).
        if (fresh !== state.text) { state.text = fresh; lastKey = ""; render(); return; }
      }
      // У других разделов своя панель: событие файла не должно стирать версии, папки видео и настройки.
      if (state.section === "notes") renderSidebar();
    });
  }
  const start = backend.inTauri ? await invoke<string | null>("debug_section").catch(() => null) : params.get("section");
  if (start) state.section = start as Section;
  render();
  paintSlats(true);
  if (launch && !(initialLock?.needs_unlock)) {
    await launch.ready;
    app.classList.add("arrived", "launch-rise");
    const targetLogo = topbar.querySelector<HTMLElement>(".logo");
    launch.reveal(targetLogo, () => {
      app.classList.remove("logo-flying");
      setTimeout(() => app.classList.remove("launch-rise"), 450);
    });
    requestAnimationFrame(() => app.classList.remove("launching"));
  } else {
    app.classList.remove("launching", "logo-flying");
    requestAnimationFrame(() => app.classList.add("arrived"));
  }
  // Тихо прогреваем чанки разделов в фоне после старта — переключение мгновенное без задержки сети/диска.
  setTimeout(() => {
    void import("./tasks"); void import("./calendar"); void import("./video");
    void import("./boards"); void import("./slides"); void import("./widgets");
    void import("./safe"); void import("./sync"); void import("./mcp"); void import("./settings");
  }, 2200);
  if (backend.inTauri && (await invoke<boolean>("selftest"))) {
    const { runSelftest } = await import("./selftest");
    void runSelftest(backend, { openNote, app });
  }
  // Заметка на каждый день — открывается при запуске, если включена в настройках → шаблоны.
  if (state.tree && prefs.daily && !demo) await openDaily();
  if (demo) {
    for (const part of demo.split("/").slice(0, -1).reduce<string[]>((acc, p) => [...acc, acc.length ? `${acc.at(-1)}/${p}` : p], [])) state.expanded.add(part);
    await openNote(demo);
  }
})();

/** Значок трея — «<n>» шрифтом логотипа (на маке — в строке меню, Retina @2x без сжатия пропорций). */
async function trayIcon() {
  await document.fonts.load('22px "Martian Logo"').catch(() => {});
  const isMac = document.body.classList.contains("tauri-macos");
  const c = document.createElement("canvas");
  const g = c.getContext("2d")!;
  if (isMac) {
    // На macOS строка меню 22 pt = 44 px @2x; ширину берём по реальному шрифту, чтобы <n> не сжимало.
    const font = '22px "Martian Logo"';
    g.font = font;
    const textW = Math.ceil(g.measureText("<n>").width);
    c.width = Math.max(44, textW + 10);
    c.height = 44;
    g.font = font;
    g.fillStyle = "#000";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText("<n>", c.width / 2, c.height / 2 + 1);
  } else {
    c.width = c.height = 32;
    g.fillStyle = isDark() ? "#fff" : "#000";
    g.font = '15px "Martian Logo"';
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText("<n>", 16, 17);
  }
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
  if (!blob) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("set_tray_icon", { png: [...new Uint8Array(await blob.arrayBuffer())] }).catch(() => {});
}

// Ненавязчивая фоновая проверка обновлений через GitHub Releases API (не блокирует запуск, #77).
setTimeout(async () => {
  try {
    const { checkForUpdates, dismissVersion, isVersionDismissed, APP_LINKS } = await import("./updates");
    const res = await checkForUpdates();
    if (res.status !== "available" || !res.latestVersion || isVersionDismissed(res.latestVersion)) return;
    const bar = document.createElement("div");
    bar.className = "update-toast";
    bar.innerHTML = `<span>Доступна новая версия <b>${esc(res.latestVersion)}</b></span>`
      + `<button class="pill" data-upd-open>посмотреть обновление</button>`
      + `<button class="pill" data-upd-close aria-label="закрыть">×</button>`;
    bar.querySelector("[data-upd-open]")?.addEventListener("click", () => {
      dismissVersion(res.latestVersion!);
      void backend.openGithub(res.releaseUrl ?? APP_LINKS.releases);
      bar.remove();
    });
    bar.querySelector("[data-upd-close]")?.addEventListener("click", () => {
      dismissVersion(res.latestVersion!);
      bar.remove();
    });
    document.body.append(bar);
  } catch { /* сеть недоступна — не мешаем работе */ }
}, 3500);
