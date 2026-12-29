// Редактор Markdown — как `MarkdownEditor.swift`, плюс inline-форматирование (**жирный**,
// *курсив*, `код`, ~~зачёркнутый~~), GFM-таблицы (#34), безопасные HTML-виджеты и схемы
// Mermaid (#32). Файл остаётся чистым Markdown: стиль и виджеты — только на экране, клик по
// таблице или виджету открывает исходник для правки.

import { renderLatexMath } from "./math.ts";
import { evaluateDocumentParams, evaluateFormula, formatValue, type ParamContext } from "./params.ts";
import { parseLinkTarget, resolveEmbed } from "./links.ts";
import { buildWidgetIframeDoc, type WidgetDef } from "./widgets.ts";

const lineClass = (line: string) => {
  const h = /^(#{1,3}) /.exec(line);
  if (h) return `l h${h[1].length}`;
  if (/^\s*[-*] \[[xX]\] /.test(line)) return "l todo done";
  if (/^\s*[-*] \[ \] /.test(line)) return "l todo";
  return "l";
};

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Inline Markdown в строке с сохранением исходных символов разметки в `.md-delim`,
 * чтобы `textOf()` всегда возвращал точный исходный Markdown без потерь (#34, #51, #56). */
function inlineHTML(raw: string, params?: ParamContext): string {
  // Разбиваем по инлайн-коду и inline-LaTeX, чтобы внутри них не срабатывали ** и *.
  const parts = raw.split(/(`[^`\n]+`|\$(?!\s)[^$\n]+?(?<!\s)\$)/g);
  return parts.map((part, idx) => {
    if (idx % 2 === 1) {
      if (part.startsWith("`")) {
        const inner = part.slice(1, -1);
        return `<span class="md-delim">\`</span><code class="md-code">${escape(inner)}</code><span class="md-delim">\`</span>`;
      }
      const tex = part.slice(1, -1);
      const res = renderLatexMath(tex, false);
      if (!res.ok) return `<span class="math-err" title="${escape(res.error)}">${escape(part)}</span>`;
      return `<span class="md-delim">${escape(part)}</span><span class="math-inline" contenteditable="false">${res.html}</span>`;
    }
    let s = escape(part);
    const unesc = (t: string) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    if (params && params.entries.length) {
      s = s.replace(/\{\{([^}\n]+?)\}\}/g, (full, expr) => {
        const rawExpr = unesc(expr);
        const ev = evaluateFormula(rawExpr, params);
        return ev.ok
          ? `<span class="md-delim">${full}</span><span class="param-val" contenteditable="false" title="${expr}">${escape(ev.text)}</span>`
          : `<span class="md-delim">${full}</span><span class="param-err" contenteditable="false" title="${escape(ev.error)}">!</span>`;
      });
    }
    // Сначала форматируем ** / ~~ / *, чтобы они не трогали атрибуты уже созданных <a> тегов вики-ссылок.
    s = s.replace(/\*\*([^*\n]+?)\*\*/g, '<span class="md-delim">**</span><strong>$1</strong><span class="md-delim">**</span>');
    s = s.replace(/~~([^~\n]+?)~~/g, '<span class="md-delim">~~</span><del>$1</del><span class="md-delim">~~</span>');
    s = s.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<span class="md-delim">*</span><em>$2</em><span class="md-delim">*</span>');
    s = s.replace(/\[\[([^\]]+)\]\]/g, (_m, rawEsc: string) => {
      const raw = unesc(rawEsc);
      const target = parseLinkTarget(raw);
      const pipeIdx = rawEsc.indexOf("|");
      if (pipeIdx >= 0) {
        const prefix = rawEsc.slice(0, pipeIdx + 1);
        const alias = rawEsc.slice(pipeIdx + 1);
        return `<a class="md-wikilink" href="#" data-wikilink="${escape(target.path)}"><span class="md-delim">[[${prefix}</span>${alias}<span class="md-delim">]]</span></a>`;
      }
      return `<a class="md-wikilink" href="#" data-wikilink="${escape(target.path)}"><span class="md-delim">[[</span>${rawEsc}<span class="md-delim">]]</span></a>`;
    });
    return s;
  }).join("");
}

