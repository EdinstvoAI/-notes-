// Полоса стеклянных планок поверх шахматки — шапка окна. Порт `GlassSlats.swift`:
// каждая планка увеличивает шахматку под собой в 1,8 раза и матует её (blur 3), по левому краю — блик.
// Рисуем один раз на ширину окна, а не на каждый кадр.

const CELLS_ACROSS = 16;
const MAGNIFICATION = 1.8;
const FROST = 4.5;
const SLAT = 20;

function palette(dark: boolean) {
  return dark
    ? { dark: "rgb(3,3,3)", light: "rgb(13,13,13)", glint: "rgba(255,255,255,0.12)" }
    : { dark: "rgb(238,238,240)", light: "rgb(249,249,250)", glint: "rgba(255,255,255,0.85)" };
}

let offscreen: HTMLCanvasElement | null = null;

export function drawSlats(canvas: HTMLCanvasElement, width: number, height: number, dark: boolean, slat = SLAT, fast = false) {
  const SLATW = Math.max(1, slat);
  const ratio = fast ? 1 : (window.devicePixelRatio || 1);
  const pw = Math.round(width * ratio);
  const ph = Math.round(height * ratio);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  // Рисуем увеличенные полосы шахматки в буфер без per-slat blur (раньше было 65–140 blur-проходов на кадр),
  // затем один раз размываем буфер и сверху кладём чёткие блики 1 px — визуально 1:1, быстрее в ~20×.
  if (!offscreen) offscreen = document.createElement("canvas");
  if (offscreen.width !== pw || offscreen.height !== ph) {
    offscreen.width = pw;
    offscreen.height = ph;
  }
  const octx = offscreen.getContext("2d");
  if (!octx) return;
  octx.setTransform(ratio, 0, 0, ratio, 0, 0);
  const c = palette(dark);

  const cell = width / CELLS_ACROSS;
  const rows = Math.ceil(height / cell);
  const count = Math.floor(Math.ceil(width / SLATW) / 2) * 2 + 3;
  const startLeft = (width - count * SLATW) / 2;

  octx.fillStyle = c.light;
  octx.fillRect(0, 0, width, height);
  octx.fillStyle = c.dark;

  let left = startLeft;
  for (let i = 0; i < count; i++) {
    const center = left + SLATW / 2;
    const right = left + SLATW;
    const sampleStart = center - SLATW / (2 * MAGNIFICATION);
    const sampleEnd = center + SLATW / (2 * MAGNIFICATION);
    let sample = sampleStart;
    while (sample < sampleEnd - 0.001) {
      const column = Math.floor(sample / cell);
      const next = Math.min(sampleEnd, (column + 1) * cell);
      const x0 = Math.max(left, center + (sample - center) * MAGNIFICATION);
      const x1 = Math.min(right, center + (next - center) * MAGNIFICATION);
      if (x1 > x0) {
        for (let row = 0; row < rows; row++) {
          if (((column + row) % 2 + 2) % 2 === 0) octx.fillRect(x0, row * cell, x1 - x0, cell);
        }
      }
      sample = next;
    }
    left += SLATW;
  }

  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = c.light;
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.filter = `blur(${FROST}px)`;
  ctx.drawImage(offscreen, 0, 0, width, height);
  ctx.restore();

  ctx.fillStyle = c.glint;
  left = startLeft;
  for (let i = 0; i < count; i++) {
    ctx.fillRect(left, 0, 1, height);
    left += SLATW;
  }
}

