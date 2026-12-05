/**
 * illsuion gpt — MAX-POWER Unlimited Autonomous Background Learner (v2.4)
 * -----------------------------------------------------------------------
 * Squeezes maximum parallel throughput with ZERO cooldown and UNLIMITED DB size
 * backed by IndexedDB (js/storage_db.js):
 *   • Default wave: 80 topics/wave (up to 200), 32 concurrent HTTPS streams (up to 64)
 *   • Zero cooldown (intervalSec = 0) — launches next wave immediately after 20ms UI yield
 *   • Unlimited memory by default (maxEntries = 0 / maxStorageKB = 0 -> bounded only by disk!)
 *   • Multi-host batch fetchers (20–25 articles per single HTTP call!):
 *       1. User custom queue (interests / HTTPS URLs)
 *       2. Unanswered (low-confidence) questions from user chats
 *       3. Russian Wikipedia DEEP topic-search batches (generator=search, 20 rich articles/req!)
 *       4. Russian Wikipedia featured/mostread daily trending batch
 *       5. Related-article curiosity hops batch (titles=A|B|C…, up to 20/req)
 *       6. Russian Wikipedia random article batches (generator=random, 20/req × parallel)
 *       7. English Wikipedia random batches (independent host, 20/req, optional)
 *       8. Curated 108 practical Russian curriculum topics across 7 categories
 *       9. Live IT packages (60 curated PyPI/npm + parallel npm search batches of 25!)
 *   • Per-host failure isolation: if one host throttles/blocks, all other hosts stay at full speed
 *   • Never evicts manual teachings, /Learn_how entries, or GitHub cloud DB entries
 */
