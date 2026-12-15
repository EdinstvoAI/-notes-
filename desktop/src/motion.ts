// Смена страницы внутри раздела (настройки, mcp → скиллы, вид в паролях) — проявлением из размытия
// на macOS (как .blurReplace) и чистым GPU-композитным opacity+transform на Windows 10/11 (#69),
// чтобы избежать рывков и артефактов DirectComposition в WebView2 при анимировании filter: blur().

function isWindowsOrReduced(): boolean {
  if (typeof document === "undefined") return false;
  if (document.body?.classList.contains("tauri-windows")) return true;
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function blurIn(el: HTMLElement) {
  el.classList.remove("blur-in");
  void el.offsetWidth;
  el.classList.add("blur-in");
  el.addEventListener("animationend", () => el.classList.remove("blur-in"), { once: true });
}

// Вторая половина .blurReplace: копия старого уходит, пока новое проявляется. Снять копию надо
// до замены, поставить — после: `const out = leaving(el); …замена…; out(родитель)`.
export function leaving(el: HTMLElement) {
  const ghost = el.cloneNode(true) as HTMLElement;
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  // Canvas pixels are not cloned by cloneNode. Preserve the outgoing material.
  const sourceCanvases = el.querySelectorAll("canvas");
  ghost.querySelectorAll("canvas").forEach((canvas, index) => {
    const source = sourceCanvases[index];
    if (!source) return;
    try { canvas.getContext("2d")?.drawImage(source, 0, 0); } catch { /* unavailable surface */ }
  });
  const box = { left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight };
  const scrolled = [el, ...el.querySelectorAll<HTMLElement>("*")].map((n, i) => [i, n.scrollTop] as const).filter(([, y]) => y > 0);
  return (parent: HTMLElement) => {
    // Прерывание быстрых переключений: убираем незавершённые призраки, чтобы слои не наслаивались (#69).
    parent.querySelectorAll(":scope > .blur-out").forEach((old) => old.remove());
    ghost.removeAttribute("id");
    ghost.classList.remove("blur-in");
    ghost.classList.add("blur-out");
    Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, bottom: "auto" });
    parent.append(ghost);
    const all = [ghost, ...ghost.querySelectorAll<HTMLElement>("*")];
    for (const [i, y] of scrolled) all[i].scrollTop = y;
    let removed = false;
    const cleanup = () => { if (!removed) { removed = true; ghost.remove(); } };
    ghost.addEventListener("animationend", cleanup, { once: true });
    setTimeout(cleanup, isWindowsOrReduced() ? 220 : 460);
  };
}
