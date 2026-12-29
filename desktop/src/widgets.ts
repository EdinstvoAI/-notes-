// Локальная библиотека переиспользуемых HTML-виджетов (#55):
// Виджеты хранятся в `виджеты/*.md` в хранилище пользователя — создаются через ИИ-агента по MCP или вручную,
// адаптируются под светлую и тёмную тему, работают в песочнице без сети по умолчанию.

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
}

export const WIDGETS_ROOT = "виджеты";
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export const STARTER_WIDGETS: Record<string, WidgetDef> = {
  "калькулятор": {
    name: "калькулятор",
    description: "Быстрый расчёт суммы с сохранением значения в документе",
    version: "1.0",
    network: false,
    code: `<div class="n-card">
  <div class="n-row">
    <input id="a" class="n-input" type="number" value="1500" placeholder="цена" style="width:104px" />
    <span class="n-muted">×</span>
    <input id="b" class="n-input" type="number" value="12" placeholder="шт" style="width:84px" />
    <span class="n-muted">=</span>
    <b id="out" class="n-stat">18 000</b>
  </div>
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
    code: `<div class="n-card">
  <div class="n-row">
    <b id="t" class="n-stat" style="min-width:84px;font-variant-numeric:tabular-nums">25:00</b>
    <button id="go" class="n-pill primary">старт</button>
    <button id="rst" class="n-pill">сброс</button>
  </div>
</div>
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

function isDarkTheme(): boolean {
  if (typeof document === "undefined") return false;
  const explicit = document.documentElement.dataset.theme;
  if (explicit === "dark") return true;
  if (explicit === "light") return false;
  return typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: dark)").matches;
}

/** Безопасный HTML-документ для sandbox iframe виджета: передаёт тему и переменные, сеть запрещена по умолчанию. */
export function buildWidgetIframeDoc(def: WidgetDef, state: Record<string, unknown>, instanceId: string): string {
  const dark = isDarkTheme();
  const csp = def.network
    ? "default-src 'self' https: http: data: blob: 'unsafe-inline' 'unsafe-eval';"
    : "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:;";
  const safeState = JSON.stringify(state ?? {}).replace(/</g, "\\u003c");
  const safeId = JSON.stringify(instanceId).replace(/</g, "\\u003c");
  const themeCss = `:root{color-scheme:light;--ink:#1d1d1f;--muted:rgba(0,0,0,.48);--bg:#ffffff;--surface:rgba(0,0,0,.04);--surface-2:rgba(0,0,0,.075);--line:rgba(0,0,0,.1);--edge:rgba(255,255,255,.85);--accent:#e54d33;--accent-soft:rgba(229,77,51,.12)}:root[data-theme="dark"]{color-scheme:dark;--ink:#f5f5f7;--muted:rgba(255,255,255,.52);--bg:#0b0b0c;--surface:rgba(255,255,255,.06);--surface-2:rgba(255,255,255,.11);--line:rgba(255,255,255,.12);--edge:rgba(255,255,255,.16);--accent:#e54d33;--accent-soft:rgba(229,77,51,.16)}`;
  const uiCss = `*{box-sizing:border-box}html,body{margin:0;padding:12px;width:100%;min-height:100%;background:transparent;color:var(--ink);font:13px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;letter-spacing:-0.015em;-webkit-font-smoothing:antialiased;transition:color .24s ease,background-color .24s ease}.n-card{padding:14px 16px;border-radius:18px;background:var(--surface);border:1px solid var(--line);box-shadow:inset 0 1px 0 var(--edge);transition:background-color .24s ease,border-color .24s ease}.n-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.n-title{font-size:16px;font-weight:600;letter-spacing:-0.03em;margin:0}.n-sub,.n-muted{font-size:12px;color:var(--muted)}.n-stat{font-size:22px;font-weight:600;letter-spacing:-0.03em;color:var(--accent)}.n-input{height:34px;padding:0 12px;border-radius:12px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font:inherit;outline:none;transition:border-color .18s}.n-input:focus{border-color:var(--accent)}.n-pill{height:34px;padding:0 15px;border-radius:999px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font:inherit;cursor:pointer;box-shadow:inset 0 1px 0 var(--edge);transition:transform .16s,background-color .16s}.n-pill:hover{background:var(--surface-2);transform:scale(1.02)}.n-pill.primary{background:var(--accent);border-color:transparent;color:#fff;box-shadow:none}.n-pill.primary:hover{filter:brightness(1.06)}.n-badge{display:inline-flex;align-items:center;height:22px;padding:0 9px;border-radius:999px;font-size:11px;background:var(--accent-soft);color:var(--accent)}`;
  const adaptedCode = def.code.replace(/(^|[;{\s])color\s*:\s*#(?:1d1d1f|000000|000|111111|111|222222|222|333333|333)\b/gi, "$1color: var(--ink)");
  return `<!doctype html><html data-theme="${dark ? "dark" : "light"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${csp}"><style>${themeCss}${uiCss}</style>
<script>
window.notesWidget = {
  id: ${safeId},
  theme: "${dark ? "dark" : "light"}",
  state: ${safeState},
  setState(next) {
    this.state = next && typeof next === "object" ? next : {};
    parent.postMessage({ type: "notes-widget-state", id: this.id, state: this.state }, "*");
  }
};
window.addEventListener("message", function (e) {
  if (e.data && e.data.type === "notes-theme" && (e.data.theme === "dark" || e.data.theme === "light")) {
    document.documentElement.dataset.theme = e.data.theme;
    window.notesWidget.theme = e.data.theme;
  }
});
</script></head><body>${adaptedCode}</body></html>`;
}

function findWidgetsDir(root: Folder | null): Folder | null {
  return root?.folders.find((f) => f.name.toLowerCase() === WIDGETS_ROOT) ?? null;
}

let activeWidgetPath: string | null = null;

export function mountWidgets(root: HTMLElement, sidebar: HTMLElement, host: WidgetsHost) {
  let def: WidgetDef = { ...STARTER_WIDGETS["калькулятор"] };
  let showCode = false;
  let saveTimer: number | null = null;
  let pendingSave: { path: string; text: string } | null = null;
  let openSeq = 0;

  const cancelSave = () => {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    pendingSave = null;
  };

  const flushSave = async () => {
    const job = pendingSave;
    cancelSave();
    if (job) await host.backend.write(job.path, job.text).catch(() => {});
  };

  const scheduleSave = () => {
    if (!activeWidgetPath) return;
    pendingSave = { path: activeWidgetPath, text: serializeWidgetFile(def) };
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => { void flushSave(); }, 500);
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
      <div class="widgets-head">
        <div>
          <h1>${esc(def.name)}</h1>
          <p class="widgets-sub">${esc(def.description || "Адаптивный локальный HTML-виджет — создаётся через MCP-агента (create_widget), поддерживает светлую и тёмную темы")}</p>
        </div>
        <div class="widgets-actions">
          <button class="pill widgets-net-btn${def.network ? " on" : ""}" data-wnet title="Разрешить виджету доступ в сеть"><i></i><span>${def.network ? "сеть: вкл" : "сеть: выкл"}</span></button>
          <button class="pill" data-wtoggle-code>${showCode ? "скрыть код" : "код"}</button>
          ${activeWidgetPath ? `<button class="pill danger" data-wdel>удалить</button>` : ""}
        </div>
      </div>
      <div class="widgets-stage">
        <iframe class="widget-frame" sandbox="allow-scripts" srcdoc="${esc(previewDoc)}"></iframe>
        ${showCode ? `<textarea class="slide-editor widget-code-ed" spellcheck="false">${esc(def.code)}</textarea>` : ""}
      </div>
      <p class="widgets-hint">Чтобы вставить этот виджет в документ, нажми «+ виджет» внутри заметки, доски или презентации.</p>`;

    const ta = root.querySelector<HTMLTextAreaElement>(".widget-code-ed");
    const frame = root.querySelector<HTMLIFrameElement>(".widget-frame");
    ta?.addEventListener("input", () => {
      def.code = ta.value;
      if (frame) frame.srcdoc = buildWidgetIframeDoc(def, {}, "preview");
      scheduleSave();
    });
    root.onclick = (e) => {
      const t = e.target as HTMLElement;
      if (t.closest("[data-wnet]")) { def.network = !def.network; scheduleSave(); renderMain(); return; }
      if (t.closest("[data-wtoggle-code]")) { showCode = !showCode; renderMain(); return; }
      if (t.closest("[data-wdel]") && activeWidgetPath) {
        const victim = activeWidgetPath;
        cancelSave();
        void (async () => {
          await host.backend.trash(victim).catch(() => {});
          activeWidgetPath = null;
          await host.reload();
          const next = findWidgetsDir(host.tree())?.notes[0];
          if (next) await openWidget(next.path);
          else { def = { ...STARTER_WIDGETS["калькулятор"] }; renderMain(); }
        })();
      }
    };
  }

  async function openWidget(path: string) {
    await flushSave();
    const seq = ++openSeq;
    activeWidgetPath = path;
    paintSidebar();
    const raw = await host.backend.read(path).catch(() => "");
    if (seq !== openSeq || !root.isConnected) return;
    const fallback = path.split("/").pop()?.replace(/\.md$/i, "") ?? "виджет";
    def = parseWidgetFile(raw, fallback);
    renderMain();
    blurIn(root);
  }

  async function createFromDef(template: WidgetDef) {
    await flushSave();
    if (!findWidgetsDir(host.tree())) { try { await host.backend.createFolder("", WIDGETS_ROOT); } catch { /* уже есть */ } }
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
        description: "Пользовательский HTML-виджет (светлая и тёмная тема)",
        version: "1.0",
        network: false,
        code: `<div style="font:14px system-ui;padding:16px;color:var(--ink)">Привет из виджета!</div>`,
      });
    } else if (b.dataset.wstarter && STARTER_WIDGETS[b.dataset.wstarter]) {
      void createFromDef(STARTER_WIDGETS[b.dataset.wstarter]);
    } else if (b.dataset.wpath) {
      void openWidget(b.dataset.wpath);
    }
  };

  paintSidebar();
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