function lineHTML(line: string, params?: ParamContext): string {
  const h = /^(#{1,3} )(.*)$/.exec(line);
  const body = h ? `<span class="mark">${h[1]}</span>${inlineHTML(h[2], params)}` : inlineHTML(line, params);
  return `<div class="${lineClass(line)}">${body || "<br>"}</div>`;
}

// ——— GFM-таблицы (#34) ———
const isTableRow = (line: string) => /^\s*\|?.+\|.+\|?\s*$/.test(line);
const isTableSep = (line: string) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
const splitCells = (line: string) =>
  line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

function tableBlockHTML(lines: string[], params?: ParamContext): string {
  const headers = splitCells(lines[0]);
  const aligns = splitCells(lines[1]).map((c) => {
    const l = c.startsWith(":"), r = c.endsWith(":");
    return l && r ? "center" : r ? "right" : "left";
  });
  const rows = lines.slice(2).map(splitCells);
  const th = headers.map((h, i) => `<th class="tbl-cell" contenteditable="true" data-tbl-r="-1" data-tbl-c="${i}" style="text-align:${aligns[i] ?? "left"}">${inlineHTML(h, params)}</th>`).join("");
  const trs = rows.map((r, ri) => `<tr>${headers.map((_, i) => `<td class="tbl-cell" contenteditable="true" data-tbl-r="${ri}" data-tbl-c="${i}" style="text-align:${aligns[i] ?? "left"}">${inlineHTML(r[i] ?? "", params)}</td>`).join("")}</tr>`).join("");
  const source = lines.join("\n");
  return `<div class="md-block md-table-block" contenteditable="false" data-source="${escape(source)}">
    <div class="md-table-tools">
      <button class="md-mini-btn" data-tbl-act="add-row">+ строка</button>
      <button class="md-mini-btn" data-tbl-act="del-row">− строка</button>
      <button class="md-mini-btn" data-tbl-act="add-col">+ колонка</button>
      <button class="md-mini-btn" data-tbl-act="del-col">− колонка</button>
      <button class="md-mini-btn" data-tbl-act="edit">код</button>
    </div>
    <table><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table></div>`;
}

function mathBlockHTML(bodyLines: string[], fullSource: string): string {
  const res = renderLatexMath(bodyLines.join("\n"), true);
  if (!res.ok) return errorBlockHTML("Формула LaTeX", res.error, fullSource);
  return `<div class="md-block md-math-block" contenteditable="false" data-source="${escape(fullSource)}" title="Нажми, чтобы редактировать формулу">${res.html}</div>`;
}

function paramsBlockHTML(fullSource: string, ctx: ParamContext): string {
  const rows = ctx.entries.map((e) => {
    const isNum = typeof e.value === "number" && /^-?\d+(?:\.\d+)?$/.test(e.expr);
    const valCell = e.error
      ? `<span class="param-err">${escape(e.error)}</span>`
      : isNum
        ? `<input class="param-input" data-param-name="${escape(e.name)}" value="${escape(e.expr)}" />`
        : `<span class="param-val">${escape(formatValue(e.value ?? ""))}</span><small class="param-expr">= ${escape(e.expr)}</small>`;
    return `<div class="param-row"><b>${escape(e.name)}</b><div>${valCell}</div></div>`;
  }).join("");
  return `<div class="md-block md-params-block" contenteditable="false" data-source="${escape(fullSource)}">
    <div class="md-block-bar"><span>параметры документа</span><button class="md-mini-btn" data-raw-edit>код</button></div>
    <div class="param-grid">${rows || `<small>нет параметров</small>`}</div></div>`;
}

function compareBlockHTML(bodyLines: string[], fullSource: string): string {
  const raw = bodyLines.join("\n");
  const parseImg = (key: string) => {
    const m = new RegExp(`^${key}:\\s*!\\[([^\\]]*)\\]\\(([^)]+)\\)`, "im").exec(raw)
      ?? new RegExp(`^${key}:\\s*(\\S+)`, "im").exec(raw);
    return m ? { alt: m[2] ? m[1] : key, src: (m[2] ?? m[1]).trim() } : null;
  };
  const before = parseImg("before");
  const after = parseImg("after");
  if (!before || !after) return errorBlockHTML("Сравнение изображений", "укажите before: и after:", fullSource);
  const mode = (/^mode:\s*(slider|opacity|side)/im.exec(raw)?.[1]?.toLowerCase() ?? "slider") as "slider" | "opacity" | "side";
  return `<div class="md-block md-compare-block mode-${mode}" contenteditable="false" data-source="${escape(fullSource)}" data-cmode="${mode}">
    <div class="md-block-bar">
      <span>сравнение изображений</span>
      <div class="cmp-modes">
        <button class="md-mini-btn${mode === "slider" ? " on" : ""}" data-cmp-mode="slider">ползунок</button>
        <button class="md-mini-btn${mode === "opacity" ? " on" : ""}" data-cmp-mode="opacity">прозрачность</button>
        <button class="md-mini-btn${mode === "side" ? " on" : ""}" data-cmp-mode="side">рядом</button>
        <button class="md-mini-btn" data-raw-edit>код</button>
      </div>
    </div>
    <div class="cmp-stage" style="--pos:50%;--op:0.5">
      <div class="cmp-layer cmp-before"><img src="${escape(before.src)}" alt="${escape(before.alt)}" /><small>${escape(before.alt || "до")}</small></div>
      <div class="cmp-layer cmp-after"><img src="${escape(after.src)}" alt="${escape(after.alt)}" /><small>${escape(after.alt || "после")}</small></div>
      <div class="cmp-divider"><i></i></div>
    </div>
    <input class="cmp-range" type="range" min="0" max="100" value="50" aria-label="сравнение" />
  </div>`;
}

function imageBlockHTML(alt: string, src: string, fullSource: string): string {
  return `<div class="md-block md-img-block" contenteditable="false" data-source="${escape(fullSource)}">
    <img src="${escape(src)}" alt="${escape(alt)}" />
    <div class="md-img-overlay">
      <button class="md-mini-btn" data-img-compare data-img-src="${escape(src)}" data-img-alt="${escape(alt)}">сравнить с другим</button>
      <button class="md-mini-btn" data-raw-edit>код</button>
    </div>
  </div>`;
}

let widgetResolver: ((name: string) => WidgetDef | undefined) | null = null;
export function setWidgetResolver(fn: (name: string) => WidgetDef | undefined) { widgetResolver = fn; }

let linkResolver: ((path: string) => string | undefined) | null = null;
export function setLinkResolver(fn: (path: string) => string | undefined) { linkResolver = fn; }

function embedBlockHTML(rawTarget: string, fullSource: string, depth: number): string {
  if (depth > 2) return errorBlockHTML("Связанный фрагмент", `превышена глубина вложенности: ${rawTarget}`, fullSource);
  const res = resolveEmbed(rawTarget, (p) => linkResolver?.(p));
  if (!res.ok) {
    return errorBlockHTML("Связанный фрагмент", res.error ?? "не удалось загрузить источник", fullSource);
  }
  const inner = renderBlocks(res.content ?? "", depth + 1);
  return `<div class="md-block md-embed-block" contenteditable="false" data-source="${escape(fullSource)}" data-embed-path="${escape(res.target.path)}">
    <div class="md-block-bar">
      <span>связь · ${escape(res.target.raw)}</span>
      <div class="md-widget-tools">
        <button class="md-mini-btn" data-embed-open="${escape(res.target.path)}">открыть источник</button>
        <button class="md-mini-btn" data-raw-edit>код</button>
      </div>
    </div>
    <div class="md-embed-body">${inner}</div>
  </div>`;
}

export const WIDGET_MIN_W = 240;
export const WIDGET_MAX_W = 824;
export const WIDGET_MIN_H = 80;
export const WIDGET_MAX_H = 720;

export function clampWidgetDim(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

export function parseWidgetSize(raw: string): { width?: number; height?: number } {
  const wm = raw.match(/^width:\s*(\d+)/im);
  const hm = raw.match(/^height:\s*(\d+)/im);
  const res: { width?: number; height?: number } = {};
  if (wm) res.width = clampWidgetDim(Number(wm[1]), WIDGET_MIN_W, WIDGET_MAX_W);
  if (hm) res.height = clampWidgetDim(Number(hm[1]), WIDGET_MIN_H, WIDGET_MAX_H);
  return res;
}

/** Обновляет width/height в исходнике блока ```widget, сохраняя id и state (#66). */
export function updateWidgetSourceSize(source: string, width?: number, height?: number): string {
  const lines = source.split("\n");
  if (lines.length < 2) return source;
  const open = lines[0];
  const close = lines[lines.length - 1];
  const body = lines.slice(1, -1).filter((l) => !/^(?:width|height):\s*\d+/i.test(l.trim()));
  const insertAt = body.findIndex((l) => /^state:/i.test(l.trim()));
  const dims: string[] = [];
  if (width !== undefined) dims.push(`width: ${clampWidgetDim(width, WIDGET_MIN_W, WIDGET_MAX_W)}`);
  if (height !== undefined) dims.push(`height: ${clampWidgetDim(height, WIDGET_MIN_H, WIDGET_MAX_H)}`);
  if (insertAt >= 0) body.splice(insertAt, 0, ...dims);
  else body.push(...dims);
  return [open, ...body, close].join("\n");
}

function widgetInstanceHTML(bodyLines: string[], fullSource: string, idx: number): string {
  const raw = bodyLines.join("\n");
  const id = raw.match(/^id:\s*(.+)$/im)?.[1]?.trim() ?? "";
  let state: Record<string, unknown> = {};
  const sm = raw.match(/^state:\s*(\{[\s\S]*\})$/im);
  if (sm) { try { state = JSON.parse(sm[1]); } catch { /* ignore */ } }
  const { width, height } = parseWidgetSize(raw);
  const def = id ? widgetResolver?.(id) : undefined;
  const instId = `w-${idx}-${id}`;
  const docHtml = def
    ? buildWidgetIframeDoc(def, state, instId)
    : `<!doctype html><html><body style="font:12px system-ui;color:#86868b;padding:10px">Виджет «${escape(id || "?")}» не найден в папке «виджеты/»</body></html>`;
  const blockStyle = width ? ` style="width:min(${width}px, 100%)"` : "";
  const frameStyle = height ? ` style="height:${height}px"` : "";
  const dimLabel = width || height ? `${width ?? "авто"}×${height ?? "авто"}` : "";
  return `<div class="md-block md-widget-block" contenteditable="false" data-source="${escape(fullSource)}" data-widget-inst="${escape(instId)}" data-widget-id="${escape(id)}"${blockStyle}>
    <div class="md-block-bar">
      <span>виджет · ${escape(id || "без имени")}${dimLabel ? ` <small class="md-widget-dim">${dimLabel}</small>` : ""}</span>
      <div class="md-widget-tools">
        <button class="md-mini-btn" data-wsize="s" title="компактный (360×180)" aria-label="размер S">S</button>
        <button class="md-mini-btn" data-wsize="m" title="средний (560×260)" aria-label="размер M">M</button>
        <button class="md-mini-btn" data-wsize="l" title="крупный (760×380)" aria-label="размер L">L</button>
        <button class="md-mini-btn" data-wsize="auto" title="сбросить размер" aria-label="сбросить размер">авто</button>
        <button class="md-mini-btn" data-raw-edit>код</button>
      </div>
    </div>
    <iframe class="widget-frame inline" sandbox="allow-scripts" srcdoc="${escape(docHtml)}"${frameStyle}></iframe>
    <div class="md-widget-resize md-widget-resize-e" data-wresize="e" title="изменить ширину"></div>
    <div class="md-widget-resize md-widget-resize-s" data-wresize="s" title="изменить высоту"></div>
    <div class="md-widget-resize md-widget-resize-se" data-wresize="se" title="изменить размер"></div>
  </div>`;
}

// ——— Безопасный HTML-виджет (#32): без JS, сети и опасных тегов ———
const SAFE_TAGS = new Set([
  "div", "span", "p", "b", "strong", "i", "em", "u", "s", "del", "small", "mark", "br", "hr",
  "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "dl", "dt", "dd",
  "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "figure", "figcaption",
  "blockquote", "pre", "code", "section", "article", "header", "footer", "aside", "nav", "style",
  "svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "tspan", "defs", "lineargradient", "stop", "title",
]);
const SAFE_ATTRS = new Set([
  "class", "style", "title", "colspan", "rowspan", "align", "valign",
  "viewbox", "width", "height", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry",
  "d", "points", "fill", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin",
  "opacity", "fill-opacity", "stroke-opacity", "transform", "text-anchor", "dominant-baseline",
  "font-size", "font-weight", "offset", "stop-color", "stop-opacity", "id",
]);

function safeCss(css: string): string {
  // Запрещаем внешние запросы (url, @import), expression() и behavior.
  if (/(?:url\s*\(|@import|expression\s*\(|javascript:|vbscript:|behavior\s*:)/i.test(css)) return "";
  return css;
}

export function sanitizeWidgetHTML(raw: string): { ok: true; html: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: "пустой HTML-блок" };
  if (typeof DOMParser === "undefined") return { ok: false, error: "DOMParser недоступен" };
  const doc = new DOMParser().parseFromString(`<div>${trimmed}</div>`, "text/html");
  const container = doc.body.firstElementChild;
  if (!container) return { ok: false, error: "не удалось разобрать HTML" };

  const cleanNode = (node: Node): void => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.COMMENT_NODE) {
        child.remove();
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child as Element;
      const tag = el.tagName.toLowerCase();
      if (!SAFE_TAGS.has(tag)) {
        el.remove();
        continue;
      }
      if (tag === "style") {
        const cleaned = safeCss(el.textContent ?? "");
        if (!cleaned) { el.remove(); continue; }
        // Изолируем правила внутри .md-html-sandbox, чтобы стиль виджета не сломал приложение.
        el.textContent = cleaned.replace(/(^|[}\s])([^{}@]+)\{/g, (_, pre, sel) =>
          `${pre}${sel.split(",").map((s: string) => `.md-html-sandbox ${s.trim()}`).join(", ")} {`);
        continue;
      }
      for (const attr of [...el.attributes]) {
        const name = attr.name.toLowerCase();
        const val = attr.value;
        if (name.startsWith("on") || !SAFE_ATTRS.has(name)) {
          el.removeAttribute(attr.name);
          continue;
        }
        if (name === "style") {
          const c = safeCss(val);
          if (!c) el.removeAttribute(attr.name);
          else el.setAttribute(attr.name, c);
        } else if (/(?:javascript:|vbscript:|data:|https?:\/\/)/i.test(val)) {
          el.removeAttribute(attr.name);
        }
      }
      cleanNode(el);
    }
  };
  cleanNode(container);
  const html = container.innerHTML.trim();
  if (!html) return { ok: false, error: "HTML не содержит безопасных элементов" };
  return { ok: true, html };
}

function htmlBlockHTML(bodyLines: string[], fullSource: string): string {
  const res = sanitizeWidgetHTML(bodyLines.join("\n"));
  if (!res.ok) {
    return errorBlockHTML("HTML-виджет", res.error, fullSource);
  }
  return `<div class="md-block md-html-block" contenteditable="false" data-source="${escape(fullSource)}" title="Нажми, чтобы редактировать HTML"><div class="md-html-sandbox">${res.html}</div></div>`;
}

// ——— Локальный безопасный рендерер диаграмм (#32, #64): flowchart/graph, sequenceDiagram, stateDiagram, mindmap ———
export function renderMermaidSVG(code: string): { ok: true; svg: string; title?: string } | { ok: false; error: string } {
  const rawLines = code.split("\n");
  let diagramTitle = "";
  for (const raw of rawLines) {
    const tm = /^(?:%%\s*title:\s*|title:\s*)(.+)$/i.exec(raw.trim());
    if (tm) { diagramTitle = tm[1].trim(); break; }
  }
  const lines = rawLines.map((l) => l.trim()).filter((l) => l && !l.startsWith("%%") && !/^title:\s*/i.test(l));
  if (!lines.length) return { ok: false, error: "пустая схема" };
  const head = lines[0];
  const a11y = diagramTitle ? ` role="img" aria-label="${escape(diagramTitle)}"` : ` role="img" aria-label="Схема"`;
  const titleTag = diagramTitle ? `<title>${escape(diagramTitle)}</title>` : "";

  if (/^(?:flowchart|graph)\s+(TD|TB|LR|RL|BT)\b/i.test(head)) {
    const dir = head.split(/\s+/)[1].toUpperCase();
    const horizontal = dir === "LR" || dir === "RL";
    const nodes = new Map<string, { id: string; label: string; shape: "rect" | "round" | "diamond" }>();
    const edges: { from: string; to: string; label: string; dashed: boolean }[] = [];

    const parseNode = (token: string): string | null => {
      const m = /^([A-Za-zА-Яа-яЁё0-9_-]+)(?:\[\s*"?([^"\]]+)"?\s*\]|\(\s*"?([^")]+)"?\s*\)|\{\s*"?([^"}]+)"?\s*\})?$/.exec(token.trim());
      if (!m) return null;
      const id = m[1];
      const label = m[2] ?? m[3] ?? m[4] ?? nodes.get(id)?.label ?? id;
      const shape: "rect" | "round" | "diamond" = m[4] ? "diamond" : m[3] ? "round" : (nodes.get(id)?.shape ?? "rect");
      nodes.set(id, { id, label, shape });
      return id;
    };

    for (const line of lines.slice(1)) {
      if (/^(?:subgraph|end|style|classDef|class|linkStyle)\b/i.test(line)) continue;
      const edgeMatch = /^(.+?)\s*(-->|-\.->|---|==>)\s*(?:\|([^|]+)\|\s*)?(.+)$/.exec(line);
      if (edgeMatch) {
        const from = parseNode(edgeMatch[1]);
        const to = parseNode(edgeMatch[4]);
        if (!from || !to) return { ok: false, error: `непонятная связь: ${line}` };
        edges.push({ from, to, label: (edgeMatch[3] ?? "").trim(), dashed: edgeMatch[2] === "-.->" });
      } else if (!parseNode(line)) {
        return { ok: false, error: `непонятная строка: ${line}` };
      }
    }
    if (!nodes.size) return { ok: false, error: "в схеме нет узлов" };

    // Простое уровневое расположение (BFS от корней).
    const order = [...nodes.keys()];
    const indeg = new Map(order.map((k) => [k, 0]));
    const adj = new Map<string, string[]>(order.map((k) => [k, []]));
    for (const e of edges) {
      adj.get(e.from)!.push(e.to);
      indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
    }
    const level = new Map<string, number>();
    const queue = order.filter((k) => (indeg.get(k) ?? 0) === 0);
    if (!queue.length) queue.push(order[0]);
    for (const q of queue) level.set(q, 0);
    for (let i = 0; i < queue.length; i++) {
      const u = queue[i];
      const lu = level.get(u) ?? 0;
      for (const v of adj.get(u) ?? []) {
        if (!level.has(v)) { level.set(v, lu + 1); queue.push(v); }
      }
    }
    for (const k of order) if (!level.has(k)) level.set(k, 0);

    const groups = new Map<number, string[]>();
    for (const k of order) {
      const l = level.get(k) ?? 0;
      if (!groups.has(l)) groups.set(l, []);
      groups.get(l)!.push(k);
    }

    const boxW = 148, boxH = 42, gapX = 48, gapY = 56, pad = 24;
    const pos = new Map<string, { x: number; y: number }>();
    let maxX = 0, maxY = 0;
    for (const [lvl, ids] of groups) {
      ids.forEach((id, idx) => {
        const x = pad + (horizontal ? lvl * (boxW + gapX) : idx * (boxW + gapX));
        const y = pad + (horizontal ? idx * (boxH + gapY) : lvl * (boxH + gapY));
        pos.set(id, { x, y });
        maxX = Math.max(maxX, x + boxW + pad);
        maxY = Math.max(maxY, y + boxH + pad);
      });
    }

    const svgEdges = edges.map((e) => {
      const a = pos.get(e.from)!, b = pos.get(e.to)!;
      const x1 = horizontal ? a.x + boxW : a.x + boxW / 2;
      const y1 = horizontal ? a.y + boxH / 2 : a.y + boxH;
      const x2 = horizontal ? b.x : b.x + boxW / 2;
      const y2 = horizontal ? b.y + boxH / 2 : b.y;
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      const dash = e.dashed ? ' stroke-dasharray="5 4"' : "";
      const lbl = e.label ? `<text x="${mx}" y="${my - 6}" text-anchor="middle" class="m-edge-label">${escape(e.label)}</text>` : "";
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="m-edge"${dash} marker-end="url(#m-arrow)"/>${lbl}`;
    }).join("");

    const svgNodes = order.map((id) => {
      const n = nodes.get(id)!, p = pos.get(id)!;
      const rx = n.shape === "round" ? 21 : 10;
      const shape = n.shape === "diamond"
        ? `<polygon points="${p.x + boxW / 2},${p.y - 4} ${p.x + boxW + 4},${p.y + boxH / 2} ${p.x + boxW / 2},${p.y + boxH + 4} ${p.x - 4},${p.y + boxH / 2}" class="m-node"/>`
        : `<rect x="${p.x}" y="${p.y}" width="${boxW}" height="${boxH}" rx="${rx}" class="m-node"/>`;
      return `${shape}<text x="${p.x + boxW / 2}" y="${p.y + boxH / 2 + 4}" text-anchor="middle" class="m-label">${escape(n.label)}</text>`;
    }).join("");

    return {
      ok: true,
      svg: `<svg class="mermaid-svg" viewBox="0 0 ${maxX} ${maxY}" width="${maxX}" height="${maxY}" role="img" aria-label="Mermaid flowchart"><defs><marker id="m-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" class="m-arrow"/></marker></defs>${svgEdges}${svgNodes}</svg>`,
    };
  }

  if (/^sequenceDiagram\b/i.test(head)) {
    const actors: string[] = [];
    const labels = new Map<string, string>();
    const msgs: { from: string; to: string; text: string; dashed: boolean }[] = [];
    const ensure = (id: string, label?: string) => {
      if (!actors.includes(id)) actors.push(id);
      if (label) labels.set(id, label);
    };
    for (const line of lines.slice(1)) {
      const p = /^(?:participant|actor)\s+([A-Za-zА-Яа-яЁё0-9_-]+)(?:\s+as\s+(.+))?$/i.exec(line);
      if (p) { ensure(p[1], p[2]?.trim()); continue; }
      const m = /^([A-Za-zА-Яа-яЁё0-9_-]+)\s*(-->>|->>|-->|->)\s*([A-Za-zА-Яа-яЁё0-9_-]+)\s*:\s*(.*)$/.exec(line);
      if (m) {
        ensure(m[1]); ensure(m[3]);
        msgs.push({ from: m[1], to: m[3], text: m[4].trim(), dashed: m[2].startsWith("--") });
        continue;
      }
      return { ok: false, error: `непонятная строка: ${line}` };
    }
    if (!actors.length) return { ok: false, error: "в диаграмме нет участников" };
    const colW = 156, pad = 24, headH = 36, rowH = 44;
    const width = pad * 2 + Math.max(actors.length - 1, 1) * colW + 120;
    const height = pad * 2 + headH + Math.max(msgs.length, 1) * rowH + 24;
    const cx = (id: string) => pad + 60 + actors.indexOf(id) * colW;
    const lifelines = actors.map((id) => {
      const x = cx(id);
      return `<line x1="${x}" y1="${pad + headH}" x2="${x}" y2="${height - pad}" class="m-lifeline"/>
        <rect x="${x - 56}" y="${pad}" width="112" height="${headH}" rx="10" class="m-node"/>
        <text x="${x}" y="${pad + 22}" text-anchor="middle" class="m-label">${escape(labels.get(id) ?? id)}</text>`;
    }).join("");
    const arrows = msgs.map((m, i) => {
      const y = pad + headH + 28 + i * rowH;
      const x1 = cx(m.from), x2 = cx(m.to);
      const dash = m.dashed ? ' stroke-dasharray="5 4"' : "";
      return `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" class="m-edge"${dash} marker-end="url(#m-arrow)"/>
        <text x="${(x1 + x2) / 2}" y="${y - 6}" text-anchor="middle" class="m-edge-label">${escape(m.text)}</text>`;
    }).join("");
    return {
      ok: true,
      svg: `<svg class="mermaid-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Mermaid sequence diagram"><defs><marker id="m-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" class="m-arrow"/></marker></defs>${lifelines}${arrows}</svg>`,
    };
  }

  if (/^stateDiagram(?:-v2)?\b/i.test(head)) {
    const states: string[] = [];
    const edges: { from: string; to: string; label: string }[] = [];
    const addState = (name: string) => { if (!states.includes(name)) states.push(name); };
    for (const line of lines.slice(1)) {
      const m = /^(\[\*\]|[A-Za-zА-Яа-яЁё0-9_-]+)\s*-->\s*(\[\*\]|[A-Za-zА-Яа-яЁё0-9_-]+)(?:\s*:\s*(.+))?$/.exec(line);
      if (m) {
        addState(m[1]);
        addState(m[2]);
        edges.push({ from: m[1], to: m[2], label: (m[3] ?? "").trim() });
      }
    }
    if (!states.length) return { ok: false, error: "в stateDiagram нет состояний" };
    const boxW = 136, boxH = 38, gapX = 54, pad = 24;
    const pos = new Map<string, { x: number; y: number }>();
    states.forEach((st, i) => pos.set(st, { x: pad + i * (boxW + gapX), y: pad + 18 }));
    const width = pad * 2 + states.length * boxW + Math.max(0, states.length - 1) * gapX;
    const height = pad * 2 + boxH + 46;
    const parts: string[] = [
      `<svg class="mermaid-svg"${a11y} viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${titleTag}`,
      `<defs><marker id="st-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,1 L9,5 L0,9 z" fill="currentColor" opacity="0.55"/></marker></defs>`,
    ];
    for (const e of edges) {
      const a = pos.get(e.from)!, b = pos.get(e.to)!;
      const x1 = a.x + boxW, y1 = a.y + boxH / 2, x2 = b.x, y2 = b.y + boxH / 2;
      const curved = Math.abs(b.x - a.x) > boxW + gapX + 10 || b.x <= a.x;
      const d = curved ? `M ${a.x + boxW / 2} ${a.y + boxH} Q ${(a.x + b.x + boxW) / 2} ${height - 6} ${b.x + boxW / 2} ${b.y + boxH}` : `M ${x1} ${y1} L ${x2} ${y2}`;
      parts.push(`<path d="${d}" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.5" marker-end="url(#st-arrow)"/>`);
      if (e.label) {
        const lx = (a.x + b.x + boxW) / 2;
        const ly = curved ? height - 12 : y1 - 8;
        parts.push(`<text x="${lx}" y="${ly}" text-anchor="middle" font-size="11" fill="currentColor" opacity="0.72">${escape(e.label)}</text>`);
      }
    }
    for (const st of states) {
      const p = pos.get(st)!;
      if (st === "[*]") {
        parts.push(`<circle cx="${p.x + boxW / 2}" cy="${p.y + boxH / 2}" r="10" fill="currentColor" fill-opacity="0.8"/>`);
      } else {
        parts.push(`<rect x="${p.x}" y="${p.y}" width="${boxW}" height="${boxH}" rx="19" fill="rgba(128,128,136,0.12)" stroke="currentColor" stroke-opacity="0.28" stroke-width="1.2"/>`);
        parts.push(`<text x="${p.x + boxW / 2}" y="${p.y + boxH / 2 + 4}" text-anchor="middle" font-size="12" fill="currentColor">${escape(st)}</text>`);
      }
    }
    parts.push(`</svg>`);
    return { ok: true, svg: parts.join(""), title: diagramTitle || "состояния" };
  }

  if (/^mindmap\b/i.test(head)) {
    const items = rawLines.slice(1)
      .filter((l) => l.trim() && !l.trim().startsWith("%%") && !/^title:\s*/i.test(l.trim()))
      .map((l) => ({ indent: l.search(/\S/), label: l.trim().replace(/^[(\[{]+|[)\]}]+$/g, "") }));
    if (!items.length) return { ok: false, error: "пустая карта мыслей" };
    const rootItem = items[0];
    const branches = items.slice(1);
    const pad = 24, rootW = 148, branchW = 160, rowH = 34, gapY = 12;
    const height = Math.max(100, pad * 2 + Math.max(1, branches.length) * (rowH + gapY) - gapY);
    const width = pad * 2 + rootW + 70 + branchW;
    const rootY = height / 2 - rowH / 2;
    const parts: string[] = [
      `<svg class="mermaid-svg"${a11y} viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${titleTag}`,
      `<rect x="${pad}" y="${rootY}" width="${rootW}" height="${rowH}" rx="17" fill="rgba(229,77,51,0.14)" stroke="rgba(229,77,51,0.55)" stroke-width="1.4"/>`,
      `<text x="${pad + rootW / 2}" y="${rootY + 21}" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">${escape(rootItem.label)}</text>`,
    ];
    branches.forEach((b, i) => {
      const x = pad + rootW + 70 + Math.min(24, Math.max(0, (b.indent - rootItem.indent - 2) * 8));
      const y = pad + i * (rowH + gapY);
      const cx1 = pad + rootW + 30;
      parts.push(`<path d="M ${pad + rootW} ${rootY + rowH / 2} C ${cx1} ${rootY + rowH / 2}, ${cx1} ${y + rowH / 2}, ${x} ${y + rowH / 2}" fill="none" stroke="currentColor" stroke-opacity="0.35" stroke-width="1.4"/>`);
      parts.push(`<rect x="${x}" y="${y}" width="${branchW - 12}" height="${rowH}" rx="10" fill="rgba(128,128,136,0.1)" stroke="currentColor" stroke-opacity="0.22" stroke-width="1.1"/>`);
      parts.push(`<text x="${x + 12}" y="${y + 21}" font-size="12" fill="currentColor">${escape(b.label)}</text>`);
    });
    parts.push(`</svg>`);
    return { ok: true, svg: parts.join(""), title: diagramTitle || "карта мыслей" };
  }

  return { ok: false, error: `тип схемы «${head}» пока не поддерживается` };
}

function mermaidBlockHTML(bodyLines: string[], fullSource: string): string {
  const res = renderMermaidSVG(bodyLines.join("\n"));
  if (!res.ok) {
    return errorBlockHTML("Схема", res.error, fullSource);
  }
  const label = res.title || "схема";
  return `<div class="md-block md-mermaid-block" contenteditable="false" data-source="${escape(fullSource)}" title="Нажми, чтобы редактировать схему">
    <div class="md-block-bar"><span>схема · ${escape(label)}</span><button class="md-mini-btn" data-raw-edit>код</button></div>
    <div class="md-mermaid-stage">${res.svg}</div>
  </div>`;
}

function errorBlockHTML(kind: string, reason: string, fullSource: string): string {
  return `<div class="md-block md-block-error" contenteditable="false" data-source="${escape(fullSource)}" title="Нажми, чтобы исправить исходник"><div class="md-error-head">${escape(kind)}: ${escape(reason)}</div><pre>${escape(fullSource)}</pre></div>`;
}

/** Разбивает Markdown на обычные строки и отрендеренные блоки (таблицы, HTML-виджеты, Mermaid, LaTeX, параметры, сравнение, виджеты, связанные фрагменты). */
function renderBlocks(text: string, depth = 0): string {
  const params = evaluateDocumentParams(text);
  const lines = text.split("\n");
  const out: string[] = [];
  let widgetIdx = 0;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    // Связанный экземпляр фрагмента ![[путь/заметка^block-id]] (#52)
    const emb = /^!\[\[([^\]]+)\]\]$/.exec(trimmed);
    if (emb) {
      out.push(embedBlockHTML(emb[1], lines[i], depth));
      continue;
    }
    // Блочная математика $$ ... $$
    if (trimmed.startsWith("$$")) {
      if (trimmed.endsWith("$$") && trimmed.length > 4) {
        out.push(mathBlockHTML([trimmed.slice(2, -2)], lines[i]));
        continue;
      }
      let end = -1;
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].trim().startsWith("$$")) { end = j; break; }
      }
      if (end !== -1) {
        out.push(mathBlockHTML(lines.slice(i + 1, end), lines.slice(i, end + 1).join("\n")));
        i = end;
        continue;
      }
    }
    const fence = /^```(html|mermaid|diagram|scheme|params|compare|widget)\s*$/i.exec(trimmed);
    if (fence) {
      const lang = fence[1].toLowerCase();
      let end = -1;
      for (let j = i + 1; j < lines.length; j++) {
        if (/^```\s*$/.test(lines[j].trim())) { end = j; break; }
      }
      if (end !== -1) {
        const body = lines.slice(i + 1, end);
        const full = lines.slice(i, end + 1).join("\n");
        if (lang === "html") out.push(htmlBlockHTML(body, full));
        else if (lang === "mermaid" || lang === "diagram" || lang === "scheme") out.push(mermaidBlockHTML(body, full));
        else if (lang === "params") out.push(paramsBlockHTML(full, params));
        else if (lang === "compare") out.push(compareBlockHTML(body, full));
        else if (lang === "widget") out.push(widgetInstanceHTML(body, full, widgetIdx++));
        i = end;
        continue;
      }
    }
    const imgLine = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
    if (imgLine) {
      out.push(imageBlockHTML(imgLine[1], imgLine[2].trim(), lines[i]));
      continue;
    }
    if (i + 2 < lines.length && isTableRow(lines[i]) && isTableSep(lines[i + 1]) && isTableRow(lines[i + 2])) {
      let end = i + 2;
      while (end + 1 < lines.length && isTableRow(lines[end + 1]) && !lines[end + 1].trim().startsWith("```")) end++;
      out.push(tableBlockHTML(lines.slice(i, end + 1), params));
      i = end;
      continue;
    }
    out.push(lineHTML(lines[i], params));
  }
  return out.join("");
}

