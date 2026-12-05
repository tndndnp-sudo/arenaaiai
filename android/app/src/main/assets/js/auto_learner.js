/**
 * illsuion gpt — Autonomous Background Web Learner (v2.1)
 * --------------------------------------------------------
 * Silently discovers, downloads (HTTPS-only), summarizes, trains (28-step Adam on ℝ⁹⁶),
 * and caches new knowledge offline while the user sits in the app.
 *
 * Topic sources (interleaved intelligently):
 *   1. User custom queue (interests / URLs added in the Auto-Learn modal)
 *   2. Unanswered (low-confidence) questions from user chats
 *   3. Russian Wikipedia trending articles of the day (featured/mostread REST feed)
 *   4. Related-article curiosity hops (follows related links of learned topics)
 *   5. Curated 120+ practical Russian curriculum across 7 categories
 *   6. Infinite random Russian Wikipedia articles (filters stubs & disambiguations)
 *   7. Live IT packages (PyPI / npm / GitHub via IskraWebLearner) — also acts as fast fallback
 *
 * Security & resource invariants:
 *   - Reuses IskraWebLearner.smartFetch (HTTPS-only, abortable, size-capped, proxy-aware)
 *   - Stores plain text / Markdown only (zero raw HTML injection, zero remote JS execution)
 *   - Never evicts manual teachings, /Learn_how entries, or GitHub cloud DB entries
 *   - Pauses automatically during Mini-GPT streaming, /Learn_how, offline mode, lock screen, or hidden tab
 */
