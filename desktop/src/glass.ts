// Единый материал для всех окон: движок и его CSS-резерв — из Edinstvo Glass.
// Поверхности живут отдельно от содержимого: innerHTML может заменять меню и разделы целиком.
import { attachGlass, type GlassOptions } from "@edinstvo/glass";

const selector = [
  ".topbar .group", ".crumb", ".search-panel", ".menu", ".cal-draft",
  ".unlock-sheet", ".pin-card", ".toast", ".board-card", ".hover-hint", ".tray",
  ".cal-modes", ".cal-today", ".new-task", ".outline-pill", ".board-dock-group", ".board-palette", ".board-comment-pop", ".slide-picker",
  ".board-zoom",
  ".side-quick-btn", ".tab.active", ".row.selected", ".icon-button:not(.board-zoom .icon-button)", ".slide-thumb.active", ".slide-thumb-add", ".slide-tpl-btn",
  ".pill:not(.primary-pill):not(.danger)",
].join(",");
const controlSelector = [
  ".crumb", ".cal-modes", ".cal-today", ".new-task", ".pill", ".outline-pill", ".side-quick-btn",
  ".tab.active", ".row.selected", ".icon-button", ".slide-thumb.active", ".slide-thumb-add", ".slide-tpl-btn",
  ".board-zoom", ".board-dock-group", ".board-palette", ".board-comment-pop", ".slide-picker",
].join(",");
type Surface = ReturnType<typeof attachGlass>;
const surfaces = new Map<HTMLElement, { surface: Surface; canvas: HTMLCanvasElement }>();
const still = { follow: 0, press: 0, jelly: 0, glow: 0, morph: 0, merge: 0 };
let pending = 0;
let started = false;
let motionFrame = 0;

// Фон листов (основной и первого входа/пинкода) — цвет страницы. Сам («auto») лист берёт элемент под своим
// центром, а там чужое: строка настроек рядом с листом — белое пятно (issue #17).
const pageColor = document.createElement("canvas");
pageColor.width = pageColor.height = 1;
function paintPageColor() {
  const context = pageColor.getContext("2d")!;
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = getComputedStyle(document.body).backgroundColor;
  context.fillRect(0, 0, 1, 1);
  return pageColor;
}

function options(host: HTMLElement): GlassOptions {
  // Шапка преломляет настоящие планки, лист — цвет страницы; всплывающие поверхности находят свой фон сами.
  const isHeader = host.matches(".topbar .group, .board-dock-group, .board-zoom");
  const isSheet = host.matches(".sidebar-sheet, .sheet, .unlock-sheet");
  const isControl = host.matches(".crumb, .cal-modes, .cal-today, .new-task, .pill, .outline-pill, .side-quick-btn, .tab.active, .row.selected, .icon-button, .slide-thumb.active, .slide-thumb-add, .slide-tpl-btn");
  const isPin = host.matches(".pin-card");
  const slats = host.closest(".topbar") ? document.querySelector<HTMLCanvasElement>("#app > .slats") : null;
  return {
    source: slats ?? (isSheet || isControl || isHeader ? paintPageColor() : "auto"),
    live: false,
    motion: still,
    material: isHeader
      ? { frost: 0.28, refraction: 0.35, depth: 5, rim: 0.48, bloom: 0.14, lift: 0.04, transparency: 0.76, tint: "auto" }
      : isControl
        ? { frost: 0.32, refraction: 0.32, depth: 5, rim: 0.55, bloom: 0.14, lift: 0.05, transparency: 0.72, tint: "auto" }
        : isSheet
          ? { frost: 0.5, refraction: 0.28, depth: 5, rim: 0.32, bloom: 0.08, lift: 0, transparency: 0.88, tint: "auto" }
          : { frost: 0.65, refraction: 0.3, depth: 6, rim: 0.35, bloom: 0.15, lift: 0.12, tint: isPin ? "#fff" : "auto", transparency: isPin ? 0.1 : 0.85 },
  };
}

// Пока идёт первый вход, приложение под ним закрыто непрозрачным слоем, но библиотека подмешивает стекло
// нижних поверхностей в верхние — ободы его листа светились полосами по краям листа шагов (issue #9).
const wanted = (host: HTMLElement) => host.matches(selector) && !host.closest(".blur-out") && !(host.closest("#app") && document.querySelector(".unlock.onboarding"));

function sync() {
  pending = 0;
  for (const [host, entry] of surfaces) {
    if (!host.isConnected || !host.contains(entry.canvas) || !wanted(host)) {
      entry.surface.destroy();
      host.classList.remove("notes-glass", "notes-glass-ctrl", "glass");
      delete host.dataset.engine;
      surfaces.delete(host);
    }
  }
  for (const host of document.querySelectorAll<HTMLElement>(selector)) {
    if (surfaces.has(host) || !wanted(host)) continue;
    host.classList.add("notes-glass", "glass");
    if (host.matches(controlSelector)) host.classList.add("notes-glass-ctrl");
    const surface = attachGlass(host, options(host));
    const canvas = host.querySelector<HTMLCanvasElement>(":scope > canvas")!;
    canvas.classList.add("notes-glass-canvas");
    // Отрицательный слой сохраняет текстовые узлы и абсолютные элементы поверх линзы.
    canvas.style.zIndex = "-1";
    surfaces.set(host, { surface, canvas });
  }
}

function schedule() { pending ||= requestAnimationFrame(sync); }

// CSS двигает контейнер, а библиотека не видит его transform через ResizeObserver.
// Пересчитываем линзы на кадрах только пока движется их контейнер.
function followMotion() {
  motionFrame = 0;
  if (document.getElementById("app")?.classList.contains("launch-rise")) return;
  const theming = document.documentElement.classList.contains("theming");
  const moving = theming || document.getAnimations().some(animation => {
    const effect = animation.effect;
    if (!(effect instanceof KeyframeEffect) || !(effect.target instanceof Element)) return false;
    const geometry = ["transform", "translate", "scale", "rotate", "width", "height", "left", "top"];
    if (!effect.getKeyframes().some(frame => geometry.some(key => key in frame))) return false;
    const target = effect.target;
    return [...surfaces.keys()].some(host => target === host || target.contains(host));
  });
  if (!moving) return;
  if (theming) paintPageColor();
  for (const { surface } of surfaces.values()) surface.invalidate();
  motionFrame = requestAnimationFrame(followMotion);
}
function startMotion() { motionFrame ||= requestAnimationFrame(followMotion); }

const GEOMETRY_PROPS = new Set(["transform", "translate", "scale", "rotate", "width", "height", "left", "top"]);
function onTransitionRun(e: TransitionEvent) {
  if (GEOMETRY_PROPS.has(e.propertyName)) startMotion();
}

export function startGlass() {
  if (started) return;
  started = true;
  new MutationObserver((records) => {
    // Сам движок меняет style/data-engine: их не наблюдаем, чтобы не запускать цикл кадров.
    if (records.some((r) => r.type === "childList" || r.attributeName === "class")) schedule();
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  new MutationObserver(() => refreshGlass()).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", refreshGlass);
  document.body.addEventListener("transitionrun", onTransitionRun);
  document.body.addEventListener("animationstart", startMotion);
  sync();
}

/** Планки рисуются по событию, поэтому постоянный цикл кадров библиотеке не нужен. */
export function refreshGlass() {
  for (const [host, { surface }] of surfaces) surface.set(options(host));
  schedule();
}