export function editorHTML(text: string): string {
  return `<div class="note-text" contenteditable="plaintext-only" spellcheck="true">${renderBlocks(text)}</div>`;
}

function rawLineText(node: Node): string {
  if (node.nodeType === 3) return node.textContent ?? "";
  if (node instanceof HTMLElement) {
    if (node.classList.contains("math-inline") || node.classList.contains("param-val") || node.classList.contains("param-err")) return "";
    if (node.nodeName === "BR") return "";
    let s = "";
    node.childNodes.forEach((c) => { s += rawLineText(c); });
    return s;
  }
  return "";
}

export function textOf(root: HTMLElement): string {
  // Блок на строку; у отрендеренных виджетов/таблиц читаем точный исходник из data-source.
  const lines: string[] = [];
  root.childNodes.forEach((node) => {
    if (node instanceof HTMLElement && node.dataset.source !== undefined) {
      lines.push(node.dataset.source);
      return;
    }
    const t = node.nodeName === "BR" ? "" : rawLineText(node);
    lines.push(...t.split("\n"));
  });
  return lines.join("\n");
}

function caret(root: HTMLElement): { line: number; column: number } | null {
  const sel = getSelection();
  if (!sel || !sel.rangeCount || !root.contains(sel.anchorNode)) return null;
  const range = sel.getRangeAt(0);
  const pre = document.createRange();
  pre.selectNodeContents(root);
  pre.setEnd(range.startContainer, range.startOffset);
  const before = textOf(fragmentRoot(pre));
  const lines = before.split("\n");
  return { line: lines.length - 1, column: lines.at(-1)!.length };
}

