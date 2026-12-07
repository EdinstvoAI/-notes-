// Редактор Markdown — как `MarkdownEditor.swift`, плюс inline-форматирование (**жирный**,
// *курсив*, `код`, ~~зачёркнутый~~), GFM-таблицы (#34), безопасные HTML-виджеты и схемы
// Mermaid (#32). Файл остаётся чистым Markdown: стиль и виджеты — только на экране, клик по
// таблице или виджету открывает исходник для правки.

const lineClass = (line: string) => {
  const h = /^(#{1,3}) /.exec(line);
  if (h) return `l h${h[1].length}`;
  if (/^\s*[-*] \[[xX]\] /.test(line)) return "l todo done";
  if (/^\s*[-*] \[ \] /.test(line)) return "l todo";
  return "l";
};

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Inline Markdown в строке с сохранением исходных символов разметки в `.md-delim`,
 * чтобы `textOf()` всегда возвращал точный исходный Markdown без потерь (#34). */
function inlineHTML(raw: string): string {
  // Разбиваем по инлайн-коду, чтобы внутри `...` не срабатывали ** и *.
  const parts = raw.split(/(`[^`\n]+`)/g);
  return parts.map((part, idx) => {
    if (idx % 2 === 1) {
      const inner = part.slice(1, -1);
      return `<span class="md-delim">\`</span><code class="md-code">${escape(inner)}</code><span class="md-delim">\`</span>`;
    }
    let s = escape(part);
    s = s.replace(/\*\*([^*\n]+?)\*\*/g, '<span class="md-delim">**</span><strong>$1</strong><span class="md-delim">**</span>');
    s = s.replace(/~~([^~\n]+?)~~/g, '<span class="md-delim">~~</span><del>$1</del><span class="md-delim">~~</span>');
    s = s.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<span class="md-delim">*</span><em>$2</em><span class="md-delim">*</span>');
    return s;
  }).join("");
}

function lineHTML(line: string): string {
  const h = /^(#{1,3} )(.*)$/.exec(line);
  const body = h ? `<span class="mark">${h[1]}</span>${inlineHTML(h[2])}` : inlineHTML(line);
  return `<div class="${lineClass(line)}">${body || "<br>"}</div>`;
}

// ——— GFM-таблицы (#34) ———
const isTableRow = (line: string) => /^\s*\|?.+\|.+\|?\s*$/.test(line);
const isTableSep = (line: string) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
const splitCells = (line: string) =>
  line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

function tableBlockHTML(lines: string[]): string {
  const headers = splitCells(lines[0]);
  const aligns = splitCells(lines[1]).map((c) => {
    const l = c.startsWith(":"), r = c.endsWith(":");
    return l && r ? "center" : r ? "right" : "left";
  });
  const rows = lines.slice(2).map(splitCells);
  const th = headers.map((h, i) => `<th style="text-align:${aligns[i] ?? "left"}">${inlineHTML(h)}</th>`).join("");
  const trs = rows.map((r) => `<tr>${headers.map((_, i) => `<td style="text-align:${aligns[i] ?? "left"}">${inlineHTML(r[i] ?? "")}</td>`).join("")}</tr>`).join("");
  const source = lines.join("\n");
  return `<div class="md-block md-table-block" contenteditable="false" data-source="${escape(source)}" title="Нажми, чтобы редактировать таблицу"><table><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table></div>`;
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

// ——— Локальный безопасный рендерер Mermaid (#32): flowchart/graph и sequenceDiagram ———
export function renderMermaidSVG(code: string): { ok: true; svg: string } | { ok: false; error: string } {
  const lines = code.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("%%"));
  if (!lines.length) return { ok: false, error: "пустая схема" };
  const head = lines[0];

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

  return { ok: false, error: `тип схемы «${head}» пока не поддерживается` };
}

function mermaidBlockHTML(bodyLines: string[], fullSource: string): string {
  const res = renderMermaidSVG(bodyLines.join("\n"));
  if (!res.ok) {
    return errorBlockHTML("Схема Mermaid", res.error, fullSource);
  }
  return `<div class="md-block md-mermaid-block" contenteditable="false" data-source="${escape(fullSource)}" title="Нажми, чтобы редактировать схему">${res.svg}</div>`;
}

function errorBlockHTML(kind: string, reason: string, fullSource: string): string {
  return `<div class="md-block md-block-error" contenteditable="false" data-source="${escape(fullSource)}" title="Нажми, чтобы исправить исходник"><div class="md-error-head">${escape(kind)}: ${escape(reason)}</div><pre>${escape(fullSource)}</pre></div>`;
}

/** Разбивает Markdown на обычные строки и отрендеренные блоки (таблицы, HTML-виджеты, Mermaid). */
function renderBlocks(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const fence = /^```(html|mermaid)\s*$/i.exec(lines[i].trim());
    if (fence) {
      const lang = fence[1].toLowerCase();
      let end = -1;
      for (let j = i + 1; j < lines.length; j++) {
        if (/^```\s*$/.test(lines[j].trim())) { end = j; break; }
      }
      if (end !== -1) {
        const body = lines.slice(i + 1, end);
        const full = lines.slice(i, end + 1).join("\n");
        out.push(lang === "html" ? htmlBlockHTML(body, full) : mermaidBlockHTML(body, full));
        i = end;
        continue;
      }
    }
    if (i + 2 < lines.length && isTableRow(lines[i]) && isTableSep(lines[i + 1]) && isTableRow(lines[i + 2])) {
      let end = i + 2;
      while (end + 1 < lines.length && isTableRow(lines[end + 1]) && !lines[end + 1].trim().startsWith("```")) end++;
      out.push(tableBlockHTML(lines.slice(i, end + 1)));
      i = end;
      continue;
    }
    out.push(lineHTML(lines[i]));
  }
  return out.join("");
}

