/**
 * illsuion gpt — Autonomous Turbo Background Web Learner (v2.3)
 * -------------------------------------------------------------
 * Continuously discovers, downloads in parallel waves (dozens of concurrent HTTPS
 * requests, zero cooldown by default), summarizes, trains (Adam on ℝ⁹⁶), and saves
 * new knowledge offline while the user sits in the app.
 *
 * Topic sources (dispatched concurrently in every wave):
 *   1. User custom queue (interests / HTTPS URLs added in Auto-Learn settings)
 *   2. Unanswered (low-confidence) questions from user chats
 *   3. Russian Wikipedia featured/mostread feed (batch of unseen trending articles)
 *   4. Related-article curiosity hops (batch w/api.php titles query)
 *   5. Curated 108 practical Russian curriculum topics across 7 categories
 *   6. Infinite Russian Wikipedia random batch (w/api.php generator=random, 20/req + REST fallback)
 *   7. Live IT packages (60 curated PyPI/npm packages + npm registry live search pages)
 *
 * Security & smoothness invariants:
 *   - Reuses IskraWebLearner.smartFetch (HTTPS-only, abortable, size-capped, proxy-aware)
 *   - Plain text / Markdown only (zero raw HTML injection, zero remote JS execution)
 *   - Batched localStorage persistence with automatic QuotaExceededError pruning
 *   - NEVER evicts manual teachings, /Learn_how entries, or GitHub cloud DB entries
 *   - Yields every few Adam steps & throttles UI events so Android WebView stays responsive
 *   - Pauses automatically during Mini-GPT / API streaming, /Learn_how, offline, lock screen, or hidden tab
 *   - Gentle automatic backoff ONLY when an entire wave fails (HTTP 429 / Wi-Fi drop); resets to 0s on first OK
 */
