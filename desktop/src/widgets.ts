// Локальная библиотека переиспользуемых HTML-виджетов (#55):
// Виджеты хранятся в `виджеты/*.md` в хранилище пользователя — создаются вручную или через ИИ-агента по MCP,
// запускаются в изолированном iframe без сети по умолчанию и вставляются в заметки, доски и презентации.

import type { Api, Folder, Note } from "./api.ts";
import { icon } from "./icons.ts";
import { blurIn } from "./motion.ts";

export interface WidgetDef {
  name: string;
  description: string;
  version: string;
  network: boolean;
  code: string;
}

export interface WidgetsHost {
  backend: Api;
  tree(): Folder | null;
  reload(): Promise<void>;
  onCrumb(text: string): void;
  insertIntoNote(widgetId: string): Promise<void>;
  insertIntoBoard(widgetId: string): Promise<void>;
  insertIntoSlide(widgetId: string): Promise<void>;
}

export const WIDGETS_ROOT = "виджеты";
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const STARTER_WIDGETS: Record<string, WidgetDef> = {
  "калькулятор": {
    name: "калькулятор",
    description: "Быстрый расчёт суммы с сохранением значения в документе",
    version: "1.0",
    network: false,
    code: `<style>
  body { font: 13px -apple-system, system-ui, sans-serif; margin: 0; padding: 12px; color: #1d1d1f; background: transparent; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  input { width: 88px; padding: 6px 8px; border-radius: 8px; border: 1px solid #d4d4d8; font: inherit; }
  b { font-size: 16px; color: #e54d33; }
</style>
<div class="row">
  <input id="a" type="number" value="1500" placeholder="цена" />
  <span>×</span>
  <input id="b" type="number" value="12" placeholder="шт" />
  <span>=</span>
  <b id="out">18 000</b>
</div>
<script>
  const a = document.getElementById('a'), b = document.getElementById('b'), out = document.getElementById('out');
  const st = window.notesWidget?.state || {};
  if (st.a !== undefined) a.value = st.a;
  if (st.b !== undefined) b.value = st.b;
  function calc() {
    const val = (Number(a.value) || 0) * (Number(b.value) || 0);
    out.textContent = val.toLocaleString('ru');
    window.notesWidget?.setState({ a: Number(a.value) || 0, b: Number(b.value) || 0, result: val });
  }
  a.oninput = calc; b.oninput = calc; calc();
</script>`,
  },
  "таймер": {
    name: "таймер",
    description: "Локальный таймер фокуса (помодоро 25 минут)",
    version: "1.0",
    network: false,
    code: `<style>
  body { font: 13px -apple-system, system-ui, sans-serif; margin: 0; padding: 12px; display: flex; align-items: center; gap: 12px; color: #1d1d1f; }
  b { font-size: 22px; font-variant-numeric: tabular-nums; min-width: 70px; }
  button { padding: 6px 12px; border-radius: 999px; border: 0; background: #e54d33; color: #fff; cursor: pointer; font: inherit; }
  button.sec { background: #e5e5ea; color: #1d1d1f; }
</style>
<b id="t">25:00</b>
<button id="go">старт</button>
<button id="rst" class="sec">сброс</button>
<script>
  let left = Number(window.notesWidget?.state?.left ?? 1500), timer = null;
  const t = document.getElementById('t'), go = document.getElementById('go');
  const draw = () => { const m = Math.floor(left / 60), s = left % 60; t.textContent = m + ':' + String(s).padStart(2, '0'); };
  go.onclick = () => {
    if (timer) { clearInterval(timer); timer = null; go.textContent = 'старт'; window.notesWidget?.setState({ left }); return; }
    go.textContent = 'пауза';
    timer = setInterval(() => { if (left > 0) { left--; draw(); } else { clearInterval(timer); timer = null; go.textContent = 'готово'; } }, 1000);
  };
  document.getElementById('rst').onclick = () => { clearInterval(timer); timer = null; left = 1500; go.textContent = 'старт'; draw(); window.notesWidget?.setState({ left }); };
  draw();
</script>`,
  },
};