(function (root) {
  "use strict";

  const KEYS = {
    cfgV1: "illsuion_auto_cfg_v1",
    cfgV2: "illsuion_auto_cfg_v2",
    cfg: "illsuion_auto_cfg_v3",
    log: "illsuion_auto_log_v1",
    stats: "illsuion_auto_stats_v1",
    missed: "illsuion_auto_missed_v1",
    tried: "illsuion_auto_tried_v1",
    related: "illsuion_auto_related_v1",
  };

  const MAX_LOG = 160;
  const MAX_MISSED = 200;
  const MAX_RELATED = 300;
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

  // Rich thematic search seeds for RU Wikipedia generator=search (20 dense, interconnected articles each!)
  const WIKI_DEEP_SEEDS = {
    tech: [
      "программирование алгоритм", "операционная система ядро", "база данных транзакция",
      "компьютерная сеть протокол", "криптография шифрование", "микропроцессор архитектура",
      "компилятор язык программирования", "облачные вычисления сервер",
    ],
    ai: [
      "искусственный интеллект нейронная сеть", "машинное обучение градиент",
      "обработка естественного языка", "компьютерное зрение", "теория информации энтропия",
      "робототехника кибернетика",
    ],
    science: [
      "квантовая механика физика", "астрофизика галактика звезда", "молекулярная биология генетика",
      "органическая химия реакция", "математический анализ теория", "термодинамика энергия",
      "теория относительности гравитация", "материаловедение полупроводник",
    ],
    life: [
      "кулинария блюдо рецепт", "архитектура строительство", "инженерия транспорт",
      "музыкальная теория инструмент", "кинематограф фотография", "агрономия растения",
    ],
    health: [
      "нейробиология головной мозг", "физиология человека орган", "иммунология медицина",
      "биохимия витамин гормон", "генетика клетка ДНК", "психология память сон",
    ],
    history: [
      "древняя цивилизация империя", "средневековье история Европа", "великие географические открытия",
      "научная революция изобретение", "история философии", "география океан климат",
    ],
    finance: [
      "макроэкономика рынок банк", "теория игр стратегия", "логика когнитивное искажение",
      "статистика вероятность", "инвестиции актив капитал", "управление проектами система",
    ],
  };

  const CURRICULUM = {
    tech: [
      "что такое Docker и контейнеризация", "что такое Kubernetes", "как работает Git rebase и merge",
      "как настроить SSH ключ для Git", "что такое REST API", "что такое GraphQL",
      "как работает протокол WebSocket", "что такое индексы в SQL", "что такое PostgreSQL",
      "что такое Redis", "как работает Nginx", "что такое systemd в Linux", "что такое CI/CD",
      "как работает HTTPS и TLS шифрование", "что такое JWT токен", "как работает OAuth 2.0",
      "что такое WebAssembly", "что такое регулярные выражения", "что такое async await",
      "язык программирования Rust", "язык программирования Go", "язык программирования TypeScript",
    ],
    ai: [
      "архитектура трансформер нейросеть", "механизм внимания в нейросетях", "обратное распространение ошибки",
      "квантование нейросетей", "генерация с дополненной выборкой RAG", "токенизация BPE",
      "оптимизатор Adam градиентный спуск", "диффузионные модели генерации изображений",
      "обучение с подкреплением", "векторные базы данных", "переобучение нейросети",
      "свёрточные нейронные сети CNN", "большие языковые модели LLM", "метод дообучения LoRA",
    ],
    science: [
      "чёрная дыра астрономия", "тёмная материя", "квантовая запутанность", "термоядерный синтез",
      "космический телескоп Джеймс Уэбб", "теория струн", "нейтронная звезда",
      "CRISPR редактирование генома", "эффект Доплера", "сверхпроводимость", "графен свойства",
      "фотосинтез", "экзопланеты", "Большой адронный коллайдер", "гравитационные волны", "антиматерия",
    ],
    life: [
      "как сварить борщ", "как приготовить плов", "как варить кофе в турке",
      "как приготовить пасту карбонара", "как продлить срок службы аккумулятора смартфона",
      "как настроить Wi-Fi роутер", "как вывести жирные пятна с одежды", "первая помощь при ожогах",
      "как приготовить сырники", "как приготовить омлет", "как правильно бегать для начинающих",
      "как заваривать зелёный чай", "как ухаживать за комнатными растениями", "как собрать домашнюю аптечку",
    ],
    health: [
      "циркадные ритмы и сон", "дофамин функции в мозге", "серотонин роль в организме",
      "нейропластичность мозга", "интервальное голодание", "витамин D польза",
      "омега-3 жирные кислоты", "кортизол и стресс", "иммунная система человека",
      "микробиом кишечника", "как кофеин влияет на аденозин", "гигиена зрения при работе за экраном",
      "мелатонин гормон сна", "митохондрии энергия клетки",
    ],
    history: [
      "Древний Рим история", "Великий шёлковый путь", "Эпоха Возрождения", "Промышленная революция",
      "Мачу-Пикчу", "Александрийская библиотека", "викинги история", "Космическая гонка",
      "Марианская впадина", "Большой Барьерный риф", "полярное сияние", "течение Гольфстрим",
      "Древняя Греция", "изобретение книгопечатания Гутенберг",
    ],
    finance: [
      "сложный процент", "инфляция экономика", "диверсификация инвестиций",
      "биржевой инвестиционный фонд ETF", "когнитивные искажения", "эффект Даннинга — Крюгера",
      "метод помидора тайм-менеджмент", "интервальные повторения обучение", "критическое мышление",
      "теория игр", "дилемма заключённого", "бритва Оккама", "эффект Барнума", "закон Парето 80 20",
    ],
  };

  const PACKAGE_TOPICS = [
    "pypi fastapi", "pypi pydantic", "pypi httpx", "pypi pytest", "pypi sqlalchemy",
    "pypi numpy", "pypi pandas", "pypi scikit-learn", "pypi pillow", "pypi rich",
    "pypi celery", "pypi requests", "pypi flask", "pypi django", "pypi uvicorn",
    "pypi aiohttp", "pypi typer", "pypi click", "pypi ruff", "pypi mypy",
    "pypi polars", "pypi scipy", "pypi matplotlib", "pypi sympy", "pypi redis",
    "pypi alembic", "pypi boto3", "pypi cryptography", "pypi beautifulsoup4", "pypi loguru",
    "npm react", "npm vite", "npm typescript", "npm tailwindcss", "npm next",
    "npm express", "npm zod", "npm axios", "npm prisma", "npm eslint",
    "npm playwright", "npm three", "npm svelte", "npm vue", "npm lodash",
    "npm fastify", "npm hono", "npm vitest", "npm esbuild", "npm rollup",
    "npm drizzle-orm", "npm socket.io", "npm dayjs", "npm chart.js", "npm marked",
    "npm cheerio", "npm sharp", "npm prettier", "npm zustand", "npm rxjs",
  ];

  const NPM_DISCOVERY_SEEDS = [
    "ai", "llm", "machine-learning", "neural", "vector", "database", "sql", "orm",
    "http", "server", "framework", "cli", "terminal", "crypto", "auth", "jwt",
    "parser", "ast", "markdown", "testing", "benchmark", "graphics", "webgl", "3d",
    "audio", "video", "image", "game", "physics", "math", "algorithm", "graph",
    "security", "websocket", "webrtc", "graphql", "grpc", "cache", "queue", "stream",
    "validation", "schema", "logging", "metrics", "date", "state", "router", "compiler",
    "bundler", "wasm", "canvas", "svg", "pdf", "excel", "compression", "regex",
  ];

  const DEFAULT_CFG = {
    enabled: true,
    intervalSec: 0,       // 0 = БЕЗ КД (непрерывный турбо-поток волн!)
    batchSize: 80,        // 80 тем за одну волну (до 200!)
    concurrency: 32,      // 32 одновременных HTTPS-потока (до 64!)
    adamSteps: 16,        // 16 быстрых шагов Adam на ℝ⁹⁶ (высокий recall + макс. скорость)
    maxEntries: 0,        // 0 = ∞ БЕЗ ЛИМИТА!
    maxStorageKB: 0,      // 0 = ∞ БЕЗ ЛИМИТА (IndexedDB на всём диске телефона!)
    stopAtCap: false,
    useMissed: true,
    useWikiSearch: true,  // Глубокие тематические пачки Википедии (20/запрос)
    useCurriculum: true,
    useWikiTrending: true,
    useWikiRandom: true,
    useEnWiki: false,     // Опц. английская Википедия (можно включить для ×2 потока!)
    usePackages: true,
    showToasts: false,
    keepAwake: false,
    categories: Object.keys(CATEGORY_META),
    customQueue: [],
  };

  const BAD_TITLE_RE = /^(?:\d{1,2}\s+(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)|\d{3,4}(?:\s+год.*)?|список\s+|категория:|википедия:|шаблон:|файл:|портал:|проект:|обсуждение:|list\s+of\s+|category:|wikipedia:|template:|file:|portal:)/i;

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
    const raw = `${title} ${title} ${desc || ""} ${(body || "").slice(0, 750)}`
      .toLowerCase()
      .replace(/ё/g, "е")
      .match(/[a-zа-я0-9_+#-]{3,}/g) || [];
    const freq = new Map();
    for (let i = 0; i < raw.length; i++) {
      const w = raw[i];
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
    const qs = [`что такое ${low}`, low, `расскажи про ${low}`, `объясни ${low}`];
    if (title !== clean) qs.push(title.toLowerCase());
    if (desc && desc.length >= 6 && desc.length <= 60 && !desc.toLowerCase().includes(low)) {
      qs.push(`${low} ${desc.toLowerCase()}`);
    }
    return Array.from(new Set(qs.filter((s) => s.length >= 2))).slice(0, 5);
  }

  function formatWikiSummaryAsDraft(obj, bytes, kindLabel, stopwords, lang) {
    if (!obj || typeof obj !== "object") return null;
    if (obj.type === "disambiguation" || obj.type === "no-extract") return null;
    const title = String(obj.title || obj.normalizedtitle || "").trim();
    const extract = String(obj.extract || "").trim();
    const desc = String(obj.description || "").trim();
    if (!title || extract.length < 140) return null;
    if (BAD_TITLE_RE.test(title)) return null;
    if (/может означать|многозначн|значения:|may refer to:/i.test(extract.slice(0, 160))) return null;

    const host = lang === "en" ? "en.wikipedia.org" : "ru.wikipedia.org";
    const pageUrl =
      obj.fullurl ||
      (obj.content_urls && obj.content_urls.desktop && obj.content_urls.desktop.page) ||
      (obj.content_urls && obj.content_urls.mobile && obj.content_urls.mobile.page) ||
      `https://${host}/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;

    if (!/^https:\/\//i.test(pageUrl)) return null;

    const clipped = extract.length > 1300 ? extract.slice(0, 1295).replace(/\s+\S*$/, "") + "…" : extract;
    const header = desc ? `**${title}** — *${desc}*.\n\n` : `**${title}**\n\n`;
    const srcName = lang === "en" ? "Wikipedia EN" : "Википедия";
    const answer = `${header}${clipped}\n\n*Источник: [${srcName} · ${title}](${pageUrl})*`;
    const followup = extract.length > 1320
      ? `Продолжение статьи **${title}**:\n\n${extract.slice(1260, 2800)}\n\n*Полная статья: [${pageUrl}](${pageUrl})*`
      : "";

    return {
      title,
      wikiKey: lang === "en" ? "" : ((obj.titles && obj.titles.canonical) || title.replace(/ /g, "_")),
      questions: buildWikiQuestions(title, desc),
      keywords: extractKeywords(title, desc, extract, stopwords),
      answer,
      followup,
      sources: [{ title, url: pageUrl, host, provider: kindLabel || srcName }],
      providersUsed: [kindLabel || srcName],
      bytesRead: bytes || extract.length,
    };
  }

  function formatNpmSearchPkgAsDraft(pkg, stopwords) {
    if (!pkg || !pkg.name) return null;
    const name = String(pkg.name).trim();
    const desc = String(pkg.description || "").trim();
    if (!name || desc.length < 16) return null;
    const ver = String(pkg.version || "").trim();
    const pageUrl = (pkg.links && (pkg.links.npm || pkg.links.homepage || pkg.links.repository)) ||
      `https://www.npmjs.com/package/${encodeURIComponent(name)}`;
    if (!/^https:\/\//i.test(pageUrl)) return null;
    const kws = Array.isArray(pkg.keywords) ? pkg.keywords.slice(0, 8).map(String) : [];
    const low = name.toLowerCase();
    const answer =
      `**${name}**${ver ? ` (\`v${ver}\`)` : ""} — библиотека JavaScript / Node.js.\n\n` +
      `${desc}\n\n` +
      `Установка: \`npm install ${name}\`` +
      (kws.length ? `\n\nТеги: ${kws.map((k) => `\`${k}\``).join(", ")}` : "") +
      `\n\n*Источник: [npm · ${name}](${pageUrl})*`;
    return {
      title: `npm ${name}`,
      questions: [`npm ${low}`, `что такое ${low}`, low, `пакет ${low}`],
      keywords: extractKeywords(name, desc, kws.join(" "), stopwords),
      answer,
      followup: "",
      sources: [{ title: name, url: pageUrl, host: "www.npmjs.com", provider: "npm" }],
      providersUsed: ["npm · batch"],
      bytesRead: answer.length,
    };
  }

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
            try { await worker(items[idx], idx); } catch (_) {}
          }
        })()
      );
    }
    await Promise.all(runners);
  }

  function loadMigratedConfig() {
    const v3 = lsGet(KEYS.cfg, null);
    if (v3 && typeof v3 === "object") return Object.assign({}, DEFAULT_CFG, v3);
    const prev = lsGet(KEYS.cfgV2, null) || lsGet(KEYS.cfgV1, null);
    const merged = Object.assign({}, DEFAULT_CFG);
    if (prev && typeof prev === "object") {
      if (Array.isArray(prev.categories) && prev.categories.length) merged.categories = prev.categories;
      if (Array.isArray(prev.customQueue) && prev.customQueue.length) merged.customQueue = prev.customQueue;
      if (typeof prev.enabled === "boolean") merged.enabled = prev.enabled;
      if (typeof prev.useMissed === "boolean") merged.useMissed = prev.useMissed;
      if (typeof prev.useCurriculum === "boolean") merged.useCurriculum = prev.useCurriculum;
      if (typeof prev.useWikiTrending === "boolean") merged.useWikiTrending = prev.useWikiTrending;
      if (typeof prev.useWikiRandom === "boolean") merged.useWikiRandom = prev.useWikiRandom;
      if (typeof prev.usePackages === "boolean") merged.usePackages = prev.usePackages;
      if (typeof prev.keepAwake === "boolean") merged.keepAwake = prev.keepAwake;
      if (typeof prev.showToasts === "boolean") merged.showToasts = prev.showToasts;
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
    c.batchSize = Math.max(1, Math.min(240, Math.round(Number(c.batchSize) || 80)));
    c.concurrency = Math.max(1, Math.min(64, Math.round(Number(c.concurrency) || 32)));
    c.adamSteps = Math.max(6, Math.min(40, Math.round(Number(c.adamSteps) || 16)));
    // 0 = UNLIMITED!
    const rawMax = Number(c.maxEntries);
    c.maxEntries = Number.isFinite(rawMax) && rawMax > 0 ? Math.max(20, Math.round(rawMax)) : 0;
    const rawKB = Number(c.maxStorageKB);
    c.maxStorageKB = Number.isFinite(rawKB) && rawKB > 0 ? Math.max(1024, Math.round(rawKB)) : 0;
    c.stopAtCap = Boolean(c.stopAtCap && c.maxEntries > 0);
    c.useWikiSearch = c.useWikiSearch !== false;
    c.useEnWiki = Boolean(c.useEnWiki);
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

    // Unlimited triedSet (loaded from IndexedDB if ctx.initialTried passed or synced via setTriedList)
    let triedList = Array.isArray(ctx.initialTried) ? ctx.initialTried.slice() : lsGet(KEYS.tried, []);
    if (!Array.isArray(triedList)) triedList = [];
    let triedSet = new Set(triedList);

    let relatedQueue = lsGet(KEYS.related, []);
    if (!Array.isArray(relatedQueue)) relatedQueue = [];

    let trendingCache = { day: "", items: [], exhausted: false };
    let searchCursor = Math.floor(Math.random() * 40);
    let searchOffset = 0;
    let npmCursor = Math.floor(Math.random() * NPM_DISCOVERY_SEEDS.length);
    let npmPage = 0;

    // Cached approximate DB byte counter (avoids serializing 50MB JSON just to update UI!)
    let cachedDbBytes = 0;
    function recomputeDbBytes() {
      const ckb = ctx.getCustomKB();
      let approx = 0;
      for (let i = 0; i < ckb.length; i++) {
        const e = ckb[i];
        approx += 880 + (e.answer ? e.answer.length * 1.4 : 0) + (e.followup ? e.followup.length * 1.4 : 0);
      }
      cachedDbBytes = Math.round(approx);
      return cachedDbBytes;
    }
    recomputeDbBytes();

    let cycleTimer = null;
    let status = "idle";
    let currentActivity = "";
    let nextRunAt = 0;
    let running = false;
    let activeAbort = null;
    let consecutiveFailWaves = 0;
    let ruWikiFailStreak = 0;
    let enWikiFailStreak = 0;
    let wakeLockSentinel = null;
    let flashTimer = null;
    let flashMessage = "";

    let wave = { id: 0, target: 0, done: 0, learned: 0, failed: 0, inFlight: 0, startedAt: 0, bytes: 0 };
    let recentLearnedTs = [];

    let lastEmitAt = 0;
    let pendingEmitTimer = null;
    const listeners = new Set();

    function emitNow() {
      if (pendingEmitTimer) { clearTimeout(pendingEmitTimer); pendingEmitTimer = null; }
      lastEmitAt = Date.now();
      const snap = getSnapshot();
      listeners.forEach((fn) => { try { fn(snap); } catch (_) {} });
    }
    function emit(force) {
      if (force) { emitNow(); return; }
      const elapsed = Date.now() - lastEmitAt;
      if (elapsed >= EMIT_THROTTLE_MS) emitNow();
      else if (!pendingEmitTimer) pendingEmitTimer = setTimeout(emitNow, EMIT_THROTTLE_MS - elapsed);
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
      if (ctx.saveTriedList) {
        // Unlimited IndexedDB storage!
        ctx.saveTriedList(triedList);
      } else {
        // Fallback cap only when running without IndexedDB
        if (triedList.length > 4000) {
          triedList = triedList.slice(triedList.length - 4000);
          triedSet = new Set(triedList);
        }
        lsSet(KEYS.tried, triedList);
      }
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

    function hydrateTriedList(arr) {
      if (!Array.isArray(arr) || !arr.length) return;
      for (let i = 0; i < arr.length; i++) {
        if (!triedSet.has(arr[i])) {
          triedSet.add(arr[i]);
          triedList.push(arr[i]);
        }
      }
      recomputeDbBytes();
      emit(true);
    }

    function buildKnownSet() {
      const set = new Set();
      const addStr = (s) => { const nk = normKey(s); if (nk) set.add(nk); };
      const ckb = ctx.getCustomKB();
      for (let i = 0; i < ckb.length; i++) {
        addStr(ckb[i].title);
        const qs = ckb[i].questions || [];
        if (qs[0]) addStr(qs[0]);
      }
      const cloudDb = ctx.getCloudDb ? ctx.getCloudDb() : null;
      if (cloudDb && Array.isArray(cloudDb.entries)) {
        for (let i = 0; i < cloudDb.entries.length; i++) addStr(cloudDb.entries[i].title);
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
      if (knownSet) return knownSet.has(nk) || (clean.length >= 4 && knownSet.has(clean));
      return buildKnownSet().has(nk);
    }

    function isTried(key) { return triedSet.has(normKey(key)); }

    function getAutoCount() {
      const ckb = ctx.getCustomKB();
      let n = 0;
      for (let i = 0; i < ckb.length; i++) if (ckb[i].autoLearned) n++;
      return n;
    }

    function recordLearnedTs() {
      const now = Date.now();
      recentLearnedTs.push(now);
      const cutoff = now - 60000;
      while (recentLearnedTs.length > 0 && recentLearnedTs[0] < cutoff) recentLearnedTs.shift();
    }

    function getLiveRatePerMin() {
      const now = Date.now();
      const cutoff = now - 60000;
      while (recentLearnedTs.length > 0 && recentLearnedTs[0] < cutoff) recentLearnedTs.shift();
      if (!recentLearnedTs.length) return 0;
      const spanSec = Math.max(4, (now - recentLearnedTs[0]) / 1000);
      return Math.round((recentLearnedTs.length / spanSec) * 60);
    }

    function canRunNow() {
      if (!cfg.enabled) return { ok: false, reason: "paused" };
      if (!ctx.isInternetEnabled()) return { ok: false, reason: "offline" };
      if (typeof navigator !== "undefined" && navigator.onLine === false) return { ok: false, reason: "offline" };
      if (typeof document !== "undefined" && document.hidden) return { ok: false, reason: "paused" };
      if (ctx.isLocked && ctx.isLocked()) return { ok: false, reason: "paused" };
      if (!wl) return { ok: false, reason: "paused" };
      if (cfg.maxEntries > 0 && cfg.stopAtCap && getAutoCount() >= cfg.maxEntries) return { ok: false, reason: "paused" };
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

    // ---------- Multi-Host Ultra-Fast Batch Fetchers ----------
    async function fetchRandomWikiBatch(limit, abortCtrl, knownSet, lang) {
      const lim = Math.max(5, Math.min(20, limit || 20));
      const host = lang === "en" ? "en.wikipedia.org" : "ru.wikipedia.org";
      const label = lang === "en" ? "Wiki EN · batch" : "Википедия · batch";
      const url =
        `https://${host}/w/api.php?action=query&format=json&origin=*` +
        `&generator=random&grnnamespace=0&grnlimit=${lim}` +
        `&prop=extracts|description|info&exintro=1&explaintext=1&exchars=1400&exlimit=${lim}&inprop=url`;
      const r = await wl.smartFetch(url, { abortCtrl, timeoutMs: 9500, maxBytes: 480 * 1024, accept: "application/json" });
      const data = JSON.parse(r.text);
      const pages = data && data.query && data.query.pages ? Object.values(data.query.pages) : [];
      const perBytes = pages.length ? Math.round((r.bytes || 0) / pages.length) : 0;
      const drafts = [];
      for (const pg of pages) {
        const d = formatWikiSummaryAsDraft(pg, perBytes, label, encoder && encoder.stopwords, lang);
        if (!d || isKnownTopic(d.title, knownSet) || isTried(d.title)) continue;
        drafts.push({ draft: d, bytes: perBytes, kind: lang === "en" ? "wiki_en" : "wiki_random" });
      }
      return { ok: true, items: drafts, bytes: r.bytes || 0 };
    }

    async function fetchDeepWikiSearchBatch(abortCtrl, knownSet) {
      const cats = cfg.categories.filter((c) => Array.isArray(WIKI_DEEP_SEEDS[c]));
      const pool = [];
      for (const c of cats) for (const s of WIKI_DEEP_SEEDS[c]) pool.push(s);
      if (!pool.length) return { ok: true, items: [], bytes: 0 };
      const seed = pool[searchCursor % pool.length];
      const off = (searchOffset % 15) * 20;
      searchCursor++;
      if (searchCursor % pool.length === 0) searchOffset++;

      const url =
        `https://ru.wikipedia.org/w/api.php?action=query&format=json&origin=*` +
        `&generator=search&gsrsearch=${encodeURIComponent(seed)}&gsrnamespace=0&gsrlimit=20&gsroffset=${off}` +
        `&prop=extracts|description|info&exintro=1&explaintext=1&exchars=1400&exlimit=20&inprop=url`;
      const r = await wl.smartFetch(url, { abortCtrl, timeoutMs: 9500, maxBytes: 520 * 1024, accept: "application/json" });
      const data = JSON.parse(r.text);
      const pages = data && data.query && data.query.pages ? Object.values(data.query.pages) : [];
      const perBytes = pages.length ? Math.round((r.bytes || 0) / pages.length) : 0;
      const drafts = [];
      for (const pg of pages) {
        const d = formatWikiSummaryAsDraft(pg, perBytes, "Википедия · глубокий поиск", encoder && encoder.stopwords, "ru");
        if (!d || isKnownTopic(d.title, knownSet) || isTried(d.title)) continue;
        drafts.push({ draft: d, bytes: perBytes, kind: "wiki_search" });
      }
      return { ok: true, items: drafts, bytes: r.bytes || 0 };
    }

    async function fetchTrendingWikiBatch(maxCount, abortCtrl, knownSet) {
      const y = new Date(Date.now() - 24 * 3600 * 1000);
      const dayKey = `${y.getUTCFullYear()}/${String(y.getUTCMonth() + 1).padStart(2, "0")}/${String(y.getUTCDate()).padStart(2, "0")}`;
      let totalBytes = 0;

      if (trendingCache.day !== dayKey || trendingCache.items.length === 0) {
        const r = await wl.smartFetch(`https://ru.wikipedia.org/api/rest_v1/feed/featured/${dayKey}`, {
          abortCtrl, timeoutMs: 9500, maxBytes: 560 * 1024, accept: "application/json",
        });
        totalBytes += r.bytes || 0;
        const feed = JSON.parse(r.text);
        const pool = [];
        if (feed && feed.tfa) pool.push(feed.tfa);
        if (feed && feed.mostread && Array.isArray(feed.mostread.articles)) {
          for (const a of feed.mostread.articles.slice(0, 60)) pool.push(a);
        }
        trendingCache = { day: dayKey, items: pool, exhausted: false };
      }

      const out = [];
      for (const obj of trendingCache.items) {
        if (out.length >= maxCount) break;
        const d = formatWikiSummaryAsDraft(obj, 0, "Википедия · популярное", encoder && encoder.stopwords, "ru");
        if (!d || isKnownTopic(d.title, knownSet) || isTried(d.title)) continue;
        out.push({ draft: d, bytes: d.answer.length, kind: "wiki_trending" });
      }
      if (out.length === 0) trendingCache.exhausted = true;
      return { ok: true, items: out, bytes: totalBytes };
    }

    async function fetchRelatedWikiBatch(titles, abortCtrl, knownSet) {
      if (!titles.length) return { ok: true, items: [], bytes: 0 };
      const clean = titles.slice(0, 20).map((t) => String(t).replace(/ /g, "_")).join("|");
      const url =
        `https://ru.wikipedia.org/w/api.php?action=query&format=json&origin=*` +
        `&titles=${encodeURIComponent(clean)}&redirects=1` +
        `&prop=extracts|description|info&exintro=1&explaintext=1&exchars=1400&exlimit=20&inprop=url`;
      const r = await wl.smartFetch(url, { abortCtrl, timeoutMs: 9000, maxBytes: 500 * 1024, accept: "application/json" });
      const data = JSON.parse(r.text);
      const pages = data && data.query && data.query.pages ? Object.values(data.query.pages) : [];
      const perBytes = pages.length ? Math.round((r.bytes || 0) / pages.length) : 0;
      const out = [];
      for (const pg of pages) {
        if (pg.missing !== undefined) continue;
        const d = formatWikiSummaryAsDraft(pg, perBytes, "Википедия · связь", encoder && encoder.stopwords, "ru");
        if (!d || isKnownTopic(d.title, knownSet) || isTried(d.title)) continue;
        out.push({ draft: d, bytes: perBytes, kind: "wiki_related" });
      }
      return { ok: true, items: out, bytes: r.bytes || 0 };
    }

    async function harvestRelatedWiki(wikiKeys, abortCtrl, knownSet) {
      if (!wikiKeys.length || relatedQueue.length >= MAX_RELATED) return;
      for (const key of wikiKeys.slice(0, 3)) {
        if (abortCtrl && abortCtrl.aborted) return;
        try {
          const r = await wl.smartFetch(`https://ru.wikipedia.org/api/rest_v1/page/related/${encodeURIComponent(key)}`, {
            abortCtrl, timeoutMs: 5000, maxBytes: 120 * 1024, accept: "application/json",
          });
          const pages = (JSON.parse(r.text).pages) || [];
          let added = 0;
          for (const p of pages) {
            const t = String(p.title || "").trim();
            if (!t || BAD_TITLE_RE.test(t) || isKnownTopic(t, knownSet) || isTried(t)) continue;
            if (!relatedQueue.includes(t)) {
              relatedQueue.push(t);
              added++;
              if (added >= 5) break;
            }
          }
        } catch (_) {}
      }
      saveRelated();
    }

    async function fetchNpmDiscoveryBatch(limit, abortCtrl, knownSet) {
      const seed = NPM_DISCOVERY_SEEDS[npmCursor % NPM_DISCOVERY_SEEDS.length];
      const offset = (npmPage % 20) * 25;
      npmCursor++;
      if (npmCursor % NPM_DISCOVERY_SEEDS.length === 0) npmPage++;
      const sz = Math.max(10, Math.min(25, limit || 25));
      const url = `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(seed)}&size=${sz}&from=${offset}`;
      const r = await wl.smartFetch(url, { abortCtrl, timeoutMs: 9000, maxBytes: 360 * 1024, accept: "application/json" });
      const objs = (JSON.parse(r.text).objects) || [];
      const per = Math.round((r.bytes || 0) / Math.max(1, objs.length));
      const out = [];
      for (const o of objs) {
        const d = formatNpmSearchPkgAsDraft(o && o.package, encoder && encoder.stopwords);
        if (!d || isKnownTopic(d.title, knownSet) || isTried(d.title)) continue;
        out.push({ draft: d, bytes: per, kind: "package_batch" });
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
      const out = [];
      for (let i = 0; i < Math.min(count, avail.length); i++) {
        const j = i + Math.floor(Math.random() * (avail.length - i));
        const tmp = avail[i]; avail[i] = avail[j]; avail[j] = tmp;
        claimedSet.add(normKey(avail[i]));
        out.push(avail[i]);
      }
      return out;
    }

    function pickCurriculumTopics(count, knownSet, claimedSet) {
      const cats = cfg.categories.filter((c) => Array.isArray(CURRICULUM[c]));
      const pool = [];
      for (const c of cats) for (const t of CURRICULUM[c]) pool.push(t);
      return pickMultipleUnseen(pool, count, knownSet, claimedSet);
    }

    // ---------- Evict oldest auto-learned ONLY if user explicitly set a cap (> 0) ----------
    function enforceCaps(skipCallback) {
      if (cfg.maxEntries === 0 && cfg.maxStorageKB === 0) return false; // UNLIMITED!
      const ckb = ctx.getCustomKB();
      let changed = false;

      const autoIndicesNewestFirst = () => {
        const out = [];
        for (let i = 0; i < ckb.length; i++) if (ckb[i].autoLearned) out.push(i);
        out.sort((a, b) => (ckb[b].createdAt || 0) - (ckb[a].createdAt || 0));
        return out;
      };

      if (cfg.maxEntries > 0) {
        const autoIdxs = autoIndicesNewestFirst();
        if (autoIdxs.length > cfg.maxEntries) {
          const dropSet = new Set(autoIdxs.slice(cfg.maxEntries));
          for (let i = ckb.length - 1; i >= 0; i--) if (dropSet.has(i)) ckb.splice(i, 1);
          changed = true;
        }
      }

      if (cfg.maxStorageKB > 0) {
        let autoIdxs = autoIndicesNewestFirst();
        while (autoIdxs.length > 5 && recomputeDbBytes() / 1024 > cfg.maxStorageKB) {
          const dropCount = Math.max(1, Math.min(autoIdxs.length - 5, Math.ceil(autoIdxs.length * 0.1)));
          const dropSet = new Set(autoIdxs.slice(autoIdxs.length - dropCount));
          for (let i = ckb.length - 1; i >= 0; i--) if (dropSet.has(i)) ckb.splice(i, 1);
          changed = true;
          autoIdxs = autoIndicesNewestFirst();
        }
      }

      if (changed) {
        recomputeDbBytes();
        if (!skipCallback && ctx.onCustomKBPruned) ctx.onCustomKBPruned(ckb);
      }
      return changed;
    }

    async function persistBatchSafely() {
      enforceCaps(true);
      if (ctx.flushCustomKB) {
        let ok = await Promise.resolve(ctx.flushCustomKB());
        // Only if the actual physical disk / browser quota overflows, gently trim oldest autoLearned
        let guard = 0;
        while (ok === false && guard < 30) {
          guard++;
          const ckb = ctx.getCustomKB();
          const chunk = Math.max(15, Math.ceil(ckb.length * 0.08));
          let dropped = 0;
          for (let i = ckb.length - 1; i >= 0 && dropped < chunk; i--) {
            if (ckb[i].autoLearned) { ckb.splice(i, 1); dropped++; }
          }
          if (!dropped) break;
          recomputeDbBytes();
          ok = await Promise.resolve(ctx.flushCustomKB());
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
      flashTimer = setTimeout(() => { flashMessage = ""; emit(true); }, 3500);
    }

    function updateActivityText() {
      const rate = getLiveRatePerMin();
      const rateTxt = rate > 0 ? ` · ${rate}/мин` : "";
      const fl = wave.inFlight > 0 ? ` · потоков: ${wave.inFlight}` : "";
      currentActivity = `MAX волна #${wave.id}: ${wave.done}/${wave.target} (+${wave.learned}${fl}${rateTxt})`;
    }

    // ---------- Execute ONE MAX-POWER PARALLEL WAVE ----------
    async function runTurboWave(opts) {
      const manual = Boolean(opts && opts.manual);
      const overrideBatch = opts && opts.batchSize ? Math.max(1, Math.min(240, Math.round(opts.batchSize))) : null;
      if (running) return { ok: false, error: "Волна обучения уже идёт…" };

      if (!manual) {
        const chk = canRunNow();
        if (!chk.ok) { status = chk.reason; currentActivity = ""; emit(true); return { ok: false, skipped: true }; }
        if (ctx.isBusy && ctx.isBusy()) { scheduleNext(900); return { ok: false, deferred: true }; }
      } else {
        if (!ctx.isInternetEnabled()) return { ok: false, error: "Включите переключатель «Сеть» вверху экрана." };
        if (!wl) return { ok: false, error: "Модуль веб-обучения недоступен." };
      }

      const targetCount = overrideBatch || cfg.batchSize;
      const concurrency = Math.max(1, Math.min(cfg.concurrency, 64));
      running = true;
      activeAbort = { aborted: false };
      status = "searching";
      stats.totalWaves = (stats.totalWaves || 0) + 1;

      wave = { id: stats.totalWaves, target: targetCount, done: 0, learned: 0, failed: 0, inFlight: 0, startedAt: Date.now(), bytes: 0 };
      currentActivity = `MAX волна #${wave.id}: запуск ${targetCount} тем (${concurrency} потоков)…`;
      emit(true);

      const knownSet = buildKnownSet();
      const claimedSet = new Set();
      const trainedQueue = [];
      let ruWikiOk = 0, ruWikiFail = 0;
      let enWikiOk = 0, enWikiFail = 0;
      let lastLearnedTitle = "", lastLearnedSrc = "";
      const harvestKeys = [];
      let trainedSinceYield = 0;
      let unsavedTrained = 0;
      const learnedTitles = [];

      let commitChain = Promise.resolve();
      const enqueueCommit = (draft, bytes, kind) => {
        commitChain = commitChain.then(async () => {
          if (!draft || !draft.title) return;
          if (activeAbort && activeAbort.aborted) return;
          if (cfg.maxEntries > 0 && cfg.stopAtCap && getAutoCount() >= cfg.maxEntries) return;
          const nk = normKey(draft.title);
          if (knownSet.has(nk)) return;
          knownSet.add(nk);
          if (Array.isArray(draft.questions) && draft.questions[0]) knownSet.add(normKey(draft.questions[0]));
          markTried(draft.title, true);

          status = "training";
          trainedSinceYield++;
          if (trainedSinceYield >= 6) {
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
            steps: cfg.adamSteps || 16,
            skipPersist: true,
          });

          cachedDbBytes += 880 + Math.round((draft.answer ? draft.answer.length * 1.4 : 0) + (draft.followup ? draft.followup.length * 1.4 : 0));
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
          if (draft.wikiKey && harvestKeys.length < 3) harvestKeys.push(draft.wikiKey);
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
          if (unsavedTrained >= 25) {
            unsavedTrained = 0;
            await persistBatchSafely();
            saveStats();
            saveLog();
          }

          updateActivityText();
          emit(false);
        });
        trainedQueue.push(commitChain);
      };

      try {
        const tasks = [];
        let planned = 0;

        // 1. User explicit customQueue
        while (cfg.customQueue.length > 0 && planned < targetCount) {
          const cand = String(cfg.customQueue.shift() || "").trim();
          if (!cand) continue;
          const isUrl = /^https:\/\//i.test(cand);
          if (!isUrl && (isKnownTopic(cand, knownSet) || claimedSet.has(normKey(cand)))) continue;
          claimedSet.add(normKey(cand));
          tasks.push({ type: "research", query: cand, kind: "custom_queue", weight: 1 });
          planned++;
        }
        saveCfg();

        // 2. Unanswered low-confidence chat questions
        if (cfg.useMissed) {
          while (missedQueue.length > 0 && planned < targetCount) {
            const mq = String(missedQueue.shift() || "").trim();
            if (!mq || isKnownTopic(mq, knownSet) || isTried(mq) || claimedSet.has(normKey(mq))) continue;
            claimedSet.add(normKey(mq));
            tasks.push({ type: "research", query: mq, kind: "missed", weight: 1 });
            planned++;
          }
          saveMissed();
        }

        // Periodically retry RU/EN Wiki even after a fail streak (every 6th wave)
        const skipRuWiki = ruWikiFailStreak >= 2 && (stats.totalWaves % 6 !== 0) && cfg.usePackages;
        const skipEnWiki = enWikiFailStreak >= 2 && (stats.totalWaves % 6 !== 0);

        // 3. Russian Wikipedia multi-batch burst!
        if (!skipRuWiki && planned < targetCount) {
          const yNow = new Date(Date.now() - 24 * 3600 * 1000);
          const todayKey = `${yNow.getUTCFullYear()}/${String(yNow.getUTCMonth() + 1).padStart(2, "0")}/${String(yNow.getUTCDate()).padStart(2, "0")}`;
          if (cfg.useWikiTrending && !(trendingCache.day === todayKey && trendingCache.exhausted)) {
            const wantTr = Math.min(16, Math.max(4, Math.floor(targetCount * 0.2)), targetCount - planned);
            tasks.push({ type: "wiki_trending_batch", count: wantTr, weight: wantTr });
            planned += wantTr;
          }
          if (relatedQueue.length > 0 && (cfg.useWikiRandom || cfg.useWikiSearch || cfg.useWikiTrending) && planned < targetCount) {
            const relBatch = [];
            while (relatedQueue.length > 0 && relBatch.length < Math.min(20, targetCount - planned)) {
              const t = relatedQueue.shift();
              if (t && !isKnownTopic(t, knownSet) && !isTried(t) && !claimedSet.has(normKey(t))) {
                claimedSet.add(normKey(t));
                relBatch.push(t);
              }
            }
            saveRelated();
            if (relBatch.length > 0) {
              tasks.push({ type: "wiki_related_batch", titles: relBatch, weight: relBatch.length });
              planned += relBatch.length;
            }
          }
          // Deep thematic RU Wikipedia search batches (20 rich interconnected articles per request!)
          if (cfg.useWikiSearch && planned < targetCount) {
            const searchBatches = Math.max(1, Math.min(4, Math.ceil((targetCount * 0.35) / 18)));
            for (let sb = 0; sb < searchBatches && planned < targetCount; sb++) {
              const w = Math.min(18, targetCount - planned);
              tasks.push({ type: "wiki_search_batch", weight: w });
              planned += w;
            }
          }
          if (cfg.useCurriculum && planned < targetCount) {
            const wantCurr = Math.min(Math.max(4, Math.round(targetCount * 0.12)), targetCount - planned);
            for (const ct of pickCurriculumTopics(wantCurr, knownSet, claimedSet)) {
              tasks.push({ type: "research", query: ct, kind: "curriculum", weight: 1 });
              planned++;
            }
          }
        }

        // 4. Optional English Wikipedia parallel random batches (independent domain!)
        if (cfg.useEnWiki && !skipEnWiki && planned < targetCount) {
          const enBatches = Math.max(1, Math.min(3, Math.ceil((targetCount * 0.22) / 18)));
          for (let eb = 0; eb < enBatches && planned < targetCount; eb++) {
            const w = Math.min(18, targetCount - planned);
            tasks.push({ type: "wiki_en_batch", count: 20, weight: w });
            planned += w;
          }
        }

        // 5. Packages slice (adds real coding/tech knowledge in parallel with Wikipedia!)
        if (cfg.usePackages && planned < targetCount) {
          const wantPkg = skipRuWiki
            ? Math.min(targetCount - planned, 24)
            : Math.min(Math.max(4, Math.round(targetCount * 0.15)), targetCount - planned);
          for (const pt of pickMultipleUnseen(PACKAGE_TOPICS, wantPkg, knownSet, claimedSet)) {
            tasks.push({ type: "research", query: pt, kind: "package", weight: 1 });
            planned++;
          }
        }

        // 6. Fill remaining target with parallel 20-article RU Wiki random batches!
        while (!skipRuWiki && cfg.useWikiRandom && planned < targetCount) {
          const w = Math.min(18, targetCount - planned);
          tasks.push({ type: "wiki_random_batch", count: 20, weight: w });
          planned += w;
        }

        // 7. Fill any remaining target with parallel 25-item npm registry discovery batches!
        while (cfg.usePackages && planned < targetCount) {
          const w = Math.min(25, targetCount - planned);
          tasks.push({ type: "npm_batch", count: 25, weight: w });
          planned += w;
        }

        if (tasks.length === 0) {
          tasks.push({ type: "wiki_random_batch", count: 20, weight: 20 });
        }

        wave.target = Math.max(1, tasks.reduce((s, t) => s + (t.weight || 1), 0));
        stats.totalAttempts = (stats.totalAttempts || 0) + wave.target;
        updateActivityText();
        emit(true);

        // ---- Blast all tasks concurrently across worker pool ----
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
                const r = await wl.researchItem(isUrl ? { query: task.query, url: task.query } : { query: task.query, url: null }, { abortCtrl: activeAbort });
                markTried(task.query, true);
                if (r && r.ok && r.data) {
                  if (task.kind === "curriculum") ruWikiOk++;
                  enqueueCommit(r.data, r.bytesRead || r.data.bytesRead || 0, task.kind);
                } else {
                  wave.failed++;
                  if (task.kind === "curriculum") ruWikiFail++;
                  pushLog({ ok: false, title: task.query, error: (r && r.error) || "Не найдено", bytes: 0 }, true);
                }
              } else if (task.type === "wiki_random_batch") {
                const r = await fetchRandomWikiBatch(task.count, activeAbort, knownSet, "ru");
                ruWikiOk++;
                for (const it of r.items) enqueueCommit(it.draft, it.bytes, it.kind);
              } else if (task.type === "wiki_en_batch") {
                const r = await fetchRandomWikiBatch(task.count, activeAbort, knownSet, "en");
                enWikiOk++;
                for (const it of r.items) enqueueCommit(it.draft, it.bytes, it.kind);
              } else if (task.type === "wiki_search_batch") {
                const r = await fetchDeepWikiSearchBatch(activeAbort, knownSet);
                ruWikiOk++;
                for (const it of r.items) enqueueCommit(it.draft, it.bytes, it.kind);
              } else if (task.type === "wiki_trending_batch") {
                const r = await fetchTrendingWikiBatch(task.count, activeAbort, knownSet);
                ruWikiOk++;
                for (const it of r.items) enqueueCommit(it.draft, it.bytes, it.kind);
              } else if (task.type === "wiki_related_batch") {
                const r = await fetchRelatedWikiBatch(task.titles, activeAbort, knownSet);
                for (const t of task.titles) markTried(t, true);
                ruWikiOk++;
                for (const it of r.items) enqueueCommit(it.draft, it.bytes, it.kind);
              } else if (task.type === "npm_batch") {
                const r = await fetchNpmDiscoveryBatch(task.count, activeAbort, knownSet);
                for (const it of r.items) enqueueCommit(it.draft, it.bytes, it.kind);
              }
              wave.done += task.weight || 1;
            } catch (err) {
              if (err && err.message === "ABORTED") return;
              wave.failed++;
              wave.done += task.weight || 1;
              if (task.type === "wiki_en_batch") enWikiFail++;
              else if (task.type.startsWith("wiki_")) ruWikiFail++;
              pushLog({ ok: false, title: task.query || task.type, error: String((err && err.message) || err || "Ошибка сети"), bytes: 0 }, true);
            } finally {
              wave.inFlight = Math.max(0, wave.inFlight - 1);
              updateActivityText();
              emit(false);
            }
          },
          activeAbort
        );

        await Promise.all(trainedQueue);

        if (ruWikiOk > 0) ruWikiFailStreak = 0;
        else if (ruWikiFail > 0) ruWikiFailStreak++;
        if (enWikiOk > 0) enWikiFailStreak = 0;
        else if (enWikiFail > 0) enWikiFailStreak++;

        // Instant fallback burst via npm batch if RU Wiki was unreachable and wave stayed low
        if (ruWikiOk === 0 && ruWikiFail > 0 && wave.learned < Math.min(20, targetCount / 2) && cfg.usePackages && !activeAbort.aborted) {
          const extraCalls = Math.max(1, Math.min(4, Math.ceil((targetCount - wave.learned) / 25)));
          await runPool(
            Array.from({ length: extraCalls }, () => 25),
            concurrency,
            async (cnt) => {
              if (activeAbort.aborted) return;
              try {
                const r = await fetchNpmDiscoveryBatch(cnt, activeAbort, knownSet);
                for (const it of r.items) enqueueCommit(it.draft, it.bytes, it.kind);
              } catch (_) {}
            },
            activeAbort
          );
          await Promise.all(trainedQueue);
        }

        // Persist entire wave once into unlimited IndexedDB!
        if (wave.learned > 0 || unsavedTrained > 0) {
          await persistBatchSafely();
          if (ctx.onWaveLearned) {
            try { ctx.onWaveLearned(wave.learned); } catch (_) {}
          }
        }
        saveStats();
        saveLog();
        saveTried();

        if (harvestKeys.length && !activeAbort.aborted && ruWikiFailStreak === 0) {
          harvestRelatedWiki(harvestKeys, activeAbort, knownSet).catch(() => {});
        }

        const elapsedSec = Math.max(0.05, (Date.now() - wave.startedAt) / 1000);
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
          setFlash(`⚡ MAX волна #${wave.id}: +${wave.learned} тем за ${elapsedSec.toFixed(1)} с (${speed}/с) · «${lastLearnedTitle}»`);
          if (cfg.showToasts && ctx.showToast) ctx.showToast(`Волна #${wave.id}: +${wave.learned} тем!`);
          emit(true);
          return { ok: true, learned: wave.learned, failed: wave.failed, bytes: wave.bytes, elapsedSec, title: lastLearnedTitle, titles: learnedTitles, source: lastLearnedSrc };
        }

        consecutiveFailWaves++;
        status = "backoff";
        currentActivity = "";
        emit(true);
        return { ok: false, learned: 0, failed: wave.failed, error: "В этой волне не удалось скачать новые темы" };
      } catch (err) {
        if (err && err.message === "ABORTED") {
          await persistBatchSafely();
          saveStats(); saveLog(); saveTried();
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
          if (!chk.ok) { status = chk.reason; nextRunAt = 0; }
          else if (consecutiveFailWaves > 0) {
            const retryMs = Math.min(20000, Math.round(1200 * Math.pow(2.2, Math.min(4, consecutiveFailWaves - 1))));
            scheduleNext(retryMs);
          } else if (cfg.intervalSec === 0) {
            // ZERO COOLDOWN: tiny 25ms frame yield so clicks/typing stay responsive, then blast next wave!
            scheduleNext(25);
          } else {
            scheduleNext(cfg.intervalSec * 1000);
          }
        } else {
          nextRunAt = 0;
        }
        emit(true);
      }
    }

    function runOneCycle(opts) { return runTurboWave(opts); }

    function clearTimer() {
      if (cycleTimer) { clearTimeout(cycleTimer); cycleTimer = null; }
      nextRunAt = 0;
    }

    function scheduleNext(delayMs) {
      clearTimer();
      const chk = canRunNow();
      if (!chk.ok) { status = chk.reason; return; }
      const ms = Math.max(20, Math.round(delayMs));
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
      if (!chk.ok) { status = chk.reason; emit(true); return; }
      consecutiveFailWaves = 0;
      status = "idle";
      syncWakeLock();
      const d = initialDelayMs !== undefined ? initialDelayMs : (cfg.intervalSec === 0 ? 50 : 1500);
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
      else start(50);
      return cfg.enabled;
    }

    function updateConfig(patch) {
      cfg = clampCfg(Object.assign({}, cfg, patch || {}));
      saveCfg();
      enforceCaps();
      syncWakeLock();
      if (cfg.enabled && !running) {
        scheduleNext(cfg.intervalSec === 0 ? 50 : Math.min(cfg.intervalSec * 1000, 2000));
      } else if (!cfg.enabled) {
        clearTimer();
        status = "paused";
      }
      emit(true);
    }

    function addCustomTopics(rawText) {
      const lines = String(rawText || "").split(/\n+/).map((s) => s.trim()).filter((s) => s.length >= 2);
      let added = 0;
      for (const ln of lines) {
        if (!cfg.customQueue.includes(ln)) { cfg.customQueue.push(ln); added++; }
      }
      saveCfg();
      if (added > 0 && cfg.enabled && !running) scheduleNext(50);
      emit(true);
      return added;
    }

    function enqueueMissed(query) {
      const q = String(query || "").trim();
      if (!q || q.length < 4 || q.length > 180 || q.startsWith("/")) return false;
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
      searchOffset = 0;
      saveTried();
      ruWikiFailStreak = 0;
      enWikiFailStreak = 0;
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
        ruWikiFailStreak = 0;
        enWikiFailStreak = 0;
        status = "idle";
      }
      if (!running && !cycleTimer) scheduleNext(cfg.intervalSec === 0 ? 150 : 2000);
      emit(true);
    }

    function getSnapshot() {
      return {
        cfg: Object.assign({}, cfg, { categories: cfg.categories.slice(), customQueue: cfg.customQueue.slice() }),
        status,
        running,
        currentActivity,
        flashMessage,
        nextRunAt,
        wave: Object.assign({}, wave),
        ratePerMin: getLiveRatePerMin(),
        autoCount: getAutoCount(),
        storageBytes: cachedDbBytes,
        storageKB: Math.round(cachedDbBytes / 1024),
        missedCount: missedQueue.length,
        missedQueue: missedQueue.slice(0, 12),
        relatedCount: relatedQueue.length,
        triedCount: triedList.length,
        wikiFailStreak: ruWikiFailStreak,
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

    if (cfg.enabled) {
      const chk = canRunNow();
      if (chk.ok) {
        scheduleNext(cfg.intervalSec === 0 ? 700 : 3000);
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
      WIKI_DEEP_SEEDS,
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
      hydrateTriedList,
      recomputeDbBytes,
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
    WIKI_DEEP_SEEDS,
    DEFAULT_CFG,
    formatWikiSummaryAsDraft,
    formatNpmSearchPkgAsDraft,
    buildWikiQuestions,
    createAutoLearner,
  };
})(typeof window !== "undefined" ? window : globalThis);