function fragmentRoot(range: Range): HTMLElement {
  const div = document.createElement("div");
  div.appendChild(range.cloneContents());
  return div;
}

function place(root: HTMLElement, at: { line: number; column: number }) {
  let remaining = at.line;
  let target: Element | null = null;
  for (const child of [...root.children]) {
    const span = child instanceof HTMLElement && child.dataset.source !== undefined
      ? child.dataset.source.split("\n").length
      : 1;
    if (remaining < span) { target = child; break; }
    remaining -= span;
  }
  const line = target ?? root.lastElementChild;
  if (!line || (line instanceof HTMLElement && line.dataset.source !== undefined)) return;
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  let left = at.column;
  let node: Node | null;
  const range = document.createRange();
  while ((node = walker.nextNode())) {
    const len = node.textContent!.length;
    if (left <= len) { range.setStart(node, left); break; }
    left -= len;
  }
  if (!node) range.setStart(line, 0);
  range.collapse(true);
  const sel = getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
}

function markActiveLine(root: HTMLElement) {
  const sel = getSelection();
  const active = sel?.rangeCount && root.contains(sel.anchorNode)
    ? (sel.anchorNode instanceof HTMLElement ? sel.anchorNode : sel.anchorNode?.parentElement)?.closest<HTMLElement>(".l")
    : null;
  root.querySelectorAll<HTMLElement>(".l.active-line").forEach((el) => { if (el !== active) el.classList.remove("active-line"); });
  if (active && root.contains(active)) active.classList.add("active-line");
}