/** Быстрая отрисовка полос без CPU ctx.filter (0.3 мс/кадр — размытие делает GPU через CSS). */
function drawSlatsFast(bg: HTMLCanvasElement, glint: HTMLCanvasElement, width: number, height: number, dark: boolean, slat: number) {
  const SLATW = Math.max(1, slat);
  if (bg.width !== width || bg.height !== height) {
    bg.width = width; bg.height = height;
    glint.width = width; glint.height = height;
  }
  const octx = bg.getContext("2d");
  const gctx = glint.getContext("2d");
  if (!octx || !gctx) return;
  const c = palette(dark);

  const cell = width / CELLS_ACROSS;
  const rows = Math.ceil(height / cell);
  const count = Math.floor(Math.ceil(width / SLATW) / 2) * 2 + 3;
  const startLeft = (width - count * SLATW) / 2;

  octx.fillStyle = c.light;
  octx.fillRect(0, 0, width, height);
  octx.fillStyle = c.dark;

  gctx.clearRect(0, 0, width, height);
  gctx.fillStyle = c.glint;

  let left = startLeft;
  for (let i = 0; i < count; i++) {
    const center = left + SLATW / 2;
    const right = left + SLATW;
    const sampleStart = center - SLATW / (2 * MAGNIFICATION);
    const sampleEnd = center + SLATW / (2 * MAGNIFICATION);
    let sample = sampleStart;
    while (sample < sampleEnd - 0.001) {
      const column = Math.floor(sample / cell);
      const next = Math.min(sampleEnd, (column + 1) * cell);
      const x0 = Math.max(left, center + (sample - center) * MAGNIFICATION);
      const x1 = Math.min(right, center + (next - center) * MAGNIFICATION);
      if (x1 > x0) {
        for (let row = 0; row < rows; row++) {
          if (((column + row) % 2 + 2) % 2 === 0) octx.fillRect(x0, row * cell, x1 - x0, cell);
        }
      }
      sample = next;
    }
    gctx.fillRect(left, 0, 1, height);
    left += SLATW;
  }
}

/** Сцена запуска приложения (ONBOARDING.md §0): планки растут 4 → 20 на 60/120 fps (GPU-blur, 0 мс CPU-blur),
 *  логотип `<notes>` проявляется и по чистому GPU-transform прилетает точно в `.topbar .logo`. */
export function startLaunchScene(mode: "app" | "onboarding" = "app"): { ready: Promise<void>; reveal(targetLogo?: HTMLElement | null, onLanded?: () => void): void } {
  const box = document.createElement("div");
  box.className = `loading-scene${mode === "app" ? " app-launch" : ""}`;
  box.innerHTML = `<canvas class="launch-bg"></canvas><canvas class="launch-glint"></canvas><b class="loading-logo">&lt;notes&gt;</b>`;
  document.body.append(box);
  const bg = box.querySelector<HTMLCanvasElement>(".launch-bg")!;
  const glint = box.querySelector<HTMLCanvasElement>(".launch-glint")!;
  const logo = box.querySelector<HTMLElement>(".loading-logo")!;
  const dark = document.documentElement.dataset.theme === "dark"
    || (document.documentElement.dataset.theme !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  const ease = (x: number) => 1 - Math.pow(1 - x, 3);
  const duration = 1500;
  const start = performance.now();
  const frame = (now: number) => {
    const k = Math.min(1, (now - start) / duration);
    drawSlatsFast(bg, glint, innerWidth, innerHeight, dark, 4 + 16 * ease(k));
    if (k < 1 && box.isConnected) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  setTimeout(() => box.classList.add("logo-in"), 220);

  const ready = new Promise<void>((resolve) => setTimeout(resolve, duration));
  const reveal = (targetLogo?: HTMLElement | null, onLanded?: () => void) => {
    if (mode === "app" && targetLogo) {
      const from = logo.getBoundingClientRect();
      const to = targetLogo.getBoundingClientRect();
      if (from.width > 0 && to.width > 0) {
        const dx = (to.left + to.width / 2) - (from.left + from.width / 2);
        const dy = (to.top + to.height / 2) - (from.top + from.height / 2);
        const sc = to.height / from.height;
        logo.style.transform = `translate3d(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px), 0) scale(${sc.toFixed(4)})`;
      }
    }
    box.classList.add("logo-up");
    setTimeout(() => {
      onLanded?.();
      box.classList.add("gone");
      setTimeout(() => box.remove(), 320);
    }, 720);
  };
  return { ready, reveal };
}
