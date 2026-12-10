(() => {
  const root = document.documentElement;
  const themeBtn = document.getElementById("theme-toggle");
  const overlay = document.getElementById("search-overlay");
  const input = document.getElementById("search-input");
  const results = document.getElementById("search-results");
  const navLinks = [...document.querySelectorAll(".nav-link")];
  const chapters = [...document.querySelectorAll("section.chapter, .hero")];

  // Тема: светлая / тёмная с запоминанием.
  function syncThemeLabel() {
    const dark = root.dataset.theme === "dark";
    if (themeBtn) themeBtn.textContent = dark ? "светлая" : "тёмная";
  }
  syncThemeLabel();
  themeBtn?.addEventListener("click", () => {
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    localStorage.setItem("notes-docs-theme", next);
    syncThemeLabel();
  });

  // Подсветка активного раздела при прокрутке.
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const id = e.target.id;
      navLinks.forEach((a) => a.classList.toggle("active", a.getAttribute("href") === `#${id}`));
    }
  }, { rootMargin: "-20% 0px -65% 0px" });
  chapters.forEach((c) => io.observe(c));

  // Индекс клиентского поиска по всем разделам.
  const index = chapters.map((el) => ({
    id: el.id,
    title: (el.querySelector("h1, h2")?.textContent || "").trim(),
    text: (el.textContent || "").replace(/\s+/g, " ").trim(),
  }));

  let sel = 0;
  function renderHits(q) {
    const words = q.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const hits = words.length
      ? index.filter((item) => words.every((w) => item.text.toLowerCase().includes(w)))
      : index;
    sel = 0;
    results.innerHTML = hits.length
      ? hits.map((h, i) => `<button class="search-hit${i === 0 ? " sel" : ""}" data-go="#${h.id}">
          <b>${h.title}</b>
          <small>${h.text.slice(0, 110)}…</small>
        </button>`).join("")
      : `<div class="search-hit"><small>ничего не нашлось</small></div>`;
  }

  function openSearch() {
    overlay.classList.add("open");
    input.value = "";
    renderHits("");
    requestAnimationFrame(() => input.focus());
  }
  function closeSearch() {
    overlay.classList.remove("open");
  }

  document.getElementById("open-search")?.addEventListener("click", openSearch);
  overlay.addEventListener("click", (e) => { if (e.target === overlay) closeSearch(); });
  input.addEventListener("input", () => renderHits(input.value));
  results.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-go]");
    if (!btn) return;
    closeSearch();
    location.hash = btn.dataset.go;
  });

  window.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      overlay.classList.contains("open") ? closeSearch() : openSearch();
      return;
    }
    if (!overlay.classList.contains("open")) return;
    if (e.key === "Escape") { closeSearch(); return; }
    const items = [...results.querySelectorAll(".search-hit[data-go]")];
    if (!items.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); sel = (sel + 1) % items.length; }
    else if (e.key === "ArrowUp") { e.preventDefault(); sel = (sel - 1 + items.length) % items.length; }
    else if (e.key === "Enter") { e.preventDefault(); items[sel]?.click(); return; }
    items.forEach((el, i) => el.classList.toggle("sel", i === sel));
  });

  // Интерактивный переключатель скриншотов в шапке лендинга.
  const shotImg = document.getElementById("showcase-img");
  const shotCap = document.getElementById("showcase-cap");
  document.querySelectorAll(".showcase-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".showcase-tab").forEach((b) => b.classList.toggle("active", b === btn));
      if (shotImg) shotImg.src = btn.dataset.shot;
      if (shotCap) shotCap.textContent = btn.dataset.cap;
    });
  });

  // Переключатель ОС (автоопределение macOS / Windows).
  const setOs = (os) => {
    document.querySelectorAll(".os-btn").forEach((b) => b.classList.toggle("active", b.dataset.os === os));
    document.querySelectorAll(".os-panel").forEach((p) => p.classList.toggle("active", p.dataset.osPanel === os));
  };
  document.querySelectorAll(".os-btn").forEach((btn) => btn.addEventListener("click", () => setOs(btn.dataset.os)));
  if (/Win/i.test(navigator.platform || navigator.userAgent)) setOs("win");

  // Интерактивные кнопки в мокапах macOS и Windows SmartScreen.
  const winMore = document.getElementById("win-more-btn");
  const winRun = document.getElementById("win-run-btn");
  winMore?.addEventListener("click", () => {
    if (winRun) winRun.hidden = false;
    winMore.textContent = "Приложение: notes_2.0.0-rc.1_x64-setup.exe · Издатель: Неизвестный издатель";
  });
  winRun?.addEventListener("click", () => {
    winRun.textContent = "Готово — установщик запущен ✓";
  });
  const macOpen = document.getElementById("mac-open-demo");
  macOpen?.addEventListener("click", () => {
    macOpen.textContent = "Открыто ✓";
  });

  // Копирование команды xattr.
  document.querySelectorAll(".copy-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await navigator.clipboard?.writeText(btn.dataset.copy || "").catch(() => {});
      const prev = btn.textContent;
      btn.textContent = "скопировано ✓";
      setTimeout(() => { btn.textContent = prev; }, 1400);
    });
  });
})();
