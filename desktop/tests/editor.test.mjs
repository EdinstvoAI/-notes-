import test from "node:test";
import assert from "node:assert/strict";
import { editorHTML, renderMermaidSVG, setLinkResolver, parseWidgetSize, updateWidgetSourceSize, WIDGET_MIN_W, WIDGET_MAX_H } from "../src/editor.ts";
import { buildPdfDocumentHtml } from "../src/pdf.ts";
import { matchShortcut, modHint, isEditableTarget } from "../src/hotkeys.ts";
import { describeCalendarAccess } from "../src/calendar-status.ts";
import { isReservedRootFolderName, isServicePath, isServiceRootFolder, reservedFolderWarning } from "../src/service-folders.ts";
import { canMovePath } from "../src/drag.ts";
import { parseNoteTags, setNoteTags, renameTagInMarkdown, remapFolderTags } from "../src/tags.ts";
import { resolveEmbed, findBacklinks } from "../src/links.ts";
import { compareSemver, isSafeGithubReleaseUrl, parseReleaseResponse, selectReleaseAsset } from "../src/updates.ts";
import { filterSkills, SKILL_CATEGORIES, SKILLS } from "../src/skills-catalog.ts";
import { parseBoardMarkdown, serializeBoardMarkdown } from "../src/boards.ts";
import { normalizeDisabledSections, isSectionEnabled, parseCustomSectionManifest, createCustomSectionTemplate } from "../src/sections.ts";
import { DOC_ARTICLES, renderInAppDocsHTML, searchDocs } from "../src/docs.ts";

test("formats inline markdown without losing raw syntax", () => {
  const html = editorHTML("# Заголовок\nОбычный **жирный**, *курсив*, `код` и ~~старое~~.");
  assert.match(html, /<strong>жирный<\/strong>/);
  assert.match(html, /<em>курсив<\/em>/);
  assert.match(html, /<code class="md-code">код<\/code>/);
  assert.match(html, /<del>старое<\/del>/);
  assert.match(html, /<span class="md-delim">\*\*<\/span>/);
});

test("renders GFM table and preserves data-source", () => {
  const md = "| Поле | Значение |\n| --- | ---: |\n| A | 10 |\n| B | 20 |";
  const html = editorHTML(md);
  assert.match(html, /class="md-block md-table-block"/);
  assert.match(html, /<table><thead><tr>/);
  assert.match(html, /text-align:right/);
  assert.ok(html.includes("data-source="));
});

test("renders mermaid flowchart and sequenceDiagram to SVG", () => {
  const flow = renderMermaidSVG("flowchart TD\n  A[Старт] --> B[Финиш]");
  assert.equal(flow.ok, true);
  assert.match(flow.svg, /<svg class="mermaid-svg"/);
  assert.match(flow.svg, /Старт/);

  const seq = renderMermaidSVG("sequenceDiagram\n  Alice->>Bob: Привет\n  Bob-->>Alice: Ок");
  assert.equal(seq.ok, true);
  assert.match(seq.svg, /Alice/);
  assert.match(seq.svg, /Привет/);
});

test("returns readable error on unsupported mermaid diagram", () => {
  const bad = renderMermaidSVG("pie title Test\n  \"A\" : 10");
  assert.equal(bad.ok, false);
  assert.match(bad.error, /не поддерживается/);
});


import { renderLatexMath } from "../src/math.ts";
import { evaluateDocumentParams, evaluateFormula } from "../src/params.ts";
import { parseWidgetFile, serializeWidgetFile, buildWidgetIframeDoc } from "../src/widgets.ts";
import { renderSlideHTML } from "../src/slides.ts";

test("renders LaTeX math (inline & block) to safe MathML and handles errors (#56)", () => {
  const frac = renderLatexMath("\\frac{a + b}{2} = \\sqrt{ab}", true);
  assert.equal(frac.ok, true);
  assert.match(frac.html, /<mfrac>/);
  assert.match(frac.html, /<msqrt>/);

  const bad = renderLatexMath("\\frac{a}{b", false);
  assert.equal(bad.ok, false);

  const html = editorHTML("Энергия $E=mc^2$\n\n$$\n\\sum_{i=1}^{n} x_i\n$$");
  assert.match(html, /class="math-inline"/);
  assert.match(html, /class="md-block md-math-block"/);
});

