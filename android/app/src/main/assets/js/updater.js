/**
 * illsuion gpt — In-App Self-Updater (NO browser redirect!) (v2.6.0)
 * -----------------------------------------------------------------------------
 * Checks db/version.json on GitHub raw (with Contents API fallback) and applies
 * updates RIGHT INSIDE the APK with a live 0% -> 100% progress bar:
 *
 *   1. Instant In-App OTA Update (preferred — 0 browser redirects, ~1-3 sec!):
 *      Downloads db/ota_bundle_{user|admin}.json via fetch() + ReadableStream,
 *      verifies exact SHA-256 in pure JS (works even on file:// WebView without
 *      crypto.subtle), writes it to IndexedDB ("illsuion_ota_bundle_v1"), and
 *      reloads the WebView cleanly. ALL learned KB topics (2,200+), cloud KB,
 *      chats, and user memory remain 100% untouched!
 *
 *   2. Native In-App APK Installer (when native manifest/DEX upgrade is needed):
 *      Calls window.IllsuionNative.installApk(url, sha256) (Android PackageInstaller
 *      overlay right inside the app, no Chrome!).
 *
 *   3. Safe Fallback (only if running inside an older APK host lacking native
 *      PackageInstaller and OTA is incompatible): fetches/shows copyable link.
 */