/** Подписывает редактор: отдаёт текст на каждую правку. */
export function bindMarkdown(root: HTMLElement, onText: (text: string) => void) {
  const revealSource = (block: HTMLElement) => {
    if (block.dataset.source === undefined) return;
    const sourceLines = block.dataset.source.split("\n");
    const frag = document.createDocumentFragment();
    const tmp = document.createElement("div");
    tmp.innerHTML = sourceLines.map((l) => lineHTML(l)).join("");
    const firstLine = tmp.firstElementChild as HTMLElement | null;
    while (tmp.firstChild) frag.appendChild(tmp.firstChild);
    block.replaceWith(frag);
    if (firstLine) {
      const range = document.createRange();
      range.selectNodeContents(firstLine);
      range.collapse(false);
      const sel = getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
    }
    root.focus();
    markActiveLine(root);
  };

  // Сохранение состояния экземпляров HTML-виджетов (#55) обратно в Markdown-документ.
  const onWidgetMsg = (ev: MessageEvent) => {
    if (!root.isConnected) { removeEventListener("message", onWidgetMsg); return; }
    if (!ev.data || ev.data.type !== "notes-widget-state") return;
    const inst = root.querySelector<HTMLElement>(`.md-widget-block[data-widget-inst="${CSS.escape(String(ev.data.id))}"]`);
    if (!inst) return;
    const id = inst.dataset.widgetId ?? "";
    const prevLines = (inst.dataset.source ?? "").split("\n");
    const extraDims = prevLines.filter((l) => /^(?:width|height)\s*:/i.test(l.trim()));
    inst.dataset.source = `\`\`\`widget\nid: ${id}${extraDims.length ? "\n" + extraDims.join("\n") : ""}\nstate: ${JSON.stringify(ev.data.state ?? {})}\n\`\`\``;
    onText(textOf(root));
  };
  addEventListener("message", onWidgetMsg);

  // Живой ползунок сравнения изображений (#53), интерактивные параметры (#51) и графическое редактирование ячеек таблиц.
  const syncTableSource = (block: HTMLElement) => {
    const oldLines = (block.dataset.source ?? "").split("\n");
    const sep = oldLines[1] && isTableSep(oldLines[1]) ? oldLines[1] : null;
    const ths = [...block.querySelectorAll<HTMLElement>("thead th")].map((c) => rawLineText(c).replace(/\|/g, "\\|").replace(/\n+/g, " ").trim());
    const colCount = Math.max(1, ths.length);
    const sepLine = sep && splitCells(sep).length === colCount ? sep : `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`;
    const bodyRows = [...block.querySelectorAll<HTMLTableRowElement>("tbody tr")].map((tr) => {
      const cells = [...tr.querySelectorAll<HTMLElement>("td")].map((c) => rawLineText(c).replace(/\|/g, "\\|").replace(/\n+/g, " ").trim());
      while (cells.length < colCount) cells.push("");
      return `| ${cells.slice(0, colCount).join(" | ")} |`;
    });
    block.dataset.source = [`| ${ths.join(" | ")} |`, sepLine, ...bodyRows].join("\n");
    onText(textOf(root));
  };

  root.addEventListener("keydown", (e) => {
    const cell = (e.target as HTMLElement)?.closest?.<HTMLElement>(".tbl-cell");
    if (!cell) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      const block = cell.closest<HTMLElement>(".md-table-block");
      if (!block) return;
      const r = Number(cell.dataset.tblR);
      const c = Number(cell.dataset.tblC);
      const next = block.querySelector<HTMLElement>(`.tbl-cell[data-tbl-r="${r + 1}"][data-tbl-c="${c}"]`);
      next?.focus();
    }
  }, true);

  root.addEventListener("input", (e) => {
    const target = e.target as HTMLElement;
    const tblCell = target.closest?.<HTMLElement>(".tbl-cell");
    if (tblCell) {
      e.stopPropagation();
      const block = tblCell.closest<HTMLElement>(".md-table-block");
      if (block) syncTableSource(block);
      return;
    }
    if (target.classList.contains("cmp-range")) {
      e.stopPropagation();
      const val = (target as HTMLInputElement).value;
      const stage = target.closest(".md-compare-block")?.querySelector<HTMLElement>(".cmp-stage");
      if (stage) {
        stage.style.setProperty("--pos", `${val}%`);
        stage.style.setProperty("--op", String(Number(val) / 100));
      }
      return;
    }
    if (target.classList.contains("param-input")) {
      e.stopPropagation();
      const name = target.dataset.paramName!;
      const nextVal = (target as HTMLInputElement).value;
      const block = target.closest<HTMLElement>(".md-params-block");
      if (block && block.dataset.source !== undefined) {
        const re = new RegExp(`(^\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*=\\s*)(.+)$`, "m");
        block.dataset.source = block.dataset.source.replace(re, `$1${nextVal}`);
        const full = textOf(root);
        onText(full);
        // Пересчитываем зависимые формулы, сохраняя фокус в инпуте параметра.
        const selStart = (target as HTMLInputElement).selectionStart;
        root.innerHTML = renderBlocks(full);
        const restored = root.querySelector<HTMLInputElement>(`.param-input[data-param-name="${CSS.escape(name)}"]`);
        if (restored) { restored.focus(); if (selStart !== null) restored.setSelectionRange(selStart, selStart); }
      }
      return;
    }
  }, true);

  root.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const block = target.closest<HTMLElement>(".md-block");
    if (block && root.contains(block) && block.dataset.source !== undefined) {
      if (target.closest("[data-raw-edit]")) { revealSource(block); return; }
      const wsize = target.closest<HTMLElement>("[data-wsize]");
      if (wsize && block.classList.contains("md-widget-block")) {
        const preset = wsize.dataset.wsize;
        const iframe = block.querySelector<HTMLIFrameElement>("iframe.widget-frame");
        let w: number | undefined;
        let h: number | undefined;
        if (preset === "s") { w = 360; h = 180; }
        else if (preset === "m") { w = 560; h = 260; }
        else if (preset === "l") { w = 760; h = 380; }
        block.style.width = w ? `min(${w}px, 100%)` : "";
        if (iframe) iframe.style.height = h ? `${h}px` : "";
        const badge = block.querySelector(".md-widget-dim");
        if (badge) badge.textContent = w || h ? `${w ?? "авто"}×${h ?? "авто"}` : "";
        block.dataset.source = updateWidgetSourceSize(block.dataset.source, w, h);
        onText(textOf(root));
        return;
      }
      const cmpMode = target.closest<HTMLElement>("[data-cmp-mode]");
      if (cmpMode) {
        const mode = cmpMode.dataset.cmpMode!;
        block.classList.remove("mode-slider", "mode-opacity", "mode-side");
        block.classList.add(`mode-${mode}`);
        block.querySelectorAll("[data-cmp-mode]").forEach((b) => b.classList.toggle("on", b === cmpMode));
        block.dataset.source = /^mode:/im.test(block.dataset.source)
          ? block.dataset.source.replace(/^mode:\s*\S+/im, `mode: ${mode}`)
          : block.dataset.source.replace(/\n```$/, `\nmode: ${mode}\n\`\`\``);
        onText(textOf(root));
        return;
      }
      const imgCmp = target.closest<HTMLElement>("[data-img-compare]");
      if (imgCmp) {
        const other = window.prompt("Вставьте путь или URL второго изображения для сравнения:", imgCmp.dataset.imgSrc ?? "");
        if (!other?.trim()) return;
        const src1 = imgCmp.dataset.imgSrc ?? "";
        const alt1 = imgCmp.dataset.imgAlt || "до";
        block.dataset.source = `\`\`\`compare\nbefore: ![${alt1}](${src1})\nafter: ![после](${other.trim()})\nmode: slider\n\`\`\``;
        const full = textOf(root);
        root.innerHTML = renderBlocks(full);
        onText(full);
        return;
      }
      const tblAct = target.closest<HTMLElement>("[data-tbl-act]");
      if (tblAct) {
        const act = tblAct.dataset.tblAct;
        if (act === "edit") { revealSource(block); return; }
        const lines = block.dataset.source.split("\n");
        const cols = splitCells(lines[0]).length;
        if (act === "add-row") {
          lines.push(`| ${Array.from({ length: cols }, () => "значение").join(" | ")} |`);
        } else if (act === "del-row") {
          if (lines.length > 3) lines.pop();
        } else if (act === "add-col") {
          lines[0] = `${lines[0].replace(/\|\s*$/, "")} | колонка ${cols + 1} |`;
          lines[1] = `${lines[1].replace(/\|\s*$/, "")} | --- |`;
          for (let r = 2; r < lines.length; r++) lines[r] = `${lines[r].replace(/\|\s*$/, "")} | — |`;
        } else if (act === "del-col") {
          if (cols > 1) {
            for (let r = 0; r < lines.length; r++) {
              const cells = splitCells(lines[r]);
              cells.pop();
              lines[r] = `| ${cells.join(" | ")} |`;
            }
          }
        }
        block.dataset.source = lines.join("\n");
        const full = textOf(root);
        root.innerHTML = renderBlocks(full);
        onText(full);
        return;
      }
      // В интерактивных блоках и графических таблицах не раскрываем исходник на клик по ячейкам/контролам.
      if (block.matches(".md-table-block, .md-params-block, .md-compare-block, .md-widget-block, .md-img-block")) return;
      revealSource(block);
      return;
    }
    markActiveLine(root);
  });

  root.addEventListener("keyup", () => markActiveLine(root));

  // Когда уходим из редактора — пересобираем таблицы, HTML-виджеты и схемы в отрендеренный вид.
  // Не пересобираем при переходе фокуса внутрь интерактивных блоков (таблицы, параметры, виджеты #115).
  root.addEventListener("blur", (e) => {
    if (e.relatedTarget instanceof Node && root.contains(e.relatedTarget)) return;
    // При клике внутрь sandboxed iframe виджета браузер шлёт blur с relatedTarget === null — не пересоздаём iframe.
    if (document.activeElement instanceof HTMLIFrameElement && root.contains(document.activeElement)) return;
    const text = textOf(root);
    root.innerHTML = renderBlocks(text);
  });

  root.addEventListener("input", () => {
    const text = textOf(root);
    const params = evaluateDocumentParams(text);
    const hasBlocks = root.querySelector(".md-block") !== null;
    if (hasBlocks) {
      // Обновляем inline-форматирование в обычных строках, не трогая отрендеренные блоки (.md-block).
      [...root.children].forEach((el) => {
        if (!(el instanceof HTMLElement) || el.dataset.source !== undefined) return;
        const raw = rawLineText(el);
        if (raw.includes("\n")) return;
        const wantHTML = lineHTML(raw, params);
        const tmp = document.createElement("div");
        tmp.innerHTML = wantHTML;
        const next = tmp.firstElementChild as HTMLElement;
        if (el.className.replace(/\s*active-line\b/, "") !== next.className || el.innerHTML !== next.innerHTML) {
          const at = caret(root);
          el.outerHTML = wantHTML;
          if (at) place(root, at);
        }
      });
    } else {
      const lines = text.split("\n");
      const tidy = root.childNodes.length === lines.length &&
        [...root.childNodes].every((n) => n.nodeName === "DIV" && !(n as HTMLElement).querySelector("div"));
      if (tidy) {
        [...root.children].forEach((el, i) => {
          const wantHTML = lineHTML(lines[i]);
          const tmp = document.createElement("div");
          tmp.innerHTML = wantHTML;
          const next = tmp.firstElementChild as HTMLElement;
          if (el.className.replace(/\s*active-line\b/, "") !== next.className || el.innerHTML !== next.innerHTML) {
            const at = caret(root);
            el.outerHTML = wantHTML;
            if (at) place(root, at);
          }
        });
      } else {
        const at = caret(root);
        root.innerHTML = lines.map((l) => lineHTML(l)).join("");
        if (at) place(root, at);
      }
    }
    markActiveLine(root);
    onText(text);
  });

  // Перетаскивание ручек ресайза встроенных виджетов без сброса состояния iframe (#66).
  root.addEventListener("pointerdown", (e) => {
    const handle = (e.target as HTMLElement).closest<HTMLElement>("[data-wresize]");
    if (!handle) return;
    const block = handle.closest<HTMLElement>(".md-widget-block");
    const iframe = block?.querySelector<HTMLIFrameElement>("iframe.widget-frame");
    if (!block || !iframe || block.dataset.source === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    const axis = handle.dataset.wresize!;
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = block.getBoundingClientRect().width;
    const startH = iframe.getBoundingClientRect().height;
    let curW: number | undefined = parseWidgetSize(block.dataset.source).width;
    let curH: number | undefined = parseWidgetSize(block.dataset.source).height;
    block.classList.add("resizing");
    const onMove = (ev: PointerEvent) => {
      if (axis === "e" || axis === "se") {
        curW = clampWidgetDim(startW + (ev.clientX - startX), WIDGET_MIN_W, WIDGET_MAX_W);
        block.style.width = `min(${curW}px, 100%)`;
      }
      if (axis === "s" || axis === "se") {
        curH = clampWidgetDim(startH + (ev.clientY - startY), WIDGET_MIN_H, WIDGET_MAX_H);
        iframe.style.height = `${curH}px`;
      }
    };
    const onUp = () => {
      block.classList.remove("resizing");
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerup", onUp);
      if (block.dataset.source !== undefined) {
        block.dataset.source = updateWidgetSourceSize(block.dataset.source, curW, curH);
        onText(textOf(root));
      }
    };
    addEventListener("pointermove", onMove);
    addEventListener("pointerup", onUp);
  });

  // Tab — отступ в тексте, а не уход фокуса.
  root.addEventListener("keydown", (e) => {
    if (e.key === "Tab") { e.preventDefault(); document.execCommand("insertText", false, "\t"); }
  });
}
