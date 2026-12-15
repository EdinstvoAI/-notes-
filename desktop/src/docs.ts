// Встроенная офлайн-документация прямо внутри приложения <notes> (Настройки → Документация).
// Грузится лениво при открытии раздела, не увеличивая стартовый бандл.

export interface DocArticle {
  id: string;
  group: string;
  title: string;
  summary: string;
  body: string;
}

export const DOC_ARTICLES: DocArticle[] = [
  {
    id: "basics",
    group: "начало",
    title: "О приложении и файлах",
    summary: "Обычные .md файлы в папке, без своей базы и чужих серверов",
    body: `
      <p><b>&lt;notes&gt;</b> хранит все заметки, доски, презентации и виджеты в обычной папке на вашем компьютере в формате <code>.md</code> (Markdown). Вы можете открыть эту папку любым другим редактором — данные всегда принадлежат только вам.</p>
      <ul>
        <li><b>Нет своей базы данных</b> — индекс поиска хранится отдельно и пересобирается из файлов.</li>
        <li><b>Нет чужого сервера</b> — приложение выходит в сеть только по вашему желанию (синхронизация с вашим приватным репозиторием GitHub, загрузка локальных моделей распознавания или проверка новых версий).</li>
        <li><b>Служебные папки</b> (<code>виджеты</code>, <code>доски</code>, <code>презентации</code>, <code>расшифровки</code>, <code>шаблоны</code>, <code>разделы</code>) скрыты в разделе «Заметки», чтобы не мешать вашим заметкам.</li>
      </ul>
    `,
  },
  {
    id: "markdown",
    group: "работа с файлами",
    title: "Заметки, таблицы, формулы и связи",
    summary: "Markdown, графические таблицы, LaTeX, параметрика, теги и ссылки",
    body: `
      <p>Редактор поддерживает форматирование на лету (<code>**жирный**</code>, <code>*курсив*</code>, <code>\`код\`</code>, <code>~~зачёркнутый~~</code>) и панель быстрой вставки над текстом заметки.</p>
      <ul>
        <li><b>Таблицы:</b> вставьте через <code>+ таблица</code> и редактируйте ячейки прямо кликом, добавляя строки и колонки кнопками.</li>
        <li><b>Формулы LaTeX:</b> встроенные <code>$a^2 + b^2 = c^2$</code> и блочные <code>$$...$$</code> рендерятся локально в векторный MathML.</li>
        <li><b>Параметрические документы:</b> задайте переменные в блоке <code>\`\`\`params</code> и вычисляйте значения в тексте через <code>{{= цена * количество}}</code> (поддерживаются <code>SUM</code>, <code>AVG</code>, <code>MIN</code>, <code>MAX</code>, <code>IF</code>, <code>ROUND</code>).</li>
        <li><b>Сравнение фото:</b> наведите на картинку в заметке и нажмите «сравнить с другим» — появятся режимы «ползунок», «прозрачность» и «рядом».</li>
        <li><b>Связанные фрагменты:</b> <code>[[путь/заметка]]</code> создаёт переход, а <code>![[путь/заметка^id]]</code> вставляет живой экземпляр блока (абзаца или таблицы), который обновляется при правке источника.</li>
        <li><b>Явные теги и PDF:</b> теги назначаются вручную в шапке заметки или папки (без автотегов); экспорт в PDF доступен через меню «Файл» или <code>⌘⇧E</code> / <code>Ctrl+Shift+E</code>.</li>
      </ul>
    `,
  },
  {
    id: "diagrams-boards",
    group: "визуализация",
    title: "Схемы в заметках и доски",
    summary: "Встроенные диаграммы Mermaid и бесконечные холсты",
    body: `
      <p><b>Схемы в заметках:</b> нажмите <code>+ схема</code> или вставьте блок <code>\`\`\`mermaid</code> / <code>\`\`\`diagram</code>. Поддерживаются <code>flowchart</code>, <code>sequenceDiagram</code>, <code>stateDiagram-v2</code> и <code>mindmap</code>. Заголовок задаётся строкой <code>%% title: Название</code>.</p>
      <p><b>Доски:</b> бесконечный холст с адаптивной сеткой точек, страницами в левом дереве и стеклянной нижней панелью инструментов:</p>
      <ul>
        <li>Карандаш, фломастер, маркер (с выбором цвета и толщины <code>S/M/L</code>) и ластик.</li>
        <li>Стикеры, фигуры, текст, формулы LaTeX, таблицы, комментарии и встроенные виджеты.</li>
        <li>Для выделенного объекта доступны цвет фона и текста, толщина обводки, <b>жирный</b>, <i>курсив</i> и поворот с шагом 15°.</li>
        <li>Соединяйте фигуры стрелками, перетягивая порты по краям блоков.</li>
      </ul>
    `,
  },
  {
    id: "slides",
    group: "визуализация",
    title: "Презентации",
    summary: "Слайды из Markdown, макеты, диаграммы и экспорт в PDF",
    body: `
      <p>Презентации хранятся как обычные <code>.md</code> файлы в папке <code>презентации/</code>. Слайды разделяются строкой <code>---</code>.</p>
      <ul>
        <li><b>Макеты:</b> <code>&lt;!-- layout: center --&gt;</code> (титульный), <code>&lt;!-- layout: columns --&gt;</code> (две колонки с разделителем <code>:::</code>), <code>&lt;!-- layout: stat --&gt;</code> (крупная цифра).</li>
        <li>На слайдах работают таблицы, формулы LaTeX, векторные диаграммы <code>mermaid</code> и статические HTML-виджеты.</li>
        <li>Переключение между режимами «показ» и «markdown» находится в верхней панели; листание — стрелками или пробелом; экспорт в PDF 16:9 — <code>⌘⇧E</code> / <code>Ctrl+Shift+E</code>.</li>
      </ul>
    `,
  },
  {
    id: "widgets-mcp",
    group: "автоматизация",
    title: "Виджеты и AI / MCP",
    summary: "Локальные HTML-виджеты, песочница CSP и подключение AI-агентов",
    body: `
      <p><b>Виджеты:</b> создавайте интерактивные мини-инструменты (таймеры, калькуляторы, тренажёры) в разделе «Виджеты» или через AI-агента. По умолчанию сеть внутри виджета заблокирована строгим CSP. В заметке размер каждого виджета настраивается пресетами <code>S/M/L/авто</code> или перетягиванием краёв без потери состояния.</p>
      <p><b>MCP (Claude Code, Codex, Cursor):</b> локальный сервер работает по <code>stdio</code> без сети. В разделе «MCP» можно:</p>
      <ul>
        <li>Закрыть выбранные папки от нейросетей и включить режим «только чтение».</li>
        <li>Установить готовые AI Skills по 10 категориям (учёба, база знаний, работа, аналитика, разработка и др.).</li>
        <li>Агенты умеют читать, искать, точечно редактировать заметки (с проверкой версии от конфликтов), управлять задачами и виджетами.</li>
      </ul>
    `,
  },
  {
    id: "tasks-voice",
    group: "время и голос",
    title: "Задачи, календарь, надиктовка и видео",
    summary: "Чекбоксы со сроками, Apple Calendar / .ics, GigaAM v3 и Whisper",
    body: `
      <ul>
        <li><b>Задачи:</b> любая строка <code>- [ ] Текст 📅 2026-12-20 15:00</code> автоматически попадает в раздел «Задачи» и «Календарь». В настройках можно выбрать, из каких папок собирать задачи.</li>
        <li><b>Календарь:</b> на macOS синхронизируется с Apple Calendar (статус доступа виден в Настройках → Календарь); на Windows задачи выгружаются в <code>.ics</code> для Календаря Windows и Outlook.</li>
        <li><b>Надиктовка и видео:</b> модели <code>GigaAM v3</code> (русский с пунктуацией) и <code>Whisper</code> скачиваются один раз и работают полностью офлайн на вашем компьютере.</li>
      </ul>
    `,
  },
  {
    id: "security",
    group: "данные",
    title: "Синхронизация Git, Сейф и приватность",
    summary: "История версий, шифрование AES-256-GCM и биометрия",
    body: `
      <ul>
        <li><b>Git и GitHub:</b> приложение сохраняет историю версий локально и по расписанию отправляет её в ваш приватный репозиторий GitHub. При правке с двух компьютеров обе версии сохраняются.</li>
        <li><b>Сейф паролей и 2FA:</b> хранится вне папки заметок в зашифрованном формате <code>NSAFE1</code> (PBKDF2-HMAC-SHA256 600 000 раундов + AES-256-GCM), ключи защищены Touch ID / Secure Enclave (macOS) или Windows Hello / Credential Manager (Windows).</li>
        <li><b>Отключаемые разделы:</b> лишние разделы можно скрыть в Настройках → Общие → «разделы приложения» без удаления файлов.</li>
      </ul>
    `,
  },
  {
    id: "hotkeys",
    group: "справка",
    title: "Горячие клавиши",
    summary: "Работают на macOS и Windows в любой раскладке (EN / RU)",
    body: `
      <table class="inapp-docs-table">
        <thead><tr><th>Действие</th><th>macOS</th><th>Windows</th></tr></thead>
        <tbody>
          <tr><td>Глобальный поиск</td><td><code>⌘K</code></td><td><code>Ctrl+K</code></td></tr>
          <tr><td>Новая заметка</td><td><code>⌘N</code></td><td><code>Ctrl+N</code></td></tr>
          <tr><td>Закрыть вкладку заметки</td><td><code>⌘W</code></td><td><code>Ctrl+W</code></td></tr>
          <tr><td>Экспорт заметки / слайдов в PDF</td><td><code>⌘⇧E</code></td><td><code>Ctrl+Shift+E</code></td></tr>
          <tr><td>Отменить действие (перенос, удаление)</td><td><code>⌘Z</code></td><td><code>Ctrl+Z</code></td></tr>
          <tr><td>Сегодня в календаре</td><td><code>⌘T</code></td><td><code>Ctrl+T</code></td></tr>
          <tr><td>Надиктовка по хоткею</td><td><code>⌥ Space</code></td><td><code>Ctrl+Alt+Space</code></td></tr>
        </tbody>
      </table>
    `,
  },
  {
    id: "developers",
    group: "разработчикам",
    title: "Форматы, виджеты и подключаемые разделы",
    summary: "Дизайн-система .n-*, подключаемые разделы и MCP API",
    body: `
      <p><b>Дизайн-система виджетов:</b> используйте встроенные классы <code>.n-card</code>, <code>.n-row</code>, <code>.n-title</code>, <code>.n-muted</code>, <code>.n-stat</code>, <code>.n-input</code>, <code>.n-pill</code>, <code>.n-pill.primary</code> и CSS-переменные темы (<code>--ink</code>, <code>--muted</code>, <code>--surface</code>, <code>--line</code>, <code>--accent</code>). Состояние сохраняйте через <code>window.notesWidget.setState(obj)</code>.</p>
      <p><b>Подключаемые разделы:</b> положите <code>.md</code> файл с блоком <code>\`\`\`html</code> в папку <code>разделы/</code> — раздел загружается по требованию и не увеличивает размер основного приложения.</p>
      <p><b>MCP-инструменты:</b> <code>search_notes</code>, <code>list_notes</code>, <code>read_note</code>, <code>note_version</code>, <code>create_note</code>, <code>edit_note</code>, <code>rename_note</code>, <code>list_tasks</code>, <code>add_task</code>, <code>update_task</code>, <code>delete_task</code>, <code>list_widgets</code>, <code>read_widget</code>, <code>create_widget</code>, <code>insert_widget</code>, <code>update_widget_instance</code>.</p>
    `,
  },
];

