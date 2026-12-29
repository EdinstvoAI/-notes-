// Английский и сербский интерфейс — переводы из каталога мака (`<notes>/Localizable.xcstrings`, en и
// sr-Latn), чтобы слова совпадали на обеих ОС. Исходный язык — русский. Переводим готовый экран:
// текст и подсказки элементов, кроме того, что написал человек (заметки, имена, расшифровки).

import table from "./i18n.json";

type Lang = "ru" | "en" | "sr";
const dict = table as unknown as Record<string, { en: string; sr: string }>;
// Строки с числами: шаблоны из каталога мака (%lld, %@ → $1, $2) плюс свои строки Windows-версии.
type Repl = string | ((...args: string[]) => string);
const patterns: [RegExp, Repl, Repl][] = [
  [/^модель (.+) не скачана$/, "$1 is not downloaded", "$1 nije preuzet"],
  [/^распознаёт (.+)$/, "using $1", "prepoznavanje: $1"],
  ...((table as unknown as { __patterns: [string, string, string][] }).__patterns ?? []).map(([r, en, sr]) => [new RegExp(r), en, sr] as [RegExp, string, string]),
  [/^сохранено только что$/, "saved just now", "sačuvano upravo"],
  [/^сохранено (\d+) мин назад$/, "saved $1 min ago", "sačuvano pre $1 min"],
  [/^сохранено (\d+) ч назад$/, "saved $1 h ago", "sačuvano pre $1 h"],
  [/^синхронизировано только что$/, "synced just now", "sinhronizovano upravo"],
  [/^(\d+) пап(?:ка|ки|ок) \| (\d+) замет(?:ка|ки|ок)$/, "$1 folders | $2 notes", "fascikli: $1 | beleške: $2"],
  [/^(\d+) замет(?:ка|ки|ок)$/, "$1 notes", "beleške: $1"],
  [/^изменено сегодня в (\S+) · (\d+) сл(?:ово|ова|ов)$/, "edited today at $1 · $2 words", "izmenjeno danas u $1 · reči: $2"],
  [/^изменено (.+) в (\S+) · (\d+) сл(?:ово|ова|ов)$/, "edited $1 at $2 · $3 words", "izmenjeno $1 u $2 · reči: $3"],
  [/^сегодня в (\S+)$/, "today at $1", "danas u $1"],
  [/^вчера в (\S+)$/, "yesterday at $1", "juče u $1"],
  [/^(\d+) открыто \| (\d+) с датой$/, "$1 open | $2 dated", "otvoreno: $1 | sa datumom: $2"],
  [/^до (\d+) мин$/, "up to $1 min", "do $1 min"],
  [/^раз в (\d+) мин$/, "every $1 min", "svakih $1 min"],
  [/^раз в (\d+) ч$/, "every $1 h", "svakih $1 h"],
  [/^1 шаблон$/, "1 template", "1 šablon"],
  [/^(\d+) шаблон(?:а|ов)?$/, "$1 templates", "šablona: $1"],
  [/^настройки \/ (.+)$/, (_, p) => `settings / ${dict[p]?.en ?? p}`, (_, p) => `podešavanja / ${dict[p]?.sr ?? p}`],
  [/^задачи \/ (.+)$/, (_, p) => `tasks / ${dict[p]?.en ?? p}`, (_, p) => `zadaci / ${dict[p]?.sr ?? p}`],
  [/^видео \/ (.+)$/, "video / $1", "video / $1"],
  [/^подключено: (.+)$/, "connected: $1", "povezano: $1"],
  [/^не скачалось: (.+)$/, "download failed: $1", "preuzimanje nije uspelo: $1"],
  [/^только русский, сразу с пунктуацией, (\d+(?:,\d+)?) (мб|гб)( · скачано)?$/, (_, n, u, d) => `Russian only, with punctuation, ${n.replace(",", ".")} ${u === "гб" ? "GB" : "MB"}${d ? " · downloaded" : ""}`, (_, n, u, d) => `samo ruski, sa interpunkcijom, ${n} ${u === "гб" ? "GB" : "MB"}${d ? " · preuzeto" : ""}`],
  [/^99 языков, (\d+(?:,\d+)?) (мб|гб)( · скачано)?$/, (_, n, u, d) => `99 languages, ${n.replace(",", ".")} ${u === "гб" ? "GB" : "MB"}${d ? " · downloaded" : ""}`, (_, n, u, d) => `99 jezika, ${n} ${u === "гб" ? "GB" : "MB"}${d ? " · preuzeto" : ""}`],
  [/^доступна новая версия (.+)$/i, "new version $1 is available", "dostupna je nova verzija $1"],
  [/^перенесено в «(.+)»$/, "moved to “$1”", "premešteno u «$1»"],
  [/^связь · (.+)$/, "link · $1", "veza · $1"],
  [/^схема · (.+)$/, "diagram · $1", "dijagram · $1"],
  [/^виджет · (.+)$/, "widget · $1", "vidžet · $1"],
  [/^имя «(.+)» зарезервировано для системного раздела — выберите другое$/, "name “$1” is reserved for a system section — choose another", "ime «$1» je rezervisano za sistemski odeljak — izaberi drugo"],
];
let lang: Lang = "ru";
const USER = ".note-text, .note-title, .transcript, .task-title, .task-note, [data-note], [data-folder], [data-file], .card, .note-row, .tab, .result-head, .snippet, .device-code, input, textarea";
// Поля ввода (input, textarea) сами по себе несут системные placeholder/title/aria-label — не исключаем их при переводе атрибутов.
const USER_ATTR = ".note-text, .note-title, .transcript, .task-title, .task-note, [data-note], [data-folder], [data-file], .card, .note-row, .tab, .result-head, .snippet, .device-code";