test("evaluates parametric documents, Excel functions, and detects cycles (#51)", () => {
  const md = "```params\nцена = 1000\nшт = 5\nскидка = 0.2\nитого = ROUND(цена * шт * (1 - скидка), 2)\n```\nСумма: {{итого}} и {{= AVG(10, 20, 30)}}";
  const ctx = evaluateDocumentParams(md);
  assert.equal(ctx.values.get("итого"), 4000);
  const avg = evaluateFormula("= AVG(10, 20, 30)", ctx);
  assert.equal(avg.ok, true);
  assert.equal(avg.text, "20");

  const cyc = evaluateDocumentParams("```params\nA = B + 1\nB = A + 1\n```");
  assert.match(cyc.errors.get("A") ?? "", /цикл/);

  const html = editorHTML(md);
  assert.match(html, /class="md-block md-params-block"/);
  assert.match(html, />4000</);
});

test("renders image compare block with slider/opacity/side modes (#53)", () => {
  const md = "```compare\nbefore: ![до](a.png)\nafter: ![после](b.png)\nmode: slider\n```";
  const html = editorHTML(md);
  assert.match(html, /class="md-block md-compare-block mode-slider"/);
  assert.match(html, /type="range"/);
});

test("serializes widget files and enforces offline CSP by default (#55)", () => {
  const md = serializeWidgetFile({ name: "тест", description: "описание", version: "1.0", network: false, code: "<b>ok</b>" });
  const parsed = parseWidgetFile(md, "fallback");
  assert.equal(parsed.name, "тест");
  assert.equal(parsed.network, false);
  assert.equal(parsed.code, "<b>ok</b>");

  const frame = buildWidgetIframeDoc(parsed, { x: 7 }, "inst-1");
  assert.match(frame, /default-src 'none'/);
  assert.match(frame, /"x":7/);
});

test("renders GFM tables and LaTeX math in presentation slides (#54, #56)", () => {
  const html = renderSlideHTML("## Итоги\n\n| A | B |\n| --- | ---: |\n| $x^2$ | 42 |");
  assert.match(html, /<table class="slide-table">/);
  assert.match(html, /<msup>/);
  assert.match(html, />42</);
});

test("buildPdfDocumentHtml strips contenteditable and warns on embedded widgets (#76)", () => {
  const md = [
    "# Отчёт за квартал",
    "",
    "| Метрика | Значение |",
    "| --- | ---: |",
    "| Выручка | 120 |",
    "",
    "```widget",
    "id: таймер",
    "```",
  ].join("\n");
  const { html, warnings } = buildPdfDocumentHtml({ title: "Отчёт", kind: "note", markdown: md });
  assert.match(html, /<h1>Отчёт<\/h1>/);
  assert.match(html, /<table>/);
  assert.doesNotMatch(html, /contenteditable=/i);
  assert.match(html, /class="pdf-block-warn"/);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /таймер/);
});

test("matchShortcut handles Windows Ctrl, macOS Cmd, Russian layout, and ignores AltGr (#68)", () => {
  // Windows Ctrl+K в английской и русской раскладке (e.key === "л", e.code === "KeyK")
  assert.equal(matchShortcut({ key: "k", code: "KeyK", ctrlKey: true }, { key: "k", mod: true, shift: false }, "windows"), true);
  assert.equal(matchShortcut({ key: "л", code: "KeyK", ctrlKey: true }, { key: "k", mod: true, shift: false }, "windows"), true);
  // На Windows Cmd (WinKey) не должен срабатывать вместо Ctrl
  assert.equal(matchShortcut({ key: "k", code: "KeyK", metaKey: true }, { key: "k", mod: true, shift: false }, "windows"), false);
  // На Windows AltGr (ctrlKey + altKey) должен игнорироваться
  assert.equal(matchShortcut({ key: "k", code: "KeyK", ctrlKey: true, altKey: true }, { key: "k", mod: true, shift: false }, "windows"), false);
  // На macOS ⌘+Shift+E работает даже в русской раскладке ("У", KeyE)
  assert.equal(matchShortcut({ key: "У", code: "KeyE", metaKey: true, shiftKey: true }, { key: "e", mod: true, shift: true }, "macos"), true);
  // IME-композиция игнорируется
  assert.equal(matchShortcut({ key: "k", code: "KeyK", ctrlKey: true, isComposing: true }, { key: "k", mod: true }, "windows"), false);
  assert.equal(modHint("windows", "k"), "Ctrl+K");
  assert.equal(modHint("macos", "k"), "⌘K");
  assert.equal(isEditableTarget(null), false);
});