export function parseWidgetFile(md: string, fallbackName: string): WidgetDef {
  const name = md.match(/^#\s+(.+)$/m)?.[1]?.trim() || fallbackName;
  const version = md.match(/^version:\s*(.+)$/im)?.[1]?.trim() || "1.0";
  const network = /^network:\s*true$/im.test(md);
  const desc = md.match(/^description:\s*(.+)$/im)?.[1]?.trim() || "";
  const fenced = md.match(/```html\s*\n([\s\S]*?)```/i);
  return { name, description: desc, version, network, code: fenced ? fenced[1].trim() : "" };
}

export function serializeWidgetFile(def: WidgetDef): string {
  return [
    `# ${def.name}`,
    "",
    `version: ${def.version || "1.0"}`,
    `network: ${def.network ? "true" : "false"}`,
    def.description ? `description: ${def.description}` : "",
    "",
    "```html",
    def.code.trim(),
    "```",
    "",
  ].filter((l, i, arr) => !(l === "" && arr[i - 1] === "")).join("\n");
}

/** Безопасный HTML-документ для sandbox iframe виджета: сеть запрещена по умолчанию через CSP. */
export function buildWidgetIframeDoc(def: WidgetDef, state: Record<string, unknown>, instanceId: string): string {
  const csp = def.network
    ? "default-src 'self' https: http: data: blob: 'unsafe-inline' 'unsafe-eval';"
    : "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:;";
  const safeState = JSON.stringify(state ?? {}).replace(/</g, "\\u003c");
  const safeId = JSON.stringify(instanceId).replace(/</g, "\\u003c");
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">
<script>
window.notesWidget = {
  id: ${safeId},
  state: ${safeState},
  setState(next) {
    this.state = next && typeof next === "object" ? next : {};
    parent.postMessage({ type: "notes-widget-state", id: this.id, state: this.state }, "*");
  }
};
</script></head><body>${def.code}</body></html>`;
}

function findWidgetsDir(root: Folder | null): Folder | null {
  return root?.folders.find((f) => f.name.toLowerCase() === WIDGETS_ROOT) ?? null;
}

let activeWidgetPath: string | null = null;

export function mountWidgets(root: HTMLElement, sidebar: HTMLElement, host: WidgetsHost) {
  let def: WidgetDef = { ...STARTER_WIDGETS["калькулятор"] };
  let saveTimer: number | null = null;

  const scheduleSave = () => {
    if (!activeWidgetPath) return;
    const target = activeWidgetPath;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = window.setTimeout(async () => {
      saveTimer = null;
      await host.backend.write(target, serializeWidgetFile(def)).catch(() => {});
    }, 500);
  };

  function paintSidebar() {
    const dir = findWidgetsDir(host.tree());
    const notes: Note[] = dir?.notes ?? [];
    sidebar.innerHTML = `
      <div class="side-quick">
        <button class="side-quick-btn" data-wact="new">${icon("plus")}<span>виджет</span></button>
      </div>
      ${notes.map((n) => `<button class="row${activeWidgetPath === n.path ? " selected" : ""}" style="padding-left:8px" data-wpath="${esc(n.path)}">${icon("widgets")}<span>${esc(n.title)}</span></button>`).join("")}
      <div class="beta-head"><span>готовые шаблоны</span></div>
      ${Object.keys(STARTER_WIDGETS).map((k) => `<button class="row" style="padding-left:8px" data-wstarter="${esc(k)}">${icon("plus")}<span>${esc(k)}</span></button>`).join("")}`;
  }

  function renderMain() {
    host.onCrumb(activeWidgetPath ? `виджеты / ${def.name}` : "виджеты");
    paintSidebar();
    const previewDoc = buildWidgetIframeDoc(def, {}, "preview");
    root.innerHTML = `
      <div class="widgets-root">
        <div class="widgets-head">
          <div>
            <h1>${esc(def.name)}</h1>
            <p class="widgets-sub">${esc(def.description || "Локальный HTML-виджет — работает без интернета, состояние сохраняется в документе")}</p>
          </div>
          <div class="widgets-actions">
            <button class="pill" data-winsert="note">в заметку</button>
            <button class="pill" data-winsert="board">на доску</button>
            <button class="pill" data-winsert="slide">в презентацию</button>
          </div>
        </div>
        <div class="widgets-split">
          <div class="widgets-preview-card">
            <div class="widgets-label"><span>предпросмотр (песочница, сеть ${def.network ? "разрешена" : "выключена"})</span>
              <label class="widgets-net"><input type="checkbox" data-wnet ${def.network ? "checked" : ""}/> сеть</label></div>
            <iframe class="widget-frame" sandbox="allow-scripts" srcdoc="${esc(previewDoc)}"></iframe>
          </div>
          <div class="widgets-code-card">
            <div class="widgets-label"><span>HTML / CSS / JS виджета (можно создавать через MCP-агента: create_widget)</span></div>
            <textarea class="slide-editor widget-code-ed" spellcheck="false">${esc(def.code)}</textarea>
          </div>
        </div>
      </div>`;

    const ta = root.querySelector<HTMLTextAreaElement>(".widget-code-ed");
    const frame = root.querySelector<HTMLIFrameElement>(".widget-frame");
    ta?.addEventListener("input", () => {
      def.code = ta.value;
      if (frame) frame.srcdoc = buildWidgetIframeDoc(def, {}, "preview");
      scheduleSave();
    });
    root.querySelector<HTMLInputElement>("[data-wnet]")?.addEventListener("change", (e) => {
      def.network = (e.target as HTMLInputElement).checked;
      scheduleSave();
      renderMain();
    });
    root.onclick = (e) => {
      const ins = (e.target as HTMLElement).closest<HTMLElement>("[data-winsert]");
      if (!ins) return;
      void (async () => {
        if (!activeWidgetPath) await createFromDef(def);
        const kind = ins.dataset.winsert;
        if (kind === "note") await host.insertIntoNote(def.name);
        else if (kind === "board") await host.insertIntoBoard(def.name);
        else if (kind === "slide") await host.insertIntoSlide(def.name);
      })();
    };
  }

  async function openWidget(path: string) {
    activeWidgetPath = path;
    const raw = await host.backend.read(path).catch(() => "");
    const fallback = path.split("/").pop()?.replace(/\.md$/i, "") ?? "виджет";
    def = parseWidgetFile(raw, fallback);
    renderMain();
    blurIn(root);
  }

  async function createFromDef(template: WidgetDef) {
    try { await host.backend.createFolder("", WIDGETS_ROOT); } catch { /* уже есть */ }
    const path = await host.backend.create(WIDGETS_ROOT, template.name);
    const createdName = path.split("/").pop()?.replace(/\.md$/i, "") ?? template.name;
    const next: WidgetDef = { ...template, name: createdName };
    await host.backend.write(path, serializeWidgetFile(next));
    await host.reload();
    await openWidget(path);
  }

  sidebar.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-wpath],[data-wact],[data-wstarter]");
    if (!b || !root.isConnected) return;
    if (b.dataset.wact === "new") {
      void createFromDef({
        name: "новый виджет",
        description: "Пользовательский HTML-виджет",
        version: "1.0",
        network: false,
        code: `<div style="font:14px system-ui;padding:12px">Привет из виджета!</div>`,
      });
    } else if (b.dataset.wstarter && STARTER_WIDGETS[b.dataset.wstarter]) {
      void createFromDef(STARTER_WIDGETS[b.dataset.wstarter]);
    } else if (b.dataset.wpath) {
      void openWidget(b.dataset.wpath);
    }
  };

  const dir = findWidgetsDir(host.tree());
  const first = dir?.notes[0];
  if (activeWidgetPath && dir?.notes.some((n) => n.path === activeWidgetPath)) {
    void openWidget(activeWidgetPath);
  } else if (first) {
    void openWidget(first.path);
  } else {
    activeWidgetPath = null;
    renderMain();
  }
}
