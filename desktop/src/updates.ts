// Проверка обновлений Notes через публичный GitHub Releases API без токена и backend-сервера (#77).

declare const __APP_VERSION__: string | undefined;

export const APP_VERSION: string = typeof __APP_VERSION__ === "string" && __APP_VERSION__ ? __APP_VERSION__ : "2.0.0-rc.1";

/** Централизованные ссылки проекта (открываются во внешнем браузере). */
export const APP_LINKS = {
  repo: "https://github.com/EdinstvoAI/-notes-",
  releases: "https://github.com/EdinstvoAI/-notes-/releases",
  latestApi: "https://api.github.com/repos/EdinstvoAI/-notes-/releases/latest",
  docs: "https://notes.makark.ru/docs/",
  site: "https://notes.makark.ru/",
  issues: "https://github.com/EdinstvoAI/-notes-/issues",
  changelog: "https://github.com/EdinstvoAI/-notes-/blob/Dev/Multi/CHANGELOG.md",
} as const;

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

export interface ReleaseAssetInfo {
  name: string;
  downloadUrl: string;
  sizeBytes: number;
}

export interface UpdateCheckResult {
  status: "available" | "up-to-date" | "error";
  currentVersion: string;
  latestVersion?: string;
  releaseUrl?: string;
  asset?: ReleaseAssetInfo;
  checkedAt: number;
}

const CACHE_KEY = "notes.updateCheck.v1";
const DISMISSED_KEY = "notes.updateDismissed.v1";
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 часов для защиты от rate-limits GitHub API.

/** Нормализует версию (убирает префикс v/V и build metadata) и разбирает SemVer. */
export function parseSemver(raw: string): ParsedSemver | null {
  const clean = raw.trim().replace(/^v/i, "").split("+")[0];
  const m = clean.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] ? m[4].split(".") : [],
  };
}

/**
 * Сравнивает две SemVer-версии: > 0 если a > b, < 0 если a < b, 0 если равны.
 * Стабильный релиз (без prerelease) всегда новее prerelease с тем же major.minor.patch.
 */
export function compareSemver(aRaw: string, bRaw: string): number {
  const a = parseSemver(aRaw);
  const b = parseSemver(bRaw);
  if (!a || !b) return 0;
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;
  const len = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < len; i++) {
    const ai = a.prerelease[i];
    const bi = b.prerelease[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    const aNum = /^\d+$/.test(ai);
    const bNum = /^\d+$/.test(bi);
    if (aNum && bNum) {
      const diff = Number(ai) - Number(bi);
      if (diff !== 0) return diff;
    } else if (aNum !== bNum) {
      return aNum ? -1 : 1;
    } else if (ai !== bi) {
      return ai < bi ? -1 : 1;
    }
  }
  return 0;
}

/** Разрешаем только официальные ссылки релизов репозитория EdinstvoAI/-notes- на github.com. */
export function isSafeGithubReleaseUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "github.com" && u.pathname.startsWith("/EdinstvoAI/-notes-/releases/");
  } catch {
    return false;
  }
}

/** Выбирает подходящий установщик (.dmg для macOS, -setup.exe/.exe для Windows) из assets релиза (#77). */
export function selectReleaseAsset(rawAssets: unknown, platform: "macos" | "windows"): ReleaseAssetInfo | undefined {
  if (!Array.isArray(rawAssets)) return undefined;
  const candidates = rawAssets
    .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === "object"))
    .map((a) => ({
      name: typeof a.name === "string" ? a.name : "",
      downloadUrl: typeof a.browser_download_url === "string" ? a.browser_download_url : "",
      sizeBytes: typeof a.size === "number" ? a.size : 0,
    }))
    .filter((a) => a.name && isSafeGithubReleaseUrl(a.downloadUrl));
  if (platform === "macos") {
    return candidates.find((a) => /\.dmg$/i.test(a.name));
  }
  return candidates.find((a) => /-setup\.exe$/i.test(a.name))
    ?? candidates.find((a) => /\.exe$/i.test(a.name))
    ?? candidates.find((a) => /\.msi$/i.test(a.name));
}

export function formatAssetSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} МБ`;
}

/** Разбирает ответ GET /repos/EdinstvoAI/-notes-/releases/latest без ложных срабатываний. */
export function parseReleaseResponse(
  currentVersion: string,
  data: unknown,
  now = Date.now(),
  platform?: "macos" | "windows",
): UpdateCheckResult {
  if (!data || typeof data !== "object") {
    return { status: "error", currentVersion, checkedAt: now };
  }
  const obj = data as Record<string, unknown>;
  if (obj.draft === true || obj.prerelease === true) {
    return { status: "up-to-date", currentVersion, checkedAt: now };
  }
  const tag = typeof obj.tag_name === "string" ? obj.tag_name.trim() : "";
  if (!tag || !parseSemver(tag)) {
    return { status: "error", currentVersion, checkedAt: now };
  }
  const latest = tag.replace(/^v/i, "");
  const rawUrl = typeof obj.html_url === "string" ? obj.html_url : "";
  const releaseUrl = isSafeGithubReleaseUrl(rawUrl) ? rawUrl : APP_LINKS.releases;
  const detectedPlatform = platform ?? (typeof navigator !== "undefined" && /Win/i.test(navigator.platform || navigator.userAgent || "") ? "windows" : "macos");
  const asset = selectReleaseAsset(obj.assets, detectedPlatform);
  if (compareSemver(latest, currentVersion) > 0) {
    return { status: "available", currentVersion, latestVersion: latest, releaseUrl, asset, checkedAt: now };
  }
  return { status: "up-to-date", currentVersion, latestVersion: latest, releaseUrl, asset, checkedAt: now };
}

export function isVersionDismissed(version: string): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === version;
  } catch {
    return false;
  }
}

export function dismissVersion(version: string): void {
  try {
    localStorage.setItem(DISMISSED_KEY, version);
  } catch { /* ignore */ }
}

export async function checkForUpdates(opts: { force?: boolean; currentVersion?: string } = {}): Promise<UpdateCheckResult> {
  const currentVersion = opts.currentVersion ?? APP_VERSION;
  const now = Date.now();
  if (!opts.force) {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const cached = JSON.parse(raw) as UpdateCheckResult;
        if (cached && cached.currentVersion === currentVersion && now - cached.checkedAt < CACHE_TTL_MS && cached.status !== "error") {
          return cached;
        }
      }
    } catch { /* ignore */ }
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(APP_LINKS.latestApi, {
      headers: { Accept: "application/vnd.github+json" },
      signal: controller.signal,
    });
    if (!res.ok) return { status: "error", currentVersion, checkedAt: now };
    const json = await res.json();
    const result = parseReleaseResponse(currentVersion, json, now);
    if (result.status !== "error") {
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(result)); } catch { /* ignore */ }
    }
    return result;
  } catch {
    return { status: "error", currentVersion, checkedAt: now };
  } finally {
    clearTimeout(timer);
  }
}