(function (root) {
  "use strict";

  const STORAGE_KEY = "illsuion_pending_update_v1";
  const OTA_IDB_KEY = "illsuion_ota_bundle_v1";
  const DEFAULT_VERSION_PATH = "db/version.json";
  const RECHECK_MS = 10 * 60 * 1000;
  const ALLOWED_PREFIXES = [
    "https://raw.githubusercontent.com/tndndnp-sudo/arenaaiai/",
    "https://github.com/tndndnp-sudo/arenaaiai/",
  ];

  let locked = false;
  let activeInfo = null;
  let overlayEl = null;
  let lastCheckAt = 0;
  let initialized = false;
  let busyUpdating = false;

  // ---------- Pure-JS SHA-256 (works everywhere including file:// Android WebView) ----------
  const SHA_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  function sha256Bytes(bytes) {
    const len = bytes.length;
    const bitLenHi = Math.floor((len * 8) / 0x100000000);
    const bitLenLo = (len * 8) >>> 0;
    const paddedLen = ((len + 9 + 63) >> 6) << 6;
    const buf = new Uint8Array(paddedLen);
    buf.set(bytes);
    buf[len] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(paddedLen - 8, bitLenHi, false);
    dv.setUint32(paddedLen - 4, bitLenLo, false);

    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const w = new Uint32Array(64);

    for (let off = 0; off < paddedLen; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
        const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + SHA_K[i] + w[i]) >>> 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => x.toString(16).padStart(8, "0")).join("");
  }

  function lsGet(k, fb) {
    try {
      const r = localStorage.getItem(k);
      return r ? JSON.parse(r) : fb;
    } catch (_) {
      return fb;
    }
  }
  function lsSet(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {}
  }
  function lsDel(k) {
    try { localStorage.removeItem(k); } catch (_) {}
  }

  function escHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatBytes(n) {
    const v = Number(n) || 0;
    if (v <= 0) return "";
    if (v >= 1024 * 1024) return (v / (1024 * 1024)).toFixed(2) + " МБ";
    return Math.round(v / 1024) + " КБ";
  }

  function isBrowserHttp() {
    try {
      return typeof location !== "undefined" && (location.protocol === "http:" || location.protocol === "https:");
    } catch (_) {
      return false;
    }
  }

  function isAllowedUrl(url) {
    if (!url || typeof url !== "string") return false;
    if (isBrowserHttp() && (url.startsWith("/") || url.startsWith("db/"))) return true;
    return ALLOWED_PREFIXES.some((p) => url.startsWith(p));
  }

  function resolveApkUrl(manifest, appCfg) {
    const isAdmin = Boolean(appCfg && appCfg.isAdmin);
    const repo = (appCfg && appCfg.defaultRepo) || "tndndnp-sudo/arenaaiai";
    const branch = (appCfg && appCfg.defaultBranch) || "arena/18f50696-arenaaiai";
    const fallbackName = isAdmin ? "illsuion-gpt-admin.apk" : "illsuion-gpt.apk";
    const candidate = isAdmin ? manifest.admin_apk_url : manifest.user_apk_url;
    if (candidate && isAllowedUrl(candidate)) return candidate;
    return `https://raw.githubusercontent.com/${repo}/${branch}/${fallbackName}`;
  }

  function resolveOtaInfo(manifest, appCfg) {
    const isAdmin = Boolean(appCfg && appCfg.isAdmin);
    const url = isAdmin ? manifest.ota_admin_url : manifest.ota_user_url;
    const sha256 = isAdmin ? manifest.ota_admin_sha256 : manifest.ota_user_sha256;
    const size = Number(isAdmin ? manifest.ota_admin_size : manifest.ota_user_size) || 0;
    const minNative = Number(manifest.min_native_version_code) || 0;
    const nativeCode = Number(root.__ILLSUION_NATIVE_CODE__ || (appCfg && appCfg.nativeVersionCode) || (appCfg && appCfg.versionCode) || 0);
    const canOta = Boolean(url && isAllowedUrl(url) && sha256 && (minNative === 0 || nativeCode >= minNative));
    return { canOta, url: url || "", sha256: String(sha256 || "").toLowerCase(), size, minNative, nativeCode };
  }

  function needsForceUpdate(manifest, currentCode) {
    if (!manifest || typeof manifest !== "object") return false;
    const cur = Number(currentCode) || 0;
    const latest = Number(manifest.latest_version_code) || 0;
    const minReq = Number(manifest.min_required_version_code) || 0;
    const forced = Boolean(manifest.force_update);
    if (latest > cur && forced) return true;
    if (minReq > cur) return true;
    return false;
  }

  function hasAnyUpdate(manifest, currentCode) {
    if (!manifest || typeof manifest !== "object") return false;
    const cur = Number(currentCode) || 0;
    const latest = Number(manifest.latest_version_code) || 0;
    return latest > cur;
  }

  function copyFallback(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text);
        return;
      }
    } catch (_) {}
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    } catch (_) {}
  }

  async function saveOtaToIndexedDb(bundleObj) {
    if (root.IllsuionDB && typeof root.IllsuionDB.set === "function") {
      await root.IllsuionDB.openDb();
      const ok = await root.IllsuionDB.set(OTA_IDB_KEY, bundleObj);
      if (ok) return true;
    }
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") return reject(new Error("IndexedDB недоступна"));
      const req = indexedDB.open("illsuion_gpt_unlimited_v1", 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("kv", "readwrite");
        tx.objectStore("kv").put(bundleObj, OTA_IDB_KEY);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error || new Error("Ошибка записи IndexedDB"));
      };
      req.onerror = () => reject(req.error || new Error("Ошибка открытия IndexedDB"));
    });
  }

  async function fetchBytesWithProgress(url, expectedSize, onProgress) {
    const bustUrl = url + (url.includes("?") ? "&" : "?") + "t=" + Date.now();
    const resp = await fetch(bustUrl, { cache: "no-store" });
    if (!resp.ok) throw new Error("HTTP " + resp.status);
    const total = Number(resp.headers && resp.headers.get && resp.headers.get("content-length")) || expectedSize || 0;

    if (resp.body && typeof resp.body.getReader === "function") {
      const reader = resp.body.getReader();
      const chunks = [];
      let doneBytes = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value && value.length) {
          chunks.push(value);
          doneBytes += value.length;
          if (onProgress) onProgress(doneBytes, total);
        }
      }
      const merged = new Uint8Array(doneBytes);
      let off = 0;
      for (const ch of chunks) {
        merged.set(ch, off);
        off += ch.length;
      }
      return merged;
    }

    const ab = await resp.arrayBuffer();
    const u8 = new Uint8Array(ab);
    if (onProgress) onProgress(u8.length, u8.length);
    return u8;
  }

  /**
   * Perform full IN-APP OTA update directly inside the APK — zero browser redirects!
   */
  async function runInAppOtaUpdate(manifest, appCfg, ui) {
    const isAdmin = Boolean(appCfg && appCfg.isAdmin);
    const expectedEdition = isAdmin ? "admin" : "user";
    const ota = resolveOtaInfo(manifest, appCfg);
    if (!ota.canOta) throw new Error("OTA-пакет недоступен для этой версии");

    ui.setProgress(6, `Подключаюсь к серверу обновлений…`);
    let urlToFetch = ota.url;
    if (isBrowserHttp()) {
      const localName = isAdmin ? "db/ota_bundle_admin.json" : "db/ota_bundle_user.json";
      urlToFetch = localName;
    }

    const rawBytes = await fetchBytesWithProgress(urlToFetch, ota.size, (done, total) => {
      const pct = total > 0 ? Math.min(78, Math.max(8, Math.round((done / total) * 76))) : 45;
      const lbl = total > 0
        ? `Скачиваю прямо в приложение: ${formatBytes(done)} / ${formatBytes(total)} (${Math.round((done / total) * 100)}%)`
        : `Скачиваю прямо в приложение: ${formatBytes(done)}…`;
      ui.setProgress(pct, lbl);
    });

    ui.setProgress(82, "Проверяю криптографическую подпись SHA-256…");
    await new Promise((r) => setTimeout(r, 20));
    const gotHash = sha256Bytes(rawBytes);
    if (ota.sha256 && gotHash !== ota.sha256) {
      throw new Error(`Ошибка целостности SHA-256 (${gotHash.slice(0, 10)} ≠ ${ota.sha256.slice(0, 10)})`);
    }

    ui.setProgress(90, "Распаковываю и сохраняю в IndexedDB (ваши знания не тронуты)…");
    const jsonText = typeof TextDecoder !== "undefined"
      ? new TextDecoder("utf-8").decode(rawBytes)
      : Buffer.from(rawBytes).toString("utf8");
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== "object" || !parsed.scripts) {
      throw new Error("Повреждённый формат пакета обновления");
    }
    if (parsed.edition !== expectedEdition) {
      throw new Error(`Несовпадение редакции: ${parsed.edition} ≠ ${expectedEdition}`);
    }
    if (!isAdmin && parsed.scripts["js/admin.js"]) {
      delete parsed.scripts["js/admin.js"];
    }
    parsed.savedAt = Date.now();
    parsed.verifiedSha256 = gotHash;

    await saveOtaToIndexedDb(parsed);
    lsDel(STORAGE_KEY);
    try { localStorage.removeItem("illsuion_ota_fail_v1"); } catch (_) {}

    ui.setProgress(100, `✓ Обновлено до v${parsed.version || manifest.latest_version_name}! Перезапускаю интерфейс…`);
    await new Promise((r) => setTimeout(r, 450));
    if (typeof location !== "undefined" && typeof location.reload === "function") {
      location.reload();
    }
    return { ok: true, mode: "ota", version: parsed.version };
  }

  /**
   * Perform native IN-APP APK installation via Android PackageInstaller bridge (no Chrome!).
   */
  function runNativeInAppApkInstall(apkUrl, expectedSha256, ui) {
    return new Promise((resolve, reject) => {
      if (!root.IllsuionNative || typeof root.IllsuionNative.installApk !== "function") {
        return reject(new Error("NO_NATIVE_BRIDGE"));
      }
      root.__illsuionNativeUpdateProgress = function (pct, done, total, stage, errMsg) {
        if (stage === "error") {
          return reject(new Error(errMsg || "Ошибка установки APK"));
        }
        if (stage === "permission") {
          ui.setProgress(92, "Разрешите установку для illsuion gpt в системном окне — затем нажмите «Обновить» ещё раз.");
          return resolve({ ok: true, mode: "permission" });
        }
        if (stage === "verify") {
          ui.setProgress(88, "Проверяю SHA-256 скачанного APK…");
          return;
        }
        if (stage === "installing") {
          ui.setProgress(96, "Открываю системное окно обновления поверх приложения…");
          return resolve({ ok: true, mode: "native_apk" });
        }
        const p = Math.max(5, Math.min(86, Math.round(Number(pct) || 10)));
        const msg = total > 0
          ? `Скачиваю APK внутри приложения: ${formatBytes(done)} / ${formatBytes(total)} (${Math.round((done / total) * 100)}%)`
          : `Скачиваю APK внутри приложения… ${p}%`;
        ui.setProgress(p, msg);
      };
      try {
        ui.setProgress(5, "Запускаю встроенную загрузку APK (без браузера)…");
        root.IllsuionNative.installApk(apkUrl, expectedSha256 || "");
      } catch (err) {
        reject(err);
      }
    });
  }

  function hideOverlay() {
    locked = false;
    if (overlayEl) {
      overlayEl.classList.remove("open");
    }
    if (typeof document !== "undefined") {
      const shell = document.querySelector(".app") || document.querySelector(".app-shell");
      if (shell) {
        shell.classList.remove("update-locked");
        shell.removeAttribute("aria-hidden");
        shell.style.pointerEvents = "";
        shell.style.filter = "";
        shell.style.userSelect = "";
      }
    }
    try {
      window.dispatchEvent(new CustomEvent("illsuion:lockchange", { detail: { locked: false, reason: "update" } }));
    } catch (_) {}
  }

  function showLockScreen(manifest, ctx, opts) {
    const mandatory = !opts || opts.mandatory !== false;
    activeInfo = manifest;
    locked = mandatory;

    if (mandatory && ctx && typeof ctx.onForceLocked === "function") {
      try { ctx.onForceLocked(manifest); } catch (_) {}
    }
    if (mandatory) {
      try {
        window.dispatchEvent(new CustomEvent("illsuion:lockchange", { detail: { locked: true, reason: "update" } }));
      } catch (_) {}
    }

    if (typeof document === "undefined") return;

    const appCfg = (ctx && ctx.appConfig) || {};
    const isAdmin = Boolean(appCfg.isAdmin);
    const curVer = String(appCfg.version || "?");
    const curCode = Number(appCfg.versionCode) || 0;
    const newVer = String(manifest.latest_version_name || "новая") + (isAdmin ? "-admin" : "");
    const newCode = Number(manifest.latest_version_code) || 0;
    const apkUrl = resolveApkUrl(manifest, appCfg);
    const apkSha = String(isAdmin ? (manifest.admin_apk_sha256 || "") : (manifest.user_apk_sha256 || "")).toLowerCase();
    const ota = resolveOtaInfo(manifest, appCfg);
    const hasNative = Boolean(root.IllsuionNative && typeof root.IllsuionNative.installApk === "function");
    const dlSize = ota.canOta
      ? formatBytes(ota.size)
      : formatBytes(isAdmin ? manifest.admin_apk_size : manifest.user_apk_size);
    const modeTag = ota.canOta
      ? "ПРЯМО ВНУТРИ ПРИЛОЖЕНИЯ · БЕЗ БРАУЗЕРА"
      : (hasNative ? "ВСТРОЕННАЯ УСТАНОВКА APK · БЕЗ БРАУЗЕРА" : "ОБЯЗАТЕЛЬНОЕ ОБНОВЛЕНИЕ");
    const title = String(manifest.title || (mandatory ? "Обновление illsuion gpt" : "Доступно обновление"));
    const changelog = String(manifest.changelog || "Вышла новая версия illsuion gpt с улучшениями и исправлениями.");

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
      `<div class="force-update-badge">${escHtml(modeTag)}</div>` +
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
      `<div id="fuProgressWrap" class="fu-progress-wrap" style="display:none">` +
      `<div class="fu-progress-track"><div id="fuProgressBar" class="fu-progress-bar" style="width:0%"></div></div>` +
      `<div id="fuProgressPct" class="fu-progress-pct">0%</div>` +
      `</div>` +
      `<button type="button" id="btnForceUpdateNow" class="force-update-btn">` +
      `⬇ Обновить прямо здесь${dlSize ? ` · ${escHtml(dlSize)}` : ""}` +
      `</button>` +
      `<div id="fuStatus" class="force-update-status">Обновление загрузится прямо в приложение (никуда не перекидывая). Все ваши 2 000+ знаний, чаты и память сохранятся.</div>` +
      `<button type="button" id="btnForceCopyUrl" class="force-update-copy">Скопировать ссылку на APK (резерв)</button>` +
      (!mandatory ? `<button type="button" id="btnForceLater" class="force-update-later">Позже</button>` : "") +
      `</div>`;

    overlayEl.classList.add("open");

    const btnNow = document.getElementById("btnForceUpdateNow");
    const statusEl = document.getElementById("fuStatus");
    const progWrap = document.getElementById("fuProgressWrap");
    const progBar = document.getElementById("fuProgressBar");
    const progPct = document.getElementById("fuProgressPct");
    const btnCopy = document.getElementById("btnForceCopyUrl");
    const btnLater = document.getElementById("btnForceLater");

    const ui = {
      setProgress(pct, text) {
        if (progWrap) progWrap.style.display = "flex";
        const clamped = Math.max(0, Math.min(100, Math.round(pct)));
        if (progBar) progBar.style.width = clamped + "%";
        if (progPct) progPct.textContent = clamped + "%";
        if (statusEl && text) {
          statusEl.textContent = text;
          statusEl.classList.add("active");
        }
      },
    };

    if (btnNow) {
      btnNow.addEventListener("click", async () => {
        if (busyUpdating) return;
        busyUpdating = true;
        btnNow.disabled = true;
        btnNow.textContent = "⏳ Обновляю внутри приложения…";
        try {
          if (ota.canOta) {
            await runInAppOtaUpdate(manifest, appCfg, ui);
            return;
          }
          if (hasNative) {
            const nr = await runNativeInAppApkInstall(apkUrl, apkSha, ui);
            if (nr && nr.mode === "permission") {
              busyUpdating = false;
              btnNow.disabled = false;
              btnNow.textContent = "⬇ Продолжить установку";
            }
            return;
          }
          // Last-resort fallback: download via fetch Blob without opening external URLs when possible
          if (isBrowserHttp()) {
            const bytes = await fetchBytesWithProgress(apkUrl, isAdmin ? manifest.admin_apk_size : manifest.user_apk_size, (d, t) => {
              const p = t > 0 ? Math.round((d / t) * 100) : 50;
              ui.setProgress(p, `Скачиваю APK: ${formatBytes(d)}${t ? " / " + formatBytes(t) : ""}…`);
            });
            const blobUrl = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.android.package-archive" }));
            const a = document.createElement("a");
            a.href = blobUrl;
            a.download = isAdmin ? "illsuion-gpt-admin.apk" : "illsuion-gpt.apk";
            document.body.appendChild(a);
            a.click();
            a.remove();
            ui.setProgress(100, "✓ APK сохранён — откройте файл для установки поверх текущей версии.");
            busyUpdating = false;
            btnNow.disabled = false;
            btnNow.textContent = "⬇ Скачать ещё раз";
            return;
          }
          // Inside legacy APK host that truly requires native APK install
          ui.setProgress(15, "Требуется однократное обновление APK-оболочки. Запускаю загрузку…");
          const a = document.createElement("a");
          a.href = apkUrl + (apkUrl.includes("?") ? "&" : "?") + "dl=" + Date.now();
          a.setAttribute("download", isAdmin ? "illsuion-gpt-admin.apk" : "illsuion-gpt.apk");
          document.body.appendChild(a);
          a.click();
          a.remove();
          if (btnCopy) btnCopy.classList.add("visible");
          busyUpdating = false;
          btnNow.disabled = false;
          btnNow.textContent = "⬇ Повторить загрузку";
        } catch (err) {
          busyUpdating = false;
          btnNow.disabled = false;
          btnNow.textContent = "↻ Повторить обновление";
          if (statusEl) {
            statusEl.textContent = `Ошибка: ${(err && err.message) || err}. Проверьте интернет и нажмите «Повторить».`;
            statusEl.classList.add("active");
          }
          if (btnCopy) btnCopy.classList.add("visible");
        }
      });
    }

    if (btnCopy) {
      btnCopy.addEventListener("click", () => {
        copyFallback(apkUrl);
        if (statusEl) {
          statusEl.textContent = "Прямая ссылка на APK скопирована в буфер обмена.";
          statusEl.classList.add("active");
        }
      });
    }

    if (btnLater) {
      btnLater.addEventListener("click", () => {
        if (!busyUpdating) hideOverlay();
      });
    }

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
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 9000) : null;
        const resp = await fetch(url, {
          cache: "no-store",
          signal: ctrl ? ctrl.signal : undefined,
        });
        if (timer) clearTimeout(timer);
        if (!resp.ok) continue;
        const data = await resp.json();
        if (data && typeof data === "object" && Number(data.latest_version_code) > 0) {
          return { ok: true, manifest: data };
        }
      } catch (_) {}
    }

    // Fallback: GitHub Contents API (base64 JSON)
    try {
      const apiUrl = `https://api.github.com/repos/${repo}/contents/${vpath}?ref=${encodeURIComponent(branch)}`;
      const resp = await fetch(apiUrl, {
        cache: "no-store",
        headers: { Accept: "application/vnd.github+json" },
      });
      if (resp.ok) {
        const j = await resp.json();
        if (j && j.content) {
          const clean = String(j.content).replace(/\s+/g, "");
          const decoded = typeof atob === "function"
            ? decodeURIComponent(escape(atob(clean)))
            : Buffer.from(clean, "base64").toString("utf8");
          const data = JSON.parse(decoded);
          if (data && Number(data.latest_version_code) > 0) {
            return { ok: true, manifest: data };
          }
        }
      }
    } catch (_) {}

    return { ok: false, manifest: null };
  }

  async function checkNow(ctx, force) {
    const appCfg = (ctx && ctx.appConfig) || root.__ILLSUION_CONFIG__ || {};
    const curCode = Number(appCfg.versionCode) || 0;

    // 1. Check persisted lock cache first
    const cached = lsGet(STORAGE_KEY, null);
    if (cached) {
      if (needsForceUpdate(cached, curCode)) {
        showLockScreen(cached, ctx, { mandatory: true });
      } else {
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
      showLockScreen(res.manifest, ctx, { mandatory: true });
      return { ok: true, locked: true, updateAvailable: true, manifest: res.manifest };
    }

    lsDel(STORAGE_KEY);
    const avail = hasAnyUpdate(res.manifest, curCode);
    if (avail && ctx && ctx.showOptionalModal) {
      showLockScreen(res.manifest, ctx, { mandatory: false });
    }
    return { ok: true, locked: false, updateAvailable: avail, manifest: res.manifest };
  }

  function init(ctx) {
    if (initialized) return;
    initialized = true;
    const appCfg = (ctx && ctx.appConfig) || root.__ILLSUION_CONFIG__ || {};
    const curCode = Number(appCfg.versionCode) || 0;

    try {
      if (isBrowserHttp() && typeof location !== "undefined" && /[?&]test_update=1\b/.test(location.search)) {
        showLockScreen(
          {
            schema: 1,
            latest_version_code: curCode + 1,
            latest_version_name: "9.9.9",
            min_required_version_code: curCode + 1,
            min_native_version_code: curCode,
            force_update: true,
            title: "Обновление прямо в приложении",
            changelog: "Тест встроенного OTA-обновления illsuion gpt (без перехода в браузер).",
            ota_user_url: "db/ota_bundle_user.json",
            ota_admin_url: "db/ota_bundle_admin.json",
            ota_user_sha256: "test",
            ota_admin_sha256: "test",
            ota_user_size: 420000,
            ota_admin_size: 460000,
          },
          ctx,
          { mandatory: false }
        );
        return;
      }
    } catch (_) {}

    const cached = lsGet(STORAGE_KEY, null);
    if (cached) {
      if (needsForceUpdate(cached, curCode)) {
        showLockScreen(cached, ctx, { mandatory: true });
      } else {
        lsDel(STORAGE_KEY);
      }
    }

    setTimeout(() => { checkNow(ctx, true); }, 600);
    setInterval(() => { checkNow(ctx, false); }, RECHECK_MS);

    if (typeof window !== "undefined") {
      window.addEventListener("online", () => { checkNow(ctx, true); });
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) checkNow(ctx, false);
      });
    }
  }

  root.IllsuionUpdater = {
    init,
    checkNow,
    runInAppOtaUpdate,
    resolveOtaInfo,
    sha256Bytes,
    isLocked: () => locked,
    getActiveManifest: () => activeInfo,
    needsForceUpdate,
  };
})(typeof window !== "undefined" ? window : globalThis);
