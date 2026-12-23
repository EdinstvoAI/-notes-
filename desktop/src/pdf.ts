// Локальный экспорт заметок и презентаций в PDF (#50, #76):
// Модальное окно предпросмотра с выбором размера страницы, ориентации, полей и масштаба.
// Печать идёт через @media print + нативный window.print() — текст, таблицы, диаграммы и MathML остаются векторными.

import { editorHTML } from "./editor.ts";

export interface PdfExportOptions {
  title: string;
  kind: "note" | "slides";
  markdown?: string;
  slides?: { layout: string; html: string }[];
}

export interface PdfBuildResult {
  html: string;
  warnings: string[];
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * Готовит статичный HTML-документ для предпросмотра и печати в PDF (#76).
 * Интерактивные блоки, которые не переносятся в статичный PDF (виджеты), не исчезают тихо,
 * а превращаются в явную карточку и попадают в список предупреждений.
 */
export function buildPdfDocumentHtml(opts: PdfExportOptions): PdfBuildResult {
  const warnings: string[] = [];

  if (opts.kind === "slides" && opts.slides) {
    const slidesHtml = opts.slides.map((s) =>
      `<section class="pdf-slide-page"><article class="slide-card layout-${esc(s.layout)}">${s.html}</article></section>`
    ).join("");
    return { html: slidesHtml, warnings };
  }

  let body = editorHTML(opts.markdown ?? "");

  // Убираем contenteditable и spellcheck, чтобы при печати не появлялись артефакты редактирования.
  body = body.replace(/\s(?:contenteditable|spellcheck)="[^"]*"/gi, "");

  // Встроенные интерактивные HTML-виджеты не могут исполнять JS в статичном PDF:
  // вместо тихой потери показываем понятную карточку с названием виджета и предупреждение.
  body = body.replace(
    /<div class="md-block md-widget-block"[^>]*data-widget-id="([^"]*)"[^>]*>[\s\S]*?<\/iframe>(?:\s*<div class="md-widget-resize[^"]*"[^>]*><\/div>)*\s*<\/div>/gi,
    (_match, rawName: string) => {
      const name = rawName.trim() || "виджет";
      warnings.push(`Интерактивный виджет «${name}» не может быть встроен в статичный PDF — заменён заглушкой.`);
      return `<div class="pdf-block-warn"><b>виджет: ${esc(name)}</b><span>Интерактивный HTML-виджет не поддерживается в статичном PDF и показан как заглушка.</span></div>`;
    }
  );

  // Предупреждаем, если в заметке есть диаграмма с ошибкой синтаксиса.
  if (body.includes("md-block-error") || body.includes("md-mermaid-err")) {
    warnings.push("Одна или несколько диаграмм содержат ошибку синтаксиса и экспортированы с текстом ошибки.");
  }

  return {
    html: `<article class="pdf-note-page"><h1>${esc(opts.title)}</h1><div class="pdf-note-body">${body}</div></article>`,
    warnings,
  };
}

let overlay: HTMLElement | null = null;
let printRoot: HTMLElement | null = null;
let pageStyle: HTMLStyleElement | null = null;
let escHandler: ((e: KeyboardEvent) => void) | null = null;

function closePdfExport() {
  overlay?.remove(); overlay = null;
  printRoot?.remove(); printRoot = null;
  pageStyle?.remove(); pageStyle = null;
  if (escHandler) { removeEventListener("keydown", escHandler); escHandler = null; }
}

