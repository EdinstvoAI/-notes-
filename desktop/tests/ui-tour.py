#!/usr/bin/env python3
"""
Сквозной UI-тур Notes Multi для macOS и Windows (issue #45):
проходит приложение от первого входа (онбординга) и по каждому разделу,
сохраняет PNG-скриншоты всех состояний и (по --record) видео всего прогона.

Запуск:
  python3 desktop/tests/ui-tour.py --os macos --theme light --out build/tour-macos --record
  python3 desktop/tests/ui-tour.py --os windows --theme light --out build/tour-windows --record
"""

import argparse
import os
import shutil
import socket
import subprocess
import sys
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

DESKTOP_DIR = Path(__file__).resolve().parent.parent

UA_BY_OS = {
    "macos": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"
    ),
    "windows": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0"
    ),
}


def pick_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wait_for_port(port: int, timeout: float = 20.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.5):
                return
        except OSError:
            time.sleep(0.15)
    raise RuntimeError(f"Vite preview server did not open port {port} in {timeout}s")


def start_preview(port: int) -> subprocess.Popen:
    npx = "npx.cmd" if sys.platform == "win32" else "npx"
    proc = subprocess.Popen(
        [npx, "vite", "preview", "--host", "127.0.0.1", "--port", str(port), "--strictPort"],
        cwd=str(DESKTOP_DIR),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    wait_for_port(port)
    return proc


def launch_browser(p, channel: str | None):
    if channel:
        return p.chromium.launch(headless=True, channel=channel)
    # Пробуем встроенный Chromium Playwright; если его нет — системный Chrome или Edge.
    for ch in (None, "chrome", "msedge"):
        try:
            if ch is None:
                return p.chromium.launch(headless=True)
            return p.chromium.launch(headless=True, channel=ch)
        except Exception:
            continue
    raise RuntimeError("No Chromium/Chrome/Edge browser available for Playwright")


def run_tour(args: argparse.Namespace) -> int:
    out_dir = Path(args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    video_dir = out_dir / "video-raw"
    if args.record:
        video_dir.mkdir(parents=True, exist_ok=True)

    server = None
    url_base = args.url
    if not url_base:
        port = pick_free_port()
        server = start_preview(port)
        url_base = f"http://127.0.0.1:{port}"

    errors: list[str] = []
    shots: list[str] = []

    try:
        with sync_playwright() as p:
            browser = launch_browser(p, args.channel)

            def make_context(width: int, height: int):
                ctx_kwargs = {
                    "viewport": {"width": width, "height": height},
                    "device_scale_factor": 2,
                    "color_scheme": args.theme,
                    "locale": args.locale,
                    "user_agent": UA_BY_OS[args.os],
                }
                if args.record:
                    ctx_kwargs["record_video_dir"] = str(video_dir)
                    ctx_kwargs["record_video_size"] = {"width": width, "height": height}
                ctx = browser.new_context(**ctx_kwargs)
                page = ctx.new_page()
                page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
                page.on(
                    "console",
                    lambda msg: errors.append(f"console.error: {msg.text}")
                    if msg.type == "error"
                    else None,
                )
                return ctx, page

            def snap(page, name: str, settle_ms: int = 500):
                page.wait_for_timeout(settle_ms)
                path = out_dir / f"{name}.png"
                page.screenshot(path=str(path))
                shots.append(name)
                print(f"  [shot] {name}.png")

            onb_video = None
            if not args.skip_onboarding:
                # --- ЧАСТЬ 1: Онбординг 560x440 ---
                ctx_onb, page = make_context(560, 440)
                page.goto(f"{url_base}/?theme={args.theme}&onboarding=1", wait_until="domcontentloaded")
                page.wait_for_timeout(1200)
                snap(page, "01-onboarding-loading", settle_ms=0)
                page.wait_for_selector('.unlock-sheet[data-step="welcome"]', timeout=10000)
                snap(page, "02-onboarding-welcome", settle_ms=1100)

                page.click('[data-go="pick"]')
                page.wait_for_selector('.unlock-sheet[data-step="git"]', timeout=5000)
                snap(page, "03-onboarding-git", settle_ms=800)

                page.click('[data-go="git"]')
                page.wait_for_selector('.unlock-sheet[data-step="github"]', timeout=5000)
                snap(page, "04-onboarding-github", settle_ms=800)

                page.click('[data-go="login"]')
                page.wait_for_selector('.unlock-sheet[data-step="code"]', timeout=5000)
                snap(page, "05-onboarding-code", settle_ms=600)

                page.wait_for_selector('.unlock-sheet[data-step="githubDone"]', timeout=8000)
                snap(page, "06-onboarding-github-done", settle_ms=800)

                page.click('[data-go="models"]')
                page.wait_for_selector('.unlock-sheet[data-step="models"]', timeout=5000)
                snap(page, "07-onboarding-models", settle_ms=800)

                page.click('[data-go="permissions"]')
                page.wait_for_selector('.unlock-sheet[data-step="permissions"]', timeout=5000)
                snap(page, "08-onboarding-permissions", settle_ms=800)

                page.click('[data-go="password"]')
                page.wait_for_selector('.unlock-sheet[data-step="password"]', timeout=5000)
                snap(page, "09-onboarding-password", settle_ms=800)

                page.click('[data-go="finish"]')
                page.wait_for_selector(".onboarding-finale.shown", timeout=5000)
                snap(page, "10-onboarding-finale", settle_ms=900)

                onb_video = page.video.path() if args.record and page.video else None
                ctx_onb.close()

            # --- ЧАСТЬ 2: Главное окно 1200x760 по всем разделам ---
            ctx_app, page = make_context(1200, 760)
            page.goto(f"{url_base}/?theme={args.theme}", wait_until="domcontentloaded")
            page.wait_for_selector("#app.arrived", timeout=10000)
            snap(page, "11-notes-overview", settle_ms=900)

            # Раскрыть папку и открыть заметку
            folder_row = page.locator('.sidebar [data-folder="проекты"]')
            if folder_row.count():
                folder_row.first.click()
                page.wait_for_timeout(450)
            note_row = page.locator('.sidebar [data-note="проекты/план приложения.md"]')
            if note_row.count():
                note_row.first.click()
            else:
                page.locator(".sidebar [data-note]").first.click()
            page.wait_for_selector(".note-title", timeout=5000)
            snap(page, "12-notes-editor", settle_ms=700)

            # Поиск поверх (⌘K / Ctrl+K)
            page.click(".topbar .search")
            page.wait_for_selector(".search-overlay.shown", timeout=5000)
            page.fill(".search-field input", "план")
            snap(page, "13-notes-search", settle_ms=450)
            page.keyboard.press("Escape")
            page.wait_for_timeout(400)

            # Задачи
            page.click('[data-section="tasks"]')
            page.wait_for_selector(".tasks", timeout=5000)
            snap(page, "14-tasks", settle_ms=700)

            # Календарь: неделя / день / месяц
            page.click('[data-section="calendar"]')
            page.wait_for_selector(".cal-root", timeout=5000)
            snap(page, "15-calendar-week", settle_ms=700)

            day_btn = page.locator('.cal-mode[data-mode="day"]')
            if day_btn.count():
                day_btn.click()
                snap(page, "16-calendar-day", settle_ms=500)
            month_btn = page.locator('.cal-mode[data-mode="month"]')
            if month_btn.count():
                month_btn.click()
                snap(page, "17-calendar-month", settle_ms=500)

            # Видео
            page.click('[data-section="video"]')
            page.wait_for_selector(".video, .placeholder", timeout=5000)
            snap(page, "18-video", settle_ms=700)

            # Доски (beta)
            page.click('[data-section="boards"]')
            page.wait_for_selector(".board-root", timeout=5000)
            snap(page, "18b-boards", settle_ms=700)

            # Презентации (beta)
            page.click('[data-section="slides"]')
            page.wait_for_selector(".slides-root", timeout=5000)
            snap(page, "18c-slides", settle_ms=700)

            md_btn = page.locator('[data-smode="edit"]')
            if md_btn.count():
                md_btn.click()
                page.wait_for_selector(".slide-editor", timeout=5000)
                snap(page, "18d-slides-markdown", settle_ms=500)

            # Виджеты (#55)
            page.click('[data-section="widgets"]')
            page.wait_for_selector(".widgets-root", timeout=5000)
            snap(page, "18e-widgets", settle_ms=700)

            # Пароли (сейф)
            page.click('[data-section="safe"]')
            page.wait_for_timeout(600)
            snap(page, "19-safe", settle_ms=400)

            # Синхронизация
            page.click('[data-section="sync"]')
            page.wait_for_timeout(600)
            snap(page, "20-sync", settle_ms=400)

            # MCP
            page.click('[data-section="mcp"]')
            page.wait_for_timeout(600)
            snap(page, "21-mcp", settle_ms=400)

            # Настройки: страницы
            page.click('[data-section="settings"]')
            page.wait_for_selector(".settings", timeout=5000)
            snap(page, "22-settings-general", settle_ms=700)

            for idx, page_id in enumerate(("sync", "dictation", "lock", "calendar"), start=23):
                btn = page.locator(f'.sidebar [data-page="{page_id}"]')
                if btn.count():
                    btn.click()
                    snap(page, f"{idx}-settings-{page_id}", settle_ms=600)

            # Узкое окно 870x760: проверяем сжатие шапки и вёрстку заметок
            page.set_viewport_size({"width": 870, "height": 760})
            page.click('[data-section="notes"]')
            snap(page, "27-narrow-870", settle_ms=800)

            app_video = page.video.path() if args.record and page.video else None
            ctx_app.close()
            browser.close()

            if args.record:
                ffmpeg = shutil.which("ffmpeg")
                for label, raw_path in (("onboarding", onb_video), ("app", app_video)):
                    if not raw_path or not Path(raw_path).exists():
                        continue
                    dst_webm = out_dir / f"tour-{args.os}-{label}.webm"
                    shutil.copy2(raw_path, dst_webm)
                    if ffmpeg:
                        dst_mp4 = out_dir / f"tour-{args.os}-{label}.mp4"
                        subprocess.run(
                            [ffmpeg, "-y", "-i", str(dst_webm), "-c:v", "libx264", "-pix_fmt", "yuv420p", str(dst_mp4)],
                            stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL,
                            check=False,
                        )
                shutil.rmtree(video_dir, ignore_errors=True)
    finally:
        if server is not None:
            server.terminate()
            try:
                server.wait(timeout=5)
            except subprocess.TimeoutExpired:
                server.kill()

    print(f"\nTour ({args.os}, {args.theme}): {len(shots)} screenshots saved to {out_dir}")
    if errors:
        print("Errors detected during tour:")
        for e in errors:
            print("  -", e)
        return 1
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Notes Multi UI tour for macOS and Windows")
    parser.add_argument("--os", choices=("macos", "windows"), default="macos")
    parser.add_argument("--theme", choices=("light", "dark"), default="light")
    parser.add_argument("--locale", default="ru-RU", help="Browser locale (default: ru-RU)")
    parser.add_argument("--out", required=True, help="Output directory for PNG screenshots and videos")
    parser.add_argument("--url", default="", help="Existing app URL instead of starting vite preview")
    parser.add_argument("--channel", default=os.environ.get("PLAYWRIGHT_CHANNEL") or None)
    parser.add_argument("--record", action="store_true", help="Record WebM/MP4 videos of onboarding and app tour")
    parser.add_argument("--skip-onboarding", action="store_true", help="Capture only the main window sections")
    return run_tour(parser.parse_args())


if __name__ == "__main__":
    raise SystemExit(main())
