/**
 * illsuion gpt — UI Controller, Cloud DB Sync & Chat Application
 */
(function () {
  "use strict";

  const APP_CFG = Object.assign(
    {
      edition: "user",
      isAdmin: false,
      appName: "illsuion gpt",
      version: "2.7.0",
      versionCode: 10,
      defaultRepo: "tndndnp-sudo/arenaaiai",
      defaultBranch: "arena/18f50696-arenaaiai",
      defaultDbPath: "db/knowledge_base.json",
      versionPath: "db/version.json",
      maxGptTokens: 10000,
    },
    window.__ILLSUION_CONFIG__ || {}
  );

  const cloudSync = window.IllsuionCloud || null;
  const unlimitedDB = window.IllsuionDB || null;
  const forceUpdater = window.IllsuionUpdater || null;
  const chatMemory = window.IllsuionMemory || null;

  // Hide app chrome during Admin boot so the lock screen appears without flashing chat UI
  const appRootEl = document.querySelector(".app");
  if (APP_CFG.isAdmin && appRootEl) {
    appRootEl.classList.add("admin-boot-hidden");
  }

  const STORAGE_KEYS = {
    chats: "iskra_chats_v1",
    activeChat: "iskra_active_chat_v1",
    customKB: "iskra_custom_kb_v1",
    cloudKB: "illsuion_cloud_kb_v1",
    syncCfg: "illsuion_sync_cfg_v1",
    theme: "illsuion_theme_v2",
    mode: "iskra_mode_v1",
    userName: "iskra_user_name_v1",
    userMemory: "illsuion_user_memory_v1",
    gptOpts: "illsuion_gpt_opts_v3",
    netEnabled: "iskra_net_enabled_v1",
    reasoning: "illsuion_reasoning_v1",
    apiRag: "illsuion_api_rag_v1",
    autoTried: "illsuion_auto_tried_v1",
  };

  function persistHeavy(key, val) {
    if (unlimitedDB && unlimitedDB.isIndexedDbActive()) {
      return unlimitedDB.set(key, val);
    }
    return lsSet(key, val);
  }

  let dbQuotaCache = { usageBytes: 0, quotaBytes: 0, unlimited: false, persistent: false };
  async function refreshDbQuota() {
    if (!unlimitedDB) return dbQuotaCache;
    try {
      const est = await unlimitedDB.estimate();
      dbQuotaCache = Object.assign({}, dbQuotaCache, est);
    } catch (_) {}
    return dbQuotaCache;
  }

  // Safe localStorage wrapper (never crashes in restricted WebViews)
  function lsGet(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }
  function lsSet(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
      return true;
    } catch (_) {
      return false;
    }
  }

  function escHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // ---------- Safe Lightweight Markdown Renderer ----------
  function renderInline(raw) {
    let s = escHtml(raw);
    // Inline code `...` (protect before links/bold/italic)
    const codes = [];
    s = s.replace(/`([^`\n]+)`/g, (_, inner) => {
      const idx = codes.length;
      codes.push(`<code class="inline-code">${inner}</code>`);
      return `\u0001C${idx}\u0001`;
    });
    // Safe HTTPS Markdown links [label](https://...) -> copyable button (never navigates privileged file:// WebView!)
    const links = [];
    s = s.replace(/\[([^\]\n]{1,120})\]\((https:\/\/[^)\s]+)\)/g, (_, label, rawUrl) => {
      const idx = links.length;
      const safeUrl = rawUrl.replace(/&amp;/g, "&");
      links.push(
        `<button type="button" class="ext-link" data-copy-url="${encodeURIComponent(safeUrl)}" title="Нажмите, чтобы скопировать ссылку: ${escHtml(safeUrl)}">${label} ↗</button>`
      );
      return `\u0001L${idx}\u0001`;
    });
    // Spoilers ||...||
    s = s.replace(/\|\|([^|\n]+)\|\|/g, '<span class="spoiler" title="Нажмите, чтобы показать">$1</span>');
    // Bold **...**
    s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    // Italic *...*
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
    // Restore links & inline code
    s = s.replace(/\u0001L(\d+)\u0001/g, (_, idx) => links[Number(idx)] || "");
    s = s.replace(/\u0001C(\d+)\u0001/g, (_, idx) => codes[Number(idx)] || "");
    return s;
  }

  function renderMarkdown(md) {
    const text = String(md || "").replace(/\r\n/g, "\n");
    const blocks = [];
    const fenceRe = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
    let last = 0;
    let m;
    while ((m = fenceRe.exec(text)) !== null) {
      if (m.index > last) blocks.push({ type: "text", content: text.slice(last, m.index) });
      blocks.push({ type: "code", lang: m[1] || "text", content: m[2].replace(/\n$/, "") });
      last = m.index + m[0].length;
    }
    if (last < text.length) blocks.push({ type: "text", content: text.slice(last) });

    let html = "";
    for (const blk of blocks) {
      if (blk.type === "code") {
        const encoded = encodeURIComponent(blk.content);
        html +=
          `<div class="code-block">` +
          `<div class="code-head"><span>${escHtml(blk.lang)}</span>` +
          `<button class="code-copy-btn" data-copy="${encoded}">Копировать</button></div>` +
          `<pre><code>${escHtml(blk.content)}</code></pre></div>`;
        continue;
      }

      const lines = blk.content.split("\n");
      let inUl = false;
      let inOl = false;
      let para = [];

      const flushPara = () => {
        if (para.length) {
          html += `<p>${para.map(renderInline).join("<br>")}</p>`;
          para = [];
        }
      };
      const closeLists = () => {
        if (inUl) { html += "</ul>"; inUl = false; }
        if (inOl) { html += "</ol>"; inOl = false; }
      };

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) {
          flushPara();
          closeLists();
          continue;
        }
        const ulM = line.match(/^\s*[-*•]\s+(.+)$/);
        if (ulM) {
          flushPara();
          if (inOl) { html += "</ol>"; inOl = false; }
          if (!inUl) { html += "<ul>"; inUl = true; }
          html += `<li>${renderInline(ulM[1])}</li>`;
          continue;
        }
        const olM = line.match(/^\s*\d+\.\s+(.+)$/);
        if (olM) {
          flushPara();
          if (inUl) { html += "</ul>"; inUl = false; }
          if (!inOl) { html += "<ol>"; inOl = true; }
          html += `<li>${renderInline(olM[1])}</li>`;
          continue;
        }
        closeLists();
        para.push(trimmed);
      }
      flushPara();
      closeLists();
    }
    return html;
  }

  // ---------- Clipboard Helper (works in Android WebView & file://) ----------
  function copyText(str) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(str).then(() => showToast("Скопировано")).catch(() => fallbackCopy(str));
    } else {
      fallbackCopy(str);
    }
  }
  function fallbackCopy(str) {
    const ta = document.createElement("textarea");
    ta.value = str;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); showToast("Скопировано"); } catch (_) {}
    document.body.removeChild(ta);
  }

  // ---------- Toast ----------
  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2000);
  }

  // ---------- Initialize Neural Engines ----------
  const bundle = window.__ISKRA_MODEL__;
  if (!bundle) {
    document.body.innerHTML =
      '<div style="padding:32px;font-family:sans-serif;text-align:center">' +
      '<h2>Не найден файл весов model/model_bundle.js</h2>' +
      '<p>Запустите <code>python3 train.py</code> для обучения и экспорта модели.</p></div>';
    return;
  }

  const encoder = new window.IskraNeural.SemanticEncoderEngine(bundle.encoder, bundle.kb);
  const miniGpt = new window.IskraNeural.MiniGPTEngine(bundle.minigpt);
  const report = bundle.report;

  const DEFAULT_GPT_OPTS = {
    temperature: 0.50,
    topK: 16,
    topP: 0.85,
    maxTokens: APP_CFG.maxGptTokens || 10000,
    ignoreEos: false,
    guardEnabled: true,
  };

  function loadInitialUserMemory() {
    const legacyName = lsGet(STORAGE_KEYS.userName, "");
    const raw = lsGet(STORAGE_KEYS.userMemory, null);
    if (!chatMemory) return { name: legacyName || "" };
    const mem = chatMemory.ensureGlobalMemory(raw);
    if (!mem.name && legacyName) mem.name = String(legacyName);
    return mem;
  }

  function saveUserMemory() {
    if (!state.userMemory) return;
    if (state.userMemory.name && state.userMemory.name !== state.userName) {
      state.userName = state.userMemory.name;
      lsSet(STORAGE_KEYS.userName, state.userName);
    }
    lsSet(STORAGE_KEYS.userMemory, state.userMemory);
    persistHeavy(STORAGE_KEYS.userMemory, state.userMemory);
  }

  function loadInitialCloudDb() {
    const raw = lsGet(STORAGE_KEYS.cloudKB, null);
    if (!cloudSync) return { schema: 1, version: 0, note: "", disabled_base_ids: [], overrides: {}, entries: [] };
    return raw ? cloudSync.hydrateDbPrototypes(raw, encoder) : cloudSync.emptyDb();
  }

  function loadInitialSyncCfg() {
    return Object.assign(
      {
        repo: APP_CFG.defaultRepo,
        branch: APP_CFG.defaultBranch,
        path: APP_CFG.defaultDbPath,
      },
      lsGet(STORAGE_KEYS.syncCfg, {})
    );
  }

  // ---------- App State ----------
  let state = {
    chats: lsGet(STORAGE_KEYS.chats, []),
    activeChatId: lsGet(STORAGE_KEYS.activeChat, null),
    customKB: lsGet(STORAGE_KEYS.customKB, []),
    cloudDb: loadInitialCloudDb(),
    syncCfg: loadInitialSyncCfg(),
    syncingCloud: false,
    theme: lsGet(STORAGE_KEYS.theme, "dark"),
    mode: lsGet(STORAGE_KEYS.mode, "hybrid"), // "hybrid" | "gpt" | "api"
    internetEnabled: lsGet(STORAGE_KEYS.netEnabled, true),
    reasoningEnabled: lsGet(STORAGE_KEYS.reasoning, true),
    apiLocalRag: lsGet(STORAGE_KEYS.apiRag, true),
    userName: lsGet(STORAGE_KEYS.userName, ""),
    userMemory: loadInitialUserMemory(),
    gptOpts: Object.assign({}, DEFAULT_GPT_OPTS, lsGet(STORAGE_KEYS.gptOpts, {})),
    generating: false,
    abortCtrl: null,
    clearArmed: false,
  };
  if (state.userMemory && state.userMemory.name && !state.userName) {
    state.userName = state.userMemory.name;
  }
  state.gptOpts.maxTokens = Math.max(8, Math.min(10000, Math.round(Number(state.gptOpts.maxTokens) || 10000)));
  if (state.gptOpts.guardEnabled === undefined) state.gptOpts.guardEnabled = true;

  // Semantic Knowledge Graph & Multi-Hop Reasoner (v2.4)
  const reasoner = window.IllsuionReasoner ? window.IllsuionReasoner.createReasoner(encoder) : null;
  function invalidateReasoner() {
    if (reasoner) reasoner.invalidate();
  }

  function getMergedCustomKB() {
    const cloudEntries = (state.cloudDb && Array.isArray(state.cloudDb.entries)) ? state.cloudDb.entries : [];
    return [...cloudEntries, ...state.customKB];
  }

  function getPredictOpts() {
    return {
      disabledBaseIds: (state.cloudDb && state.cloudDb.disabled_base_ids) || [],
      baseOverrides: (state.cloudDb && state.cloudDb.overrides) || {},
    };
  }

  function updateCloudUi() {
    const badge = document.getElementById("cloudBadge");
    const db = state.cloudDb || {};
    if (badge) {
      const cnt = (db.entries || []).length;
      badge.textContent = db.version > 0 ? `v${db.version}·${cnt}` : (cnt ? String(cnt) : "—");
    }
    const banner = document.getElementById("cloudNoteBanner");
    if (banner) {
      const note = String(db.note || "").trim();
      if (note) {
        banner.textContent = note;
        banner.style.display = "block";
      } else {
        banner.style.display = "none";
      }
    }
  }

  function setCloudDb(nextDb) {
    state.cloudDb = cloudSync ? cloudSync.hydrateDbPrototypes(nextDb, encoder) : nextDb;
    persistHeavy(STORAGE_KEYS.cloudKB, state.cloudDb);
    invalidateReasoner();
    updateCloudUi();
  }

  async function pullCloudDb(opts) {
    if (!cloudSync) return { ok: false, error: "Модуль синхронизации недоступен." };
    if (!state.internetEnabled && !(opts && opts.force)) {
      return { ok: false, error: "Офлайн-режим: включите «Сеть» для обновления базы с GitHub." };
    }
    const btn = document.getElementById("btnSyncCloud");
    state.syncingCloud = true;
    if (btn) btn.classList.add("syncing");
    try {
      const sc = (opts && opts.syncCfg) || state.syncCfg;
      const res = await cloudSync.pullFromGitHub(sc, {
        encoder,
        preferApi: Boolean(opts && opts.preferApi),
        token: opts && opts.token ? opts.token : "",
      });
      if (res.ok && res.db) {
        setCloudDb(res.db);
      }
      return res;
    } finally {
      state.syncingCloud = false;
      if (btn) btn.classList.remove("syncing");
    }
  }

  function ensureActiveChat() {
    let chat = state.chats.find((c) => c.id === state.activeChatId);
    if (!chat) {
      if (state.chats.length > 0) {
        chat = state.chats[0];
      } else {
        chat = createChatObj();
        state.chats.unshift(chat);
      }
      state.activeChatId = chat.id;
      saveChats();
    }
    return chat;
  }

  function createChatObj() {
    return {
      id: "c_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7),
      title: "Новый чат",
      updatedAt: Date.now(),
      lastEntryId: null,
      messages: [],
    };
  }

  function saveChats() {
    // Unlimited chat history when IndexedDB is active; fallback cap only for localStorage
    if (!(unlimitedDB && unlimitedDB.isIndexedDbActive()) && state.chats.length > 40) {
      state.chats = state.chats.slice(0, 40);
    }
    persistHeavy(STORAGE_KEYS.chats, state.chats);
    lsSet(STORAGE_KEYS.activeChat, state.activeChatId);
  }

  // ---------- DOM Refs ----------
  const sidebar = document.getElementById("sidebar");
  const sidebarBackdrop = document.getElementById("sidebarBackdrop");
  const chatListEl = document.getElementById("chatList");
  const chatScroll = document.getElementById("chatScroll");
  const welcomeView = document.getElementById("welcomeView");
  const chatContainer = document.getElementById("chatContainer");
  const inputBox = document.getElementById("inputBox");
  const btnSend = document.getElementById("btnSend");
  const iconSend = document.getElementById("iconSend");
  const iconStop = document.getElementById("iconStop");
  const modeHybridBtn = document.getElementById("modeHybrid");
  const modeLocalBtn = document.getElementById("modeLocal");
  const modeGptBtn = document.getElementById("modeGpt");
  const modeApiBtn = document.getElementById("modeApi");
  const gptControls = document.getElementById("gptControls");
  const localLlmControls = document.getElementById("localLlmControls");
  const localLlmDot = document.getElementById("localLlmDot");
  const localLlmStatusText = document.getElementById("localLlmStatusText");
  const btnLocalPickQuick = document.getElementById("btnLocalPickQuick");
  const btnLocalUnloadQuick = document.getElementById("btnLocalUnloadQuick");
  const localLlmProgWrap = document.getElementById("localLlmProgWrap");
  const localLlmProgFill = document.getElementById("localLlmProgFill");
  const localLlmProgLabel = document.getElementById("localLlmProgLabel");
  const btnLocalCancelQuick = document.getElementById("btnLocalCancelQuick");
  const localLlmSysPill = document.getElementById("localLlmSysPill");
  const localLlmMetaQuick = document.getElementById("localLlmMetaQuick");
  const localLlmSideBadge = document.getElementById("localLlmSideBadge");
  const apiControls = document.getElementById("apiControls");
  const apiProviderQuick = document.getElementById("apiProviderQuick");
  const apiModelQuick = document.getElementById("apiModelQuick");
  const btnApiRefreshQuick = document.getElementById("btnApiRefreshQuick");
  const btnApiSettingsQuick = document.getElementById("btnApiSettingsQuick");
  const apiKeyStatusPill = document.getElementById("apiKeyStatusPill");
  const apiLimitQuick = document.getElementById("apiLimitQuick");
  const apiSideBadge = document.getElementById("apiSideBadge");
  const composerHint = document.getElementById("composerHint");
  const customCountBadge = document.getElementById("customCountBadge");
  const statusParams = document.getElementById("statusParams");
  const btnNetToggle = document.getElementById("btnNetToggle");
  const netToggleLabel = document.getElementById("netToggleLabel");
  const webLearner = window.IskraWebLearner || null;
  const freeApi = window.IllsuionFreeAPI || null;
  const localLlm = window.IllsuionLocalLLM || null;
  state.apiCfg = freeApi ? freeApi.loadConfig() : null;
  let autoLearner = null;
  let autoSnap = null;

  const SPARK_SVG =
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">' +
    '<path d="M12 2L14.8 9.2L22 12L14.8 14.8L12 22L9.2 14.8L2 12L9.2 9.2L12 2Z"/></svg>';

  // ---------- Theme ----------
  function applyTheme(t) {
    state.theme = t === "light" ? "light" : "dark";
    const isDark = state.theme === "dark";
    document.documentElement.setAttribute("data-theme", state.theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute("content", isDark ? "#0e1015" : "#F7F6F2");
    const sunEl = document.getElementById("iconSun");
    const moonEl = document.getElementById("iconMoon");
    if (sunEl) sunEl.style.display = isDark ? "block" : "none";
    if (moonEl) moonEl.style.display = isDark ? "none" : "block";
    if (window.IllsuionNative && typeof window.IllsuionNative.setSystemBars === "function") {
      try { window.IllsuionNative.setSystemBars(isDark); } catch (_) {}
    }
    lsSet(STORAGE_KEYS.theme, state.theme);
  }

  // ---------- Internet Access Toggle ----------
  function applyInternet(enabled) {
    state.internetEnabled = Boolean(enabled);
    lsSet(STORAGE_KEYS.netEnabled, state.internetEnabled);
    if (btnNetToggle) {
      const osOnline = typeof navigator === "undefined" || navigator.onLine !== false;
      const active = state.internetEnabled && osOnline;
      btnNetToggle.classList.toggle("online", active);
      btnNetToggle.setAttribute("aria-pressed", String(state.internetEnabled));
      if (netToggleLabel) {
        netToggleLabel.textContent = !state.internetEnabled ? "Офлайн" : (osOnline ? "Сеть" : "Нет сети");
      }
      btnNetToggle.title = !state.internetEnabled
        ? "Интернет отключён (нажмите, чтобы разрешить /Learn_how)"
        : osOnline
          ? "Интернет включён: команда /Learn_how доступна (нажмите для офлайн-режима)"
          : "Интернет разрешён, но устройство сейчас без сети";
    }
    const brandSub = document.getElementById("brandSub");
    if (brandSub) {
      const hasLocal = Boolean(localLlm && localLlm.getStatus().loaded);
      brandSub.textContent = state.internetEnabled
        ? `v${APP_CFG.version.split(".").slice(0, 2).join(".")} · LLM + GGUF + OTA`
        : (hasLocal ? `v${APP_CFG.version.split(".").slice(0, 2).join(".")} · Офлайн GGUF` : `v${APP_CFG.version.split(".").slice(0, 2).join(".")} · Офлайн`);
    }
    if (autoLearner) autoLearner.onEnvironmentChange();
    updateComposerHint();
  }

  function updateComposerHint() {
    composerHint.classList.remove("auto-live", "auto-done");
    if (autoSnap && autoSnap.running && autoSnap.currentActivity) {
      composerHint.textContent = `● Фоновое обучение: ${autoSnap.currentActivity}`;
      composerHint.classList.add("auto-live");
      return;
    }
    if (autoSnap && autoSnap.flashMessage) {
      composerHint.textContent = autoSnap.flashMessage;
      composerHint.classList.add("auto-done");
      return;
    }
    const cleanTag = state.apiCfg && state.apiCfg.noSystemPrompt ? " · без system prompt" : "";
    if (state.mode === "local" && localLlm) {
      const st = localLlm.getStatus();
      if (st.loaded && st.model) {
        composerHint.textContent = `📦 Офлайн LLM: ${st.model.name} (n_ctx=${st.model.nCtx})${cleanTag} · 100% на устройстве`;
      } else if (st.loading) {
        composerHint.textContent = "⏳ Загрузка локальной GGUF-модели на устройство…";
      } else {
        composerHint.textContent = "Нажмите «📦 Модели (GGUF)», чтобы скачать Qwen / Gemma / Llama (без ключа)";
      }
    } else if (state.mode === "api" && freeApi && state.apiCfg) {
      const p = freeApi.getProvider(state.apiCfg.providerId);
      const mid = freeApi.getSelectedModel(state.apiCfg, p.id) || "не выбрана";
      if (!state.internetEnabled) {
        composerHint.textContent = "Офлайн-режим · включите «Сеть» или переключитесь в «Офлайн» (GGUF)";
      } else {
        composerHint.textContent = `API: ${p.shortName} · ${mid}${cleanTag} · /api настройки`;
      }
    } else if (state.mode === "gpt") {
      composerHint.textContent =
        `Встроенные микро-модели (Mini-GPT 440K + карточки) · до ${state.gptOpts.maxTokens} ток.`;
    } else if (state.internetEnabled) {
      const st = localLlm ? localLlm.getStatus() : null;
      const gTag = st && st.loaded && st.model ? ` · резерв: ${st.model.name}` : "";
      composerHint.textContent = `Настоящая LLM (авто-роутер без ключа)${cleanTag}${gTag}`;
    } else {
      const st = localLlm ? localLlm.getStatus() : null;
      composerHint.textContent = st && st.loaded && st.model
        ? `Офлайн · отвечает локальная LLM ${st.model.name}${cleanTag}`
        : "Сеть выключена · скачайте GGUF в «Офлайн» или включите «Сеть»";
    }
  }

  // ---------- Mode Switch ----------
  function applyMode(m) {
    state.mode = m === "gpt"
      ? "gpt"
      : (m === "local" && localLlm
          ? "local"
          : (m === "api" && freeApi ? "api" : "hybrid"));
    const isGpt = state.mode === "gpt";
    const isLoc = state.mode === "local";
    const isApi = state.mode === "api";
    const isHyb = state.mode === "hybrid";
    modeHybridBtn.classList.toggle("active", isHyb);
    modeHybridBtn.setAttribute("aria-selected", String(isHyb));
    if (modeLocalBtn) {
      modeLocalBtn.classList.toggle("active", isLoc);
      modeLocalBtn.setAttribute("aria-selected", String(isLoc));
    }
    modeGptBtn.classList.toggle("active", isGpt);
    modeGptBtn.setAttribute("aria-selected", String(isGpt));
    if (modeApiBtn) {
      modeApiBtn.classList.toggle("active", isApi);
      modeApiBtn.setAttribute("aria-selected", String(isApi));
    }
    gptControls.classList.toggle("visible", isGpt);
    if (localLlmControls) localLlmControls.classList.toggle("visible", isLoc);
    if (apiControls) apiControls.classList.toggle("visible", isApi);
    if (isLoc) syncLocalLlmBar();
    if (isApi) syncApiQuickBar();
    updateComposerHint();
    lsSet(STORAGE_KEYS.mode, state.mode);
  }

  // ---------- Sidebar Toggle ----------
  function isMobile() {
    return window.innerWidth <= 780;
  }
  function openSidebar() {
    if (isMobile()) {
      sidebar.classList.add("mobile-open");
      sidebarBackdrop.classList.add("visible");
    } else {
      sidebar.classList.remove("collapsed");
    }
  }
  function closeSidebar() {
    if (isMobile()) {
      sidebar.classList.remove("mobile-open");
      sidebarBackdrop.classList.remove("visible");
    } else {
      sidebar.classList.add("collapsed");
    }
  }
  function toggleSidebar() {
    if (isMobile()) {
      if (sidebar.classList.contains("mobile-open")) closeSidebar();
      else openSidebar();
    } else {
      sidebar.classList.toggle("collapsed");
    }
  }

  // ---------- Render Sidebar Chat List ----------
  function renderChatList() {
    customCountBadge.textContent = String(state.customKB.length);
    chatListEl.innerHTML = "";
    for (const c of state.chats) {
      const btn = document.createElement("div");
      btn.className = "chat-item" + (c.id === state.activeChatId ? " active" : "");
      btn.setAttribute("role", "button");
      btn.tabIndex = 0;
      btn.innerHTML =
        `<span class="chat-item-title">${escHtml(c.title)}</span>` +
        `<button class="chat-item-del" data-del="${escHtml(c.id)}" title="Удалить" aria-label="Удалить чат">` +
        `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg></button>`;
      btn.addEventListener("click", (ev) => {
        const delBtn = ev.target.closest(".chat-item-del");
        if (delBtn) {
          ev.stopPropagation();
          deleteChat(delBtn.dataset.del);
          return;
        }
        if (state.generating) stopGeneration();
        state.activeChatId = c.id;
        saveChats();
        renderChatList();
        renderActiveChat();
        if (isMobile()) closeSidebar();
      });
      chatListEl.appendChild(btn);
    }
  }

  function deleteChat(id) {
    state.chats = state.chats.filter((c) => c.id !== id);
    if (state.activeChatId === id) {
      if (state.chats.length === 0) {
        const nc = createChatObj();
        state.chats.push(nc);
      }
      state.activeChatId = state.chats[0].id;
    }
    saveChats();
    renderChatList();
    renderActiveChat();
  }

  // ---------- Build Neural X-Ray HTML ----------
  function buildXrayHtml(meta, msgId) {
    if (!meta) return "";
    if (meta.kind === "encoder") {
      const attHtml = (meta.wordAtt || []).map((w) => {
        const alpha = w.known ? Math.min(1, w.alpha * Math.max(1.2, (meta.wordAtt.length || 1) * 0.65)) : 0;
        const bg = w.known
          ? `rgba(212, 85, 38, ${(0.07 + 0.34 * alpha).toFixed(2)})`
          : "transparent";
        const pct = w.known ? Math.round(w.alpha * 100) + "%" : "OOV";
        return `<span class="att-word" style="background:${bg}">${escHtml(w.word)}<small>${pct}</small></span>`;
      }).join("");

      const topHtml = (meta.topMatches || []).map((t) => {
        const p = Math.max(0, Math.min(100, Math.round(t.score * 100)));
        return (
          `<div class="bar-row">` +
          `<span class="bar-label" title="${escHtml(t.title)}">${escHtml(t.title)}</span>` +
          `<div class="bar-track"><div class="bar-fill" style="width:${p}%"></div></div>` +
          `<span class="bar-val">${t.score.toFixed(2)}</span></div>`
        );
      }).join("");

      const topicHtml = (meta.topicProbs || []).slice(0, 3).map((tp) => {
        const p = Math.round(tp.prob * 100);
        return (
          `<div class="bar-row">` +
          `<span class="bar-label">${escHtml(tp.label)}</span>` +
          `<div class="bar-track"><div class="bar-fill" style="width:${p}%;background:var(--green)"></div></div>` +
          `<span class="bar-val">${p}%</span></div>`
        );
      }).join("");

      const linksHtml = Array.isArray(meta.linksFound) && meta.linksFound.length
        ? `<div><div class="xray-title">Найденные связи в графе знаний (${meta.graphStats ? meta.graphStats.nodes + " узлов · " + meta.graphStats.edges + " рёбер" : meta.linksFound.length})</div>` +
          `<div style="font-size:12px;color:var(--text-secondary);line-height:1.5">` +
          meta.linksFound.slice(0, 6).map((lk) =>
            `• <strong>${escHtml(lk.from)}</strong> ↔ <strong>${escHtml(lk.to)}</strong> (${Math.round((lk.strength || 0) * 100)}%` +
            `${lk.shared && lk.shared.length ? ` · мосты: <code>${escHtml(lk.shared.slice(0, 3).join(", "))}</code>` : ""})`
          ).join("<br>") +
          `</div></div>`
        : "";

      return (
        `<div class="xray-panel" id="xray_${msgId}">` +
        `<div><div class="xray-title">Веса внимания (Attention Pooling) · покрытие слов ${Math.round((meta.knownRatio || 0) * 100)}%</div>` +
        `<div class="att-words">${attHtml || '<span style="color:var(--text-muted)">нет токенов</span>'}</div></div>` +
        `<div><div class="xray-title">Топ-3 ближайших вектора (Cosine sim в ℝ⁹⁶)</div><div class="bar-list">${topHtml}</div></div>` +
        linksHtml +
        `<div><div class="xray-title">Классификатор тем (Softmax)</div><div class="bar-list">${topicHtml}</div></div>` +
        `</div>`
      );
    }

    if (meta.kind === "gpt" && meta.trace && meta.trace.length > 0) {
      const toksHtml = meta.trace.map((tk, i) => {
        const display = tk.label.replace(/▁/g, "␣");
        return `<button class="gpt-tok${i === 0 ? " selected" : ""}" data-msg="${msgId}" data-tidx="${i}">${escHtml(display)}</button>`;
      }).join("");
      const firstDetail = renderGptTokDetail(meta.trace[0]);
      const truncNote = meta.traceTruncated
        ? ` <span style="opacity:.65">(показаны первые ${meta.trace.length} из ${meta.tokens})</span>`
        : "";
      const winNote = meta.slidingWindowUsed
        ? `<div style="margin-top:6px;font-size:11.5px;color:var(--text-muted)">Задействовано скользящее окно контекста (${miniGpt.cfg.max_seq} ток.) · причина остановки: <code>${escHtml(meta.stoppedBy || "eos")}</code></div>`
        : "";
      const guardNote = meta.guarded && meta.rawGptText
        ? `<div class="gpt-guard-raw"><strong>🛡 Анти-бред сработал</strong> (${escHtml(meta.guardReason || "низкая связность")}) — сырой вывод Mini-GPT (440K) заменён на «${escHtml(meta.guardSource || "локальный ответ")}»:<br>${escHtml(meta.rawGptText.slice(0, 320))}${meta.rawGptText.length > 320 ? "…" : ""}</div>`
        : "";
      return (
        `<div class="xray-panel" id="xray_${msgId}">` +
        `<div><div class="xray-title">Сгенерированные BPE-токены (нажмите на любой для Softmax Top-5)${truncNote}</div>` +
        `<div class="gpt-tokens">${toksHtml}</div>` +
        `<div class="gpt-tok-detail" id="gptdet_${msgId}">${firstDetail}</div>${winNote}${guardNote}</div>` +
        `</div>`
      );
    }

    if (meta.kind === "tool") {
      return (
        `<div class="xray-panel" id="xray_${msgId}">` +
        `<div style="color:var(--text-secondary)">Обработано локальным детерминированным модулем <strong>${escHtml(meta.tool)}</strong> без использования <code>eval()</code> и без сети. Время: <code>${meta.latencyMs.toFixed(1)} мс</code>.</div>` +
        `</div>`
      );
    }

    if (meta.kind === "web_learn") {
      const rows = (meta.items || []).map((it) => {
        const badge = it.ok
          ? '<span class="val-badge ok">OK</span>'
          : '<span class="val-badge miss">ERR</span>';
        const info = it.ok
          ? `${it.providers || "Web"} · ${it.lossText || "индекс"}`
          : (it.error || "ошибка");
        return (
          `<div class="val-row">` +
          `${badge}` +
          `<span class="val-q" title="${escHtml(it.query)}">${escHtml(it.query)}</span>` +
          `<span class="val-conf" style="width:auto;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escHtml(info)}">${escHtml(info)}</span></div>`
        );
      }).join("");
      const bytesStr = webLearner ? webLearner.formatBytes(meta.bytesRead || 0) : `${meta.bytesRead || 0} B`;
      return (
        `<div class="xray-panel" id="xray_${msgId}">` +
        `<div style="color:var(--text-secondary)"><strong>${escHtml(meta.mode === "search" ? "Веб-поиск" : "Обучение /Learn_how")}</strong> · ` +
        `скачано <code>${escHtml(bytesStr)}</code> за <code>${((meta.elapsedMs || 0) / 1000).toFixed(1)} с</code> · ` +
        `обучено: <strong>${meta.learned || 0}/${meta.total || 0}</strong> (32 шага Adam на ℝ⁹⁶, сохранено офлайн в localStorage).</div>` +
        (rows ? `<div class="val-table">${rows}</div>` : "") +
        `</div>`
      );
    }

    if (meta.kind === "api") {
      const u = meta.usage || {};
      const tokInfo = u.total_tokens
        ? `токены: <code>${u.prompt_tokens || 0}</code> вх. + <code>${u.completion_tokens || 0}</code> вых. = <code>${u.total_tokens}</code>`
        : "токены: не переданы сервером";
      const failoverHtml = meta.usedFailover
        ? `<div style="margin-top:5px;font-size:11.5px;color:var(--accent)">↪ Авто-резерв: основной провайдер не ответил, использован <strong>${escHtml(meta.providerName)}</strong>.</div>`
        : "";
      const errsHtml = Array.isArray(meta.triedErrors) && meta.triedErrors.length
        ? `<div style="margin-top:5px;font-size:11px;color:var(--text-muted)">Попытки: ${escHtml(meta.triedErrors.join(" | "))}</div>`
        : "";
      const thinkHtml = meta.reasoning
        ? `<div style="margin-top:8px"><div class="xray-title">Рассуждения модели (reasoning / &lt;think&gt;)</div><div class="api-thinking-box">${escHtml(meta.reasoning)}</div></div>`
        : "";
      const ragHtml = Array.isArray(meta.ragUsed) && meta.ragUsed.length
        ? `<div style="margin-top:6px;font-size:11.5px;color:var(--text-secondary)">🧠 <strong>Локальная база (RAG):</strong> ${meta.ragUsed.map((u) => `<code>${escHtml(u.title)} (${u.score}%)</code>`).join(", ")}</div>`
        : "";
      return (
        `<div class="xray-panel" id="xray_${msgId}">` +
        `<div style="color:var(--text-secondary)"><strong>${escHtml(meta.providerName || "API")}</strong> · модель: <code>${escHtml(meta.resolvedModel || meta.requestedModel || "")}</code> · ` +
        `время: <code>${((meta.elapsedMs || 0) / 1000).toFixed(2)} с</code> · ${tokInfo}` +
        `${meta.aborted ? " · <em>остановлено пользователем</em>" : ""}.</div>` +
        ragHtml + failoverHtml + errsHtml + thinkHtml +
        `</div>`
      );
    }
    return "";
  }

  function renderGptTokDetail(tk) {
    if (!tk || !tk.top5) return "";
    const rows = tk.top5.map((c) => {
      const p = Math.round(c.prob * 1000) / 10;
      const lbl = c.label.replace(/▁/g, "␣");
      const isChosen = c.id === tk.id;
      return (
        `<div class="bar-row">` +
        `<span class="bar-label" style="${isChosen ? "color:var(--accent);font-weight:700" : ""}"><code>${escHtml(lbl)}</code>${isChosen ? " ✓" : ""}</span>` +
        `<div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, p)}%;background:${isChosen ? "var(--accent)" : "#3b6fd8"}"></div></div>` +
        `<span class="bar-val">${p.toFixed(1)}%</span></div>`
      );
    }).join("");
    return `<div class="xray-title">Вероятности следующего токена (id=${tk.id})</div><div class="bar-list">${rows}</div>`;
  }

  // ---------- Render Message Element ----------
  function createMessageEl(msg) {
    const wrap = document.createElement("div");
    wrap.className = "msg " + (msg.role === "user" ? "msg-user" : "msg-bot");
    wrap.dataset.msgid = msg.id;

    if (msg.role === "user") {
      wrap.innerHTML = `<div class="msg-bubble">${escHtml(msg.text)}</div>`;
      return wrap;
    }

    let noteHtml = "";
    if (msg.meta && msg.meta.kind === "encoder" && msg.meta.tier === "med") {
      noteHtml = `<div class="conf-note">Средняя уверенность (${Math.round(msg.meta.confidence * 100)}%) — ближайшая тема:</div>`;
    }

    let badgeHtml = "";
    if (msg.meta) {
      if (msg.meta.kind === "encoder") {
        const dotCls = msg.meta.tier === "high" ? "dot-high" : msg.meta.tier === "med" ? "dot-med" : "dot-low";
        const pct = Math.round(msg.meta.confidence * 100);
        const rTag = msg.meta.reasoned && msg.meta.usedNodes && msg.meta.usedNodes.length > 1
          ? `💭 ${msg.meta.intentLabel || "Синтез"} (${msg.meta.usedNodes.length} тем) · `
          : "";
        const lbl = `${rTag}${pct}% · ${msg.meta.topicLabel} · ${msg.meta.latencyMs.toFixed(1)} мс`;
        badgeHtml = `<button class="xray-toggle" data-xray="${msg.id}"><span class="dot ${dotCls}"></span>${escHtml(lbl)} ▾</button>`;
      } else if (msg.meta.kind === "tool") {
        badgeHtml = `<button class="xray-toggle" data-xray="${msg.id}"><span class="dot dot-tool"></span>${escHtml(msg.meta.tool)} · ${msg.meta.latencyMs.toFixed(1)} мс ▾</button>`;
      } else if (msg.meta.kind === "gpt") {
        const lbl = msg.meta.guarded
          ? `🛡 Анти-бред → ${msg.meta.guardSource || "умный ответ"} · (${msg.meta.tokens} сырых ток.)`
          : `Mini-GPT · ${msg.meta.tokens} ток. · ${msg.meta.tokPerSec.toFixed(0)} ток/с`;
        badgeHtml = `<button class="xray-toggle" data-xray="${msg.id}"><span class="dot ${msg.meta.guarded ? "dot-api" : "dot-gpt"}"></span>${escHtml(lbl)} ▾</button>`;
      } else if (msg.meta.kind === "web_learn") {
        const bytesStr = webLearner ? webLearner.formatBytes(msg.meta.bytesRead || 0) : "";
        const lbl = msg.meta.mode === "search"
          ? `Интернет · ${bytesStr} · ${((msg.meta.elapsedMs || 0) / 1000).toFixed(1)} с`
          : `/Learn_how · ${msg.meta.learned}/${msg.meta.total} · ${bytesStr}`;
        badgeHtml = `<button class="xray-toggle" data-xray="${msg.id}"><span class="dot dot-web"></span>${escHtml(lbl)} ▾</button>`;
      } else if (msg.meta.kind === "local_llm") {
        const tps = msg.meta.tokPerSec ? ` · ${msg.meta.tokPerSec} ток/с` : "";
        const tok = msg.meta.tokens ? ` · ${msg.meta.tokens} ток.` : "";
        const sysTag = msg.meta.noSystemPrompt ? " · чистый" : "";
        const lbl = `📦 ${msg.meta.modelName || "GGUF"}${tok}${tps}${sysTag} · ${((msg.meta.elapsedMs || 0) / 1000).toFixed(1)} с`;
        badgeHtml = `<span class="meta-badge"><span class="dot dot-api"></span>${escHtml(lbl)}</span>`;
      } else if (msg.meta.kind === "api") {
        const shortM = String(msg.meta.resolvedModel || msg.meta.requestedModel || "").split("/").pop().replace(/:free$/, "");
        const uTok = msg.meta.usage && msg.meta.usage.completion_tokens ? ` · ${msg.meta.usage.completion_tokens} ток.` : "";
        const sysTag = msg.meta.noSystemPrompt ? " · чистый" : "";
        const lbl = `${msg.meta.providerName || "API"} · ${shortM.slice(0, 26)}${uTok}${sysTag} · ${((msg.meta.elapsedMs || 0) / 1000).toFixed(1)} с`;
        badgeHtml = `<button class="xray-toggle" data-xray="${msg.id}"><span class="dot dot-api"></span>${escHtml(lbl)} ▾</button>`;
      }
    }

    const isLow = msg.meta && msg.meta.kind === "encoder" && msg.meta.tier === "low";
    const isWebLearn = msg.meta && msg.meta.kind === "web_learn";
    const isApiOk = msg.meta && msg.meta.kind === "api" && !msg.apiError;
    const webLearnBtnHtml = isLow && msg.sourceQuery && webLearner
      ? `<button class="meta-btn web-hint" data-web-learn-q="${encodeURIComponent(msg.sourceQuery)}">🌐 Изучить в интернете</button>`
      : "";
    const enableNetBtnHtml = msg.retryWithNet
      ? `<button class="meta-btn web-hint" data-enable-net-retry="${encodeURIComponent(msg.retryWithNet)}">🌐 Включить сеть и повторить</button>`
      : "";
    const openApiBtnHtml = msg.openApiSettings
      ? `<button class="meta-btn primary-hint" data-open-api-modal="1">⚙ Настроить API</button>`
      : "";
    const saveApiBtnHtml = isApiOk && msg.sourceQuery && msg.text && !msg.apiSavedToKb
      ? `<button class="meta-btn primary-hint" data-save-api="${msg.id}">✦ Запомнить офлайн</button>`
      : "";
    const saveWebBtnHtml = msg.webDraft && !msg.webDraftSaved
      ? `<button class="meta-btn primary-hint" data-save-web="${msg.id}">✦ Запомнить в нейросеть</button>`
      : "";
    const teachBtnHtml = msg.sourceQuery && !isWebLearn && !isApiOk && !msg.openApiSettings
      ? `<button class="meta-btn${isLow ? " primary-hint" : ""}" data-teach-q="${encodeURIComponent(msg.sourceQuery)}">${isLow ? "✦ Научить вручную" : "Исправить"}</button>`
      : "";

    const copyBtnHtml = msg.text
      ? `<button class="meta-btn" data-copy="${encodeURIComponent(msg.text)}">Копировать</button>`
      : "";

    let relatedHtml = "";
    const chips = [];
    if (msg.hasFollowup) {
      chips.push(`<button class="related-chip" data-ask="Подробнее">Подробнее →</button>`);
    }
    if (Array.isArray(msg.customChips)) {
      for (const ch of msg.customChips.slice(0, 6)) {
        const label = ch.length > 42 ? ch.slice(0, 40) + "…" : ch;
        chips.push(`<button class="related-chip" data-ask="${escHtml(ch)}">Проверить: ${escHtml(label)}</button>`);
      }
    }
    if (msg.related && msg.related.length > 0) {
      const disSet = new Set((state.cloudDb && state.cloudDb.disabled_base_ids) || []);
      const ovMap = (state.cloudDb && state.cloudDb.overrides) || {};
      for (const rid of msg.related.slice(0, 3)) {
        if (disSet.has(rid)) continue;
        const entry = encoder.kbById.get(rid);
        if (entry) {
          const rawTitle = (ovMap[rid] && ovMap[rid].title) || entry.title;
          const cap = rawTitle.charAt(0).toUpperCase() + rawTitle.slice(1);
          chips.push(`<button class="related-chip" data-ask="${escHtml(cap)}">${escHtml(cap)}</button>`);
        }
      }
    }
    if (chips.length) relatedHtml = `<div class="related-row">${chips.join("")}</div>`;

    const bodyHtml = msg.streaming
      ? `${renderMarkdown(msg.text)}<span class="cursor-blink"></span>`
      : renderMarkdown(msg.text);

    // v2.6 Live & Persistent Visible Thought Chain (OPEN by default when 💭 toggle is ON!)
    let thoughtHtml = "";
    const stepsArr = (msg.meta && Array.isArray(msg.meta.thoughtSteps) ? msg.meta.thoughtSteps : msg.liveThoughtSteps) || [];
    const reasonTxt = String((msg.meta && msg.meta.reasoning) || msg.liveReasoning || "").trim();
    if (msg.streaming) {
      if (stepsArr.length > 0 || reasonTxt) {
        const openAttr = state.reasoningEnabled ? " open" : "";
        const stepsLi = stepsArr.length
          ? `<ul class="thought-steps-list">${stepsArr.map((st) => `<li>${escHtml(st)}</li>`).join("")}</ul>`
          : "";
        const streamDiv = reasonTxt
          ? `${stepsArr.length ? '<div class="thought-stream-label">Мысли модели в реальном времени</div>' : ""}<div class="thought-stream-body">${escHtml(reasonTxt)}</div>`
          : "";
        thoughtHtml =
          `<details class="thought-accordion thinking-live"${openAttr}>` +
          `<summary><span class="thought-live-dot" aria-hidden="true"></span><span class="thought-sum-text">${escHtml(msg.liveThoughtTitle || "💭 Размышляю…")}</span></summary>` +
          `<div class="thought-body-wrap">${stepsLi}${streamDiv}</div>` +
          `</details>`;
      }
    } else if (stepsArr.length > 0 || reasonTxt) {
      const nTopics = (msg.meta && msg.meta.usedNodes && msg.meta.usedNodes.length) || 0;
      const nLinks = (msg.meta && msg.meta.linksFound && msg.meta.linksFound.length) || 0;
      const ms = msg.meta && msg.meta.elapsedMs ? ` · ${(msg.meta.elapsedMs / 1000).toFixed(1)} с` : (msg.meta && msg.meta.latencyMs ? ` · ${Math.round(msg.meta.latencyMs)} мс` : "");
      const parts = ["💭 Ход рассуждений"];
      if (stepsArr.length) parts.push(`${stepsArr.length} шаг.`);
      if (nTopics > 1) parts.push(`${nTopics} тем`);
      if (nLinks > 0) parts.push(`${nLinks} связ.`);
      if (reasonTxt && !stepsArr.length) parts.push("мысли ИИ");
      const sumLbl = parts.join(" · ") + ms;
      const openAttr = state.reasoningEnabled ? " open" : "";
      const stepsLi = stepsArr.length
        ? `<ul class="thought-steps-list">${stepsArr.map((st) => `<li>${escHtml(st)}</li>`).join("")}</ul>`
        : "";
      const streamDiv = reasonTxt
        ? `${stepsArr.length ? '<div class="thought-stream-label">Внутренние рассуждения модели</div>' : ""}<div class="thought-stream-body">${escHtml(reasonTxt)}</div>`
        : "";
      thoughtHtml =
        `<details class="thought-accordion"${openAttr}>` +
        `<summary>${escHtml(sumLbl)}</summary>` +
        `<div class="thought-body-wrap">${stepsLi}${streamDiv}</div>` +
        `</details>`;
    }

    let graphBarHtml = "";
    if (!msg.streaming && msg.meta && Array.isArray(msg.meta.usedNodes) && msg.meta.usedNodes.length > 1) {
      const gChips = msg.meta.usedNodes.slice(0, 6).map((u) => {
        const isBridge = u.role === "связь" || u.role === "bridge" || u.role === "neighbor";
        const pref = isBridge ? "🔗 " : "● ";
        const pct = typeof u.pct === "number" ? u.pct : Math.round((u.score || 0) * 100);
        return `<button class="linked-topic-chip${isBridge ? " bridge" : ""}" data-ask="${escHtml("расскажи подробнее про " + u.title)}" title="Открыть тему в чате">${pref}${escHtml(u.title)} (${pct}%)</button>`;
      }).join("");
      graphBarHtml = `<div class="linked-topics-bar">${gChips}</div>`;
    }

    let failActionsHtml = "";
    if (!msg.streaming && msg.llmFailQuery) {
      const qEnc = encodeURIComponent(msg.llmFailQuery);
      failActionsHtml =
        `<div class="llm-fail-actions">` +
        `<button class="llm-fail-btn primary" data-retry-llm-q="${qEnc}">↻ Повторить</button>` +
        (localLlm ? `<button class="llm-fail-btn" data-open-local-llm="1">📦 Скачать офлайн LLM (GGUF)</button>` : "") +
        (freeApi ? `<button class="llm-fail-btn" data-open-api-modal="1">⚙ Настройки API</button>` : "") +
        `<button class="llm-fail-btn" data-fallback-kb-q="${qEnc}">📚 Искать в офлайн-карточках</button>` +
        `</div>`;
    }

    wrap.innerHTML =
      `<div class="bot-row">` +
      `<div class="bot-avatar" aria-hidden="true">${SPARK_SVG}</div>` +
      `<div class="bot-content">` +
      noteHtml +
      thoughtHtml +
      `<div class="md-body">${bodyHtml}</div>` +
      failActionsHtml +
      graphBarHtml +
      (msg.streaming ? "" : `<div class="msg-meta-row">${badgeHtml}${enableNetBtnHtml}${openApiBtnHtml}${webLearnBtnHtml}${saveWebBtnHtml}${saveApiBtnHtml}${copyBtnHtml}${teachBtnHtml}</div>`) +
      (msg.streaming ? "" : buildXrayHtml(msg.meta, msg.id)) +
      (msg.streaming ? "" : relatedHtml) +
      `</div></div>`;

    return wrap;
  }

  function renderActiveChat() {
    const chat = ensureActiveChat();
    if (chat.messages.length === 0) {
      welcomeView.style.display = "flex";
      chatContainer.style.display = "none";
      chatContainer.innerHTML = "";
    } else {
      welcomeView.style.display = "none";
      chatContainer.style.display = "flex";
      chatContainer.innerHTML = "";
      for (const m of chat.messages) {
        chatContainer.appendChild(createMessageEl(m));
      }
      scrollToBottom();
    }
  }

  function scrollToBottom() {
    requestAnimationFrame(() => {
      chatScroll.scrollTop = chatScroll.scrollHeight;
    });
  }

  // Event delegation inside chat container
  chatContainer.addEventListener("click", (ev) => {
    const spoiler = ev.target.closest(".spoiler");
    if (spoiler) {
      spoiler.classList.toggle("revealed");
      return;
    }
    const copyUrlBtn = ev.target.closest("[data-copy-url]");
    if (copyUrlBtn) {
      copyText(decodeURIComponent(copyUrlBtn.dataset.copyUrl));
      showToast("Ссылка скопирована");
      return;
    }
    const copyBtn = ev.target.closest("[data-copy]");
    if (copyBtn) {
      copyText(decodeURIComponent(copyBtn.dataset.copy));
      return;
    }
    const openLocalBtn = ev.target.closest("[data-open-local-llm]");
    if (openLocalBtn && localLlm) {
      openLocalLlmModal();
      return;
    }
    const retryLlmBtn = ev.target.closest("[data-retry-llm-q]");
    if (retryLlmBtn) {
      const q = decodeURIComponent(retryLlmBtn.dataset.retryLlmQ);
      if (!state.internetEnabled && !(localLlm && localLlm.getStatus().loaded)) applyInternet(true);
      sendMessage(q);
      return;
    }
    const fbKbBtn = ev.target.closest("[data-fallback-kb-q]");
    if (fbKbBtn) {
      const q = decodeURIComponent(fbKbBtn.dataset.fallbackKbQ);
      sendMessage(q, { forceLocalKb: true });
      return;
    }
    const webLearnBtn = ev.target.closest("[data-web-learn-q]");
    if (webLearnBtn) {
      const q = decodeURIComponent(webLearnBtn.dataset.webLearnQ);
      if (!state.internetEnabled) applyInternet(true);
      sendMessage(`/Learn_how\n\n${q}`);
      return;
    }
    const retryNetBtn = ev.target.closest("[data-enable-net-retry]");
    if (retryNetBtn) {
      const cmdText = decodeURIComponent(retryNetBtn.dataset.enableNetRetry);
      applyInternet(true);
      sendMessage(cmdText);
      return;
    }
    const openApiModalBtn = ev.target.closest("[data-open-api-modal]");
    if (openApiModalBtn && freeApi) {
      openApiModal();
      return;
    }
    const saveApiBtn = ev.target.closest("[data-save-api]");
    if (saveApiBtn) {
      const msgId = saveApiBtn.dataset.saveApi;
      const chat = ensureActiveChat();
      const msg = chat.messages.find((m) => m.id === msgId);
      if (msg && msg.sourceQuery && msg.text && !msg.apiSavedToKb) {
        const provLabel = (msg.meta && msg.meta.providerName) || "API";
        const saved = addCustomKnowledge([msg.sourceQuery], msg.text, {
          title: msg.sourceQuery.slice(0, 64),
          topicLabel: `API · ${provLabel}`,
          learnedFromWeb: true,
          steps: 28,
        });
        msg.apiSavedToKb = true;
        saveApiBtn.remove();
        saveChats();
        renderChatList();
        const lossTxt = saved.usedNeural && saved.losses && saved.losses.length
          ? ` (loss ${saved.losses[0]} → ${saved.losses[saved.losses.length - 1]})`
          : "";
        showToast("Сохранено в офлайн-нейросеть!" + lossTxt);
      }
      return;
    }
    const saveWebBtn = ev.target.closest("[data-save-web]");
    if (saveWebBtn) {
      const msgId = saveWebBtn.dataset.saveWeb;
      const chat = ensureActiveChat();
      const msg = chat.messages.find((m) => m.id === msgId);
      if (msg && msg.webDraft && !msg.webDraftSaved) {
        const d = msg.webDraft;
        const saved = addCustomKnowledge(d.questions, d.answer, {
          title: d.title,
          followup: d.followup,
          keywords: d.keywords,
          sources: d.sources,
          learnedFromWeb: true,
          steps: 32,
        });
        msg.webDraftSaved = true;
        saveWebBtn.remove();
        saveChats();
        renderChatList();
        const lossTxt = saved.usedNeural && saved.losses && saved.losses.length
          ? ` (loss ${saved.losses[0]} → ${saved.losses[saved.losses.length - 1]})`
          : "";
        showToast("Изучено и сохранено!" + lossTxt);
      }
      return;
    }
    const xrayBtn = ev.target.closest("[data-xray]");
    if (xrayBtn) {
      const panel = document.getElementById("xray_" + xrayBtn.dataset.xray);
      if (panel) panel.classList.toggle("open");
      return;
    }
    const tokBtn = ev.target.closest(".gpt-tok");
    if (tokBtn) {
      const msgId = tokBtn.dataset.msg;
      const tidx = Number(tokBtn.dataset.tidx);
      const chat = ensureActiveChat();
      const msg = chat.messages.find((m) => m.id === msgId);
      if (msg && msg.meta && msg.meta.trace && msg.meta.trace[tidx]) {
        const parent = tokBtn.parentElement;
        parent.querySelectorAll(".gpt-tok").forEach((b) => b.classList.remove("selected"));
        tokBtn.classList.add("selected");
        const det = document.getElementById("gptdet_" + msgId);
        if (det) det.innerHTML = renderGptTokDetail(msg.meta.trace[tidx]);
      }
      return;
    }
    const teachBtn = ev.target.closest("[data-teach-q]");
    if (teachBtn) {
      openTeachModal(decodeURIComponent(teachBtn.dataset.teachQ));
      return;
    }
    const askBtn = ev.target.closest("[data-ask]");
    if (askBtn) {
      sendMessage(askBtn.dataset.ask);
    }
  });

  // ---------- Composer & Send Logic ----------
  function syncSendBtn() {
    if (state.generating) {
      btnSend.disabled = false;
      btnSend.classList.add("stop-mode");
      iconSend.style.display = "none";
      iconStop.style.display = "block";
      btnSend.title = "Остановить";
    } else {
      btnSend.disabled = inputBox.value.trim().length === 0;
      btnSend.classList.remove("stop-mode");
      iconSend.style.display = "block";
      iconStop.style.display = "none";
      btnSend.title = "Отправить";
    }
  }

  function autoResizeInput() {
    inputBox.style.height = "auto";
    inputBox.style.height = Math.min(140, Math.max(36, inputBox.scrollHeight)) + "px";
    syncSendBtn();
  }

  function stopGeneration() {
    if (state.abortCtrl) state.abortCtrl.aborted = true;
    state.generating = false;
    syncSendBtn();
  }

  function isFollowupQuery(text) {
    const low = window.IskraNeural.normalizeText(text);
    return /^(подробнее|расскажи подробнее|еще|а еще|пример|пример кода|дальше|дополни|more|details|example)$/.test(low);
  }

  /**
   * Shared helper (v2.6): Update live visible thought accordion directly inside a streaming bot message.
   */
  function updateLiveThought(el, title, steps, reasoningText) {
    if (!el) return;
    const content = el.querySelector(".bot-content");
    if (!content) return;
    let acc = content.querySelector(".thought-accordion");
    if (!acc) {
      acc = document.createElement("details");
      acc.className = "thought-accordion thinking-live";
      if (state.reasoningEnabled) acc.open = true;
      acc.innerHTML =
        `<summary><span class="thought-live-dot" aria-hidden="true"></span><span class="thought-sum-text"></span></summary>` +
        `<div class="thought-body-wrap"></div>`;
      const bodyEl = content.querySelector(".md-body");
      content.insertBefore(acc, bodyEl || content.firstChild);
    }
    const sumSpan = acc.querySelector(".thought-sum-text");
    if (sumSpan) sumSpan.textContent = title || "💭 Размышляю…";
    const wrap = acc.querySelector(".thought-body-wrap");
    if (wrap) {
      const arr = Array.isArray(steps) ? steps.filter(Boolean) : [];
      const rt = String(reasoningText || "").trim();
      const stepsHtml = arr.length
        ? `<ul class="thought-steps-list">${arr.map((s) => `<li>${escHtml(s)}</li>`).join("")}</ul>`
        : "";
      const rtHtml = rt
        ? `${arr.length ? '<div class="thought-stream-label">Мысли модели в реальном времени</div>' : ""}<div class="thought-stream-body">${escHtml(rt)}</div>`
        : "";
      wrap.innerHTML = stepsHtml + rtHtml;
      const sb = wrap.querySelector(".thought-stream-body");
      if (sb) sb.scrollTop = sb.scrollHeight;
    }
  }

  /**
   * Shared helper (v2.7): Build optional system prompt strictly obeying user choice.
   * When cfg.noSystemPrompt is true (default in v2.7), ZERO system message is sent!
   * Empty cfg.systemPrompt stays empty (NEVER forces DEFAULT_SYSTEM_PROMPT back in).
   */
  function buildMemoryAndRagCfg(chat, queryText, baseCfg) {
    const cfg = Object.assign({}, baseCfg || (freeApi ? freeApi.loadConfig() : {}));
    let ragInfo = { text: "", used: [] };

    if (cfg.noSystemPrompt) {
      cfg.systemPrompt = "";
      return { effectiveCfg: cfg, ragInfo, cleanMode: true };
    }

    const sysParts = [];
    const customSys = String(cfg.systemPrompt != null ? cfg.systemPrompt : "").trim();
    if (customSys) sysParts.push(customSys);

    if (cfg.injectMemory && chatMemory) {
      const memBlock = chatMemory.buildMemorySystemPrompt(chat, state.userMemory);
      if (memBlock) sysParts.push(memBlock);
    }
    if (cfg.injectRag && state.apiLocalRag && reasoner) {
      try {
        ragInfo = reasoner.buildRagContext(queryText, getMergedCustomKB(), getPredictOpts(), 4);
        if (ragInfo && ragInfo.text) sysParts.push(ragInfo.text);
      } catch (_) {}
    }
    if (cfg.injectThink && state.reasoningEnabled) {
      sysParts.push(
        "Перед ответом кратко (2–4 пункта) запиши ход мыслей внутри <think>...</think>, затем дай ответ."
      );
    }

    cfg.systemPrompt = sysParts.filter(Boolean).join("\n\n");
    return { effectiveCfg: cfg, ragInfo, cleanMode: !cfg.systemPrompt };
  }

  async function tryLiveFreeLlm(chat, queryText, opts) {
    if (!state.internetEnabled || !freeApi) {
      return { res: { ok: false, error: "Интернет отключён в приложении.", triedErrors: [] }, ragInfo: { text: "", used: [] }, cleanMode: true };
    }
    const o = opts || {};
    const baseCfg = state.apiCfg || freeApi.loadConfig();
    const prov = freeApi.getProvider(baseCfg.providerId);
    const hasKey = Boolean(freeApi.getApiKey(prov.id));
    // If current provider requires a key the user hasn't set, seamlessly start with keyless "kilo"
    const runCfg = prov && prov.requiresKey && !hasKey
      ? Object.assign({}, baseCfg, { providerId: "kilo", autoFailoverKeyless: true })
      : Object.assign({}, baseCfg, { autoFailoverKeyless: true });

    const { effectiveCfg, ragInfo, cleanMode } = buildMemoryAndRagCfg(chat, queryText, runCfg);
    const payloadMsgs = freeApi.buildChatMessages(chat.messages, queryText, effectiveCfg);

    try {
      const res = await freeApi.chatComplete(payloadMsgs, {
        cfg: effectiveCfg,
        abortCtrl: o.abortCtrl || state.abortCtrl,
        onStatus: o.onStatus,
        onDelta: o.onDelta,
      });
      return { res, ragInfo, cleanMode };
    } catch (err) {
      if (err && err.message === "ABORTED") {
        return { aborted: true, ragInfo, cleanMode };
      }
      return {
        res: { ok: false, error: String((err && err.message) || err || "Ошибка сети"), triedErrors: [] },
        ragInfo,
        cleanMode,
      };
    }
  }

  function recordChatTurnMemory(chat, queryText, answerText, extra) {
    if (!chatMemory || !chat) return;
    const ex = extra || {};
    const neural = window.IskraNeural || {};
    const ents = Array.isArray(ex.entities)
      ? ex.entities
      : (typeof neural.extractFocusEntities === "function" ? neural.extractFocusEntities(queryText) : []);
    const topics = [];
    if (ex.title) topics.push({ label: ex.title, entity: ents[0] || "", entryId: ex.entryId || null });
    for (const fe of ents) {
      topics.push({ label: fe === "cpp" ? "C++" : (fe === "csharp" ? "C#" : (fe === "golang" ? "Go" : fe)), entity: fe, entryId: ex.entryId || null });
    }
    chatMemory.recordTurn(chat, {
      query: queryText,
      answer: answerText,
      entryId: ex.entryId || null,
      intent: ex.intent || "",
      entities: ents,
      topics,
    });
  }

  async function sendMessage(rawText, sendOpts) {
    const forceLocalKb = Boolean(sendOpts && sendOpts.forceLocalKb);
    const text = String(rawText !== undefined ? rawText : inputBox.value).trim();
    if (!text || state.generating) return;

    // Quick slash command to open autonomous background learning panel
    if (/^\/(?:auto|авто)(?:\s|$)/i.test(text) && autoLearner) {
      if (rawText === undefined) {
        inputBox.value = "";
        autoResizeInput();
      }
      openAutoLearnModal("status");
      return;
    }

    // Quick slash command to open Free External LLM API picker / settings
    if (/^\/(?:api|апи|models|модели)(?:\s|$)/i.test(text) && freeApi) {
      if (rawText === undefined) {
        inputBox.value = "";
        autoResizeInput();
      }
      openApiModal();
      return;
    }

    const chat = ensureActiveChat();
    if (chat.messages.length === 0) {
      chat.title = text.length > 36 ? text.slice(0, 35) + "…" : text;
      welcomeView.style.display = "none";
      chatContainer.style.display = "flex";
    }

    const userMsg = {
      id: "m_" + Date.now() + "_u",
      role: "user",
      text,
    };
    chat.messages.push(userMsg);
    chat.updatedAt = Date.now();
    chatContainer.appendChild(createMessageEl(userMsg));

    if (rawText === undefined) {
      inputBox.value = "";
      autoResizeInput();
    }
    renderChatList();
    scrollToBottom();

    const botMsgId = "m_" + Date.now() + "_b";

    // v2.5 Auto-extract personal facts into persistent user memory across ALL modes!
    const memExtract = chatMemory
      ? chatMemory.extractAndStoreFacts(text, chat, state.userMemory)
      : { added: [], pureStatement: false, changed: false };
    if (memExtract.changed) {
      saveUserMemory();
    }

    // --- Slash commands: /Learn_how, /learn, /read, /web, /search ---
    const webCmd = webLearner ? webLearner.parseLearnCommand(text) : null;
    if (webCmd) {
      await handleWebLearnCommand(webCmd, text, chat, botMsgId);
      return;
    }

    // --- Direct meta-memory queries (/memory, "что ты обо мне помнишь?", "о чём мы говорили?", etc.) ---
    if (chatMemory) {
      const memAns = chatMemory.answerMemoryQuery(text, chat, state.userMemory);
      if (memAns && memAns.handled) {
        if (memAns.clearGlobal) {
          state.userMemory = chatMemory.emptyGlobalMemory();
          state.userName = "";
          lsSet(STORAGE_KEYS.userName, "");
          saveUserMemory();
        }
        const botMsg = {
          id: botMsgId,
          role: "bot",
          text: memAns.text,
          sourceQuery: text,
          meta: { kind: "tool", tool: "🧠 Память чата", latencyMs: 0.4 },
        };
        chat.messages.push(botMsg);
        chatContainer.appendChild(createMessageEl(botMsg));
        saveChats();
        scrollToBottom();
        return;
      }
    }

    // --- Slash command: /local or /gguf opens on-device GGUF model manager ---
    if (/^\/(?:local|gguf|models?)\s*$/i.test(text) && localLlm) {
      openLocalLlmModal();
      const st = localLlm.getStatus();
      const botMsg = {
        id: botMsgId,
        role: "bot",
        text: st.loaded && st.model
          ? `Открыл менеджер офлайн LLM. Сейчас загружена **${st.model.name}** (\`${st.model.params} · ${st.model.quant}\`).`
          : "Открыл менеджер **офлайн LLM (`llama.cpp` / GGUF)**. Выберите модель (например **Qwen 2.5 0.5B** ~400 MB) или свой `.gguf` файл.",
        meta: { kind: "tool", tool: "📦 Офлайн LLM", latencyMs: 1 },
      };
      chat.messages.push(botMsg);
      chatContainer.appendChild(createMessageEl(botMsg));
      saveChats();
      scrollToBottom();
      return;
    }

    // Shared helper (v2.7): Stream reply from loaded on-device GGUF LLM (llama.cpp WASM)
    const runOnDeviceGguf = async (introNote) => {
      if (!localLlm || !localLlm.getStatus().loaded) return false;
      const st = localLlm.getStatus();
      const mInfo = st.model;
      const lCfg = localLlm.loadConfig();
      const apiCfgNow = (freeApi && (state.apiCfg || freeApi.loadConfig())) || { noSystemPrompt: true, systemPrompt: "" };
      const { effectiveCfg, ragInfo, cleanMode } = buildMemoryAndRagCfg(chat, text, apiCfgNow);
      const payloadMsgs = localLlm.buildMessages(chat.messages, text, {
        noSystemPrompt: cleanMode,
        systemPrompt: cleanMode ? "" : effectiveCfg.systemPrompt,
        historyTurns: lCfg.historyTurns,
      });

      const lSteps = [];
      if (introNote) lSteps.push(introNote);
      lSteps.push(`📦 Локальная LLM: **${mInfo.name}** (${mInfo.params}, ${mInfo.quant}, n_ctx=${mInfo.nCtx}, 100% офлайн)`);
      lSteps.push(cleanMode ? "🧹 Чистый режим: системный промпт отключён (role:system не отправляется)" : "📝 Используется ваш системный промпт из настроек");
      if (ragInfo && ragInfo.used && ragInfo.used.length) {
        lSteps.push(`📚 RAG: подтянуто ${ragInfo.used.length} тем`);
      }

      state.generating = true;
      state.abortCtrl = { aborted: false };
      syncSendBtn();

      const botMsg = {
        id: botMsgId,
        role: "bot",
        text: "*(Запускаю llama.cpp на устройстве…)*",
        sourceQuery: text,
        streaming: true,
        liveThoughtTitle: `💭 ${mInfo.name} думает…`,
        liveThoughtSteps: lSteps.slice(),
        meta: null,
      };
      chat.messages.push(botMsg);
      const el = createMessageEl(botMsg);
      chatContainer.appendChild(el);
      scrollToBottom();

      const lt0 = Date.now();
      let liveAt = 0;
      let partialText = "";
      let partialReason = "";
      const res = await localLlm.chatComplete(payloadMsgs, {
        cfg: lCfg,
        abortCtrl: state.abortCtrl,
        onDelta: (soFar, rSoFar, stats) => {
          if (soFar) partialText = soFar;
          if (rSoFar) partialReason = rSoFar;
          const now = Date.now();
          if (now - liveAt < 75) return;
          liveAt = now;
          const sec = ((now - lt0) / 1000).toFixed(1);
          const tps = stats && stats.tokPerSec ? ` · ${stats.tokPerSec.toFixed(1)} ток/с` : "";
          updateLiveThought(
            el,
            partialText ? `💭 ${mInfo.name} · пишу (${sec} с${tps})` : `💭 ${mInfo.name} думает… (${sec} с${tps})`,
            lSteps,
            partialReason
          );
          const body = el.querySelector(".md-body");
          if (body && partialText) {
            botMsg.text = partialText;
            body.innerHTML = `${renderMarkdown(partialText)}<span class="cursor-blink"></span>`;
          } else if (body && partialReason) {
            body.innerHTML = `<p><em>Формулирую ответ…</em><span class="cursor-blink"></span></p>`;
          }
          const dist = chatScroll.scrollHeight - chatScroll.scrollTop - chatScroll.clientHeight;
          if (dist < 180) scrollToBottom();
        },
      });

      botMsg.streaming = false;
      if (res && res.ok) {
        lSteps.push(`✅ Сгенерировано ${res.tokens} ток. за ${(res.elapsedMs / 1000).toFixed(1)} с (${res.tokPerSec} ток/с)`);
        botMsg.text = res.text || "*(Пустой ответ модели.)*";
        botMsg.meta = {
          kind: "local_llm",
          modelName: res.modelName,
          modelId: res.modelId,
          params: res.params,
          quant: res.quant,
          tokens: res.tokens,
          tokPerSec: res.tokPerSec,
          elapsedMs: res.elapsedMs,
          reasoning: res.reasoning || partialReason || "",
          thoughtSteps: lSteps,
          noSystemPrompt: Boolean(res.noSystemPrompt),
          aborted: Boolean(res.aborted),
        };
        recordChatTurnMemory(chat, text, botMsg.text, { intent: "local_llm" });
      } else {
        botMsg.text = `**Ошибка локальной LLM (\`${mInfo.name}\`):** ${(res && res.error) || "сбой WASM"}`;
        botMsg.llmFailQuery = text;
        botMsg.meta = null;
      }

      el.replaceWith(createMessageEl(botMsg));
      state.generating = false;
      state.abortCtrl = null;
      syncSendBtn();
      saveChats();
      scrollToBottom();
      return true;
    };

    // --- Mode: On-Device Open-Weight Local LLM (llama.cpp WASM / GGUF) ---
    if (state.mode === "local" && localLlm && !forceLocalKb) {
      const st = localLlm.getStatus();
      if (!st.loaded) {
        const botMsg = {
          id: botMsgId,
          role: "bot",
          text:
            "**Офлайн LLM (`.gguf`) ещё не загружена.**\n\n" +
            "Нажмите **«📦 Скачать офлайн LLM (GGUF)»** ниже — телефон сам скачает модель с Hugging Face без ключа и сохранит в кэш (например, **Qwen 2.5 0.5B** ~400 MB или **Qwen 3 0.6B** ~480 MB), либо откройте свой `.gguf` файл с памяти телефона.",
          sourceQuery: text,
          llmFailQuery: text,
          meta: null,
        };
        chat.messages.push(botMsg);
        chatContainer.appendChild(createMessageEl(botMsg));
        saveChats();
        scrollToBottom();
        return;
      }
      await runOnDeviceGguf("");
      return;
    }

    // --- Mode: External Free LLM API (OpenAI-compatible) ---
    if (state.mode === "api" && freeApi && !forceLocalKb) {
      if (!state.internetEnabled) {
        const botMsg = {
          id: botMsgId,
          role: "bot",
          text: "Офлайн-режим: доступ в интернет отключён.\n\nВключите **«Сеть»** для отправки запроса в облачную API-модель или переключитесь на локальный режим **«Гибрид»** / **«GPT»**.",
          retryWithNet: text,
          apiError: true,
          meta: null,
        };
        chat.messages.push(botMsg);
        chatContainer.appendChild(createMessageEl(botMsg));
        saveChats();
        scrollToBottom();
        return;
      }

      const cfg = state.apiCfg || freeApi.loadConfig();
      const prov = freeApi.getProvider(cfg.providerId);
      const selModel = freeApi.getSelectedModel(cfg, prov.id);
      const key = freeApi.getApiKey(prov.id);

      if (prov.requiresKey && !key) {
        const botMsg = {
          id: botMsgId,
          role: "bot",
          text:
            `Для **${prov.name}** нужен бесплатный API-ключ *(без банковской карты)*.\n\n` +
            `- Получить ключ: \`${prov.keyUrl}\`\n` +
            `- Ключ сохраняется **только локально** на вашем устройстве.\n` +
            `- Или выберите безключевой провайдер (**Kilo Gateway**, **OVHcloud AI**, **LLM7.io**, **Pollinations**).`,
          openApiSettings: true,
          apiError: true,
          meta: null,
        };
        chat.messages.push(botMsg);
        chatContainer.appendChild(createMessageEl(botMsg));
        saveChats();
        scrollToBottom();
        return;
      }

      state.generating = true;
      state.abortCtrl = { aborted: false };
      syncSendBtn();

      const botMsg = {
        id: botMsgId,
        role: "bot",
        text: `*(Запрос к ${prov.shortName} · \`${selModel || "…"}\`…)*`,
        sourceQuery: text,
        streaming: true,
        meta: null,
      };
      chat.messages.push(botMsg);
      const el = createMessageEl(botMsg);
      chatContainer.appendChild(el);
      scrollToBottom();

      const { effectiveCfg, ragInfo, cleanMode } = buildMemoryAndRagCfg(chat, text, cfg);
      const apiSteps = [
        `🔍 Запрос: «${text.slice(0, 72)}${text.length > 72 ? "…" : ""}»`,
        cleanMode
          ? `🧹 Чистый режим: системный промпт отключён (сообщения отправляются напрямую)`
          : `📝 Системный промпт: свой${effectiveCfg.injectMemory ? " + память" : ""}${effectiveCfg.injectRag ? " + RAG" : ""}${effectiveCfg.injectThink ? " + <think>" : ""}`,
        `💬 История чата: до ${cfg.historyTurns || 20} сообщений`,
        `🌐 Провайдер: ${prov.shortName} · модель \`${selModel || "auto"}\``,
      ];
      if (!cleanMode && ragInfo && ragInfo.used && ragInfo.used.length > 0) {
        apiSteps.push(`📚 RAG: найдено ${ragInfo.used.length} тем (${ragInfo.used.map((u) => `«${u.title}» ${u.score}%`).join(", ")})`);
      }
      updateLiveThought(el, `💭 Размышляю (${prov.shortName})…`, apiSteps, "");

      const payloadMsgs = freeApi.buildChatMessages(chat.messages, text, effectiveCfg);
      const apiT0 = Date.now();
      let liveRenderedAt = 0;
      let partialText = "";
      let partialReasoning = "";
      let res = null;

      try {
        res = await freeApi.chatComplete(payloadMsgs, {
          cfg: effectiveCfg,
          abortCtrl: state.abortCtrl,
          onStatus: (statusLine) => {
            apiSteps.push(`↻ ${statusLine}`);
            updateLiveThought(el, `💭 ${statusLine}`, apiSteps, partialReasoning);
            const body = el.querySelector(".md-body");
            if (body && !partialText) {
              body.innerHTML = `<p><em>${escHtml(statusLine)}</em><span class="cursor-blink"></span></p>`;
            }
          },
          onDelta: (soFar, reasoningSoFar) => {
            if (soFar) partialText = soFar;
            if (reasoningSoFar) partialReasoning = reasoningSoFar;
            const now = Date.now();
            if (now - liveRenderedAt < 65) return;
            liveRenderedAt = now;
            const sec = ((now - apiT0) / 1000).toFixed(1);
            if (partialReasoning) {
              updateLiveThought(
                el,
                partialText ? `💭 Продумал · пишу ответ (${sec} с)` : `💭 Размышляю… (${sec} с)`,
                apiSteps,
                partialReasoning
              );
            }
            const body = el.querySelector(".md-body");
            if (body && partialText) {
              botMsg.text = partialText;
              body.innerHTML = `${renderMarkdown(partialText)}<span class="cursor-blink"></span>`;
            } else if (body && partialReasoning) {
              body.innerHTML = `<p><em>Формулирую ответ…</em><span class="cursor-blink"></span></p>`;
            }
            const distFromBottom = chatScroll.scrollHeight - chatScroll.scrollTop - chatScroll.clientHeight;
            if (distFromBottom < 180) scrollToBottom();
          },
        });
      } catch (err) {
        if (err && err.message === "ABORTED") {
          res = {
            ok: true,
            text: partialText || "*(Запрос остановлен пользователем.)*",
            reasoning: partialReasoning,
            providerId: prov.id,
            providerName: prov.shortName,
            requestedModel: selModel,
            resolvedModel: selModel,
            usage: null,
            elapsedMs: Date.now() - apiT0,
            aborted: true,
            usedFailover: false,
            triedErrors: [],
          };
        } else {
          res = { ok: false, error: String((err && err.message) || err || "Ошибка сети"), triedErrors: [] };
        }
      }

      botMsg.streaming = false;
      if (res && res.ok) {
        apiSteps.push(`✅ Ответ получен от ${res.providerName || prov.shortName} за ${((res.elapsedMs || 0) / 1000).toFixed(1)} с`);
        botMsg.text = res.text;
        botMsg.meta = {
          kind: "api",
          providerId: res.providerId,
          providerName: res.providerName,
          requestedModel: res.requestedModel,
          resolvedModel: res.resolvedModel,
          usage: res.usage,
          elapsedMs: res.elapsedMs,
          reasoning: res.reasoning || partialReasoning || "",
          thoughtSteps: apiSteps,
          ragUsed: ragInfo && ragInfo.used ? ragInfo.used : [],
          noSystemPrompt: cleanMode,
          aborted: Boolean(res.aborted),
          usedFailover: Boolean(res.usedFailover),
          triedErrors: res.triedErrors || [],
        };
        recordChatTurnMemory(chat, text, res.text, { intent: "api" });
      } else {
        const errList = (res && Array.isArray(res.triedErrors) && res.triedErrors.length > 1)
          ? "\n\n**Попытки:**\n" + res.triedErrors.map((e) => `- ${e}`).join("\n")
          : "";
        botMsg.text =
          `Не удалось получить ответ от **${prov.name}** (\`${selModel}\`):\n\n` +
          `> ${(res && res.error) || "Нет ответа от сервера"}${errList}\n\n` +
          `Попробуйте сменить модель/провайдера в панели ниже, нажать **↻** для обновления списка моделей или проверить ключ в **⚙**.`;
        botMsg.apiError = true;
        botMsg.openApiSettings = true;
        botMsg.meta = null;
      }

      el.replaceWith(createMessageEl(botMsg));
      state.generating = false;
      state.abortCtrl = null;
      syncSendBtn();
      saveChats();
      scrollToBottom();
      return;
    }

    // --- Mode: Mini-GPT Autoregressive Transformer (v2.6 Rebrand + Coherence + Relevance Guard + Live Thoughts!) ---
    if (state.mode === "gpt") {
      state.generating = true;
      state.abortCtrl = { aborted: false };
      syncSendBtn();

      const guardOn = state.gptOpts.guardEnabled !== false;
      const gptSteps = [
        `🔍 Режим Mini-GPT (440K локальный трансформер) · Temp=${state.gptOpts.temperature.toFixed(2)}, Top-K=${state.gptOpts.topK}, Top-P=${state.gptOpts.topP.toFixed(2)}`,
        guardOn
          ? `🛡 Анти-бред включён: проверяю связность и смысловую релевантность до показа ответа`
          : `⚡ Сырой режим (Анти-бред выкл.): показываю BPE-токены напрямую`,
      ];

      const botMsg = {
        id: botMsgId,
        role: "bot",
        text: guardOn ? "*(Проверяю генерацию Mini-GPT…)*" : "",
        sourceQuery: text,
        streaming: true,
        liveThoughtTitle: "💭 Анализирую запрос (Mini-GPT)…",
        liveThoughtSteps: gptSteps.slice(),
        meta: null,
      };
      chat.messages.push(botMsg);
      let el = createMessageEl(botMsg);
      chatContainer.appendChild(el);
      scrollToBottom();

      const maxLimit = Math.max(8, Math.min(10000, Math.round(Number(state.gptOpts.maxTokens) || 10000)));
      // In guarded mode buffer up to 96 tokens silently so gibberish NEVER flashes on screen!
      const runOpts = guardOn
        ? Object.assign({}, state.gptOpts, { maxTokens: Math.min(maxLimit, 96), ignoreEos: false })
        : state.gptOpts;

      const res = await miniGpt.generateStream(
        text,
        runOpts,
        (soFar, _tokRes, tokCount) => {
          if (!guardOn) {
            botMsg.text = soFar;
            const body = el.querySelector(".md-body");
            if (body) {
              if (tokCount > 140) {
                body.innerHTML =
                  `<div style="white-space:pre-wrap;word-break:break-word">${escHtml(soFar)}<span class="cursor-blink"></span></div>` +
                  `<div style="margin-top:6px;font-size:11px;font-family:var(--font-mono);color:var(--text-muted)">Генерация: ${tokCount} / ${maxLimit} ток. (нажмите ■ для остановки)</div>`;
              } else {
                body.innerHTML = `${renderMarkdown(soFar)}<span class="cursor-blink"></span>`;
              }
            }
            const distFromBottom = chatScroll.scrollHeight - chatScroll.scrollTop - chatScroll.clientHeight;
            if (distFromBottom < 140) scrollToBottom();
          } else if (tokCount >= 20 && tokCount % 10 === 0 && window.IskraNeural && window.IskraNeural.assessGptCoherence) {
            const chk = window.IskraNeural.assessGptCoherence(soFar, { temperature: state.gptOpts.temperature });
            if (chk.score < 0.42 && state.abortCtrl) {
              state.abortCtrl._guardTripped = true;
              state.abortCtrl.aborted = true;
            }
          }
        },
        state.abortCtrl
      );

      const wasUserAbort = Boolean(state.abortCtrl && state.abortCtrl.aborted && !state.abortCtrl._guardTripped);
      const coh = res.coherence || { ok: Boolean(res.text), score: res.text ? 0.8 : 0, reasons: [] };
      const rel = (window.IskraNeural && typeof window.IskraNeural.assessGptRelevance === "function")
        ? window.IskraNeural.assessGptRelevance(text, res.text, encoder)
        : { ok: true, score: 0.8, reason: "ok" };
      const smalltalkHit = chatMemory ? chatMemory.matchSmalltalk(text, chat, state.userMemory) : null;

      gptSteps.push(
        `📊 Оценка черновика (${res.tokens} ток.): связность **${Math.round(coh.score * 100)}%**${coh.ok ? " ✓" : " ✗"}, ` +
        `попадание в тему **${Math.round(rel.score * 100)}%**${rel.ok ? " ✓" : " ✗"}`
      );

      const shouldRescue = guardOn && !wasUserAbort && (
        Boolean(state.abortCtrl && state.abortCtrl._guardTripped) ||
        !coh.ok ||
        !rel.ok ||
        !res.text ||
        (smalltalkHit && smalltalkHit.intent !== "identity")
      );

      let finalText = res.text || "*(Пустая генерация — снизьте Temp до ~0.50 или переключитесь в «Гибрид».)*";
      let guarded = false;
      let guardSource = "";
      let liveReasoningText = "";
      const badParts = [];
      if (!coh.ok) badParts.push(`шум: ${(coh.reasons || []).slice(0, 2).join(", ") || "низкая связность"}`);
      if (!rel.ok) badParts.push(`не в тему: ${rel.reason}`);
      let guardReason = badParts.join("; ") || "разговорный контекст";

      if (shouldRescue) {
        const rawDraft = res.text || "";
        state.abortCtrl = { aborted: false };
        let rescued = false;
        const rescueT0 = Date.now();

        if (state.internetEnabled && freeApi && !(smalltalkHit && smalltalkHit.intent === "identity")) {
          gptSteps.push(`🔄 Черновик отклонён (${guardReason}) → запрашиваю живой ИИ с памятью и локальным RAG…`);
          updateLiveThought(el, "💭 Размышляю (живой ИИ)…", gptSteps, "");
          const body = el.querySelector(".md-body");
          if (body) body.innerHTML = `<p><em>Формулирую точный ответ…</em><span class="cursor-blink"></span></p>`;
          let liveAt = 0;
          let partialAns = "";
          const live = await tryLiveFreeLlm(chat, text, {
            abortCtrl: state.abortCtrl,
            onStatus: (st) => {
              gptSteps.push(`↻ ${st}`);
              updateLiveThought(el, `💭 ${st}`, gptSteps, liveReasoningText);
            },
            onDelta: (soFar, rSoFar) => {
              if (soFar) partialAns = soFar;
              if (rSoFar) liveReasoningText = rSoFar;
              const now = Date.now();
              if (now - liveAt < 65) return;
              liveAt = now;
              const sec = ((now - rescueT0) / 1000).toFixed(1);
              if (liveReasoningText) {
                updateLiveThought(el, partialAns ? `💭 Продумал · пишу ответ (${sec} с)` : `💭 Размышляю… (${sec} с)`, gptSteps, liveReasoningText);
              }
              if (body && partialAns) body.innerHTML = `${renderMarkdown(partialAns)}<span class="cursor-blink"></span>`;
              const distFromBottom = chatScroll.scrollHeight - chatScroll.scrollTop - chatScroll.clientHeight;
              if (distFromBottom < 180) scrollToBottom();
            },
          });
          if (live && live.res && live.res.ok) {
            finalText = live.res.text;
            liveReasoningText = live.res.reasoning || liveReasoningText;
            guarded = true;
            guardSource = live.res.providerName || "Живой ИИ";
            gptSteps.push(`✅ Связный ответ получен от ${guardSource} (сырой черновик сохранён в X-Ray)`);
            rescued = true;
          }
        }

        if (!rescued && memExtract.pureStatement) {
          finalText = `Запомнил! ${memExtract.added.join(", ")}. *(Проверить память: \`/memory\`.)*`;
          guarded = true;
          guardSource = "🧠 Память";
          gptSteps.push(`🧠 Сохранено в профиль пользователя (IndexedDB)`);
          rescued = true;
        }
        if (!rescued && smalltalkHit) {
          finalText = smalltalkHit.text;
          guarded = true;
          guardSource = "💬 Диалог";
          gptSteps.push(`💬 Распознана разговорная реплика → выбран естественный офлайн-ответ`);
          rescued = true;
        }
        if (!rescued && reasoner) {
          const fu = chatMemory ? chatMemory.resolveFollowUp(text, chat) : { resolvedQuery: text, note: "" };
          const rr = reasoner.reason(fu.resolvedQuery, getMergedCustomKB(), getPredictOpts(), {
            enableReasoning: state.reasoningEnabled,
            memoryNote: fu.note,
          });
          if (rr && rr.mode === "reasoned" && rr.answer) {
            finalText = rr.answer;
            guarded = true;
            guardSource = "Граф знаний";
            gptSteps.push(`🔗 Найден точный ответ в локальном графе знаний (${Math.round((rr.confidence || 0) * 100)}%)`);
            rescued = true;
          } else if (rr && rr.pred && rr.pred.best && rr.pred.tier !== "low") {
            finalText = rr.pred.best.answer;
            guarded = true;
            guardSource = "Bi-Encoder";
            gptSteps.push(`🎯 Найден точный ответ через Bi-Encoder (${Math.round((rr.pred.confidence || 0) * 100)}%)`);
            rescued = true;
          }
        }
        if (!rescued) {
          const miss = (window.IskraNeural && window.IskraNeural.extractFocusEntities(text)) || [];
          gptSteps.push(`⏹ Офлайн-остановка: чтобы не выдавать бред, заблокировал черновик Mini-GPT`);
          finalText =
            (miss.length
              ? `Я пока не знаю тему **«${miss.join(", ")}»** в офлайн-базе, а локальная Mini-GPT (440K) выдала нерелевантный черновик *(скрыт защитой **🛡 Анти-бред**)*.`
              : `Локальная Mini-GPT (440K) выдала бессвязный или не относящийся к вопросу черновик *(скрыт защитой **🛡 Анти-бред**)*.`) +
            `\n\n- Включите **«Сеть»**, чтобы я ответил через живой ИИ и изучил тему\n` +
            `- Или переключитесь на вкладку **«Гибрид»** / **«API»**\n` +
            `- Сырой черновик Mini-GPT можно посмотреть в X-Ray (кнопка ниже).`;
          guarded = true;
          guardSource = "Защита (офлайн)";
        }
        res._rawGptText = rawDraft;
      } else if (guardOn) {
        gptSteps.push(`✅ Черновик прошёл проверку связности и релевантности!`);
      }

      botMsg.streaming = false;
      botMsg.text = finalText;
      botMsg.meta = {
        kind: "gpt",
        tokens: res.tokens,
        elapsedMs: res.elapsedMs,
        tokPerSec: res.tokPerSec,
        trace: res.trace,
        traceTruncated: Boolean(res.traceTruncated),
        slidingWindowUsed: Boolean(res.slidingWindowUsed),
        stoppedBy: guarded ? "anti_gibberish" : (res.stoppedBy || "eos"),
        guarded,
        guardSource,
        guardReason,
        thoughtSteps: gptSteps,
        reasoning: liveReasoningText,
        rawGptText: guarded ? (res._rawGptText || res.text || "") : "",
      };
      recordChatTurnMemory(chat, text, finalText, { intent: "gpt" });

      const freshEl = createMessageEl(botMsg);
      el.replaceWith(freshEl);

      state.generating = false;
      state.abortCtrl = null;
      syncSendBtn();
      saveChats();
      scrollToBottom();
      return;
    }

    // --- Mode: Smart Hybrid (Local Tools -> Memory -> Follow-up -> Live LLM for open/unknown -> Bi-Encoder Graph -> Auto Web Learn!) ---
    const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
    const toolRes = window.IskraTools.runLocalTool(text, { userName: state.userName });

    if (toolRes) {
      let answer = toolRes.answer || "";
      if (toolRes.action === "set_name") {
        state.userName = toolRes.userName;
        lsSet(STORAGE_KEYS.userName, state.userName);
        if (state.userMemory) {
          state.userMemory.name = toolRes.userName;
          saveUserMemory();
        }
      } else if (toolRes.action === "teach") {
        const saved = addCustomKnowledge([toolRes.question], toolRes.teachAnswer);
        const l0 = saved.losses[0], l1 = saved.losses[saved.losses.length - 1];
        answer =
          `Готово! Я обучился и запомнил локально:\n\n` +
          `- **Вопрос:** ${toolRes.question}\n` +
          `- **Ответ:** ${toolRes.teachAnswer}\n` +
          (saved.usedNeural ? `- **Дообучение (28 шагов Adam):** loss \`${l0} → ${l1}\`` : `- Сохранено с подсловным индексом для новых слов.`);
        renderChatList();
      }
      const latencyMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
      const botMsg = {
        id: botMsgId,
        role: "bot",
        text: answer,
        sourceQuery: text,
        meta: { kind: "tool", tool: toolRes.tool, latencyMs },
      };
      chat.messages.push(botMsg);
      chatContainer.appendChild(createMessageEl(botMsg));
      recordChatTurnMemory(chat, text, answer, { intent: "tool" });
      saveChats();
      scrollToBottom();
      return;
    }

    // Pure personal statement ("я учу python и делаю бота", "мне 19 лет", "запомни что я люблю rust")
    if (memExtract.pureStatement && memExtract.added.length > 0) {
      const latencyMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
      const nm = state.userMemory && state.userMemory.name ? `, **${state.userMemory.name}**` : "";
      const answer =
        `Запомнил${nm}! 🧠\n\n` +
        memExtract.added.map((a) => `- ${a}`).join("\n") +
        `\n\n*Эта информация сохранена в IndexedDB и учитывается во всех следующих сообщениях и при работе с живым ИИ. Напишите \`/memory\`, чтобы посмотреть или очистить память.*`;
      const botMsg = {
        id: botMsgId,
        role: "bot",
        text: answer,
        sourceQuery: text,
        meta: { kind: "tool", tool: "🧠 Память чата", latencyMs },
      };
      chat.messages.push(botMsg);
      chatContainer.appendChild(createMessageEl(botMsg));
      saveChats();
      scrollToBottom();
      return;
    }

    // Resolve pronouns / elliptical follow-ups using active topic stack!
    const followInfo = chatMemory
      ? chatMemory.resolveFollowUp(text, chat)
      : { resolvedQuery: text, usedMemory: false, note: "", action: null };
    const effectiveQuery = followInfo.resolvedQuery || text;

    // Context follow-up: "подробнее" / "ещё" from saved KB entry
    if (chat.lastEntryId && (followInfo.action === "followup" || isFollowupQuery(text))) {
      const ov = state.cloudDb && state.cloudDb.overrides && state.cloudDb.overrides[chat.lastEntryId];
      const basePrev = encoder.kbById.get(chat.lastEntryId);
      const prev =
        (basePrev && ov ? Object.assign({}, basePrev, ov) : basePrev) ||
        (state.cloudDb && state.cloudDb.entries ? state.cloudDb.entries.find((x) => x.id === chat.lastEntryId) : null) ||
        state.customKB.find((x) => x.id === chat.lastEntryId);
      if (prev && prev.followup) {
        const latencyMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
        const botMsg = {
          id: botMsgId,
          role: "bot",
          text: prev.followup,
          related: prev.related || [],
          hasFollowup: false,
          meta: {
            kind: "tool",
            tool: prev.isCloud ? "Контекст (облачная база)" : (prev.learnedFromWeb ? "Контекст (из сети)" : "Контекст"),
            latencyMs,
          },
        };
        chat.messages.push(botMsg);
        chatContainer.appendChild(createMessageEl(botMsg));
        recordChatTurnMemory(chat, text, prev.followup, { title: prev.title, entryId: prev.id, intent: "followup" });
        saveChats();
        scrollToBottom();
        return;
      }
    }

    // Offline-capable "объясни проще / короче" on last bot answer
    if (followInfo.action === "simplify" && !state.internetEnabled && chatMemory) {
      const cm = chatMemory.ensureChatMemory(chat);
      const simp = chatMemory.simplifyLastAnswer(cm.lastAnswer, followInfo.topicLabel);
      if (simp) {
        const latencyMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
        const botMsg = {
          id: botMsgId,
          role: "bot",
          text: simp,
          sourceQuery: text,
          meta: { kind: "tool", tool: "🧠 Память (кратко)", latencyMs },
        };
        chat.messages.push(botMsg);
        chatContainer.appendChild(createMessageEl(botMsg));
        saveChats();
        scrollToBottom();
        return;
      }
    }

    // Casual smalltalk fallback applies ONLY when user explicitly chose offline cards (forceLocalKb)
    const smalltalk = forceLocalKb && chatMemory ? chatMemory.matchSmalltalk(text, chat, state.userMemory) : null;
    if (smalltalk && (smalltalk.intent === "identity" || smalltalk.intent === "reaction_ok" || smalltalk.intent === "reaction_laugh" || !state.internetEnabled)) {
      const latencyMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
      const botMsg = {
        id: botMsgId,
        role: "bot",
        text: smalltalk.text,
        sourceQuery: text,
        meta: { kind: "tool", tool: "💬 Диалог", latencyMs },
      };
      chat.messages.push(botMsg);
      chatContainer.appendChild(createMessageEl(botMsg));
      saveChats();
      scrollToBottom();
      return;
    }

    // Helper for streaming a Live Free LLM response DIRECTLY (no silent keyword fallback!)
    const runHybridLiveLlm = async (statusLabel, queryForRag, extraSteps) => {
      if (!state.internetEnabled || !freeApi) {
        return { ok: false, error: "Интернет отключён в приложении.", triedErrors: [] };
      }
      state.generating = true;
      state.abortCtrl = { aborted: false };
      syncSendBtn();

      const curApiCfg = state.apiCfg || freeApi.loadConfig();
      const isClean = Boolean(curApiCfg.noSystemPrompt || (!String(curApiCfg.systemPrompt || "").trim() && !curApiCfg.injectMemory && !curApiCfg.injectRag && !curApiCfg.injectThink));
      const hSteps = [];
      hSteps.push(`🔍 ${statusLabel}`);
      hSteps.push(isClean
        ? "🧹 Чистый режим: системный промпт отключён (запрос идёт напрямую в модель)"
        : "📝 Используется ваш системный промпт из настроек API");
      if (Array.isArray(extraSteps)) extraSteps.forEach((s) => hSteps.push(s));

      const botMsg = {
        id: botMsgId,
        role: "bot",
        text: "*(Подключаюсь к LLM…)*",
        sourceQuery: text,
        streaming: true,
        liveThoughtTitle: "💭 Жду ответ LLM…",
        liveThoughtSteps: hSteps.slice(),
        meta: null,
      };
      chat.messages.push(botMsg);
      const el = createMessageEl(botMsg);
      chatContainer.appendChild(el);
      scrollToBottom();

      const hT0 = Date.now();
      let liveAt = 0;
      let partial = "";
      let partialReason = "";
      const live = await tryLiveFreeLlm(chat, queryForRag || text, {
        abortCtrl: state.abortCtrl,
        onStatus: (st) => {
          hSteps.push(`↻ ${st}`);
          updateLiveThought(el, `💭 ${st}`, hSteps, partialReason);
        },
        onDelta: (soFar, rSoFar) => {
          if (soFar) partial = soFar;
          if (rSoFar) partialReason = rSoFar;
          const now = Date.now();
          if (now - liveAt < 65) return;
          liveAt = now;
          const sec = ((now - hT0) / 1000).toFixed(1);
          if (partialReason) {
            updateLiveThought(
              el,
              partial ? `💭 Продумал · пишу ответ (${sec} с)` : `💭 Размышляю… (${sec} с)`,
              hSteps,
              partialReason
            );
          }
          const body = el.querySelector(".md-body");
          if (body && partial) {
            botMsg.text = partial;
            body.innerHTML = `${renderMarkdown(partial)}<span class="cursor-blink"></span>`;
          }
          const distFromBottom = chatScroll.scrollHeight - chatScroll.scrollTop - chatScroll.clientHeight;
          if (distFromBottom < 180) scrollToBottom();
        },
      });

      if (live && live.aborted) {
        botMsg.streaming = false;
        botMsg.text = partial || "*(Запрос остановлен пользователем.)*";
        botMsg.meta = {
          kind: "api",
          providerName: "LLM",
          resolvedModel: "aborted",
          elapsedMs: Date.now() - hT0,
          aborted: true,
          noSystemPrompt: Boolean(live.cleanMode),
          thoughtSteps: hSteps,
          reasoning: partialReason,
          ragUsed: [],
        };
        el.replaceWith(createMessageEl(botMsg));
        state.generating = false;
        state.abortCtrl = null;
        syncSendBtn();
        saveChats();
        scrollToBottom();
        return { ok: true };
      }

      if (live && live.res && live.res.ok) {
        const usedRag = (live.ragInfo && live.ragInfo.used) || [];
        if (usedRag.length) {
          hSteps.push(`📚 RAG: подтянуто ${usedRag.length} тем (${usedRag.map((u) => `«${u.title}» ${u.score}%`).join(", ")})`);
        }
        hSteps.push(`✅ Ответ получен от ${live.res.providerName || "LLM"} (${((live.res.elapsedMs || 0) / 1000).toFixed(1)} с)`);
        botMsg.streaming = false;
        botMsg.text = live.res.text;
        botMsg.meta = {
          kind: "api",
          providerId: live.res.providerId,
          providerName: live.res.providerName || "LLM",
          requestedModel: live.res.requestedModel,
          resolvedModel: live.res.resolvedModel,
          usage: live.res.usage,
          elapsedMs: live.res.elapsedMs,
          reasoning: live.res.reasoning || partialReason || "",
          thoughtSteps: hSteps,
          ragUsed: usedRag,
          noSystemPrompt: Boolean(live.cleanMode),
          usedFailover: Boolean(live.res.usedFailover),
          triedErrors: live.res.triedErrors || [],
        };
        el.replaceWith(createMessageEl(botMsg));
        recordChatTurnMemory(chat, text, live.res.text, { intent: "llm" });
        state.generating = false;
        state.abortCtrl = null;
        syncSendBtn();
        saveChats();
        scrollToBottom();
        return { ok: true };
      }

      // Remove placeholder and return EXACT error reasons (NEVER silently fall back to keyword cards!)
      const idx = chat.messages.findIndex((m) => m.id === botMsgId);
      if (idx >= 0) chat.messages.splice(idx, 1);
      el.remove();
      state.generating = false;
      state.abortCtrl = null;
      syncSendBtn();
      return {
        ok: false,
        error: (live && live.res && live.res.error) || "Все бесплатные LLM-шлюзы не ответили.",
        triedErrors: (live && live.res && Array.isArray(live.res.triedErrors) ? live.res.triedErrors : []),
      };
    };

    // v2.7 DIRECT LLM-FIRST ROUTING (no silent fallback to keyword cards!)
    if (!forceLocalKb) {
      let apiFail = null;
      if (state.internetEnabled && freeApi) {
        const out = await runHybridLiveLlm("Отправляю запрос напрямую в LLM (без поиска по ключевым словам)", text);
        if (out && out.ok) return;
        apiFail = out;
      }
      // Seamless automatic fallback to REAL on-device GGUF model if downloaded & loaded!
      if (localLlm && localLlm.getStatus().loaded) {
        const note = apiFail
          ? `↻ Внешний API недоступен (${apiFail.error}) → отвечаю скачанной офлайн LLM`
          : "📴 Сеть выключена → отвечаю скачанной офлайн LLM";
        const okLocal = await runOnDeviceGguf(note);
        if (okLocal) return;
      }
      // Honest, transparent diagnostic card with 1-tap actions (zero fake keyword answers!)
      const errs = (apiFail && apiFail.triedErrors && apiFail.triedErrors.length)
        ? apiFail.triedErrors
        : (apiFail && apiFail.error ? [apiFail.error] : []);
      const failText = !state.internetEnabled
        ? "**Сеть выключена, а офлайн LLM (`.gguf`) ещё не скачана.**\n\n" +
          "Чтобы бот отвечал как настоящая нейросеть (а не искал по ключевым словам):\n" +
          "- Включите **«Сеть»** (бесплатные API без ключа)\n" +
          "- Или скачайте локальную **GGUF-модель** на телефон (`Qwen 2.5 0.5B` ~400 MB — работает в авиарежиме)"
        : "**Бесплатные безключевые API сейчас не ответили** *(тихий откат на поиск по ключевым словам отключён)*.\n\n" +
          "**Причины по провайдерам:**\n" +
          (errs.length ? errs.map((e) => `- \`${e}\``).join("\n") : "- Нет соединения с серверами") +
          "\n\nЧто можно сделать:\n" +
          "- Нажмите **«↻ Повторить»** или выберите другой шлюз / бесплатный ключ (Groq, Gemini, OpenRouter)\n" +
          "- Или скачайте **офлайн LLM (`.gguf`)** прямо на телефон — она вообще не зависит от внешних серверов.";
      const botMsg = {
        id: botMsgId,
        role: "bot",
        text: failText,
        sourceQuery: text,
        llmFailQuery: text,
        apiError: true,
        meta: null,
      };
      chat.messages.push(botMsg);
      chatContainer.appendChild(createMessageEl(botMsg));
      saveChats();
      scrollToBottom();
      return;
    }

    // Legacy offline card lookup (ONLY runs when user explicitly clicks "📚 Искать в офлайн-карточках")
    const wantsOpenLlm = false;
    if (wantsOpenLlm) {
      const ok = await runHybridLiveLlm("Думаю…", effectiveQuery);
      if (ok && ok.ok) return;
      if (smalltalk) {
        const botMsg = {
          id: botMsgId,
          role: "bot",
          text: smalltalk.text,
          sourceQuery: text,
          meta: { kind: "tool", tool: "💬 Диалог", latencyMs: (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0 },
        };
        chat.messages.push(botMsg);
        chatContainer.appendChild(createMessageEl(botMsg));
        saveChats();
        scrollToBottom();
        return;
      }
      if (followInfo.action === "simplify" && chatMemory) {
        const simp = chatMemory.simplifyLastAnswer(chatMemory.ensureChatMemory(chat).lastAnswer, followInfo.topicLabel);
        if (simp) {
          const botMsg = { id: botMsgId, role: "bot", text: simp, sourceQuery: text, meta: { kind: "tool", tool: "🧠 Память (кратко)", latencyMs: 1 } };
          chat.messages.push(botMsg);
          chatContainer.appendChild(createMessageEl(botMsg));
          saveChats();
          scrollToBottom();
          return;
        }
      }
    }

    // Real Neural Bi-Encoder + v2.5 Entity-Guarded Multi-Hop Semantic Graph Reasoner!
    const mergedKB = getMergedCustomKB();
    const predOpts = getPredictOpts();
    let reasonedRes = null;
    if (reasoner) {
      try {
        reasonedRes = reasoner.reason(effectiveQuery, mergedKB, predOpts, {
          enableReasoning: state.reasoningEnabled,
          memoryNote: followInfo.usedMemory ? followInfo.note : "",
        });
      } catch (_) {
        reasonedRes = null;
      }
    }

    const pred = (reasonedRes && reasonedRes.pred) || encoder.predict(effectiveQuery, mergedKB, predOpts);
    const missingEnts = (reasonedRes && reasonedRes.missingEntities) || pred.missingEntities || [];
    const isLowConfidence = (reasonedRes && reasonedRes.mode === "low") || pred.tier === "low" || !pred.best;
    const isAmbiguousMed = !isLowConfidence && pred.confidence < 0.68 && !(pred.best && (pred.best.exact || pred.best._entityMatch === "title")) && !(reasonedRes && reasonedRes.mode === "direct");

    // Unknown / missing-entity / ambiguous-med query while online (skipped if user explicitly requested offline cards!)
    if (!forceLocalKb && (isLowConfidence || isAmbiguousMed) && state.internetEnabled) {
      const reasonLbl = missingEnts.length
        ? `Темы «${missingEnts.join(", ")}» нет в локальной базе — спрашиваю живой ИИ`
        : (isAmbiguousMed
            ? `Локальная уверенность невысокая (${Math.round(pred.confidence * 100)}%) — уточняю через живой ИИ`
            : "Не нашёл точной карточки офлайн — спрашиваю живой ИИ");
      const okLlm = await runHybridLiveLlm(reasonLbl, effectiveQuery);
      if (okLlm && okLlm.ok) return;
      if (isAmbiguousMed) {
        // Fall through to local answer if online LLM failed
      } else if (webLearner && typeof webLearner.researchItem === "function") {
        const lookupTopic = missingEnts.length
          ? missingEnts.map((e) => (e === "cpp" ? "C++" : (e === "csharp" ? "C#" : (e === "golang" ? "Go язык программирования" : e)))).join(" ")
          : effectiveQuery.replace(/^(?:а\s+)?(?:ты\s+)?(?:знаешь|слышал|расскажи|объясни)(?:\s+ли)?(?:\s+ты)?(?:\s+(?:про|о|что такое))?\s+/i, "").trim();
        if (lookupTopic && lookupTopic.length >= 2) {
          state.generating = true;
          state.abortCtrl = { aborted: false };
          syncSendBtn();
          const botMsg = {
            id: botMsgId,
            role: "bot",
            text: `*(🌐 Изучаю «${lookupTopic}» в интернете и сохраняю в базу…)*`,
            sourceQuery: text,
            streaming: true,
            meta: null,
          };
          chat.messages.push(botMsg);
          const el = createMessageEl(botMsg);
          chatContainer.appendChild(el);
          scrollToBottom();
          const wt0 = typeof performance !== "undefined" ? performance.now() : Date.now();
          let webDone = false;
          try {
            const wRes = await webLearner.researchItem({ type: "topic", query: lookupTopic }, { abortCtrl: state.abortCtrl });
            if (wRes && wRes.ok && wRes.data) {
              const d = wRes.data;
              const saved = addCustomKnowledge(d.questions, d.answer, {
                title: d.title,
                followup: d.followup,
                keywords: d.keywords,
                sources: d.sources,
                learnedFromWeb: true,
                steps: 28,
              });
              invalidateReasoner();
              if (customCountBadge) customCountBadge.textContent = String(state.customKB.length);
              botMsg.streaming = false;
              const isKnowQ = /^(?:а\s+)?(?:ты\s+)?(?:знаешь|знаеш|слышал)/i.test(text);
              botMsg.text =
                (isKnowQ ? `**Да! Только что изучил «${d.title}» в интернете и запомнил навсегда:**\n\n` : "") +
                d.answer;
              botMsg.hasFollowup = Boolean(d.followup);
              if (saved && saved.entry) chat.lastEntryId = saved.entry.id;
              botMsg.meta = {
                kind: "web_learn",
                mode: "learn",
                learned: 1,
                total: 1,
                bytesRead: wRes.bytesRead || 0,
                elapsedMs: (typeof performance !== "undefined" ? performance.now() : Date.now()) - wt0,
                items: [{ query: lookupTopic, ok: true, providers: (d.providersUsed || []).join(", ") || "Web", lossText: "28 шагов Adam" }],
              };
              el.replaceWith(createMessageEl(botMsg));
              recordChatTurnMemory(chat, effectiveQuery, d.answer, { title: d.title, entryId: saved && saved.entry ? saved.entry.id : null, intent: "web_auto" });
              webDone = true;
            }
          } catch (_) {}
          if (!webDone) {
            const idx = chat.messages.findIndex((m) => m.id === botMsgId);
            if (idx >= 0) chat.messages.splice(idx, 1);
            el.remove();
          }
          state.generating = false;
          state.abortCtrl = null;
          syncSendBtn();
          if (webDone) {
            saveChats();
            scrollToBottom();
            return;
          }
        }
      }
    }

    let replyText = "";
    let related = [];
    let hasFollowup = false;
    let isReasoned = false;
    let confVal = pred.confidence;
    let tierVal = pred.tier;
    let latencyVal = pred.latencyMs;
    let chosenTitle = "";
    let chosenEntryId = null;

    if (reasonedRes && reasonedRes.mode === "reasoned" && reasonedRes.answer) {
      isReasoned = true;
      replyText = reasonedRes.answer;
      related = reasonedRes.related || [];
      hasFollowup = Boolean(reasonedRes.hasFollowup);
      confVal = reasonedRes.confidence;
      tierVal = reasonedRes.tier;
      latencyVal = reasonedRes.latencyMs;
      if (reasonedRes.primaryEntryId) {
        chat.lastEntryId = reasonedRes.primaryEntryId;
        chosenEntryId = reasonedRes.primaryEntryId;
      }
      if (reasonedRes.usedNodes && reasonedRes.usedNodes[0]) chosenTitle = reasonedRes.usedNodes[0].title;
    } else if (isLowConfidence) {
      const queuedAuto = Boolean(autoLearner && autoLearner.getSnapshot().cfg.useMissed && autoLearner.enqueueMissed(text));
      const suggestions = (pred.topMatches || [])
        .filter((m) => m.score >= 0.25 && m._entityMatch !== "rival")
        .slice(0, 3)
        .map((m) => m.id)
        .filter((id) => encoder.kbById.has(id));
      related = suggestions;
      const prettyMiss = missingEnts.map((e) => (e === "cpp" ? "C++" : (e === "csharp" ? "C#" : (e === "golang" ? "Go" : e))));
      replyText = prettyMiss.length
        ? `В локальной базе знаний пока нет записи про **${prettyMiss.join(", ")}** *(специально не подменяю другой темой)*.\n\n` +
          `- ${state.internetEnabled ? "Нажмите **«🌐 Изучить в интернете»** ниже, чтобы скачать и запомнить офлайн" : "Включите **«Сеть»** — тогда я сразу отвечу через живой ИИ и изучу тему в интернете"}\n` +
          `- Или обучите вручную: \`запомни: что такое ${prettyMiss[0]} = ваш ответ\``
        : `Я пока не знаю точного ответа на этот вопрос в офлайн-базе (уверенность **${Math.round(pred.confidence * 100)}%**, порог **${Math.round(pred.thresholds.low * 100)}%**).\n\n` +
          `Чтобы не выдумывать:\n` +
          `- ${state.internetEnabled ? "Нажмите **«🌐 Изучить в интернете»** ниже (или \`/Learn_how\` со списком тем)" : "Включите **«Сеть»** — для свободных вопросов подключится живой ИИ и поиск"}\n` +
          `- Или научите вручную: \`запомни: ${text} = ваш ответ\``;
      if (queuedAuto && state.internetEnabled && autoSnap && autoSnap.cfg.enabled) {
        replyText += `\n\n*🧠 Вопрос добавлен в очередь **фонового авто-обучения** — скоро я сам изучу его в сети.*`;
      }
      tierVal = "low";
    } else {
      replyText = pred.best.answer;
      if (pred.best.id === "greet_hello" && state.userName) {
        replyText = replyText.replace("Привет!", `Привет, **${state.userName}**!`);
      }
      related = pred.best.related || [];
      hasFollowup = Boolean(pred.best.followup);
      chat.lastEntryId = pred.best.id;
      chosenEntryId = pred.best.id;
      chosenTitle = pred.best.title;
    }

    const fallbackSteps = [];
    if (state.reasoningEnabled) {
      if (followInfo && followInfo.usedMemory && followInfo.note) fallbackSteps.push(`🧠 ${followInfo.note}`);
      fallbackSteps.push(`🔍 Bi-Encoder: поиск по ${encoder.kb.length + mergedKB.length} темам (знакомых слов: ${Math.round((pred.knownRatio || 0) * 100)}%)`);
      if (isLowConfidence) {
        if (missingEnts.length) {
          fallbackSteps.push(`🛡 Защита сущностей: «${missingEnts.join(", ")}» отсутствует в локальной базе — подмена заблокирована`);
        } else {
          fallbackSteps.push(`⏹ Уверенность ${Math.round((confVal || 0) * 100)}% ниже порога ${Math.round(((pred.thresholds && pred.thresholds.low) || 0.4) * 100)}% — воздержался от выдумки`);
        }
      } else if (pred.best) {
        fallbackSteps.push(`✅ Выбрана тема «${pred.best.title}» (${Math.round((confVal || 0) * 100)}%, ${pred.best.topicLabel || "база"})`);
      }
    }
    const rawThoughtSteps = isReasoned
      ? reasonedRes.thoughtSteps
      : (reasonedRes && Array.isArray(reasonedRes.thoughtSteps) && reasonedRes.thoughtSteps.length > 0
          ? reasonedRes.thoughtSteps
          : fallbackSteps);

    const botMsg = {
      id: botMsgId,
      role: "bot",
      text: replyText,
      sourceQuery: text,
      related,
      hasFollowup,
      retryWithNet: isLowConfidence && !state.internetEnabled ? text : undefined,
      meta: {
        kind: "encoder",
        confidence: confVal,
        tier: tierVal,
        topicLabel: pred.best ? pred.best.topicLabel : "Синтез",
        knownRatio: pred.knownRatio,
        wordAtt: pred.wordAtt,
        topMatches: (pred.topMatches || []).map((m) => ({ title: m.title, score: m.score })),
        topicProbs: pred.topicProbs,
        latencyMs: latencyVal,
        reasoned: isReasoned,
        intentLabel: isReasoned ? reasonedRes.intentLabel : "",
        thoughtSteps: rawThoughtSteps,
        usedNodes: isReasoned ? reasonedRes.usedNodes : [],
        linksFound: isReasoned ? reasonedRes.linksFound : [],
        graphStats: isReasoned ? reasonedRes.graphStats : null,
      },
    };
    chat.messages.push(botMsg);
    chatContainer.appendChild(createMessageEl(botMsg));
    if (!isLowConfidence) {
      recordChatTurnMemory(chat, effectiveQuery, replyText, { title: chosenTitle, entryId: chosenEntryId, intent: isReasoned ? reasonedRes.intent : "encoder" });
    }
    saveChats();
    scrollToBottom();
  }

  // ---------- /Learn_how & /web Online Research + Self-Training ----------
  async function handleWebLearnCommand(cmd, rawText, chat, botMsgId) {
    if (cmd.items.length === 0) {
      const botMsg = {
        id: botMsgId,
        role: "bot",
        text: webLearner.usageHelpMarkdown(),
        meta: { kind: "tool", tool: cmd.command, latencyMs: 0.2 },
      };
      chat.messages.push(botMsg);
      chatContainer.appendChild(createMessageEl(botMsg));
      saveChats();
      scrollToBottom();
      return;
    }

    if (!state.internetEnabled) {
      const botMsg = {
        id: botMsgId,
        role: "bot",
        text:
          `Доступ в интернет сейчас **отключён** (активен офлайн-режим).\n\n` +
          `Нажмите кнопку **«🌐 Включить сеть и повторить»** ниже или переключатель **«Офлайн / Сеть»** в правом верхнем углу.`,
        retryWithNet: rawText,
        meta: { kind: "tool", tool: "Сеть выключена", latencyMs: 0.1 },
      };
      chat.messages.push(botMsg);
      chatContainer.appendChild(createMessageEl(botMsg));
      saveChats();
      scrollToBottom();
      return;
    }

    const total = cmd.items.length;
    const isSearchOnly = cmd.mode === "search" && total === 1;
    const startTs = typeof performance !== "undefined" ? performance.now() : Date.now();

    state.generating = true;
    state.abortCtrl = { aborted: false };
    syncSendBtn();

    const lines = cmd.items.map((it, idx) => `⌛ **[${idx + 1}/${total}]** ${it.query} — *в очереди*`);
    const renderProgressMd = (header) =>
      `${header}\n\n${lines.join("\n")}` +
      (cmd.truncated > 0 ? `\n\n*Примечание: пропущено ${cmd.truncated} лишних строк (лимит ${webLearner.MAX_BATCH} за раз).*` : "");

    const botMsg = {
      id: botMsgId,
      role: "bot",
      text: renderProgressMd(isSearchOnly ? `🌐 **Ищу в интернете…**` : `🌐 **Обучение \`${cmd.command}\` (${total} ${total === 1 ? "запрос" : total < 5 ? "запроса" : "запросов"})…**`),
      streaming: true,
      meta: null,
    };
    chat.messages.push(botMsg);
    const el = createMessageEl(botMsg);
    chatContainer.appendChild(el);
    scrollToBottom();

    const updateLive = (md) => {
      botMsg.text = md;
      const body = el.querySelector(".md-body");
      if (body) body.innerHTML = `${renderMarkdown(md)}<span class="cursor-blink"></span>`;
      scrollToBottom();
    };

    const resultsMeta = [];
    const learnedChips = [];
    let learnedCount = 0;
    let totalBytes = 0;
    let singleSavedEntry = null;
    let singleDraft = null;
    let aborted = false;
    let quotaWarn = false;

    for (let i = 0; i < total; i++) {
      if (state.abortCtrl && state.abortCtrl.aborted) {
        aborted = true;
        lines[i] = `⏹ **[${i + 1}/${total}]** ${cmd.items[i].query} — *остановлено*`;
        continue;
      }
      const item = cmd.items[i];
      const setStatus = (st) => {
        lines[i] = `⏳ **[${i + 1}/${total}]** ${item.query} — *${st}*`;
        updateLive(
          renderProgressMd(
            isSearchOnly
              ? `🌐 **Ищу в интернете…**`
              : `🌐 **Обучаюсь из интернета (${i + 1}/${total})…**`
          )
        );
      };

      setStatus("подключаюсь…");
      try {
        const res = await webLearner.researchItem(item, {
          abortCtrl: state.abortCtrl,
          onProgress: (st) => setStatus(st),
        });
        totalBytes += res.bytesRead || 0;

        if (!res.ok || !res.data) {
          lines[i] = `❌ **[${i + 1}/${total}]** ${item.query} — ${res.error || "не найдено"}`;
          resultsMeta.push({ query: item.query, ok: false, error: res.error || "не найдено" });
          updateLive(renderProgressMd(`🌐 **Обучаюсь из интернета (${i + 1}/${total})…**`));
          continue;
        }

        const d = res.data;
        const provTxt = d.providersUsed.join(", ") || "Web";

        if (isSearchOnly) {
          singleDraft = d;
          learnedCount = 1;
          resultsMeta.push({ query: item.query, ok: true, providers: provTxt, lossText: "не сохранено" });
          break;
        }

        setStatus(`обучаю нейросеть (32 шага Adam)…`);
        // Yield a frame so progress text paints cleanly on Android WebView
        await new Promise((r) => setTimeout(r, 15));

        const saved = addCustomKnowledge(d.questions, d.answer, {
          title: d.title,
          followup: d.followup,
          keywords: d.keywords,
          sources: d.sources,
          learnedFromWeb: true,
          steps: 32,
        });
        if (!saved.persisted) quotaWarn = true;
        singleSavedEntry = saved;
        learnedCount++;

        const lossTxt =
          saved.usedNeural && saved.losses && saved.losses.length
            ? `loss ${saved.losses[0]} → ${saved.losses[saved.losses.length - 1]}`
            : `индекс (${d.keywords.length} ключей)`;
        const kbTxt = webLearner.formatBytes(res.bytesRead || 0);
        lines[i] = `✅ **[${i + 1}/${total}]** **${d.title}** — *${provTxt}* · ${kbTxt} · \`${lossTxt}\``;
        resultsMeta.push({ query: item.query, ok: true, providers: provTxt, lossText: lossTxt });

        // Prefer natural question for test chip
        const testChip = item.url && item.query === item.url ? d.title : item.query;
        learnedChips.push(testChip);
      } catch (err) {
        if (err && err.message === "ABORTED") {
          aborted = true;
          lines[i] = `⏹ **[${i + 1}/${total}]** ${item.query} — *остановлено*`;
        } else {
          const em = (err && err.message) || "ошибка сети";
          lines[i] = `❌ **[${i + 1}/${total}]** ${item.query} — ${em}`;
          resultsMeta.push({ query: item.query, ok: false, error: em });
        }
      }
    }

    const elapsedMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTs;
    botMsg.streaming = false;

    if (isSearchOnly && singleDraft) {
      botMsg.text = singleDraft.answer;
      botMsg.webDraft = singleDraft;
      botMsg.webDraftSaved = false;
    } else if (total === 1 && learnedCount === 1 && singleSavedEntry) {
      // Single /Learn_how query: immediately show the full learned answer + confirmation!
      const m0 = resultsMeta[0];
      botMsg.text =
        `✅ **Изучено и запомнено** (*${m0.providers}* · \`${m0.lossText}\` · работает офлайн):\n\n` +
        singleSavedEntry.answer +
        (quotaWarn ? `\n\n*Внимание: localStorage почти заполнен — удалите старые записи в «Научить ИИ».*` : "") +
        (state.mode === "gpt" ? `\n\n*Подсказка: новые знания сразу доступны в режиме **«Гибрид»**.*` : "");
      botMsg.hasFollowup = Boolean(singleSavedEntry.followup);
      chat.lastEntryId = singleSavedEntry.id;
    } else {
      // Multi-query batch summary!
      const header = aborted
        ? `⏹ **Обучение остановлено:** изучено **${learnedCount} из ${total}** (${webLearner.formatBytes(totalBytes)} за ${(elapsedMs / 1000).toFixed(1)} с)`
        : learnedCount === total
          ? `✅ **Обучение завершено!** Изучено **${learnedCount} из ${total}** (${webLearner.formatBytes(totalBytes)} за ${(elapsedMs / 1000).toFixed(1)} с)`
          : learnedCount > 0
            ? `⚡ **Обучение завершено частично:** изучено **${learnedCount} из ${total}** (${webLearner.formatBytes(totalBytes)} за ${(elapsedMs / 1000).toFixed(1)} с)`
            : `❌ **Не удалось изучить запросы (${total})** — проверьте доступ к интернету или передайте прямую \`https://\` ссылку.`;

      let footer = "";
      if (learnedCount > 0) {
        footer =
          `\n\nНовые знания обучены (32 шага Adam в ℝ⁹⁶) и сохранены локально — теперь можно спрашивать меня по этим темам **даже без интернета**.` +
          (state.mode === "gpt" ? ` *(Переключитесь в **«Гибрид»**, чтобы спрашивать по новым знаниям.)*` : "");
      }
      if (quotaWarn) {
        footer += `\n\n*Внимание: память localStorage заполнена — экспортируйте или очистите часть записей в «Научить ИИ».*`;
      }
      botMsg.text = renderProgressMd(header) + footer;
      botMsg.customChips = learnedChips;
    }

    botMsg.meta = {
      kind: "web_learn",
      mode: isSearchOnly ? "search" : "learn",
      total,
      learned: learnedCount,
      bytesRead: totalBytes,
      elapsedMs,
      items: resultsMeta,
    };

    const freshEl = createMessageEl(botMsg);
    el.replaceWith(freshEl);

    state.generating = false;
    state.abortCtrl = null;
    syncSendBtn();
    renderChatList();
    saveChats();
    scrollToBottom();
  }

  // ---------- On-Device Neural Teaching (Custom KB) ----------
  function addCustomKnowledge(questions, answer, extra) {
    const opts = extra || {};
    const cleanQs = questions.map((q) => q.trim()).filter(Boolean);
    const trained = encoder.trainCustomPrototype(cleanQs, opts.steps || 28);
    const entry = {
      id: "u_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
      title: opts.title ? String(opts.title).trim() : cleanQs[0],
      questions: cleanQs,
      answer: answer.trim(),
      followup: opts.followup ? String(opts.followup).slice(0, 2400) : "",
      keywords: Array.isArray(opts.keywords) ? opts.keywords.slice(0, 18) : [],
      sources: Array.isArray(opts.sources) ? opts.sources.slice(0, 3) : [],
      learnedFromWeb: Boolean(opts.learnedFromWeb),
      autoLearned: Boolean(opts.autoLearned),
      autoKind: opts.autoKind ? String(opts.autoKind) : "",
      prototype: trained.prototype,
      losses: trained.losses,
      usedNeural: trained.usedNeural,
      createdAt: Date.now(),
    };
    // Update if exact same primary question already exists
    const normPrimary = window.IskraNeural.normalizeText(cleanQs[0]);
    const existingIdx = state.customKB.findIndex(
      (x) => window.IskraNeural.normalizeText((x.questions || [x.question])[0]) === normPrimary
    );
    if (existingIdx >= 0) state.customKB[existingIdx] = entry;
    else state.customKB.unshift(entry);
    const persisted = opts.skipPersist ? true : persistHeavy(STORAGE_KEYS.customKB, state.customKB);
    if (!opts.skipPersist) invalidateReasoner();
    customCountBadge.textContent = String(state.customKB.length);
    return Object.assign({ persisted }, entry);
  }

  function openTeachModal(prefillQ) {
    const modal = document.getElementById("teachModal");
    const qInput = document.getElementById("teachQ");
    const aInput = document.getElementById("teachA");
    const st = document.getElementById("trainStatus");
    st.classList.remove("visible");
    if (prefillQ !== undefined) {
      qInput.value = prefillQ;
      aInput.value = "";
    }
    renderCustomList();
    modal.classList.add("open");
    setTimeout(() => (prefillQ ? aInput : qInput).focus(), 60);
  }

  function renderCustomList() {
    const list = document.getElementById("customList");
    document.getElementById("customListCount").textContent = String(state.customKB.length);
    if (state.customKB.length === 0) {
      list.innerHTML = '<div style="font-size:13px;color:var(--text-muted);padding:8px 0">Пока нет пользовательских знаний. Добавьте первый вопрос выше!</div>';
      return;
    }
    const visibleItems = state.customKB.slice(0, 120);
    const truncBanner = state.customKB.length > 120
      ? `<div style="font-size:12px;color:var(--text-muted);padding:4px 0 8px">Показаны последние <strong>120</strong> из <strong>${state.customKB.length.toLocaleString("ru-RU")}</strong> записей (остальные хранятся в безлимитной базе IndexedDB и участвуют в поиске и графе рассуждений).</div>`
      : "";
    list.innerHTML = truncBanner + visibleItems.map((item) => {
      const qs = item.questions || [item.question];
      const lossTxt = item.usedNeural && item.losses && item.losses.length
        ? `loss ${item.losses[0]} → ${item.losses[item.losses.length - 1]}`
        : "подсловный индекс";
      const webTag = item.autoLearned
        ? '<span class="learn-tag-auto">АВТО</span>'
        : (item.learnedFromWeb ? '<span class="learn-tag-web">WEB</span>' : "");
      const srcHost = item.sources && item.sources.length
        ? " · " + item.sources.map((s) => s.host || s.provider).filter(Boolean).join(", ")
        : "";
      const previewAns = item.answer.length > 200 ? item.answer.slice(0, 198) + "…" : item.answer;
      return (
        `<div class="custom-card">` +
        `<div class="custom-card-body">` +
        `<div class="custom-card-q">${webTag}${escHtml(item.title || qs[0])}</div>` +
        `<div class="custom-card-a">${escHtml(previewAns)}</div>` +
        `<div class="custom-card-meta">${escHtml(lossTxt + srcHost)}</div>` +
        `</div>` +
        `<button class="icon-btn" data-del-custom="${escHtml(item.id)}" title="Удалить">` +
        `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg></button>` +
        `</div>`
      );
    }).join("");
  }

  document.getElementById("customList").addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-del-custom]");
    if (!btn) return;
    state.customKB = state.customKB.filter((x) => x.id !== btn.dataset.delCustom);
    persistHeavy(STORAGE_KEYS.customKB, state.customKB);
    invalidateReasoner();
    if (autoLearner) autoLearner.recomputeDbBytes();
    customCountBadge.textContent = String(state.customKB.length);
    if (autoLearner) applyAutoIndicators(autoLearner.getSnapshot());
    renderCustomList();
    showToast("Удалено");
  });

  document.getElementById("btnTeachSave").addEventListener("click", () => {
    const qRaw = document.getElementById("teachQ").value.trim();
    const aRaw = document.getElementById("teachA").value.trim();
    if (!qRaw || !aRaw) {
      showToast("Заполните вопрос и ответ");
      return;
    }
    const qs = qRaw.split("\n").map((s) => s.trim()).filter(Boolean);
    const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
    const entry = addCustomKnowledge(qs, aRaw);
    const ms = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;

    const st = document.getElementById("trainStatus");
    if (entry.usedNeural) {
      st.textContent = `✓ Обучено за ${ms.toFixed(1)} мс (28 шагов AdamW-InfoNCE): loss ${entry.losses[0]} → ${entry.losses[entry.losses.length - 1]}`;
    } else {
      st.textContent = `✓ Сохранено за ${ms.toFixed(1)} мс (новые слова индексированы через char n-граммы)`;
    }
    st.classList.add("visible");
    document.getElementById("teachQ").value = "";
    document.getElementById("teachA").value = "";
    renderCustomList();
    showToast("ИИ дообучена!");
  });

  const btnTeachFromWeb = document.getElementById("btnTeachFromWeb");
  if (btnTeachFromWeb) {
    btnTeachFromWeb.addEventListener("click", () => {
      const box = document.getElementById("teachWebBatch");
      const raw = box ? box.value.trim() : "";
      if (!raw) {
        showToast("Введите хотя бы одну тему или ссылку");
        return;
      }
      box.value = "";
      document.getElementById("teachModal").classList.remove("open");
      if (!state.internetEnabled) applyInternet(true);
      const cmdText = /^\/learn/i.test(raw) ? raw : `/Learn_how\n\n${raw}`;
      sendMessage(cmdText);
    });
  }

  function exportJsonFile(filename, payload) {
    if (location.protocol === "file:") {
      copyText(payload);
      showToast("JSON скопирован в буфер обмена");
      return;
    }
    try {
      const blob = new Blob([payload], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast("Экспортировано в JSON");
    } catch (_) {
      copyText(payload);
      showToast("JSON скопирован в буфер обмена");
    }
  }

  document.getElementById("btnExportKB").addEventListener("click", () => {
    if (state.customKB.length === 0) {
      showToast("Нет пользовательских записей");
      return;
    }
    const payload = JSON.stringify(
      state.customKB.map((x) => ({
        title: x.title || "",
        questions: x.questions,
        answer: x.answer,
        followup: x.followup || "",
        keywords: x.keywords || [],
        sources: x.sources || [],
        learnedFromWeb: Boolean(x.learnedFromWeb),
      })),
      null,
      2
    );
    exportJsonFile("illsuion_gpt_custom_knowledge.json", payload);
  });

  document.getElementById("btnImportKB").addEventListener("click", () => {
    document.getElementById("importFile").click();
  });

  document.getElementById("importFile").addEventListener("change", (ev) => {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const arr = JSON.parse(String(reader.result));
        if (!Array.isArray(arr)) throw new Error("Ожидается массив JSON");
        let added = 0;
        for (const item of arr) {
          const qs = Array.isArray(item.questions) ? item.questions : item.question ? [item.question] : [];
          if (qs.length && item.answer) {
            addCustomKnowledge(qs, String(item.answer), {
              title: item.title,
              followup: item.followup,
              keywords: item.keywords,
              sources: item.sources,
              learnedFromWeb: item.learnedFromWeb,
            });
            added++;
          }
        }
        renderCustomList();
        showToast(`Обучено записей: ${added}`);
      } catch (e) {
        showToast("Ошибка чтения JSON");
      }
      ev.target.value = "";
    };
    reader.readAsText(file);
  });

  // ---------- SVG Chart Builder (Zero dependencies!) ----------
  function buildLineChartSvg(series, xMax, yMin, yMax, yFmt) {
    const W = 520, H = 148;
    const padL = 38, padR = 12, padT = 10, padB = 22;
    const pw = W - padL - padR;
    const ph = H - padT - padB;

    const sx = (x) => padL + ((x - 1) / Math.max(1, xMax - 1)) * pw;
    const sy = (y) => padT + ph - ((y - yMin) / Math.max(1e-6, yMax - yMin)) * ph;

    let grid = "";
    for (let i = 0; i <= 3; i++) {
      const yv = yMin + (yMax - yMin) * (i / 3);
      const yp = sy(yv).toFixed(1);
      grid += `<line x1="${padL}" y1="${yp}" x2="${W - padR}" y2="${yp}" stroke="var(--border)" stroke-width="1"/>`;
      grid += `<text x="${padL - 6}" y="${(Number(yp) + 3.5).toFixed(1)}" text-anchor="end" fill="var(--text-muted)" font-size="9.5" font-family="var(--font-mono)">${yFmt(yv)}</text>`;
    }
    grid += `<text x="${padL}" y="${H - 5}" fill="var(--text-muted)" font-size="9.5" font-family="var(--font-mono)">эп. 1</text>`;
    grid += `<text x="${W - padR}" y="${H - 5}" text-anchor="end" fill="var(--text-muted)" font-size="9.5" font-family="var(--font-mono)">эп. ${xMax}</text>`;

    let paths = "";
    for (const s of series) {
      const pts = s.points.map(([x, y]) => `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join(" ");
      paths += `<polyline fill="none" stroke="${s.color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"${s.dash ? ' stroke-dasharray="5 3"' : ""} points="${pts}"/>`;
    }
    return `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">${grid}${paths}</svg>`;
  }

  // ---------- Render Model Info & Training Report Modal ----------
  function openModelModal() {
    const body = document.getElementById("modelModalBody");
    const enc = report.encoder;
    const gpt = report.minigpt;
    const ds = report.dataset;

    const encLossMax = Math.max(...enc.history.map((h) => Math.max(h.train_loss, h.val_loss)));
    const encLossSvg = buildLineChartSvg(
      [
        { color: "var(--accent)", points: enc.history.map((h) => [h.epoch, h.train_loss]) },
        { color: "#3b6fd8", dash: true, points: enc.history.map((h) => [h.epoch, h.val_loss]) },
      ],
      enc.epochs, 0, Math.ceil(encLossMax * 10) / 10, (v) => v.toFixed(1)
    );

    const encAccSvg = buildLineChartSvg(
      [
        { color: "var(--green)", points: enc.history.map((h) => [h.epoch, h.val_top1 * 100]) },
        { color: "var(--amber)", dash: true, points: enc.history.map((h) => [h.epoch, h.val_top3 * 100]) },
      ],
      enc.epochs, 0, 100, (v) => Math.round(v) + "%"
    );

    const gptLossMax = Math.max(...gpt.history.map((h) => Math.max(h.train_loss, h.val_loss)));
    const gptLossSvg = buildLineChartSvg(
      [
        { color: "var(--accent)", points: gpt.history.map((h) => [h.epoch, h.train_loss]) },
        { color: "#3b6fd8", dash: true, points: gpt.history.map((h) => [h.epoch, h.val_loss]) },
      ],
      gpt.epochs, 0, Math.ceil(gptLossMax * 10) / 10, (v) => v.toFixed(1)
    );

    const topicRows = Object.entries(ds.topic_counts)
      .sort((a, b) => b[1] - a[1])
      .map(([lbl, cnt]) => {
        const pct = Math.round((cnt / ds.entries) * 100);
        return (
          `<div class="bar-row">` +
          `<span class="bar-label">${escHtml(lbl)}</span>` +
          `<div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, pct * 4)}%"></div></div>` +
          `<span class="bar-val">${cnt}</span></div>`
        );
      }).join("");

    const valRows = (enc.sample_val || []).map((s) => (
      `<div class="val-row">` +
      `<span class="val-badge ${s.correct ? "ok" : "miss"}">${s.correct ? "OK" : "MISS"}</span>` +
      `<span class="val-q" title="${escHtml(s.query)}">${escHtml(s.query)}</span>` +
      `<span class="val-conf">${Math.round(s.confidence * 100)}%</span></div>`
    )).join("");

    body.innerHTML =
      `<div class="stat-grid">` +
      `<div class="stat-card"><div class="stat-val">${(report.total_params / 1e6).toFixed(2)}M</div><div class="stat-lbl">Всего параметров</div></div>` +
      `<div class="stat-card"><div class="stat-val">${(enc.int8_val_top1 * 100).toFixed(1)}%</div><div class="stat-lbl">Val Top-1 (Int8)</div></div>` +
      `<div class="stat-card"><div class="stat-val">${(enc.typo_val_top1 * 100).toFixed(1)}%</div><div class="stat-lbl">С опечатками</div></div>` +
      `<div class="stat-card"><div class="stat-val">${gpt.final_val_ppl_int8.toFixed(1)}</div><div class="stat-lbl">Mini-GPT PPL</div></div>` +
      `</div>` +

      `<div class="chart-card" style="font-size:12.5px;color:var(--text-secondary);line-height:1.55">` +
      `<strong style="color:var(--text);display:block;margin-bottom:4px">Архитектура (100% обучено с нуля в Python + NumPy)</strong>` +
      `• <strong>Bi-Encoder</strong>: ${enc.params.toLocaleString("ru-RU")} пар. · словарь ${enc.vocab_size} (слова + char 3/4-граммы) · Attention Pooling · Residual GELU MLP (128→256→128→96) · Cosine Softmax · Int8<br>` +
      `• <strong>Mini-GPT</strong>: ${gpt.params.toLocaleString("ru-RU")} пар. · BPE ${gpt.vocab_size} ток. (${gpt.bpe_merges} слияний) · ${gpt.n_layers} слоя, ${gpt.n_heads} головы, d=${gpt.d_model}, FFN=${gpt.d_ff}, до <strong>10 000 токенов</strong> на сообщение (скользящее окно ${miniGpt.cfg.max_seq}) · Int8<br>` +
      `• <strong>Датасет</strong>: ${ds.entries} базовых тем (${ds.topics} категорий), ${ds.train_queries} train + ${ds.val_queries} отложенных val + ${ds.ood_queries} OOD-негативов<br>` +
      `• <strong>Облачная база GitHub</strong>: версия <strong>v${(state.cloudDb && state.cloudDb.version) || 0}</strong> · тем: <strong>${(state.cloudDb && state.cloudDb.entries ? state.cloudDb.entries.length : 0)}</strong> · правок базовых: <strong>${Object.keys((state.cloudDb && state.cloudDb.overrides) || {}).length}</strong> · редакция: <strong>${APP_CFG.isAdmin ? "Admin" : "User"} v${escHtml(APP_CFG.version || "2.0.0")}</strong><br>` +
      `• <strong>OOD-фильтр</strong>: отсев неизвестных ${(enc.ood_reject_rate * 100).toFixed(1)}%, допуск своих ${(enc.in_domain_accept_rate * 100).toFixed(1)}% (порог ${enc.low_threshold})<br>` +
      `• <strong>Интернет, граф рассуждений и ∞ IndexedDB</strong>: безлимитное хранилище (${unlimitedDB && unlimitedDB.isIndexedDbActive() ? "IndexedDB активна — ограничено только диском" : "fallback localStorage"}), MAX-волны без КД, связывание тем (${reasoner ? (() => { const gs = reasoner.getGraphStats(getMergedCustomKB(), getPredictOpts()); return `${gs.nodes} узлов · ~${gs.edges} связей`; })() : "—"}); локально выучено: <strong>${state.customKB.length}</strong> (из сети: <strong>${state.customKB.filter((x) => x.learnedFromWeb).length}</strong>, фоном само: <strong>${state.customKB.filter((x) => x.autoLearned).length}</strong>).` +
      `</div>` +

      `<div class="chart-card">` +
      `<div class="chart-head"><strong>Bi-Encoder: Loss по эпохам</strong>` +
      `<div class="chart-legend"><span><i class="legend-dot" style="background:var(--accent)"></i>Train</span>` +
      `<span><i class="legend-dot" style="background:#3b6fd8"></i>Val</span></div></div>` +
      `${encLossSvg}</div>` +

      `<div class="chart-card">` +
      `<div class="chart-head"><strong>Bi-Encoder: Точность на невиданных вопросах</strong>` +
      `<div class="chart-legend"><span><i class="legend-dot" style="background:var(--green)"></i>Top-1 (${(enc.int8_val_top1 * 100).toFixed(1)}%)</span>` +
      `<span><i class="legend-dot" style="background:var(--amber)"></i>Top-3 (${(enc.int8_val_top3 * 100).toFixed(1)}%)</span></div></div>` +
      `${encAccSvg}</div>` +

      `<div class="chart-card">` +
      `<div class="chart-head"><strong>Mini-GPT: SFT Cross-Entropy Loss</strong>` +
      `<div class="chart-legend"><span><i class="legend-dot" style="background:var(--accent)"></i>Train (${gpt.final_train_loss.toFixed(2)})</span>` +
      `<span><i class="legend-dot" style="background:#3b6fd8"></i>Val (${gpt.final_val_loss_int8.toFixed(2)})</span></div></div>` +
      `${gptLossSvg}</div>` +

      `<div class="chart-card">` +
      `<div class="chart-head"><strong>Примеры отложенной валидации (честно: с ошибками)</strong></div>` +
      `<div class="val-table">${valRows}</div></div>` +

      `<div class="chart-card">` +
      `<div class="chart-head"><strong>База знаний по категориям (${ds.entries})</strong></div>` +
      `<div class="bar-list">${topicRows}</div></div>` +

      `<div style="font-size:11px;color:var(--text-muted);text-align:center;font-family:var(--font-mono)">Обучено: ${escHtml(report.trained_at_utc)}</div>`;

    document.getElementById("modelModal").classList.add("open");
  }

  // ---------- Wire Up Events ----------
  statusParams.textContent = (report.total_params / 1e6).toFixed(2) + "M";

  document.getElementById("btnToggleSidebar").addEventListener("click", toggleSidebar);
  document.getElementById("btnCloseSidebar").addEventListener("click", closeSidebar);
  sidebarBackdrop.addEventListener("click", closeSidebar);

  document.getElementById("btnNewChat").addEventListener("click", () => {
    if (state.generating) stopGeneration();
    const cur = ensureActiveChat();
    if (cur.messages.length > 0) {
      const nc = createChatObj();
      state.chats.unshift(nc);
      state.activeChatId = nc.id;
      saveChats();
      renderChatList();
      renderActiveChat();
    }
    if (isMobile()) closeSidebar();
    inputBox.focus();
  });

  document.getElementById("btnOpenTeach").addEventListener("click", () => {
    if (isMobile()) closeSidebar();
    openTeachModal();
  });
  document.getElementById("btnOpenModel").addEventListener("click", () => {
    if (isMobile()) closeSidebar();
    openModelModal();
  });
  document.getElementById("btnStatusModel").addEventListener("click", openModelModal);

  const btnClearChats = document.getElementById("btnClearChats");
  btnClearChats.addEventListener("click", () => {
    if (!state.clearArmed) {
      state.clearArmed = true;
      btnClearChats.querySelector("span").textContent = "Нажмите ещё раз для удаления";
      setTimeout(() => {
        state.clearArmed = false;
        btnClearChats.querySelector("span").textContent = "Очистить чаты";
      }, 3000);
      return;
    }
    state.clearArmed = false;
    btnClearChats.querySelector("span").textContent = "Очистить чаты";
    if (state.generating) stopGeneration();
    const nc = createChatObj();
    state.chats = [nc];
    state.activeChatId = nc.id;
    saveChats();
    renderChatList();
    renderActiveChat();
    if (isMobile()) closeSidebar();
    showToast("Чаты очищены (знания сохранены)");
  });

  modeHybridBtn.addEventListener("click", () => applyMode("hybrid"));
  if (modeLocalBtn) modeLocalBtn.addEventListener("click", () => applyMode("local"));
  modeGptBtn.addEventListener("click", () => applyMode("gpt"));
  if (modeApiBtn) modeApiBtn.addEventListener("click", () => applyMode("api"));
  if (btnNetToggle) {
    btnNetToggle.addEventListener("click", () => {
      applyInternet(!state.internetEnabled);
      showToast(state.internetEnabled ? "Интернет включён (/Learn_how доступен)" : "Офлайн-режим (сеть отключена)");
    });
  }
  window.addEventListener("online", () => applyInternet(state.internetEnabled));
  window.addEventListener("offline", () => applyInternet(state.internetEnabled));
  document.getElementById("btnTheme").addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
  });

  // Mini-GPT range sliders + numeric 10k token input + <EOS> toggle + reset
  const bindSlider = (id, valId, key, fmt) => {
    const el = document.getElementById(id);
    const vel = document.getElementById(valId);
    if (!el || !vel) return;
    el.value = state.gptOpts[key];
    vel.textContent = fmt(state.gptOpts[key]);
    el.addEventListener("input", () => {
      state.gptOpts[key] = Number(el.value);
      vel.textContent = fmt(state.gptOpts[key]);
      lsSet(STORAGE_KEYS.gptOpts, state.gptOpts);
    });
  };
  const gptTempWarn = document.getElementById("gptTempWarn");
  const syncTempWarn = () => {
    if (gptTempWarn) gptTempWarn.style.display = state.gptOpts.temperature > 0.95 ? "" : "none";
  };
  bindSlider("ctrlTemp", "valTemp", "temperature", (v) => v.toFixed(2));
  const ctrlTempEl = document.getElementById("ctrlTemp");
  if (ctrlTempEl) ctrlTempEl.addEventListener("input", syncTempWarn);
  syncTempWarn();
  bindSlider("ctrlTopK", "valTopK", "topK", (v) => String(Math.round(v)));
  bindSlider("ctrlTopP", "valTopP", "topP", (v) => v.toFixed(2));

  const ctrlMaxTok = document.getElementById("ctrlMaxTok");
  const numMaxTok = document.getElementById("numMaxTok");
  const syncMaxTok = (rawVal) => {
    const v = Math.max(16, Math.min(10000, Math.round(Number(rawVal) || 10000)));
    state.gptOpts.maxTokens = v;
    if (ctrlMaxTok) ctrlMaxTok.value = v;
    if (numMaxTok) numMaxTok.value = v;
    lsSet(STORAGE_KEYS.gptOpts, state.gptOpts);
    updateComposerHint();
  };
  if (ctrlMaxTok) {
    ctrlMaxTok.value = state.gptOpts.maxTokens;
    ctrlMaxTok.addEventListener("input", () => syncMaxTok(ctrlMaxTok.value));
  }
  if (numMaxTok) {
    numMaxTok.value = state.gptOpts.maxTokens;
    numMaxTok.addEventListener("change", () => syncMaxTok(numMaxTok.value));
  }

  const chkGptGuard = document.getElementById("chkGptGuard");
  if (chkGptGuard) {
    chkGptGuard.checked = state.gptOpts.guardEnabled !== false;
    chkGptGuard.addEventListener("change", () => {
      state.gptOpts.guardEnabled = chkGptGuard.checked;
      lsSet(STORAGE_KEYS.gptOpts, state.gptOpts);
      showToast(chkGptGuard.checked ? "🛡 Анти-бред включён" : "Сырой режим Mini-GPT (440K)");
    });
  }

  const chkIgnoreEos = document.getElementById("chkIgnoreEos");
  if (chkIgnoreEos) {
    chkIgnoreEos.checked = Boolean(state.gptOpts.ignoreEos);
    chkIgnoreEos.addEventListener("change", () => {
      state.gptOpts.ignoreEos = chkIgnoreEos.checked;
      lsSet(STORAGE_KEYS.gptOpts, state.gptOpts);
    });
  }

  const btnResetGpt = document.getElementById("btnResetGpt");
  if (btnResetGpt) {
    btnResetGpt.addEventListener("click", () => {
      state.gptOpts = Object.assign({}, DEFAULT_GPT_OPTS);
      lsSet(STORAGE_KEYS.gptOpts, state.gptOpts);
      document.getElementById("ctrlTemp").value = state.gptOpts.temperature;
      document.getElementById("valTemp").textContent = state.gptOpts.temperature.toFixed(2);
      document.getElementById("ctrlTopK").value = state.gptOpts.topK;
      document.getElementById("valTopK").textContent = String(state.gptOpts.topK);
      document.getElementById("ctrlTopP").value = state.gptOpts.topP;
      document.getElementById("valTopP").textContent = state.gptOpts.topP.toFixed(2);
      syncMaxTok(state.gptOpts.maxTokens);
      if (chkIgnoreEos) chkIgnoreEos.checked = false;
      if (chkGptGuard) chkGptGuard.checked = true;
      syncTempWarn();
      showToast("Mini-GPT сброшен (Temp 0.50 · 🛡 Анти-бред вкл.)");
    });
  }

  // Cloud DB manual sync button (available in BOTH User and Admin APKs)
  const btnSyncCloud = document.getElementById("btnSyncCloud");
  if (btnSyncCloud) {
    btnSyncCloud.addEventListener("click", async () => {
      if (state.syncingCloud) return;
      const res = await pullCloudDb({ preferApi: APP_CFG.isAdmin });
      if (res.ok) {
        showToast(`База обновлена: v${res.db.version} (${res.db.entries.length} тем)`);
      } else {
        showToast(res.error || "Не удалось обновить базу");
      }
    });
  }

  // Welcome prompt chips
  document.getElementById("promptGrid").addEventListener("click", (ev) => {
    const chip = ev.target.closest(".prompt-chip");
    if (!chip) return;
    if (chip.dataset.openLocalLlm && localLlm) {
      applyMode("local");
      openLocalLlmModal();
      return;
    }
    if (chip.dataset.switchApi && freeApi) {
      applyMode("api");
      openApiModal();
      return;
    }
    if (chip.dataset.prefill) {
      inputBox.value = chip.dataset.prefill;
      autoResizeInput();
      inputBox.focus();
      inputBox.setSelectionRange(inputBox.value.length, inputBox.value.length);
      return;
    }
    if (chip.dataset.q) sendMessage(chip.dataset.q);
  });

  // Composer input
  inputBox.addEventListener("input", autoResizeInput);
  inputBox.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey && !isMobile()) {
      ev.preventDefault();
      sendMessage();
    }
  });
  btnSend.addEventListener("click", () => {
    if (state.generating) stopGeneration();
    else sendMessage();
  });

  // Modal close handlers
  document.querySelectorAll(".modal-close").forEach((b) => {
    b.addEventListener("click", () => {
      const m = document.getElementById(b.dataset.close);
      if (m) m.classList.remove("open");
    });
  });
  document.querySelectorAll(".modal-overlay").forEach((ov) => {
    ov.addEventListener("click", (ev) => {
      if (ev.target === ov) ov.classList.remove("open");
    });
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      document.querySelectorAll(".modal-overlay.open").forEach((m) => m.classList.remove("open"));
    }
  });

  // ---------- Autonomous Background Web Learner UI ----------
  let autoTab = "status"; // "status" | "settings"
  let autoCountdownTimer = null;

  function fmtTimeShort(ts) {
    if (!ts) return "—";
    try {
      return new Date(ts).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    } catch (_) {
      return "";
    }
  }

  function applyAutoIndicators(snap) {
    autoSnap = snap;
    if (!snap) return;
    const isBusy = snap.running;
    const isOn = snap.cfg.enabled && state.internetEnabled && snap.status !== "offline";
    const isWarn = snap.status === "backoff";
    const dotCls = "auto-dot" + (isBusy ? " busy" : isWarn ? " warn" : isOn ? " on" : "");

    const topBtn = document.getElementById("btnAutoTop");
    const topDot = document.getElementById("autoTopDot");
    const topCnt = document.getElementById("autoTopCount");
    const sideDot = document.getElementById("autoSideDot");
    const sideCnt = document.getElementById("autoCountBadge");
    const ticker = document.getElementById("autoSideTicker");

    if (topDot) topDot.className = dotCls;
    if (sideDot) sideDot.className = dotCls;
    if (topCnt) topCnt.textContent = String(snap.autoCount);
    if (sideCnt) sideCnt.textContent = String(snap.autoCount);
    if (topBtn) {
      topBtn.classList.toggle("active", isOn && !isBusy);
      topBtn.classList.toggle("busy", isBusy);
      topBtn.title = isBusy
        ? `Фоновое обучение: ${snap.currentActivity}`
        : isOn
          ? `Фоновое обучение активно · выучено: ${snap.autoCount} (нажмите для настроек)`
          : "Фоновое обучение на паузе (нажмите, чтобы включить)";
    }
    if (ticker) {
      if (isBusy && snap.currentActivity) {
        ticker.textContent = snap.currentActivity;
        ticker.className = "auto-ticker busy";
        ticker.style.display = "block";
      } else if (snap.flashMessage) {
        ticker.textContent = snap.flashMessage;
        ticker.className = "auto-ticker";
        ticker.style.display = "block";
      } else if (isOn && snap.stats.lastTitle) {
        ticker.textContent = `Последнее: ${snap.stats.lastTitle}`;
        ticker.className = "auto-ticker";
        ticker.style.display = "block";
      } else {
        ticker.style.display = "none";
      }
    }

    updateComposerHint();

    // Update countdown / live log smoothly ONLY while modal is open on "status" tab
    const modal = document.getElementById("autoLearnModal");
    if (modal && modal.classList.contains("open") && autoTab === "status") {
      renderAutoLearnBody();
    }
  }

  function renderAutoCountdown(snap) {
    if (!snap) return "";
    if (snap.running) return snap.currentActivity || "Ищу и обучаю волну…";
    if (!snap.cfg.enabled) return "На паузе — включите переключатель справа";
    if (snap.cfg.maxEntries > 0 && snap.cfg.stopAtCap && snap.autoCount >= snap.cfg.maxEntries) {
      return `Достигнут лимит ${snap.cfg.maxEntries} тем (можно снять в настройках → ∞)`;
    }
    if (!state.internetEnabled || snap.status === "offline") return "Ожидает включения интернета («Сеть»)";
    if (snap.nextRunAt > Date.now()) {
      const remMs = snap.nextRunAt - Date.now();
      if (snap.status === "backoff") {
        return `Повтор после сбоя сети через ${Math.max(1, Math.ceil(remMs / 1000))} с`;
      }
      if (snap.cfg.intervalSec === 0) return "Без КД · запуск следующей волны…";
      return `Следующая волна через ${Math.max(1, Math.ceil(remMs / 1000))} с`;
    }
    return snap.cfg.intervalSec === 0 ? "Без КД · готово к запуску…" : "Готово к поиску…";
  }

  function renderAutoLogHtml(snap) {
    if (!snap.log.length) {
      return `<div style="font-size:13px;color:var(--text-muted);padding:10px 0">Пока нет записей. Нажмите <strong>«⚡ Запустить волну»</strong> — сразу пойдёт пачка из ${snap.cfg.batchSize} запросов.</div>`;
    }
    return (
      `<div class="custom-list">` +
      snap.log.map((it) => {
        if (it.ok) {
          const bStr = webLearner ? webLearner.formatBytes(it.bytes || 0) : "";
          return (
            `<div class="custom-card">` +
            `<div class="custom-card-body">` +
            `<div class="custom-card-q"><span class="learn-tag-auto">АВТО</span>${escHtml(it.title)}</div>` +
            `<div class="custom-card-meta">${fmtTimeShort(it.ts)} · ${escHtml(it.source || "Сеть")}${bStr ? " · " + bStr : ""} · Adam ${escHtml(it.lossText || "ok")}</div>` +
            `</div>` +
            `<div class="card-actions">` +
            `<button class="btn-mini-accent" data-auto-ask="${escHtml(it.query || it.title)}" title="Спросить ИИ об этой теме">Спросить</button>` +
            `</div></div>`
          );
        }
        return (
          `<div class="custom-card card-muted">` +
          `<div class="custom-card-body">` +
          `<div class="custom-card-q"><span class="learn-tag-off">ПРОПУСК</span>${escHtml(it.title || "Поиск")}</div>` +
          `<div class="custom-card-meta">${fmtTimeShort(it.ts)} · ${escHtml(it.error || "ошибка сети")}</div>` +
          `</div></div>`
        );
      }).join("") +
      `</div>`
    );
  }

  function patchAutoStatusInPlace(snap) {
    const body = document.getElementById("autoLearnBody");
    if (!body || !body.querySelector("#autoStatusRoot")) return false;
    const isBusy = snap.running;
    const isOn = snap.cfg.enabled && state.internetEnabled && snap.status !== "offline";
    const dot = body.querySelector("#autoHeroDot");
    if (dot) dot.className = "auto-dot" + (isBusy ? " busy" : snap.status === "backoff" ? " warn" : isOn ? " on" : "");
    const titleEl = body.querySelector("#autoHeroTitleTxt");
    if (titleEl) {
      titleEl.textContent = isBusy
        ? `Турбо-волна #${(snap.wave && snap.wave.id) || 1} (${snap.cfg.concurrency} паралл.)`
        : snap.cfg.enabled
          ? (state.internetEnabled ? (snap.cfg.intervalSec === 0 ? "Турбо без КД активно" : "Фоновое обучение активно") : "Ожидает сеть (Офлайн)")
          : "Фоновое обучение на паузе";
    }
    const cd = body.querySelector("#autoCountdownLine");
    if (cd) cd.textContent = renderAutoCountdown(snap);
    const chk = body.querySelector("#chkAutoMaster");
    if (chk && chk.checked !== snap.cfg.enabled) chk.checked = snap.cfg.enabled;

    const w = snap.wave || { target: 0, done: 0, learned: 0, inFlight: 0 };
    const pct = w.target > 0 ? Math.min(100, Math.round((w.done / w.target) * 100)) : 0;
    const pw = body.querySelector("#autoWaveWrap");
    if (pw) {
      pw.style.display = isBusy ? "flex" : "none";
      const fill = body.querySelector("#autoWaveFill");
      const lbl = body.querySelector("#autoWaveLbl");
      if (fill) fill.style.width = `${pct}%`;
      if (lbl) lbl.textContent = `${w.done}/${w.target} (${pct}%) · +${w.learned} выуч. · в полёте: ${w.inFlight}`;
    }

    const bytesTxt = webLearner ? webLearner.formatBytes(snap.stats.totalBytes || 0) : `${snap.stats.totalBytes || 0} B`;
    const dbSizeTxt = unlimitedDB ? unlimitedDB.formatSize(snap.storageBytes || 0) : `~${snap.storageKB} КБ`;
    const capTxt = snap.cfg.maxEntries > 0 ? String(snap.cfg.maxEntries) : "∞";
    const svMem = body.querySelector("#svAutoMem");
    const svTot = body.querySelector("#svAutoTot");
    const svRate = body.querySelector("#svAutoRate");
    const svBytes = body.querySelector("#svAutoBytes");
    if (svMem) svMem.textContent = `${snap.autoCount}/${capTxt}`;
    if (svTot) svTot.textContent = String(snap.stats.totalLearned || 0);
    if (svRate) svRate.textContent = snap.ratePerMin > 0 ? `${snap.ratePerMin}/м` : "0/м";
    if (svBytes) svBytes.textContent = bytesTxt;

    const btnNow = body.querySelector("#btnAutoNow");
    if (btnNow) {
      btnNow.disabled = isBusy;
      btnNow.textContent = isBusy ? `⏳ Волна: ${w.done}/${w.target} (+${w.learned})` : `⚡ MAX волна (+${snap.cfg.batchSize})`;
    }
    const btnStop = body.querySelector("#btnAutoStop");
    if (btnStop) btnStop.style.display = isBusy ? "inline-flex" : "none";
    const btnPurge = body.querySelector("#btnAutoPurge");
    if (btnPurge) {
      btnPurge.style.display = snap.autoCount > 0 ? "inline-flex" : "none";
      btnPurge.textContent = `Удалить авто (${snap.autoCount})`;
    }
    const dbPill = body.querySelector("#dbUnlimitedVal");
    if (dbPill) {
      const qStr = dbQuotaCache.quotaBytes > 0 && unlimitedDB
        ? ` / доступно ${unlimitedDB.formatSize(dbQuotaCache.quotaBytes)}`
        : " / ∞ без лимита";
      dbPill.textContent = `${dbSizeTxt}${qStr}`;
    }
    const lt = body.querySelector("#autoLogTitle");
    if (lt) lt.textContent = `Журнал волн (последние ${snap.log.length} · база ${dbSizeTxt})`;
    const lc = body.querySelector("#autoLogWrap");
    if (lc) lc.innerHTML = renderAutoLogHtml(snap);
    return true;
  }

  function renderAutoLearnBody(forceRebuild) {
    if (!autoLearner) return;
    const snap = autoLearner.getSnapshot();
    const modal = document.getElementById("autoLearnModal");
    if (modal) {
      modal.querySelectorAll("[data-autotab]").forEach((b) => {
        b.classList.toggle("active", b.dataset.autotab === autoTab);
      });
    }
    const body = document.getElementById("autoLearnBody");
    if (!body) return;

    if (autoTab === "status") {
      if (!forceRebuild && patchAutoStatusInPlace(snap)) return;

      const isBusy = snap.running;
      const isOn = snap.cfg.enabled && state.internetEnabled && snap.status !== "offline";
      const dotCls = "auto-dot" + (isBusy ? " busy" : snap.status === "backoff" ? " warn" : isOn ? " on" : "");
      const statusTitle = isBusy
        ? `MAX-волна #${(snap.wave && snap.wave.id) || 1} (${snap.cfg.concurrency} паралл.)`
        : snap.cfg.enabled
          ? (state.internetEnabled ? (snap.cfg.intervalSec === 0 ? "MAX без КД активно" : "Фоновое обучение активно") : "Ожидает сеть (Офлайн)")
          : "Фоновое обучение на паузе";
      const bytesTxt = webLearner ? webLearner.formatBytes(snap.stats.totalBytes || 0) : `${snap.stats.totalBytes || 0} B`;
      const dbSizeTxt = unlimitedDB ? unlimitedDB.formatSize(snap.storageBytes || 0) : `~${snap.storageKB} КБ`;
      const capTxt = snap.cfg.maxEntries > 0 ? String(snap.cfg.maxEntries) : "∞";
      const qStr = dbQuotaCache.quotaBytes > 0 && unlimitedDB
        ? ` / доступно ${unlimitedDB.formatSize(dbQuotaCache.quotaBytes)}`
        : " / ∞ без лимита";
      const isIdb = Boolean(unlimitedDB && unlimitedDB.isIndexedDbActive());
      const w = snap.wave || { target: 0, done: 0, learned: 0, inFlight: 0 };
      const pct = w.target > 0 ? Math.min(100, Math.round((w.done / w.target) * 100)) : 0;
      const modeBadge = snap.cfg.intervalSec === 0
        ? `⚡ MAX без КД · ${snap.cfg.batchSize} тем/волна · ${snap.cfg.concurrency} потоков · память ${capTxt}`
        : `КД ${snap.cfg.intervalSec} с · ${snap.cfg.batchSize} тем/волна · ${snap.cfg.concurrency} потоков · память ${capTxt}`;

      body.innerHTML =
        `<div id="autoStatusRoot" style="display:flex;flex-direction:column;gap:12px">` +
        `<div class="auto-hero">` +
        `<div style="min-width:0">` +
        `<div class="auto-hero-title"><span id="autoHeroDot" class="${dotCls}"></span><span id="autoHeroTitleTxt">${escHtml(statusTitle)}</span></div>` +
        `<div id="autoCountdownLine" class="auto-hero-sub">${escHtml(renderAutoCountdown(snap))}</div>` +
        `<div class="auto-hero-badge">${escHtml(modeBadge)}</div>` +
        `</div>` +
        `<label class="switch-toggle" title="Включить или поставить на паузу авто-обучение">` +
        `<input type="checkbox" id="chkAutoMaster" ${snap.cfg.enabled ? "checked" : ""}>` +
        `<span class="switch-slider"></span>` +
        `</label></div>` +

        `<div class="db-unlimited-note">` +
        `<span>💾 <strong>${isIdb ? "∞ IndexedDB (без лимита 5 МБ)" : "localStorage (резерв)"}</strong></span>` +
        `<code id="dbUnlimitedVal">${escHtml(dbSizeTxt + qStr)}</code>` +
        `</div>` +

        `<div id="autoWaveWrap" class="auto-wave-wrap" style="display:${isBusy ? "flex" : "none"}">` +
        `<div class="auto-wave-track"><div id="autoWaveFill" class="auto-wave-fill" style="width:${pct}%"></div></div>` +
        `<div id="autoWaveLbl" class="auto-wave-lbl">${w.done}/${w.target} (${pct}%) · +${w.learned} выуч. · в полёте: ${w.inFlight}</div>` +
        `</div>` +

        `<div class="stat-grid">` +
        `<div class="stat-card"><div id="svAutoMem" class="stat-val">${snap.autoCount}/${capTxt}</div><div class="stat-lbl">В памяти</div></div>` +
        `<div class="stat-card"><div id="svAutoTot" class="stat-val">${snap.stats.totalLearned || 0}</div><div class="stat-lbl">Всего выучено</div></div>` +
        `<div class="stat-card"><div id="svAutoRate" class="stat-val">${snap.ratePerMin > 0 ? snap.ratePerMin + "/м" : "0/м"}</div><div class="stat-lbl">Скорость</div></div>` +
        `<div class="stat-card"><div id="svAutoBytes" class="stat-val">${escHtml(bytesTxt)}</div><div class="stat-lbl">Скачано</div></div>` +
        `</div>` +

        `<div class="btn-row">` +
        `<button id="btnAutoNow" class="btn-primary" ${isBusy ? "disabled" : ""}>${isBusy ? `⏳ Волна: ${w.done}/${w.target} (+${w.learned})` : `⚡ MAX волна (+${snap.cfg.batchSize})`}</button>` +
        `<button id="btnAutoStop" class="btn-secondary" style="display:${isBusy ? "inline-flex" : "none"}">⏹ Стоп</button>` +
        `<button id="btnAutoClearLog" class="btn-secondary">Очистить журнал</button>` +
        `<button id="btnAutoPurge" class="btn-secondary" style="display:${snap.autoCount > 0 ? "inline-flex" : "none"}">Удалить авто (${snap.autoCount})</button>` +
        `</div>` +

        `<div id="autoLogTitle" class="xray-title" style="margin-top:2px">Журнал волн (последние ${snap.log.length} · база ${escHtml(dbSizeTxt)})</div>` +
        `<div id="autoLogWrap">${renderAutoLogHtml(snap)}</div>` +

        `<div class="auto-note">` +
        `<strong>MAX-режим v2.4:</strong> каждая волна запускает <strong>${snap.cfg.batchSize}</strong> тем (${snap.cfg.concurrency} параллельных потоков: глубокий поиск RU Википедии по 20 статей/запрос, случайные и популярные статьи, связанные переходы, 60 PyPI/npm + поиск npm по 25/запрос${snap.cfg.useEnWiki ? ", EN Википедия" : ""}) <strong>без КД</strong>. ` +
        `База знаний сохраняется в <strong>безлимитную IndexedDB</strong> — ограничена только свободной памятью вашего устройства. Новые темы автоматически встраиваются в <strong>граф рассуждений 💭</strong>.` +
        `</div></div>`;

      refreshDbQuota().then(() => {
        const dp = document.getElementById("dbUnlimitedVal");
        if (dp && unlimitedDB) {
          const sNow = autoLearner.getSnapshot();
          const qs = dbQuotaCache.quotaBytes > 0
            ? ` / доступно ${unlimitedDB.formatSize(dbQuotaCache.quotaBytes)}`
            : " / ∞ без лимита";
          dp.textContent = `${unlimitedDB.formatSize(sNow.storageBytes || 0)}${qs}`;
        }
      });

      document.getElementById("chkAutoMaster").addEventListener("change", (ev) => {
        if (ev.target.checked) {
          if (!state.internetEnabled) applyInternet(true);
          autoLearner.start(50);
          showToast("MAX-обучение запущено!");
        } else {
          autoLearner.pause();
          showToast("Фоновое обучение на паузе");
        }
      });

      document.getElementById("btnAutoNow").addEventListener("click", async () => {
        if (!state.internetEnabled) applyInternet(true);
        const r = await autoLearner.runTurboWave({ manual: true });
        if (r && r.ok) showToast(`MAX волна: +${r.learned} тем за ${r.elapsedSec.toFixed(1)} с!`);
        else if (r && r.error && !r.aborted) showToast(r.error);
      });

      document.getElementById("btnAutoStop").addEventListener("click", () => {
        autoLearner.pause();
        showToast("Волна остановлена");
      });

      document.getElementById("btnAutoClearLog").addEventListener("click", () => autoLearner.clearLog());

      document.getElementById("btnAutoPurge").addEventListener("click", () => {
        const before = state.customKB.length;
        state.customKB = state.customKB.filter((x) => !x.autoLearned);
        const removed = before - state.customKB.length;
        persistHeavy(STORAGE_KEYS.customKB, state.customKB);
        invalidateReasoner();
        autoLearner.recomputeDbBytes();
        customCountBadge.textContent = String(state.customKB.length);
        applyAutoIndicators(autoLearner.getSnapshot());
        showToast(`Удалено авто-знаний: ${removed} (ручные сохранены)`);
      });

      document.getElementById("autoLogWrap").addEventListener("click", (ev) => {
        const btn = ev.target.closest("[data-auto-ask]");
        if (!btn) return;
        const q = btn.dataset.autoAsk;
        modal.classList.remove("open");
        stopAutoCountdown();
        if (state.mode !== "hybrid") applyMode("hybrid");
        sendMessage(q);
      });
      return;
    }

    // --- Tab 2: Settings & Interests ---
    const c = snap.cfg;
    const catHtml = Object.entries(autoLearner.CATEGORY_META).map(([key, label]) => {
      const on = c.categories.includes(key);
      return `<button type="button" class="cat-chip${on ? " on" : ""}" data-cat="${key}">${on ? "✓ " : ""}${escHtml(label)}</button>`;
    }).join("");

    body.innerHTML =
      `<div class="field-grid-2">` +
      `<div class="field"><label for="selAutoInterval">Пауза (КД) между волнами</label>` +
      `<select id="selAutoInterval" class="auto-select">` +
      `<option value="0"${c.intervalSec === 0 ? " selected" : ""}>⚡ Без КД — непрерывно (по умолч.)</option>` +
      `<option value="3"${c.intervalSec === 3 ? " selected" : ""}>3 сек (очень быстро)</option>` +
      `<option value="10"${c.intervalSec === 10 ? " selected" : ""}>10 сек (быстро)</option>` +
      `<option value="30"${c.intervalSec === 30 ? " selected" : ""}>30 сек (умеренно)</option>` +
      `<option value="120"${c.intervalSec === 120 ? " selected" : ""}>2 мин (экономно)</option>` +
      `</select></div>` +
      `<div class="field"><label for="selAutoBatch">Тем за одну волну</label>` +
      `<select id="selAutoBatch" class="auto-select">` +
      `<option value="20"${c.batchSize === 20 ? " selected" : ""}>20 тем / волна</option>` +
      `<option value="40"${c.batchSize === 40 ? " selected" : ""}>40 тем / волна</option>` +
      `<option value="80"${c.batchSize === 80 ? " selected" : ""}>80 тем / волна (MAX по умолч.)</option>` +
      `<option value="120"${c.batchSize === 120 ? " selected" : ""}>120 тем / волна (ультра)</option>` +
      `<option value="160"${c.batchSize === 160 ? " selected" : ""}>160 тем / волна (экстрим)</option>` +
      `<option value="200"${c.batchSize === 200 ? " selected" : ""}>200 тем / волна (потолок)</option>` +
      `</select></div>` +
      `</div>` +

      `<div class="field-grid-2">` +
      `<div class="field"><label for="selAutoConc">Параллельных потоков сразу</label>` +
      `<select id="selAutoConc" class="auto-select">` +
      `<option value="8"${c.concurrency === 8 ? " selected" : ""}>8 потоков (бережно)</option>` +
      `<option value="16"${c.concurrency === 16 ? " selected" : ""}>16 потоков</option>` +
      `<option value="32"${c.concurrency === 32 ? " selected" : ""}>32 потока (MAX по умолч.)</option>` +
      `<option value="48"${c.concurrency === 48 ? " selected" : ""}>48 потоков (ультра)</option>` +
      `<option value="64"${c.concurrency === 64 ? " selected" : ""}>64 потока (потолок)</option>` +
      `</select></div>` +
      `<div class="field"><label for="selAutoMax">Лимит памяти и веса БД</label>` +
      `<select id="selAutoMax" class="auto-select">` +
      `<option value="0"${c.maxEntries === 0 ? " selected" : ""}>∞ Без лимита (IndexedDB, по умолч.)</option>` +
      `<option value="500"${c.maxEntries === 500 ? " selected" : ""}>500 тем</option>` +
      `<option value="1500"${c.maxEntries === 1500 ? " selected" : ""}>1 500 тем</option>` +
      `<option value="5000"${c.maxEntries === 5000 ? " selected" : ""}>5 000 тем</option>` +
      `<option value="20000"${c.maxEntries === 20000 ? " selected" : ""}>20 000 тем</option>` +
      `</select></div>` +
      `</div>` +

      `<div class="field"><label>Откуда брать темы</label>` +
      `<div class="auto-checks">` +
      `<label><input type="checkbox" id="chkSrcMissed" ${c.useMissed ? "checked" : ""}> Неотвеченные вопросы из чата (${snap.missedCount} в очереди)</label>` +
      `<label><input type="checkbox" id="chkSrcWikiSearch" ${c.useWikiSearch !== false ? "checked" : ""}> Глубокий поиск RU Википедии (по 20 связанных статей/запрос!)</label>` +
      `<label><input type="checkbox" id="chkSrcCurr" ${c.useCurriculum ? "checked" : ""}> Подборка полезных тем (108 по категориям ниже)</label>` +
      `<label><input type="checkbox" id="chkSrcTrend" ${c.useWikiTrending ? "checked" : ""}> Популярные статьи дня в Википедии (пачками)</label>` +
      `<label><input type="checkbox" id="chkSrcRand" ${c.useWikiRandom ? "checked" : ""}> Случайные статьи RU Википедии (по 20/запрос) + связанные</label>` +
      `<label><input type="checkbox" id="chkSrcEnWiki" ${c.useEnWiki ? "checked" : ""}> Английская Wikipedia EN (независимый домен, ×2 поток)</label>` +
      `<label><input type="checkbox" id="chkSrcPkg" ${c.usePackages ? "checked" : ""}> IT-библиотеки (60 PyPI/npm + живой поиск npm по 25/запрос)</label>` +
      `<label><input type="checkbox" id="chkStopAtCap" ${c.stopAtCap ? "checked" : ""}> Останавливаться при достижении ручного лимита тем</label>` +
      `<label><input type="checkbox" id="chkAutoToast" ${c.showToasts ? "checked" : ""}> Показывать уведомление после каждой волны</label>` +
      `<label><input type="checkbox" id="chkKeepAwake" ${c.keepAwake ? "checked" : ""}> Не гасить экран во время обучения (если поддерживается)</label>` +
      `</div></div>` +

      `<div class="field"><label>Интересы для подборки и глубокого поиска</label>` +
      `<div id="autoCatChips" class="cat-chips">${catHtml}</div></div>` +

      `<div class="field"><label for="txtAutoQueue">Добавить свои темы или https:// ссылки в очередь (по одной в строке)</label>` +
      `<textarea id="txtAutoQueue" rows="3" placeholder="например:&#10;как работает блокчейн&#10;история Японии&#10;https://ru.wikipedia.org/wiki/Марс"></textarea>` +
      `<small>В личной очереди: <strong>${c.customQueue.length}</strong>${c.customQueue.length ? " (" + escHtml(c.customQueue.slice(0, 3).join(", ")) + (c.customQueue.length > 3 ? "…" : "") + ")" : ""} · Вес БД: <strong>${escHtml(unlimitedDB ? unlimitedDB.formatSize(snap.storageBytes || 0) : snap.storageKB + " КБ")} / ${c.maxStorageKB > 0 ? c.maxStorageKB + " КБ" : "∞ (IndexedDB)"}</strong></small></div>` +

      `<div class="btn-row">` +
      `<button id="btnAutoSaveSettings" class="btn-primary">Сохранить настройки</button>` +
      `<button id="btnAutoResetTried" class="btn-secondary">Сбросить историю проверок (${snap.triedCount})</button>` +
      `</div>`;

    const selectedCats = new Set(c.categories);
    document.getElementById("autoCatChips").addEventListener("click", (ev) => {
      const chip = ev.target.closest("[data-cat]");
      if (!chip) return;
      const k = chip.dataset.cat;
      if (selectedCats.has(k) && selectedCats.size > 1) selectedCats.delete(k);
      else selectedCats.add(k);
      const on = selectedCats.has(k);
      chip.classList.toggle("on", on);
      chip.textContent = (on ? "✓ " : "") + autoLearner.CATEGORY_META[k];
    });

    document.getElementById("btnAutoSaveSettings").addEventListener("click", () => {
      const rawQ = document.getElementById("txtAutoQueue").value.trim();
      autoLearner.updateConfig({
        intervalSec: Number(document.getElementById("selAutoInterval").value),
        batchSize: Number(document.getElementById("selAutoBatch").value),
        concurrency: Number(document.getElementById("selAutoConc").value),
        maxEntries: Number(document.getElementById("selAutoMax").value),
        maxStorageKB: 0,
        stopAtCap: document.getElementById("chkStopAtCap").checked,
        useMissed: document.getElementById("chkSrcMissed").checked,
        useWikiSearch: document.getElementById("chkSrcWikiSearch").checked,
        useCurriculum: document.getElementById("chkSrcCurr").checked,
        useWikiTrending: document.getElementById("chkSrcTrend").checked,
        useWikiRandom: document.getElementById("chkSrcRand").checked,
        useEnWiki: document.getElementById("chkSrcEnWiki").checked,
        usePackages: document.getElementById("chkSrcPkg").checked,
        showToasts: document.getElementById("chkAutoToast").checked,
        keepAwake: document.getElementById("chkKeepAwake").checked,
        categories: Array.from(selectedCats),
      });
      const added = rawQ ? autoLearner.addCustomTopics(rawQ) : 0;
      document.getElementById("txtAutoQueue").value = "";
      showToast(added ? `Сохранено! Добавлено в очередь: ${added}` : "Настройки MAX-обучения сохранены");
      autoTab = "status";
      renderAutoLearnBody(true);
    });

    document.getElementById("btnAutoResetTried").addEventListener("click", () => {
      autoLearner.resetTried();
      renderAutoLearnBody(true);
      showToast("История просмотренных тем сброшена");
    });
  }

  function startAutoCountdown() {
    stopAutoCountdown();
    autoCountdownTimer = setInterval(() => {
      const modal = document.getElementById("autoLearnModal");
      if (!modal || !modal.classList.contains("open")) {
        stopAutoCountdown();
        return;
      }
      if (autoTab === "status" && autoLearner) {
        const line = document.getElementById("autoCountdownLine");
        if (line) line.textContent = renderAutoCountdown(autoLearner.getSnapshot());
      }
    }, 1000);
  }

  function stopAutoCountdown() {
    if (autoCountdownTimer) {
      clearInterval(autoCountdownTimer);
      autoCountdownTimer = null;
    }
  }

  function openAutoLearnModal(tab) {
    if (!autoLearner) {
      showToast("Модуль авто-обучения недоступен");
      return;
    }
    if (tab) autoTab = tab;
    renderAutoLearnBody(true);
    const modal = document.getElementById("autoLearnModal");
    if (modal) modal.classList.add("open");
    startAutoCountdown();
  }

  const autoTabsEl = document.getElementById("autoLearnTabs");
  if (autoTabsEl) {
    autoTabsEl.addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-autotab]");
      if (!b) return;
      autoTab = b.dataset.autotab;
      renderAutoLearnBody(true);
    });
  }
  const btnAutoTop = document.getElementById("btnAutoTop");
  if (btnAutoTop) btnAutoTop.addEventListener("click", () => openAutoLearnModal("status"));
  const btnOpenAutoLearn = document.getElementById("btnOpenAutoLearn");
  if (btnOpenAutoLearn) {
    btnOpenAutoLearn.addEventListener("click", () => {
      if (isMobile()) closeSidebar();
      openAutoLearnModal("status");
    });
  }
  const autoSideTicker = document.getElementById("autoSideTicker");
  if (autoSideTicker) {
    autoSideTicker.addEventListener("click", () => {
      if (isMobile()) closeSidebar();
      openAutoLearnModal("status");
    });
  }

  // ---------- External Free LLM API Switcher & Modal UI (v2.2) ----------
  function buildProviderOptionsHtml(selectedId) {
    if (!freeApi) return "";
    const keyless = freeApi.PROVIDERS.filter((p) => p.group === "keyless");
    const freeKey = freeApi.PROVIDERS.filter((p) => p.group === "free_key");
    const custom = freeApi.PROVIDERS.filter((p) => p.group === "custom");
    const renderOpt = (p) => {
      const hasKey = Boolean(freeApi.getApiKey(p.id));
      const mark = p.group === "keyless" ? " (без ключа)" : (hasKey ? " ✓" : " (ключ)");
      const sel = p.id === selectedId ? " selected" : "";
      return `<option value="${escHtml(p.id)}"${sel}>${escHtml(p.name)}${p.group === "custom" ? "" : mark}</option>`;
    };
    return (
      `<optgroup label="Без ключа (работают сразу)">${keyless.map(renderOpt).join("")}</optgroup>` +
      `<optgroup label="Бесплатный ключ (без карты)">${freeKey.map(renderOpt).join("")}</optgroup>` +
      `<optgroup label="Другой сервер">${custom.map(renderOpt).join("")}</optgroup>`
    );
  }

  function syncApiQuickBar() {
    if (!freeApi) return;
    if (!state.apiCfg) state.apiCfg = freeApi.loadConfig();
    const cfg = state.apiCfg;
    const prov = freeApi.getProvider(cfg.providerId);
    const key = freeApi.getApiKey(prov.id);
    const selModel = freeApi.getSelectedModel(cfg, prov.id);

    if (apiSideBadge) apiSideBadge.textContent = prov.shortName;

    if (apiProviderQuick) {
      apiProviderQuick.innerHTML = buildProviderOptionsHtml(prov.id);
    }

    if (apiModelQuick) {
      if (prov.id === "custom") {
        apiModelQuick.innerHTML = `<option value="${escHtml(selModel)}">${escHtml(selModel || "Укажите модель в ⚙")}</option>`;
      } else {
        const models = freeApi.getModelsForProvider(prov.id);
        const hasSel = models.some((m) => m.id === selModel);
        const list = hasSel || !selModel ? models : [{ id: selModel, label: selModel + " (своя)" }, ...models];
        apiModelQuick.innerHTML = list
          .map((m) => `<option value="${escHtml(m.id)}"${m.id === selModel ? " selected" : ""}>${escHtml(m.label)}</option>`)
          .join("");
      }
    }

    if (apiKeyStatusPill) {
      if (prov.id === "custom") {
        const okUrl = freeApi.validateHttpsUrl(cfg.customBaseUrl) && Boolean(cfg.customModel);
        apiKeyStatusPill.className = "api-key-pill " + (okUrl ? "ok" : "warn");
        apiKeyStatusPill.textContent = okUrl ? "✓ Свой API готов" : "⚠ Задайте URL в ⚙";
      } else if (!prov.requiresKey) {
        apiKeyStatusPill.className = "api-key-pill ok";
        apiKeyStatusPill.textContent = key ? "✓ Ключ задан" : "✓ Без ключа";
      } else if (key) {
        apiKeyStatusPill.className = "api-key-pill ok";
        apiKeyStatusPill.textContent = "✓ Ключ задан";
      } else {
        apiKeyStatusPill.className = "api-key-pill warn";
        apiKeyStatusPill.textContent = "⚠ Вставить ключ";
      }
    }

    if (apiLimitQuick) {
      apiLimitQuick.textContent = prov.limitNote || "";
      apiLimitQuick.title = prov.limitNote || "";
    }
  }

  async function triggerApiModelsRefresh(providerId, spinEl, statusEl) {
    if (!freeApi) return;
    if (!state.internetEnabled) {
      showToast("Включите «Сеть» для загрузки каталога моделей");
      return;
    }
    if (spinEl) spinEl.classList.add("spinning");
    if (statusEl) {
      statusEl.className = "api-test-status visible";
      statusEl.textContent = "Загружаю актуальный список /models…";
    }
    const res = await freeApi.refreshModels(providerId, state.apiCfg);
    if (spinEl) spinEl.classList.remove("spinning");
    if (res.ok) {
      syncApiQuickBar();
      if (statusEl) {
        statusEl.className = "api-test-status visible ok";
        statusEl.textContent = `✓ Загружено бесплатных моделей: ${res.count}`;
      }
      showToast(`Обновлено моделей: ${res.count}`);
      const modal = document.getElementById("apiModal");
      if (modal && modal.classList.contains("open")) renderApiModalBody(providerId, `✓ Загружено моделей с сервера: ${res.count}`, true);
    } else {
      if (statusEl) {
        statusEl.className = "api-test-status visible err";
        statusEl.textContent = `✗ ${res.error}`;
      }
      showToast(res.error);
    }
  }

  function renderApiModalBody(focusProviderId, flashMsg, flashOk) {
    const body = document.getElementById("apiModalBody");
    if (!body || !freeApi) return;
    const cfg = state.apiCfg || freeApi.loadConfig();
    if (focusProviderId && freeApi.PROVIDERS.some((p) => p.id === focusProviderId)) {
      cfg.providerId = focusProviderId;
      freeApi.saveConfig(cfg);
      syncApiQuickBar();
    }
    const prov = freeApi.getProvider(cfg.providerId);
    const savedKey = freeApi.getApiKey(prov.id);
    const selModel = freeApi.getSelectedModel(cfg, prov.id);
    const models = freeApi.getModelsForProvider(prov.id);
    const hasInList = models.some((m) => m.id === selModel);
    const allModels = hasInList || !selModel ? models : [{ id: selModel, label: selModel + " (свой ID)" }, ...models];

    const rosterHtml = freeApi.PROVIDERS.map((p) => {
      const hk = Boolean(freeApi.getApiKey(p.id));
      const tagCls = p.group === "keyless" ? "free-nokey" : (hk ? "has-key" : "");
      const tagTxt = p.group === "keyless"
        ? (hk ? "без ключа · ключ ✓" : "без ключа · сразу")
        : (p.group === "custom" ? "свой HTTPS URL" : (hk ? "ключ сохранён ✓" : "беспл. ключ (без карты)"));
      const active = p.id === prov.id ? " active" : "";
      return (
        `<button type="button" class="api-roster-chip${active}" data-pick-prov="${escHtml(p.id)}">` +
        `<strong>${escHtml(p.name)}</strong>` +
        `<span class="api-roster-tag ${tagCls}">${escHtml(tagTxt)}</span>` +
        `</button>`
      );
    }).join("");

    const endpointPreview = prov.id === "custom"
      ? (cfg.customBaseUrl || "https://…/v1/chat/completions")
      : (prov.authMode === "pollinations" && savedKey ? prov.keyedBaseUrl + prov.chatPath : prov.baseUrl + prov.chatPath);

    const keySectionHtml =
      `<div class="field">` +
      `<label for="apiKeyInput">${prov.requiresKey ? "API-ключ (бесплатный, без карты)" : "API-ключ (необязательно)"}</label>` +
      `<div class="api-key-row">` +
      `<input id="apiKeyInput" type="password" value="${escHtml(savedKey)}" placeholder="${escHtml(prov.keyPlaceholder || "оставьте пустым для работы без ключа")}" autocomplete="off" spellcheck="false">` +
      `<button type="button" id="btnApiToggleKey" class="btn-secondary" title="Показать/скрыть ключ">👁</button>` +
      (savedKey ? `<button type="button" id="btnApiClearKey" class="btn-secondary" title="Удалить ключ">✕</button>` : "") +
      `</div>` +
      `<small>Хранится <strong>только локально</strong> на этом устройстве (localStorage).` +
      (prov.keyUrl
        ? ` Получить: <button type="button" class="ext-link" data-copy-api-url="${encodeURIComponent(prov.keyUrl)}">${escHtml(prov.keyUrl.replace(/^https:\/\//, ""))} ↗</button>`
        : "") +
      `</small></div>`;

    const modelSectionHtml = prov.id === "custom"
      ? `<div class="api-grid-2">` +
        `<div class="field"><label for="apiCustomUrl">HTTPS Base URL</label>` +
        `<input id="apiCustomUrl" type="url" value="${escHtml(cfg.customBaseUrl || "")}" placeholder="https://api.example.com/v1"></div>` +
        `<div class="field"><label for="apiCustomModel">ID модели</label>` +
        `<input id="apiCustomModel" type="text" value="${escHtml(cfg.customModel || "")}" placeholder="deepseek-chat / llama3.3"></div>` +
        `</div>`
      : `<div class="field">` +
        `<label for="apiModelModalSel">Модель (${allModels.length} шт.)</label>` +
        `<div class="api-key-row">` +
        `<select id="apiModelModalSel" class="auto-select" style="flex:1">` +
        allModels.map((m) => `<option value="${escHtml(m.id)}"${m.id === selModel ? " selected" : ""}>${escHtml(m.label)}</option>`).join("") +
        `</select>` +
        `<button type="button" id="btnApiRefreshModal" class="btn-secondary" title="Загрузить свежий каталог GET /models">↻ Обновить</button>` +
        `</div></div>` +
        `<div class="field">` +
        `<label for="apiModelOverride">Или введите ID модели вручную (если вышла новая)</label>` +
        `<input id="apiModelOverride" type="text" value="" placeholder="${escHtml(selModel)}">` +
        `</div>`;

    const flashCls = flashMsg ? ` visible ${flashOk ? "ok" : "err"}` : "";

    body.innerHTML =
      `<div><div class="xray-title" style="margin-bottom:6px">Выберите провайдера (10 вариантов · проверено на декабрь 2026)</div>` +
      `<div id="apiRosterGrid" class="api-roster-grid">${rosterHtml}</div></div>` +

      `<div class="api-provider-banner">` +
      `<strong>${escHtml(prov.name)}</strong>` +
      `<div class="api-provider-limit">${escHtml(prov.limitNote)}</div>` +
      `<div style="font-family:var(--font-mono);font-size:11px;color:var(--text-secondary);word-break:break-all">${escHtml(endpointPreview)}</div>` +
      `<div class="api-provider-privacy">ℹ ${escHtml(prov.privacyNote)}</div>` +
      `</div>` +

      modelSectionHtml +
      keySectionHtml +

      `<div class="api-grid-3">` +
      `<div class="field"><label for="apiTemp">Temperature</label>` +
      `<input id="apiTemp" type="number" min="0" max="2" step="0.05" value="${cfg.temperature}"></div>` +
      `<div class="field"><label for="apiMaxTok">Макс. токенов</label>` +
      `<input id="apiMaxTok" type="number" min="64" max="10000" step="64" value="${cfg.maxTokens}"></div>` +
      `<div class="field"><label for="apiHist">Память (сообщ.)</label>` +
      `<input id="apiHist" type="number" min="0" max="30" step="1" value="${cfg.historyTurns}"></div>` +
      `</div>` +

      `<div class="auto-checks">` +
      `<label><input type="checkbox" id="chkApiNoSys" ${cfg.noSystemPrompt ? "checked" : ""}> 🧹 <strong>Без системного промпта (чистый режим)</strong> — не отправлять <code>role: "system"</code> вообще</label>` +
      `<label><input type="checkbox" id="chkApiStream" ${cfg.stream ? "checked" : ""}> Потоковый вывод (SSE streaming, с авто-фоллбэком на JSON)</label>` +
      `<label><input type="checkbox" id="chkApiFailover" ${cfg.autoFailoverKeyless ? "checked" : ""}> Авто-резерв между безключевыми API (Kilo → OVH → LLM7 → Pollinations)</label>` +
      `<label><input type="checkbox" id="chkApiInjectMem" ${cfg.injectMemory ? "checked" : ""} ${cfg.noSystemPrompt ? "disabled" : ""}> 🧠 Добавлять память чата в system prompt</label>` +
      `<label><input type="checkbox" id="chkApiLocalRag" ${cfg.injectRag && state.apiLocalRag ? "checked" : ""} ${cfg.noSystemPrompt ? "disabled" : ""}> 📚 Подмешивать выученные знания с устройства (RAG)</label>` +
      `<label><input type="checkbox" id="chkApiInjectThink" ${cfg.injectThink ? "checked" : ""} ${cfg.noSystemPrompt ? "disabled" : ""}> 💭 Просить модель писать ход мыслей в <code>&lt;think&gt;</code></label>` +
      `</div>` +

      `<div class="field">` +
      `<div class="sys-prompt-head">` +
      `<label for="apiSysPrompt" style="margin:0">Системный промпт приложения (необязательно)</label>` +
      `<div class="sys-prompt-btns">` +
      `<button type="button" id="btnApiSysClear" class="sys-mini-btn">Очистить</button>` +
      `<button type="button" id="btnApiSysPreset" class="sys-mini-btn">Шаблон</button>` +
      `</div></div>` +
      `<textarea id="apiSysPrompt" rows="2" placeholder="Пусто — системный промпт не отправляется (применяется и к API, и к офлайн GGUF)" ${cfg.noSystemPrompt ? "disabled" : ""}>${escHtml(cfg.systemPrompt || "")}</textarea>` +
      `<small>Управляет только системной инструкцией самого приложения. Встроенные свойства выбранной модели не меняет.</small>` +
      `</div>` +

      `<div class="btn-row">` +
      `<button type="button" id="btnApiSaveAndUse" class="btn-primary">Сохранить</button>` +
      `<button type="button" id="btnApiTest" class="btn-secondary">⚡ Проверить подключение</button>` +
      `<button type="button" id="btnApiUseLocal" class="btn-secondary">📦 Офлайн LLM (GGUF)</button>` +
      `</div>` +
      `<div id="apiTestStatus" class="api-test-status${flashCls}">${escHtml(flashMsg || "")}</div>` +
      `<div class="auto-note">⚠ <strong>Приватность:</strong> бесплатные внешние API-шлюзы (Kilo, LLM7, OpenRouter :free, Gemini Free) могут логировать промпты. Для 100% приватности и офлайна скачайте локальную модель во вкладке <strong>«Офлайн» (GGUF)</strong>.</div>`;

    const syncSysDis = () => {
      const noSysEl = document.getElementById("chkApiNoSys");
      const dis = Boolean(noSysEl && noSysEl.checked);
      ["chkApiInjectMem", "chkApiLocalRag", "chkApiInjectThink", "apiSysPrompt"].forEach((id) => {
        const x = document.getElementById(id);
        if (x) x.disabled = dis;
      });
    };
    const noSysChk = document.getElementById("chkApiNoSys");
    if (noSysChk) noSysChk.addEventListener("change", syncSysDis);
    const btnSysClear = document.getElementById("btnApiSysClear");
    if (btnSysClear) {
      btnSysClear.addEventListener("click", () => {
        const ta = document.getElementById("apiSysPrompt");
        if (ta) ta.value = "";
        if (noSysChk) noSysChk.checked = true;
        syncSysDis();
      });
    }
    const btnSysPreset = document.getElementById("btnApiSysPreset");
    if (btnSysPreset) {
      btnSysPreset.addEventListener("click", () => {
        if (noSysChk) noSysChk.checked = false;
        syncSysDis();
        const ta = document.getElementById("apiSysPrompt");
        if (ta) ta.value = freeApi.DEFAULT_SYSTEM_PROMPT;
      });
    }

    const persistFromForm = () => {
      const keyVal = (document.getElementById("apiKeyInput").value || "").trim();
      freeApi.setApiKey(prov.id, keyVal);
      if (prov.id === "custom") {
        cfg.customBaseUrl = (document.getElementById("apiCustomUrl").value || "").trim();
        cfg.customModel = (document.getElementById("apiCustomModel").value || "").trim();
      } else {
        const override = (document.getElementById("apiModelOverride").value || "").trim();
        const picked = document.getElementById("apiModelModalSel").value;
        cfg.modelByProvider[prov.id] = override || picked;
      }
      const t = Number(document.getElementById("apiTemp").value);
      cfg.temperature = Number.isFinite(t) ? Math.max(0, Math.min(2, t)) : 0.7;
      cfg.maxTokens = Math.max(64, Math.min(10000, Math.round(Number(document.getElementById("apiMaxTok").value) || 2048)));
      cfg.historyTurns = Math.max(0, Math.min(30, Math.round(Number(document.getElementById("apiHist").value) || 12)));
      cfg.stream = document.getElementById("chkApiStream").checked;
      cfg.autoFailoverKeyless = document.getElementById("chkApiFailover").checked;
      cfg.noSystemPrompt = Boolean(document.getElementById("chkApiNoSys") && document.getElementById("chkApiNoSys").checked);
      cfg.injectMemory = Boolean(document.getElementById("chkApiInjectMem") && document.getElementById("chkApiInjectMem").checked);
      cfg.injectThink = Boolean(document.getElementById("chkApiInjectThink") && document.getElementById("chkApiInjectThink").checked);
      const ragChk = document.getElementById("chkApiLocalRag");
      if (ragChk) {
        cfg.injectRag = ragChk.checked;
        state.apiLocalRag = ragChk.checked;
        lsSet(STORAGE_KEYS.apiRag, state.apiLocalRag);
      }
      // Strictly keep empty string if cleared — NEVER restore DEFAULT_SYSTEM_PROMPT!
      cfg.systemPrompt = String(document.getElementById("apiSysPrompt").value || "").trim();
      state.apiCfg = cfg;
      freeApi.saveConfig(cfg);
      syncApiQuickBar();
      syncLocalLlmBar();
      updateComposerHint();
    };

    document.getElementById("apiRosterGrid").addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-pick-prov]");
      if (!btn) return;
      persistFromForm();
      renderApiModalBody(btn.dataset.pickProv);
    });

    const copyLinkBtn = body.querySelector("[data-copy-api-url]");
    if (copyLinkBtn) {
      copyLinkBtn.addEventListener("click", () => {
        copyText(decodeURIComponent(copyLinkBtn.dataset.copyApiUrl));
        showToast("Ссылка на получение ключа скопирована");
      });
    }

    const btnToggleKey = document.getElementById("btnApiToggleKey");
    if (btnToggleKey) {
      btnToggleKey.addEventListener("click", () => {
        const inp = document.getElementById("apiKeyInput");
        if (inp) inp.type = inp.type === "password" ? "text" : "password";
      });
    }

    const btnClearKey = document.getElementById("btnApiClearKey");
    if (btnClearKey) {
      btnClearKey.addEventListener("click", () => {
        freeApi.setApiKey(prov.id, "");
        renderApiModalBody(prov.id, "Ключ удалён с устройства.", true);
      });
    }

    const btnRefresh = document.getElementById("btnApiRefreshModal");
    if (btnRefresh) {
      btnRefresh.addEventListener("click", () => {
        persistFromForm();
        triggerApiModelsRefresh(prov.id, null, document.getElementById("apiTestStatus"));
      });
    }

    document.getElementById("btnApiSaveAndUse").addEventListener("click", () => {
      persistFromForm();
      applyMode("api");
      if (!state.internetEnabled) applyInternet(true);
      const modal = document.getElementById("apiModal");
      if (modal) modal.classList.remove("open");
      showToast(`Активен API: ${prov.shortName} · ${freeApi.getSelectedModel(cfg, prov.id)}`);
    });

    document.getElementById("btnApiUseLocal").addEventListener("click", () => {
      persistFromForm();
      const modal = document.getElementById("apiModal");
      if (modal) modal.classList.remove("open");
      if (localLlm) {
        applyMode("local");
        openLocalLlmModal();
      } else {
        applyMode("hybrid");
      }
    });

    document.getElementById("btnApiTest").addEventListener("click", async () => {
      persistFromForm();
      const st = document.getElementById("apiTestStatus");
      if (!state.internetEnabled) {
        st.className = "api-test-status visible err";
        st.textContent = "✗ Сначала включите «Сеть» в верхней панели.";
        return;
      }
      st.className = "api-test-status visible";
      st.textContent = `Проверяю ${prov.shortName} (${freeApi.getSelectedModel(cfg, prov.id) || "…"})…`;
      const testCfg = Object.assign({}, state.apiCfg, {
        maxTokens: 64,
        stream: false,
        autoFailoverKeyless: false,
      });
      const res = await freeApi.chatComplete(
        [{ role: "user", content: "Ответь одним словом: Привет" }],
        { cfg: testCfg }
      );
      if (res.ok) {
        st.className = "api-test-status visible ok";
        st.textContent = `✓ Работает! (${(res.elapsedMs / 1000).toFixed(2)} с · ${res.resolvedModel}): «${res.text.slice(0, 90)}»`;
      } else {
        st.className = "api-test-status visible err";
        st.textContent = `✗ ${res.error}`;
      }
    });
  }

  function openApiModal(providerId) {
    if (!freeApi) {
      showToast("Модуль API недоступен");
      return;
    }
    renderApiModalBody(providerId || null);
    const modal = document.getElementById("apiModal");
    if (modal) modal.classList.add("open");
  }

  if (apiProviderQuick && freeApi) {
    apiProviderQuick.addEventListener("change", () => {
      state.apiCfg.providerId = apiProviderQuick.value;
      freeApi.saveConfig(state.apiCfg);
      syncApiQuickBar();
      updateComposerHint();
    });
  }
  if (apiModelQuick && freeApi) {
    apiModelQuick.addEventListener("change", () => {
      const pid = state.apiCfg.providerId;
      if (pid !== "custom") {
        state.apiCfg.modelByProvider[pid] = apiModelQuick.value;
        freeApi.saveConfig(state.apiCfg);
        updateComposerHint();
      }
    });
  }
  if (btnApiRefreshQuick && freeApi) {
    btnApiRefreshQuick.addEventListener("click", () => {
      triggerApiModelsRefresh(state.apiCfg.providerId, btnApiRefreshQuick, null);
    });
  }
  if (btnApiSettingsQuick && freeApi) {
    btnApiSettingsQuick.addEventListener("click", () => openApiModal());
  }
  if (apiKeyStatusPill && freeApi) {
    apiKeyStatusPill.addEventListener("click", () => openApiModal());
  }
  const btnOpenApiModal = document.getElementById("btnOpenApiModal");
  if (btnOpenApiModal && freeApi) {
    btnOpenApiModal.addEventListener("click", () => {
      if (isMobile()) closeSidebar();
      openApiModal();
    });
  }
  syncApiQuickBar();

  // v2.4 Reasoning toggle button (💭)
  const btnThinkToggle = document.getElementById("btnThinkToggle");
  function syncThinkBtn() {
    if (!btnThinkToggle) return;
    btnThinkToggle.classList.toggle("active", Boolean(state.reasoningEnabled));
    btnThinkToggle.setAttribute("aria-pressed", state.reasoningEnabled ? "true" : "false");
    btnThinkToggle.title = state.reasoningEnabled
      ? "Режим размышлений и связывания тем: ВКЛ (нажмите для прямых ответов)"
      : "Режим размышлений: ВЫКЛ (прямой поиск по базе)";
  }
  if (btnThinkToggle) {
    btnThinkToggle.addEventListener("click", () => {
      state.reasoningEnabled = !state.reasoningEnabled;
      lsSet(STORAGE_KEYS.reasoning, state.reasoningEnabled);
      syncThinkBtn();
      showToast(state.reasoningEnabled ? "💭 Размышления и связь тем включены" : "Прямой режим базы знаний");
    });
    syncThinkBtn();
  }

  // Boot
  applyTheme(state.theme);
  applyMode(state.mode);
  applyInternet(state.internetEnabled);
  updateCloudUi();
  if (isMobile()) sidebar.classList.remove("collapsed");
  ensureActiveChat();
  renderChatList();
  renderActiveChat();
  syncSendBtn();

  // v2.4 Mandatory Force-Update Gate (checks cached lock synchronously + GitHub db/version.json)
  if (forceUpdater && typeof forceUpdater.init === "function") {
    forceUpdater.init({
      appConfig: APP_CFG,
      onForceLocked: () => {
        if (state.generating) stopGeneration();
        if (autoLearner) autoLearner.onEnvironmentChange();
      },
    });
  }

  // Initialize MAX-POWER autonomous background web learner (∞ memory via IndexedDB, zero cooldown)
  if (window.IllsuionAutoLearner && webLearner) {
    autoLearner = window.IllsuionAutoLearner.createAutoLearner({
      webLearner,
      encoder,
      getCustomKB: () => state.customKB,
      getCloudDb: () => state.cloudDb,
      isInternetEnabled: () => state.internetEnabled,
      isBusy: () => Boolean(state.generating || state.syncingCloud),
      isLocked: () => {
        if (forceUpdater && forceUpdater.isLocked && forceUpdater.isLocked()) return true;
        if (APP_CFG.isAdmin && !window.IllsuionAdmin) return true;
        const ov = document.getElementById("adminLockOverlay");
        return Boolean(ov && ov.classList.contains("open"));
      },
      saveLearnedEntry: (draft) => addCustomKnowledge(draft.questions, draft.answer, draft),
      flushCustomKB: () => {
        customCountBadge.textContent = String(state.customKB.length);
        return persistHeavy(STORAGE_KEYS.customKB, state.customKB);
      },
      saveTriedList: (list) => persistHeavy(STORAGE_KEYS.autoTried, list),
      onWaveLearned: () => {
        invalidateReasoner();
        refreshDbQuota();
      },
      onCustomKBPruned: (nextList) => {
        state.customKB = nextList;
        persistHeavy(STORAGE_KEYS.customKB, state.customKB);
        invalidateReasoner();
        customCountBadge.textContent = String(state.customKB.length);
      },
      showToast,
    });
    autoLearner.subscribe(applyAutoIndicators);
    applyAutoIndicators(autoLearner.getSnapshot());
    window.addEventListener("illsuion:lockchange", () => {
      if (autoLearner) autoLearner.onEnvironmentChange();
    });
  }

  // v2.4 Seamless async hydration & one-time migration from 5MB localStorage into UNLIMITED IndexedDB
  if (unlimitedDB && unlimitedDB.isIndexedDbActive()) {
    (async () => {
      try {
        await unlimitedDB.openDb();
        dbQuotaCache.persistent = await unlimitedDB.requestPersistence();
        const [kbMig, cloudMig, chatsMig, triedMig, memMig] = await Promise.all([
          unlimitedDB.loadWithMigration(STORAGE_KEYS.customKB, STORAGE_KEYS.customKB, []),
          unlimitedDB.loadWithMigration(STORAGE_KEYS.cloudKB, STORAGE_KEYS.cloudKB, null),
          unlimitedDB.loadWithMigration(STORAGE_KEYS.chats, STORAGE_KEYS.chats, []),
          unlimitedDB.loadWithMigration(STORAGE_KEYS.autoTried, STORAGE_KEYS.autoTried, []),
          unlimitedDB.loadWithMigration(STORAGE_KEYS.userMemory, STORAGE_KEYS.userMemory, null),
        ]);
        if (chatMemory && memMig && typeof memMig === "object") {
          const idbMem = chatMemory.ensureGlobalMemory(memMig);
          if ((idbMem.updatedAt || 0) >= ((state.userMemory && state.userMemory.updatedAt) || 0)) {
            state.userMemory = idbMem;
            if (idbMem.name && !state.userName) {
              state.userName = idbMem.name;
              lsSet(STORAGE_KEYS.userName, state.userName);
            }
          }
        }
        if (Array.isArray(kbMig) && kbMig.length > 0) {
          const byId = new Map();
          for (const e of state.customKB) if (e && e.id) byId.set(e.id, e);
          for (const e of kbMig) if (e && e.id && !byId.has(e.id)) byId.set(e.id, e);
          state.customKB = Array.from(byId.values());
          customCountBadge.textContent = String(state.customKB.length);
          invalidateReasoner();
        }
        if (cloudMig && typeof cloudMig === "object" && Array.isArray(cloudMig.entries)) {
          const curVer = (state.cloudDb && state.cloudDb.version) || 0;
          if ((cloudMig.version || 0) >= curVer && cloudMig.entries.length >= ((state.cloudDb && state.cloudDb.entries && state.cloudDb.entries.length) || 0)) {
            state.cloudDb = cloudSync ? cloudSync.hydrateDbPrototypes(cloudMig, encoder) : cloudMig;
            invalidateReasoner();
            updateCloudUi();
          }
        }
        if (Array.isArray(chatsMig) && chatsMig.length > 0) {
          const haveIds = new Set(state.chats.map((c) => c.id));
          let addedChat = false;
          for (const c of chatsMig) {
            if (c && c.id && !haveIds.has(c.id)) {
              state.chats.push(c);
              addedChat = true;
            }
          }
          // Replace blank auto-created starter chat if user already had saved chats in IndexedDB
          if (addedChat && state.chats.length > 1 && state.chats[0].messages.length === 0) {
            state.chats.shift();
            if (!state.chats.some((c) => c.id === state.activeChatId)) {
              state.activeChatId = state.chats[0].id;
            }
          }
          if (addedChat) {
            renderChatList();
            renderActiveChat();
          }
        }
        if (autoLearner) {
          if (Array.isArray(triedMig) && triedMig.length > 0) autoLearner.hydrateTriedList(triedMig);
          autoLearner.recomputeDbBytes();
          applyAutoIndicators(autoLearner.getSnapshot());
        }
        await refreshDbQuota();
      } catch (_) {}
    })();
  }

  // Auto-sync shared knowledge_base.json from GitHub in background when online
  // (Skip silently in Admin APK when there are unpushed local DB edits!)
  const hasUnsavedAdminEdits = APP_CFG.isAdmin && Boolean(lsGet("illsuion_admin_dirty_v1", false));
  if (state.internetEnabled && cloudSync && !hasUnsavedAdminEdits) {
    setTimeout(() => {
      pullCloudDb({ preferApi: false }).then((res) => {
        if (res && res.ok && res.db && res.db.version > 0) {
          updateCloudUi();
        }
      }).catch(() => {});
    }, 350);
  }

  // Conditionally load Admin panel ONLY in Admin edition (js/admin.js is omitted from User APK)
  if (APP_CFG.isAdmin) {
    document.title = "illsuion gpt Admin";
    const mountAdmin = () => {
      if (window.IllsuionAdmin && typeof window.IllsuionAdmin.initAdmin === "function") {
        window.IllsuionAdmin.initAdmin({
          appConfig: APP_CFG,
          encoder,
          getCloudDb: () => state.cloudDb,
          setCloudDb,
          getCustomKB: () => state.customKB,
          getSyncCfg: () => state.syncCfg,
          setSyncCfg: (next) => {
            state.syncCfg = Object.assign({}, state.syncCfg, next);
            lsSet(STORAGE_KEYS.syncCfg, state.syncCfg);
          },
          pullCloudDb,
          exportJsonFile,
          showToast,
          closeSidebarIfMobile: () => { if (isMobile()) closeSidebar(); },
        });
      }
      if (appRootEl) appRootEl.classList.remove("admin-boot-hidden");
    };
    if (window.IllsuionAdmin) {
      mountAdmin();
    } else if (typeof window.__ILLSUION_OTA_ADMIN_JS__ === "string" && window.__ILLSUION_OTA_ADMIN_JS__.length > 0) {
      const s = document.createElement("script");
      s.dataset.otaFile = "js/admin.js";
      s.textContent = window.__ILLSUION_OTA_ADMIN_JS__ + "\n//# sourceURL=ota/js/admin.js";
      document.body.appendChild(s);
      mountAdmin();
    } else {
      const s = document.createElement("script");
      s.src = "js/admin.js";
      s.onload = mountAdmin;
      s.onerror = () => { if (appRootEl) appRootEl.classList.remove("admin-boot-hidden"); };
      document.body.appendChild(s);
    }
  }

  // ==================== v2.7 On-Device Open-Weight GGUF LLM UI ====================
  let localLlmLastProgress = null;

  function syncLocalLlmBar(snap) {
    if (!localLlm) return;
    const st = snap || localLlm.getStatus();
    if (localLlmDot) {
      localLlmDot.classList.remove("ready", "loading");
      if (st.loading) localLlmDot.classList.add("loading");
      else if (st.loaded) localLlmDot.classList.add("ready");
    }
    if (localLlmStatusText) {
      if (st.loading) {
        localLlmStatusText.textContent = st.loadLabel || "Загрузка GGUF-модели…";
      } else if (st.loaded && st.model) {
        localLlmStatusText.textContent = `${st.model.name} (${st.model.params} · готова)`;
      } else {
        localLlmStatusText.textContent = "Офлайн-модель (.gguf) не загружена";
      }
    }
    if (btnLocalUnloadQuick) {
      btnLocalUnloadQuick.style.display = st.loaded && !st.loading ? "inline-flex" : "none";
    }
    if (localLlmProgWrap) {
      localLlmProgWrap.style.display = st.loading ? "flex" : "none";
      if (st.loading) {
        const pct = Math.max(0, Math.min(100, Number(st.loadPct) || 0));
        if (localLlmProgFill) localLlmProgFill.style.width = `${pct}%`;
        if (localLlmProgLabel) localLlmProgLabel.textContent = st.loadLabel || `${pct}%`;
      }
    }
    if (localLlmSideBadge) {
      localLlmSideBadge.textContent = st.loading
        ? `${Math.round(Number(st.loadPct) || 0)}%`
        : (st.loaded && st.model ? st.model.params : "GGUF");
    }
    if (localLlmSysPill) {
      const clean = !state.apiCfg || state.apiCfg.noSystemPrompt || !String(state.apiCfg.systemPrompt || "").trim();
      localLlmSysPill.textContent = clean ? "🧹 Без system prompt" : "📝 Свой system prompt";
      localLlmSysPill.className = "api-key-pill " + (clean ? "ok" : "warn");
    }
    if (localLlmMetaQuick) {
      localLlmMetaQuick.textContent = st.loaded && st.model
        ? `n_ctx=${st.model.nCtx} · ${st.model.multithread ? `${st.model.threads} пот.` : "1 пот. WASM"} · 100% офлайн`
        : "llama.cpp WASM · 0 ключей · OPFS-кэш";
    }
    // Live-update modal progress bar if open
    const mWrap = document.getElementById("ggufModalProgWrap");
    if (mWrap) {
      mWrap.style.display = st.loading ? "flex" : "none";
      if (st.loading) {
        const pct = Math.max(0, Math.min(100, Number(st.loadPct) || 0));
        const fill = document.getElementById("ggufModalProgFill");
        const lbl = document.getElementById("ggufModalProgLabel");
        if (fill) fill.style.width = `${pct}%`;
        if (lbl) lbl.textContent = st.loadLabel || `${pct}%`;
      }
    }
  }

  function openLocalLlmModal(flashMsg, flashOk) {
    if (!localLlm) {
      showToast("Модуль офлайн LLM не загружен");
      return;
    }
    const modal = document.getElementById("localLlmModal");
    if (!modal) return;
    renderLocalLlmModalBody(flashMsg, flashOk);
    modal.classList.add("open");
  }

  function renderLocalLlmModalBody(flashMsg, flashOk) {
    const body = document.getElementById("localLlmModalBody");
    if (!body || !localLlm) return;
    const st = localLlm.getStatus();
    const cfg = st.cfg;
    const sup = st.support;
    const cachedSet = new Set(cfg.cachedUrls || []);
    const apiCfgNow = state.apiCfg || (freeApi ? freeApi.loadConfig() : { noSystemPrompt: true, systemPrompt: "" });
    const isClean = Boolean(apiCfgNow.noSystemPrompt);

    const flashCls = flashMsg ? (flashOk ? " ok" : " err") : "";
    const statusLine = st.loaded && st.model
      ? `🟢 Активна: <strong>${escHtml(st.model.name)}</strong> (${escHtml(st.model.params)} · ${escHtml(st.model.quant)} · n_ctx=${st.model.nCtx} · 100% офлайн)`
      : (st.loading
          ? `⏳ ${escHtml((localLlmLastProgress && localLlmLastProgress.label) || "Загрузка модели…")}`
          : "⚪ Модель не загружена — выберите любую ниже или откройте свой <code>.gguf</code> файл");

    const cardsHtml = localLlm.CATALOG.map((m) => {
      const isAct = Boolean(st.loaded && st.model && st.model.id === m.id);
      const isCached = cachedSet.has(m.url);
      const badgeHtml = isAct
        ? `<span class="gguf-badge cached">✓ Активна</span>`
        : (isCached
            ? `<span class="gguf-badge cached">В кэше</span>`
            : `<span class="gguf-badge">${escHtml(m.badge)}</span>`);
      const btnLabel = isAct
        ? "Выгрузить"
        : (isCached ? "▶ Запустить (офлайн)" : `⬇ Скачать (~${m.sizeMB} MB)`);
      const btnCls = isAct ? "btn-secondary" : "btn-primary";
      return (
        `<div class="gguf-card${isAct ? " active" : ""}">` +
        `<div class="gguf-card-head"><div class="gguf-card-name">${escHtml(m.name)}</div>${badgeHtml}</div>` +
        `<div class="gguf-specs">` +
        `<span>${escHtml(m.params)}</span>` +
        `<span>${escHtml(m.quant)}</span>` +
        `<span>~${m.sizeMB} MB</span>` +
        `<span>RAM ${escHtml(m.ramGB)}</span>` +
        `<span>${escHtml(m.langs)}</span>` +
        `</div>` +
        `<div class="gguf-note">${escHtml(m.note)}</div>` +
        `<div class="gguf-card-actions">` +
        `<button type="button" class="${btnCls}" data-gguf-action="${isAct ? "unload" : "load"}" data-gguf-id="${escHtml(m.id)}" ${st.loading ? "disabled" : ""}>${escHtml(btnLabel)}</button>` +
        (isCached && !isAct ? `<button type="button" class="btn-secondary" style="flex:0 0 auto;padding:6px 9px" data-gguf-del="${encodeURIComponent(m.url)}" title="Удалить из кэша" ${st.loading ? "disabled" : ""}>🗑</button>` : "") +
        `</div></div>`
      );
    }).join("");

    body.innerHTML =
      `<div class="gguf-status-banner">` +
      `<div class="gguf-status-top">` +
      `<div style="font-size:12.5px;line-height:1.4">${statusLine}</div>` +
      (st.loaded && !st.loading ? `<button type="button" id="btnGgufUnloadTop" class="btn-secondary" style="padding:4px 10px;font-size:11.5px">Выгрузить</button>` : "") +
      `</div>` +
      `<div id="ggufModalProgWrap" class="local-llm-prog-wrap" style="display:${st.loading ? "flex" : "none"}">` +
      `<div class="local-llm-prog-track"><div id="ggufModalProgFill" class="local-llm-prog-fill" style="width:${(localLlmLastProgress && localLlmLastProgress.pct) || 0}%"></div></div>` +
      `<div class="local-llm-prog-meta">` +
      `<span id="ggufModalProgLabel">${escHtml((localLlmLastProgress && localLlmLastProgress.label) || "Загрузка…")}</span>` +
      `<button type="button" id="btnGgufCancel" class="local-llm-cancel">Отмена</button>` +
      `</div></div>` +
      `<div style="font-size:11px;color:var(--text-muted);font-family:var(--font-mono)">` +
      `WASM: ${sup.wasm ? "✓" : "✗"} · SIMD: ${sup.simd ? "✓" : "compat"} · OPFS-кэш: ${sup.opfs ? "✓" : "нет"} · Потоки: ${sup.crossOriginIsolated ? "multi" : "single"} · Движок: wllama ${localLlm.WLLAMA_VER}` +
      `</div></div>` +

      (flashMsg ? `<div class="api-test-status${flashCls}" style="margin-bottom:10px">${escHtml(flashMsg)}</div>` : "") +

      `<div class="xray-title" style="margin-bottom:6px">Open-weight модели с Hugging Face (без ключа, кэш на телефоне)</div>` +
      `<div class="gguf-grid">${cardsHtml}</div>` +

      `<div class="gguf-custom-box">` +
      `<div class="xray-title" style="margin:0">Своя GGUF-модель (ссылка или файл с телефона)</div>` +
      `<div class="gguf-custom-row">` +
      `<input id="ggufCustomUrl" type="url" value="${escHtml(cfg.customUrl || "")}" placeholder="https://huggingface.co/.../resolve/main/model.gguf">` +
      `<button type="button" id="btnGgufLoadUrl" class="btn-primary" ${st.loading ? "disabled" : ""}>Скачать URL</button>` +
      `</div>` +
      `<div class="gguf-custom-row">` +
      `<button type="button" id="btnGgufPickFile" class="btn-secondary" ${st.loading ? "disabled" : ""}>📁 Выбрать .gguf с телефона (офлайн)</button>` +
      `<input id="ggufFileInput" type="file" accept=".gguf" style="display:none">` +
      `<button type="button" id="btnGgufClearCache" class="btn-secondary" ${st.loading ? "disabled" : ""}>🗑 Очистить весь кэш</button>` +
      `</div></div>` +

      `<div class="api-grid-3">` +
      `<div class="field"><label for="ggufNCtx">Контекст (n_ctx)</label>` +
      `<input id="ggufNCtx" type="number" min="512" max="8192" step="512" value="${cfg.nCtx}"></div>` +
      `<div class="field"><label for="ggufTemp">Temperature</label>` +
      `<input id="ggufTemp" type="number" min="0" max="2" step="0.05" value="${cfg.temperature}"></div>` +
      `<div class="field"><label for="ggufMaxTok">Макс. токенов</label>` +
      `<input id="ggufMaxTok" type="number" min="32" max="4096" step="64" value="${cfg.maxTokens}"></div>` +
      `</div>` +

      `<div class="auto-checks">` +
      `<label><input type="checkbox" id="chkGgufNoSys" ${isClean ? "checked" : ""}> 🧹 <strong>Без системного промпта</strong> (чистый режим, общий с API)</label>` +
      `<label><input type="checkbox" id="chkGgufThink" ${cfg.enableThinking ? "checked" : ""}> 💭 Включить встроенное <code>&lt;think&gt;</code> у Qwen 3</label>` +
      `<label><input type="checkbox" id="chkGgufCompat" ${cfg.useCompatWasm ? "checked" : ""}> Режим совместимости WASM (для старых CPU без SIMD)</label>` +
      `</div>` +

      `<div class="btn-row">` +
      `<button type="button" id="btnGgufSaveCfg" class="btn-secondary">Сохранить параметры</button>` +
      `<button type="button" id="btnGgufUseMode" class="btn-primary">Перейти в чат («Офлайн»)</button>` +
      `</div>` +
      `<div class="auto-note">ℹ При первой загрузке дополнительно скачивается движок <strong>llama.cpp WASM (~10 MB)</strong> и сохраняется в локальный кэш. После этого скачанные модели работают <strong>полностью без интернета</strong>. Веса хранятся в OPFS/кэше устройства и не требуют API-ключа.</div>`;

    const persistGgufCfg = () => {
      const next = localLlm.loadConfig();
      next.customUrl = String((document.getElementById("ggufCustomUrl") && document.getElementById("ggufCustomUrl").value) || "").trim();
      next.nCtx = Math.max(512, Math.min(8192, Math.round(Number(document.getElementById("ggufNCtx").value) || 2048)));
      const tv = Number(document.getElementById("ggufTemp").value);
      next.temperature = Number.isFinite(tv) ? Math.max(0, Math.min(2, tv)) : 0.7;
      next.maxTokens = Math.max(32, Math.min(4096, Math.round(Number(document.getElementById("ggufMaxTok").value) || 1024)));
      next.enableThinking = Boolean(document.getElementById("chkGgufThink").checked);
      next.useCompatWasm = Boolean(document.getElementById("chkGgufCompat").checked);
      localLlm.saveConfig(next);
      if (freeApi) {
        const ac = state.apiCfg || freeApi.loadConfig();
        ac.noSystemPrompt = Boolean(document.getElementById("chkGgufNoSys").checked);
        state.apiCfg = ac;
        freeApi.saveConfig(ac);
      }
      syncLocalLlmBar();
      updateComposerHint();
    };

    const runLoad = async (fn) => {
      persistGgufCfg();
      localLlmLastProgress = { stage: "runtime", pct: 2, label: "Инициализация llama.cpp…" };
      renderLocalLlmModalBody("", true);
      try {
        await fn((p) => { localLlmLastProgress = p; });
        applyMode("local");
        applyInternet(state.internetEnabled);
        renderLocalLlmModalBody("✓ Модель загружена и готова к офлайн-общению!", true);
        showToast("✓ Офлайн LLM готова!");
      } catch (err) {
        renderLocalLlmModalBody(String((err && err.message) || err || "Ошибка загрузки"), false);
      }
    };

    body.querySelectorAll("[data-gguf-action]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const act = btn.dataset.ggufAction;
        const id = btn.dataset.ggufId;
        if (act === "unload") {
          await localLlm.unloadModel();
          renderLocalLlmModalBody("Модель выгружена из оперативной памяти (файл остался в кэше).", true);
        } else {
          await runLoad((onP) => localLlm.loadCatalogModel(id, { onProgress: onP }));
        }
      });
    });

    body.querySelectorAll("[data-gguf-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const u = decodeURIComponent(btn.dataset.ggufDel);
        await localLlm.deleteCachedModel(u);
        renderLocalLlmModalBody("Модель удалена из кэша.", true);
      });
    });

    const btnUnlTop = document.getElementById("btnGgufUnloadTop");
    if (btnUnlTop) {
      btnUnlTop.addEventListener("click", async () => {
        await localLlm.unloadModel();
        renderLocalLlmModalBody("Модель выгружена из RAM.", true);
      });
    }
    const btnCancel = document.getElementById("btnGgufCancel");
    if (btnCancel) {
      btnCancel.addEventListener("click", () => localLlm.cancelDownload());
    }
    const btnLoadUrl = document.getElementById("btnGgufLoadUrl");
    if (btnLoadUrl) {
      btnLoadUrl.addEventListener("click", async () => {
        const u = (document.getElementById("ggufCustomUrl").value || "").trim();
        await runLoad((onP) => localLlm.loadCustomUrl(u, { onProgress: onP }));
      });
    }
    const btnPickFile = document.getElementById("btnGgufPickFile");
    const fileInp = document.getElementById("ggufFileInput");
    if (btnPickFile && fileInp) {
      btnPickFile.addEventListener("click", () => fileInp.click());
      fileInp.addEventListener("change", async () => {
        const f = fileInp.files && fileInp.files[0];
        if (!f) return;
        await runLoad((onP) => localLlm.loadLocalFile(f, { onProgress: onP }));
      });
    }
    const btnClr = document.getElementById("btnGgufClearCache");
    if (btnClr) {
      btnClr.addEventListener("click", async () => {
        await localLlm.clearAllCache();
        renderLocalLlmModalBody("Весь кэш моделей и WASM-рантайма очищен.", true);
        showToast("Кэш офлайн LLM очищен");
      });
    }
    const btnSave = document.getElementById("btnGgufSaveCfg");
    if (btnSave) {
      btnSave.addEventListener("click", () => {
        persistGgufCfg();
        renderLocalLlmModalBody("Параметры сохранены (изменение n_ctx применится при следующей загрузке модели).", true);
      });
    }
    const btnUse = document.getElementById("btnGgufUseMode");
    if (btnUse) {
      btnUse.addEventListener("click", () => {
        persistGgufCfg();
        applyMode("local");
        const modal = document.getElementById("localLlmModal");
        if (modal) modal.classList.remove("open");
      });
    }
  }

  const btnOpenLocalLlm = document.getElementById("btnOpenLocalLlm");
  if (btnOpenLocalLlm) {
    btnOpenLocalLlm.addEventListener("click", () => {
      if (isMobile()) closeSidebar();
      openLocalLlmModal();
    });
  }
  if (btnLocalPickQuick) btnLocalPickQuick.addEventListener("click", () => openLocalLlmModal());
  if (btnLocalCancelQuick && localLlm) btnLocalCancelQuick.addEventListener("click", () => localLlm.cancelDownload());
  if (btnLocalUnloadQuick && localLlm) {
    btnLocalUnloadQuick.addEventListener("click", async () => {
      await localLlm.unloadModel();
      showToast("Офлайн LLM выгружена из RAM");
    });
  }
  if (localLlm) {
    localLlm.subscribe((snap) => syncLocalLlmBar(snap));
    syncLocalLlmBar();
  }

  // Manual "Проверить обновление" button in sidebar (updates RIGHT INSIDE APK, no browser!)
  const btnCheckUpdate = document.getElementById("btnCheckUpdate");
  if (btnCheckUpdate && forceUpdater) {
    btnCheckUpdate.addEventListener("click", async () => {
      if (isMobile()) closeSidebar();
      if (!state.internetEnabled) {
        showToast("Включите «Сеть» для проверки обновлений");
        return;
      }
      showToast("Проверяю обновления…");
      const r = await forceUpdater.checkNow({
        appConfig: APP_CFG,
        showOptionalModal: true,
        onForceLocked: () => { if (autoLearner) autoLearner.stop(); },
      }, true);
      if (!r || !r.ok) {
        showToast("Не удалось проверить обновления (нет связи)");
      } else if (!r.locked && !r.updateAvailable) {
        const otaTag = APP_CFG.otaApplied ? " (OTA)" : "";
        showToast(`✓ Установлена последняя версия v${APP_CFG.version}${otaTag}`);
      }
    });
  }

  // Signal OTA watchdog that boot succeeded cleanly!
  if (typeof window.__ILLSUION_MARK_BOOT_OK__ === "function") {
    window.__ILLSUION_MARK_BOOT_OK__();
  }
})();