export function editorHTML(text: string): string {
  return `<div class="note-text" contenteditable="plaintext-only" spellcheck="true">${renderBlocks(text)}</div>`;
}

export function textOf(root: HTMLElement): string {
  // Блок на строку; у отрендеренных виджетов/таблиц читаем точный исходник из data-source.
  const lines: string[] = [];
  root.childNodes.forEach((node) => {
    if (node instanceof HTMLElement && node.dataset.source !== undefined) {
      lines.push(node.dataset.source);
      return;
    }
    const t = node.nodeName === "BR" ? "" : (node.textContent ?? "");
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
  // Клик по таблице, HTML-виджету или схеме раскрывает исходник для редактирования.
  root.addEventListener("click", (e) => {
    const block = (e.target as HTMLElement).closest<HTMLElement>(".md-block");
    if (block && root.contains(block) && block.dataset.source !== undefined) {
      const sourceLines = block.dataset.source.split("\n");
      const frag = document.createDocumentFragment();
      const tmp = document.createElement("div");
      tmp.innerHTML = sourceLines.map(lineHTML).join("");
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
      return;
    }
    markActiveLine(root);
  });

  root.addEventListener("keyup", () => markActiveLine(root));

  // Когда уходим из редактора — пересобираем таблицы, HTML-виджеты и схемы в отрендеренный вид.
  root.addEventListener("blur", () => {
    const text = textOf(root);
    root.innerHTML = renderBlocks(text);
  });

  root.addEventListener("input", () => {
    const text = textOf(root);
    const hasBlocks = root.querySelector(".md-block") !== null;
    if (hasBlocks) {
      // Обновляем inline-форматирование в обычных строках, не трогая отрендеренные блоки (.md-block).
      [...root.children].forEach((el) => {
        if (!(el instanceof HTMLElement) || el.dataset.source !== undefined) return;
        const raw = el.textContent ?? "";
        if (raw.includes("\n")) return;
        const wantHTML = lineHTML(raw);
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
        root.innerHTML = lines.map(lineHTML).join("");
        if (at) place(root, at);
      }
    }
    markActiveLine(root);
    onText(text);
  });

  // Tab — отступ в тексте, а не уход фокуса.
  root.addEventListener("keydown", (e) => {
    if (e.key === "Tab") { e.preventDefault(); document.execCommand("insertText", false, "\t"); }
  });
}