export function searchDocs(query: string): DocArticle[] {
  const q = query.trim().toLowerCase();
  if (!q) return DOC_ARTICLES;
  const words = q.split(/\s+/);
  return DOC_ARTICLES.filter((a) => {
    const plain = `${a.group} ${a.title} ${a.summary} ${a.body.replace(/<[^>]+>/g, " ")}`.toLowerCase();
    return words.every((w) => plain.includes(w));
  });
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function renderInAppDocsHTML(activeId: string, query: string): string {
  const list = searchDocs(query);
  const current = list.find((a) => a.id === activeId) ?? list[0] ?? null;
  const nav = list.length
    ? list.map((a) => `<button class="pill${current?.id === a.id ? " on" : ""}" data-doc-id="${a.id}">${esc(a.title)}</button>`).join("")
    : `<span class="inapp-docs-empty">по запросу ничего не нашлось</span>`;
  const article = current
    ? `<article class="inapp-docs-article">
        <div class="inapp-docs-group">${esc(current.group)}</div>
        <h2>${esc(current.title)}</h2>
        <p class="inapp-docs-lead">${esc(current.summary)}</p>
        <div class="inapp-docs-body">${current.body}</div>
      </article>`
    : "";
  return `<div class="inapp-docs">
    <div class="inapp-docs-top">
      <input class="inapp-docs-search" type="search" placeholder="поиск по документации…" value="${esc(query)}" data-doc-search>
    </div>
    <div class="inapp-docs-nav">${nav}</div>
    ${article}
  </div>`;
}
