import test from "node:test";
import assert from "node:assert/strict";
import { editorHTML, renderMermaidSVG } from "../src/editor.ts";
import { compareSemver, isSafeGithubReleaseUrl, parseReleaseResponse, selectReleaseAsset } from "../src/updates.ts";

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
