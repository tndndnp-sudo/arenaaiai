/**
 * illsuion gpt — Unlimited Storage Engine (IndexedDB, v2.4)
 * ---------------------------------------------------------
 * Bypasses Android WebView's ~5 MB localStorage ceiling by storing knowledge bases,
 * learned prototypes, tried-topic index, logs, and chat histories in IndexedDB
 * (which scales to gigabytes — bounded only by the phone's free disk space!).
 *
 * Features:
 *   - Seamless one-time migration from legacy localStorage keys
 *   - Clears migrated heavy keys from localStorage so small config keys never fail
 *   - Requests navigator.storage.persist() when supported
 *   - Reports live disk usage & total device quota via navigator.storage.estimate()
 *   - Serialized debounced writes so high-speed turbo waves never corrupt or stall UI
 *   - Graceful in-memory fallback for restricted WebViews / Node.js tests
 */
(function (root) {
  "use strict";

  const DB_NAME = "illsuion_gpt_unlimited_v1";
  const DB_VERSION = 1;
  const STORE_NAME = "kv";

  let dbPromise = null;
  let useMemory = false;
  const memStore = new Map();
  const writeChains = new Map();

  function hasIndexedDB() {
    try {
      return typeof indexedDB !== "undefined" && indexedDB !== null && typeof indexedDB.open === "function";
    } catch (_) {
      return false;
    }
  }

  function openDb() {
    if (dbPromise) return dbPromise;
    if (!hasIndexedDB()) {
      useMemory = true;
      dbPromise = Promise.resolve(null);
      return dbPromise;
    }
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            try { db.close(); } catch (_) {}
          };
          resolve(db);
        };
        req.onerror = () => {
          useMemory = true;
          resolve(null);
        };
        req.onblocked = () => {
          useMemory = true;
          resolve(null);
        };
      } catch (_) {
        useMemory = true;
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function requestPersistence() {
    try {
      if (typeof navigator !== "undefined" && navigator.storage && typeof navigator.storage.persist === "function") {
        return await navigator.storage.persist();
      }
    } catch (_) {}
    return false;
  }

  async function get(key, fallback) {
    const db = await openDb();
    if (!db || useMemory) {
      return memStore.has(key) ? memStore.get(key) : fallback;
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => {
          resolve(req.result !== undefined ? req.result : fallback);
        };
        req.onerror = () => resolve(memStore.has(key) ? memStore.get(key) : fallback);
      } catch (_) {
        resolve(memStore.has(key) ? memStore.get(key) : fallback);
      }
    });
  }

  function set(key, value) {
    memStore.set(key, value);
    const prev = writeChains.get(key) || Promise.resolve(true);
    const next = prev.then(async () => {
      const db = await openDb();
      if (!db || useMemory) return true;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readwrite");
          tx.objectStore(STORE_NAME).put(value, key);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);
        } catch (_) {
          resolve(false);
        }
      });
    });
    writeChains.set(key, next.catch(() => false));
    return next;
  }

  async function del(key) {
    memStore.delete(key);
    const db = await openDb();
    if (!db || useMemory) return true;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  /**
   * Loads key from IndexedDB; if missing, migrates seamlessly from legacy localStorage key
   * and frees up localStorage once persisted in IndexedDB.
   */
  async function loadWithMigration(idbKey, legacyLsKey, fallback) {
    const existing = await get(idbKey, undefined);
    if (existing !== undefined) {
      return existing;
    }
    let legacyVal = undefined;
    try {
      const raw = localStorage.getItem(legacyLsKey);
      if (raw) legacyVal = JSON.parse(raw);
    } catch (_) {}

    if (legacyVal !== undefined) {
      const ok = await set(idbKey, legacyVal);
      if (ok && !useMemory) {
        try { localStorage.removeItem(legacyLsKey); } catch (_) {}
      }
      return legacyVal;
    }
    return fallback;
  }

  async function estimate(approxFallbackBytes) {
    const fb = Number(approxFallbackBytes) || 0;
    try {
      if (typeof navigator !== "undefined" && navigator.storage && typeof navigator.storage.estimate === "function") {
        const est = await navigator.storage.estimate();
        const usage = Math.max(est.usage || 0, fb);
        const quota = est.quota || 0;
        return {
          backend: useMemory ? "memory" : "IndexedDB",
          usageBytes: usage,
          quotaBytes: quota,
          usageMB: usage / (1024 * 1024),
          quotaGB: quota / (1024 * 1024 * 1024),
          unlimited: !useMemory,
        };
      }
    } catch (_) {}
    return {
      backend: useMemory ? "memory" : "IndexedDB",
      usageBytes: fb,
      quotaBytes: 0,
      usageMB: fb / (1024 * 1024),
      quotaGB: 0,
      unlimited: !useMemory,
    };
  }

  function approxJsonBytes(val) {
    try {
      return JSON.stringify(val).length;
    } catch (_) {
      return 0;
    }
  }

  function formatSize(bytes) {
    const b = Math.max(0, Number(bytes) || 0);
    if (b < 1024) return `${Math.round(b)} Б`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} КБ`;
    if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} МБ`;
    return `${(b / (1024 * 1024 * 1024)).toFixed(2)} ГБ`;
  }

  root.IllsuionDB = {
    openDb,
    requestPersistence,
    get,
    set,
    del,
    loadWithMigration,
    estimate,
    approxJsonBytes,
    formatSize,
    isIndexedDbActive: () => !useMemory && hasIndexedDB(),
  };
})(typeof window !== "undefined" ? window : globalThis);
