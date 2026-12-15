import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

const tauriConf = JSON.parse(readFileSync(new URL("./src-tauri/tauri.conf.json", import.meta.url), "utf8"));
const appVersion: string = tauriConf.version ?? "2.0.0-rc.1";

// Порт и настройки — как ждёт Tauri (tauri.conf.json → build.devUrl).
export default defineConfig({
  clearScreen: false,
  define: { __APP_VERSION__: JSON.stringify(appVersion) },
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/target/**"] } },
  build: { target: "es2022", outDir: "dist", rollupOptions: { input: { main: "index.html", orb: "orb.html", tray: "tray.html" } } },
});
