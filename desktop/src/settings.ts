// Настройки — порт `SettingsScreen.swift`: страницы в боковой панели, заголовок и серая подпись,
// стеклянные строки 640 с кнопкой справа. Здесь — то, что уже работает на Windows; остальное
// (git и GitHub, надиктовка, пинкод) — отдельной строкой «переезжает с мака», без выдуманного вида.

import { invoke } from "@tauri-apps/api/core";
import type { Api, Prefs } from "./api";
import { describeCalendarAccess } from "./calendar-status";
import { icon, type Glyph } from "./icons";
import { createCustomSectionTemplate, CUSTOM_SECTIONS_ROOT, OPTIONAL_SECTIONS, normalizeDisabledSections } from "./sections";
import { choosePin, lockApi, type LockState } from "./lock";
import { os, hello } from "./platform";
import { blurIn } from "./motion";
import { showMenu } from "./menu";
import { APP_LINKS, APP_VERSION, checkForUpdates, formatAssetSize, type UpdateCheckResult } from "./updates";

type Page = "general" | "sync" | "search" | "templates" | "calendar" | "dictation" | "lock" | "docs" | "about";
// Порядок, подписи и значки — как NotesModel.SettingsPage и subtitle(_:) на маке.
const PAGES: [Page, string, string, Glyph][] = [
  ["general", "общие", "как выглядит и запускается", "settings"],
  ["sync", "синхронизация", "хранилище, история и github", "git"],
  ["dictation", "надиктовка", os("голос в текст на этом компьютере", "голос в текст на этом mac"), "microphone"],
  ["search", "поиск", "заметки, задачи, события, видео", "search"],
  ["lock", "вход", os("пинкод и windows hello", "пинкод и touch id"), "check"],
  ["calendar", "календарь", "задачи со сроком попадают в календарь", "calendar"],
  ["templates", "шаблоны", "шаблоны и заметка на каждый день", "file"],
  ["docs", "документация", "справка внутри приложения, работает офлайн", "notes"],
  ["about", "о приложении", "версия, обновления и ссылки", "spark"],
];

export interface SettingsHost {
  backend: Api;
  onCrumb(text: string): void;
  /** Применить тему и размер текста сразу. */
  apply(prefs: Prefs): void;
  pickVault(): Promise<void>;
  askInput?: (prompt: string, initial?: string) => Promise<string | null>;
  /** Создать папку в корне, только если её ещё нет (иначе вышла бы «шаблоны 2»). */
  ensureFolder(name: string): Promise<void>;
  /** Перечитать статус истории в шапке. */
  refreshSync(): Promise<void>;
  /** Забрать и отправить историю на GitHub сейчас. */
  sync(): Promise<void>;
}

let page: Page = "general";
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

// Строка с выбором (ChoiceRow на маке): под заголовком — что выбрано (и пояснение через «·»), справа — «изменить» с меню.
const row = (title: string, subtitle: string, trailing: string) => {
  const chosen = /data-label="([^"]*)"/.exec(trailing)?.[1];
  const sub = chosen !== undefined ? (subtitle ? `<span>${chosen}</span> · <span>${subtitle}</span>` : chosen) : subtitle;
  return `
  <div class="setting"><div><b>${title}</b>${sub ? `<small>${sub}</small>` : ""}</div>${trailing}</div>`;
};
const pill = (act: string, text: string) => `<button class="pill" data-set="${act}">${text}</button>`;
const toggle = (key: string, on: boolean) => `<button class="switch${on ? " on" : ""}" data-toggle="${key}" role="switch" aria-checked="${on}"><i></i></button>`;
const menus = new Map<string, [string | number, string][]>();
const choice = (key: string, value: string | number, options: [string | number, string][]) => {
  menus.set(key, options);
  const label = options.find(([v]) => v === value)?.[1] ?? String(value);
  return `<button class="pill" data-menu="${key}" data-label="${label}">изменить</button>`;
};
const granted = (text: string) => `<span class="granted"><span>${text}</span>${icon("check")}</span>`;
const later = (text = "переезжает с мака") => `<span class="later">${text}</span>`;
const note = (text: string) => `<p class="setting-note">${text}</p>`;

