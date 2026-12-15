// Календарь — порт `CalendarScreen` (TasksScreen.swift): день, неделя, месяц; задачи с `📅` из заметок.
// На маке события живут в Apple Calendar через EventKit. На Windows системный календарь закрыт для
// обычных программ (только приложения из Store), поэтому календарь — внутри приложения, по файлам.
//
// Клик по пустому месту — новая задача на это время (дописывается во «Входящие.md», как на маке),
// событие тащится мышью на другой день и время (шаг 15 минут), клик по событию — открыть заметку.

import { blurIn, leaving } from "./motion";
import type { Api, TaskRow } from "./api";
import { isEditableTarget, matchShortcut } from "./hotkeys";
import { icon } from "./icons";
import { showMenu, type MenuItem } from "./menu";
import { os } from "./platform";
import { invoke } from "@tauri-apps/api/core";

// Календарь Apple (EventKit, `platform/calendar.rs`). На Windows `supported: false` — экран остаётся на задачах.
interface AppleState { supported: boolean; access: "full" | "none" | "denied" }
interface AppleCalendar { id: string; title: string; color: string; main: boolean }
interface AppleEvent { id: string; title: string; start: number; end: number; all_day: boolean; calendar: string; color: string }
/** Строка экрана: задача из заметки или событие календаря (`ev`); у события задачи есть и то, и то. */
type Row = TaskRow & { ev?: AppleEvent; linked?: boolean };
const taskKey = (t: TaskRow) => `${t.note}|${t.title}`;
const pref = (k: string, v?: string) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* без хранилища */ } return null; };
/** Задачи с датой → события в календаре для задач, как `CalendarSync.sync` на маке (и с экрана задач). */
export async function syncApple(real: TaskRow[]) {
  const wanted = real.filter((t) => !t.done && t.date).map((t) => ({
    key: taskKey(t), title: t.title, all_day: !t.time, minutes: t.minutes,
    start: new Date(`${t.date}T${t.time ?? "00:00"}`).getTime(),
  }));
  await invoke("cal_sync", { tasks: wanted, calendar: pref("tasksCalendar"), minutes: 30 }).catch(() => {});
}
const hidden = () => new Set<string>(JSON.parse(pref("hiddenCalendars") ?? "[]"));

type Mode = "day" | "week" | "month";
const MODES: [Mode, string][] = [["day", "день"], ["week", "неделя"], ["month", "месяц"]];
const HOUR = 44;
const INBOX = "Входящие.md";

export interface CalendarHost {
  backend: Api;
  /** Задачи без исключённых папок (настройки → календарь). */
  tasks(): Promise<TaskRow[]>;
  openNote(path: string): Promise<void>;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hhmm = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfWeek = (d: Date) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); return addDays(x, -((x.getDay() + 6) % 7)); };

const view = { mode: "week" as Mode, anchor: new Date() };