test("describeCalendarAccess reports accurate status for macOS and Windows (#63)", () => {
  const win = describeCalendarAccess(false, null, false);
  assert.equal(win.badgeKind, "granted");
  assert.match(win.description, /Windows/);

  const macFull = describeCalendarAccess(true, { supported: true, access: "full" }, false);
  assert.equal(macFull.badgeKind, "granted");

  const macDenied = describeCalendarAccess(true, { supported: true, access: "denied" }, false);
  assert.equal(macDenied.badgeKind, "action");
  assert.ok(macDenied.unavailableNote);

  // Ошибка проверки НЕ должна отображаться как выданный доступ
  const macErr = describeCalendarAccess(true, null, true);
  assert.equal(macErr.badgeKind, "retry");
  assert.equal(macErr.actionId, "calendar-retry");
});

test("service folders are hidden only at vault root and protected from silent overwrite/disappearance", () => {
  assert.equal(isServiceRootFolder("виджеты", 0), true);
  assert.equal(isServiceRootFolder("Виджеты", 0), true);
  assert.equal(isServiceRootFolder("_notes_widgets", 0), true);
  assert.equal(isServiceRootFolder("_notes_boards", 0), true);
  assert.equal(isServiceRootFolder("_notes_widgets", 1), false);
  assert.equal(isServiceRootFolder("виджеты", 1), false); // подпапка Проекты/виджеты видна
  assert.equal(isServiceRootFolder("Проекты", 0), false);

  assert.equal(isServicePath("_notes_widgets/таймер.md"), true);
  assert.equal(isServicePath("виджеты/калькулятор.md"), true);
  assert.equal(isServicePath("Проекты/таймер.md"), false);

  assert.equal(isReservedRootFolderName("", "виджеты"), true);
  assert.equal(isReservedRootFolderName("", "_notes_widgets"), true);
  assert.equal(isReservedRootFolderName("", "Доски"), true);
  assert.equal(isReservedRootFolderName("Проекты", "виджеты"), false);
  assert.match(reservedFolderWarning("виджеты"), /зарезервировано/);
});

test("canMovePath blocks cyclic folder moves and same-parent no-ops (#75)", () => {
  assert.equal(canMovePath("Проекты/план.md", "Работа"), true);
  assert.equal(canMovePath("Проекты/план.md", ""), true);
  assert.equal(canMovePath("Проекты/план.md", "Проекты"), false);
  assert.equal(canMovePath("Проекты", "Проекты"), false);
  assert.equal(canMovePath("Проекты", "Проекты/Дизайн"), false);
  assert.equal(canMovePath("Проекты/Дизайн", "Архив"), true);
});