export async function mountSettings(root: HTMLElement, sidebar: HTMLElement, host: SettingsHost) {
  // Ошибка одного системного запроса не оставляет весь экран пустым и не заменяет сохранённые настройки.
  const tauri = host.backend.inTauri;
  const errors = new Set<string>();
  const pending = new Set<string>();
  let prefsReady = false;
  let prefs: Prefs = {};
  type ModelInfo = { id: string; installed: boolean; download_mb: number };
  let vault: string | null = null;
  let git: Awaited<ReturnType<Api["gitStatus"]>> = { repo: false, last_commit: null, commits: 0, pending: 0 };
  let templateCount = 0;
  let folders: string[] = [];
  let models: ModelInfo[] = [];
  let downloading: number | null = null;
  let downloadingId = "";
  let recording = false;
  let autostartOn = false;
  let speakers = false;
  let meaning = false;
  let lock: LockState | null = null;
  let gh: Awaited<ReturnType<Api["githubStatus"]>> = { signed_in: false, remote: null, unpushed: false };
  let login: { code: string; url: string; error?: string } | null = null;
  let intelligence: { supported: boolean; reason: string | null } = { supported: false, reason: null };
  let calendarAccess: { supported: boolean; access: string } | null = null;
  let microphoneAccess: { supported: boolean; access: string } | null = null;
  let updateState: UpdateCheckResult | null = null;
  let checkingUpdates = false;
  const runUpdateCheck = (force = false) => {
    if (checkingUpdates) return;
    checkingUpdates = true;
    render();
    void checkForUpdates({ force }).then((res) => {
      updateState = res;
      checkingUpdates = false;
      if (root.isConnected) render();
    });
  };
  let docActiveId = "basics";
  let docQuery = "";
  let docsMod: typeof import("./docs") | null = null;
  const ensureDocs = () => {
    if (docsMod) return;
    void import("./docs").then((m) => {
      docsMod = m;
      if (root.isConnected && page === "docs") render();
    });
  };
  let renderFrame = 0;
  function update() {
    renderFrame ||= requestAnimationFrame(() => {
      renderFrame = 0;
      if (root.isConnected && !recording && downloading === null && !login) render();
    });
  }
  function load<T>(name: string, request: Promise<T>, apply: (value: T) => void) {
    pending.add(name);
    errors.delete(name);
    // WinRT/диск могут не ответить: показываем повтор, не выдавая резервные значения за сохранённые.
    let timer = 0;
    const timeout = new Promise<never>((_, reject) => { timer = window.setTimeout(() => reject(new Error("settings timeout")), 6000); });
    void Promise.race([request, timeout]).then(apply).catch(() => errors.add(name)).finally(() => {
      clearTimeout(timer); pending.delete(name); update();
    });
  }
  function loadData() {
    if (!prefsReady) load("prefs", host.backend.prefs(), value => { prefs = value; prefsReady = true; });
    load("vault", host.backend.vaultPath(), value => { vault = value; });
    load("git", host.backend.gitStatus(), value => { git = value; });
    load("templates", host.backend.templates(), value => { templateCount = value.length; });
    load("folders", host.backend.tree(), value => { folders = value.folders.map(f => f.name); });
    load("github", host.backend.githubStatus(), value => { gh = value; });
    if (tauri) {
      load("models", invoke<ModelInfo[]>("models"), value => { models = value; });
      load("autostart", invoke<boolean>("autostart"), value => { autostartOn = value; });
      load("speakers", invoke<boolean>("speakers_installed"), value => { speakers = value; });
      load("meaning", invoke<boolean>("meaning_installed"), value => { meaning = value; });
      load("lock", lockApi.state(), value => { lock = value; });
      load("intelligence", invoke<typeof intelligence>("intelligence_state"), value => { intelligence = value; });
      load("calendar", invoke<typeof calendarAccess>("cal_state"), value => { calendarAccess = value; });
      load("microphone", invoke<typeof microphoneAccess>("microphone_state"), value => { microphoneAccess = value; });
    }
  }
  const availability = (name: string) => errors.has(name) ? later("не удалось загрузить") : later("загружаем…");
  const isMac = document.body.classList.contains("tauri-macos");

  function body(): string {
    switch (page) {
      case "general": {
        const disabled = new Set(normalizeDisabledSections(prefs.disabledSections));
        return row("тема", "", choice("theme", prefs.theme ?? "system", [["system", "как в системе"], ["light", "светлая"], ["dark", "тёмная"]]))
          + row("язык", "", choice("uiLanguage", prefs.uiLanguage ?? "system", [["system", "как в системе"], ["ru", "Русский"], ["en", "English"], ["sr", "Srpski"]]))
          + row(os("открывать при входе в windows", "открывать при входе в mac"), "чтобы надиктовка работала сразу после входа",
            host.backend.inTauri ? pending.has("autostart") || errors.has("autostart") ? availability("autostart") : toggle("autostart", autostartOn) : later())
          + row("размер текста заметок", "", choice("textSize", prefs.textSize ?? 15, [13, 15, 17, 19].map((n) => [n, String(n)])))
          + row("проверка орфографии", "подчёркивать слова с ошибками", toggle("spellcheck", prefs.spellcheck ?? true))
          + (intelligence.supported ? row("apple intelligence", intelligence.reason ?? "кратко для заметок, на этом mac", intelligence.reason ? "" : toggle("intelligence", prefs.intelligence ?? false)) : "")
          + `<div class="caption-line">разделы приложения</div>`
          + OPTIONAL_SECTIONS.map((sec) => row(sec.title, sec.description, toggle(`section:${sec.id}`, !disabled.has(sec.id)))).join("")
          + row("подключаемые разделы", "внешние разделы из папки «разделы/» загружаются по требованию и не увеличивают бандл", pill("custom-section", "+ подключить"))
          + note("встроенные опциональные разделы вынесены в ленивые чанки (грузится только открытый); отключение скрывает раздел без удаления файлов")
          + note(os("настройки хранятся на этом компьютере, в заметки не попадают", "настройки хранятся на этом mac, в заметки не попадают"));
      }
      case "sync": {
        // Как SyncPage на маке: хранилище, история, github, как часто, последняя версия и отправка.
        const every = (m: number) => m === 1440 ? "раз в сутки" : m === 10080 ? "раз в неделю" : m % 60 === 0 ? (m === 60 ? "раз в час" : `раз в ${m / 60} ч`) : `раз в ${m} мин`;
        const date = (s: number) => { const d = new Date(s * 1000), t = d.toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" }), y = new Date(Date.now() - 864e5);
          return d.toDateString() === new Date().toDateString() ? `сегодня в ${t}` : d.toDateString() === y.toDateString() ? `вчера в ${t}` : `${d.toLocaleDateString("ru", { day: "numeric", month: "short" })} в ${t}`; };
        const home = (p: string) => p.replace(/^\/Users\/[^/]+/, "~").replace(/^[A-Za-z]:\\Users\\[^\\]+/, "~");
        return row("папка хранилища", esc(vault ? home(vault) : "не выбрана"), pill("vault", "изменить"))
          + row("история в git", "сохраняет прошлые версии заметок в папке", git.repo ? granted("включено") : pill("git", "включить"))
          + githubRows()
          + row("сохранять версию", "", choice("commitMinutes", prefs.commitMinutes ?? 60, [15, 30, 60, 180].map((m) => [m, every(m)])))
          + row("отправлять на github", "", choice("pushMinutes", prefs.pushMinutes ?? 1440, [60, 360, 1440, 10080].map((m) => [m, every(m)])))
          + row("последняя версия", git.last_commit ? date(git.last_commit) : "с запуска правок не было", "")
          + row("последняя отправка", prefs.lastSync ? date(Math.floor(prefs.lastSync / 1000)) : "ещё не отправляли", gh.signed_in ? pill("gh-sync", "отправить сейчас") : "")
          + note(os("если править с двух компьютеров, обе версии сохранятся", "если править с двух mac, обе версии сохранятся"));
      }
      case "search": {
        const status = !host.backend.inTauri ? later("в браузере нет")
          : downloading !== null ? `<span class="later">${Math.round(downloading * 100)}%</span>`
          : meaning ? granted("скачана") : pill("meaning-get", "скачать 471 мб");
        return row("поиск", os("ctrl+k внутри приложения", "⌘k внутри приложения"), granted("работает"))
          + row("по смыслу", "ищет по смыслу, даже если точных слов нет", status)
          + note("находит заметки, задачи, события календаря, видео и слова внутри расшифровок");
      }
      case "templates":
        return row("папка шаблонов", templateCount ? `${templateCount} ${templateCount % 10 === 1 && templateCount % 100 !== 11 ? "шаблон" : [2, 3, 4].includes(templateCount % 10) && ![12, 13, 14].includes(templateCount % 100) ? "шаблона" : "шаблонов"}` : "пока пусто, добавь сюда файлы .md", pill("templates", "открыть"))
          + note("внутри шаблона подставятся {{дата}}, {{время}} и {{название}}")
          + row("заметка на каждый день", "создавать при запуске в «дневник» из шаблона «день»", toggle("daily", prefs.daily ?? false));
      case "docs":
        if (!docsMod) {
          ensureDocs();
          return note("загружаем документацию…");
        }
        return docsMod.renderInAppDocsHTML(docActiveId, docQuery);
      case "about": {
        const statusDesc = checkingUpdates
          ? "проверяем GitHub Releases…"
          : !updateState
            ? "проверка обновлений через публичный GitHub Releases API"
            : updateState.status === "available"
              ? `доступна новая версия ${esc(updateState.latestVersion ?? "")}`
              : updateState.status === "up-to-date"
                ? "установлена актуальная версия"
                : "не удалось проверить обновления";
        const dlLabel = updateState?.asset ? `скачать${updateState.asset.sizeBytes ? ` (${formatAssetSize(updateState.asset.sizeBytes)})` : ""}` : "";
        const statusAct = checkingUpdates
          ? later("проверяем…")
          : updateState?.status === "available"
            ? `<div style="display:flex;gap:8px;align-items:center">${dlLabel ? pill("update-download", dlLabel) : ""}${pill("update-open", "посмотреть релиз")}${pill("update-check", "проверить")}</div>`
            : pill("update-check", "проверить сейчас");
        return row("установленная версия", "notes для " + os("Windows", "macOS"), granted(`v${esc(APP_VERSION)}`))
          + row("обновления", statusDesc, statusAct)
          + `<div class="caption-line">ссылки проекта</div>`
          + row("релизы на github", "список версий и файлов установки", pill("link:releases", "открыть"))
          + row("документация", "руководство пользователя и справка", pill("link:docs", "открыть"))
          + row("официальный сайт", "notes.makark.ru", pill("link:site", "открыть"))
          + row("исходный код", "репозиторий на GitHub", pill("link:repo", "открыть"))
          + row("история изменений", "список обновлений (CHANGELOG)", pill("link:changelog", "открыть"))
          + row("обратная связь", "сообщить об ошибке или идее", pill("link:issues", "открыть"))
          + note("проверка обновлений не отправляет личных данных и не требует токена GitHub");
      }
      case "calendar": {
        const cal = describeCalendarAccess(isMac, calendarAccess, errors.has("calendar"));
        const calendarAction = cal.badgeKind === "granted"
          ? granted(cal.badgeText)
          : cal.badgeKind === "pending"
            ? later(cal.badgeText)
            : pill(cal.actionId!, cal.badgeText);
        return row("календарь в приложении", "показывает задачи с датой из заметок", granted("включено"))
          + row(cal.title, cal.description, calendarAction)
          + (isMac ? "" : row("календарь windows и outlook", "выгрузить задачи с датой в файл .ics", pill("ics", "сохранить .ics")))
          + (cal.unavailableNote ? note(cal.unavailableNote) : "")
          + `<div class="caption-line">задачи из папок</div>`
          + folders.map((f) => row(esc(f), "показывать задачи из этой папки", toggle(`folder:${f}`, !(prefs.excludedFolders ?? []).includes(f)))).join("")
          + note(isMac ? "" : "для календаря windows и outlook сохрани файл .ics и открой его");
      }
      case "dictation": {
        // Как DictationPage на маке: хоткей, язык, вставка, длина, модели строками, спикеры.
        const microphoneDescription = !microphoneAccess
          ? errors.has("microphone") ? "не удалось проверить системное разрешение" : "проверяем системное разрешение…"
          : microphoneAccess.access === "system" ? "доступом управляют параметры конфиденциальности Windows"
          : microphoneAccess.access === "authorized" ? "можно записывать речь для распознавания"
          : microphoneAccess.access === "denied" || microphoneAccess.access === "restricted" ? "разреши доступ в системных настройках Mac"
          : microphoneAccess.access === "not-determined" ? "разреши приложению записывать речь"
          : "не удалось проверить системное разрешение";
        const microphoneAction = !microphoneAccess
          ? later(errors.has("microphone") ? "повторить проверку" : "проверяем…")
          : microphoneAccess.access === "system" ? pill("microphone-access", "открыть настройки")
          : microphoneAccess.access === "authorized" ? granted("доступ есть")
          : pill("microphone-access", microphoneAccess.access === "denied" || microphoneAccess.access === "restricted" ? "открыть настройки" : "дать доступ");
        const mac = (c: string) => isMac ? c.split("+").map((k) => ({ ctrl: "⌃", alt: "⌥", shift: "⇧", super: "⌘" } as Record<string, string>)[k] ?? k).join(" ") : c.split("+").join(" + ");
        const hotkey = recording ? "…" : mac(prefs.hotkey ?? (isMac ? "alt+space" : "ctrl+alt+space"));
        const chosenModel = prefs.speechModel ?? "gigaam-v3-punct";
        const modelRow = (id: string, title: string, kind: string) => {
          const m = models.find((x) => x.id === id);
          const mb = m?.download_mb ?? 0;
          const size = mb >= 1000 ? `${(mb / 1000).toFixed(1).replace(".", ",")} гб` : `${mb} мб`;
          const status = !host.backend.inTauri ? later("в браузере нет")
            : !m ? availability("models")
            : id === chosenModel && m.installed ? granted("выбрана")
            : downloading !== null && downloadingId === id ? `<span class="later">${Math.round(downloading * 100)}%</span>`
            : m?.installed ? pill(`model-use:${id}`, "выбрать") : pill(`model-get:${id}`, "скачать");
          return row(title, `${kind}${m ? `, ${size}` : ""}${m?.installed ? " · скачано" : ""}`, status);
        };
        const len = (m: number) => m === 0 ? "без предела" : `до ${m} мин`;
        return (host.backend.inTauri ? row("микрофон", microphoneDescription, microphoneAction) : "")
          + row("горячая клавиша", recording ? "нажми сочетание или esc" : "надиктовка из любого приложения",
            `<kbd class="keycap${recording ? " recording" : ""}">${hotkey}</kbd>${host.backend.inTauri ? `<button class="quiet-pill" data-set="hotkey">${recording ? "отмена" : "изменить"}</button>` : ""}`)
          + row("язык речи", "на каком языке говоришь", choice("language", prefs.language ?? "ru", [["auto", "определять сам"], ["ru", "русский"], ["en", "английский"], ["uk", "украинский"], ["de", "немецкий"], ["fr", "французский"], ["es", "испанский"]]))
          + row("вставлять в поле", "вставит в активное поле и оставит в буфере", host.backend.inTauri ? toggle("paste", prefs.paste ?? false) : later())
          + row("длина записи", "остановит запись через это время", choice("maxMinutes", prefs.maxMinutes ?? 0, [0, 1, 3, 5, 10, 15, 30, 60].map((m) => [m, len(m)])))
          + modelRow("gigaam-v3-punct", "GigaAM v3", "только русский, сразу с пунктуацией")
          + modelRow("whisper-small", "Whisper small", "99 языков")
          + modelRow("whisper-large-v3-turbo", "Whisper large-v3 turbo", "99 языков")
          + row("спикеры в расшифровках", "разделяет голоса в видео и аудио, 35 мб", !host.backend.inTauri ? later("в браузере нет")
            : speakers ? granted("скачаны") : pill("speakers-get", "скачать"))
          + note(os("всё распознаётся на этом компьютере, без интернета", "всё распознаётся на этом mac, без интернета"));
      }
      case "lock":
        if (!lock) return row("пинкод", "защита входа в приложение", tauri ? availability("lock") : later("в браузере нет"));
        return row("пинкод", lock.has_pin ? "4 цифры" : "не задан", pill("pin-on", lock.has_pin ? "сменить" : "задать"))
          + row(hello, os("лицо или палец вместо пинкода", "открывать отпечатком"), lock.hello ? granted("включено") : `<span class="later">${lock.has_pin ? os("не настроено в windows", "нет touch id") : "сначала задай пинкод"}</span>`)
          + row("когда спрашивать", os("после блокировки компьютера или 15 минут без дела", "после блокировки mac или 15 минут без дела"), "")
          + note("пинкод закрывает вход в приложение, файлы .md не шифруются");
    }
  }

  function githubRows(): string {
    if (login) {
      return row("код для github", login.error ? esc(login.error) : "введи код на github.com/login/device, жду подтверждения…",
        `<span class="device-code">${esc(login.code)}</span>${pill("gh-open", "скопировать и открыть")}${pill("gh-cancel", "отмена")}`);
    }
    if (!gh.signed_in) return row("github", "хранит копию заметок на github", pill("gh-login", "войти"));
    return row("github", "приватный репозиторий notes", granted("подключено"));
  }

  function render() {
    if (!root.isConnected) return;
    const [, title, subtitle] = PAGES.find(([p]) => p === page)!;
    root.innerHTML = `<div class="settings"><h1>${title}</h1><p class="settings-sub">${subtitle}</p><div class="settings-rows">${prefsReady ? body() : note("загружаем…")}${errors.size ? `<p class="sync-error">часть настроек не загрузилась <button class="pill" data-set="retry" ${pending.size ? "disabled" : ""}>повторить</button></p>` : ""}</div></div>`;
    sidebar.innerHTML = PAGES.map(([p, t, , g]) =>
      `<button class="row${p === page ? " selected" : ""}" style="padding-left:8px" data-page="${p}">${icon(g)}<span>${t}</span></button>`).join("");
    host.onCrumb(`настройки / ${title}`);
  }

  async function save(next: Prefs) {
    prefs = next;
    await host.backend.setPrefs(prefs);
    host.apply(prefs);
    render();
  }

  root.addEventListener("click", async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!b) return;
    if (b.dataset.docId) {
      docActiveId = b.dataset.docId;
      render();
      return;
    }
    if (b.dataset.set === "retry") { if (!pending.size) loadData(); return; }
    if (b.dataset.set === "calendar-access") {
      await invoke("cal_request").catch(() => {});
      try {
        calendarAccess = await invoke<typeof calendarAccess>("cal_state");
        errors.delete("calendar");
      } catch {
        calendarAccess = null;
        errors.add("calendar");
      }
      render();
      return;
    }
    if (b.dataset.set === "calendar-retry") {
      errors.delete("calendar");
      calendarAccess = null;
      render();
      load("calendar", invoke<typeof calendarAccess>("cal_state"), value => { calendarAccess = value; });
      return;
    }
    if (b.dataset.set === "microphone-access") {
      await invoke("microphone_request").catch(() => {});
      microphoneAccess = await invoke<typeof microphoneAccess>("microphone_state").catch(() => microphoneAccess);
      render();
      return;
    }
    if (!prefsReady) return;
    if (b.dataset.toggle?.startsWith("section:")) {
      const id = b.dataset.toggle.slice(8);
      const off = new Set(normalizeDisabledSections(prefs.disabledSections));
      if (off.has(id)) off.delete(id); else off.add(id);
      await save({ ...prefs, disabledSections: normalizeDisabledSections([...off]) });
      return;
    }
    if (b.dataset.toggle?.startsWith("folder:")) {
      const f = b.dataset.toggle.slice(7);
      const off = new Set(prefs.excludedFolders ?? []);
      if (off.has(f)) off.delete(f); else off.add(f);
      await save({ ...prefs, excludedFolders: [...off] });
      return;
    }
    if (b.dataset.toggle === "autostart") {
      await invoke("set_autostart", { on: !autostartOn }).catch(() => {});
      autostartOn = await invoke<boolean>("autostart");
      render();
      return;
    }
    if (b.dataset.toggle) {
      const key = b.dataset.toggle as "spellcheck" | "daily" | "paste";
      const current = prefs[key] ?? (key === "spellcheck");
      await save({ ...prefs, [key]: !current });
    } else if (b.dataset.menu) {
      const key = b.dataset.menu as "theme" | "textSize" | "commitMinutes" | "speechModel" | "language" | "uiLanguage" | "maxMinutes" | "pushMinutes";
      const textual = key === "theme" || key === "speechModel" || key === "language" || key === "uiLanguage";
      const r = b.getBoundingClientRect();
      showMenu(r.left, r.bottom + 4, (menus.get(key) ?? []).map(([v, t]) => ({ label: t, run: () => void save({ ...prefs, [key]: textual ? v : Number(v) }) })));
    } else if (b.dataset.choice) {
      const key = b.dataset.choice as "theme" | "textSize" | "commitMinutes" | "speechModel" | "language" | "uiLanguage" | "maxMinutes" | "pushMinutes";
      const textual = key === "theme" || key === "speechModel" || key === "language" || key === "uiLanguage";
      await save({ ...prefs, [key]: textual ? b.dataset.value : Number(b.dataset.value) });
    } else if (b.dataset.set === "git") {
      b.textContent = "включаем…";
      await host.backend.gitEnable();
      git = await host.backend.gitStatus();
      await host.refreshSync();
      render();
    } else if (b.dataset.set === "commit") {
      const message = await host.backend.gitCommit();
      git = await host.backend.gitStatus();
      await host.refreshSync();
      render();
      const note = root.querySelector(".settings-rows");
      note?.insertAdjacentHTML("beforeend", `<p class="setting-note">${message ? esc(message) : "менять было нечего"}</p>`);
    } else if (b.dataset.set?.startsWith("model-get")) {
      downloadingId = b.dataset.set.split(":")[1] ?? "gigaam-v3-punct";
      const { listen } = await import("@tauri-apps/api/event");
      downloading = 0;
      render();
      const stop = await listen<number>("model-progress", (e) => {
        // Перерисовка раз в процент, не на каждый пакет.
        if (Math.round(e.payload * 100) !== Math.round((downloading ?? 0) * 100)) { downloading = e.payload; render(); }
      });
      try { await invoke("model_download", { id: downloadingId }); } catch (error) {
        root.querySelector(".settings-rows")?.insertAdjacentHTML("beforeend", note(`не скачалось: ${esc(String(error))}`));
      }
      stop();
      downloading = null;
      models = await invoke<ModelInfo[]>("models");
      render();
    } else if (b.dataset.set === "meaning-get") {
      const { listen } = await import("@tauri-apps/api/event");
      downloading = 0;
      render();
      const stop = await listen<number>("meaning-progress", (e) => {
        // Перерисовка раз в процент, не на каждый пакет.
        if (Math.round(e.payload * 100) !== Math.round((downloading ?? 0) * 100)) { downloading = e.payload; render(); }
      });
      try { await invoke("meaning_download"); } catch (error) {
        root.querySelector(".settings-rows")?.insertAdjacentHTML("beforeend", note(`не скачалось: ${esc(String(error))}`));
      }
      stop();
      downloading = null;
      meaning = await invoke<boolean>("meaning_installed");
      render();
    } else if (b.dataset.set?.startsWith("model-use:")) {
      await save({ ...prefs, speechModel: b.dataset.set.slice(10) });
    } else if (b.dataset.set === "hotkey") {
      // Следующее нажатие с Ctrl/Alt/Win (или F-клавиша) — новый хоткей; Esc — отмена.
      recording = true;
      render();
      const onKey = async (k: KeyboardEvent) => {
        if (!root.isConnected) { recording = false; removeEventListener("keydown", onKey, true); return; }
        k.preventDefault(); k.stopPropagation();
        if (k.key === "Escape") { done(); return; }
        if (["Control", "Alt", "Shift", "Meta"].includes(k.key)) return;
        const name = k.code === "Space" ? "space" : k.code.replace(/^Key|^Digit/, "").toLowerCase();
        const combo = [k.ctrlKey && "ctrl", k.altKey && "alt", k.shiftKey && "shift", k.metaKey && "super", name].filter(Boolean).join("+");
        try {
          await invoke("set_hotkey", { combo });
          await host.backend.setPrefs({ ...prefs, hotkey: combo });
          prefs = { ...prefs, hotkey: combo };
          done();
        } catch (error) { done(); root.querySelector(".settings-rows")?.insertAdjacentHTML("beforeend", note(esc(String(error)))); }
      };
      const done = () => { recording = false; removeEventListener("keydown", onKey, true); render(); };
      addEventListener("keydown", onKey, true);
    } else if (b.dataset.set === "speakers-get") {
      b.textContent = "качаем…";
      try { await invoke("speakers_download"); } catch (error) {
        root.querySelector(".settings-rows")?.insertAdjacentHTML("beforeend", note(`не скачалось: ${esc(String(error))}`));
      }
      speakers = await invoke<boolean>("speakers_installed");
      render();
    } else if (b.dataset.set?.startsWith("model-remove")) {
      await invoke("model_remove", { id: b.dataset.set.split(":")[1] });
      models = await invoke<ModelInfo[]>("models");
      render();
    } else if (b.dataset.set === "pin-on") {
      if (await choosePin()) { lock = await lockApi.state(); await lockApi.seen(); render(); }
    } else if (b.dataset.set === "pin-off") {
      await lockApi.clear();
      lock = await lockApi.state();
      render();
    } else if (b.dataset.set === "gh-login") {
      if (!git.repo) { await host.backend.gitEnable(); git = await host.backend.gitStatus(); }
      try {
        const code = await host.backend.githubCode();
        login = { code: code.user_code, url: code.verification_uri };
        render();
        const repo = await host.backend.githubFinish(code);
        login = null;
        gh = await host.backend.githubStatus();
        await save({ ...prefs, lastSync: Date.now() });
        root.querySelector(".settings-rows")?.insertAdjacentHTML("beforeend", note(`подключено: ${esc(repo)}`));
      } catch (error) {
        if (login && String(error) !== "cancelled") { login.error = String(error); render(); } else { login = null; render(); }
      }
      await host.refreshSync();
    } else if (b.dataset.set === "gh-open" && login) {
      await navigator.clipboard?.writeText(login.code).catch(() => {});
      await host.backend.openGithub(login.url);
    } else if (b.dataset.set === "gh-cancel") {
      login = null;
      await host.backend.githubCancel();
      render();
    } else if (b.dataset.set === "gh-out") {
      await host.backend.githubSignOut();
      gh = await host.backend.githubStatus();
      render();
      await host.refreshSync();
    } else if (b.dataset.set === "gh-sync") {
      b.textContent = "синхронизируем…";
      await host.sync();
      prefs = await host.backend.prefs();
      git = await host.backend.gitStatus();
      render();
    } else if (b.dataset.set === "vault") {
      await host.pickVault();
    } else if (b.dataset.set === "templates") {
      await host.ensureFolder("шаблоны");
      if (host.backend.inTauri) await host.backend.reveal("шаблоны");
    } else if (b.dataset.set === "custom-section") {
      const name = (host.askInput
        ? await host.askInput("Название нового подключаемого раздела:", "трекер")
        : window.prompt("Название нового подключаемого раздела:", "трекер"))?.trim();
      if (!name) return;
      await host.ensureFolder(CUSTOM_SECTIONS_ROOT);
      const created = await host.backend.create(CUSTOM_SECTIONS_ROOT, name);
      await host.backend.write(created, createCustomSectionTemplate(name));
      if (host.backend.inTauri) await host.backend.reveal(CUSTOM_SECTIONS_ROOT);
    } else if (b.dataset.set === "ics") {
      if (await host.backend.exportIcs()) { b.textContent = "сохранено"; setTimeout(() => (b.textContent = "сохранить .ics"), 1600); }
    } else if (b.dataset.set === "update-check") {
      runUpdateCheck(true);
    } else if (b.dataset.set === "update-download") {
      const url = updateState?.asset?.downloadUrl ?? updateState?.releaseUrl ?? APP_LINKS.releases;
      await host.backend.openGithub(url);
    } else if (b.dataset.set === "update-open") {
      await host.backend.openGithub(updateState?.releaseUrl ?? APP_LINKS.releases);
    } else if (b.dataset.set?.startsWith("link:")) {
      const key = b.dataset.set.slice(5) as keyof typeof APP_LINKS;
      const url = APP_LINKS[key];
      if (url) await host.backend.openGithub(url);
    }
  });
  root.addEventListener("input", (e) => {
    const inp = (e.target as HTMLElement).closest<HTMLInputElement>("[data-doc-search]");
    if (!inp) return;
    docQuery = inp.value;
    const pos = inp.selectionStart ?? docQuery.length;
    render();
    const next = root.querySelector<HTMLInputElement>("[data-doc-search]");
    if (next) { next.focus(); next.setSelectionRange(pos, pos); }
  });
  sidebar.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-page]");
    if (!b || !root.isConnected) return;
    page = b.dataset.page as Page;
    if (page === "about" && !updateState) runUpdateCheck(false);
    if (page === "docs") ensureDocs();
    blurIn(root);
    render();
  };
  // Обновляем статус системных разрешений при возврате в окно после Системных настроек (#63).
  const onFocus = () => {
    if (!root.isConnected) { removeEventListener("focus", onFocus); return; }
    if (!host.backend.inTauri) return;
    if (page === "calendar") {
      invoke<typeof calendarAccess>("cal_state").then((v) => { calendarAccess = v; errors.delete("calendar"); render(); }).catch(() => {});
    } else if (page === "dictation") {
      invoke<typeof microphoneAccess>("microphone_state").then((v) => { microphoneAccess = v; errors.delete("microphone"); render(); }).catch(() => {});
    }
  };
  addEventListener("focus", onFocus);
  render();
  loadData();
}
