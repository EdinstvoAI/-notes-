// Единый материал для всех окон: движок и его CSS-резерв — из Edinstvo Glass.
// Поверхности живут отдельно от содержимого: innerHTML может заменять меню и разделы целиком.
import { attachGlass, type GlassOptions } from "@edinstvo/glass";

// WebGL-преломление нужно только там, где под капсулой живой узор (`.topbar .group` над планками `.slats`).
// На ровном листе (1×1 сплошной цвет) WebGL-преломление математически даёт тот же цвет, но компиляция
// шейдеров и пересоздание контекстов при каждом переключении раздела/поиске давали фризы 120–366 мс.
const webglSelector = ".topbar .group";
const controlSelector = [
  ".crumb", ".cal-modes", ".cal-today", ".new-task", ".pill:not(.primary-pill):not(.danger)", ".outline-pill", ".side-quick-btn",
  ".tab.active", ".row.selected", ".icon-button:not(.board-zoom .icon-button)", ".slide-thumb.active", ".slide-thumb-add", ".slide-tpl-btn",
  ".board-zoom", ".board-dock-group", ".board-palette", ".board-comment-pop", ".slide-picker",
].join(",");
type Surface = ReturnType<typeof attachGlass>;
const surfaces = new Map<HTMLElement, { surface: Surface; canvas: HTMLCanvasElement }>();
const still = { follow: 0, press: 0, jelly: 0, glow: 0, morph: 0, merge: 0 };
let pending = 0;
let started = false;
let motionFrame = 0;

function options(host: HTMLElement): GlassOptions {
  const slats = host.closest(".topbar") ? document.querySelector<HTMLCanvasElement>("#app > .slats") : null;
  return {
    source: slats ?? "auto",
    live: false,
    motion: still,
    material: { frost: 0.28, refraction: 0.35, depth: 5, rim: 0.48, bloom: 0.14, lift: 0.04, transparency: 0.76, tint: "auto" },
  };
}

// Пока идёт первый вход, приложение под ним закрыто непрозрачным слоем.
const wanted = (host: HTMLElement) => host.matches(webglSelector) && !host.closest(".blur-out") && !(host.closest("#app") && document.querySelector(".unlock.onboarding"));

function sync() {
  pending = 0;
  for (const [host, entry] of surfaces) {
    if (!host.isConnected || !host.contains(entry.canvas) || !wanted(host)) {
      entry.surface.destroy();
      host.classList.remove("notes-glass", "glass");
      delete host.dataset.engine;
      surfaces.delete(host);
    }
  }
  for (const host of document.querySelectorAll<HTMLElement>(webglSelector)) {
    if (surfaces.has(host) || !wanted(host)) continue;
    host.classList.add("notes-glass", "glass");
    const surface = attachGlass(host, options(host));
    const canvas = host.querySelector<HTMLCanvasElement>(":scope > canvas")!;
    canvas.classList.add("notes-glass-canvas");
    canvas.style.zIndex = "-1";
    surfaces.set(host, { surface, canvas });
  }
  // Все стеклянные контролы на листе получают чистый GPU CSS-материал (0 мс на переключение, 60/120 fps).
  for (const el of document.querySelectorAll<HTMLElement>(controlSelector)) {
    if (!el.classList.contains("notes-glass-ctrl")) el.classList.add("notes-glass-ctrl");
  }
}

function schedule() { pending ||= requestAnimationFrame(sync); }

// CSS двигает контейнер, а библиотека не видит его transform через ResizeObserver.
// Пересчитываем линзы на кадрах только пока движется их контейнер.
function followMotion() {
  motionFrame = 0;
  if (document.getElementById("app")?.classList.contains("launch-rise")) return;
  const theming = document.documentElement.classList.contains("theming");
  if (theming) {
    for (const { surface } of surfaces.values()) surface.invalidate();
    motionFrame = requestAnimationFrame(followMotion);
    return;
  }
  const active: Surface[] = [];
  for (const animation of document.getAnimations()) {
    const effect = animation.effect;
    if (!(effect instanceof KeyframeEffect) || !(effect.target instanceof Element)) continue;
    const target = effect.target;
    if (target.matches(".search-panel, .menu")) continue;
    if (!effect.getKeyframes().some((frame) => [...GEOMETRY_PROPS].some((key) => key in frame))) continue;
    for (const [host, { surface }] of surfaces) {
      if (target === host || target.contains(host)) active.push(surface);
    }
  }
  if (!active.length) return;
  for (const surface of active) surface.invalidate();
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