test("tags system stores explicit note tags only (no auto-tags) and remaps moved folder tags (#74)", () => {
  const md = "# Заметка\nТекст про #учёба и #проект — автотеги не должны появляться.";
  assert.deepEqual(parseNoteTags(md), []);

  const withFm = setNoteTags(md, ["учёба", "важное"]);
  assert.match(withFm, /^---\ntags: \[учёба, важное\]\n---/);
  assert.deepEqual(parseNoteTags(withFm), ["учёба", "важное"]);

  const renamed = renameTagInMarkdown(withFm, "учёба", "курс");
  assert.deepEqual(parseNoteTags(renamed), ["курс", "важное"]);
  assert.match(renamed, /#учёба/); // текст заметки не трогается

  const remapped = remapFolderTags({ "Проекты": ["работа"], "Проекты/Дизайн": ["ui"] }, "Проекты", "Архив/Проекты");
  assert.deepEqual(remapped["Архив/Проекты"], ["работа"]);
  assert.deepEqual(remapped["Архив/Проекты/Дизайн"], ["ui"]);
});

test("linked fragments resolve ^block-id (text & table), update live, handle deleted source & cycles (#52)", () => {
  const store = new Map([
    ["источник.md", "# Документ\n\nВажный абзац ^p1\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n^tbl1"],
    ["цикл-а.md", "![[цикл-б]]"],
    ["цикл-б.md", "![[цикл-а]]"],
  ]);
  const reader = (p) => store.get(p);

  // Абзац по ^block-id
  const p1 = resolveEmbed("источник^p1", reader);
  assert.equal(p1.ok, true);
  assert.equal(p1.content, "Важный абзац");

  // Таблица по ^block-id
  const tbl = resolveEmbed("источник^tbl1", reader);
  assert.equal(tbl.ok, true);
  assert.match(tbl.content, /\| 1 \| 2 \|/);

  // Рендер связанного экземпляра и автообновление при изменении источника
  setLinkResolver(reader);
  const h1 = editorHTML("Смотри [[источник]]\n\n![[источник^p1]]");
  assert.match(h1, /class="md-wikilink"/);
  assert.match(h1, /class="md-block md-embed-block"/);
  assert.match(h1, /Важный абзац/);

  store.set("источник.md", "# Документ\n\nОбновлённый абзац ^p1");
  const h2 = editorHTML("![[источник^p1]]");
  assert.match(h2, /Обновлённый абзац/);

  // Удалённый источник и циклическая ссылка
  const missing = resolveEmbed("удалено^x", reader);
  assert.equal(missing.ok, false);
  assert.match(missing.error, /не найден/);

  const cyc = resolveEmbed("цикл-а", reader);
  assert.equal(cyc.ok, false);
  assert.match(cyc.error, /циклическая ссылка/);

  // Обратные ссылки
  const back = findBacklinks("источник.md", [{ path: "отчёт.md", text: "[[источник]] и ![[источник^p1]]" }]);
  assert.equal(back.length, 2);
});

test("renders stateDiagram, mindmap, diagram aliases, and isolates malformed diagrams (#64)", () => {
  const st = renderMermaidSVG("%% title: Жизненный цикл\nstateDiagram-v2\n  [*] --> Черновик\n  Черновик --> Готово : публикация");
  assert.equal(st.ok, true);
  assert.match(st.svg, /<title>Жизненный цикл<\/title>/);
  assert.match(st.svg, /Черновик/);

  const mm = renderMermaidSVG("mindmap\n  Корень\n    Ветка 1\n    Ветка 2");
  assert.equal(mm.ok, true);
  assert.match(mm.svg, /Ветка 1/);

  // Алиас ```diagram и изоляция битой схемы рядом с обычным текстом
  const md = "Текст до\n\n```diagram\nflowchart LR\n  A --> B\n```\n\n```scheme\nunknownType\n```\n\nТекст после";
  const html = editorHTML(md);
  assert.match(html, /Текст до/);
  assert.match(html, /class="md-block md-mermaid-block"/);
  assert.match(html, /class="md-block md-block-error"/);
  assert.match(html, /Текст после/);
});

test("GitHub Releases SemVer comparison and safety validation (#77)", () => {
  assert.ok(compareSemver("v2.0.0", "2.0.0-rc.1") > 0);
  assert.ok(compareSemver("2.0.10", "2.0.2") > 0);
  assert.equal(compareSemver("v2.1.0", "2.1.0"), 0);
  assert.ok(compareSemver("1.9.9", "2.0.0") < 0);

  // Доверенный домен GitHub Releases
  assert.equal(isSafeGithubReleaseUrl("https://github.com/EdinstvoAI/-notes-/releases/tag/v2.0.0"), true);
  assert.equal(isSafeGithubReleaseUrl("https://evil.example/releases/tag/v2.0.0"), false);

  // Пререлиз и черновик не считаются доступным стабильным обновлением
  assert.equal(parseReleaseResponse("2.0.0-rc.1", { tag_name: "v2.0.0-rc.2", prerelease: true, draft: false }).status, "up-to-date");
  assert.equal(parseReleaseResponse("2.0.0-rc.1", { tag_name: "v2.1.0", prerelease: false, draft: true }).status, "up-to-date");

  // Стабильный релиз новее текущей версии + подбор установщика под ОС
  const assets = [
    { name: "notes_2.0.0_aarch64.dmg", browser_download_url: "https://github.com/EdinstvoAI/-notes-/releases/download/v2.0.0/notes_2.0.0_aarch64.dmg", size: 26214400 },
    { name: "notes_2.0.0_x64-setup.exe", browser_download_url: "https://github.com/EdinstvoAI/-notes-/releases/download/v2.0.0/notes_2.0.0_x64-setup.exe", size: 22020096 },
  ];
  const avail = parseReleaseResponse("2.0.0-rc.1", {
    tag_name: "v2.0.0",
    prerelease: false,
    draft: false,
    html_url: "https://github.com/EdinstvoAI/-notes-/releases/tag/v2.0.0",
    assets,
  }, Date.now(), "macos");
  assert.equal(avail.status, "available");
  assert.equal(avail.latestVersion, "2.0.0");
  assert.equal(avail.asset?.name, "notes_2.0.0_aarch64.dmg");
  assert.equal(selectReleaseAsset(assets, "windows")?.name, "notes_2.0.0_x64-setup.exe");

  // Некорректный ответ API даёт нейтральный статус error, а не ложное обновление
  assert.equal(parseReleaseResponse("2.0.0", null).status, "error");
});

test("persists and clamps per-instance widget dimensions without losing state (#66)", () => {
  const src = "```widget\nid: таймер\nstate: {\"sec\":90}\n```";
  const resized = updateWidgetSourceSize(src, 500, 260);
  assert.match(resized, /^width: 500$/m);
  assert.match(resized, /^height: 260$/m);
  assert.match(resized, /^state: \{"sec":90\}$/m);

  // Пределы: ниже минимума и выше максимума зажимаются
  const clamped = parseWidgetSize("id: x\nwidth: 50\nheight: 9999");
  assert.equal(clamped.width, WIDGET_MIN_W);
  assert.equal(clamped.height, WIDGET_MAX_H);

  // В HTML применяются width (responsive min(..., 100%)) и height
  const html = editorHTML(resized);
  assert.match(html, /width:min\(500px, 100%\)/);
  assert.match(html, /height:260px/);
  assert.match(html, /data-wresize="se"/);
});

test("AI skills catalog covers categories, educational materials, folder knowledge org, SVG and widgets (#67)", () => {
  assert.equal(SKILL_CATEGORIES.length, 10);
  const study = filterSkills("учёба", "");
  assert.ok(study.length >= 3);
  assert.ok(study.some((s) => s.name === "notes-study-guide"));
  assert.ok(study.some((s) => s.name === "notes-flashcards"));

  const kb = filterSkills("база знаний", "пап");
  assert.ok(kb.some((s) => s.name === "notes-knowledge-architect"));
  assert.ok(kb.some((s) => s.name === "notes-folder-audit"));

  // Мульти-категорийность и поиск по SVG/диаграммам
  const svg = filterSkills("all", "svg");
  assert.ok(svg.some((s) => s.name === "notes-svg-diagrams" && s.categories.length > 1));
  assert.equal(filterSkills("all", "").length, SKILLS.length);
});

test("board markdown round-trips textColor, strokeWidth, rotation, bold, italic & stroke width (#70)", () => {
  const doc = {
    title: "Схема",
    pages: [{
      id: "p1",
      name: "Страница 1",
      items: [{
        id: "i1", kind: "text", x: 100, y: 120, w: 200, h: 48, text: "Важный тезис",
        textColor: "#E54D33", strokeWidth: 2, rotate: -15, bold: true, italic: true,
      }],
      strokes: [{ id: "s1", kind: "pen", color: "#3B82F6", width: 8, points: [[10, 10], [40, 50]] }],
      connections: [],
    }],
  };
  const md = serializeBoardMarkdown(doc);
  const restored = parseBoardMarkdown(md, "fallback");
  const item = restored.pages[0].items[0];
  assert.equal(item.textColor, "#E54D33");
  assert.equal(item.strokeWidth, 2);
  assert.equal(item.rotate, -15);
  assert.equal(item.bold, true);
  assert.equal(item.italic, true);
  assert.equal(restored.pages[0].strokes[0].width, 8);
});

test("renders diagrams, two-column grid, ordered lists and inline formatting in slides (#71)", () => {
  const cols = renderSlideHTML("<!-- layout: columns -->\n## План\n\n1. *Шаг* один\n:::\n- ~~старое~~ **новое**");
  assert.match(cols, /class="slide-cols"/);
  assert.match(cols, /<ol><li><em>Шаг<\/em> один<\/li><\/ol>/);
  assert.match(cols, /<del>старое<\/del> <strong>новое<\/strong>/);

  const diag = renderSlideHTML("## Схема\n\n```mermaid\nflowchart LR\n  A[Старт] --> B[Финиш]\n```");
  assert.match(diag, /class="slide-diagram"/);
  assert.match(diag, /<svg class="mermaid-svg"/);
});

test("normalizeDisabledSections protects notes/calendar/settings and parses custom lazy sections (#72)", () => {
  const res = normalizeDisabledSections(["tasks", "calendar", "notes", "settings", "video", "tasks", "unknown"]);
  assert.deepEqual(res, ["tasks", "video"]);
  assert.equal(isSectionEnabled("calendar", res), true);
  assert.equal(isSectionEnabled("notes", res), true);
  assert.equal(isSectionEnabled("tasks", res), false);
  assert.equal(isSectionEnabled("boards", res), true);

  const tpl = createCustomSectionTemplate("Трекер");
  const manifest = parseCustomSectionManifest(tpl, "разделы/Трекер.md");
  assert.equal(manifest.title, "Трекер");
  assert.match(manifest.code, /n-card/);
});

test("in-app offline documentation covers core topics and supports search", () => {
  assert.ok(DOC_ARTICLES.length >= 9);
  const hits = searchDocs("mermaid");
  assert.ok(hits.some((a) => a.id === "diagrams-boards"));
  const hotkeys = searchDocs("Ctrl+K");
  assert.ok(hotkeys.some((a) => a.id === "hotkeys"));
  const html = renderInAppDocsHTML("basics", "");
  assert.match(html, /class="inapp-docs-article"/);
  assert.match(html, /data-doc-search/);
});

test("regression: multiline YAML tags, wikilink alias target, formula comparison, widget dark bg, root _notes_ file", () => {
  // 1. Многострочный YAML-список тегов не теряет старые теги и не оставляет висячие строки
  const yamlMd = "---\ntitle: Test\ntags:\n  - work\n  - urgent\n---\nBody\n";
  assert.deepEqual(parseNoteTags(yamlMd), ["work", "urgent"]);
  const updatedYaml = setNoteTags(yamlMd, [...parseNoteTags(yamlMd), "home"]);
  assert.doesNotMatch(updatedYaml, /^\s+-\s+work/m);
  assert.deepEqual(parseNoteTags(updatedYaml), ["work", "urgent", "home"]);

  // 2. Вики-ссылка [[target|alias]] сохраняет target| внутри .md-delim, а {{1 < 2}} не падает на HTML-экранировании
  const html = editorHTML("```params\na = 1\nb = 2\n```\nСм. [[folder/plan|План]] и {{IF(a < b, 10, 20)}}");
  assert.match(html, /data-wikilink="folder\/plan\.md"/);
  assert.match(html, /\[\[folder\/plan\|<\/span>План/);
  assert.match(html, /class="param-val"[^>]*>10</);

  // 3. background-color: #000 в виджете не переписывается в var(--ink)
  const doc = buildWidgetIframeDoc({ name: "box", version: "1.0", network: false, description: "", code: "<div style=\"background-color:#000;color:#000\">hi</div>" }, {}, "w-1");
  assert.match(doc, /background-color:#000;/);
  assert.match(doc, /;color: var\(--ink\)/);

  // 4. Обычная заметка _notes_draft.md в корне не считается служебной папкой
  assert.equal(isServicePath("_notes_draft.md"), false);
  assert.equal(isServicePath("_notes_widgets/calc.md"), true);
  assert.equal(isServicePath("виджеты\\calc.md"), true);
});
