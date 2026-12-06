import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
const out = "ui-evidence";
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const results = [];
try {
  for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: out, size: { width: 1440, height: 900 } }, locale: "ru-RU", timezoneId: "UTC" });
    try {
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date("2026-12-04T12:00:00Z"));
      await page.goto("http://127.0.0.1:1420/?section=calendar&theme=" + theme);
      const event = page.locator('.cal-col[data-day="2026-12-04"] .cal-event').filter({ hasText: "созвон с командой" });
      await event.waitFor({state:"visible"});
      await page.locator(".cal-scroll").evaluate(el => el.scrollTop = 8 * 44);
      await page.waitForTimeout(1000);
      const source = await event.boundingBox();
      const destination = await page.locator('.cal-col[data-day="2026-12-05"]').boundingBox();
      assert(source && destination);
      const x = destination.x + destination.width / 2;
      const y = source.y + Math.min(source.height / 2, 12);
      await page.mouse.move(source.x + source.width / 2, y);
      await page.mouse.down();
      await page.mouse.move(x, y, {steps: 12});
      const samples = [];
      for (let i=0; i<20; i++) {
        await page.mouse.move(x + (i % 2), y);
        const box = await event.boundingBox();
        samples.push(box?.x ?? null);
        await page.waitForTimeout(25);
      }
      await writeFile(out + "/calendar-" + theme + ".json", JSON.stringify(samples));
      assert(samples.every(v => v !== null && v >= destination.x - 1 && v < destination.x + destination.width), "card returned to source column");
      await page.screenshot({path:out + "/drag-" + theme + ".png"});
      await page.mouse.up();
      const saved = page.locator('.cal-col[data-day="2026-12-05"] .cal-event').filter({hasText:"созвон с командой"});
      await saved.waitFor({state:"visible"});
      await page.locator('[data-mode="day"]').click();
      await page.locator('[data-mode="week"]').click();
      await saved.waitFor({state:"visible"});
      await page.waitForTimeout(700);
      await page.screenshot({path:out + "/calendar-" + theme + ".png"});
      results.push({theme, calendar:"pass", samples});
    } finally { await context.close(); }
  }
  // Реальный выбор темы через меню настроек, без принудительного ?theme.
  const themeFailures = [];
  for (const recording of [true, false]) {
  const suffix = recording ? "" : "-no-video";
  const context = await browser.newContext({ viewport: { width: 1200, height: 760 }, colorScheme: "light", locale: "ru-RU", ...(recording ? {recordVideo: { dir: out, size: { width: 1200, height: 760 } }} : {}) });
  try {
    const page = await context.newPage();
    await page.goto("http://127.0.0.1:1420/?section=settings");
    const themeButton = page.locator('[data-menu="theme"]');
    await themeButton.waitFor({state:"visible"});
    const choose = async (label) => {
      await themeButton.click();
      await page.locator(".menu.shown").getByRole("menuitem", {name:label, exact:true}).click();
    };
    await choose("светлая");
    await page.waitForTimeout(700);
    for (const [label, target] of [["тёмная", 0], ["светлая", 255]]) {
      await themeButton.click();
      const item = page.locator(".menu.shown").getByRole("menuitem", {name:label, exact:true});
      await item.waitFor({state:"visible"});
      // Start on the actual selection event, not while Playwright opens the menu.
      await item.evaluate((el, expected) => {
        window.themeSamples = [];
        window.themeMeasurement = new Promise(resolve => {
          el.addEventListener("click", () => {
            const start = performance.now();
            let applied = null;
            const tick = t => {
              if (applied === null && document.documentElement.dataset.theme === expected) applied = t;
              window.themeSamples.push({t:t-start, color:getComputedStyle(document.body).backgroundColor, applied:applied !== null});
              if ((applied === null && t-start < 5000) || (applied !== null && t-applied < 1100)) requestAnimationFrame(tick);
              else resolve({samples:window.themeSamples, applyDelay:applied === null ? null : applied-start});
            };
            requestAnimationFrame(tick);
          }, {capture:true, once:true});
        });
      }, target === 0 ? "dark" : "light");
      await item.click();
      const {samples, applyDelay} = await page.evaluate(() => window.themeMeasurement);
      await writeFile(out + "/theme-timing-" + target + suffix + ".json", JSON.stringify({applyDelay,samples}));
      assert(applyDelay !== null, "theme was not applied within 5 seconds");
      await writeFile(out + "/theme-" + target + suffix + ".json", JSON.stringify(samples));
      const values = samples.map(s => { const m = /^rgba?\(\s*([0-9.]+)/.exec(s.color); assert(m, `unexpected color: ${s.color}`); return Number(m[1]); });
      const intermediate = new Set(values.filter(v => v > 0 && v < 255)).size;
      if (intermediate < 3) themeFailures.push(`${suffix || "video"} ${label}: missing intermediate theme colors (${intermediate})`);
      if (Math.abs(values.at(-1)-target) > 2) themeFailures.push(`${suffix || "video"} ${label}: wrong final theme color`);
      results.push({theme:label, recording, intermediate, applyDelay, frames:samples.length, maxFrameGap:Math.max(...samples.slice(1).map((s,i)=>s.t-samples[i].t))});
      await page.screenshot({path:out + "/theme-" + target + suffix + ".png"});
    }
    await choose("тёмная");
    await choose("светлая");
    await choose("тёмная");
    await page.waitForTimeout(750);
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
    await page.reload();
    await themeButton.waitFor({state:"visible"});
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  } catch (error) { themeFailures.push(`${suffix || "video"}: ${error.message}`); }
  finally { await context.close(); }
  }
  await writeFile(out + "/theme-failures.json", JSON.stringify(themeFailures, null, 2));
  assert.equal(themeFailures.length, 0, themeFailures.join("\n"));

} finally {
  await writeFile(out + "/results.json", JSON.stringify(results, null, 2));
  await browser.close();
}