export function openPdfExport(opts: PdfExportOptions) {
  closePdfExport();
  let size: "A4" | "Letter" = "A4";
  let orient: "portrait" | "landscape" = opts.kind === "slides" ? "landscape" : "portrait";
  let margin: "normal" | "narrow" | "wide" = opts.kind === "slides" ? "narrow" : "normal";
  let scale = 100;

  overlay = document.createElement("div");
  overlay.className = "search-overlay shown pdf-overlay";

  const marginMm = () => margin === "narrow" ? "8mm" : margin === "wide" ? "24mm" : "15mm";

  function render() {
    if (!overlay) return;
    const { html, warnings } = buildPdfDocumentHtml(opts);
    const scaleFactor = (scale / 100).toFixed(2);
    const warningsHtml = warnings.length
      ? `<div class="pdf-warnings" role="status">${warnings.map((w) => `<div>${esc(w)}</div>`).join("")}</div>`
      : "";
    overlay.innerHTML = `
      <div class="pdf-modal" role="dialog" aria-label="экспорт в PDF">
        <div class="pdf-head">
          <div><b>экспорт в PDF</b><small>${esc(opts.title)}</small></div>
          <div class="pdf-opts">
            ${opts.kind === "note" ? `
              <select data-pdf="size" aria-label="размер">
                <option value="A4"${size === "A4" ? " selected" : ""}>A4</option>
                <option value="Letter"${size === "Letter" ? " selected" : ""}>Letter</option>
              </select>
              <select data-pdf="orient" aria-label="ориентация">
                <option value="portrait"${orient === "portrait" ? " selected" : ""}>портрет</option>
                <option value="landscape"${orient === "landscape" ? " selected" : ""}>альбом</option>
              </select>
              <select data-pdf="margin" aria-label="поля">
                <option value="normal"${margin === "normal" ? " selected" : ""}>поля 15 мм</option>
                <option value="narrow"${margin === "narrow" ? " selected" : ""}>узкие 8 мм</option>
                <option value="wide"${margin === "wide" ? " selected" : ""}>широкие 24 мм</option>
              </select>
            ` : `<span class="pdf-hint">16:9 · альбомная · ${opts.slides?.length ?? 0} сл.</span>`}
            <select data-pdf="scale" aria-label="масштаб">
              <option value="100"${scale === 100 ? " selected" : ""}>100%</option>
              <option value="90"${scale === 90 ? " selected" : ""}>90%</option>
              <option value="80"${scale === 80 ? " selected" : ""}>80%</option>
            </select>
          </div>
          <div class="pdf-acts">
            <button class="pill" data-pdf-close>отмена</button>
            <button class="coral-capsule pdf-save" data-pdf-print>сохранить PDF</button>
          </div>
        </div>
        ${warningsHtml}
        <div class="pdf-preview-wrap">
          <div class="pdf-sheet-preview ${orient} size-${size.toLowerCase()} margin-${margin}" style="--pdf-scale:${scaleFactor}">${html}</div>
        </div>
      </div>`;

    overlay.querySelectorAll<HTMLSelectElement>("select[data-pdf]").forEach((sel) => {
      sel.addEventListener("change", () => {
        if (sel.dataset.pdf === "size") size = sel.value as "A4" | "Letter";
        else if (sel.dataset.pdf === "orient") orient = sel.value as "portrait" | "landscape";
        else if (sel.dataset.pdf === "margin") margin = sel.value as "normal" | "narrow" | "wide";
        else if (sel.dataset.pdf === "scale") scale = Number(sel.value) || 100;
        render();
      });
    });

    overlay.querySelector("[data-pdf-close]")?.addEventListener("click", closePdfExport);
    overlay.querySelector("[data-pdf-print]")?.addEventListener("click", async () => {
      printRoot?.remove();
      pageStyle?.remove();
      pageStyle = document.createElement("style");
      pageStyle.textContent = `@page { size: ${size} ${orient}; margin: ${marginMm()}; }`;
      document.head.append(pageStyle);
      printRoot = document.createElement("div");
      printRoot.className = `pdf-print-root ${opts.kind}`;
      printRoot.style.setProperty("--pdf-scale", scaleFactor);
      printRoot.innerHTML = html;
      document.body.append(printRoot);
      const cleanup = () => {
        printRoot?.remove(); printRoot = null;
        pageStyle?.remove(); pageStyle = null;
        removeEventListener("afterprint", cleanup);
      };
      addEventListener("afterprint", cleanup);
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      if ("__TAURI_INTERNALS__" in window) {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("print_page");
      } else {
        window.print();
      }
    });
  }

  escHandler = (e: KeyboardEvent) => { if (e.key === "Escape") closePdfExport(); };
  addEventListener("keydown", escHandler);
  overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) closePdfExport(); });
  document.body.append(overlay);
  render();
}
