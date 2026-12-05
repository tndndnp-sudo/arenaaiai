/**
 * pspwlkMT — Seamless In-App OTA & APK Updater (Public + Private GitHub Repo support!)
 *  - For web/UI/IDE/theme updates (min_native_version_code <= installed nativeCode):
 *      downloads `db/ota_bundle.json`, verifies SHA-256, saves to IndexedDB & hot-reloads inside APK!
 *  - For native Java updates (min_native_version_code > installed nativeCode):
 *      downloads `pspwlkMT.apk`, verifies SHA-256, installs via Root (`pm install -r`) or
 *      Android `PackageInstaller.Session` directly inside the app — zero browser redirect!
 *  - Private GitHub repository: user may store their own read-only GitHub PAT locally
 *      on the device (`SharedPreferences`); never embedded in source/APK.
 */
(function (root) {
  "use strict";

  const CFG_KEY = "pspwlk_ota_cfg_v1";

  function loadCfg() {
    const base = window.PSPWLK_CONFIG || {};
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(CFG_KEY) || "{}"); } catch (_) {}
    const token = root.PspwlkBridge ? root.PspwlkBridge.getPref("gh_pat", "") : "";
    return {
      repo: saved.repo || base.defaultRepo || "tndndnp-sudo/arenaaiai",
      branch: saved.branch || base.defaultBranch || "arena/18f50696-arenaaiai",
      autoCheck: saved.autoCheck !== false,
      preferRootInstall: saved.preferRootInstall !== false,
      token: token || "",
    };
  }

  function saveCfg(next) {
    const clean = {
      repo: String(next.repo || "tndndnp-sudo/arenaaiai").trim(),
      branch: String(next.branch || "arena/18f50696-arenaaiai").trim(),
      autoCheck: Boolean(next.autoCheck),
      preferRootInstall: Boolean(next.preferRootInstall),
    };
    try { localStorage.setItem(CFG_KEY, JSON.stringify(clean)); } catch (_) {}
    if (next.token !== undefined && root.PspwlkBridge) {
      root.PspwlkBridge.setPref("gh_pat", String(next.token || "").trim());
    }
    return loadCfg();
  }

  function buildFileUrls(cfg, relPath) {
    const repo = cfg.repo.split("/").map(encodeURIComponent).join("/");
    const brPath = cfg.branch.split("/").map(encodeURIComponent).join("/");
    const brQuery = encodeURIComponent(cfg.branch);
    const p = relPath.replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/");
    const rawUrl = `https://raw.githubusercontent.com/${repo}/${brPath}/${p}?t=${Date.now()}`;
    const apiUrl = `https://api.github.com/repos/${repo}/contents/${p}?ref=${brQuery}`;
    // When user provides a PAT (private repo), GitHub Contents API with raw accept header works with CORS!
    return cfg.token ? [apiUrl, rawUrl] : [rawUrl, apiUrl];
  }

  async function fetchTextSmart(cfg, relPath, onProgress) {
    const urls = buildFileUrls(cfg, relPath);
    let lastErr = null;
    for (const url of urls) {
      try {
        const headers = {};
        if (cfg.token) headers["Authorization"] = `Bearer ${cfg.token}`;
        if (url.includes("api.github.com")) headers["Accept"] = "application/vnd.github.raw+json";
        const resp = await fetch(url, { headers, cache: "no-store" });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}` + (resp.status === 404 || resp.status === 401 || resp.status === 403
            ? " (для приватного GitHub-репо введите локальный read-only токен ниже)"
            : ""));
        }
        const total = Number(resp.headers.get("content-length")) || 0;
        if (resp.body && resp.body.getReader && onProgress) {
          const reader = resp.body.getReader();
          const chunks = [];
          let got = 0;
          while (true) {
            const step = await reader.read();
            if (step.done) break;
            if (step.value) {
              chunks.push(step.value);
              got += step.value.byteLength;
              const pct = total > 0 ? Math.min(95, Math.round((got * 95) / total)) : 50;
              onProgress(pct, `${(got / 1024).toFixed(1)} KB${total ? " / " + (total / 1024).toFixed(1) + " KB" : ""}`);
            }
          }
          const merged = new Uint8Array(got);
          let off = 0;
          for (const c of chunks) { merged.set(c, off); off += c.byteLength; }
          return new TextDecoder("utf-8").decode(merged);
        }
        return await resp.text();
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error("Не удалось подключиться к GitHub");
  }

  function resolvePlan(manifest, curCode, nativeCode) {
    const latestCode = Number(manifest.latest_version_code || 0);
    const minNative = Number(manifest.min_native_version_code || 1);
    const hasUpdate = latestCode > curCode;
    const canHotOta = Boolean(hasUpdate && manifest.ota_path && nativeCode >= minNative);
    return {
      hasUpdate,
      canHotOta,
      needsApk: Boolean(hasUpdate && !canHotOta),
      latestCode,
      latestName: manifest.latest_version_name || "",
      minNative,
      curCode,
      nativeCode,
      changelog: manifest.changelog || "",
      otaPath: manifest.ota_path || "db/ota_bundle.json",
      otaSha256: manifest.ota_sha256 || "",
      otaSize: Number(manifest.ota_size || 0),
      apkPath: manifest.apk_path || "pspwlkMT.apk",
      apkUrl: manifest.apk_url || "",
      apkSha256: manifest.apk_sha256 || "",
      apkSize: Number(manifest.apk_size || 0),
    };
  }

  async function checkForUpdate() {
    const cfg = loadCfg();
    const curCode = Number((window.PSPWLK_CONFIG && window.PSPWLK_CONFIG.versionCode) || 1);
    const nativeCode = Number(window.__PSPWLK_NATIVE_CODE__ || curCode);
    const text = await fetchTextSmart(cfg, "db/version.json");
    const manifest = JSON.parse(text);
    return { ok: true, manifest, plan: resolvePlan(manifest, curCode, nativeCode), cfg };
  }

  async function applyHotOta(plan, onProgress) {
    const cfg = loadCfg();
    if (onProgress) onProgress(5, "Скачивание OTA-бандла…");
    const raw = await fetchTextSmart(cfg, plan.otaPath, (pct, sz) => {
      if (onProgress) onProgress(pct, `Скачивание OTA: ${sz}`);
    });
    if (onProgress) onProgress(96, "Проверка SHA-256…");
    const actual = root.PspwlkSecurity.sha256Hex(raw);
    if (plan.otaSha256 && plan.otaSha256.length === 64 && actual.toLowerCase() !== plan.otaSha256.toLowerCase()) {
      throw new Error(`SHA-256 OTA не совпал!\nОжидался: ${plan.otaSha256.slice(0, 16)}…\nПолучен:  ${actual.slice(0, 16)}…`);
    }
    const bundle = JSON.parse(raw);
    if (!bundle || !bundle.scripts) throw new Error("Некорректный формат ota_bundle.json");
    if (onProgress) onProgress(99, "Сохранение в IndexedDB…");
    if (typeof window.__PSPWLK_OTA_SAVE__ !== "function") {
      throw new Error("OTA загрузчик недоступен");
    }
    await window.__PSPWLK_OTA_SAVE__(bundle);
    if (onProgress) onProgress(100, "Готово! Перезагрузка интерфейса…");
    setTimeout(() => location.reload(), 450);
    return true;
  }

  async function applyApkUpdate(plan) {
    const cfg = loadCfg();
    if (!root.PspwlkBridge.isNative) {
      throw new Error("Прямая установка APK работает на Android-устройстве (в веб-превью используйте Hot OTA)");
    }
    const repo = cfg.repo.split("/").map(encodeURIComponent).join("/");
    const brPath = cfg.branch.split("/").map(encodeURIComponent).join("/");
    const apkRel = plan.apkPath.replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/");
    const url = plan.apkUrl || (cfg.token
      ? `https://api.github.com/repos/${repo}/contents/${apkRel}?ref=${encodeURIComponent(cfg.branch)}`
      : `https://raw.githubusercontent.com/${repo}/${brPath}/${apkRel}`);
    return await root.PspwlkBridge.call("installApkUpdate", {
      url,
      sha256: plan.apkSha256 || "",
      token: cfg.token || "",
      preferRoot: cfg.preferRootInstall,
    });
  }

  async function clearOtaCache() {
    if (typeof window.__PSPWLK_OTA_CLEAR__ === "function") {
      await window.__PSPWLK_OTA_CLEAR__();
    }
  }

  root.PspwlkUpdater = {
    loadCfg,
    saveCfg,
    resolvePlan,
    checkForUpdate,
    applyHotOta,
    applyApkUpdate,
    clearOtaCache,
  };
})(typeof window !== "undefined" ? window : globalThis);