(function (root) {
  "use strict";

  const KEYS = {
    cfgV1: "illsuion_auto_cfg_v1",
    cfg: "illsuion_auto_cfg_v2",
    log: "illsuion_auto_log_v1",
    stats: "illsuion_auto_stats_v1",
    missed: "illsuion_auto_missed_v1",
    tried: "illsuion_auto_tried_v1",
    related: "illsuion_auto_related_v1",
  };

  const MAX_LOG = 120;
  const MAX_TRIED = 2500;
  const MAX_MISSED = 80;
  const MAX_RELATED = 90;
  const EMIT_THROTTLE_MS = 220;

  const CATEGORY_META = {
    tech: "IT и код",
    ai: "ИИ и нейросети",
    science: "Наука и космос",
    life: "Быт и кулинария",
    health: "Здоровье и мозг",
    history: "История и мир",
    finance: "Финансы и мышление",
  };

  const CURRICULUM = {
    tech: [
      "что такое Docker и контейнеризация",
      "что такое Kubernetes",
      "как работает Git rebase и merge",
      "как настроить SSH ключ для Git",
      "что такое REST API",
      "что такое GraphQL",
      "как работает протокол WebSocket",
      "что такое индексы в SQL",
      "что такое PostgreSQL",
      "что такое Redis",
      "как работает Nginx",
      "что такое systemd в Linux",
      "что такое CI/CD",
      "как работает HTTPS и TLS шифрование",
      "что такое JWT токен",
      "как работает OAuth 2.0",
      "что такое WebAssembly",
      "что такое регулярные выражения",
      "что такое async await",
      "язык программирования Rust",
      "язык программирования Go",
      "язык программирования TypeScript",
    ],
    ai: [
      "архитектура трансформер нейросеть",
      "механизм внимания в нейросетях",
      "обратное распространение ошибки",
      "квантование нейросетей",
      "генерация с дополненной выборкой RAG",
      "токенизация BPE",
      "оптимизатор Adam градиентный спуск",
      "диффузионные модели генерации изображений",
      "обучение с подкреплением",
      "векторные базы данных",
      "переобучение нейросети",
      "свёрточные нейронные сети CNN",
      "большие языковые модели LLM",
      "метод дообучения LoRA",
    ],
    science: [
      "чёрная дыра астрономия",
      "тёмная материя",
      "квантовая запутанность",
      "термоядерный синтез",
      "космический телескоп Джеймс Уэбб",
      "теория струн",
      "нейтронная звезда",
      "CRISPR редактирование генома",
      "эффект Доплера",
      "сверхпроводимость",
      "графен свойства",
      "фотосинтез",
      "экзопланеты",
      "Большой адронный коллайдер",
      "гравитационные волны",
      "антиматерия",
    ],
    life: [
      "как сварить борщ",
      "как приготовить плов",
      "как варить кофе в турке",
      "как приготовить пасту карбонара",
      "как продлить срок службы аккумулятора смартфона",
      "как настроить Wi-Fi роутер",
      "как вывести жирные пятна с одежды",
      "первая помощь при ожогах",
      "как приготовить сырники",
      "как приготовить омлет",
      "как правильно бегать для начинающих",
      "как заваривать зелёный чай",
      "как ухаживать за комнатными растениями",
      "как собрать домашнюю аптечку",
    ],
    health: [
      "циркадные ритмы и сон",
      "дофамин функции в мозге",
      "серотонин роль в организме",
      "нейропластичность мозга",
      "интервальное голодание",
      "витамин D польза",
      "омега-3 жирные кислоты",
      "кортизол и стресс",
      "иммунная система человека",
      "микробиом кишечника",
      "как кофеин влияет на аденозин",
      "гигиена зрения при работе за экраном",
      "мелатонин гормон сна",
      "митохондрии энергия клетки",
    ],
    history: [
      "Древний Рим история",
      "Великий шёлковый путь",
      "Эпоха Возрождения",
      "Промышленная революция",
      "Мачу-Пикчу",
      "Александрийская библиотека",
      "викинги история",
      "Космическая гонка",
      "Марианская впадина",
      "Большой Барьерный риф",
      "полярное сияние",
      "течение Гольфстрим",
      "Древняя Греция",
      "изобретение книгопечатания Гутенберг",
    ],
    finance: [
      "сложный процент",
      "инфляция экономика",
      "диверсификация инвестиций",
      "биржевой инвестиционный фонд ETF",
      "когнитивные искажения",
      "эффект Даннинга — Крюгера",
      "метод помидора тайм-менеджмент",
      "интервальные повторения обучение",
      "критическое мышление",
      "теория игр",
      "дилемма заключённого",
      "бритва Оккама",
      "эффект Барнума",
      "закон Парето 80 20",
    ],
  };

  const PACKAGE_TOPICS = [
    // Python / PyPI (30)
    "pypi fastapi", "pypi pydantic", "pypi httpx", "pypi pytest", "pypi sqlalchemy",
    "pypi numpy", "pypi pandas", "pypi scikit-learn", "pypi pillow", "pypi rich",
    "pypi celery", "pypi requests", "pypi flask", "pypi django", "pypi uvicorn",
    "pypi aiohttp", "pypi typer", "pypi click", "pypi ruff", "pypi mypy",
    "pypi polars", "pypi scipy", "pypi matplotlib", "pypi sympy", "pypi redis",
    "pypi alembic", "pypi boto3", "pypi cryptography", "pypi beautifulsoup4", "pypi loguru",
    // JS / TS / npm (30)
    "npm react", "npm vite", "npm typescript", "npm tailwindcss", "npm next",
    "npm express", "npm zod", "npm axios", "npm prisma", "npm eslint",
    "npm playwright", "npm three", "npm svelte", "npm vue", "npm lodash",
    "npm fastify", "npm hono", "npm vitest", "npm esbuild", "npm rollup",
    "npm drizzle-orm", "npm socket.io", "npm dayjs", "npm chart.js", "npm marked",
    "npm cheerio", "npm sharp", "npm prettier", "npm zustand", "npm rxjs",
  ];

  const NPM_DISCOVERY_SEEDS = [
    "ai", "machine-learning", "database", "http", "cli", "crypto", "parser", "markdown",
    "testing", "graphics", "audio", "video", "game", "math", "algorithm", "security",
    "websocket", "graphql", "cache", "queue", "validation", "logging", "date", "state",
    "router", "compiler", "bundler", "wasm", "canvas", "pdf",
  ];

  const DEFAULT_CFG = {
    enabled: true,
    intervalSec: 0,       // 0 = без КД (непрерывный турбо-цикл волн!)
    batchSize: 30,        // Сколько тем запрашивать и обучать за одну волну (10..60)
    concurrency: 16,      // Параллельных HTTPS-запросов одновременно (2..36)
    adamSteps: 22,        // Шагов Adam на ℝ⁹⁶ для каждой авто-темы (быстро и точно)
    maxEntries: 500,      // Лимит авто-тем в памяти (старые FIFO-заменяются; ручные защищены)
    maxStorageKB: 3600,   // Потолок localStorage (безопасно для 5 МБ лимита Android WebView)
    stopAtCap: false,     // false = учиться бесконечно с заменой самых старых авто-тем
    useMissed: true,
    useCurriculum: true,
    useWikiTrending: true,
    useWikiRandom: true,
    usePackages: true,
    showToasts: false,
    keepAwake: false,
    categories: Object.keys(CATEGORY_META),
    customQueue: [],
  };

  const RU_BAD_TITLE_RE = /^(?:\d{1,2}\s+(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)|\d{3,4}(?:\s+год.*)?|список\s+|категория:|википедия:|шаблон:|файл:|портал:|проект:|обсуждение:)/i;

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

  function normKey(s) {
    if (root.IskraNeural && typeof root.IskraNeural.normalizeText === "function") {
      return root.IskraNeural.normalizeText(String(s || ""));
    }
    return String(s || "").toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9]+/g, " ").trim();
  }

  function extractKeywords(title, desc, body, stopwords) {
    const sw = stopwords || new Set();
    const raw = `${title} ${title} ${desc || ""} ${(body || "").slice(0, 700)}`
      .toLowerCase()
      .replace(/ё/g, "е")
      .match(/[a-zа-я0-9_+#-]{3,}/g) || [];
    const freq = new Map();
    for (const w of raw) {
      if (sw.has(w) || /^\d+$/.test(w)) continue;
      freq.set(w, (freq.get(w) || 0) + 1);
    }
    return Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 14)
      .map(([w]) => w);
  }

  function buildWikiQuestions(title, desc) {
    const clean = String(title || "").replace(/\s*\([^)]*\)\s*$/, "").trim();
    const low = clean.toLowerCase();
    const qs = [
      `что такое ${low}`,
      low,
      `расскажи про ${low}`,
      `объясни ${low}`,
    ];
    if (title !== clean) qs.push(title.toLowerCase());
    if (desc && desc.length >= 6 && desc.length <= 60 && !desc.toLowerCase().includes(low)) {
      qs.push(`${low} ${desc.toLowerCase()}`);
    }
    return Array.from(new Set(qs.filter((s) => s.length >= 2))).slice(0, 5);
  }

  function formatWikiSummaryAsDraft(obj, bytes, kindLabel, stopwords) {
    if (!obj || typeof obj !== "object") return null;
    if (obj.type === "disambiguation" || obj.type === "no-extract") return null;
    const title = String(obj.title || obj.normalizedtitle || "").trim();
    const extract = String(obj.extract || "").trim();
    const desc = String(obj.description || "").trim();
    if (!title || extract.length < 150) return null;
    if (RU_BAD_TITLE_RE.test(title)) return null;
    if (/может означать|многозначн|значения:/i.test(extract.slice(0, 160))) return null;

    const pageUrl =
      (obj.fullurl) ||
      (obj.content_urls && obj.content_urls.desktop && obj.content_urls.desktop.page) ||
      (obj.content_urls && obj.content_urls.mobile && obj.content_urls.mobile.page) ||
      `https://ru.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;

    if (!/^https:\/\//i.test(pageUrl)) return null;

    const clipped = extract.length > 1050 ? extract.slice(0, 1045).replace(/\s+\S*$/, "") + "…" : extract;
    const header = desc ? `**${title}** — *${desc}*.\n\n` : `**${title}**\n\n`;
    const answer = `${header}${clipped}\n\n*Источник: [Википедия · ${title}](${pageUrl})*`;
    const followup = extract.length > 1100
      ? `Продолжение статьи **${title}**:\n\n${extract.slice(1020, 2200)}\n\n*Полная статья: [${pageUrl}](${pageUrl})*`
      : "";

    return {
      title,
      wikiKey: (obj.titles && obj.titles.canonical) || title.replace(/ /g, "_"),
      questions: buildWikiQuestions(title, desc),
      keywords: extractKeywords(title, desc, extract, stopwords),
      answer,
      followup,
      sources: [{ title, url: pageUrl, host: "ru.wikipedia.org", provider: kindLabel || "Википедия" }],
      providersUsed: [kindLabel || "Википедия"],
      bytesRead: bytes || extract.length,
    };
  }

  function formatNpmSearchPkgAsDraft(pkg, stopwords) {
    if (!pkg || !pkg.name) return null;
    const name = String(pkg.name).trim();
    const desc = String(pkg.description || "").trim();
    if (!name || desc.length < 18) return null;
    const ver = String(pkg.version || "").trim();
    const pageUrl = (pkg.links && (pkg.links.npm || pkg.links.homepage || pkg.links.repository)) ||
      `https://www.npmjs.com/package/${encodeURIComponent(name)}`;
    if (!/^https:\/\//i.test(pageUrl)) return null;
    const kws = Array.isArray(pkg.keywords) ? pkg.keywords.slice(0, 8).map(String) : [];
    const low = name.toLowerCase();
    const answer =
      `**${name}**${ver ? ` (\`v${ver}\`)` : ""} — npm-пакет для JavaScript / Node.js.\n\n` +
      `${desc}\n\n` +
      `Установка: \`npm install ${name}\`` +
      (kws.length ? `\n\nТеги: ${kws.map((k) => `\`${k}\``).join(", ")}` : "") +
      `\n\n*Источник: [npm · ${name}](${pageUrl})*`;
    return {
      title: `npm ${name}`,
      questions: [
        `npm ${low}`,
        `что такое ${low}`,
        low,
        `пакет ${low}`,
      ].slice(0, 4),
      keywords: extractKeywords(name, desc, kws.join(" "), stopwords),
      answer,
      followup: "",
      sources: [{ title: name, url: pageUrl, host: "www.npmjs.com", provider: "npm" }],
      providersUsed: ["npm · batch"],
      bytesRead: answer.length,
    };
  }

  // Concurrent promise pool with clean abort support
  async function runPool(items, concurrency, worker, abortCtrl) {
    const limit = Math.max(1, Math.min(concurrency || 1, items.length || 1));
    let cursor = 0;
    const runners = [];
    for (let w = 0; w < limit; w++) {
      runners.push(
        (async () => {
          while (cursor < items.length) {
            if (abortCtrl && abortCtrl.aborted) return;
            const idx = cursor++;
            try {
              await worker(items[idx], idx);
            } catch (_) {}
          }
        })()
      );
    }
    await Promise.all(runners);
  }

  function loadMigratedConfig() {
    const v2 = lsGet(KEYS.cfg, null);
    if (v2 && typeof v2 === "object") {
      return Object.assign({}, DEFAULT_CFG, v2);
    }
    const v1 = lsGet(KEYS.cfgV1, null);
    const merged = Object.assign({}, DEFAULT_CFG);
    if (v1 && typeof v1 === "object") {
      // Preserve user's curated preferences & custom queue, while upgrading to Turbo no-CD defaults!
      if (Array.isArray(v1.categories) && v1.categories.length) merged.categories = v1.categories;
      if (Array.isArray(v1.customQueue) && v1.customQueue.length) merged.customQueue = v1.customQueue;
      if (typeof v1.enabled === "boolean") merged.enabled = v1.enabled;
      if (typeof v1.useMissed === "boolean") merged.useMissed = v1.useMissed;
      if (typeof v1.useCurriculum === "boolean") merged.useCurriculum = v1.useCurriculum;
      if (typeof v1.useWikiTrending === "boolean") merged.useWikiTrending = v1.useWikiTrending;
      if (typeof v1.useWikiRandom === "boolean") merged.useWikiRandom = v1.useWikiRandom;
      if (typeof v1.usePackages === "boolean") merged.usePackages = v1.usePackages;
      if (typeof v1.keepAwake === "boolean") merged.keepAwake = v1.keepAwake;
      if (typeof v1.showToasts === "boolean") merged.showToasts = v1.showToasts;
    }
    lsSet(KEYS.cfg, merged);
    return merged;
  }

  function clampCfg(c) {
    if (!Array.isArray(c.categories) || c.categories.length === 0) {
      c.categories = Object.keys(CATEGORY_META);
    }
    if (!Array.isArray(c.customQueue)) c.customQueue = [];
    const rawInt = Number(c.intervalSec);
    c.intervalSec = Number.isFinite(rawInt) ? Math.max(0, Math.min(3600, Math.round(rawInt))) : 0;
    c.batchSize = Math.max(1, Math.min(80, Math.round(Number(c.batchSize) || 30)));
    c.concurrency = Math.max(1, Math.min(40, Math.round(Number(c.concurrency) || 16)));
    c.adamSteps = Math.max(8, Math.min(40, Math.round(Number(c.adamSteps) || 22)));
    c.maxEntries = Math.max(20, Math.min(2000, Math.round(Number(c.maxEntries) || 500)));
    c.maxStorageKB = Math.max(800, Math.min(4400, Math.round(Number(c.maxStorageKB) || 3600)));
    c.stopAtCap = Boolean(c.stopAtCap);
    return c;
  }

  function createAutoLearner(ctx) {
    const wl = ctx.webLearner;
    const encoder = ctx.encoder;

    let cfg = clampCfg(loadMigratedConfig());

    let log = lsGet(KEYS.log, []);
    if (!Array.isArray(log)) log = [];
    let stats = Object.assign(
      { totalLearned: 0, totalBytes: 0, totalAttempts: 0, totalWaves: 0, lastLearnedAt: 0, lastTitle: "" },
      lsGet(KEYS.stats, {})
    );
    let missedQueue = lsGet(KEYS.missed, []);
    if (!Array.isArray(missedQueue)) missedQueue = [];
    let triedList = lsGet(KEYS.tried, []);
    if (!Array.isArray(triedList)) triedList = [];
    let triedSet = new Set(triedList);
    let relatedQueue = lsGet(KEYS.related, []);
    if (!Array.isArray(relatedQueue)) relatedQueue = [];

    let trendingCache = { day: "", items: [], exhausted: false };
    let npmCursor = Math.floor(Math.random() * NPM_DISCOVERY_SEEDS.length);
    let npmPage = 0;

    let cycleTimer = null;
    let status = "idle"; // "idle" | "searching" | "training" | "paused" | "offline" | "backoff"
    let currentActivity = "";
    let nextRunAt = 0;
    let running = false;
    let activeAbort = null;
    let consecutiveFailWaves = 0;
    let wikiFailStreak = 0;
    let wakeLockSentinel = null;
    let flashTimer = null;
    let flashMessage = "";

    // Live wave progress & speed tracking
    let wave = {
      id: 0,
      target: 0,
      done: 0,
      learned: 0,
      failed: 0,
      inFlight: 0,
      startedAt: 0,
      bytes: 0,
    };
    let recentLearnedTs = []; // timestamps in ms over last 60s for live topics/min & topics/sec

    let lastEmitAt = 0;
    let pendingEmitTimer = null;
    const listeners = new Set();

    function emitNow() {
      if (pendingEmitTimer) {
        clearTimeout(pendingEmitTimer);
        pendingEmitTimer = null;
      }
      lastEmitAt = Date.now();
      const snap = getSnapshot();
      listeners.forEach((fn) => {
        try { fn(snap); } catch (_) {}
      });
    }

    function emit(force) {
      if (force) {
        emitNow();
        return;
      }
      const elapsed = Date.now() - lastEmitAt;
      if (elapsed >= EMIT_THROTTLE_MS) {
        emitNow();
      } else if (!pendingEmitTimer) {
        pendingEmitTimer = setTimeout(emitNow, EMIT_THROTTLE_MS - elapsed);
      }
    }

    function saveCfg() { lsSet(KEYS.cfg, cfg); }
    function saveLog() {
      if (log.length > MAX_LOG) log = log.slice(0, MAX_LOG);
      lsSet(KEYS.log, log);
    }
    function saveStats() { lsSet(KEYS.stats, stats); }
    function saveMissed() {
      if (missedQueue.length > MAX_MISSED) missedQueue = missedQueue.slice(0, MAX_MISSED);
      lsSet(KEYS.missed, missedQueue);
    }
    function saveTried() {
      if (triedList.length > MAX_TRIED) {
        triedList = triedList.slice(triedList.length - MAX_TRIED);
        triedSet = new Set(triedList);
      }
      lsSet(KEYS.tried, triedList);
    }
    function markTried(key, deferSave) {
      const nk = normKey(key);
      if (!nk || triedSet.has(nk)) return;
      triedSet.add(nk);
      triedList.push(nk);
      if (!deferSave) saveTried();
    }
    function saveRelated() {
      if (relatedQueue.length > MAX_RELATED) relatedQueue = relatedQueue.slice(0, MAX_RELATED);
      lsSet(KEYS.related, relatedQueue);
    }

    // Build fast O(1) known-topics Set for a wave (avoids O(N^2) loops across 500+ KB entries!)
    function buildKnownSet() {
      const set = new Set();
      const addStr = (s) => {
        const nk = normKey(s);
        if (nk) set.add(nk);
      };
      const ckb = ctx.getCustomKB();
      for (let i = 0; i < ckb.length; i++) {
        const e = ckb[i];
        addStr(e.title);
        const qs = e.questions || [];
        for (let j = 0; j < qs.length; j++) addStr(qs[j]);
      }
      const cloudDb = ctx.getCloudDb ? ctx.getCloudDb() : null;
      if (cloudDb && Array.isArray(cloudDb.entries)) {
        for (const e of cloudDb.entries) addStr(e.title);
      }
      if (encoder && Array.isArray(encoder.kb)) {
        for (let i = 0; i < encoder.kb.length; i++) addStr(encoder.kb[i].title);
      }
      return set;
    }

    function isKnownTopic(titleOrQuery, knownSet) {
      const nk = normKey(titleOrQuery);
      if (!nk || nk.length < 2) return true;
      const clean = wl && wl.cleanWikiQuery ? normKey(wl.cleanWikiQuery(titleOrQuery)) : nk;
      if (knownSet) {
        return knownSet.has(nk) || (clean.length >= 4 && knownSet.has(clean));
      }
      return buildKnownSet().has(nk);
    }

    function isTried(key) {
      return triedSet.has(normKey(key));
    }

    function getAutoCount() {
      const ckb = ctx.getCustomKB();
      let n = 0;
      for (let i = 0; i < ckb.length; i++) if (ckb[i].autoLearned) n++;
      return n;
    }

    function getStorageUsageKB() {
      try {
        const raw = localStorage.getItem("iskra_custom_kb_v1") || "";
        return Math.round((raw.length * 2) / 1024);
      } catch (_) {
        return 0;
      }
    }

    function recordLearnedTs() {
      const now = Date.now();
      recentLearnedTs.push(now);
      const cutoff = now - 60000;
      while (recentLearnedTs.length > 0 && recentLearnedTs[0] < cutoff) {
        recentLearnedTs.shift();
      }
    }

    function getLiveRatePerMin() {
      const now = Date.now();
      const cutoff = now - 60000;
      while (recentLearnedTs.length > 0 && recentLearnedTs[0] < cutoff) {
        recentLearnedTs.shift();
      }
      if (recentLearnedTs.length === 0) return 0;
      const spanSec = Math.max(5, (now - recentLearnedTs[0]) / 1000);
      return Math.round((recentLearnedTs.length / spanSec) * 60);
    }

    function canRunNow() {
      if (!cfg.enabled) return { ok: false, reason: "paused" };
      if (!ctx.isInternetEnabled()) return { ok: false, reason: "offline" };
      if (typeof navigator !== "undefined" && navigator.onLine === false) return { ok: false, reason: "offline" };
      if (typeof document !== "undefined" && document.hidden) return { ok: false, reason: "paused" };
      if (ctx.isLocked && ctx.isLocked()) return { ok: false, reason: "paused" };
      if (!wl) return { ok: false, reason: "paused" };
      if (cfg.stopAtCap && getAutoCount() >= cfg.maxEntries) return { ok: false, reason: "paused" };
      return { ok: true };
    }

    async function syncWakeLock() {
      try {
        const want = Boolean(
          cfg.keepAwake && cfg.enabled && ctx.isInternetEnabled() && !(typeof document !== "undefined" && document.hidden)
        );
        if (want && typeof navigator !== "undefined" && navigator.wakeLock && navigator.wakeLock.request) {
          if (!wakeLockSentinel) {
            wakeLockSentinel = await navigator.wakeLock.request("screen");
            wakeLockSentinel.addEventListener("release", () => { wakeLockSentinel = null; });
          }
        } else if (!want && wakeLockSentinel) {
          await wakeLockSentinel.release();
          wakeLockSentinel = null;
        }
      } catch (_) {
        wakeLockSentinel = null;
      }
    }

    // ---------- Fast Batch Discovery Fetchers ----------
    async function fetchRandomWikiBatch(limit, abortCtrl, knownSet) {
      const lim = Math.max(5, Math.min(20, limit || 20));
      const url =
        `https://ru.wikipedia.org/w/api.php?action=query&format=json&origin=*` +
        `&generator=random&grnnamespace=0&grnlimit=${lim}` +
        `&prop=extracts|description|info&exintro=1&explaintext=1&exchars=1200&exlimit=${lim}&inprop=url`;
      try {
        const r = await wl.smartFetch(url, {
          abortCtrl,
          timeoutMs: 9500,
          maxBytes: 420 * 1024,
          accept: "application/json",
        });
        const data = JSON.parse(r.text);
        const pages = data && data.query && data.query.pages ? Object.values(data.query.pages) : [];
        const drafts = [];
        const perBytes = pages.length ? Math.round((r.bytes || 0) / pages.length) : 0;
        for (const pg of pages) {
          const d = formatWikiSummaryAsDraft(pg, perBytes, "Википедия · batch", encoder && encoder.stopwords);
          if (!d) continue;
          if (isKnownTopic(d.title, knownSet) || isTried(d.title)) continue;
          drafts.push({ draft: d, bytes: perBytes, kind: "wiki_random" });
        }
        return { ok: true, items: drafts, bytes: r.bytes || 0 };
      } catch (e) {
        if (e && e.message === "ABORTED") throw e;
        // Graceful fallback to single REST random summary (e.g. if w/api.php blocked)
        const r = await wl.smartFetch("https://ru.wikipedia.org/api/rest_v1/page/random/summary", {
          abortCtrl,
          timeoutMs: 8000,
          maxBytes: 120 * 1024,
          accept: "application/json",
        });
        const obj = JSON.parse(r.text);
        const d = formatWikiSummaryAsDraft(obj, r.bytes || 0, "Википедия · случайная", encoder && encoder.stopwords);
        if (d && !isKnownTopic(d.title, knownSet) && !isTried(d.title)) {
          return { ok: true, items: [{ draft: d, bytes: r.bytes || 0, kind: "wiki_random" }], bytes: r.bytes || 0 };
        }
        return { ok: true, items: [], bytes: r.bytes || 0 };
      }
    }

    async function fetchTrendingWikiBatch(maxCount, abortCtrl, knownSet) {
      const y = new Date(Date.now() - 24 * 3600 * 1000);
      const dayKey = `${y.getUTCFullYear()}/${String(y.getUTCMonth() + 1).padStart(2, "0")}/${String(y.getUTCDate()).padStart(2, "0")}`;
      let totalBytes = 0;

      if (trendingCache.day !== dayKey || trendingCache.items.length === 0) {
        const url = `https://ru.wikipedia.org/api/rest_v1/feed/featured/${dayKey}`;
        const r = await wl.smartFetch(url, {
          abortCtrl,
          timeoutMs: 9500,
          maxBytes: 520 * 1024,
          accept: "application/json",
        });
        totalBytes += r.bytes || 0;
        const feed = JSON.parse(r.text);
        const pool = [];
        if (feed && feed.tfa) pool.push(feed.tfa);
        if (feed && feed.mostread && Array.isArray(feed.mostread.articles)) {
          for (const a of feed.mostread.articles.slice(0, 50)) pool.push(a);
        }
        trendingCache = { day: dayKey, items: pool, exhausted: false };
      }

      const out = [];
      for (const obj of trendingCache.items) {
        if (out.length >= maxCount) break;
        const d = formatWikiSummaryAsDraft(obj, 0, "Википедия · популярное", encoder && encoder.stopwords);
        if (!d) continue;
        if (isKnownTopic(d.title, knownSet) || isTried(d.title)) continue;
        out.push({ draft: d, bytes: d.answer.length, kind: "wiki_trending" });
      }
      if (out.length === 0) trendingCache.exhausted = true;
      return { ok: true, items: out, bytes: totalBytes };
    }

    async function fetchRelatedWikiBatch(titles, abortCtrl, knownSet) {
      if (!titles.length) return { ok: true, items: [], bytes: 0 };
      const clean = titles.slice(0, 15).map((t) => String(t).replace(/ /g, "_")).join("|");
      const url =
        `https://ru.wikipedia.org/w/api.php?action=query&format=json&origin=*` +
        `&titles=${encodeURIComponent(clean)}&redirects=1` +
        `&prop=extracts|description|info&exintro=1&explaintext=1&exchars=1200&exlimit=15&inprop=url`;
      try {
        const r = await wl.smartFetch(url, {
          abortCtrl,
          timeoutMs: 9000,
          maxBytes: 420 * 1024,
          accept: "application/json",
        });
        const data = JSON.parse(r.text);
        const pages = data && data.query && data.query.pages ? Object.values(data.query.pages) : [];
        const perBytes = pages.length ? Math.round((r.bytes || 0) / pages.length) : 0;
        const out = [];
        for (const pg of pages) {
          if (pg.missing !== undefined) continue;
          const d = formatWikiSummaryAsDraft(pg, perBytes, "Википедия · связь", encoder && encoder.stopwords);
          if (!d || isKnownTopic(d.title, knownSet) || isTried(d.title)) continue;
          out.push({ draft: d, bytes: perBytes, kind: "wiki_related" });
        }
        return { ok: true, items: out, bytes: r.bytes || 0 };
      } catch (e) {
        if (e && e.message === "ABORTED") throw e;
        // Fallback single REST summary
        const first = titles[0];
        const r = await wl.smartFetch(`https://ru.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(first.replace(/ /g, "_"))}`, {
          abortCtrl,
          timeoutMs: 8000,
          maxBytes: 120 * 1024,
          accept: "application/json",
        });
        const d = formatWikiSummaryAsDraft(JSON.parse(r.text), r.bytes || 0, "Википедия · связь", encoder && encoder.stopwords);
        return { ok: true, items: d ? [{ draft: d, bytes: r.bytes || 0, kind: "wiki_related" }] : [], bytes: r.bytes || 0 };
      }
    }

    async function harvestRelatedWiki(wikiKey, abortCtrl, knownSet) {
      if (!wikiKey || relatedQueue.length >= MAX_RELATED) return;
      try {
        const r = await wl.smartFetch(`https://ru.wikipedia.org/api/rest_v1/page/related/${encodeURIComponent(wikiKey)}`, {
          abortCtrl,
          timeoutMs: 5500,
          maxBytes: 120 * 1024,
          accept: "application/json",
        });
        const data = JSON.parse(r.text);
        const pages = data && Array.isArray(data.pages) ? data.pages : [];
        let added = 0;
        for (const p of pages) {
          const t = String(p.title || "").trim();
          if (!t || RU_BAD_TITLE_RE.test(t) || isKnownTopic(t, knownSet) || isTried(t)) continue;
          if (!relatedQueue.includes(t)) {
            relatedQueue.push(t);
            added++;
            if (added >= 4) break;
          }
        }
        if (added > 0) saveRelated();
      } catch (_) {}
    }

    // Live npm search discovery (20 fresh real JS/TS libraries per single HTTPS call!)
    async function fetchNpmDiscoveryBatch(limit, abortCtrl, knownSet) {
      const seed = NPM_DISCOVERY_SEEDS[npmCursor % NPM_DISCOVERY_SEEDS.length];
      const offset = (npmPage % 8) * 20;
      npmCursor++;
      if (npmCursor % NPM_DISCOVERY_SEEDS.length === 0) npmPage++;
      const url = `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(seed)}&size=${Math.min(25, limit || 20)}&from=${offset}`;
      const r = await wl.smartFetch(url, {
        abortCtrl,
        timeoutMs: 9000,
        maxBytes: 300 * 1024,
        accept: "application/json",
      });
      const data = JSON.parse(r.text);
      const objs = data && Array.isArray(data.objects) ? data.objects : [];
      const out = [];
      for (const o of objs) {
        const d = formatNpmSearchPkgAsDraft(o && o.package, encoder && encoder.stopwords);
        if (!d) continue;
        if (isKnownTopic(d.title, knownSet) || isTried(d.title)) continue;
        out.push({ draft: d, bytes: Math.round((r.bytes || 0) / Math.max(1, objs.length)), kind: "package_batch" });
      }
      return { ok: true, items: out, bytes: r.bytes || 0 };
    }

    function pickMultipleUnseen(arr, count, knownSet, claimedSet) {
      const avail = [];
      for (let i = 0; i < arr.length; i++) {
        const t = arr[i];
        const nk = normKey(t);
        if (claimedSet.has(nk) || isKnownTopic(t, knownSet) || isTried(t)) continue;
        avail.push(t);
      }
      // Partial Fisher-Yates shuffle
      const out = [];
      for (let i = 0; i < Math.min(count, avail.length); i++) {
        const j = i + Math.floor(Math.random() * (avail.length - i));
        const tmp = avail[i];
        avail[i] = avail[j];
        avail[j] = tmp;
        claimedSet.add(normKey(avail[i]));
        out.push(avail[i]);
      }
      return out;
    }

    function pickCurriculumTopics(count, knownSet, claimedSet) {
      const cats = cfg.categories.filter((c) => Array.isArray(CURRICULUM[c]));
      const pool = [];
      for (const c of cats) {
        for (const t of CURRICULUM[c]) pool.push(t);
      }
      return pickMultipleUnseen(pool, count, knownSet, claimedSet);
    }

    // ---------- Evict oldest auto-learned entries ONLY when over cap ----------
    function enforceCaps(skipCallback) {
      const ckb = ctx.getCustomKB();
      let changed = false;

      const autoIndicesNewestFirst = () => {
        const out = [];
        for (let i = 0; i < ckb.length; i++) {
          if (ckb[i].autoLearned) out.push(i);
        }
        out.sort((a, b) => (ckb[b].createdAt || 0) - (ckb[a].createdAt || 0));
        return out;
      };

      let autoIdxs = autoIndicesNewestFirst();
      if (autoIdxs.length > cfg.maxEntries) {
        const dropSet = new Set(autoIdxs.slice(cfg.maxEntries));
        for (let i = ckb.length - 1; i >= 0; i--) {
          if (dropSet.has(i)) ckb.splice(i, 1);
        }
        changed = true;
        autoIdxs = autoIndicesNewestFirst();
      }

      // Check approximate UTF-16 JSON size in KB (drop in small chunks to stay O(1) fast)
      while (autoIdxs.length > 5) {
        const sizeKB = Math.round((JSON.stringify(ckb).length * 2) / 1024);
        if (sizeKB <= cfg.maxStorageKB) break;
        const dropCount = Math.max(1, Math.min(autoIdxs.length - 5, Math.ceil((sizeKB - cfg.maxStorageKB) / 3)));
        const dropSet = new Set(autoIdxs.slice(autoIdxs.length - dropCount));
        for (let i = ckb.length - 1; i >= 0; i--) {
          if (dropSet.has(i)) ckb.splice(i, 1);
        }
        changed = true;
        autoIdxs = autoIndicesNewestFirst();
      }

      if (changed && !skipCallback && ctx.onCustomKBPruned) {
        ctx.onCustomKBPruned(ckb);
      }
      return changed;
    }

    function persistBatchSafely() {
      enforceCaps(true);
      if (ctx.flushCustomKB) {
        let ok = ctx.flushCustomKB();
        // If Android WebView hits QuotaExceededError (~5MB), gently drop oldest autoLearned only!
        let guard = 0;
        while (!ok && guard < 30) {
          guard++;
          const ckb = ctx.getCustomKB();
          const chunk = Math.max(12, Math.ceil(ckb.length * 0.08));
          let dropped = 0;
          for (let i = ckb.length - 1; i >= 0 && dropped < chunk; i--) {
            if (ckb[i].autoLearned) {
              ckb.splice(i, 1);
              dropped++;
            }
          }
          if (!dropped) break;
          ok = ctx.flushCustomKB();
        }
      } else if (ctx.onCustomKBPruned) {
        ctx.onCustomKBPruned(ctx.getCustomKB());
      }
    }

    function pushLog(entry, deferSave) {
      log.unshift(Object.assign({ ts: Date.now() }, entry));
      if (log.length > MAX_LOG) log.length = MAX_LOG;
      if (!deferSave) saveLog();
    }

    function setFlash(msg) {
      flashMessage = msg;
      if (flashTimer) clearTimeout(flashTimer);
      flashTimer = setTimeout(() => {
        flashMessage = "";
        emit(true);
      }, 4000);
    }

    function updateActivityText() {
      const rate = getLiveRatePerMin();
      const rateTxt = rate > 0 ? ` · ${rate} тем/мин` : "";
      const fl = wave.inFlight > 0 ? ` · в сети: ${wave.inFlight}` : "";
      currentActivity = `волна #${wave.id}: ${wave.done}/${wave.target} (выуч. +${wave.learned}${fl}${rateTxt})`;
    }

    // ---------- Execute ONE TURBO PARALLEL WAVE (dozens of concurrent requests, 0 cooldown!) ----------
    async function runTurboWave(opts) {
      const manual = Boolean(opts && opts.manual);
      const overrideBatch = opts && opts.batchSize ? Math.max(1, Math.min(80, Math.round(opts.batchSize))) : null;
      if (running) return { ok: false, error: "Волна обучения уже идёт…" };

      if (!manual) {
        const chk = canRunNow();
        if (!chk.ok) {
          status = chk.reason;
          currentActivity = "";
          emit(true);
          return { ok: false, skipped: true };
        }
        if (ctx.isBusy && ctx.isBusy()) {
          scheduleNext(1500);
          return { ok: false, deferred: true };
        }
      } else {
        if (!ctx.isInternetEnabled()) {
          return { ok: false, error: "Включите переключатель «Сеть» вверху экрана." };
        }
        if (!wl) return { ok: false, error: "Модуль веб-обучения недоступен." };
      }

      const targetCount = overrideBatch || cfg.batchSize;
      const concurrency = Math.max(1, Math.min(cfg.concurrency, 40));
      running = true;
      activeAbort = { aborted: false };
      status = "searching";
      stats.totalWaves = (stats.totalWaves || 0) + 1;

      wave = {
        id: stats.totalWaves,
        target: targetCount,
        done: 0,
        learned: 0,
        failed: 0,
        inFlight: 0,
        startedAt: Date.now(),
        bytes: 0,
      };
      currentActivity = `волна #${wave.id}: запускаю ${targetCount} запросов (${concurrency} паралл.)…`;
      emit(true);

      const knownSet = buildKnownSet();
      const claimedSet = new Set();
      const trainedQueue = [];
      let wikiOkInWave = 0;
      let wikiFailInWave = 0;
      let lastLearnedTitle = "";
      let lastLearnedSrc = "";
      let firstWikiKeyForRelated = "";
      let unsavedTrained = 0;
      let trainedSinceYield = 0;
      const learnedTitles = [];

      // Commit one fetched draft through on-device Adam immediately (serialized, yields for 60fps)
      let commitChain = Promise.resolve();
      const enqueueCommit = (draft, bytes, kind) => {
        commitChain = commitChain.then(async () => {
          if (!draft || !draft.title) return;
          if (activeAbort && activeAbort.aborted) return;
          if (cfg.stopAtCap && getAutoCount() >= cfg.maxEntries) return;
          const nk = normKey(draft.title);
          if (knownSet.has(nk)) return;
          knownSet.add(nk);
          if (Array.isArray(draft.questions)) {
            for (const q of draft.questions) knownSet.add(normKey(q));
          }
          markTried(draft.title, true);

          status = "training";
          trainedSinceYield++;
          if (trainedSinceYield >= 3) {
            trainedSinceYield = 0;
            await new Promise((r) => setTimeout(r, 0));
            if (activeAbort && activeAbort.aborted) return;
          }

          const saved = ctx.saveLearnedEntry({
            title: draft.title,
            questions: draft.questions,
            answer: draft.answer,
            followup: draft.followup || "",
            keywords: draft.keywords || [],
            sources: draft.sources || [],
            learnedFromWeb: true,
            autoLearned: true,
            autoKind: kind || "auto",
            steps: cfg.adamSteps || 22,
            skipPersist: true,
          });

          const lossText = saved && saved.usedNeural && saved.losses && saved.losses.length
            ? `${saved.losses[0]}→${saved.losses[saved.losses.length - 1]}`
            : "индекс";
          const srcLabel = (draft.providersUsed && draft.providersUsed.join(", ")) || "Интернет";
          const b = bytes || draft.bytesRead || 0;

          wave.learned++;
          wave.bytes += b;
          stats.totalLearned = (stats.totalLearned || 0) + 1;
          stats.totalBytes = (stats.totalBytes || 0) + b;
          stats.lastLearnedAt = Date.now();
          stats.lastTitle = draft.title;
          lastLearnedTitle = draft.title;
          lastLearnedSrc = srcLabel;
          learnedTitles.push(draft.title);
          if (!firstWikiKeyForRelated && draft.wikiKey) firstWikiKeyForRelated = draft.wikiKey;
          recordLearnedTs();

          pushLog({
            ok: true,
            title: draft.title,
            query: (draft.questions && draft.questions[0]) || draft.title,
            source: srcLabel,
            bytes: b,
            lossText,
            entryId: saved ? saved.id : "",
            kind: kind || "auto",
          }, true);

          unsavedTrained++;
          if (unsavedTrained >= 10) {
            unsavedTrained = 0;
            persistBatchSafely();
            saveStats();
            saveLog();
            saveTried();
          }

          updateActivityText();
          emit(false);
        });
        trainedQueue.push(commitChain);
      };

      try {
        // ---- Build task list for this wave ----
        const tasks = [];
        let plannedTopics = 0;

        // Priority 1: Explicit user customQueue (take up to targetCount)
        while (cfg.customQueue.length > 0 && plannedTopics < targetCount) {
          const cand = String(cfg.customQueue.shift() || "").trim();
          if (!cand) continue;
          const isUrl = /^https:\/\//i.test(cand);
          if (!isUrl && (isKnownTopic(cand, knownSet) || claimedSet.has(normKey(cand)))) continue;
          claimedSet.add(normKey(cand));
          tasks.push({ type: "research", query: cand, kind: "custom_queue", weight: 1 });
          plannedTopics++;
        }
        saveCfg();

        // Priority 2: Unanswered low-confidence chat questions
        if (cfg.useMissed) {
          while (missedQueue.length > 0 && plannedTopics < targetCount) {
            const mq = String(missedQueue.shift() || "").trim();
            if (!mq || isKnownTopic(mq, knownSet) || isTried(mq) || claimedSet.has(normKey(mq))) continue;
            claimedSet.add(normKey(mq));
            tasks.push({ type: "research", query: mq, kind: "missed", weight: 1 });
            plannedTopics++;
          }
          saveMissed();
        }

        const preferPackagesOnly = wikiFailStreak >= 2 && cfg.usePackages;

        // Priority 3: Wikipedia batch & related & trending (high speed, low server overhead!)
        if (!preferPackagesOnly && plannedTopics < targetCount) {
          const yNow = new Date(Date.now() - 24 * 3600 * 1000);
          const todayKey = `${yNow.getUTCFullYear()}/${String(yNow.getUTCMonth() + 1).padStart(2, "0")}/${String(yNow.getUTCDate()).padStart(2, "0")}`;
          const trendingAvail = cfg.useWikiTrending && !(trendingCache.day === todayKey && trendingCache.exhausted);
          if (trendingAvail) {
            const wantTr = Math.min(8, Math.max(2, Math.floor(targetCount * 0.25)), targetCount - plannedTopics);
            tasks.push({ type: "wiki_trending_batch", count: wantTr, weight: wantTr });
            plannedTopics += wantTr;
          }
          if (relatedQueue.length > 0 && (cfg.useWikiRandom || cfg.useWikiTrending) && plannedTopics < targetCount) {
            const relBatch = [];
            while (relatedQueue.length > 0 && relBatch.length < Math.min(10, targetCount - plannedTopics)) {
              const t = relatedQueue.shift();
              if (t && !isKnownTopic(t, knownSet) && !isTried(t) && !claimedSet.has(normKey(t))) {
                claimedSet.add(normKey(t));
                relBatch.push(t);
              }
            }
            saveRelated();
            if (relBatch.length > 0) {
              tasks.push({ type: "wiki_related_batch", titles: relBatch, weight: relBatch.length });
              plannedTopics += relBatch.length;
            }
          }
          if (cfg.useCurriculum && plannedTopics < targetCount) {
            const wantCurr = Math.min(Math.max(4, Math.round(targetCount * 0.25)), targetCount - plannedTopics);
            const currTopics = pickCurriculumTopics(wantCurr, knownSet, claimedSet);
            for (const ct of currTopics) {
              tasks.push({ type: "research", query: ct, kind: "curriculum", weight: 1 });
              plannedTopics++;
            }
          }
          if (cfg.usePackages && plannedTopics < targetCount) {
            const wantPkg = Math.min(Math.max(4, Math.round(targetCount * 0.2)), targetCount - plannedTopics);
            const pkgs = pickMultipleUnseen(PACKAGE_TOPICS, wantPkg, knownSet, claimedSet);
            for (const pt of pkgs) {
              tasks.push({ type: "research", query: pt, kind: "package", weight: 1 });
              plannedTopics++;
            }
          }
          // Fill remaining slots with parallel 20-article Wikipedia random batch requests!
          while (cfg.useWikiRandom && plannedTopics < targetCount) {
            const chunk = Math.min(20, Math.max(8, targetCount - plannedTopics + 4));
            tasks.push({ type: "wiki_random_batch", count: chunk, weight: Math.min(chunk, targetCount - plannedTopics) });
            plannedTopics += Math.min(chunk, targetCount - plannedTopics);
          }
        }

        // Priority 4: Packages / npm discovery (fills wave when Wikipedia unavailable or disabled)
        if (cfg.usePackages && plannedTopics < targetCount) {
          const pkgs = pickMultipleUnseen(PACKAGE_TOPICS, targetCount - plannedTopics, knownSet, claimedSet);
          for (const pt of pkgs) {
            tasks.push({ type: "research", query: pt, kind: "package", weight: 1 });
            plannedTopics++;
          }
          while (plannedTopics < targetCount) {
            const want = Math.min(20, targetCount - plannedTopics);
            tasks.push({ type: "npm_batch", count: want, weight: want });
            plannedTopics += want;
          }
        }

        // Final fallback if user turned off all toggles except one
        if (tasks.length === 0) {
          tasks.push({ type: "wiki_random_batch", count: Math.min(20, targetCount), weight: Math.min(20, targetCount) });
        }

        wave.target = Math.max(1, tasks.reduce((s, t) => s + (t.weight || 1), 0));
        stats.totalAttempts = (stats.totalAttempts || 0) + wave.target;
        updateActivityText();
        emit(true);

        // ---- Execute ALL tasks concurrently with worker pool ----
        await runPool(
          tasks,
          concurrency,
          async (task) => {
            if (activeAbort.aborted) return;
            wave.inFlight++;
            updateActivityText();
            emit(false);

            try {
              if (task.type === "research") {
                const isUrl = /^https:\/\//i.test(task.query);
                const item = isUrl ? { query: task.query, url: task.query } : { query: task.query, url: null };
                const res = await wl.researchItem(item, { abortCtrl: activeAbort });
                markTried(task.query, true);
                if (res && res.ok && res.data) {
                  if (task.kind === "curriculum") wikiOkInWave++;
                  enqueueCommit(res.data, res.bytesRead || res.data.bytesRead || 0, task.kind);
                } else {
                  wave.failed++;
                  if (task.kind === "curriculum") wikiFailInWave++;
                  pushLog({
                    ok: false,
                    title: task.query,
                    query: task.query,
                    error: (res && res.error) || "Не найдено",
                    bytes: (res && res.bytesRead) || 0,
                  }, true);
                }
                wave.done += task.weight || 1;
              } else if (task.type === "wiki_random_batch") {
                const res = await fetchRandomWikiBatch(task.count, activeAbort, knownSet);
                wikiOkInWave++;
                for (const it of res.items) enqueueCommit(it.draft, it.bytes, it.kind);
                wave.done += task.weight || 1;
              } else if (task.type === "wiki_trending_batch") {
                const res = await fetchTrendingWikiBatch(task.count, activeAbort, knownSet);
                wikiOkInWave++;
                for (const it of res.items) enqueueCommit(it.draft, it.bytes, it.kind);
                wave.done += task.weight || 1;
              } else if (task.type === "wiki_related_batch") {
                const res = await fetchRelatedWikiBatch(task.titles, activeAbort, knownSet);
                for (const t of task.titles) markTried(t, true);
                wikiOkInWave++;
                for (const it of res.items) enqueueCommit(it.draft, it.bytes, it.kind);
                wave.done += task.weight || 1;
              } else if (task.type === "npm_batch") {
                const res = await fetchNpmDiscoveryBatch(task.count, activeAbort, knownSet);
                for (const it of res.items) enqueueCommit(it.draft, it.bytes, it.kind);
                wave.done += task.weight || 1;
              }
            } catch (err) {
              if (err && err.message === "ABORTED") return;
              wave.failed++;
              wave.done += task.weight || 1;
              if (task.type.startsWith("wiki_")) wikiFailInWave++;
              pushLog({
                ok: false,
                title: task.query || task.type,
                error: String((err && err.message) || err || "Ошибка сети"),
                bytes: 0,
              }, true);
            } finally {
              wave.inFlight = Math.max(0, wave.inFlight - 1);
              updateActivityText();
              emit(false);
            }
          },
          activeAbort
        );

        // Wait for all queued Adam prototype updates to finish cleanly
        await Promise.all(trainedQueue);

        // If Wikipedia failed completely in this wave, immediately run a live npm/PyPI fallback burst!
        if (wikiOkInWave === 0 && wikiFailInWave > 0) {
          wikiFailStreak++;
          if (wave.learned === 0 && cfg.usePackages && !activeAbort.aborted) {
            const fbPkgs = pickMultipleUnseen(PACKAGE_TOPICS, Math.min(targetCount, 12), knownSet, claimedSet);
            const fbTasks = fbPkgs.map((q) => ({ type: "research", query: q }));
            if (fbTasks.length < Math.min(targetCount, 20)) fbTasks.push({ type: "npm_batch", count: 20 });
            await runPool(
              fbTasks,
              concurrency,
              async (ft) => {
                if (activeAbort.aborted) return;
                wave.inFlight++;
                try {
                  if (ft.type === "research") {
                    const r = await wl.researchItem({ query: ft.query, url: null }, { abortCtrl: activeAbort });
                    markTried(ft.query, true);
                    if (r && r.ok && r.data) enqueueCommit(r.data, r.bytesRead || 0, "package");
                  } else {
                    const r = await fetchNpmDiscoveryBatch(ft.count, activeAbort, knownSet);
                    for (const it of r.items) enqueueCommit(it.draft, it.bytes, it.kind);
                  }
                } catch (_) {} finally {
                  wave.inFlight = Math.max(0, wave.inFlight - 1);
                }
              },
              activeAbort
            );
            await Promise.all(trainedQueue);
          }
        } else if (wikiOkInWave > 0) {
          wikiFailStreak = 0;
        }

        // Flush entire wave to localStorage ONCE safely
        if (wave.learned > 0 || unsavedTrained > 0) {
          persistBatchSafely();
        }
        saveStats();
        saveLog();
        saveTried();

        // Fire-and-forget related curiosity harvest for next wave
        if (firstWikiKeyForRelated && !activeAbort.aborted && wikiFailStreak === 0) {
          harvestRelatedWiki(firstWikiKeyForRelated, activeAbort, knownSet).catch(() => {});
        }

        const elapsedSec = Math.max(0.1, (Date.now() - wave.startedAt) / 1000);

        if (activeAbort.aborted) {
          status = cfg.enabled ? "idle" : "paused";
          currentActivity = "";
          emit(true);
          return { ok: wave.learned > 0, aborted: true, learned: wave.learned, titles: learnedTitles, elapsedSec };
        }

        if (wave.learned > 0) {
          consecutiveFailWaves = 0;
          status = "idle";
          currentActivity = "";
          const speed = (wave.learned / elapsedSec).toFixed(1);
          setFlash(`⚡ Волна #${wave.id}: +${wave.learned} тем за ${elapsedSec.toFixed(1)} с (${speed}/с) · «${lastLearnedTitle}»`);
          if (cfg.showToasts && ctx.showToast) {
            ctx.showToast(`Волна #${wave.id}: выучено +${wave.learned} тем!`);
          }
          emit(true);
          return {
            ok: true,
            learned: wave.learned,
            failed: wave.failed,
            bytes: wave.bytes,
            elapsedSec,
            title: lastLearnedTitle,
            titles: learnedTitles,
            source: lastLearnedSrc,
          };
        }

        consecutiveFailWaves++;
        status = "backoff";
        currentActivity = "";
        emit(true);
        return { ok: false, learned: 0, failed: wave.failed, error: "В этой волне не удалось скачать новые темы (проверьте сеть)" };
      } catch (err) {
        if (err && err.message === "ABORTED") {
          persistBatchSafely();
          saveStats();
          saveLog();
          saveTried();
          status = cfg.enabled ? "idle" : "paused";
          currentActivity = "";
          emit(true);
          return { ok: wave.learned > 0, aborted: true, learned: wave.learned };
        }
        consecutiveFailWaves++;
        const em = String((err && err.message) || err || "Ошибка сети");
        pushLog({ ok: false, title: `Волна #${wave.id}`, error: em, bytes: 0 });
        status = "backoff";
        currentActivity = "";
        emit(true);
        return { ok: false, error: em };
      } finally {
        running = false;
        wave.inFlight = 0;
        activeAbort = null;
        if (cfg.enabled) {
          const chk = canRunNow();
          if (!chk.ok) {
            status = chk.reason;
            nextRunAt = 0;
          } else if (consecutiveFailWaves > 0) {
            // Gentle retry delay ONLY if entire wave failed (1.5s -> 4s -> 10s -> 25s max)
            const retryMs = Math.min(25000, Math.round(1500 * Math.pow(2.3, Math.min(4, consecutiveFailWaves - 1))));
            scheduleNext(retryMs);
          } else if (cfg.intervalSec === 0) {
            // ZERO COOLDOWN: tiny 80ms frame yield so clicks/typing stay instant, then next wave right away!
            scheduleNext(80);
          } else {
            scheduleNext(cfg.intervalSec * 1000);
          }
        } else {
          nextRunAt = 0;
        }
        emit(true);
      }
    }

    // Backward-compatible alias
    function runOneCycle(opts) {
      return runTurboWave(opts);
    }

    function clearTimer() {
      if (cycleTimer) {
        clearTimeout(cycleTimer);
        cycleTimer = null;
      }
      nextRunAt = 0;
    }

    function scheduleNext(delayMs) {
      clearTimer();
      const chk = canRunNow();
      if (!chk.ok) {
        status = chk.reason;
        return;
      }
      const ms = Math.max(50, Math.round(delayMs));
      nextRunAt = Date.now() + ms;
      cycleTimer = setTimeout(() => {
        cycleTimer = null;
        nextRunAt = 0;
        runTurboWave({ manual: false });
      }, ms);
    }

    function start(initialDelayMs) {
      cfg.enabled = true;
      saveCfg();
      const chk = canRunNow();
      if (!chk.ok) {
        status = chk.reason;
        emit(true);
        return;
      }
      consecutiveFailWaves = 0;
      status = "idle";
      syncWakeLock();
      const d = initialDelayMs !== undefined ? initialDelayMs : (cfg.intervalSec === 0 ? 150 : 2000);
      if (!running) scheduleNext(d);
      emit(true);
    }

    function pause() {
      cfg.enabled = false;
      saveCfg();
      clearTimer();
      if (activeAbort) activeAbort.aborted = true;
      status = "paused";
      currentActivity = "";
      syncWakeLock();
      emit(true);
    }

    function toggle() {
      if (cfg.enabled) pause();
      else start(120);
      return cfg.enabled;
    }

    function updateConfig(patch) {
      cfg = clampCfg(Object.assign({}, cfg, patch || {}));
      saveCfg();
      enforceCaps();
      syncWakeLock();
      if (cfg.enabled && !running) {
        scheduleNext(cfg.intervalSec === 0 ? 120 : Math.min(cfg.intervalSec * 1000, 3000));
      } else if (!cfg.enabled) {
        clearTimer();
        status = "paused";
      }
      emit(true);
    }

    function addCustomTopics(rawText) {
      const lines = String(rawText || "")
        .split(/\n+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 2);
      let added = 0;
      for (const ln of lines) {
        if (!cfg.customQueue.includes(ln)) {
          cfg.customQueue.push(ln);
          added++;
        }
      }
      if (cfg.customQueue.length > 200) cfg.customQueue = cfg.customQueue.slice(0, 200);
      saveCfg();
      if (added > 0 && cfg.enabled && !running) {
        scheduleNext(120);
      }
      emit(true);
      return added;
    }

    function enqueueMissed(query) {
      const q = String(query || "").trim();
      if (!q || q.length < 4 || q.length > 160 || q.startsWith("/")) return false;
      const nk = normKey(q);
      if (!nk || nk.length < 3 || isKnownTopic(q) || isTried(q)) return false;
      if (missedQueue.some((x) => normKey(x) === nk)) return false;
      missedQueue.unshift(q);
      saveMissed();
      emit(false);
      return true;
    }

    function resetTried() {
      triedList = [];
      triedSet = new Set();
      npmPage = 0;
      lsSet(KEYS.tried, triedList);
      wikiFailStreak = 0;
      consecutiveFailWaves = 0;
      emit(true);
    }

    function clearLog() {
      log = [];
      saveLog();
      emit(true);
    }

    function onEnvironmentChange() {
      const chk = canRunNow();
      syncWakeLock();
      if (!chk.ok) {
        clearTimer();
        if (activeAbort && (chk.reason === "offline" || (ctx.isLocked && ctx.isLocked()))) {
          activeAbort.aborted = true;
        }
        if (!running) status = chk.reason;
        emit(true);
        return;
      }
      if (status === "offline" || status === "paused" || status === "backoff") {
        consecutiveFailWaves = 0;
        wikiFailStreak = 0;
        status = "idle";
      }
      if (!running && !cycleTimer) {
        scheduleNext(cfg.intervalSec === 0 ? 300 : 2500);
      }
      emit(true);
    }

    function getSnapshot() {
      return {
        cfg: Object.assign({}, cfg, {
          categories: cfg.categories.slice(),
          customQueue: cfg.customQueue.slice(),
        }),
        status,
        running,
        currentActivity,
        flashMessage,
        nextRunAt,
        wave: Object.assign({}, wave),
        ratePerMin: getLiveRatePerMin(),
        autoCount: getAutoCount(),
        storageKB: getStorageUsageKB(),
        missedCount: missedQueue.length,
        missedQueue: missedQueue.slice(0, 12),
        relatedCount: relatedQueue.length,
        triedCount: triedList.length,
        wikiFailStreak,
        consecutiveErrors: consecutiveFailWaves,
        stats: Object.assign({}, stats),
        log: log.slice(0, 60),
      };
    }

    function subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    }

    if (typeof document !== "undefined" && document.addEventListener) {
      document.addEventListener("visibilitychange", onEnvironmentChange);
    }
    if (typeof window !== "undefined" && window.addEventListener) {
      window.addEventListener("online", onEnvironmentChange);
      window.addEventListener("offline", onEnvironmentChange);
    }

    // Boot quickly (~1.2s so UI paints cleanly first, then launches Turbo waves right away!)
    if (cfg.enabled) {
      const chk = canRunNow();
      if (chk.ok) {
        scheduleNext(cfg.intervalSec === 0 ? 1200 : 4000);
        syncWakeLock();
      } else {
        status = chk.reason;
      }
    } else {
      status = "paused";
    }

    return {
      CATEGORY_META,
      CURRICULUM,
      PACKAGE_TOPICS,
      start,
      pause,
      toggle,
      runTurboWave,
      runOneCycle,
      updateConfig,
      addCustomTopics,
      enqueueMissed,
      resetTried,
      clearLog,
      onEnvironmentChange,
      getSnapshot,
      subscribe,
      enforceCaps,
    };
  }

  root.IllsuionAutoLearner = {
    CATEGORY_META,
    CURRICULUM,
    PACKAGE_TOPICS,
    DEFAULT_CFG,
    formatWikiSummaryAsDraft,
    formatNpmSearchPkgAsDraft,
    buildWikiQuestions,
    createAutoLearner,
  };
})(typeof window !== "undefined" ? window : globalThis);
