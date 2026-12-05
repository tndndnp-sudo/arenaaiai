/**
 * illsuion gpt — On-Device Local LLM Engine: Qwen 3 1.7B (v2.7.1)
 * -----------------------------------------------------------------------------
 * Runs the standard open-weight Qwen 3 1.7B (Q4_K_M GGUF, ~1.28 GB) directly
 * on the user's device via @wllama/wllama 4.0.0 (llama.cpp compiled to WASM).
 *
 *   • Single curated model: Qwen 3 1.7B (standard weights, Apache 2.0).
 *   • ZERO API keys, ZERO accounts, ZERO app-level system prompt by default.
 *   • Live real-time download telemetry: downloaded MB/GB, total size, 0.1%
 *     precision, smoothed speed (MB/s), elapsed time & ETA.
 *   • Caches runtime JS/WASM in CacheStorage + GGUF weights in browser OPFS
 *     so once downloaded, inference works 100% OFFLINE (airplane mode).
 */
(function (root) {
  "use strict";

  const CFG_KEY = "illsuion_local_llm_cfg_v2";
  const LEGACY_CFG_KEY = "illsuion_local_llm_cfg_v1";
  const RT_CACHE_NAME = "illsuion-wllama-rt-v4";
  const WLLAMA_VER = "4.0.0";

  const ESM_URLS = [
    `https://cdn.jsdelivr.net/npm/@wllama/wllama@${WLLAMA_VER}/esm/index.min.js`,
    `https://unpkg.com/@wllama/wllama@${WLLAMA_VER}/esm/index.min.js`,
  ];
  const WASM_MAIN_URLS = [
    `https://cdn.jsdelivr.net/npm/@wllama/wllama@${WLLAMA_VER}/esm/wasm/wllama.wasm`,
    `https://unpkg.com/@wllama/wllama@${WLLAMA_VER}/esm/wasm/wllama.wasm`,
  ];
  const WASM_COMPAT_URLS = [
    `https://cdn.jsdelivr.net/npm/@wllama/wllama-compat@${WLLAMA_VER}/wasm/wllama.wasm`,
    `https://unpkg.com/@wllama/wllama-compat@${WLLAMA_VER}/wasm/wllama.wasm`,
  ];

  const PRIMARY_MODEL = {
    id: "qwen3-1.7b",
    name: "Qwen 3 1.7B",
    badge: "Q4_K_M · 💭 Think",
    params: "1.7B",
    quant: "Q4_K_M",
    sizeMB: 1280,
    approxBytes: 1280 * 1024 * 1024,
    ramGB: "4+ GB",
    langs: "RU / EN / код",
    hasThink: true,
    repo: "bartowski/Qwen_Qwen3-1.7B-GGUF",
    file: "Qwen_Qwen3-1.7B-Q4_K_M.gguf",
    url: "https://huggingface.co/bartowski/Qwen_Qwen3-1.7B-GGUF/resolve/main/Qwen_Qwen3-1.7B-Q4_K_M.gguf",
    note: "Стандартная open-weight модель Qwen 3 1.7B (Apache 2.0): сильный русский, код и опциональные рассуждения <think>. После скачивания работает 100% офлайн.",
  };

  // Single-model catalog (Qwen 3 1.7B only)
  const CATALOG = [PRIMARY_MODEL];

  const DEFAULT_CFG = {
    selectedModelId: PRIMARY_MODEL.id,
    nCtx: 2048,
    temperature: 0.7,
    topP: 0.9,
    minP: 0.05,
    repeatPenalty: 1.12,
    maxTokens: 1024,
    historyTurns: 14,
    enableThinking: false,
    useCompatWasm: false,
    cachedUrls: [],
  };

  let wllamaMod = null;
  let wllamaInst = null;
  let wasmBlobUrl = null;
  let esmBlobUrl = null;
  let loadedInfo = null;
  let busyLoading = false;
  let busyGenerating = false;
  let currentLoadAbort = null;
  let lastProgress = null;
  const listeners = new Set();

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

  function loadConfig() {
    let raw = lsGet(CFG_KEY, null);
    if (!raw) {
      const old = lsGet(LEGACY_CFG_KEY, null);
      if (old && typeof old === "object") {
        const oldCached = Array.isArray(old.cachedUrls) ? old.cachedUrls.filter((u) => u === PRIMARY_MODEL.url) : [];
        raw = {
          selectedModelId: PRIMARY_MODEL.id,
          nCtx: old.nCtx,
          temperature: old.temperature,
          topP: old.topP,
          repeatPenalty: old.repeatPenalty,
          maxTokens: old.maxTokens,
          historyTurns: old.historyTurns,
          enableThinking: Boolean(old.enableThinking),
          useCompatWasm: Boolean(old.useCompatWasm),
          cachedUrls: oldCached,
        };
        lsSet(CFG_KEY, raw);
      }
    }
    const cfg = Object.assign({}, DEFAULT_CFG, raw || {});
    cfg.selectedModelId = PRIMARY_MODEL.id;
    if (!Array.isArray(cfg.cachedUrls)) cfg.cachedUrls = [];
    cfg.nCtx = Math.max(512, Math.min(8192, Math.round(Number(cfg.nCtx) || 2048)));
    cfg.temperature = Math.max(0, Math.min(2, Number.isFinite(Number(cfg.temperature)) ? Number(cfg.temperature) : 0.7));
    cfg.topP = Math.max(0.1, Math.min(1, Number.isFinite(Number(cfg.topP)) ? Number(cfg.topP) : 0.9));
    cfg.repeatPenalty = Math.max(1, Math.min(2, Number.isFinite(Number(cfg.repeatPenalty)) ? Number(cfg.repeatPenalty) : 1.12));
    cfg.maxTokens = Math.max(32, Math.min(4096, Math.round(Number(cfg.maxTokens) || 1024)));
    cfg.historyTurns = Math.max(0, Math.min(24, Math.round(Number(cfg.historyTurns) || 14)));
    return cfg;
  }

  function saveConfig(cfg) {
    const clean = Object.assign({}, cfg, { selectedModelId: PRIMARY_MODEL.id });
    lsSet(CFG_KEY, clean);
  }

  function getCatalogModel() {
    return PRIMARY_MODEL;
  }

  function isModelCached() {
    const cfg = loadConfig();
    return Array.isArray(cfg.cachedUrls) && cfg.cachedUrls.includes(PRIMARY_MODEL.url);
  }

  function markUrlCached(url, cached) {
    if (!url) return;
    const cfg = loadConfig();
    const set = new Set(cfg.cachedUrls || []);
    if (cached) set.add(url);
    else set.delete(url);
    cfg.cachedUrls = Array.from(set);
    saveConfig(cfg);
  }

  function detectWasmSimd() {
    try {
      return typeof WebAssembly === "object" && WebAssembly.validate(
        new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])
      );
    } catch (_) {
      return false;
    }
  }

  function isSupported() {
    return {
      ok: typeof WebAssembly === "object" && typeof Worker === "function" && typeof Blob === "function",
      wasm: typeof WebAssembly === "object",
      worker: typeof Worker === "function",
      opfs: Boolean(typeof navigator !== "undefined" && navigator.storage && typeof navigator.storage.getDirectory === "function"),
      cacheApi: typeof caches !== "undefined",
      simd: detectWasmSimd(),
      crossOriginIsolated: Boolean(typeof self !== "undefined" && self.crossOriginIsolated),
    };
  }

  function formatBytes(n) {
    const b = Math.max(0, Number(n) || 0);
    if (b >= 1073741824) return `${(b / 1073741824).toFixed(2)} GB`;
    if (b >= 1048576) return `${(b / 1048576).toFixed(1)} MB`;
    if (b >= 1024) return `${Math.round(b / 1024)} KB`;
    return `${Math.round(b)} B`;
  }

  function formatSpeed(bps) {
    const v = Math.max(0, Number(bps) || 0);
    if (v <= 0) return "";
    if (v >= 1048576) return `${(v / 1048576).toFixed(1)} MB/s`;
    if (v >= 1024) return `${Math.round(v / 1024)} KB/s`;
    return `${Math.round(v)} B/s`;
  }

  function formatEta(sec) {
    const s = Math.round(Number(sec) || 0);
    if (!Number.isFinite(s) || s <= 0) return "";
    if (s >= 3600) {
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      return `~${h} ч ${m} мин`;
    }
    if (s >= 60) {
      const m = Math.floor(s / 60);
      const r = s % 60;
      return `~${m} мин ${r < 10 ? "0" + r : r} с`;
    }
    return `~${s} с`;
  }

  /**
   * Sliding-window download speed & ETA tracker for smooth real-time display.
   */
  function createSpeedTracker(startedAt) {
    const tStart = startedAt || Date.now();
    const samples = []; // { t, b }
    const WINDOW_MS = 3000;
    return {
      update(loadedBytes, totalBytes) {
        const now = Date.now();
        samples.push({ t: now, b: loadedBytes });
        while (samples.length > 2 && now - samples[0].t > WINDOW_MS) {
          samples.shift();
        }
        const elapsedSec = Math.max(0.05, (now - tStart) / 1000);
        let speedBps = 0;
        if (samples.length >= 2) {
          const dt = (now - samples[0].t) / 1000;
          const db = loadedBytes - samples[0].b;
          if (dt >= 0.15 && db >= 0) speedBps = db / dt;
        }
        if (speedBps <= 0 && loadedBytes > 0 && elapsedSec >= 0.3) {
          speedBps = loadedBytes / elapsedSec;
        }
        const remaining = totalBytes > loadedBytes ? totalBytes - loadedBytes : 0;
        const etaSec = speedBps > 1024 && remaining > 0 ? remaining / speedBps : 0;
        return { speedBps, etaSec, elapsedSec };
      },
    };
  }

  function buildProgressSnapshot(stage, phaseText, loaded, total, approxTotal, stats) {
    const effTotal = total > 0 ? total : (approxTotal || 0);
    const pctRaw = effTotal > 0 ? Math.min(99.9, (loaded * 100) / effTotal) : 0;
    const pct = stage === "ready" ? 100 : (stage === "init" ? 99.9 : Number(pctRaw.toFixed(1)));
    const speedStr = stats ? formatSpeed(stats.speedBps) : "";
    const etaStr = stats ? formatEta(stats.etaSec) : "";
    const sizeText = effTotal > 0
      ? `${formatBytes(loaded)} / ${total > 0 ? "" : "~"}${formatBytes(effTotal)}`
      : formatBytes(loaded);
    const parts = [sizeText];
    if (speedStr) parts.push(speedStr);
    if (etaStr) parts.push(`осталось ${etaStr}`);
    const detailText = stage === "init"
      ? "Инициализация Qwen 3 1.7B в оперативной памяти…"
      : (stage === "ready" ? "Модель загружена и готова (100% офлайн)" : parts.join(" · "));
    return {
      stage,
      phaseText,
      loaded,
      total: effTotal,
      exactTotal: total > 0,
      pct,
      pctText: `${pct.toFixed(stage === "ready" ? 0 : 1)}%`,
      sizeText,
      speedBps: stats ? stats.speedBps : 0,
      speedText: speedStr,
      etaSec: stats ? stats.etaSec : 0,
      etaText: etaStr,
      elapsedSec: stats ? stats.elapsedSec : 0,
      detailText,
      label: `${phaseText}: ${detailText} (${pct.toFixed(1)}%)`,
    };
  }

  function emitState(extra) {
    const snap = getStatus();
    if (extra) Object.assign(snap, extra);
    listeners.forEach((fn) => {
      try { fn(snap); } catch (_) {}
    });
  }

  function subscribe(fn) {
    if (typeof fn === "function") listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function getStatus() {
    return {
      loaded: Boolean(wllamaInst && loadedInfo && (typeof wllamaInst.isModelLoaded !== "function" || wllamaInst.isModelLoaded())),
      loading: busyLoading,
      generating: busyGenerating,
      cached: isModelCached(),
      model: loadedInfo ? Object.assign({}, loadedInfo) : null,
      primaryModel: PRIMARY_MODEL,
      progress: lastProgress ? Object.assign({}, lastProgress) : null,
      support: isSupported(),
      cfg: loadConfig(),
    };
  }

  async function fetchCachedRuntimeBlob(urls, mimeType, phaseText, approxBytes, onProgress, signal) {
    let cache = null;
    try {
      if (typeof caches !== "undefined") cache = await caches.open(RT_CACHE_NAME);
    } catch (_) {
      cache = null;
    }

    if (cache) {
      for (const u of urls) {
        try {
          const hit = await cache.match(u);
          if (hit && hit.ok) {
            const ab = await hit.arrayBuffer();
            if (ab.byteLength > 1024) {
              return { blob: new Blob([ab], { type: mimeType }), url: u, fromCache: true };
            }
          }
        } catch (_) {}
      }
    }

    const errs = [];
    for (const u of urls) {
      if (signal && signal.aborted) throw new Error("ABORTED");
      try {
        const resp = await fetch(u, { mode: "cors", signal });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const total = Number(resp.headers.get("content-length")) || 0;
        const tracker = createSpeedTracker(Date.now());
        let lastEmit = 0;
        let bytes;

        if (resp.body && typeof resp.body.getReader === "function") {
          const reader = resp.body.getReader();
          const chunks = [];
          let got = 0;
          while (true) {
            if (signal && signal.aborted) {
              try { reader.cancel(); } catch (_) {}
              throw new Error("ABORTED");
            }
            const step = await reader.read();
            if (step.done) break;
            if (step.value) {
              chunks.push(step.value);
              got += step.value.byteLength;
              const now = Date.now();
              if (onProgress && (now - lastEmit >= 90 || (total > 0 && got >= total))) {
                lastEmit = now;
                const st = tracker.update(got, total || approxBytes);
                onProgress(buildProgressSnapshot("runtime", phaseText, got, total, approxBytes, st));
              }
            }
          }
          bytes = new Uint8Array(got);
          let off = 0;
          for (const c of chunks) { bytes.set(c, off); off += c.byteLength; }
        } else {
          bytes = new Uint8Array(await resp.arrayBuffer());
        }
        if (bytes.byteLength < 1024) throw new Error("Пустой ответ CDN");
        const blob = new Blob([bytes], { type: mimeType });
        if (cache) {
          try {
            await cache.put(u, new Response(bytes.slice().buffer, {
              status: 200,
              headers: { "Content-Type": mimeType, "Content-Length": String(bytes.byteLength) },
            }));
          } catch (_) {}
        }
        return { blob, url: u, fromCache: false };
      } catch (err) {
        if (err && (err.name === "AbortError" || err.message === "ABORTED")) throw new Error("ABORTED");
        errs.push(`${u.split("/")[2]}: ${(err && err.message) || err}`);
      }
    }
    throw new Error(`Не удалось загрузить ${phaseText} (${errs.join("; ")}). Подключите интернет для первой загрузки.`);
  }

  async function ensureRuntime(onProgress, signal, forceCompat) {
    const sup = isSupported();
    if (!sup.ok) {
      throw new Error("Устройство или WebView не поддерживает WebAssembly / Web Workers.");
    }
    const cfg = loadConfig();
    const useCompat = Boolean(forceCompat || cfg.useCompatWasm || !sup.simd);

    if (!wllamaMod) {
      if (onProgress) onProgress(buildProgressSnapshot("runtime", "Шаг 1/3 · Движок JS", 0, 119399, 119399, null));
      const jsRes = await fetchCachedRuntimeBlob(ESM_URLS, "application/javascript", "Шаг 1/3 · Движок JS", 119399, onProgress, signal);
      if (esmBlobUrl) {
        try { URL.revokeObjectURL(esmBlobUrl); } catch (_) {}
      }
      esmBlobUrl = URL.createObjectURL(jsRes.blob);
      try {
        const dynImport = new Function("u", "return import(u);");
        wllamaMod = await dynImport(esmBlobUrl);
      } catch (_) {
        const dynImport = new Function("u", "return import(u);");
        wllamaMod = await dynImport(ESM_URLS[0]);
      }
      if (!wllamaMod || !wllamaMod.Wllama) {
        wllamaMod = null;
        throw new Error("Загруженный модуль @wllama/wllama не содержит класс Wllama.");
      }
    }

    if (!wasmBlobUrl || (useCompat !== Boolean(ensureRuntime._lastCompat))) {
      const wasmUrls = useCompat ? WASM_COMPAT_URLS : WASM_MAIN_URLS;
      const lbl = useCompat ? "Шаг 2/3 · llama.cpp WASM (compat)" : "Шаг 2/3 · llama.cpp WASM";
      if (onProgress) onProgress(buildProgressSnapshot("runtime", lbl, 0, 10838652, 10838652, null));
      const wRes = await fetchCachedRuntimeBlob(wasmUrls, "application/wasm", lbl, 10838652, onProgress, signal);
      if (wasmBlobUrl) {
        try { URL.revokeObjectURL(wasmBlobUrl); } catch (_) {}
      }
      wasmBlobUrl = URL.createObjectURL(wRes.blob);
      ensureRuntime._lastCompat = useCompat;
    }

    return {
      Wllama: wllamaMod.Wllama,
      wasmConfig: {
        default: wasmBlobUrl,
        "single-thread/wllama.wasm": wasmBlobUrl,
      },
      useCompat,
    };
  }

  async function unloadModel() {
    if (wllamaInst) {
      try { await wllamaInst.exit(); } catch (_) {}
      wllamaInst = null;
    }
    loadedInfo = null;
    if (!busyLoading) lastProgress = null;
    emitState();
  }

  function cancelDownload() {
    if (currentLoadAbort) {
      try { currentLoadAbort.abort(); } catch (_) {}
      currentLoadAbort = null;
    }
  }

  /**
   * Download (with real-time MB/GB, %, MB/s & ETA) or load cached Qwen 3 1.7B.
   */
  async function loadPrimaryModel(opts) {
    const o = opts || {};
    const onProgress = typeof o.onProgress === "function" ? o.onProgress : null;
    if (busyLoading) {
      throw new Error("Qwen 3 1.7B уже загружается — дождитесь завершения или нажмите «Отмена».");
    }
    if (busyGenerating) {
      throw new Error("Остановите текущую генерацию перед загрузкой модели.");
    }

    const m = PRIMARY_MODEL;
    busyLoading = true;
    const ac = new AbortController();
    currentLoadAbort = ac;
    if (o.signal) {
      o.signal.addEventListener("abort", () => ac.abort(), { once: true });
    }

    const notify = (p) => {
      lastProgress = p;
      emitState({ progress: p });
      if (onProgress) onProgress(p);
    };

    notify(buildProgressSnapshot("runtime", "Подготовка Qwen 3 1.7B", 0, m.approxBytes, m.approxBytes, null));

    try {
      await unloadModel();
      const rt = await ensureRuntime(notify, ac.signal, false);
      if (ac.signal.aborted) throw new Error("ABORTED");

      const cfg = loadConfig();
      const inst = new rt.Wllama(rt.wasmConfig, {
        suppressNativeLog: true,
        allowOffline: true,
        parallelDownloads: 3,
      });

      const alreadyCached = isModelCached();
      const dlPhase = alreadyCached ? "Загрузка Qwen 3 1.7B из кэша" : "Шаг 3/3 · Скачивание Qwen 3 1.7B";
      const tracker = createSpeedTracker(Date.now());
      let lastEmit = 0;

      notify(buildProgressSnapshot("download", dlPhase, 0, 0, m.approxBytes, null));

      await inst.loadModelFromUrl(m.url, {
        n_ctx: cfg.nCtx,
        n_gpu_layers: 0,
        useCache: true,
        allowOffline: true,
        signal: ac.signal,
        progressCallback: (ev) => {
          const loaded = Math.max(0, Number(ev && ev.loaded) || 0);
          const total = Math.max(0, Number(ev && ev.total) || 0);
          const now = Date.now();
          const done = total > 0 && loaded >= total;
          if (!done && now - lastEmit < 90) return;
          lastEmit = now;
          const st = tracker.update(loaded, total || m.approxBytes);
          if (done) {
            notify(buildProgressSnapshot("init", "Запуск Qwen 3 1.7B", loaded, total, m.approxBytes, st));
          } else {
            notify(buildProgressSnapshot("download", dlPhase, loaded, total, m.approxBytes, st));
          }
        },
      });

      if (ac.signal.aborted) {
        try { await inst.exit(); } catch (_) {}
        throw new Error("ABORTED");
      }

      wllamaInst = inst;
      loadedInfo = Object.assign({}, m, {
        nCtx: cfg.nCtx,
        multithread: typeof inst.isMultithread === "function" ? Boolean(inst.isMultithread()) : false,
        threads: typeof inst.getNumThreads === "function" ? Number(inst.getNumThreads()) || 1 : 1,
        loadedAt: Date.now(),
      });
      markUrlCached(m.url, true);
      notify(buildProgressSnapshot("ready", "Qwen 3 1.7B готова", m.approxBytes, m.approxBytes, m.approxBytes, null));
      return getStatus();
    } catch (err) {
      loadedInfo = null;
      lastProgress = null;
      if (wllamaInst) {
        try { await wllamaInst.exit(); } catch (_) {}
        wllamaInst = null;
      }
      if (err && (err.name === "AbortError" || err.message === "ABORTED")) {
        throw new Error("Загрузка отменена.");
      }
      throw new Error(String((err && err.message) || err || "Ошибка загрузки Qwen 3 1.7B"));
    } finally {
      busyLoading = false;
      currentLoadAbort = null;
      emitState();
    }
  }

  // Compatibility alias
  function loadCatalogModel(_id, opts) {
    return loadPrimaryModel(opts);
  }

  async function clearAllCache() {
    await unloadModel();
    try {
      if (wllamaMod && wllamaMod.CacheManager) {
        const cm = new wllamaMod.CacheManager();
        if (typeof cm.clear === "function") await cm.clear();
      }
    } catch (_) {}
    try {
      if (navigator.storage && typeof navigator.storage.getDirectory === "function") {
        const rootDir = await navigator.storage.getDirectory();
        if (typeof rootDir.removeEntry === "function") {
          try { await rootDir.removeEntry("cache", { recursive: true }); } catch (_) {}
          try { await rootDir.removeEntry("wllama", { recursive: true }); } catch (_) {}
        }
      }
    } catch (_) {}
    try {
      if (typeof caches !== "undefined") await caches.delete(RT_CACHE_NAME);
    } catch (_) {}
    const cfg = loadConfig();
    cfg.cachedUrls = [];
    saveConfig(cfg);
    lastProgress = null;
    emitState();
  }

  function splitThinkLocal(raw) {
    if (root.IllsuionFreeAPI && typeof root.IllsuionFreeAPI.splitThinkTags === "function") {
      const sp = root.IllsuionFreeAPI.splitThinkTags(raw);
      return { content: sp.content || "", reasoning: sp.thinking || sp.reasoning || "" };
    }
    const s = String(raw || "");
    const parts = [];
    const cleaned = s.replace(/<think>([\s\S]*?)<\/think>/gi, (_, inner) => {
      if (inner && inner.trim()) parts.push(inner.trim());
      return "";
    });
    const openIdx = cleaned.search(/<think>/i);
    if (openIdx >= 0) {
      const tail = cleaned.slice(openIdx + 7).trim();
      if (tail) parts.push(tail);
      return { content: cleaned.slice(0, openIdx).trim(), reasoning: parts.join("\n\n").trim() };
    }
    return { content: cleaned.trim(), reasoning: parts.join("\n\n").trim() };
  }

  /**
   * Build clean OpenAI-style chat messages with ZERO app system prompt by default.
   */
  function buildMessages(chatMessages, currentUserText, opts) {
    const o = opts || {};
    const out = [];
    const noSys = o.noSystemPrompt !== false;
    const sys = noSys ? "" : String(o.systemPrompt || "").trim();
    if (sys) out.push({ role: "system", content: sys });

    const limit = Math.max(0, o.historyTurns !== undefined ? Number(o.historyTurns) : 14);
    if (limit > 0 && Array.isArray(chatMessages)) {
      const recent = chatMessages
        .filter((m) => m && !m.streaming && m.text && (m.role === "user" || m.role === "bot"))
        .slice(-(limit + 1));
      for (let i = 0; i < recent.length; i++) {
        const m = recent[i];
        if (i === recent.length - 1 && m.role === "user" && m.text.trim() === String(currentUserText).trim()) continue;
        out.push({
          role: m.role === "user" ? "user" : "assistant",
          content: String(m.text).slice(0, 4000),
        });
      }
    }
    out.push({ role: "user", content: String(currentUserText) });
    return out;
  }

  async function chatComplete(messages, opts) {
    if (!wllamaInst || !loadedInfo) {
      return { ok: false, error: "Qwen 3 1.7B не загружена. Нажмите «⬇ Скачать Qwen 3 1.7B»." };
    }
    if (busyGenerating) {
      return { ok: false, error: "Qwen 3 1.7B уже генерирует ответ." };
    }

    const o = opts || {};
    const cfg = Object.assign({}, loadConfig(), o.cfg || {});
    const onDelta = typeof o.onDelta === "function" ? o.onDelta : null;
    const abortCtrl = o.abortCtrl || null;
    const ac = new AbortController();
    let pollTimer = null;
    if (abortCtrl) {
      pollTimer = setInterval(() => {
        if (abortCtrl.aborted && !ac.signal.aborted) ac.abort();
      }, 80);
    }

    busyGenerating = true;
    emitState();
    const t0 = Date.now();
    let rawContent = "";
    let rawReasoning = "";
    let tokenCount = 0;
    let wasAborted = false;

    try {
      const stream = await wllamaInst.createChatCompletion({
        messages,
        stream: true,
        cache_prompt: true,
        temperature: cfg.temperature,
        top_p: cfg.topP,
        min_p: cfg.minP,
        penalty_repeat: cfg.repeatPenalty,
        max_tokens: cfg.maxTokens,
        chat_template_kwargs: { enable_thinking: Boolean(cfg.enableThinking) },
        signal: ac.signal,
      });
      for await (const chunk of stream) {
        if ((abortCtrl && abortCtrl.aborted) || ac.signal.aborted) {
          wasAborted = true;
          break;
        }
        const delta = chunk && chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
        if (!delta) continue;
        const dc = typeof delta.content === "string" ? delta.content : "";
        const dr = typeof delta.reasoning_content === "string"
          ? delta.reasoning_content
          : (typeof delta.reasoning === "string" ? delta.reasoning : "");
        if (dc) { rawContent += dc; tokenCount++; }
        if (dr) { rawReasoning += dr; tokenCount++; }
        if ((dc || dr) && onDelta) {
          const split = splitThinkLocal(rawContent);
          const fullReason = [rawReasoning.trim(), split.reasoning].filter(Boolean).join("\n\n").trim();
          const elapsed = Math.max(0.05, (Date.now() - t0) / 1000);
          onDelta(split.content, fullReason, { tokens: tokenCount, tokPerSec: tokenCount / elapsed });
        }
      }
    } catch (err) {
      if ((abortCtrl && abortCtrl.aborted) || (err && (err.name === "AbortError" || /abort/i.test(String(err.message || ""))))) {
        wasAborted = true;
      } else {
        return { ok: false, error: `Ошибка генерации llama.cpp: ${(err && err.message) || err}` };
      }
    } finally {
      if (pollTimer) clearInterval(pollTimer);
      busyGenerating = false;
      emitState();
    }

    const elapsedMs = Date.now() - t0;
    const split = splitThinkLocal(rawContent);
    const finalReasoning = [rawReasoning.trim(), split.reasoning].filter(Boolean).join("\n\n").trim();
    const finalText = split.content || (wasAborted ? "*(Генерация остановлена.)*" : "");
    return {
      ok: true,
      text: finalText,
      reasoning: finalReasoning,
      modelName: PRIMARY_MODEL.name,
      modelId: PRIMARY_MODEL.id,
      params: PRIMARY_MODEL.params,
      quant: PRIMARY_MODEL.quant,
      tokens: tokenCount,
      elapsedMs,
      tokPerSec: elapsedMs > 0 ? Number(((tokenCount * 1000) / elapsedMs).toFixed(1)) : 0,
      aborted: wasAborted,
      noSystemPrompt: !messages.some((m) => m.role === "system"),
    };
  }

  root.IllsuionLocalLLM = {
    PRIMARY_MODEL,
    CATALOG,
    DEFAULT_CFG,
    WLLAMA_VER,
    loadConfig,
    saveConfig,
    getCatalogModel,
    isModelCached,
    isSupported,
    formatBytes,
    formatSpeed,
    formatEta,
    createSpeedTracker,
    buildProgressSnapshot,
    getStatus,
    subscribe,
    loadPrimaryModel,
    loadCatalogModel,
    unloadModel,
    cancelDownload,
    clearAllCache,
    buildMessages,
    chatComplete,
  };
})(typeof window !== "undefined" ? window : globalThis);