export function languageFor(pref: string | undefined): Lang {
  if (pref === "ru" || pref === "en" || pref === "sr") return pref;
  const sys = navigator.language.toLowerCase();
  return sys.startsWith("ru") ? "ru" : sys.startsWith("sr") ? "sr" : sys.startsWith("en") ? "en" : "ru";
}

const tr = (s: string) => {
  const key = s.trim();
  if (!key) return s;
  const hit = dict[key];
  if (hit && typeof hit === "object" && "en" in hit) return s.replace(key, hit[lang as "en" | "sr"]);
  for (const [re, en, sr] of patterns) {
    if (re.test(key)) {
      const repl = lang === "en" ? en : sr;
      return s.replace(key, typeof repl === "string" ? key.replace(re, repl) : key.replace(re, repl));
    }
  }
  return s;
};

function translate(root: Node) {
  if (lang === "ru") return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n: Node | null = walker.currentNode;
  while (n) {
    if (n.nodeType === Node.TEXT_NODE) {
      const parent = n.parentElement;
      if (parent && !parent.closest(USER)) { const v = tr(n.nodeValue ?? ""); if (v !== n.nodeValue) n.nodeValue = v; }
    } else if (n instanceof HTMLElement && !n.closest(USER_ATTR)) {
      for (const a of ["title", "placeholder", "aria-label"]) { const v = n.getAttribute(a); if (v) { const t = tr(v); if (t !== v) n.setAttribute(a, t); } }
    }
    n = walker.nextNode();
  }
}

let observer: MutationObserver | null = null;
export function setLanguage(next: Lang) {
  lang = next;
  document.documentElement.lang = next === "sr" ? "sr-Latn" : next;
  observer?.disconnect();
  if (next === "ru") return;
  translate(document.body);
  observer = new MutationObserver((list) => list.forEach((m) => {
    m.addedNodes.forEach(translate);
    if (m.type === "characterData" && m.target.parentElement && !m.target.parentElement.closest(USER)) {
      const v = tr(m.target.nodeValue ?? "");
      if (v !== m.target.nodeValue) m.target.nodeValue = v;
    }
  }));
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
}
