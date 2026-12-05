/**
 * illsuion gpt — Mandatory Force-Update Gate (v2.4)
 * -------------------------------------------------
 * Checks db/version.json on GitHub on startup, resume, network-online & periodically.
 * When the installed APK's versionCode is older than `min_required_version_code`
 * (or `force_update === true && versionCode < latest_version_code`), locks the ENTIRE
 * app behind an uncloseable "Срочное обновление" overlay with ONLY an "Обновить" button.
 *
 * Security & offline-persistence invariants:
 *   - Caches detected mandatory update in localStorage so turning off Wi-Fi cannot bypass it
 *   - Automatically clears the cached lock as soon as the new APK (higher versionCode) runs
 *   - Validates APK download URL against strict GitHub repo HTTPS allowlist
 *   - Works natively with MainActivity's DownloadListener (Intent.ACTION_VIEW) inside APK
 *     and direct download link in desktop browser preview
 */
(function (root) {
  "use strict";

  const STORAGE_KEY = "illsuion_pending_update_v1";
  const DEFAULT_VERSION_PATH = "db/version.json";
  const ALLOWED_PREFIX_RAW = "https://raw.githubusercontent.com/tndndnp-sudo/arenaaiai/";
  const ALLOWED_PREFIX_GH = "https://github.com/tndndnp-sudo/arenaaiai/";

  let overlayEl = null;
  let locked = false;
  let activeInfo = null;
  let periodicTimer = null;
  let initialized = false;
  let lastCheckAt = 0;

  function lsGet(k, fb) {
    try {
      const r = localStorage.getItem(k);
      return r ? JSON.parse(r) : fb;
    } catch (_) {
      return fb;
    }
  }
  function lsSet(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch (_) {}
  }
  function lsDel(k) {
    try {
      localStorage.removeItem(k);
    } catch (_) {}
  }

  function escHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function isSafeApkUrl(url) {
    const s = String(url || "").trim();
    return (
      (s.startsWith(ALLOWED_PREFIX_RAW) || s.startsWith(ALLOWED_PREFIX_GH)) &&
      /\.apk(?:\?[^#\s]*)?$/i.test(s)
    );
  }

  function isBrowserHttp() {
    try {
      return typeof location !== "undefined" && (location.protocol === "http:" || location.protocol === "https:");
    } catch (_) {
      return false;
    }
  }

  function formatBytes(b) {
    const n = Number(b) || 0;
    if (!n) return "";
    return `${(n / (1024 * 1024)).toFixed(2)} МБ`;
  }

  function needsForceUpdate(manifest, currentCode) {
    if (!manifest || typeof manifest !== "object") return false;
    const cur = Number(currentCode) || 0;
    const latest = Number(manifest.latest_version_code) || 0;
    const minReq = Number(manifest.min_required_version_code) || 0;
    if (minReq > cur) return true;
    if (manifest.force_update === true && latest > cur) return true;
    return false;
  }

  function resolveApkUrl(manifest, appCfg) {
    const isAdmin = Boolean(appCfg && appCfg.isAdmin);
    const repo = (appCfg && appCfg.defaultRepo) || "tndndnp-sudo/arenaaiai";
    const branch = (appCfg && appCfg.defaultBranch) || "arena/18f50696-arenaaiai";
    const fallback = `https://raw.githubusercontent.com/${repo}/${branch}/${isAdmin ? "illsuion-gpt-admin.apk" : "illsuion-gpt.apk"}`;
    const cand = isAdmin ? manifest.admin_apk_url : manifest.user_apk_url;
    return isSafeApkUrl(cand) ? cand : fallback;
  }

  function triggerApkDownload(apkUrl, isAdmin) {
    const fileName = isAdmin ? "illsuion-gpt-admin.apk" : "illsuion-gpt.apk";
    if (isBrowserHttp()) {
      // In local HTTP preview, download directly from preview endpoint or fallback URL
      const a = document.createElement("a");
      a.href = apkUrl;
      a.download = fileName;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }
    // Inside Android WebView APK: navigating to application/octet-stream .apk invokes
    // MainActivity.onDownloadStart() which fires Intent(ACTION_VIEW, Uri.parse(url))
    // without leaving file:///android_asset/index.html!
    const bustUrl = apkUrl + (apkUrl.includes("?") ? "&" : "?") + "dl=" + Date.now();
    try {
      window.location.href = bustUrl;
    } catch (_) {
      const a = document.createElement("a");
      a.href = bustUrl;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  }

  function copyFallback(str) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(str).catch(() => {});
        return;
      }
      const ta = document.createElement("textarea");
      ta.value = str;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    } catch (_) {}
  }

  function showLockScreen(manifest, ctx) {
    activeInfo = manifest;
    locked = true;

    // Immediately pause background learner / abort active streams
    if (ctx && typeof ctx.onForceLocked === "function") {
      try { ctx.onForceLocked(manifest); } catch (_) {}
    }
    try {
      window.dispatchEvent(new CustomEvent("illsuion:lockchange", { detail: { locked: true, reason: "update" } }));
    } catch (_) {}

    if (typeof document === "undefined") return;

    const appCfg = (ctx && ctx.appConfig) || {};
    const isAdmin = Boolean(appCfg.isAdmin);
    const curVer = String(appCfg.version || "?");
    const curCode = Number(appCfg.versionCode) || 0;
    const newVer = String(manifest.latest_version_name || "новая") + (isAdmin ? "-admin" : "");
    const newCode = Number(manifest.latest_version_code) || 0;
    const apkUrl = resolveApkUrl(manifest, appCfg);
    const apkSize = formatBytes(isAdmin ? manifest.admin_apk_size : manifest.user_apk_size);
    const title = String(manifest.title || "Срочное обновление");
    const changelog = String(manifest.changelog || "Вышла новая обязательная версия illsuion gpt. Для продолжения работы установите обновление.");

    // Hide underlying app shell completely so screen readers / Tab / clicks cannot interact with it
    const shell = document.querySelector(".app") || document.querySelector(".app-shell");
    if (shell) {
      shell.classList.add("update-locked");
      shell.setAttribute("aria-hidden", "true");
      shell.style.pointerEvents = "none";
      shell.style.filter = "blur(8px)";
      shell.style.userSelect = "none";
    }

    if (!overlayEl) {
      overlayEl = document.createElement("div");
      overlayEl.id = "forceUpdateOverlay";
      overlayEl.className = "force-update-overlay";
      overlayEl.setAttribute("role", "alertdialog");
      overlayEl.setAttribute("aria-modal", "true");
      overlayEl.setAttribute("aria-labelledby", "fuTitle");
      document.body.appendChild(overlayEl);
    }

    overlayEl.innerHTML =
      `<div class="force-update-card">` +
      `<div class="force-update-badge">ОБЯЗАТЕЛЬНО</div>` +
      `<div class="force-update-icon" aria-hidden="true">` +
      `<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">` +
      `<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>` +
      `<polyline points="7 10 12 15 17 10"/>` +
      `<line x1="12" y1="15" x2="12" y2="3"/></svg>` +
      `</div>` +
      `<h1 id="fuTitle">${escHtml(title)}</h1>` +
      `<div class="force-update-vers">` +
      `<span class="fu-ver-old">v${escHtml(curVer)} (${curCode})</span>` +
      `<span class="fu-arrow">→</span>` +
      `<span class="fu-ver-new">v${escHtml(newVer)} (${newCode})</span>` +
      `</div>` +
      `<p class="force-update-note">${escHtml(changelog)}</p>` +
      `<button type="button" id="btnForceUpdateNow" class="force-update-btn">` +
      `⬇ Обновить${apkSize ? ` · ${escHtml(apkSize)}` : ""}` +
      `</button>` +
      `<div id="fuStatus" class="force-update-status">Все ваши чаты, знания и настройки сохранятся после установки поверх текущей версии.</div>` +
      `<button type="button" id="btnForceCopyUrl" class="force-update-copy">Скопировать прямую ссылку на APK</button>` +
      `</div>`;

    overlayEl.classList.add("open");

    const btnNow = document.getElementById("btnForceUpdateNow");
    const statusEl = document.getElementById("fuStatus");
    if (btnNow) {
      btnNow.addEventListener("click", () => {
        if (statusEl) {
          statusEl.textContent = "Запускаю загрузку новой версии APK… После скачивания откройте файл и нажмите «Обновить».";
          statusEl.classList.add("active");
        }
        const bc = document.getElementById("btnForceCopyUrl");
        if (bc) bc.classList.add("visible");
        triggerApkDownload(apkUrl, isAdmin);
      });
    }
    const btnCopy = document.getElementById("btnForceCopyUrl");
    if (btnCopy) {
      btnCopy.addEventListener("click", () => {
        copyFallback(apkUrl);
        if (statusEl) {
          statusEl.textContent = "Ссылка скопирована — откройте её в браузере, чтобы скачать и установить APK.";
          statusEl.classList.add("active");
        }
      });
    }

    // Swallow Escape so modal can NEVER be dismissed
    if (!overlayEl.dataset.guardBound) {
      overlayEl.dataset.guardBound = "1";
      document.addEventListener(
        "keydown",
        (ev) => {
          if (locked && (ev.key === "Escape" || ev.key === "Tab")) {
            ev.preventDefault();
            ev.stopPropagation();
          }
        },
        true
      );
    }
  }

  async function fetchRemoteManifest(appCfg) {
    const repo = (appCfg && appCfg.defaultRepo) || "tndndnp-sudo/arenaaiai";
    const branch = (appCfg && appCfg.defaultBranch) || "arena/18f50696-arenaaiai";
    const vpath = (appCfg && appCfg.versionPath) || DEFAULT_VERSION_PATH;
    const bust = Date.now();

    const candidates = [
      `https://raw.githubusercontent.com/${repo}/${branch}/${vpath}?t=${bust}`,
    ];
    if (isBrowserHttp()) {
      candidates.unshift(`${vpath}?t=${bust}`);
    }

    for (const url of candidates) {
      try {
        const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 8000) : null;
        const resp = await fetch(url, {
          method: "GET",
          cache: "no-store",
          credentials: "omit",
          headers: { Accept: "application/json" },
          signal: ctrl ? ctrl.signal : undefined,
        });
        if (timer) clearTimeout(timer);
        if (!resp.ok) continue;
        const data = await resp.json();
        if (data && typeof data === "object" && Number(data.latest_version_code) > 0) {
          return { ok: true, manifest: data, source: url };
        }
      } catch (_) {}
    }

    // Fallback via GitHub Contents API (bypasses any raw CDN lag!)
    try {
      const apiUrl = `https://api.github.com/repos/${repo}/contents/${vpath}?ref=${encodeURIComponent(branch)}`;
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 8000) : null;
      const resp = await fetch(apiUrl, {
        method: "GET",
        cache: "no-store",
        credentials: "omit",
        headers: { Accept: "application/vnd.github.raw+json" },
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (timer) clearTimeout(timer);
      if (resp.ok) {
        const data = await resp.json();
        if (data && typeof data === "object" && Number(data.latest_version_code) > 0) {
          return { ok: true, manifest: data, source: apiUrl };
        }
      }
    } catch (_) {}

    return { ok: false };
  }

  async function checkNow(ctx, opts) {
    const appCfg = (ctx && ctx.appConfig) || {};
    const curCode = Number(appCfg.versionCode) || 0;
    const force = Boolean(opts && opts.force);

    // 1. Check cached mandatory lock FIRST (prevents offline bypass!)
    const cached = lsGet(STORAGE_KEY, null);
    if (cached) {
      if (needsForceUpdate(cached, curCode)) {
        showLockScreen(cached, ctx);
      } else {
        // User has installed the new APK — clear lock automatically!
        lsDel(STORAGE_KEY);
      }
    }

    // 2. Fetch fresh db/version.json if online & not throttled
    const now = Date.now();
    if (!force && now - lastCheckAt < 30000) {
      return { ok: true, locked, manifest: activeInfo };
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return { ok: false, locked, offline: true };
    }
    lastCheckAt = now;

    const res = await fetchRemoteManifest(appCfg);
    if (!res.ok || !res.manifest) {
      return { ok: false, locked };
    }

    if (needsForceUpdate(res.manifest, curCode)) {
      lsSet(STORAGE_KEY, res.manifest);
      showLockScreen(res.manifest, ctx);
      return { ok: true, locked: true, manifest: res.manifest };
    }

    lsDel(STORAGE_KEY);
    return { ok: true, locked: false, manifest: res.manifest };
  }

  function init(ctx) {
    if (initialized) return;
    initialized = true;
    const appCfg = (ctx && ctx.appConfig) || {};
    const curCode = Number(appCfg.versionCode) || 0;

    // Preview testing hook: ?test_update=1 demonstrates the mandatory screen safely without writing cache
    try {
      if (isBrowserHttp() && typeof location !== "undefined" && /[?&]test_update=1\b/.test(location.search)) {
        showLockScreen(
          {
            schema: 1,
            latest_version_code: curCode + 1,
            latest_version_name: "9.9.9",
            min_required_version_code: curCode + 1,
            force_update: true,
            title: "Срочное обновление illsuion gpt",
            changelog: "Демонстрация обязательного экрана обновления (?test_update=1). Закрыть этот экран невозможно — доступна только кнопка «Обновить сейчас».",
            user_apk_url: `https://raw.githubusercontent.com/${appCfg.defaultRepo}/${appCfg.defaultBranch}/illsuion-gpt.apk`,
            admin_apk_url: `https://raw.githubusercontent.com/${appCfg.defaultRepo}/${appCfg.defaultBranch}/illsuion-gpt-admin.apk`,
          },
          ctx
        );
        return;
      }
    } catch (_) {}

    // Immediate synchronous check against cached lock (zero flash!)
    const cached = lsGet(STORAGE_KEY, null);
    if (cached && needsForceUpdate(cached, curCode)) {
      showLockScreen(cached, ctx);
    } else if (cached) {
      lsDel(STORAGE_KEY);
    }

    // Immediate async check against GitHub db/version.json (always checks even if user toggled "Сеть" off? Only if browser has internet!)
    setTimeout(() => { checkNow(ctx, { force: true }).catch(() => {}); }, 250);

    // Re-check every 5 minutes and whenever app returns to foreground / comes online
    periodicTimer = setInterval(() => { checkNow(ctx, { force: false }).catch(() => {}); }, 5 * 60 * 1000);
    if (typeof document !== "undefined" && document.addEventListener) {
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) checkNow(ctx, { force: false }).catch(() => {});
      });
    }
    if (typeof window !== "undefined" && window.addEventListener) {
      window.addEventListener("online", () => {
        checkNow(ctx, { force: true }).catch(() => {});
      });
    }
  }

  root.IllsuionUpdater = {
    init,
    checkNow,
    needsForceUpdate,
    resolveApkUrl,
    isSafeApkUrl,
    isLocked: () => locked,
    getActiveManifest: () => activeInfo,
    showLockScreen,
  };
})(typeof window !== "undefined" ? window : globalThis);
