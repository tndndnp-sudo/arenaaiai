/**
 * illsuion gpt — Safe In-App OTA Bootstrap Loader (v2.6.0)
 * -----------------------------------------------------------------------------
 * Allows instant updates RIGHT INSIDE the Android APK (no browser redirect,
 * no manual file manager install) while preserving 100% offline capability and
 * ALL user data in IndexedDB (learned topics, cloud KB, chats, user memory).
 *
 * How it works:
 *   1. Loads right after app_config.js inside index.html.
 *   2. Checks IndexedDB ("illsuion_gpt_unlimited_v1" -> "kv" -> "illsuion_ota_bundle_v1").
 *   3. If a verified OTA bundle exists with versionCode > nativeVersionCode and matching edition:
 *      - Applies updated CSS, updated body markup (if changed), and updated JS scripts.
 *      - Uses a crash-recovery watchdog in localStorage: if boot fails twice in a row
 *        without setting window.__ILLSUION_BOOT_OK__ = true, automatically rolls back
 *        to the embedded APK assets and clears the faulty OTA record.
 *   4. Otherwise (no OTA or APK itself was upgraded to a newer versionCode):
 *      - Cleans stale OTA cache if APK >= OTA and loads bundled local <script> files.
 */
(function (root) {
  "use strict";

  const DB_NAME = "illsuion_gpt_unlimited_v1";
  const DB_VERSION = 1;
  const STORE_NAME = "kv";
  const OTA_KEY = "illsuion_ota_bundle_v1";
  const FAIL_KEY = "illsuion_ota_fail_v1";

  const BASE_SCRIPTS = [
    "js/storage_db.js",
    "js/updater.js",
    "model/model_bundle.js",
    "js/neural_engine.js",
    "js/reasoning_engine.js",
    "js/chat_memory.js",
    "js/tools.js",
    "js/web_learner.js",
    "js/cloud_sync.js",
    "js/auto_learner.js",
    "js/free_apis.js",
    "js/local_llm.js",
    "js/app.js",
  ];

  const nativeCfg = Object.assign({}, root.__ILLSUION_CONFIG__ || {});
  const nativeCode = Number(nativeCfg.versionCode) || 0;
  const nativeEdition = nativeCfg.isAdmin ? "admin" : "user";
  root.__ILLSUION_NATIVE_CODE__ = nativeCode;
  root.__ILLSUION_NATIVE_VERSION__ = String(nativeCfg.version || "2.6.0");

  function lsGetNum(k) {
    try { return Number(localStorage.getItem(k) || "0") || 0; } catch (_) { return 0; }
  }
  function lsSetStr(k, v) {
    try { localStorage.setItem(k, String(v)); } catch (_) {}
  }
  function lsDel(k) {
    try { localStorage.removeItem(k); } catch (_) {}
  }

  function idbOpen() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") return reject(new Error("no idb"));
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("idb open fail"));
    });
  }

  function idbReadOta() {
    return idbOpen().then((db) => new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(OTA_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    })).catch(() => null);
  }

  function idbClearOta() {
    return idbOpen().then((db) => new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(OTA_KEY);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    })).catch(() => false);
  }

  function loadExternalScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.async = false;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("Failed to load " + src));
      document.body.appendChild(s);
    });
  }

  function execInlineScript(code, name) {
    return new Promise((resolve, reject) => {
      try {
        const s = document.createElement("script");
        s.dataset.otaFile = name;
        s.textContent = String(code) + "\n//# sourceURL=ota/" + name;
        document.body.appendChild(s);
        resolve();
      } catch (err) {
        reject(err);
      }
    });
  }

  async function loadBundledFallback() {
    for (const src of BASE_SCRIPTS) {
      await loadExternalScript(src);
    }
  }

  async function applyOtaBundle(ota) {
    // 1. Update live config while preserving edition security & nativeCode
    const nextCfg = Object.assign({}, nativeCfg, {
      version: String(ota.version || nativeCfg.version),
      versionCode: Number(ota.versionCode) || nativeCode,
      otaApplied: true,
      otaAppliedAt: ota.savedAt || Date.now(),
      nativeVersionCode: nativeCode,
    });
    root.__ILLSUION_CONFIG__ = nextCfg;

    // 2. Replace stylesheet if provided
    if (typeof ota.css === "string" && ota.css.length > 500) {
      const oldLinks = document.querySelectorAll('link[rel="stylesheet"]');
      oldLinks.forEach((lnk) => { lnk.disabled = true; });
      const st = document.createElement("style");
      st.id = "illsuionOtaStyles";
      st.textContent = ota.css;
      document.head.appendChild(st);
    }

    // 3. Replace body HTML shell if provided (same trusted SHA-256-verified build bundle)
    if (typeof ota.bodyHtml === "string" && ota.bodyHtml.length > 200) {
      document.body.innerHTML = ota.bodyHtml;
    }

    // 4. Stash updated admin.js for app.js conditional loader (Admin APK only, after host hook registers)
    const scriptsMap = (ota.scripts && typeof ota.scripts === "object") ? ota.scripts : {};
    if (nativeCfg.isAdmin && typeof scriptsMap["js/admin.js"] === "string" && scriptsMap["js/admin.js"].length > 0) {
      root.__ILLSUION_OTA_ADMIN_JS__ = scriptsMap["js/admin.js"];
    }

    // 5. Execute scripts in deterministic order; heavy model_bundle.js stays local in APK
    const order = Array.isArray(ota.scriptOrder) && ota.scriptOrder.length
      ? ota.scriptOrder.filter((p) => p !== "js/admin.js")
      : BASE_SCRIPTS;

    for (const path of order) {
      if (path === "model/model_bundle.js") {
        await loadExternalScript("model/model_bundle.js");
      } else if (typeof scriptsMap[path] === "string" && scriptsMap[path].length > 0) {
        await execInlineScript(scriptsMap[path], path);
      } else {
        await loadExternalScript(path);
      }
    }
  }

  function startWatchdog(otaCode) {
    setTimeout(() => {
      if (root.__ILLSUION_BOOT_OK__) {
        lsDel(FAIL_KEY);
        return;
      }
      const fails = lsGetNum(FAIL_KEY) + 1;
      lsSetStr(FAIL_KEY, fails);
      if (fails >= 2) {
        // Automatic rollback to embedded APK assets!
        idbClearOta().then(() => {
          lsDel(FAIL_KEY);
          try { location.reload(); } catch (_) {}
        });
      }
    }, 6500);
    // Mark attempted version for diagnostics
    root.__ILLSUION_OTA_ACTIVE__ = otaCode;
  }

  async function boot() {
    // Allow disabling OTA only in local HTTP preview (so dev edits are always fresh)
    const isHttpPreview =
      typeof location !== "undefined" &&
      (location.protocol === "http:" || location.protocol === "https:") &&
      !root.__ILLSUION_FORCE_OTA_PREVIEW__;

    if (isHttpPreview) {
      await loadBundledFallback();
      return;
    }

    const fails = lsGetNum(FAIL_KEY);
    if (fails >= 2) {
      await idbClearOta();
      lsDel(FAIL_KEY);
      await loadBundledFallback();
      return;
    }

    const ota = await idbReadOta();
    const otaCode = ota && Number(ota.versionCode) || 0;
    const otaEdition = ota && String(ota.edition || "");

    if (ota && otaCode > nativeCode && otaEdition === nativeEdition && ota.scripts) {
      lsSetStr(FAIL_KEY, fails + 1);
      startWatchdog(otaCode);
      try {
        await applyOtaBundle(ota);
        return;
      } catch (err) {
        // Immediate clean rollback if script injection throws
        await idbClearOta();
        lsDel(FAIL_KEY);
        try { location.reload(); } catch (_) {}
        return;
      }
    }

    // If native APK was updated directly to >= OTA code, remove redundant OTA cache
    if (ota && otaCode <= nativeCode) {
      idbClearOta();
    }
    await loadBundledFallback();
  }

  root.__ILLSUION_OTA_CLEAR__ = idbClearOta;
  root.__ILLSUION_MARK_BOOT_OK__ = function () {
    root.__ILLSUION_BOOT_OK__ = true;
    lsDel(FAIL_KEY);
  };

  boot();
})(typeof window !== "undefined" ? window : globalThis);
