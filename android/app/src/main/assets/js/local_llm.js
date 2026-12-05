/**
 * illsuion gpt — On-Device Open-Weight Local LLM Engine (v2.7.0)
 * -----------------------------------------------------------------------------
 * Runs REAL open-weight GGUF language models (Qwen2.5, Qwen3, SmolLM2, Llama 3.2,
 * Gemma 3, LFM 2.5, or ANY user-supplied .gguf URL / phone file) directly on
 * the device via @wllama/wllama (llama.cpp compiled to WebAssembly).
 *
 *   • ZERO API keys, ZERO accounts, ZERO server prompts injected.
 *   • Caches runtime JS/WASM in CacheStorage + GGUF weights in browser OPFS
 *     so once downloaded, inference works 100% OFFLINE (airplane mode).
 *   • Works in Android WebView without SharedArrayBuffer / WebGPU (single-thread
 *     WASM fallback + optional multi-thread SIMD when crossOriginIsolated).
 *   • Supports full streaming token output (tok/s), AbortController stop,
 *     <think>...</think> reasoning parsing, and completely empty system prompt.
 */
(function (root) {
  "use strict";

  const CFG_KEY = "illsuion_local_llm_cfg_v1";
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

  /**
   * Verified public Hugging Face GGUF models (no login, no key, no gating).
   * Users can also paste ANY direct HTTPS .gguf URL or pick a local .gguf file!
   */
  const CATALOG = [
    {
      id: "qwen25-0.5b",
      name: "Qwen 2.5 0.5B Instruct",
      badge: "Рекомендуется",
      params: "0.5B",
      quant: "Q4_K_M",
      sizeMB: 400,
      ramGB: "2+ GB",
      langs: "RU / EN / код",
      hasThink: false,
      repo: "bartowski/Qwen2.5-0.5B-Instruct-GGUF",
      file: "Qwen2.5-0.5B-Instruct-Q4_K_M.gguf",
      url: "https://huggingface.co/bartowski/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/Qwen2.5-0.5B-Instruct-Q4_K_M.gguf",
      note: "Лёгкая, быстрая, уверенно понимает русский и базовый код. Отличный старт на любом смартфоне.",
    },
    {
      id: "qwen3-0.6b",
      name: "Qwen 3 0.6B",
      badge: "💭 Think",
      params: "0.6B",
      quant: "Q4_K_M",
      sizeMB: 480,
      ramGB: "2.5+ GB",
      langs: "RU / EN / код",
      hasThink: true,
      repo: "bartowski/Qwen_Qwen3-0.6B-GGUF",
      file: "Qwen_Qwen3-0.6B-Q4_K_M.gguf",
      url: "https://huggingface.co/bartowski/Qwen_Qwen3-0.6B-GGUF/resolve/main/Qwen_Qwen3-0.6B-Q4_K_M.gguf",
      note: "Современная Qwen 3: компактная, умеет пошаговые рассуждения <think> и хорошо пишет по-русски.",
    },
    {
      id: "lfm25-350m",
      name: "LiquidAI LFM 2.5 350M",
      badge: "Самая лёгкая",
      params: "350M",
      quant: "Q4_K_M",
      sizeMB: 240,
      ramGB: "1.5+ GB",
      langs: "EN / мультияз.",
      hasThink: false,
      repo: "LiquidAI/LFM2.5-350M-GGUF",
      file: "LFM2.5-350M-Q4_K_M.gguf",
      url: "https://huggingface.co/LiquidAI/LFM2.5-350M-GGUF/resolve/main/LFM2.5-350M-Q4_K_M.gguf",
      note: "Минимальный размер и максимальная скорость для слабых устройств.",
    },
    {
      id: "smollm2-360m",
      name: "SmolLM2 360M Instruct",
      badge: "Быстрая",
      params: "360M",
      quant: "Q4_K_M",
      sizeMB: 270,
      ramGB: "1.5+ GB",
      langs: "EN",
      hasThink: false,
      repo: "bartowski/SmolLM2-360M-Instruct-GGUF",
      file: "SmolLM2-360M-Instruct-Q4_K_M.gguf",
      url: "https://huggingface.co/bartowski/SmolLM2-360M-Instruct-GGUF/resolve/main/SmolLM2-360M-Instruct-Q4_K_M.gguf",
      note: "Компактная модель от HuggingFace (лучше всего работает на английском).",
    },
    {
      id: "llama32-1b",
      name: "Llama 3.2 1B Instruct",
      badge: "Meta",
      params: "1B",
      quant: "Q4_K_M",
      sizeMB: 810,
      ramGB: "3+ GB",
      langs: "EN / мультияз.",
      hasThink: false,
      repo: "bartowski/Llama-3.2-1B-Instruct-GGUF",
      file: "Llama-3.2-1B-Instruct-Q4_K_M.gguf",
      url: "https://huggingface.co/bartowski/Llama-3.2-1B-Instruct-GGUF/resolve/main/Llama-3.2-1B-Instruct-Q4_K_M.gguf",
      note: "Популярная 1B модель Meta, оптимизирована под мобильные устройства.",
    },
    {
      id: "gemma3-1b",
      name: "Gemma 3 1B IT",
      badge: "Google",
      params: "1B",
      quant: "Q4_K_M",
      sizeMB: 810,
      ramGB: "3+ GB",
      langs: "RU / EN",
      hasThink: false,
      repo: "bartowski/google_gemma-3-1b-it-GGUF",
      file: "google_gemma-3-1b-it-Q4_K_M.gguf",
      url: "https://huggingface.co/bartowski/google_gemma-3-1b-it-GGUF/resolve/main/google_gemma-3-1b-it-Q4_K_M.gguf",
      note: "Лёгкая модель Google Gemma 3 с хорошей поддержкой русского языка.",
    },
    {
      id: "qwen25-1.5b",
      name: "Qwen 2.5 1.5B Instruct",
      badge: "Умная RU",
      params: "1.5B",
      quant: "Q4_K_M",
      sizeMB: 990,
      ramGB: "4+ GB",
      langs: "RU / EN / код",
      hasThink: false,
      repo: "bartowski/Qwen2.5-1.5B-Instruct-GGUF",
      file: "Qwen2.5-1.5B-Instruct-Q4_K_M.gguf",
      url: "https://huggingface.co/bartowski/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/Qwen2.5-1.5B-Instruct-Q4_K_M.gguf",
      note: "Отличный баланс ума и размера: связный русский, объяснения, Python/JS код.",
    },
    {
      id: "qwen3-1.7b",
      name: "Qwen 3 1.7B",
      badge: "Макс · 💭",
      params: "1.7B",
      quant: "Q4_K_M",
      sizeMB: 1280,
      ramGB: "4.5+ GB",
      langs: "RU / EN / код",
      hasThink: true,
      repo: "bartowski/Qwen_Qwen3-1.7B-GGUF",
      file: "Qwen_Qwen3-1.7B-Q4_K_M.gguf",
      url: "https://huggingface.co/bartowski/Qwen_Qwen3-1.7B-GGUF/resolve/main/Qwen_Qwen3-1.7B-Q4_K_M.gguf",
      note: "Самая сильная офлайн-модель в каталоге с полноценным <think> (требует свободной RAM).",
    },
  ];

  const DEFAULT_CFG = {
    selectedModelId: "qwen25-0.5b",
    customUrl: "",
    nCtx: 2048,
    temperature: 0.7,
    topP: 0.9,
    minP: 0.05,
    repeatPenalty: 1.12,
    maxTokens: 1024,
    historyTurns: 12,
    enableThinking: false,
    useCompatWasm: false,
    cachedUrls: [],
  };

  let wllamaMod = null;
  let wllamaInst = null;
  let wasmBlobUrl = null;
  let esmBlobUrl = null;
  let loadedInfo = null; // { id, name, url, sizeMB, source: "catalog"|"url"|"file", nCtx, multithread, threads }
  let busyLoading = false;
  let busyGenerating = false;
  let currentLoadAbort = null;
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
    const raw = lsGet(CFG_KEY, {});
    const cfg = Object.assign({}, DEFAULT_CFG, raw || {});
    if (!Array.isArray(cfg.cachedUrls)) cfg.cachedUrls = [];
    cfg.nCtx = Math.max(512, Math.min(8192, Math.round(Number(cfg.nCtx) || 2048)));
    cfg.temperature = Math.max(0, Math.min(2, Number.isFinite(Number(cfg.temperature)) ? Number(cfg.temperature) : 0.7));
    cfg.topP = Math.max(0.1, Math.min(1, Number.isFinite(Number(cfg.topP)) ? Number(cfg.topP) : 0.9));
    cfg.repeatPenalty = Math.max(1, Math.min(2, Number.isFinite(Number(cfg.repeatPenalty)) ? Number(cfg.repeatPenalty) : 1.12));
    cfg.maxTokens = Math.max(32, Math.min(4096, Math.round(Number(cfg.maxTokens) || 1024)));
    cfg.historyTurns = Math.max(0, Math.min(24, Math.round(Number(cfg.historyTurns) || 12)));
    return cfg;
  }

  function saveConfig(cfg) {
    lsSet(CFG_KEY, cfg);
  }

  function getCatalogModel(id) {
    return CATALOG.find((m) => m.id === id) || null;
  }

  function markUrlCached(url, isCached) {
    if (!url) return;
    const cfg = loadConfig();
    const set = new Set(cfg.cachedUrls || []);
    if (isCached) set.add(url);
    else set.delete(url);
    cfg.cachedUrls = Array.from(set);
    saveConfig(cfg);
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

  function detectWasmSimd() {
    try {
      // Minimal valid WASM module containing a v128.const SIMD instruction
      return typeof WebAssembly === "object" && WebAssembly.validate(
        new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])
      );
    } catch (_) {
      return false;
    }
  }

  function validateGgufUrl(raw) {
    try {
      const u = new URL(String(raw || "").trim());
      return u.protocol === "https:" && Boolean(u.hostname);
    } catch (_) {
      return false;
    }
  }

  function formatBytes(n) {
    const b = Number(n) || 0;
    if (b >= 1073741824) return `${(b / 1073741824).toFixed(2)} GB`;
    if (b >= 1048576) return `${(b / 1048576).toFixed(1)} MB`;
    if (b >= 1024) return `${Math.round(b / 1024)} KB`;
    return `${b} B`;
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
      model: loadedInfo ? Object.assign({}, loadedInfo) : null,
      support: isSupported(),
      cfg: loadConfig(),
    };
  }

  /**
   * Fetch and permanently cache a runtime asset (wllama ESM or WASM) in CacheStorage
   * so that once downloaded, local LLM boots 100% offline.
   */
  async function fetchCachedRuntimeBlob(urls, mimeType, label, onProgress, signal) {
    let cache = null;
    try {
      if (typeof caches !== "undefined") cache = await caches.open(RT_CACHE_NAME);
    } catch (_) {
      cache = null;
    }

    // 1. Try offline cache first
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

    // 2. Download from CDN mirrors with streaming progress
    const errs = [];
    for (const u of urls) {
      if (signal && signal.aborted) throw new Error("ABORTED");
      try {
        const resp = await fetch(u, { mode: "cors", signal });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const total = Number(resp.headers.get("content-length")) || 0;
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
              if (onProgress) {
                onProgress({
                  stage: "runtime",
                  label,
                  loaded: got,
                  total,
                  pct: total > 0 ? Math.min(99, Math.round((got * 100) / total)) : 35,
                });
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
    throw new Error(`Не удалось загрузить движок ${label} (${errs.join("; ")}). Подключите интернет для первой загрузки.`);
  }

  async function ensureRuntime(onProgress, signal, forceCompat) {
    const sup = isSupported();
    if (!sup.ok) {
      throw new Error("Это устройство / WebView не поддерживает WebAssembly или Web Workers.");
    }
    const cfg = loadConfig();
    const useCompat = Boolean(forceCompat || cfg.useCompatWasm || !sup.simd);

    if (!wllamaMod) {
      if (onProgress) onProgress({ stage: "runtime", label: "llama.cpp JS (119 KB)", loaded: 0, total: 119399, pct: 5 });
      const jsRes = await fetchCachedRuntimeBlob(ESM_URLS, "application/javascript", "llama.cpp JS", onProgress, signal);
      if (esmBlobUrl) {
        try { URL.revokeObjectURL(esmBlobUrl); } catch (_) {}
      }
      esmBlobUrl = URL.createObjectURL(jsRes.blob);
      try {
        // Use indirect dynamic import so older parsers don't choke & CSP/file:// stays clean
        const dynImport = new Function("u", "return import(u);");
        wllamaMod = await dynImport(esmBlobUrl);
      } catch (blobErr) {
        // Fallback: direct HTTPS ESM import if Blob import blocked by WebView policy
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
      const lbl = useCompat ? "llama.cpp WASM compat" : "llama.cpp WASM (~10 MB, 1 раз)";
      if (onProgress) onProgress({ stage: "runtime", label: lbl, loaded: 0, total: 10838652, pct: 10 });
      const wRes = await fetchCachedRuntimeBlob(wasmUrls, "application/wasm", lbl, onProgress, signal);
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
    emitState();
  }

  function cancelDownload() {
    if (currentLoadAbort) {
      try { currentLoadAbort.abort(); } catch (_) {}
      currentLoadAbort = null;
    }
  }

  async function loadModelInternal(meta, loaderFn, opts) {
    const o = opts || {};
    const onProgress = typeof o.onProgress === "function" ? o.onProgress : null;
    if (busyLoading) {
      throw new Error("Модель уже загружается — дождитесь завершения или нажмите «Отмена».");
    }
    if (busyGenerating) {
      throw new Error("Остановите текущую генерацию перед сменой модели.");
    }

    busyLoading = true;
    const ac = new AbortController();
    currentLoadAbort = ac;
    if (o.signal) {
      o.signal.addEventListener("abort", () => ac.abort(), { once: true });
    }
    emitState({ loadStage: "runtime", loadPct: 0, loadLabel: `Подготовка ${meta.name}…` });

    const notify = (p) => {
      emitState({ loadStage: p.stage, loadPct: p.pct, loadLabel: p.label, loadLoaded: p.loaded, loadTotal: p.total });
      if (onProgress) onProgress(p);
    };

    try {
      await unloadModel();
      const rt = await ensureRuntime(notify, ac.signal, false);
      if (ac.signal.aborted) throw new Error("ABORTED");

      const cfg = loadConfig();
      const inst = new rt.Wllama(rt.wasmConfig, {
        suppressNativeLog: true,
        allowOffline: true,
        parallelDownloads: 2,
      });

      const loadParams = {
        n_ctx: cfg.nCtx,
        n_gpu_layers: 0,
        useCache: true,
        allowOffline: true,
        signal: ac.signal,
        progressCallback: (ev) => {
          const loaded = Number(ev && ev.loaded) || 0;
          const total = Number(ev && ev.total) || (meta.sizeMB ? meta.sizeMB * 1048576 : 0);
          const pct = total > 0 ? Math.min(99, Math.round((loaded * 100) / total)) : 20;
          notify({
            stage: "download",
            label: total > 0
              ? `Скачивание ${meta.name}: ${formatBytes(loaded)} / ${formatBytes(total)} (${pct}%)`
              : `Загрузка ${meta.name}: ${formatBytes(loaded)}`,
            loaded,
            total,
            pct,
          });
        },
      };

      notify({ stage: "download", label: `Загружаю ${meta.name} (кэш OPFS / Hugging Face)…`, loaded: 0, total: 0, pct: 12 });
      await loaderFn(inst, loadParams);
      if (ac.signal.aborted) {
        try { await inst.exit(); } catch (_) {}
        throw new Error("ABORTED");
      }

      wllamaInst = inst;
      loadedInfo = Object.assign({}, meta, {
        nCtx: cfg.nCtx,
        multithread: typeof inst.isMultithread === "function" ? Boolean(inst.isMultithread()) : false,
        threads: typeof inst.getNumThreads === "function" ? Number(inst.getNumThreads()) || 1 : 1,
        loadedAt: Date.now(),
      });
      if (meta.url) markUrlCached(meta.url, true);
      if (meta.source === "catalog" && meta.id) {
        cfg.selectedModelId = meta.id;
        saveConfig(cfg);
      } else if (meta.source === "url" && meta.url) {
        cfg.customUrl = meta.url;
        saveConfig(cfg);
      }
      notify({ stage: "ready", label: `${meta.name} готова к работе (офлайн)!`, loaded: 1, total: 1, pct: 100 });
      return getStatus();
    } catch (err) {
      loadedInfo = null;
      if (wllamaInst) {
        try { await wllamaInst.exit(); } catch (_) {}
        wllamaInst = null;
      }
      if (err && (err.name === "AbortError" || err.message === "ABORTED")) {
        throw new Error("Загрузка отменена.");
      }
      const msg = String((err && err.message) || err || "Ошибка загрузки GGUF-модели");
      throw new Error(msg);
    } finally {
      busyLoading = false;
      currentLoadAbort = null;
      emitState();
    }
  }

  async function loadCatalogModel(modelId, opts) {
    const m = getCatalogModel(modelId);
    if (!m) throw new Error(`Модель «${modelId}» не найдена в каталоге.`);
    return loadModelInternal(
      {
        id: m.id,
        name: m.name,
        params: m.params,
        quant: m.quant,
        sizeMB: m.sizeMB,
        hasThink: Boolean(m.hasThink),
        url: m.url,
        file: m.file,
        source: "catalog",
      },
      (inst, params) => inst.loadModelFromUrl(m.url, params),
      opts
    );
  }

  async function loadCustomUrl(url, opts) {
    const clean = String(url || "").trim();
    if (!validateGgufUrl(clean)) {
      throw new Error("Укажите корректную прямую HTTPS-ссылку на .gguf файл (например https://huggingface.co/.../resolve/main/model.gguf).");
    }
    const fname = decodeURIComponent(clean.split("/").pop().split("?")[0] || "custom.gguf");
    return loadModelInternal(
      {
        id: "custom-url",
        name: fname.replace(/\.gguf$/i, ""),
        params: "GGUF",
        quant: "custom",
        sizeMB: 0,
        hasThink: /qwen3|r1|think|reason/i.test(fname),
        url: clean,
        file: fname,
        source: "url",
      },
      (inst, params) => inst.loadModelFromUrl(clean, params),
      opts
    );
  }

  async function loadLocalFile(file, opts) {
    if (!file || typeof file.slice !== "function") {
      throw new Error("Выберите корректный .gguf файл с устройства.");
    }
    const fname = String(file.name || "local.gguf");
    if (!/\.gguf$/i.test(fname)) {
      throw new Error("Поддерживаются только файлы в формате .gguf (llama.cpp).");
    }
    return loadModelInternal(
      {
        id: "local-file",
        name: fname.replace(/\.gguf$/i, ""),
        params: "GGUF",
        quant: "файл",
        sizeMB: Math.round((file.size || 0) / 1048576),
        hasThink: /qwen3|r1|think|reason/i.test(fname),
        url: "",
        file: fname,
        source: "file",
      },
      (inst, params) => inst.loadModel([file], params),
      opts
    );
  }

  async function listCached() {
    try {
      if (wllamaInst && wllamaInst.cacheManager && typeof wllamaInst.cacheManager.list === "function") {
        const items = await wllamaInst.cacheManager.list();
        return Array.isArray(items) ? items : [];
      }
      if (wllamaMod && wllamaMod.CacheManager) {
        const cm = new wllamaMod.CacheManager();
        if (typeof cm.list === "function") {
          const items = await cm.list();
          return Array.isArray(items) ? items : [];
        }
      }
    } catch (_) {}
    // Lightweight fallback from localStorage bookmark list
    const cfg = loadConfig();
    return (cfg.cachedUrls || []).map((u) => {
      const cat = CATALOG.find((m) => m.url === u);
      return {
        name: (cat && cat.file) || u.split("/").pop(),
        url: u,
        size: cat ? cat.sizeMB * 1048576 : 0,
        estimated: true,
      };
    });
  }

  async function clearAllCache() {
    await unloadModel();
    try {
      if (wllamaMod && wllamaMod.CacheManager) {
        const cm = new wllamaMod.CacheManager();
        if (typeof cm.clear === "function") await cm.clear();
      }
    } catch (_) {}
    // Also clean OPFS /cache directory if accessible directly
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
    emitState();
  }

  async function deleteCachedModel(urlOrName) {
    if (loadedInfo && (loadedInfo.url === urlOrName || loadedInfo.file === urlOrName)) {
      await unloadModel();
    }
    try {
      const cm = (wllamaInst && wllamaInst.cacheManager) || (wllamaMod && wllamaMod.CacheManager ? new wllamaMod.CacheManager() : null);
      if (cm && typeof cm.delete === "function") {
        await cm.delete(urlOrName);
      }
    } catch (_) {}
    markUrlCached(urlOrName, false);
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
   * Build clean OpenAI-style chat messages WITHOUT injecting any hidden system prompt
   * unless caller explicitly passes a non-empty systemPrompt with noSystemPrompt === false.
   */
  function buildMessages(chatMessages, currentUserText, opts) {
    const o = opts || {};
    const out = [];
    const noSys = o.noSystemPrompt !== false;
    const sys = noSys ? "" : String(o.systemPrompt || "").trim();
    if (sys) out.push({ role: "system", content: sys });

    const limit = Math.max(0, o.historyTurns !== undefined ? Number(o.historyTurns) : 12);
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

  /**
   * Run streaming chat completion on the currently loaded local GGUF model.
   */
  async function chatComplete(messages, opts) {
    if (!wllamaInst || !loadedInfo) {
      return { ok: false, error: "Локальная GGUF-модель не загружена. Откройте «Модели (GGUF)» и скачайте модель." };
    }
    if (busyGenerating) {
      return { ok: false, error: "Локальная модель уже генерирует ответ." };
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
      const req = {
        messages,
        stream: true,
        cache_prompt: true,
        temperature: cfg.temperature,
        top_p: cfg.topP,
        min_p: cfg.minP,
        penalty_repeat: cfg.repeatPenalty,
        max_tokens: cfg.maxTokens,
        signal: ac.signal,
      };
      if (loadedInfo.hasThink) {
        req.chat_template_kwargs = { enable_thinking: Boolean(cfg.enableThinking) };
      }

      const stream = await wllamaInst.createChatCompletion(req);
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
        if (dc) {
          rawContent += dc;
          tokenCount++;
        }
        if (dr) {
          rawReasoning += dr;
          tokenCount++;
        }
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
        return {
          ok: false,
          error: `Ошибка генерации llama.cpp: ${(err && err.message) || err}`,
        };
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
      modelName: loadedInfo.name,
      modelId: loadedInfo.id,
      params: loadedInfo.params,
      quant: loadedInfo.quant,
      tokens: tokenCount,
      elapsedMs,
      tokPerSec: elapsedMs > 0 ? Number(((tokenCount * 1000) / elapsedMs).toFixed(1)) : 0,
      aborted: wasAborted,
      noSystemPrompt: !messages.some((m) => m.role === "system"),
    };
  }

  root.IllsuionLocalLLM = {
    CATALOG,
    DEFAULT_CFG,
    WLLAMA_VER,
    loadConfig,
    saveConfig,
    getCatalogModel,
    isSupported,
    validateGgufUrl,
    formatBytes,
    getStatus,
    subscribe,
    loadCatalogModel,
    loadCustomUrl,
    loadLocalFile,
    unloadModel,
    cancelDownload,
    listCached,
    deleteCachedModel,
    clearAllCache,
    buildMessages,
    chatComplete,
  };
})(typeof window !== "undefined" ? window : globalThis);