(function (root) {
  "use strict";

  const KEYS = {
    cfg: "illsuion_auto_cfg_v1",
    log: "illsuion_auto_log_v1",
    stats: "illsuion_auto_stats_v1",
    missed: "illsuion_auto_missed_v1",
    tried: "illsuion_auto_tried_v1",
    related: "illsuion_auto_related_v1",
  };

  const MAX_LOG = 60;
  const MAX_TRIED = 400;
  const MAX_MISSED = 40;
  const MAX_RELATED = 30;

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
    "pypi fastapi",
    "pypi pydantic",
    "pypi httpx",
    "pypi pytest",
    "pypi sqlalchemy",
    "pypi numpy",
    "pypi pandas",
    "pypi scikit-learn",
    "pypi pillow",
    "pypi rich",
    "pypi celery",
    "pypi requests",
    "pypi flask",
    "pypi django",
    "pypi uvicorn",
    "npm react",
    "npm vite",
    "npm typescript",
    "npm tailwindcss",
    "npm next",
    "npm express",
    "npm zod",
    "npm axios",
    "npm prisma",
    "npm eslint",
    "npm playwright",
    "npm three",
    "npm svelte",
    "npm vue",
    "npm lodash",
  ];

  const DEFAULT_CFG = {
    enabled: true,
    intervalSec: 45,
    maxEntries: 120,
    maxStorageKB: 2400,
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

  const RU_BAD_TITLE_RE = /^(?:\d{1,2}\s+(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)|\d{3,4}(?:\s+год.*)?|список\s+|категория:|википедия:|шаблон:|файл:|портал:)/i;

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
    const raw = `${title} ${title} ${desc || ""} ${(body || "").slice(0, 900)}`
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
      .slice(0, 16)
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
    return Array.from(new Set(qs.filter((s) => s.length >= 2))).slice(0, 6);
  }

  function formatWikiSummaryAsDraft(obj, bytes, kindLabel, stopwords) {
    if (!obj || typeof obj !== "object") return null;
    if (obj.type === "disambiguation" || obj.type === "no-extract") return null;
    const title = String(obj.title || obj.normalizedtitle || "").trim();
    const extract = String(obj.extract || "").trim();
    const desc = String(obj.description || "").trim();
    if (!title || extract.length < 180) return null;
    if (RU_BAD_TITLE_RE.test(title)) return null;

    const pageUrl =
      (obj.content_urls && obj.content_urls.desktop && obj.content_urls.desktop.page) ||
      (obj.content_urls && obj.content_urls.mobile && obj.content_urls.mobile.page) ||
      `https://ru.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;

    if (!/^https:\/\//i.test(pageUrl)) return null;

    const host = "ru.wikipedia.org";
    const clipped = extract.length > 1500 ? extract.slice(0, 1495).replace(/\s+\S*$/, "") + "…" : extract;
    const header = desc ? `**${title}** — *${desc}*.\n\n` : `**${title}**\n\n`;
    const answer = `${header}${clipped}\n\n*Источник: [Википедия · ${title}](${pageUrl})*`;
    const followup = extract.length > 1500
      ? `Продолжение статьи **${title}**:\n\n${extract.slice(1450, 3400)}\n\n*Полная статья: [${pageUrl}](${pageUrl})*`
      : "";

    return {
      title,
      wikiKey: (obj.titles && obj.titles.canonical) || title.replace(/ /g, "_"),
      questions: buildWikiQuestions(title, desc),
      keywords: extractKeywords(title, desc, extract, stopwords),
      answer,
      followup,
      sources: [{ title, url: pageUrl, host, provider: kindLabel || "Википедия" }],
      providersUsed: [kindLabel || "Википедия"],
      bytesRead: bytes || extract.length,
    };
  }

  function createAutoLearner(ctx) {
    const wl = ctx.webLearner;
    const encoder = ctx.encoder;

    let cfg = Object.assign({}, DEFAULT_CFG, lsGet(KEYS.cfg, {}));
    if (!Array.isArray(cfg.categories) || cfg.categories.length === 0) {
      cfg.categories = Object.keys(CATEGORY_META);
    }
    if (!Array.isArray(cfg.customQueue)) cfg.customQueue = [];
    cfg.intervalSec = Math.max(10, Math.min(3600, Math.round(Number(cfg.intervalSec) || 45)));
    cfg.maxEntries = Math.max(20, Math.min(1000, Math.round(Number(cfg.maxEntries) || 120)));

    let log = lsGet(KEYS.log, []);
    if (!Array.isArray(log)) log = [];
    let stats = Object.assign(
      { totalLearned: 0, totalBytes: 0, totalAttempts: 0, lastLearnedAt: 0, lastTitle: "" },
      lsGet(KEYS.stats, {})
    );
    let missedQueue = lsGet(KEYS.missed, []);
    if (!Array.isArray(missedQueue)) missedQueue = [];
    let triedList = lsGet(KEYS.tried, []);
    if (!Array.isArray(triedList)) triedList = [];
    let relatedQueue = lsGet(KEYS.related, []);
    if (!Array.isArray(relatedQueue)) relatedQueue = [];

    let trendingCache = { day: "", items: [] };
    let cycleTimer = null;
    let status = "idle"; // "idle" | "searching" | "training" | "paused" | "offline" | "backoff"
    let currentActivity = "";
    let nextRunAt = 0;
    let running = false;
    let activeAbort = null;
    let consecutiveErrors = 0;
    let wikiFailStreak = 0;
    let rrCursor = 0;
    let wakeLockSentinel = null;
    let flashTimer = null;
    let flashMessage = "";

    const listeners = new Set();
    function emit() {
      const snap = getSnapshot();
      listeners.forEach((fn) => {
        try { fn(snap); } catch (_) {}
      });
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
    function markTried(key) {
      const nk = normKey(key);
      if (!nk) return;
      if (!triedList.includes(nk)) {
        triedList.push(nk);
        if (triedList.length > MAX_TRIED) triedList = triedList.slice(triedList.length - MAX_TRIED);
        lsSet(KEYS.tried, triedList);
      }
    }
    function saveRelated() {
      if (relatedQueue.length > MAX_RELATED) relatedQueue = relatedQueue.slice(0, MAX_RELATED);
      lsSet(KEYS.related, relatedQueue);
    }

    function isKnownTopic(titleOrQuery) {
      const nk = normKey(titleOrQuery);
      if (!nk || nk.length < 2) return true;
      const clean = wl && wl.cleanWikiQuery ? normKey(wl.cleanWikiQuery(titleOrQuery)) : nk;

      // Check local custom KB (manual + /Learn_how + auto-learned)
      const ckb = ctx.getCustomKB();
      for (let i = 0; i < ckb.length; i++) {
        const e = ckb[i];
        const et = normKey(e.title || "");
        if (et && (et === nk || et === clean)) return true;
        const qs = e.questions || [];
        for (let j = 0; j < qs.length; j++) {
          const nq = normKey(qs[j]);
          if (nq === nk || nq === clean) return true;
        }
      }

      // Check cloud KB
      const cloudDb = ctx.getCloudDb ? ctx.getCloudDb() : null;
      if (cloudDb && Array.isArray(cloudDb.entries)) {
        for (const e of cloudDb.entries) {
          if (normKey(e.title || "") === nk || normKey(e.title || "") === clean) return true;
        }
      }

      // Check built-in 194 KB titles (avoid duplicating built-in exact titles)
      if (encoder && Array.isArray(encoder.kb)) {
        for (let i = 0; i < encoder.kb.length; i++) {
          const bt = normKey(encoder.kb[i].title || "");
          if (bt && (bt === nk || (clean.length >= 5 && bt === clean))) return true;
        }
      }
      return false;
    }

    function isTried(key) {
      const nk = normKey(key);
      return triedList.includes(nk);
    }

    function getAutoCount() {
      return ctx.getCustomKB().filter((x) => x.autoLearned).length;
    }

    function getStorageUsageKB() {
      try {
        const raw = localStorage.getItem("iskra_custom_kb_v1") || "";
        return Math.round((raw.length * 2) / 1024);
      } catch (_) {
        return 0;
      }
    }

    function canRunNow() {
      if (!cfg.enabled) return { ok: false, reason: "paused" };
      if (!ctx.isInternetEnabled()) return { ok: false, reason: "offline" };
      if (typeof navigator !== "undefined" && navigator.onLine === false) return { ok: false, reason: "offline" };
      if (typeof document !== "undefined" && document.hidden) return { ok: false, reason: "paused" };
      if (ctx.isLocked && ctx.isLocked()) return { ok: false, reason: "paused" };
      if (!wl) return { ok: false, reason: "paused" };
      return { ok: true };
    }

    // ---------- WakeLock helper (optional, graceful fallback) ----------
    async function syncWakeLock() {
      try {
        const want = Boolean(cfg.keepAwake && cfg.enabled && ctx.isInternetEnabled() && !(typeof document !== "undefined" && document.hidden));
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

    // ---------- Discovery fetchers ----------
    async function fetchRandomWiki(abortCtrl) {
      let totalBytes = 0;
      for (let attempt = 0; attempt < 4; attempt++) {
        const r = await wl.smartFetch("https://ru.wikipedia.org/api/rest_v1/page/random/summary", {
          abortCtrl,
          timeoutMs: 9000,
          maxBytes: 120 * 1024,
          accept: "application/json",
        });
        totalBytes += r.bytes || 0;
        const obj = JSON.parse(r.text);
        const draft = formatWikiSummaryAsDraft(obj, totalBytes, "Википедия · случайная", encoder && encoder.stopwords);
        if (!draft) continue;
        if (isKnownTopic(draft.title) || isTried(draft.title)) continue;
        return { ok: true, draft, bytes: totalBytes, kind: "wiki_random" };
      }
      return { ok: false, error: "Пропущены короткие статьи", bytes: totalBytes };
    }

    async function fetchTrendingWiki(abortCtrl) {
      const now = new Date();
      // Yesterday UTC is always guaranteed complete in Wikipedia's featured feed
      const y = new Date(now.getTime() - 24 * 3600 * 1000);
      const yyyy = y.getUTCFullYear();
      const mm = String(y.getUTCMonth() + 1).padStart(2, "0");
      const dd = String(y.getUTCDate()).padStart(2, "0");
      const dayKey = `${yyyy}/${mm}/${dd}`;
      let totalBytes = 0;

      if (trendingCache.day !== dayKey || trendingCache.items.length === 0) {
        const url = `https://ru.wikipedia.org/api/rest_v1/feed/featured/${dayKey}`;
        const r = await wl.smartFetch(url, {
          abortCtrl,
          timeoutMs: 10000,
          maxBytes: 420 * 1024,
          accept: "application/json",
        });
        totalBytes += r.bytes || 0;
        const feed = JSON.parse(r.text);
        const pool = [];
        if (feed && feed.tfa) pool.push(feed.tfa);
        if (feed && feed.mostread && Array.isArray(feed.mostread.articles)) {
          for (const a of feed.mostread.articles.slice(0, 35)) pool.push(a);
        }
        trendingCache = { day: dayKey, items: pool };
      }

      for (const obj of trendingCache.items) {
        const draft = formatWikiSummaryAsDraft(obj, totalBytes, "Википедия · популярное", encoder && encoder.stopwords);
        if (!draft) continue;
        if (isKnownTopic(draft.title) || isTried(draft.title)) continue;
        return { ok: true, draft, bytes: totalBytes, kind: "wiki_trending" };
      }
      return { ok: false, error: "Популярные статьи дня уже изучены", bytes: totalBytes };
    }

    async function fetchWikiByTitle(title, abortCtrl, kindLabel) {
      const url = `https://ru.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(String(title).replace(/ /g, "_"))}`;
      const r = await wl.smartFetch(url, {
        abortCtrl,
        timeoutMs: 9000,
        maxBytes: 120 * 1024,
        accept: "application/json",
      });
      const obj = JSON.parse(r.text);
      const draft = formatWikiSummaryAsDraft(obj, r.bytes || 0, kindLabel || "Википедия · связь", encoder && encoder.stopwords);
      if (!draft) return { ok: false, error: "Короткая статья", bytes: r.bytes || 0 };
      return { ok: true, draft, bytes: r.bytes || 0, kind: "wiki_related" };
    }

    async function harvestRelatedWiki(wikiKey, abortCtrl) {
      if (!wikiKey || relatedQueue.length >= 16) return;
      try {
        const url = `https://ru.wikipedia.org/api/rest_v1/page/related/${encodeURIComponent(wikiKey)}`;
        const r = await wl.smartFetch(url, {
          abortCtrl,
          timeoutMs: 6500,
          maxBytes: 120 * 1024,
          accept: "application/json",
        });
        const data = JSON.parse(r.text);
        const pages = data && Array.isArray(data.pages) ? data.pages : [];
        let added = 0;
        for (const p of pages) {
          const t = String(p.title || "").trim();
          if (!t || RU_BAD_TITLE_RE.test(t) || isKnownTopic(t) || isTried(t)) continue;
          if (!relatedQueue.includes(t)) {
            relatedQueue.push(t);
            added++;
            if (added >= 3) break;
          }
        }
        if (added > 0) saveRelated();
      } catch (_) {}
    }

    function pickUnseenFromList(arr) {
      const avail = arr.filter((t) => !isKnownTopic(t) && !isTried(t));
      if (!avail.length) return null;
      return avail[Math.floor(Math.random() * avail.length)];
    }

    function pickCurriculumTopic() {
      const cats = cfg.categories.filter((c) => Array.isArray(CURRICULUM[c]));
      const pool = [];
      for (const c of cats) {
        for (const t of CURRICULUM[c]) pool.push(t);
      }
      return pickUnseenFromList(pool);
    }

    async function researchViaWebLearner(queryOrUrl, abortCtrl, kind) {
      const isUrl = /^https:\/\//i.test(queryOrUrl.trim());
      const item = isUrl
        ? { query: queryOrUrl.trim(), url: queryOrUrl.trim() }
        : { query: queryOrUrl.trim(), url: null };
      const res = await wl.researchItem(item, {
        abortCtrl,
        onProgress: (txt) => {
          currentActivity = `${item.query.slice(0, 32)} (${txt})`;
          emit();
        },
      });
      if (!res || !res.ok || !res.data) {
        return { ok: false, error: (res && res.error) || "Ничего не найдено", bytes: (res && res.bytesRead) || 0 };
      }
      return { ok: true, draft: res.data, bytes: res.bytesRead || res.data.bytesRead || 0, kind };
    }

    // ---------- Evict oldest auto-learned entries ONLY when over cap ----------
    function enforceCaps() {
      let ckb = ctx.getCustomKB();
      let changed = false;

      const autoIndicesOldestLast = () => {
        const out = [];
        for (let i = 0; i < ckb.length; i++) {
          if (ckb[i].autoLearned) out.push(i);
        }
        // customKB unshifts newest to index 0, so oldest is at the end
        out.sort((a, b) => (ckb[b].createdAt || 0) - (ckb[a].createdAt || 0));
        return out;
      };

      let autoIdxs = autoIndicesOldestLast();
      while (autoIdxs.length > cfg.maxEntries) {
        const dropIdx = autoIdxs.pop();
        ckb.splice(dropIdx, 1);
        changed = true;
        autoIdxs = autoIndicesOldestLast();
      }

      // Check approximate UTF-16 storage size in KB
      while (autoIdxs.length > 5) {
        const sizeKB = Math.round((JSON.stringify(ckb).length * 2) / 1024);
        if (sizeKB <= cfg.maxStorageKB) break;
        const dropIdx = autoIdxs.pop();
        ckb.splice(dropIdx, 1);
        changed = true;
        autoIdxs = autoIndicesOldestLast();
      }

      if (changed && ctx.onCustomKBPruned) {
        ctx.onCustomKBPruned(ckb);
      }
    }

    function pushLog(entry) {
      log.unshift(Object.assign({ ts: Date.now() }, entry));
      saveLog();
    }

    function setFlash(msg) {
      flashMessage = msg;
      if (flashTimer) clearTimeout(flashTimer);
      flashTimer = setTimeout(() => {
        flashMessage = "";
        emit();
      }, 4500);
    }

    // ---------- Execute ONE autonomous learning cycle ----------
    async function runOneCycle(opts) {
      const manual = Boolean(opts && opts.manual);
      if (running) return { ok: false, error: "Уже выполняется поиск…" };

      if (!manual) {
        const chk = canRunNow();
        if (!chk.ok) {
          status = chk.reason;
          currentActivity = "";
          emit();
          return { ok: false, skipped: true };
        }
        if (ctx.isBusy && ctx.isBusy()) {
          scheduleNext(6000);
          return { ok: false, deferred: true };
        }
      } else {
        if (!ctx.isInternetEnabled()) {
          return { ok: false, error: "Включите переключатель «Сеть» вверху экрана." };
        }
        if (!wl) return { ok: false, error: "Модуль веб-обучения недоступен." };
      }

      running = true;
      activeAbort = { aborted: false };
      status = "searching";
      currentActivity = "выбираю тему…";
      stats.totalAttempts = (stats.totalAttempts || 0) + 1;
      saveStats();
      emit();

      let chosenLabel = "";
      let result = null;
      let usedWikiDirect = false;

      try {
        // Priority 1: User's explicit custom queue
        while (cfg.customQueue.length > 0 && !chosenLabel) {
          const cand = String(cfg.customQueue.shift() || "").trim();
          saveCfg();
          if (!cand) continue;
          if (!/^https:\/\//i.test(cand) && isKnownTopic(cand)) continue;
          chosenLabel = cand;
          currentActivity = `изучаю «${cand.slice(0, 36)}»…`;
          emit();
          result = await researchViaWebLearner(cand, activeAbort, "custom_queue");
          markTried(cand);
        }

        // Priority 2: User's unanswered (low-confidence) questions from chat
        if (!chosenLabel && cfg.useMissed && missedQueue.length > 0) {
          while (missedQueue.length > 0 && !chosenLabel) {
            const mq = String(missedQueue.shift() || "").trim();
            saveMissed();
            if (!mq || isKnownTopic(mq) || isTried(mq)) continue;
            chosenLabel = mq;
            currentActivity = `закрываю пробел: «${mq.slice(0, 34)}»…`;
            emit();
            result = await researchViaWebLearner(mq, activeAbort, "missed");
            markTried(mq);
          }
        }

        // Priority 3: Smart weighted rotation across autonomous sources
        if (!chosenLabel) {
          const modes = [];
          const preferPackagesOnly = wikiFailStreak >= 2 && cfg.usePackages;

          if (!preferPackagesOnly) {
            if (cfg.useCurriculum) modes.push("curriculum", "curriculum");
            if (cfg.useWikiTrending) modes.push("trending");
            if (relatedQueue.length > 0 && (cfg.useWikiRandom || cfg.useWikiTrending)) modes.push("related");
            if (cfg.useWikiRandom) modes.push("random", "random");
          }
          if (cfg.usePackages) modes.push("package");
          if (modes.length === 0) modes.push("random", "package");

          const startIdx = rrCursor % modes.length;
          rrCursor++;

          for (let tries = 0; tries < modes.length; tries++) {
            if (activeAbort.aborted) throw new Error("ABORTED");
            const mode = modes[(startIdx + tries) % modes.length];

            if (mode === "related" && relatedQueue.length > 0) {
              const relTitle = relatedQueue.shift();
              saveRelated();
              if (!relTitle || isKnownTopic(relTitle) || isTried(relTitle)) continue;
              chosenLabel = relTitle;
              usedWikiDirect = true;
              currentActivity = `связанная тема: «${relTitle.slice(0, 34)}»…`;
              emit();
              try {
                result = await fetchWikiByTitle(relTitle, activeAbort, "Википедия · связь");
              } catch (e) {
                if (e && e.message === "ABORTED") throw e;
                wikiFailStreak++;
                result = { ok: false, error: e.message || "Ошибка Википедии", bytes: 0 };
              }
              markTried(relTitle);
              if (result.ok) break;
              chosenLabel = "";
            } else if (mode === "trending") {
              chosenLabel = "Популярное в Википедии";
              usedWikiDirect = true;
              currentActivity = "читаю популярное в Википедии…";
              emit();
              try {
                result = await fetchTrendingWiki(activeAbort);
              } catch (e) {
                if (e && e.message === "ABORTED") throw e;
                wikiFailStreak++;
                result = { ok: false, error: e.message || "Ошибка Википедии", bytes: 0 };
              }
              if (result.ok) break;
              chosenLabel = "";
            } else if (mode === "curriculum") {
              const ct = pickCurriculumTopic();
              if (!ct) continue;
              chosenLabel = ct;
              currentActivity = `изучаю «${ct.slice(0, 36)}»…`;
              emit();
              result = await researchViaWebLearner(ct, activeAbort, "curriculum");
              markTried(ct);
              if (result.ok) break;
              // If curriculum failed, likely Wikipedia/DDG unreachable; note streak and try next mode (e.g. package!)
              wikiFailStreak++;
              chosenLabel = "";
            } else if (mode === "random") {
              chosenLabel = "Случайная статья Википедии";
              usedWikiDirect = true;
              currentActivity = "открываю случайную статью…";
              emit();
              try {
                result = await fetchRandomWiki(activeAbort);
              } catch (e) {
                if (e && e.message === "ABORTED") throw e;
                wikiFailStreak++;
                result = { ok: false, error: e.message || "Ошибка Википедии", bytes: 0 };
              }
              if (result.ok) break;
              chosenLabel = "";
            } else if (mode === "package") {
              const pt = pickUnseenFromList(PACKAGE_TOPICS);
              if (!pt) continue;
              chosenLabel = pt;
              currentActivity = `изучаю пакет «${pt}»…`;
              emit();
              result = await researchViaWebLearner(pt, activeAbort, "package");
              markTried(pt);
              if (result.ok) break;
              chosenLabel = "";
            }
          }
        }

        if (activeAbort.aborted) throw new Error("ABORTED");

        if (result && result.ok && result.draft) {
          const d = result.draft;
          if (usedWikiDirect) wikiFailStreak = 0;
          if (result.kind === "curriculum") wikiFailStreak = 0;

          // Yield once so WebView stays completely smooth right before Adam training
          status = "training";
          currentActivity = `дообучаю: «${d.title.slice(0, 34)}»…`;
          emit();
          await new Promise((r) => setTimeout(r, 0));

          if (activeAbort.aborted) throw new Error("ABORTED");

          const saved = ctx.saveLearnedEntry({
            title: d.title,
            questions: d.questions,
            answer: d.answer,
            followup: d.followup || "",
            keywords: d.keywords || [],
            sources: d.sources || [],
            learnedFromWeb: true,
            autoLearned: true,
            autoKind: result.kind || "auto",
            steps: 28,
          });
          markTried(d.title);
          enforceCaps();

          const lossText = saved && saved.usedNeural && saved.losses && saved.losses.length
            ? `${saved.losses[0]}→${saved.losses[saved.losses.length - 1]}`
            : "индекс";
          const srcLabel = (d.providersUsed && d.providersUsed.join(", ")) || "Интернет";
          const bytes = result.bytes || d.bytesRead || 0;

          stats.totalLearned = (stats.totalLearned || 0) + 1;
          stats.totalBytes = (stats.totalBytes || 0) + bytes;
          stats.lastLearnedAt = Date.now();
          stats.lastTitle = d.title;
          saveStats();

          pushLog({
            ok: true,
            title: d.title,
            query: (d.questions && d.questions[0]) || d.title,
            source: srcLabel,
            bytes,
            lossText,
            entryId: saved ? saved.id : "",
            kind: result.kind || "auto",
          });

          // Harvest 2-3 related Wikipedia topics for organic curiosity on future cycles
          if (d.wikiKey && !activeAbort.aborted) {
            harvestRelatedWiki(d.wikiKey, activeAbort).catch(() => {});
          }

          consecutiveErrors = 0;
          status = "idle";
          currentActivity = "";
          setFlash(`✓ Авто-обучение: «${d.title}» (${srcLabel})`);
          if (cfg.showToasts && ctx.showToast) {
            ctx.showToast(`Выучила: ${d.title}`);
          }
          emit();
          return { ok: true, entry: saved, title: d.title, source: srcLabel, bytes, lossText };
        }

        // Cycle yielded no new article (network error or everything filtered)
        consecutiveErrors++;
        const errMsg = (result && result.error) || "Не удалось найти новую тему (проверьте сеть)";
        pushLog({
          ok: false,
          title: chosenLabel || "Поиск темы",
          query: chosenLabel || "",
          source: "",
          bytes: (result && result.bytes) || 0,
          error: errMsg,
        });
        status = consecutiveErrors >= 2 ? "backoff" : "idle";
        currentActivity = "";
        emit();
        return { ok: false, error: errMsg };
      } catch (err) {
        if (err && err.message === "ABORTED") {
          status = cfg.enabled ? "idle" : "paused";
          currentActivity = "";
          emit();
          return { ok: false, aborted: true };
        }
        consecutiveErrors++;
        const em = String((err && err.message) || err || "Ошибка сети");
        pushLog({ ok: false, title: chosenLabel || "Поиск", error: em, bytes: 0 });
        status = "backoff";
        currentActivity = "";
        emit();
        return { ok: false, error: em };
      } finally {
        running = false;
        activeAbort = null;
        if (cfg.enabled) {
          const baseMs = cfg.intervalSec * 1000;
          const delayMs = consecutiveErrors > 0
            ? Math.min(300000, Math.max(baseMs, 25000 * Math.pow(2, Math.min(4, consecutiveErrors - 1))))
            : baseMs;
          scheduleNext(delayMs);
        } else {
          nextRunAt = 0;
        }
        emit();
      }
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
      const ms = Math.max(2500, Math.round(delayMs));
      nextRunAt = Date.now() + ms;
      cycleTimer = setTimeout(() => {
        cycleTimer = null;
        nextRunAt = 0;
        runOneCycle({ manual: false });
      }, ms);
    }

    function start(initialDelayMs) {
      cfg.enabled = true;
      saveCfg();
      const chk = canRunNow();
      if (!chk.ok) {
        status = chk.reason;
        emit();
        return;
      }
      status = "idle";
      syncWakeLock();
      scheduleNext(initialDelayMs !== undefined ? initialDelayMs : 6000);
      emit();
    }

    function pause() {
      cfg.enabled = false;
      saveCfg();
      clearTimer();
      if (activeAbort) activeAbort.aborted = true;
      status = "paused";
      currentActivity = "";
      syncWakeLock();
      emit();
    }

    function toggle() {
      if (cfg.enabled) pause();
      else start(2500);
      return cfg.enabled;
    }

    function updateConfig(patch) {
      const wasEnabled = cfg.enabled;
      cfg = Object.assign({}, cfg, patch || {});
      cfg.intervalSec = Math.max(10, Math.min(3600, Math.round(Number(cfg.intervalSec) || 45)));
      cfg.maxEntries = Math.max(20, Math.min(1000, Math.round(Number(cfg.maxEntries) || 120)));
      if (!Array.isArray(cfg.categories) || cfg.categories.length === 0) {
        cfg.categories = Object.keys(CATEGORY_META);
      }
      saveCfg();
      enforceCaps();
      syncWakeLock();
      if (cfg.enabled && !running) {
        scheduleNext(wasEnabled ? cfg.intervalSec * 1000 : 2500);
      } else if (!cfg.enabled) {
        clearTimer();
        status = "paused";
      }
      emit();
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
      if (cfg.customQueue.length > 60) cfg.customQueue = cfg.customQueue.slice(0, 60);
      saveCfg();
      if (added > 0 && cfg.enabled && !running) {
        // Kick off sooner when user explicitly queues new interests!
        scheduleNext(3000);
      }
      emit();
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
      emit();
      return true;
    }

    function resetTried() {
      triedList = [];
      lsSet(KEYS.tried, triedList);
      wikiFailStreak = 0;
      consecutiveErrors = 0;
      emit();
    }

    function clearLog() {
      log = [];
      saveLog();
      emit();
    }

    function onEnvironmentChange() {
      const chk = canRunNow();
      syncWakeLock();
      if (!chk.ok) {
        clearTimer();
        if (activeAbort && chk.reason === "offline") activeAbort.aborted = true;
        if (!running) status = chk.reason;
        emit();
        return;
      }
      // Came back online / unlocked / visible
      if (status === "offline" || status === "paused" || status === "backoff") {
        consecutiveErrors = 0;
        wikiFailStreak = 0;
        status = "idle";
      }
      if (!running && !cycleTimer) {
        scheduleNext(3500);
      }
      emit();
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
        autoCount: getAutoCount(),
        storageKB: getStorageUsageKB(),
        missedCount: missedQueue.length,
        missedQueue: missedQueue.slice(0, 12),
        relatedCount: relatedQueue.length,
        triedCount: triedList.length,
        wikiFailStreak,
        consecutiveErrors,
        stats: Object.assign({}, stats),
        log: log.slice(0, 40),
      };
    }

    function subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    }

    // Listen to browser visibility & network transitions cleanly
    if (typeof document !== "undefined" && document.addEventListener) {
      document.addEventListener("visibilitychange", onEnvironmentChange);
    }
    if (typeof window !== "undefined" && window.addEventListener) {
      window.addEventListener("online", onEnvironmentChange);
      window.addEventListener("offline", onEnvironmentChange);
    }

    // Initial boot schedule (wait 6s so app feels snappy on startup & cloud sync finishes first)
    if (cfg.enabled) {
      const chk = canRunNow();
      if (chk.ok) {
        scheduleNext(6000);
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
    buildWikiQuestions,
    createAutoLearner,
  };
})(typeof window !== "undefined" ? window : globalThis);