function days(): Date[] {
  if (view.mode === "day") return [new Date(view.anchor.getFullYear(), view.anchor.getMonth(), view.anchor.getDate())];
  const start = startOfWeek(view.anchor);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

function title(): string {
  const month = (d: Date) => d.toLocaleDateString("ru", { day: "numeric", month: "long" });
  if (view.mode === "day") return month(view.anchor);
  if (view.mode === "week") { const d = days(); return `${d[0].getDate()} – ${month(d[6])}`; }
  return view.anchor.toLocaleDateString("ru", { month: "long", year: "numeric" }).replace(" г.", "");
}

function shift(step: number) {
  const a = new Date(view.anchor);
  if (view.mode === "day") a.setDate(a.getDate() + step);
  else if (view.mode === "week") a.setDate(a.getDate() + step * 7);
  else a.setMonth(a.getMonth() + step);
  view.anchor = a;
}

/** Место среди пересекающихся, как в Календаре Apple (порт `TasksScreen.lanes`, 01.11.2026): начавшиеся
 *  почти вместе (до 45 мин) стоят рядом и делят ширину, начавшееся позже ложится слоем со сдвигом вправо
 *  и не закрывает чужое название. level — глубина слоя, col и count — место в ряду «рядом». */
export interface Lane { level: number; col: number; count: number }
export function lanes(list: TaskRow[]): Map<TaskRow, Lane> {
  const out = new Map<TaskRow, Lane>();
  const start = (t: TaskRow) => toMin(t.time!), end = (t: TaskRow) => start(t) + (t.minutes ?? 60);
  const placed: TaskRow[] = [];
  const rows = new Map<TaskRow, TaskRow[]>();
  for (const t of [...list].sort((a, b) => start(a) - start(b))) {
    const active = placed.filter((p) => end(p) > start(t));
    const near = active.find((p) => start(t) - start(p) < 45);
    const head = near && [...rows].find(([, r]) => r.includes(near))?.[0];
    if (near && head) {
      const row = rows.get(head)!;
      row.push(t);
      out.set(t, { level: out.get(near)!.level, col: row.length - 1, count: 1 });
      for (const r of row) out.get(r)!.count = row.length;
    } else {
      out.set(t, { level: Math.max(-1, ...active.map((p) => out.get(p)!.level)) + 1, col: 0, count: 1 });
      rows.set(t, [t]);
    }
    placed.push(t);
  }
  return out;
}

/** Отступ и ширина в колонке шириной colW: глубже двух слоёв не сдвигаем; узко — следующий на правую половину. */
export function laneBox(l: Lane, colW: number): { left: number; width: number } {
  const base = Math.min(l.level, 2) * Math.min(18, (colW - 6) * 0.2);
  const region = colW - 6 - base;
  const fits = region / l.count >= 70;
  const left = base + (fits ? (l.col * region) / l.count : (l.col * region) / 2 / Math.max(1, l.count - 1));
  return { left: 3 + left, width: fits ? region / l.count : region - (left - base) };
}

export function mountCalendar(root: HTMLElement, sidebar: HTMLElement, host: CalendarHost) {
  let tasks: Row[] = [];
  let apple: AppleState | null = null;
  let calendars: AppleCalendar[] = [];
  let adding = false;

  const controls = () => `
    <div class="cal-controls">
      <button class="icon-button" data-cal="prev" title="назад">${icon("chevronLeft")}</button>
      <button class="cal-today" data-cal="today">сегодня</button>
      <button class="icon-button" data-cal="next" title="вперёд">${icon("chevronRight")}</button>
      ${apple?.supported ? "" : `<button class="cal-today" data-cal="ics" title="${os("задачи в Календарь Windows или Outlook: откройте файл .ics", "задачи в Календарь: откройте файл .ics")}">.ics</button>`}
      <div class="cal-modes"><i class="cal-mode-pill"></i>${MODES.map(([m, t]) => `<button class="cal-mode${m === view.mode ? " on" : ""}" data-mode="${m}">${t}</button>`).join("")}</div>
      <button class="icon-button cal-new" data-cal="new" title="новая задача">${icon("plus")}</button>
    </div>`;

  function gridHTML(): string {
    const list = days();
    const today = iso(new Date());
    const cols = list.map((d) => {
      const key = iso(d);
      const timed = tasks.filter((t) => t.date === key && t.time);
      const placed = lanes(timed);
      const colW = Math.max(60, (root.clientWidth - 24 - 15 - 52) / list.length);
      const nowDate = new Date();
      const nowKey = iso(nowDate);
      const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();
      const events = timed.map((t) => {
        const lane = placed.get(t)!;
        const box = laneBox(lane, colW);
        const startMin = toMin(t.time!);
        const endMin = Math.min(startMin + (t.minutes ?? 60), 1439);
        const top = (startMin / 60) * HOUR;
        const height = Math.max(HOUR / 4 - 2, ((t.minutes ?? 60) / 60) * HOUR - 2);
        const end = hhmm(endMin);
        const short = height < 36;
        const overdue = !t.done && (key < nowKey || (key === nowKey && endMin < nowMin));
        return `<div class="cal-event${(t as Row).ev?.color ? " apple" : ""}${t.done ? " done" : ""}${overdue ? " overdue" : ""}${t.urgent ? " urgent" : ""}${short ? " short" : ""}" data-task="${tasks.indexOf(t)}"
          style="${(t as Row).ev ? `--ev:${(t as Row).ev!.color};` : ""}top:${top}px;height:${height}px;left:${box.left}px;width:${box.width}px;z-index:${1 + toMin(t.time!) + lane.level / 10}${lane.level ? ";box-shadow:inset 3px 0 0 var(--coral),0 1px 3px rgba(0,0,0,.25)" : ""}"
          title="${esc(t.title)}&#10;${t.time} – ${end}">
          <span>${esc(t.title)}</span><small>${t.time}${short ? "" : "–" + end}</small><i class="cal-resize"></i></div>`;
      }).join("");
      const now = key === today ? `<div class="cal-now" style="top:${((new Date().getHours() * 60 + new Date().getMinutes()) / 60) * HOUR}px"></div>` : "";
      return `<div class="cal-col${key === today ? " today" : ""}" data-day="${key}">${events}${now}</div>`;
    }).join("");
    const heads = list.map((d) => `<div class="cal-day${iso(d) === today ? " today" : ""}">
      <small>${d.toLocaleDateString("ru", { weekday: "short" })}</small><b>${d.getDate()}</b></div>`).join("");
    const allday = list.map((d) => `<div class="cal-allday-col">${tasks.filter((t) => t.date === iso(d) && !t.time)
      .map((t) => `<div class="cal-chip${t.done ? " done" : ""}" data-task="${tasks.indexOf(t)}"${(t as Row).ev ? ` style="--ev:${(t as Row).ev!.color}"` : ""} title="${esc(t.title)}">${esc(t.title)}</div>`).join("")}</div>`).join("");
    const hours = Array.from({ length: 24 }, (_, h) => `<div class="cal-hour" style="top:${h * HOUR}px"><small>${h}:00</small></div>`).join("");
    return `
      <div class="cal-heads" style="--n:${list.length}"><div></div>${heads}</div>
      <div class="cal-allday" style="--n:${list.length}"><small>весь день</small>${allday}</div>
      <div class="cal-scroll"><div class="cal-grid" style="--n:${list.length};height:${24 * HOUR}px">${hours}<div class="cal-cols">${cols}</div></div></div>`;
  }

  function monthHTML(): string {
    const first = new Date(view.anchor.getFullYear(), view.anchor.getMonth(), 1);
    const start = startOfWeek(first);
    const today = iso(new Date());
    const cells = Array.from({ length: 42 }, (_, i) => {
      const d = addDays(start, i);
      const key = iso(d);
      const list = tasks.filter((t) => t.date === key).sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""));
      const shown = list.slice(0, list.length > 3 ? 2 : 3);
      return `<button class="cal-cell${d.getMonth() !== first.getMonth() ? " out" : ""}${key === today ? " today" : ""}" data-open-day="${key}">
        <b>${d.getDate()}</b>${shown.map((t) => `<span class="${t.done ? "done" : ""}">${esc(t.title)}</span>`).join("")}
        ${list.length > 3 ? `<em>ещё ${list.length - 2}</em>` : ""}</button>`;
    }).join("");
    const names = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"].map((n) => `<small>${n}</small>`).join("");
    return `<div class="cal-month"><div class="cal-month-names">${names}</div><div class="cal-month-grid">${cells}</div></div>`;
  }

  /** Окно видимых дней в мс — для событий EventKit. */
  function range(): [number, number] {
    if (view.mode === "month") {
      const s = startOfWeek(new Date(view.anchor.getFullYear(), view.anchor.getMonth(), 1));
      return [s.getTime(), addDays(s, 42).getTime()];
    }
    const d = days();
    return [d[0].getTime(), addDays(d[d.length - 1], 1).getTime()];
  }

  async function load() {
    const real = await host.tasks();
    apple = await invoke<AppleState>("cal_state").catch(() => null);
    if (apple?.supported && apple.access === "full") {
      await syncApple(real);
      calendars = await invoke<AppleCalendar[]>("cal_calendars").catch(() => []);
      const links = await invoke<Record<string, string>>("cal_links").catch(() => ({} as Record<string, string>));
      const byEvent = new Map(Object.entries(links).map(([k, id]) => [id, k]));
      const [a, b] = range();
      const off = hidden();
      const events = (await invoke<AppleEvent[]>("cal_events", { start: a, end: b }).catch(() => [] as AppleEvent[])).filter((e) => !off.has(e.calendar));
      tasks = events.map((ev) => {
        const key = byEvent.get(ev.id);
        const task = key ? real.find((t) => taskKey(t) === key) : undefined;
        const d = new Date(ev.start);
        return {
          ...(task ?? { note: "", line: -1, raw: "", urgent: false }), done: false, ev, linked: !!task, title: ev.title,
          date: iso(d), time: ev.all_day ? null : hhmm(d.getHours() * 60 + d.getMinutes()),
          minutes: ev.all_day ? null : Math.max(15, Math.round((ev.end - ev.start) / 60000)),
        } as Row;
      });
    } else tasks = apple?.supported ? [] : real;
  }

  /** Перенос или растяжка: событие задачи — через строку в заметке, обычное — в самом календаре. */
  async function setWhen(t: Row, day: string | null, time: string | null, minutes: number | null) {
    if (t.ev && !t.linked) {
      const start = new Date(`${day}T${time ?? "00:00"}`).getTime();
      await invoke("cal_move", { id: t.ev.id, start, end: time ? start + (minutes ?? 60) * 60000 : start }).catch(() => {});
    } else await host.backend.setDue(t, day, time, minutes);
  }

  function renderSidebar() {
    if (!apple?.supported) {
      const dated = tasks.filter((t) => !!t.date).length;
      sidebar.innerHTML = `
        <button class="row selected" style="padding-left:8px">${icon("calendar")}<span>все календари</span><small class="count">${dated}</small></button>
        <button class="row" style="padding-left:8px">${icon("task")}<span>задачи из заметок</span><small class="count">${dated}</small></button>`;
      return;
    }
    const off = hidden(), tasksCal = pref("tasksCalendar") ?? calendars.find((c) => c.main)?.id;
    sidebar.innerHTML = calendars.map((c) => `<button class="row cal-list${off.has(c.id) ? " off" : ""}" data-calendar="${esc(c.id)}" style="--ev:${c.color}">
      <i class="cal-check"></i><span>${esc(c.title)}</span>${c.id === tasksCal ? `<small class="count">задачи</small>` : `<small class="cal-here" data-tasks-here="${esc(c.id)}">задачи сюда</small>`}</button>`).join("")
      + (adding ? `<input class="cal-new-name" placeholder="название" spellcheck="false">`
        : `<button class="row quiet-row" data-cal="new-calendar">${icon("plus")}<span>новый календарь</span></button>`);
    const input = sidebar.querySelector<HTMLInputElement>(".cal-new-name");
    if (input) {
      input.focus();
      const done = async (save: boolean) => {
        if (!adding) return;
        adding = false;
        if (save && input.value.trim()) await invoke("cal_create_calendar", { title: input.value.trim() }).catch(() => {});
        await render(true);
      };
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") void done(true); if (e.key === "Escape") void done(false); });
      input.addEventListener("blur", () => void done(true), { once: true });
    }
  }

  sidebar.oncontextmenu = (event) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-calendar]");
    const calendar = calendars.find(c => c.id === row?.dataset.calendar);
    if (!row || !calendar) return;
    event.preventDefault();
    const run = async (command: string, args: Record<string, string>) => {
      try { await invoke(command, args); await render(true); }
      catch (error) { row.title = String(error); }
    };
    const items: MenuItem[] = [{ label: "переименовать", run: () => {
      const label = row.querySelector("span")!;
      const input = document.createElement("input"); input.className = "cal-new-name"; input.value = calendar.title;
      label.replaceWith(input); input.focus(); input.select();
      let done = false;
      const finish = async (save: boolean) => { if (done) return; done = true;
        if (save && input.value.trim()) await run("cal_rename_calendar", { id: calendar.id, title: input.value.trim() });
        else await render(true);
      };
      input.onclick = e => e.stopPropagation(); input.onblur = () => void finish(true);
      input.onkeydown = e => { if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); void finish(e.key === "Enter"); } };
    } }, { label: "цвет", run: () => showMenu(event.clientX, event.clientY,
      [["коралловый", "#e54d33"], ["зелёный", "#34c759"], ["синий", "#007aff"], ["фиолетовый", "#af52de"]].map(([label, color]) => ({label, run: () => void run("cal_set_color", {id: calendar.id, color})}))) }];
    if (!calendar.main) items.push({ label: "удалить календарь", danger: true, run: () => void (async () => {
      const { ask } = await import("@tauri-apps/plugin-dialog");
      if (await ask(calendar.title, {title: "Удалить календарь со всеми событиями?", kind: "warning"})) await run("cal_remove_calendar", {id: calendar.id});
    })() });
    showMenu(event.clientX, event.clientY, items);
  };

  let shownPlace = "";
  async function render(keepScroll = false) {
    await load();
    const scroll = root.querySelector<HTMLElement>(".cal-scroll")?.scrollTop;
    const sub = !apple?.supported ? "задачи с датой из заметок" : apple.access === "full" ? "синхронизировано с apple calendar" : "нет доступа к календарю";
    const body = apple?.supported && apple.access !== "full"
      ? `<button class="cal-grant" data-cal="grant">дать доступ</button>`
      : view.mode === "month" ? monthHTML() : gridHTML();
    // Неделя, день, месяц и листание — мягким размытием, как разделы (.id(…).transition(.blurReplace) на маке).
    const place = `${view.mode}-${view.anchor.toDateString()}`;
    const oldBody = root.querySelector<HTMLElement>(".cal-body");
    const out = oldBody && place !== shownPlace ? leaving(oldBody) : null;
    shownPlace = place;
    const was = root.querySelector<HTMLElement>(".cal-mode.on");
    const from = was ? [was.offsetLeft, was.offsetWidth] : null;
    root.innerHTML = `<div class="cal">
      <header class="cal-head"><h1>${title()}</h1><p>${sub}</p>${controls()}</header>
      <div class="cal-body">${body}</div></div>`;
    renderSidebar();
    // Плашка режима едет от старого к новому: кнопки перерисованы, а она — нет.
    const on = root.querySelector<HTMLElement>(".cal-mode.on"), pill = root.querySelector<HTMLElement>(".cal-mode-pill");
    if (on && pill) {
      const put = (x: number, w: number) => { pill.style.transform = `translateX(${x}px)`; pill.style.width = `${w}px`; };
      if (from) { put(from[0], from[1]); void pill.offsetWidth; }
      put(on.offsetLeft, on.offsetWidth);
    }
    const sc = root.querySelector<HTMLElement>(".cal-scroll");
    if (sc) sc.scrollTop = keepScroll && scroll !== undefined ? scroll : 8 * HOUR - 14;
    if (out) { out(root.querySelector<HTMLElement>(".cal")!); blurIn(root.querySelector<HTMLElement>(".cal-body")!); }
  }

  // Новая задача: поле прямо у выбранного времени, Enter — во «Входящие.md».
  function draft(day: string, minutes: number | null, x: number, y: number) {
    root.querySelector(".cal-draft")?.remove();
    const box = document.createElement("div");
    box.className = "cal-draft";
    box.innerHTML = `<small>${new Date(day + "T00:00").toLocaleDateString("ru", { day: "numeric", month: "long" })}${minutes === null ? "" : ", " + hhmm(minutes) + "–" + hhmm(Math.min(minutes + 60, 1439))}</small>
      <input placeholder="новая задача" spellcheck="false">`;
    const r = root.getBoundingClientRect();
    box.style.left = `${Math.min(x - r.left, r.width - 260)}px`;
    box.style.top = `${Math.min(y - r.top, r.height - 90)}px`;
    root.append(box);
    const input = box.querySelector("input")!;
    input.focus();
    let done = false;
    const finish = async (save: boolean) => {
      if (done) return;
      done = true;
      box.remove();
      if (save && input.value.trim()) {
        await host.backend.appendTask(INBOX, input.value, day, minutes === null ? null : hhmm(minutes), minutes === null ? null : 60);
        await render(true);
      }
    };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") void finish(true); if (e.key === "Escape") void finish(false); });
    input.addEventListener("blur", () => void finish(true));
  }

  // Карточка события (EventCard на маке): название правится прямо тут, «открыть заметку», «удалить».
  function card(task: Row, x: number, y: number) {
    const plain = !!task.ev && !task.linked;
    root.querySelector(".cal-draft")?.remove();
    const box = document.createElement("div");
    box.className = "cal-draft";
    const when = `${new Date(task.date + "T12:00").toLocaleDateString("ru", { day: "numeric", month: "long" })}${task.time ? `, ${task.time}–${hhmm(Math.min(toMin(task.time) + (task.minutes ?? 60), 1439))}` : plain ? ", весь день" : ""}`;
    box.innerHTML = `<input value="${esc(task.title)}" spellcheck="false"><small>${when}${plain ? "" : " · " + esc(task.note.replace(/\.md$/, ""))}</small>
      <div class="cal-card-actions">${plain ? "" : `<button class="pill" data-card="open">открыть заметку</button>`}<button class="pill danger" data-card="delete">удалить</button></div>`;
    const r = root.getBoundingClientRect();
    box.style.left = `${Math.min(x - r.left, r.width - 260)}px`;
    box.style.top = `${Math.min(y - r.top, r.height - 140)}px`;
    root.append(box);
    const input = box.querySelector("input")!;
    input.addEventListener("keydown", async (k) => {
      if (k.key === "Enter" && input.value.trim() && input.value.trim() !== task.title) {
        if (plain) await invoke("cal_rename", { id: task.ev!.id, title: input.value.trim() }).catch(() => {});
        else await host.backend.setTitle(task, input.value).catch(() => {});
        await render(true);
      }
      if (k.key === "Escape") box.remove();
    });
    box.addEventListener("click", async (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>("[data-card]")?.dataset.card;
      if (act === "open") await host.openNote(task.note);
      if (act === "delete") {
        if (plain) await invoke("cal_remove", { id: task.ev!.id }).catch(() => {});
        else await host.backend.deleteTask(task).catch(() => {});
        await render(true);
      }
    });
    setTimeout(() => addEventListener("pointerdown", function close(ev) {
      if (!box.contains(ev.target as Node)) { box.remove(); removeEventListener("pointerdown", close, true); }
    }, true), 0);
  }

  root.addEventListener("click", async (e) => {
    const el = e.target as HTMLElement;
    const b = el.closest<HTMLElement>("button");
    if (b?.dataset.cal === "prev") { shift(-1); return render(); }
    if (b?.dataset.cal === "next") { shift(1); return render(); }
    if (b?.dataset.cal === "today") { view.anchor = new Date(); return render(); }
    if (b?.dataset.mode) { view.mode = b.dataset.mode as Mode; return render(); }
    if (b?.dataset.openDay) { view.anchor = new Date(b.dataset.openDay + "T12:00"); view.mode = "day"; return render(); }
    if (b?.dataset.cal === "grant") { await invoke("cal_request").catch(() => {}); return render(); }
    if (b?.dataset.cal === "ics") {
      const saved = await host.backend.exportIcs();
      if (saved) { b.textContent = "сохранено"; setTimeout(() => (b.textContent = ".ics"), 1600); }
      return;
    }
    if (b?.dataset.cal === "new") {
      const day = view.mode === "day" ? iso(view.anchor) : iso(new Date());
      const hour = Math.min(Math.max(new Date().getHours() + 1, 9), 16);
      const r = b.getBoundingClientRect();
      return draft(day, hour * 60, r.left - 220, r.bottom + 8);
    }
  });

  // Нажали на событие: отпустили на месте — открыть заметку, потащили — новое время и день.
  root.addEventListener("pointerdown", (down) => {
    if (down.button !== 0) return;
    const el = down.target as HTMLElement;
    const event = el.closest<HTMLElement>(".cal-event, .cal-chip");
    const col = el.closest<HTMLElement>(".cal-col");
    if (!event) {
      if (!col) return;
      // Пусто — новая задача на этот час (шаг полчаса).
      const r = col.getBoundingClientRect();
      const minutes = Math.min(Math.floor(((down.clientY - r.top) / HOUR) * 2) * 30, 23 * 60);
      draft(col.dataset.day!, minutes, down.clientX, down.clientY);
      down.preventDefault();
      return;
    }
    const task = tasks[Number(event.dataset.task)];
    if (!task) return;
    const timed = event.classList.contains("cal-event");
    const pointerId = down.pointerId;
    // Нижний край — растянуть: меняется только длительность, шаг 15 минут (как на маке).
    if (timed && el.classList.contains("cal-resize")) {
      down.preventDefault();
      const top = event.getBoundingClientRect().top;
      let minutes = task.minutes ?? 60;
      const grow = (e: PointerEvent) => {
        if (e.pointerId !== pointerId || !event.isConnected) return;
        const next = Math.max(15, Math.round(((e.clientY - top) / HOUR) * 4) * 15);
        if (next === minutes) return;
        minutes = next;
        event.style.height = `${(minutes / 60) * HOUR - 2}px`;
        event.querySelector("small")!.textContent = `${task.time}–${hhmm(Math.min(toMin(task.time!) + minutes, 1439))}`;
      };
      const cleanup = () => {
        removeEventListener("pointermove", grow); removeEventListener("pointerup", stop);
        removeEventListener("pointercancel", abort); removeEventListener("blur", abort);
      };
      const abort = (e: Event) => {
        if (e instanceof PointerEvent && e.pointerId !== pointerId) return;
        cleanup();
        if (root.isConnected) void render(true);
      };
      const stop = async (e: PointerEvent) => {
        if (e.pointerId !== pointerId) return;
        cleanup();
        if (!event.isConnected) return;
        if (minutes !== (task.minutes ?? 60)) await setWhen(task, task.date, task.time, minutes).catch(() => {});
        if (root.isConnected) await render(true);
      };
      addEventListener("pointermove", grow); addEventListener("pointerup", stop);
      addEventListener("pointercancel", abort); addEventListener("blur", abort);
      return;
    }
    down.preventDefault();
    const start = { x: down.clientX, y: down.clientY };
    // Где схватили событие — один раз, до сдвига: дальше его рамка уже едет вместе с мышью.
    const grab = timed ? down.clientY - event.getBoundingClientRect().top : 0;
    let moved = false;
    let target: { day: string; minutes: number | null } | null = null;
    const applyMove = (e: PointerEvent) => {
      if (!moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4) return;
      if (!event.isConnected || !root.isConnected) { target = null; return; }
      if (!moved) { moved = true; event.classList.add("moving"); }
      // The moving event still belongs to its original column in the DOM.
      // Ignore it and its descendants when resolving the destination underneath it.
      const hit = document.elementsFromPoint(e.clientX, e.clientY).find(node => !event.contains(node));
      const over = hit?.closest<HTMLElement>(".cal-col, .cal-allday-col");
      const cols = [...root.querySelectorAll<HTMLElement>(".cal-col")];
      const alls = [...root.querySelectorAll<HTMLElement>(".cal-allday-col")];
      if (!over || !root.contains(over)) { target = null; return; }
      const index = over.classList.contains("cal-col") ? cols.indexOf(over) : alls.indexOf(over);
      const day = cols[index]?.dataset.day;
      if (!day) { target = null; return; }
      if (over.classList.contains("cal-allday-col")) {
        if (target?.day === day && target.minutes === null) return;
        target = { day, minutes: null };
        event.style.transform = "";
        return;
      }
      const r = over.getBoundingClientRect();
      const minutes = Math.max(0, Math.min(Math.round(((e.clientY - grab - r.top) / HOUR) * 4) * 15, 24 * 60 - (task.minutes ?? 60)));
      if (target?.day === day && target.minutes === minutes) return;
      target = { day, minutes };
      if (timed) {
        const home = event.parentElement!.getBoundingClientRect();
        event.style.transform = `translate(${r.left - home.left}px, ${(minutes / 60) * HOUR - (toMin(task.time!) / 60) * HOUR}px)`;
        event.querySelector("small")!.textContent = hhmm(minutes);
      }
    };
    let frame = 0;
    let latest: PointerEvent | null = null;
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      latest = e;
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (latest) applyMove(latest); latest = null; });
    };
    const cleanup = () => {
      cancelAnimationFrame(frame);
      latest = null;
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", cancel);
      removeEventListener("blur", cancel);
    };
    const cancel = (e: Event) => {
      if (e instanceof PointerEvent && e.pointerId !== pointerId) return;
      cleanup();
      if (moved && root.isConnected) void render(true);
    };
    const up = async (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      if (latest || moved) applyMove(e);
      cleanup();
      if (!event.isConnected || !root.isConnected) return;
      if (!moved) { card(task, start.x, start.y); return; }
      if (!target) return render(true);
      const time = target.minutes === null ? null : hhmm(target.minutes);
      if (target.day !== task.date || time !== task.time) {
        try {
          await setWhen(task, target.day, time, time ? task.minutes : null);
        } catch { /* заметку поменяли снаружи — просто перечитаем */ }
      }
      await render(true);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", cancel);
    addEventListener("blur", cancel);
  });

  // Календари слева: клик — показать или скрыть (только вид), «задачи сюда», «новый календарь».
  sidebar.onclick = (e) => {
    if (!root.isConnected) return;
    const el = e.target as HTMLElement;
    const here = el.closest<HTMLElement>("[data-tasks-here]");
    if (here) { pref("tasksCalendar", here.dataset.tasksHere!); void render(true); return; }
    const row = el.closest<HTMLElement>("[data-calendar]");
    if (row) {
      const off = hidden(), id = row.dataset.calendar!;
      if (!off.delete(id)) off.add(id);
      pref("hiddenCalendars", JSON.stringify([...off]));
      void render(true);
      return;
    }
    if (el.closest("[data-cal='new-calendar']")) { adding = true; renderSidebar(); }
  };
  root.tabIndex = -1;
  root.addEventListener("keydown", (e) => {
    if (isEditableTarget(e.target)) return;
    if (e.key === "ArrowLeft") { shift(-1); void render(); }
    if (e.key === "ArrowRight") { shift(1); void render(); }
    if (matchShortcut(e, { key: "t", mod: true, shift: false })) { e.preventDefault(); view.anchor = new Date(); void render(); }
  });

  void render();
  root.focus({ preventScroll: true });
}
