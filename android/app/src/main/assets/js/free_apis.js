/**
 * illsuion gpt — Free External LLM API Client & Provider Registry (v2.2)
 * -----------------------------------------------------------------------
 * Curated, December-2026-verified OpenAI-compatible free LLM APIs:
 *   • Keyless (zero signup): Kilo Gateway, OVHcloud AI (EU), LLM7.io, Pollinations Classic
 *   • Free-tier API key (no card): Groq, Google Gemini (AI Studio), OpenRouter (:free),
 *     NVIDIA NIM, SambaNova Cloud
 *   • Custom OpenAI-compatible HTTPS endpoint (Ollama/VPS/DeepSeek/Together/etc.)
 *
 * Security invariants:
 *   - ZERO hardcoded API keys (keys stay strictly in local device localStorage)
 *   - HTTPS-only endpoints (blocks http:// and non-HTTPS schemes)
 *   - Supports SSE streaming with automatic non-stream JSON fallback & AbortController stop
 *   - Dynamic GET /models discovery per provider so rotated free models can be refreshed in 1 tap
 *   - Optional keyless-only automatic failover on HTTP 429/502/503/network error
 */
(function (root) {
  "use strict";

  const KEYS = {
    cfg: "illsuion_api_cfg_v2",
    legacyCfg: "illsuion_api_cfg_v1",
    apiKeys: "illsuion_api_keys_v1",
    liveModels: "illsuion_api_live_models_v1",
  };

  const PROVIDERS = [
    // ==================== KEYLESS (NO SIGNUP / NO KEY) ====================
    {
      id: "kilo",
      name: "Kilo Gateway",
      shortName: "Kilo",
      group: "keyless",
      requiresKey: false,
      authMode: "omit_when_empty", // Kilo 401s on dummy Bearer tokens; omit Authorization if empty!
      baseUrl: "https://api.kilo.ai/api/gateway",
      chatPath: "/chat/completions",
      modelsPath: "/models",
      keyUrl: "https://kilo.ai/pricing",
      limitNote: "~200 запр./час на IP · без регистрации и ключа",
      privacyNote: "Бесплатный пул может логировать запросы и использовать их для улучшения моделей.",
      defaultModel: "kilo-auto/free",
      models: [
        { id: "kilo-auto/free", label: "Auto Free · роутер (256K)" },
        { id: "openrouter/free", label: "OpenRouter Free · роутер" },
        { id: "nvidia/nemotron-3-ultra-550b-a55b:free", label: "Nemotron 3 Ultra 550B (1M)" },
        { id: "nvidia/nemotron-3.5-lightning:free", label: "Nemotron 3.5 Lightning (1M)" },
        { id: "nvidia/nemotron-3.5-super-vl:free", label: "Nemotron 3.5 Super VL (1M)" },
        { id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", label: "Nemotron 3 Nano 30B (256K)" },
        { id: "baidu/ernie-5.5-flash-preview:free", label: "ERNIE 5.5 Flash (1M)" },
        { id: "cohere/north-mini-code:free", label: "Cohere North Mini Code (256K)" },
        { id: "particle-ai/particle-1:free", label: "Particle-1 (1M)" },
        { id: "liquid/lfm-3-1.7b:free", label: "LiquidAI LFM3 1.7B (262K)" },
      ],
    },
    {
      id: "ovh",
      name: "OVHcloud AI (ЕС)",
      shortName: "OVH",
      group: "keyless",
      requiresKey: false,
      authMode: "omit_when_empty",
      baseUrl: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1",
      chatPath: "/chat/completions",
      modelsPath: "/models",
      keyUrl: "https://endpoints.ai.cloud.ovh.net/",
      limitNote: "2 запр./мин на IP на модель · без ключа · серверы в ЕС",
      privacyNote: "Постоянный анонимный тариф OVHcloud (Европа). Для 400 RPM нужен платный ключ.",
      defaultModel: "Qwen3.8-27B",
      models: [
        { id: "Qwen3.8-27B", label: "Qwen 3.8 27B (262K)" },
        { id: "Qwen3.5-397B-A17B", label: "Qwen 3.5 397B MoE (262K)" },
        { id: "gpt-oss-120b", label: "GPT-OSS 120B (131K)" },
        { id: "gpt-oss-20b", label: "GPT-OSS 20B (131K)" },
        { id: "Meta-Llama-3_3-70B-Instruct", label: "Llama 3.3 70B (131K)" },
        { id: "Qwen3.5-9B", label: "Qwen 3.5 9B (262K)" },
      ],
    },
    {
      id: "llm7",
      name: "LLM7.io",
      shortName: "LLM7",
      group: "keyless",
      requiresKey: false,
      authMode: "bearer_unused", // Accepts "Authorization: Bearer unused" without account
      baseUrl: "https://api.llm7.io/v1",
      chatPath: "/chat/completions",
      modelsPath: "/models",
      keyUrl: "https://dash.llm7.io/",
      limitNote: "Без ключа (turbo-модели, опц. токен повышает лимит)",
      privacyNote: "Независимый шлюз: список бесплатных моделей меняется — нажимайте «Обновить список».",
      defaultModel: "gpt-oss",
      models: [
        { id: "gpt-oss", label: "GPT-OSS 120B (turbo)" },
        { id: "gpt-oss:20b", label: "GPT-OSS 20B (128K)" },
        { id: "gemma4:31b", label: "Gemma 4 31B" },
        { id: "codestral-latest", label: "Codestral (код)" },
        { id: "minimax-m2.7", label: "MiniMax M2.7" },
        { id: "default", label: "Default · авто-баланс" },
        { id: "fast", label: "Fast · быстрая" },
      ],
    },
    {
      id: "pollinations",
      name: "Pollinations.AI",
      shortName: "Pollinations",
      group: "keyless",
      requiresKey: false,
      authMode: "pollinations", // Uses keyless text.pollinations.ai/openai OR gen.pollinations.ai/v1 when key is set
      baseUrl: "https://text.pollinations.ai/openai",
      keyedBaseUrl: "https://gen.pollinations.ai/v1",
      chatPath: "/chat/completions",
      modelsPath: "/models",
      keyUrl: "https://enter.pollinations.ai/",
      limitNote: "Classic без ключа: до 100 отв./день (~45 с пауза); с ключом Pollen — все модели",
      privacyNote: "При пустом ключе используется Classic endpoint; бесплатный Pollen выдаётся за квесты без карты.",
      defaultModel: "gpt-oss-20b",
      models: [
        { id: "gpt-oss-20b", label: "GPT-OSS 20B (Classic без ключа)" },
        { id: "openai-fast", label: "openai-fast (Classic / Pollen)" },
        { id: "openai/gpt-5.4-nano", label: "GPT-5.4 Nano (нужен ключ Pollen)" },
        { id: "deepseek/deepseek-v4-flash", label: "DeepSeek V4 Flash (нужен ключ Pollen)" },
        { id: "mistralai/mistral-small-4", label: "Mistral Small 4 (нужен ключ Pollen)" },
      ],
    },

    // ==================== FREE API KEY (NO CREDIT CARD) ====================
    {
      id: "groq",
      name: "Groq (сверхбыстрый)",
      shortName: "Groq",
      group: "free_key",
      requiresKey: true,
      authMode: "bearer",
      baseUrl: "https://api.groq.com/openai/v1",
      chatPath: "/chat/completions",
      modelsPath: "/models",
      keyUrl: "https://console.groq.com/keys",
      keyPlaceholder: "gsk_…",
      limitNote: "30 RPM · 1 000 запр./день · 200K ток./день · 500–1000 ток/с · без карты",
      privacyNote: "Официальный Free-план Groq (без биллинга). Старые Llama 3.x убраны в августе 2026.",
      defaultModel: "openai/gpt-oss-120b",
      models: [
        { id: "openai/gpt-oss-120b", label: "GPT-OSS 120B (131K, ~500 ток/с)" },
        { id: "openai/gpt-oss-20b", label: "GPT-OSS 20B (131K, ~1000 ток/с)" },
        { id: "qwen/qwen3.8-27b", label: "Qwen 3.8 27B (preview)" },
      ],
    },
    {
      id: "gemini",
      name: "Google Gemini (AI Studio)",
      shortName: "Gemini",
      group: "free_key",
      requiresKey: true,
      authMode: "bearer",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      chatPath: "/chat/completions",
      modelsPath: "/models",
      keyUrl: "https://aistudio.google.com/apikey",
      keyPlaceholder: "AIza…",
      limitNote: "Бесплатный тариф · контекст до 1M · без банковской карты",
      privacyNote: "В бесплатном тарифе вне ЕС/UK Google может использовать запросы для улучшения моделей.",
      defaultModel: "gemini-3.8-flash",
      models: [
        { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash (рекомендуется)" },
        { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen (1M, free)" },
        { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash" },
        { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite (быстрая)" },
        { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash-Lite" },
        { id: "gemma-4-31b-it", label: "Gemma 4 31B (open-weight)" },
        { id: "gemma-4-26b-a4b-it", label: "Gemma 4 26B A4B (быстрая)" },
      ],
    },
    {
      id: "openrouter",
      name: "OpenRouter (:free)",
      shortName: "OpenRouter",
      group: "free_key",
      requiresKey: true,
      authMode: "bearer",
      extraHeaders: {
        "HTTP-Referer": "https://github.com/tndndnp-sudo/arenaaiai",
        "X-Title": "illsuion gpt",
      },
      baseUrl: "https://openrouter.ai/api/v1",
      chatPath: "/chat/completions",
      modelsPath: "/models",
      keyUrl: "https://openrouter.ai/keys",
      keyPlaceholder: "sk-or-v1-…",
      limitNote: "20 RPM · 50 запр./день бесплатно (1 000/день после $10) · без карты",
      privacyNote: "Используйте только ID с :free или openrouter/free, чтобы не тратить баланс.",
      defaultModel: "openrouter/free",
      models: [
        { id: "openrouter/free", label: "Free Models Router · авто (200K)" },
        { id: "google/gemma-4-31b-it:free", label: "Gemma 4 31B (262K)" },
        { id: "google/gemma-4-26b-a4b-it:free", label: "Gemma 4 26B A4B (262K)" },
        { id: "nvidia/nemotron-3-ultra-550b-a55b:free", label: "Nemotron 3 Ultra 550B (1M)" },
        { id: "nvidia/nemotron-3.5-lightning:free", label: "Nemotron 3.5 Lightning (1M)" },
        { id: "nvidia/nemotron-3.5-super-vl:free", label: "Nemotron 3.5 Super VL (1M)" },
        { id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", label: "Nemotron 3 Nano 30B (256K)" },
        { id: "baidu/ernie-5.5-flash-preview:free", label: "ERNIE 5.5 Flash (1M)" },
        { id: "recursive/flint-v1.1:free", label: "Recursive Flint 1.1 (262K)" },
        { id: "particle-ai/particle-1:free", label: "Particle-1 (1M)" },
        { id: "liquid/lfm-3-1.7b:free", label: "LiquidAI LFM3 1.7B (262K)" },
      ],
    },
    {
      id: "nvidia",
      name: "NVIDIA NIM",
      shortName: "NVIDIA",
      group: "free_key",
      requiresKey: true,
      authMode: "bearer",
      baseUrl: "https://integrate.api.nvidia.com/v1",
      chatPath: "/chat/completions",
      modelsPath: "/models",
      keyUrl: "https://build.nvidia.com/settings",
      keyPlaceholder: "nvapi-…",
      limitNote: "~40 RPM бесплатно (Developer Program) · без карты · 35+ моделей",
      privacyNote: "Для прототипирования и личных тестов. Может быть недоступен в части стран без VPN.",
      defaultModel: "deepseek-ai/deepseek-v4.1-flash",
      models: [
        { id: "deepseek-ai/deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash (1M)" },
        { id: "nvidia/nemotron-3-ultra-550b-a55b", label: "Nemotron 3 Ultra 550B (1M)" },
        { id: "nvidia/nemotron-3.5-super-vl-120b-a12b", label: "Nemotron 3.5 Super VL (262K)" },
        { id: "nvidia/nemotron-3.5-lightning-30b-a3b", label: "Nemotron 3.5 Lightning (1M)" },
        { id: "z-ai/glm-5.3-flash", label: "GLM 5.3 Flash (1M)" },
        { id: "moonshotai/kimi-k3.1-pro", label: "Kimi K3.1 Pro (1M)" },
        { id: "minimaxai/minimax-m3.1-flash", label: "MiniMax M3.1 Flash (262K)" },
        { id: "google/gemma-4-31b-it", label: "Gemma 4 31B" },
        { id: "openai/gpt-oss-20b", label: "GPT-OSS 20B" },
      ],
    },
    {
      id: "sambanova",
      name: "SambaNova Cloud",
      shortName: "SambaNova",
      group: "free_key",
      requiresKey: true,
      authMode: "bearer",
      baseUrl: "https://api.sambanova.ai/v1",
      chatPath: "/chat/completions",
      modelsPath: "/models",
      keyUrl: "https://cloud.sambanova.ai/apis",
      keyPlaceholder: "xxxxxxxx-…",
      limitNote: "Быстрые RDU-чипы · ~20 запр./день (Free Tier)",
      privacyNote: "Бесплатный тариф с лимитом запросов в день. Точный список см. в кабинете.",
      defaultModel: "DeepSeek-V3.1",
      models: [
        { id: "DeepSeek-V3.1", label: "DeepSeek V3.1" },
        { id: "gpt-oss-120b", label: "GPT-OSS 120B (128K)" },
        { id: "Meta-Llama-3.3-70B-Instruct", label: "Llama 3.3 70B (128K)" },
        { id: "DeepSeek-V3.2", label: "DeepSeek V3.2 (preview)" },
        { id: "gemma-4-31B-it", label: "Gemma 4 31B (preview)" },
      ],
    },

    // ==================== CUSTOM OPENAI-COMPATIBLE ====================
    {
      id: "custom",
      name: "Свой API (OpenAI-совм.)",
      shortName: "Custom",
      group: "custom",
      requiresKey: false,
      authMode: "omit_when_empty",
      baseUrl: "",
      chatPath: "/chat/completions",
      modelsPath: "/models",
      keyUrl: "",
      keyPlaceholder: "sk-… (необязательно)",
      limitNote: "Любой HTTPS OpenAI-совместимый сервер (DeepSeek, Together, Cerebras, Ollama/VPS)",
      privacyNote: "Запросы идут напрямую на указанный вами HTTPS-адрес.",
      defaultModel: "",
      models: [],
    },
  ];

  const DEFAULT_SYSTEM_PROMPT =
    "Ты — illsuion gpt, дружелюбный и точный ИИ-ассистент. Отвечай понятно, по делу и на языке пользователя (обычно на русском). Используй Markdown для кода и списков.";

  const DEFAULT_CFG = {
    providerId: "kilo",
    modelByProvider: {},
    customBaseUrl: "",
    customModel: "",
    noSystemPrompt: true,
    systemPrompt: "",
    injectMemory: false,
    injectRag: false,
    injectThink: false,
    temperature: 0.7,
    maxTokens: 2048,
    historyTurns: 20,
    stream: true,
    autoFailoverKeyless: true,
  };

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
      return true;
    } catch (_) {
      return false;
    }
  }

  function isBrowserHttp() {
    try {
      return typeof location !== "undefined" && (location.protocol === "http:" || location.protocol === "https:");
    } catch (_) {
      return false;
    }
  }

  function validateHttpsUrl(raw) {
    try {
      const u = new URL(String(raw || "").trim());
      return u.protocol === "https:" && Boolean(u.hostname);
    } catch (_) {
      return false;
    }
  }

  function getProvider(id) {
    return PROVIDERS.find((p) => p.id === id) || PROVIDERS[0];
  }

  function loadConfig() {
    let raw = lsGet(KEYS.cfg, null);
    if (!raw) {
      // Seamless migration from v1: preserve provider/models/sampling, enable clean no-system-prompt default!
      const old = lsGet(KEYS.legacyCfg, null);
      if (old && typeof old === "object") {
        raw = {
          providerId: old.providerId || DEFAULT_CFG.providerId,
          modelByProvider: (old.modelByProvider && typeof old.modelByProvider === "object") ? old.modelByProvider : {},
          customBaseUrl: old.customBaseUrl || "",
          customModel: old.customModel || "",
          noSystemPrompt: true,
          systemPrompt: "",
          injectMemory: false,
          injectRag: false,
          injectThink: false,
          temperature: Number.isFinite(Number(old.temperature)) ? Number(old.temperature) : DEFAULT_CFG.temperature,
          maxTokens: Number.isFinite(Number(old.maxTokens)) ? Number(old.maxTokens) : DEFAULT_CFG.maxTokens,
          historyTurns: Number.isFinite(Number(old.historyTurns)) ? Number(old.historyTurns) : DEFAULT_CFG.historyTurns,
          stream: old.stream !== false,
          autoFailoverKeyless: old.autoFailoverKeyless !== false,
        };
        lsSet(KEYS.cfg, raw);
      }
    }
    const cfg = Object.assign({}, DEFAULT_CFG, raw || {});
    if (!cfg.modelByProvider || typeof cfg.modelByProvider !== "object") cfg.modelByProvider = {};
    if (cfg.systemPrompt === undefined || cfg.systemPrompt === null) cfg.systemPrompt = "";
    cfg.noSystemPrompt = cfg.noSystemPrompt !== false;
    if (!PROVIDERS.some((p) => p.id === cfg.providerId)) cfg.providerId = "kilo";
    cfg.temperature = Math.max(0, Math.min(2, Number(cfg.temperature)));
    if (!Number.isFinite(cfg.temperature)) cfg.temperature = 0.7;
    cfg.maxTokens = Math.max(64, Math.min(10000, Math.round(Number(cfg.maxTokens) || 2048)));
    cfg.historyTurns = Math.max(0, Math.min(40, Math.round(Number(cfg.historyTurns) || 20)));
    return cfg;
  }

  function saveConfig(cfg) {
    return lsSet(KEYS.cfg, cfg);
  }

  function loadApiKeys() {
    const k = lsGet(KEYS.apiKeys, {});
    return k && typeof k === "object" ? k : {};
  }

  function getApiKey(providerId) {
    const all = loadApiKeys();
    return String(all[providerId] || "").trim();
  }

  function setApiKey(providerId, val) {
    const all = loadApiKeys();
    const clean = String(val || "").trim();
    if (clean) all[providerId] = clean;
    else delete all[providerId];
    return lsSet(KEYS.apiKeys, all);
  }

  function loadLiveModels() {
    const m = lsGet(KEYS.liveModels, {});
    return m && typeof m === "object" ? m : {};
  }

  function saveLiveModels(providerId, list) {
    const all = loadLiveModels();
    all[providerId] = { ts: Date.now(), models: list };
    lsSet(KEYS.liveModels, all);
  }

  function getModelsForProvider(providerId) {
    const p = getProvider(providerId);
    const live = loadLiveModels()[providerId];
    const merged = [];
    const seen = new Set();
    const add = (m) => {
      if (!m || !m.id || seen.has(m.id)) return;
      seen.add(m.id);
      merged.push({ id: String(m.id), label: String(m.label || m.id) });
    };
    if (live && Array.isArray(live.models) && live.models.length > 0) {
      // Keep provider's recommended router/default first if present
      if (p.defaultModel) {
        const defObj = p.models.find((x) => x.id === p.defaultModel);
        if (defObj && live.models.some((x) => x.id === p.defaultModel)) add(defObj);
      }
      live.models.forEach(add);
    }
    p.models.forEach(add);
    return merged;
  }

  function getSelectedModel(cfg, providerId) {
    const pid = providerId || cfg.providerId;
    if (pid === "custom") return String(cfg.customModel || "").trim();
    const saved = cfg.modelByProvider && cfg.modelByProvider[pid];
    if (saved) return String(saved).trim();
    const p = getProvider(pid);
    return p.defaultModel || (p.models[0] ? p.models[0].id : "");
  }

  function resolveChatEndpoint(provider, apiKey, cfg) {
    if (provider.id === "custom") {
      const base = String((cfg && cfg.customBaseUrl) || "").trim().replace(/\/+$/, "");
      if (!validateHttpsUrl(base)) {
        throw new Error("Укажите корректный HTTPS URL вашего API (например https://api.example.com/v1).");
      }
      if (/\/chat\/completions$/i.test(base)) return base;
      return base + "/chat/completions";
    }
    if (provider.authMode === "pollinations" && apiKey) {
      return provider.keyedBaseUrl.replace(/\/+$/, "") + provider.chatPath;
    }
    return provider.baseUrl.replace(/\/+$/, "") + provider.chatPath;
  }

  function resolveModelsEndpoint(provider, apiKey, cfg) {
    if (provider.id === "custom") {
      const base = String((cfg && cfg.customBaseUrl) || "").trim().replace(/\/+$/, "").replace(/\/chat\/completions$/i, "");
      if (!validateHttpsUrl(base)) {
        throw new Error("Укажите корректный HTTPS Base URL.");
      }
      return base + "/models";
    }
    if (provider.authMode === "pollinations") {
      return apiKey ? "https://gen.pollinations.ai/v1/models" : "https://text.pollinations.ai/models";
    }
    return provider.baseUrl.replace(/\/+$/, "") + (provider.modelsPath || "/models");
  }

  function buildHeaders(provider, apiKey) {
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    if (provider.extraHeaders) {
      Object.assign(headers, provider.extraHeaders);
    }
    if (provider.authMode === "bearer") {
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    } else if (provider.authMode === "bearer_unused") {
      headers.Authorization = `Bearer ${apiKey || "unused"}`;
    } else if (provider.authMode === "pollinations") {
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    } else if (provider.authMode === "omit_when_empty") {
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    }
    return headers;
  }

  // ---------- Strip / split <think>...</think> reasoning tags safely ----------
  function splitThinkTags(rawText) {
    const s = String(rawText || "");
    if (!/<think>/i.test(s)) return { content: s, thinking: "" };
    const thinks = [];
    const cleaned = s.replace(/<think>([\s\S]*?)(?:<\/think>|$)/gi, (_, inner) => {
      if (inner && inner.trim()) thinks.push(inner.trim());
      return "";
    }).trim();
    return { content: cleaned, thinking: thinks.join("\n\n") };
  }

  // ---------- Parse provider error payloads into friendly Russian messages ----------
  function formatHttpError(provider, status, bodyText) {
    let detail = "";
    try {
      const j = JSON.parse(bodyText);
      detail = (j.error && (j.error.message || j.error)) || j.message || j.detail || "";
      if (typeof detail === "object") detail = JSON.stringify(detail);
    } catch (_) {
      detail = String(bodyText || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 180);
    }
    if (status === 401) {
      return provider.requiresKey
        ? `${provider.shortName}: неверный или пустой API-ключ (HTTP 401).`
        : `${provider.shortName}: сервер запросил авторизацию (HTTP 401).${detail ? " " + detail : ""}`;
    }
    if (status === 402) return `${provider.shortName}: исчерпан дневной бесплатный лимит или модель платная (HTTP 402).`;
    if (status === 403) return `${provider.shortName}: доступ запрещён / регион не поддерживается (HTTP 403).`;
    if (status === 404) return `${provider.shortName}: модель не найдена — нажмите «Обновить список моделей» (HTTP 404).`;
    if (status === 413) return `${provider.shortName}: запрос слишком длинный (HTTP 413).`;
    if (status === 429) return `${provider.shortName}: лимит запросов (HTTP 429) — подождите немного или выберите другую модель.`;
    if (status >= 500) return `${provider.shortName}: временная ошибка сервера (HTTP ${status}).`;
    return `${provider.shortName}: HTTP ${status}${detail ? " — " + detail.slice(0, 140) : ""}`;
  }

  // ---------- Single fetch with optional local server.py proxy fallback on CORS ----------
  async function doApiFetch(targetUrl, init, abortCtrl, timeoutMs) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs || 45000) : null;
    let poll = null;
    if (ctrl && abortCtrl) {
      if (abortCtrl.aborted) {
        if (timer) clearTimeout(timer);
        throw new Error("ABORTED");
      }
      poll = setInterval(() => {
        if (abortCtrl.aborted) ctrl.abort();
      }, 100);
    }

    const runDirect = () =>
      fetch(targetUrl, Object.assign({}, init, { signal: ctrl ? ctrl.signal : undefined, credentials: "omit" }));

    try {
      try {
        return await runDirect();
      } catch (err) {
        if (abortCtrl && abortCtrl.aborted) throw new Error("ABORTED");
        // In local browser HTTP preview (server.py), retry via same-origin SSRF-safe /api/llm proxy on CORS failure
        if (isBrowserHttp() && init.method === "POST") {
          const proxyBody = JSON.stringify({
            url: targetUrl,
            headers: init.headers || {},
            body: typeof init.body === "string" ? init.body : JSON.stringify(init.body || {}),
          });
          return await fetch("api/llm", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: proxyBody,
            signal: ctrl ? ctrl.signal : undefined,
            credentials: "omit",
          });
        }
        if (isBrowserHttp() && init.method === "GET") {
          return await fetch("api/fetch?url=" + encodeURIComponent(targetUrl), {
            method: "GET",
            signal: ctrl ? ctrl.signal : undefined,
            credentials: "omit",
          });
        }
        throw err;
      }
    } catch (err) {
      if (abortCtrl && abortCtrl.aborted) throw new Error("ABORTED");
      if (err && err.name === "AbortError") throw new Error("Превышено время ожидания ответа API.");
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
      if (poll) clearInterval(poll);
    }
  }

  // ---------- Parse OpenAI SSE stream cleanly ----------
  async function readSseStream(resp, onDelta, abortCtrl) {
    const reader = resp.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buf = "";
    let content = "";
    let reasoning = "";
    let usage = null;
    let resolvedModel = "";

    try {
      while (true) {
        if (abortCtrl && abortCtrl.aborted) {
          try { await reader.cancel(); } catch (_) {}
          return { content, reasoning, usage, resolvedModel, aborted: true };
        }
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || "";
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line || line.startsWith(":")) continue;
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (payload === "[DONE]") continue;
          let obj;
          try { obj = JSON.parse(payload); } catch (_) { continue; }
          if (obj.model) resolvedModel = String(obj.model);
          if (obj.usage) usage = obj.usage;
          const ch = obj.choices && obj.choices[0];
          if (!ch) continue;
          const d = ch.delta || ch.message || {};
          let gotReasoning = false;
          if (typeof d.reasoning_content === "string" && d.reasoning_content.length > 0) {
            reasoning += d.reasoning_content;
            gotReasoning = true;
          } else if (typeof d.reasoning === "string" && d.reasoning.length > 0) {
            reasoning += d.reasoning;
            gotReasoning = true;
          }
          const gotContent = typeof d.content === "string" && d.content.length > 0;
          if (gotContent) content += d.content;
          if (onDelta && (gotContent || gotReasoning)) {
            const split = splitThinkTags(content);
            const fullThinking = [reasoning.trim(), split.thinking.trim()].filter(Boolean).join("\n\n");
            onDelta(split.content || "", fullThinking);
          }
        }
      }
    } finally {
      try { reader.releaseLock(); } catch (_) {}
    }
    return { content, reasoning, usage, resolvedModel, aborted: false };
  }

  // ---------- Execute one chat completion request ----------
  async function callSingleProvider(provider, modelId, apiKey, messages, cfg, onDelta, abortCtrl) {
    if (provider.requiresKey && !apiKey) {
      const err = new Error(`Для ${provider.name} нужен бесплатный API-ключ (без карты). Нажмите ⚙ чтобы вставить ключ.`);
      err.code = "MISSING_KEY";
      throw err;
    }
    if (!modelId) {
      throw new Error(`Не выбрана модель для ${provider.name}.`);
    }

    const endpoint = resolveChatEndpoint(provider, apiKey, cfg);
    const headers = buildHeaders(provider, apiKey);
    const wantStream = Boolean(cfg.stream && typeof TextDecoder !== "undefined");

    const buildBody = (streamFlag) => {
      const b = {
        model: modelId,
        messages,
        temperature: cfg.temperature,
        max_tokens: cfg.maxTokens,
        stream: streamFlag,
      };
      return JSON.stringify(b);
    };

    const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
    let resp = await doApiFetch(endpoint, { method: "POST", headers, body: buildBody(wantStream) }, abortCtrl, 48000);

    // Some endpoints reject stream:true with 400/422 -> auto-retry non-stream once
    if (!resp.ok && wantStream && (resp.status === 400 || resp.status === 422)) {
      const errTxt = await resp.text().catch(() => "");
      if (/stream/i.test(errTxt)) {
        resp = await doApiFetch(endpoint, { method: "POST", headers, body: buildBody(false) }, abortCtrl, 48000);
      } else {
        const e = new Error(formatHttpError(provider, resp.status, errTxt));
        e.httpStatus = resp.status;
        throw e;
      }
    }

    if (!resp.ok) {
      const errTxt = await resp.text().catch(() => "");
      const e = new Error(formatHttpError(provider, resp.status, errTxt));
      e.httpStatus = resp.status;
      throw e;
    }

    const ctype = (resp.headers && resp.headers.get && resp.headers.get("content-type")) || "";
    let rawContent = "";
    let rawReasoning = "";
    let usage = null;
    let resolvedModel = modelId;
    let aborted = false;

    if (wantStream && ctype.includes("text/event-stream") && resp.body && typeof resp.body.getReader === "function") {
      const sres = await readSseStream(resp, onDelta, abortCtrl);
      rawContent = sres.content;
      rawReasoning = sres.reasoning;
      usage = sres.usage;
      if (sres.resolvedModel) resolvedModel = sres.resolvedModel;
      aborted = sres.aborted;
    } else {
      const txt = await resp.text();
      if (ctype.includes("json") || txt.trim().startsWith("{")) {
        const j = JSON.parse(txt);
        if (j.error) {
          throw new Error(`${provider.shortName}: ${j.error.message || JSON.stringify(j.error)}`);
        }
        if (j.model) resolvedModel = String(j.model);
        if (j.usage) usage = j.usage;
        const msg = j.choices && j.choices[0] && (j.choices[0].message || j.choices[0].delta);
        if (msg) {
          if (typeof msg.content === "string") rawContent = msg.content;
          else if (Array.isArray(msg.content)) {
            rawContent = msg.content.map((p) => (typeof p === "string" ? p : (p.text || ""))).join("");
          }
          if (typeof msg.reasoning_content === "string") rawReasoning = msg.reasoning_content;
          else if (typeof msg.reasoning === "string") rawReasoning = msg.reasoning;
        } else if (typeof j.output_text === "string") {
          rawContent = j.output_text;
        }
      } else if (txt.includes("data:")) {
        // SSE returned with text/plain content-type (e.g. proxy)
        for (const rawLine of txt.split(/\r?\n/)) {
          const line = rawLine.trim();
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (payload === "[DONE]") continue;
          try {
            const obj = JSON.parse(payload);
            if (obj.model) resolvedModel = String(obj.model);
            if (obj.usage) usage = obj.usage;
            const d = obj.choices && obj.choices[0] && (obj.choices[0].delta || obj.choices[0].message);
            if (d && typeof d.content === "string") rawContent += d.content;
            if (d && typeof d.reasoning_content === "string") rawReasoning += d.reasoning_content;
          } catch (_) {}
        }
      } else {
        rawContent = txt;
      }
      if (onDelta && rawContent) {
        const sp = splitThinkTags(rawContent);
        onDelta(sp.content, sp.thinking || rawReasoning);
      }
    }

    const split = splitThinkTags(rawContent);
    const finalThinking = [rawReasoning.trim(), split.thinking.trim()].filter(Boolean).join("\n\n");
    const finalText = (split.content || "").trim() || (finalThinking ? finalThinking : "");
    const elapsedMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;

    if (!finalText && !aborted) {
      throw new Error(`${provider.shortName}: модель вернула пустой ответ.`);
    }

    return {
      ok: true,
      text: finalText,
      reasoning: finalThinking,
      providerId: provider.id,
      providerName: provider.shortName,
      requestedModel: modelId,
      resolvedModel,
      usage,
      elapsedMs,
      aborted,
      usedFailover: false,
      triedErrors: [],
    };
  }

  // ---------- High-level Chat Completion (with optional keyless-only failover) ----------
  async function chatComplete(messages, opts) {
    const cfg = (opts && opts.cfg) || loadConfig();
    const onDelta = (opts && opts.onDelta) || null;
    const onStatus = (opts && opts.onStatus) || null;
    const abortCtrl = (opts && opts.abortCtrl) || null;

    const primary = getProvider(cfg.providerId);
    const primaryKey = getApiKey(primary.id);
    const primaryModel = getSelectedModel(cfg, primary.id);

    const queue = [{ provider: primary, model: primaryModel, apiKey: primaryKey, isFailover: false }];

    // Only auto-failover across OTHER keyless providers when primary is keyless & option enabled
    if (primary.group === "keyless" && cfg.autoFailoverKeyless) {
      for (const p of PROVIDERS) {
        if (p.group === "keyless" && p.id !== primary.id) {
          queue.push({
            provider: p,
            model: getSelectedModel(cfg, p.id),
            apiKey: getApiKey(p.id),
            isFailover: true,
          });
        }
      }
    }

    const triedErrors = [];
    for (let i = 0; i < queue.length; i++) {
      const step = queue[i];
      if (abortCtrl && abortCtrl.aborted) throw new Error("ABORTED");
      if (step.isFailover && onStatus) {
        onStatus(`Пробую резерв: ${step.provider.shortName} (${step.model})…`);
      }
      try {
        const res = await callSingleProvider(step.provider, step.model, step.apiKey, messages, cfg, onDelta, abortCtrl);
        res.usedFailover = step.isFailover;
        res.triedErrors = triedErrors;
        return res;
      } catch (err) {
        if (err && err.message === "ABORTED") throw err;
        // Extra keyless fallback: Pollinations simple GET text endpoint when /openai fails without key
        if (step.provider.id === "pollinations" && !step.apiKey) {
          try {
            const lastUser = [...messages].reverse().find((m) => m && m.role === "user");
            const recentCtx = messages.slice(-6).map((m) => (m.role === "user" ? `User: ${m.content}` : (m.role === "assistant" ? `Assistant: ${m.content}` : `System: ${m.content}`))).join("\n");
            const promptStr = messages.length <= 1 && lastUser ? String(lastUser.content) : recentCtx;
            if (promptStr && promptStr.length <= 2800) {
              const t0g = (typeof performance !== "undefined" ? performance.now() : Date.now());
              const gResp = await doApiFetch(`https://text.pollinations.ai/${encodeURIComponent(promptStr)}`, { method: "GET", headers: { Accept: "text/plain" } }, abortCtrl, 35000);
              if (gResp && gResp.ok) {
                const gTxt = String(await gResp.text() || "").trim();
                if (gTxt) {
                  const sp = splitThinkTags(gTxt);
                  if (onDelta) onDelta(sp.content, sp.thinking || "");
                  return {
                    ok: true,
                    text: sp.content || gTxt,
                    reasoning: sp.thinking || "",
                    providerId: "pollinations",
                    providerName: "Pollinations (Classic)",
                    requestedModel: "default",
                    resolvedModel: "text.pollinations.ai",
                    usage: null,
                    elapsedMs: (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0g,
                    aborted: false,
                    usedFailover: true,
                    triedErrors,
                  };
                }
              }
            }
          } catch (_) {}
        }
        const msg = String((err && err.message) || err || "Ошибка сети");
        triedErrors.push(`${step.provider.shortName}: ${msg}`);
        // Don't retry if missing key or prompt too long (413)
        if (err && (err.code === "MISSING_KEY" || err.httpStatus === 413)) break;
        if (i === queue.length - 1) break;
      }
    }

    return {
      ok: false,
      error: triedErrors[0] || "Не удалось получить ответ от API.",
      triedErrors,
    };
  }

  // ---------- Dynamic Live Catalog Fetch (GET /models) ----------
  const NON_CHAT_RE = /(?:whisper|tts|audio|embed|rerank|moderation|guard|safeguard|flux|sdxl|diffusion|stable-diffusion|dall-e|image|video|transcribe|realtime|live-translate|orpheus|pali|cosmos|decision|toolcall)/i;

  function parseCatalogResponse(providerId, rawText) {
    const parsed = JSON.parse(rawText);
    const rows = Array.isArray(parsed)
      ? parsed
      : (Array.isArray(parsed.data) ? parsed.data : (Array.isArray(parsed.models) ? parsed.models : []));
    const out = [];
    const seen = new Set();

    for (const r of rows) {
      const id = typeof r === "string" ? r : String(r.id || r.name || "").replace(/^models\//, "").trim();
      if (!id || seen.has(id)) continue;

      if (providerId === "openrouter") {
        const isFree = id === "openrouter/free" || id.endsWith(":free");
        if (!isFree || NON_CHAT_RE.test(id)) continue;
      } else if (providerId === "kilo") {
        const isFree =
          id === "kilo-auto/free" ||
          id === "openrouter/free" ||
          id.endsWith(":free") ||
          id.endsWith("-free") ||
          Boolean(r.isFree) ||
          (r.pricing && String(r.pricing.prompt) === "0" && String(r.pricing.completion) === "0");
        if (!isFree || NON_CHAT_RE.test(id)) continue;
      } else if (providerId === "ovh") {
        if (NON_CHAT_RE.test(id)) continue;
      } else if (providerId === "llm7") {
        if (r.model_type && r.model_type !== "chat") continue;
        if (r.tier && r.tier !== "turbo" && r.tier !== "free") continue;
        if (NON_CHAT_RE.test(id)) continue;
      } else if (providerId === "pollinations") {
        if (r.audio || r.paid_only) continue;
        if (NON_CHAT_RE.test(id)) continue;
      } else if (providerId === "groq" || providerId === "nvidia" || providerId === "sambanova") {
        if (NON_CHAT_RE.test(id)) continue;
      } else if (providerId === "gemini") {
        if (!/(?:flash|hydrogen|gemma)/i.test(id) || NON_CHAT_RE.test(id)) continue;
      }

      seen.add(id);
      const nice = (r && typeof r === "object" && (r.display_name || r.description) && r.name && r.name !== id)
        ? `${r.name} (${id})`
        : id;
      out.push({ id, label: nice.length > 62 ? id : nice });
      if (out.length >= 45) break;
    }
    return out;
  }

  async function refreshModels(providerId, cfg) {
    const provider = getProvider(providerId);
    const apiKey = getApiKey(provider.id);
    const url = resolveModelsEndpoint(provider, apiKey, cfg || loadConfig());
    const headers = { Accept: "application/json" };
    if (provider.authMode === "bearer" && apiKey) headers.Authorization = `Bearer ${apiKey}`;
    else if (provider.authMode === "bearer_unused") headers.Authorization = `Bearer ${apiKey || "unused"}`;
    else if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    try {
      const resp = await doApiFetch(url, { method: "GET", headers }, null, 12000);
      if (!resp.ok) {
        const txt = await resp.text().catch(() => "");
        return { ok: false, error: formatHttpError(provider, resp.status, txt) };
      }
      const txt = await resp.text();
      const models = parseCatalogResponse(provider.id, txt);
      if (!models.length) {
        return { ok: false, error: "Подходящих бесплатных чат-моделей в ответе не найдено (оставлен встроенный список)." };
      }
      saveLiveModels(provider.id, models);
      return { ok: true, count: models.length, models };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err || "Не удалось загрузить каталог моделей.") };
    }
  }

  function buildChatMessages(chatMessages, currentUserText, cfg) {
    const out = [];
    const noSys = Boolean(cfg && cfg.noSystemPrompt);
    // Respect empty systemPrompt strictly — NEVER force DEFAULT_SYSTEM_PROMPT back in!
    const sys = noSys ? "" : String((cfg && cfg.systemPrompt != null) ? cfg.systemPrompt : "").trim();
    if (sys) out.push({ role: "system", content: sys });

    const limit = Math.max(0, (cfg && cfg.historyTurns !== undefined) ? cfg.historyTurns : 12);
    if (limit > 0 && Array.isArray(chatMessages)) {
      const recent = chatMessages
        .filter((m) => m && !m.streaming && m.text && (m.role === "user" || m.role === "bot"))
        .slice(-(limit + 1)); // includes just-pushed user msg if present
      // Avoid duplicating currentUserText if caller already pushed it into chat.messages
      for (let i = 0; i < recent.length; i++) {
        const m = recent[i];
        if (i === recent.length - 1 && m.role === "user" && m.text.trim() === currentUserText.trim()) continue;
        out.push({
          role: m.role === "user" ? "user" : "assistant",
          content: String(m.text).slice(0, 6000),
        });
      }
    }
    out.push({ role: "user", content: String(currentUserText) });
    return out;
  }

  root.IllsuionFreeAPI = {
    PROVIDERS,
    DEFAULT_SYSTEM_PROMPT,
    DEFAULT_CFG,
    getProvider,
    loadConfig,
    saveConfig,
    loadApiKeys,
    getApiKey,
    setApiKey,
    getModelsForProvider,
    getSelectedModel,
    resolveChatEndpoint,
    resolveModelsEndpoint,
    buildHeaders,
    splitThinkTags,
    parseCatalogResponse,
    buildChatMessages,
    chatComplete,
    refreshModels,
    validateHttpsUrl,
  };
})(typeof window !== "undefined" ? window : globalThis);
