/**
 * pspwlkMT In-App OTA Bootstrapper (v1.0.0)
 * Loads cached OTA bundle from IndexedDB if newer than embedded APK assets,
 * with automatic watchdog rollback after 2 failed boots.
 */
(function () {
  "use strict";

  var DB_NAME = "pspwlk_mt_ota_db";
  var STORE = "kv";
  var KEY = "ota_bundle_v1";
  var FAIL_KEY = "pspwlk_ota_fails_v1";
  var BASE_SCRIPTS = [
    "js/icons.js",
    "js/themes.js",
    "js/bridge.js",
    "js/syntax.js",
    "js/security.js",
    "js/tools_ui.js",
    "js/updater.js",
    "js/app.js"
  ];

  var nativeCode = (window.PSPWLK_CONFIG && Number(window.PSPWLK_CONFIG.versionCode)) || 1;
  var nativeVer = (window.PSPWLK_CONFIG && window.PSPWLK_CONFIG.version) || "1.0.0";
  try {
    if (window.PspwlkNative && typeof window.PspwlkNative.getEnvInfo === "function") {
      var env = JSON.parse(window.PspwlkNative.getEnvInfo());
      if (env && Number(env.versionCode) > 0) nativeCode = Number(env.versionCode);
      if (env && env.versionName) nativeVer = String(env.versionName);
    }
  } catch (_) {}

  window.__PSPWLK_NATIVE_CODE__ = nativeCode;
  window.__PSPWLK_NATIVE_VERSION__ = nativeVer;
  window.__PSPWLK_OTA_ACTIVE__ = false;

  var bootOk = false;
  window.__PSPWLK_MARK_BOOT_OK__ = function () {
    bootOk = true;
    try { localStorage.removeItem(FAIL_KEY); } catch (_) {}
  };

  function openDb() {
    return new Promise(function (resolve, reject) {
      if (typeof indexedDB === "undefined") return reject(new Error("no idb"));
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () {
        if (!req.result.objectStoreNames.contains(STORE)) {
          req.result.createObjectStore(STORE);
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function idbGet(key) {
    return openDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE, "readonly");
          var r = tx.objectStore(STORE).get(key);
          r.onsuccess = function () { resolve(r.result || null); };
          r.onerror = function () { resolve(null); };
        } catch (_) { resolve(null); }
      });
    }).catch(function () { return null; });
  }

  function idbDel(key) {
    return openDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE, "readwrite");
          tx.objectStore(STORE).delete(key);
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
        } catch (_) { resolve(false); }
      });
    }).catch(function () { return false; });
  }

  function idbPut(key, val) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        try {
          var tx = db.transaction(STORE, "readwrite");
          tx.objectStore(STORE).put(val, key);
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { reject(tx.error); };
        } catch (e) { reject(e); }
      });
    });
  }

  window.__PSPWLK_OTA_SAVE__ = function (bundle) { return idbPut(KEY, bundle); };
  window.__PSPWLK_OTA_CLEAR__ = function () {
    try { localStorage.removeItem(FAIL_KEY); } catch (_) {}
    return idbDel(KEY);
  };

  function loadBaseScripts(idx) {
    if (idx >= BASE_SCRIPTS.length) return;
    var s = document.createElement("script");
    s.src = BASE_SCRIPTS[idx];
    s.async = false;
    s.onload = function () { loadBaseScripts(idx + 1); };
    s.onerror = function () { loadBaseScripts(idx + 1); };
    document.body.appendChild(s);
  }

  function execOta(bundle) {
    try {
      var fails = 0;
      try { fails = Number(localStorage.getItem(FAIL_KEY) || "0"); } catch (_) {}
      if (fails >= 2) {
        idbDel(KEY);
        try { localStorage.removeItem(FAIL_KEY); } catch (_) {}
        return false;
      }
      try { localStorage.setItem(FAIL_KEY, String(fails + 1)); } catch (_) {}

      if (bundle.css) {
        var oldLink = document.getElementById("baseStylesheet");
        var st = document.createElement("style");
        st.id = "otaStylesheet";
        st.textContent = bundle.css;
        document.head.appendChild(st);
        if (oldLink) oldLink.disabled = true;
      }
      if (bundle.bodyHtml) {
        var root = document.getElementById("appRoot");
        if (root) root.innerHTML = bundle.bodyHtml;
      }
      if (bundle.version && window.PSPWLK_CONFIG) {
        window.PSPWLK_CONFIG.version = bundle.version;
        window.PSPWLK_CONFIG.versionCode = Number(bundle.versionCode) || nativeCode;
      }
      window.__PSPWLK_OTA_ACTIVE__ = true;

      var order = Array.isArray(bundle.scriptOrder) ? bundle.scriptOrder : BASE_SCRIPTS;
      for (var i = 0; i < order.length; i++) {
        var name = order[i];
        var code = bundle.scripts && bundle.scripts[name];
        if (typeof code === "string") {
          var sc = document.createElement("script");
          sc.textContent = code + "\n//# sourceURL=ota://" + name;
          document.body.appendChild(sc);
        }
      }

      setTimeout(function () {
        if (!bootOk) {
          idbDel(KEY).then(function () { location.reload(); });
        }
      }, 6500);
      return true;
    } catch (_) {
      idbDel(KEY);
      return false;
    }
  }

  function start() {
    idbGet(KEY).then(function (bundle) {
      if (bundle && Number(bundle.versionCode) > nativeCode && bundle.scripts) {
        if (execOta(bundle)) return;
      }
      loadBaseScripts(0);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
