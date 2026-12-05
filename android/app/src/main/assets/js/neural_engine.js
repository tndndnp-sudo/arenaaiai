/**
 * Iskra Local AI — Pure JavaScript Neural Inference & On-Device Fine-Tuning Engine
 *
 * Zero dependencies, 100% offline. Matches train.py mathematically:
 *   1. Subword Semantic Residual Attention Bi-Encoder + Topic Classifier (Int8 -> Float32)
 *   2. On-device Contrastive Prototype Fine-Tuning (gradient descent in JS!)
 *   3. Mini-GPT Decoder-Only Causal Transformer with SentencePiece-style BPE tokenizer
 */
(function (root) {
  "use strict";

  const SQRT_2_OVER_PI = Math.sqrt(2.0 / Math.PI);
  const GELU_COEF = 0.044715;
  const NON_WORD_RE = /[^a-zа-я0-9+#]+/g;

  // ---------- v2.5 Distinct Entity Guard, Rebranding & Mini-GPT Coherence ----------
  const KNOWN_ENTITIES = new Set([
    // Programming languages (strictly distinct: java != javascript, php != ph, rust != ruby != python!)
    "python", "rust", "ruby", "php", "java", "javascript", "typescript",
    "cpp", "csharp", "fsharp", "golang", "kotlin", "swift", "lua", "pascal",
    "dart", "perl", "scala", "elixir", "erlang", "haskell", "clojure", "zig",
    "nim", "ocaml", "fortran", "cobol", "matlab", "solidity", "assembly", "vhdl", "verilog",
    "delphi", "groovy", "julia", "crystal", "vlang", "scratch", "prolog", "lisp", "scheme",
    "bash", "powershell", "sql", "html", "css", "scss", "sass", "latex", "markdown", "json", "yaml", "xml",
    // Ecosystems / frameworks / infra / apps
    "docker", "kubernetes", "linux", "ubuntu", "debian", "arch", "fedora", "windows", "macos", "android", "ios",
    "git", "github", "gitlab", "nginx", "apache", "systemd", "ssh", "tls", "https", "http", "dns", "tcp", "udp", "vpn",
    "websocket", "graphql", "grpc", "rest", "oauth", "jwt", "wasm", "webassembly",
    "postgresql", "mysql", "mariadb", "sqlite", "mongodb", "redis", "clickhouse", "elasticsearch", "kafka", "rabbitmq", "supabase", "firebase",
    "react", "reactjs", "vue", "vuejs", "svelte", "angular", "nextjs", "nuxt", "astro", "nodejs", "deno", "bun",
    "express", "fastify", "hono", "nestjs", "vite", "webpack", "tailwind", "tailwindcss", "threejs", "electron", "tauri",
    "django", "flask", "fastapi", "aiogram", "pydantic", "sqlalchemy", "celery", "pytest",
    "numpy", "pandas", "polars", "scipy", "pytorch", "tensorflow", "keras", "sklearn", "opencv", "matplotlib",
    "dotnet", "spring", "laravel", "symfony", "rails", "flutter", "reactnative", "unity", "unreal", "godot",
    "blender", "photoshop", "figma", "excel", "minecraft", "telegram", "discord", "steam", "openai", "chatgpt", "claude", "gemini", "deepseek", "llama", "qwen",
    "bitcoin", "ethereum", "blockchain", "crispr", "ph", "dna", "rna", "gpu", "cpu", "ram", "ssd", "hdd",
  ]);

  const WRAPPER_SKIP = new Set([
    "ты", "я", "мы", "вы", "он", "она", "оно", "они", "ли", "же", "бы", "вот", "это", "этот", "эта", "эти",
    "язык", "языки", "языков", "языке", "программирования", "программирование", "код", "кода",
    "фреймворк", "библиотеку", "библиотека", "пакет", "программу", "программа", "игру", "игра",
    "сайт", "приложение", "технологию", "технология", "систему", "система", "инструмент",
    "про", "об", "обо", "о", "в", "во", "на", "для", "от", "до", "из", "по", "с", "со", "к", "у", "за", "и", "или", "а", "но", "как", "что", "такое", "такой", "такая", "такие", "где", "когда", "кто",
    "знаешь", "знаеш", "умеешь", "можешь", "слышал", "слыхал", "помнишь", "думаешь", "скажешь", "расскажи", "объясни", "покажи", "помоги", "работать", "писать", "кодить",
    "русский", "английский", "немецкий", "французский", "испанский", "китайский", "японский", "корейский",
    "хорошо", "плохо", "вообще", "сейчас", "меня", "себя", "тебя", "еще", "ещё", "тоже", "просто", "подробнее", "кратко", "проще",
    "мне", "нам", "вам", "его", "ее", "её", "их", "ним", "ней", "нем", "нём", "него", "нее",
    "начать", "начинать", "учить", "выучить", "изучать", "изучить", "выбрать", "лучше", "хуже", "нужен", "нужно", "стоит", "проще", "сложнее", "легче", "быстрее", "популярнее", "перевести",
  ]);

  function canonicalizeEntityText(str) {
    let s = String(str || "").toLowerCase().replace(/ё/g, "е");
    // Preserve symbolic tech names before stripping punctuation
    s = s
      .replace(/(^|[^a-zа-я0-9])(?:c|с)\s*\+\+/g, "$1 cpp ")
      .replace(/(^|[^a-zа-я0-9])(?:c|с)\s*#/g, "$1 csharp ")
      .replace(/(^|[^a-zа-я0-9])f\s*#/g, "$1 fsharp ")
      .replace(/(^|[^a-zа-я0-9])\.net(?=$|[^a-zа-я0-9])/g, "$1 dotnet ")
      .replace(/(^|[^a-zа-я0-9])си\s+плюс\s+плюс(?=$|[^a-zа-я0-9])/g, "$1 cpp ")
      .replace(/(^|[^a-zа-я0-9])си\s+шарп(?=$|[^a-zа-я0-9])/g, "$1 csharp ")
      .replace(/\bnode\.?js\b/g, " nodejs ")
      .replace(/\bnext\.?js\b/g, " nextjs ")
      .replace(/\bvue\.?js\b/g, " vuejs ")
      .replace(/\breact\.?js\b/g, " reactjs ")
      .replace(/\bthree\.?js\b/g, " threejs ")
      .replace(/\bjava\s+script\b/g, " javascript ")
      .replace(/\btype\s+script\b/g, " typescript ")
      .replace(/\bscikit[- ]?learn\b/g, " sklearn ")
      // Careful: "go" -> "golang" when used as language/standalone token
      .replace(/(?:язык[аеу]?\s+(?:программирования\s+)?|на\s+|что\s+такое\s+|знаешь(?:\s+ли\s+ты)?\s+(?:язык\s+)?|сравни\s+|или\s+|vs\s+)go(?=$|[^a-zа-я0-9])/g, (m) => m.replace(/go$/, "golang"))
      .replace(/(?:язык[аеу]?\s+(?:программирования\s+)?|на\s+)го(?=$|[^a-zа-я0-9])/g, (m) => m.replace(/го$/, "golang"))
      .replace(/^go(?=$|\s|[?!.,])/g, "golang");

    // Common Russian transliterations (whole-word guarded!)
    const aliases = [
      [/(^|[^а-яa-z0-9])(?:питон|пайтон)(?:а|у|е|ом|ов)?(?=$|[^а-яa-z0-9])/g, "$1python"],
      [/(^|[^а-яa-z0-9])раст(?:а|у|е|ом)?(?=$|[^а-яa-z0-9])/g, "$1rust"],
      [/(^|[^а-яa-z0-9])(?:джаваскрипт|яваскрипт|жс|js)(?:а|у|е|ом)?(?=$|[^а-яa-z0-9])/g, "$1javascript"],
      [/(^|[^а-яa-z0-9])(?:тайпскрипт|тс|ts)(?:а|у|е|ом)?(?=$|[^а-яa-z0-9])/g, "$1typescript"],
      [/(^|[^а-яa-z0-9])(?:джав|яв)(?:а|у|е|ы|ой)(?=$|[^а-яa-z0-9])/g, "$1java"],
      [/(^|[^а-яa-z0-9])голанг(?:а|у|е|ом)?(?=$|[^а-яa-z0-9])/g, "$1golang"],
      [/(^|[^а-яa-z0-9])котлин(?:а|у|е|ом)?(?=$|[^а-яa-z0-9])/g, "$1kotlin"],
      [/(^|[^а-яa-z0-9])свифт(?:а|у|е|ом)?(?=$|[^а-яa-z0-9])/g, "$1swift"],
      [/(^|[^а-яa-z0-9])руби(?=$|[^а-яa-z0-9])/g, "$1ruby"],
      [/(^|[^а-яa-z0-9])(?:пхп|пых[аеу]|рнр)(?=$|[^а-яa-z0-9])/g, "$1php"],
      [/(^|[^а-яa-z0-9])плюс(?:ы|ах|ов)(?=$|[^а-яa-z0-9])/g, "$1cpp"],
      [/(^|[^а-яa-z0-9])шарп(?:а|у|е)?(?=$|[^а-яa-z0-9])/g, "$1csharp"],
      [/(^|[^а-яa-z0-9])паскал(?:ь|я|е|ю|ем)?(?=$|[^а-яa-z0-9])/g, "$1pascal"],
      [/(^|[^а-яa-z0-9])докер(?:а|у|е|ом)?(?=$|[^а-яa-z0-9])/g, "$1docker"],
      [/(^|[^а-яa-z0-9])кубер(?:нетес)?(?:а|у|е|ом)?(?=$|[^а-яa-z0-9])/g, "$1kubernetes"],
      [/(^|[^а-яa-z0-9])линукс(?:а|у|е|ом)?(?=$|[^а-яa-z0-9])/g, "$1linux"],
      [/(^|[^а-яa-z0-9])гитхаб(?:а|у|е|ом)?(?=$|[^а-яa-z0-9])/g, "$1github"],
      [/(^|[^а-яa-z0-9])гит(?:а|у|е|ом)?(?=$|[^а-яa-z0-9])/g, "$1git"],
      [/(^|[^а-яa-z0-9])постгрес(?:а|у|е|ом)?(?=$|[^а-яa-z0-9])/g, "$1postgresql"],
      [/(^|[^а-яa-z0-9])редис(?:а|у|е|ом)?(?=$|[^а-яa-z0-9])/g, "$1redis"],
      [/(^|[^а-яa-z0-9])нгинкс(?:а|у|е)?(?=$|[^а-яa-z0-9])/g, "$1nginx"],
      [/(^|[^а-яa-z0-9])реакт(?:а|у|е|ом)?(?=$|[^а-яa-z0-9])/g, "$1react"],
      [/(^|[^а-яa-z0-9])флаттер(?:а|у|е|ом)?(?=$|[^а-яa-z0-9])/g, "$1flutter"],
      [/(^|[^а-яa-z0-9])джанго(?=$|[^а-яa-z0-9])/g, "$1django"],
      [/(^|[^а-яa-z0-9])фласк(?:а|у|е)?(?=$|[^а-яa-z0-9])/g, "$1flask"],
      [/(^|[^а-яa-z0-9])фастапи(?=$|[^а-яa-z0-9])/g, "$1fastapi"],
      [/(^|[^а-яa-z0-9])майнкрафт(?:а|у|е)?(?=$|[^а-яa-z0-9])/g, "$1minecraft"],
      [/(^|[^а-яa-z0-9])телеграм(?:а|е|у|м)?(?=$|[^а-яa-z0-9])/g, "$1telegram"],
      [/(^|[^а-яa-z0-9])андроид(?:а|у|е)?(?=$|[^а-яa-z0-9])/g, "$1android"],
      [/(^|[^а-яa-z0-9])(?:виндовс|винд[аеуы])(?=$|[^а-яa-z0-9])/g, "$1windows"],
      [/(^|[^а-яa-z0-9])хтмл(?=$|[^а-яa-z0-9])/g, "$1html"],
      [/(^|[^а-яa-z0-9])цсс(?=$|[^а-яa-z0-9])/g, "$1css"],
      [/(^|[^а-яa-z0-9])сиквел(?=$|[^а-яa-z0-9])/g, "$1sql"],
    ];
    for (let i = 0; i < aliases.length; i++) {
      s = s.replace(aliases[i][0], aliases[i][1]);
    }
    return s;
  }

  function tokenizeEntities(str) {
    const c = canonicalizeEntityText(str);
    const raw = c.match(/[a-zа-я0-9_]+/g) || [];
    const set = new Set();
    for (let i = 0; i < raw.length; i++) {
      const t = raw[i];
      if (t.length >= 2) set.add(t);
    }
    return set;
  }

  /**
   * Extract explicit target entities from a user query (so "знаешь ли ты язык python" -> ["python"],
   * "знаешь ли ты язык kotlin" -> ["kotlin"], "знаешь ли ты язык c++" -> ["cpp"],
   * "знаешь ли ты язык php" -> ["php"], "знаешь ли ты язык go" -> ["golang"]).
   */
  function extractFocusEntities(rawQuery) {
    const raw = String(rawQuery || "").trim();
    if (!raw) return [];
    const c = canonicalizeEntityText(raw);
    const toks = c.match(/[a-zа-я0-9_]+/g) || [];
    const found = [];
    const add = (tok) => {
      if (!tok || WRAPPER_SKIP.has(tok) || /^\d+$/.test(tok)) return;
      if (!found.includes(tok)) found.push(tok);
    };

    // 1. Any known distinct tech/named entity anywhere in the query
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (KNOWN_ENTITIES.has(t)) add(t);
    }

    // 2. Explicit Latin proper/technical token in a Russian query (e.g. "знаешь ли ты gleam / bun / astro / ollama")
    const hasCyrillic = /[а-я]/.test(c);
    if (hasCyrillic) {
      for (let i = 0; i < toks.length; i++) {
        const t = toks[i];
        if (/^[a-z][a-z0-9_]{1,}$/.test(t) && !/^(?:vs|ok|hi|no|or|and|the|for|gpt|mini|llm|api|npm|pypi|url|http|https|illsuion|iskra|ai|it|ml|dl|os|ui|ux|db|io|pc|id)$/.test(t)) {
          add(t);
        }
      }
    }

    // 3. Explicit subject after "язык <X>" or "знаешь ли ты (про|о) <X>"
    const mLang = c.match(/(?:^|[^a-zа-я0-9])язык[аеу]?\s+(?:программирования\s+)?([a-zа-я0-9_]{2,26})/);
    if (mLang) add(mLang[1]);

    const mKnow = c.match(/^(?:а\s+)?(?:ты\s+)?(?:знаешь|знаеш|умеешь|слышал|слыхал)(?:\s+ли)?(?:\s+ты)?(?:\s+(?:что\s+такое|про|об?|язык|фреймворк|библиотеку|программу|игру|писать\s+на|работать\s+с))?\s+([a-zа-я0-9_]{2,26})$/);
    if (mKnow) add(mKnow[1]);

    return found.slice(0, 4);
  }

  function hasWholeEntity(tokenSet, entity) {
    if (!tokenSet || !entity) return false;
    if (tokenSet.has(entity)) return true;
    // Allow Russian plural/case stem ONLY for Cyrillic non-ambiguous tokens >= 5 chars
    if (/^[а-я]{5,}$/.test(entity)) {
      const pref = entity.slice(0, entity.length - 1);
      for (const t of tokenSet) {
        if (t.length >= pref.length && t.length <= entity.length + 2 && t.startsWith(pref)) return true;
      }
    }
    return false;
  }

  function rebrandText(text) {
    if (!text) return "";
    // Replace capitalized legacy brand "Искра" / "Iskra" in self-identity statements;
    // NEVER touches lowercase physics words like "искривление", "дискриминант", "искра малая".
    return String(text)
      .replace(/(^|[^а-яА-ЯёЁa-zA-Z])Я\s+[Ии]скра(?=$|[^а-яА-ЯёЁ])/g, "$1Я illsuion gpt")
      .replace(/(^|[^а-яА-ЯёЁa-zA-Z])Искра\s+ИИ(?=$|[^а-яА-ЯёЁ])/g, "$1illsuion gpt")
      .replace(/(^|[^а-яА-ЯёЁa-zA-Z])Искра(?=\s*[—–\-:,!.?]|$)/g, "$1illsuion gpt")
      .replace(/(^|[^а-яА-ЯёЁa-zA-Z])(?:зовут|называюсь)\s+[Ии]скра(?=$|[^а-яА-ЯёЁ])/g, (m) => m.replace(/[Ии]скра/, "illsuion gpt"))
      .replace(/\bIskra(?:\s+AI|\s+Local\s+AI)?\b/g, "illsuion gpt");
  }

  /**
   * Detect broken BPE / high-temperature Mini-GPT gibberish such as:
   *   "Коколо 1000 н 1 1 ( ггки 140 г50–140 г50 гг. Ноога Sna км км км секунного26нов..."
   */
  function assessGptCoherence(text, opts) {
    const raw = String(text || "").trim();
    const o = opts || {};
    const avgProb = typeof o.avgProb === "number" ? o.avgProb : 0.6;
    const temp = typeof o.temperature === "number" ? o.temperature : 0.55;
    const reasons = [];

    if (raw.length < 4) return { ok: false, score: 0, reasons: ["empty"] };

    const words = raw.split(/\s+/).filter(Boolean);
    const nW = words.length;
    if (nW === 0) return { ok: false, score: 0, reasons: ["empty"] };

    let gluedAlnum = 0;      // e.g. "г50", "секунного26нов", "26нов"
    let weirdCase = 0;       // e.g. "ТныерКрабоденирен"
    let mixedScript = 0;     // Cyrillic + Latin in the same word
    let singleGarbage = 0;   // isolated 1-letter fragments like "н", "m", "Б" (excluding valid RU prepositions)
    let badConsonants = 0;   // impossible Cyrillic consonant clusters ("ггки", "тныер", "квмн")
    let repeats = 0;         // "км км км", "1 1"
    const validOne = new Set(["и", "в", "с", "к", "у", "о", "а", "я", "—", "-", "–", "•", "1", "2", "3", "4", "5", "x", "y", "a", "i"]);

    for (let i = 0; i < nW; i++) {
      const w = words[i].replace(/^[("«'\[{]+|[)"»'\]}.,!?;:]+$/g, "");
      if (!w) continue;
      if (i > 0) {
        const prev = words[i - 1].replace(/^[("«'\[{]+|[)"»'\]}.,!?;:]+$/g, "");
        if (prev && prev.toLowerCase() === w.toLowerCase() && w.length >= 1) repeats++;
      }
      if (/[а-яА-ЯёЁ]\d|\d[а-яА-ЯёЁ]/.test(w) && !/^\d+(?:й|я|е|м|х|г|с|м|км|см|мм|кг|гб|мб|кб|в|а|вт|гц|°c?)$/i.test(w)) {
        gluedAlnum++;
      }
      if (/[а-яё][А-ЯЁ]/.test(w)) weirdCase++;
      if (/[а-яА-ЯёЁ]/.test(w) && /[a-zA-Z]/.test(w)) mixedScript++;
      if (w.length === 1 && !validOne.has(w.toLowerCase()) && !/^\d$/.test(w)) singleGarbage++;
      if (/([бвгджзйклмнпрстфхцчшщ])\1[бвгджзйклмнпрстфхцчшщ]/i.test(w) || /^[бвгджзйклмнпрстфхцчшщ]{4,}/i.test(w)) {
        badConsonants++;
      }
    }

    // Unbalanced parens/quotes
    const openP = (raw.match(/\(/g) || []).length;
    const closeP = (raw.match(/\)/g) || []).length;
    if (Math.abs(openP - closeP) >= 1 && nW >= 5) reasons.push("unbalanced_parens");

    // Bigram repetition
    let biRep = 0;
    const seenBi = new Set();
    for (let i = 0; i < nW - 1; i++) {
      const bi = (words[i] + " " + words[i + 1]).toLowerCase();
      if (seenBi.has(bi)) biRep++;
      else seenBi.add(bi);
    }

    let penalty = 0;
    if (gluedAlnum >= 1) { penalty += gluedAlnum * 0.28; reasons.push("glued_digits"); }
    if (weirdCase >= 1) { penalty += weirdCase * 0.35; reasons.push("midword_caps"); }
    if (mixedScript >= 1) { penalty += mixedScript * 0.35; reasons.push("mixed_script"); }
    if (badConsonants >= 1) { penalty += badConsonants * 0.25; reasons.push("bad_cluster"); }
    if (singleGarbage >= 2 || (nW >= 4 && singleGarbage / nW > 0.14)) { penalty += 0.32; reasons.push("orphan_chars"); }
    if (repeats >= 2 || (nW >= 6 && repeats / nW > 0.12)) { penalty += 0.35; reasons.push("token_stutter"); }
    if (nW >= 10 && biRep / nW > 0.22) { penalty += 0.35; reasons.push("bigram_loop"); }
    if (avgProb < 0.34) { penalty += (0.34 - avgProb) * 2.2; reasons.push(`low_prob:${avgProb.toFixed(2)}`); }
    if (temp > 1.05 && avgProb < 0.48) { penalty += 0.30; reasons.push("high_temp_entropy"); }
    if (reasons.includes("unbalanced_parens")) penalty += 0.16;

    // Ends abruptly mid-fragment (e.g. trailing single uppercase letter " Б" or comma)
    if (/\s[А-ЯA-Zа-яa-z]$/.test(raw) && !/\s(?:я|и|в|а|о|с)$/i.test(raw) && nW >= 6) {
      penalty += 0.24;
      reasons.push("truncated_tail");
    }

    const score = Math.max(0, Math.min(1, 1 - penalty));
    return { ok: score >= 0.56, score, reasons };
  }

  /**
   * v2.6 Semantic & Lexical Relevance Check for Mini-GPT (440K) replies.
   * Catches grammatically clean OFF-TOPIC hallucinations (e.g. answering "ой бляя"
   * or "помоги с домашкой" with "ООП строит программу из объектов...").
   */
  function assessGptRelevance(prompt, reply, encoder) {
    const pRaw = String(prompt || "").trim();
    const rRaw = String(reply || "").trim();
    if (!pRaw || !rRaw || rRaw.length < 4) return { ok: false, score: 0, reason: "empty" };

    // Focus-entity check: if prompt asks about a specific entity (python, rust, docker, kotlin...),
    // reply MUST mention it (not talk about another random topic!)
    const fEnts = extractFocusEntities(pRaw);
    if (fEnts.length > 0) {
      const rEnts = tokenizeEntities(rRaw);
      const hitCount = fEnts.filter((e) => hasWholeEntity(rEnts, e)).length;
      if (hitCount === 0) {
        return { ok: false, score: 0.12, reason: `offtopic_entity:${fEnts[0]}` };
      }
    }

    // Content-word overlap (3+ char stems)
    const pWords = tokenizeWords(normalizeText(pRaw)).filter((w) => w.length >= 4 && !WRAPPER_SKIP.has(w));
    const rNorm = normalizeText(rRaw);
    const rWords = tokenizeWords(rNorm);
    let lexHits = 0;
    for (const pw of pWords) {
      const pref = pw.slice(0, Math.min(pw.length, 4));
      if (rWords.some((rw) => rw === pw || (rw.length >= 4 && rw.startsWith(pref)))) lexHits++;
    }
    const lexRatio = pWords.length > 0 ? lexHits / pWords.length : 0;

    // Cosine similarity in Bi-Encoder's 96D space
    let cos = 0;
    let knownRatio = 1;
    if (encoder && typeof encoder.encode === "function") {
      try {
        const ep = encoder.encode(pRaw);
        const er = encoder.encode(rRaw.slice(0, 320));
        knownRatio = ep.knownRatio;
        if (ep.hasFeatures && er.hasFeatures) {
          let d = 0;
          for (let i = 0; i < ep.z.length; i++) d += ep.z[i] * er.z[i];
          cos = Math.max(0, Math.min(1, d));
        }
      } catch (_) {}
    }

    // Also reject broken sentence-start fragments like "ОП строит программу..." (missing first letter!)
    if (/^[А-ЯЁ]{2}\s+[а-яё]{4,}/.test(rRaw) && !/^(?:ИИ|ОС|ПК|БД|РФ|США|ЕС|ООН|ДНК|РНК|КПД|ЭДС|ЖК|АТФ)\b/.test(rRaw)) {
      return { ok: false, score: 0.15, reason: "clipped_start" };
    }

    const score = Math.max(0, Math.min(1, cos * 0.65 + lexRatio * 0.55));
    // Allow identity prompt ("кто ты" -> "Я illsuion gpt...") cleanly
    const isIdentityOk = /^(?:кто ты|ты кто|как тебя зовут|что ты такое|привет)/i.test(pRaw) && /(?:illsuion gpt|привет|здравствуй)/i.test(rRaw);
    if (isIdentityOk) return { ok: true, score: 0.95, reason: "identity" };

    // If prompt had mostly unknown words or zero overlap + weak cosine -> off-topic!
    if (knownRatio < 0.35 && lexHits === 0) {
      return { ok: false, score: Math.min(0.25, score), reason: "unknown_prompt" };
    }
    if (pWords.length >= 1 && lexHits === 0 && cos < 0.56) {
      return { ok: false, score, reason: `offtopic_cos:${cos.toFixed(2)}` };
    }
    if (score < 0.36) {
      return { ok: false, score, reason: `low_rel:${score.toFixed(2)}` };
    }
    return { ok: true, score, reason: "ok" };
  }

  function isDisambiguationText(ans) {
    const head = String(ans || "").slice(0, 220).toLowerCase();
    return /(?:многозначный термин|может означать:|список значений|значения в википедии|may refer to:)/.test(head);
  }

  // ---------- Base64 -> Int8 -> Float32 dequantization ----------
  function decodeBase64Bytes(b64) {
    if (typeof atob === "function") {
      const bin = atob(b64);
      const len = bin.length;
      const out = new Uint8Array(len);
      for (let i = 0; i < len; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    // Node.js fallback for automated verification
    return new Uint8Array(Buffer.from(b64, "base64"));
  }

  function dequantizeTensor(obj) {
    if (Array.isArray(obj)) {
      return Float32Array.from(obj);
    }
    const u8 = decodeBase64Bytes(obj.b64);
    const i8 = new Int8Array(u8.buffer, u8.byteOffset, u8.byteLength);
    const out = new Float32Array(i8.length);
    const scale = obj.scale;
    for (let i = 0; i < i8.length; i++) {
      out[i] = i8[i] * scale;
    }
    return out;
  }

  // ---------- Text normalization & subwords (exact parity with train.py) ----------
  function normalizeText(text) {
    let s = String(text || "").toLowerCase().replace(/ё/g, "е");
    s = s.replace(/c\+\+/g, " cppplaceholder ");
    s = s.replace(/с\+\+/g, " cppplaceholder ");
    s = s.replace(NON_WORD_RE, " ");
    s = s.replace(/cppplaceholder/g, "c++");
    return s.trim().replace(/\s+/g, " ");
  }

  function tokenizeWords(text, maxWords) {
    const cap = maxWords || 24;
    const norm = normalizeText(text);
    if (!norm) return [];
    const parts = norm.split(" ");
    return parts.length > cap ? parts.slice(0, cap) : parts;
  }

  function wordSubwords(word) {
    const feats = ["W:" + word];
    if (word.length >= 2) {
      const padded = "<" + word + ">";
      const L = padded.length;
      for (let n = 3; n <= 4; n++) {
        if (L >= n) {
          for (let i = 0; i <= L - n; i++) {
            feats.push("C:" + padded.slice(i, i + n));
          }
        }
      }
    }
    return feats;
  }

  // ---------- Fast TypedArray Math Primitives ----------
  function gelu(x) {
    const inner = SQRT_2_OVER_PI * (x + GELU_COEF * x * x * x);
    return 0.5 * x * (1.0 + Math.tanh(inner));
  }

  function layerNormVec(x, gamma, beta, out, eps) {
    const d = x.length;
    const e = eps || 1e-5;
    let mean = 0.0;
    for (let i = 0; i < d; i++) mean += x[i];
    mean /= d;
    let variance = 0.0;
    for (let i = 0; i < d; i++) {
      const c = x[i] - mean;
      variance += c * c;
    }
    variance /= d;
    const invStd = 1.0 / Math.sqrt(variance + e);
    for (let i = 0; i < d; i++) {
      out[i] = (x[i] - mean) * invStd * gamma[i] + beta[i];
    }
    return out;
  }

  function linearVec(x, W, b, out, inDim, outDim) {
    // x: (inDim), W: row-major (inDim x outDim), b: (outDim)
    for (let j = 0; j < outDim; j++) out[j] = b ? b[j] : 0.0;
    for (let i = 0; i < inDim; i++) {
      const xi = x[i];
      if (xi === 0) continue;
      const row = i * outDim;
      for (let j = 0; j < outDim; j++) {
        out[j] += xi * W[row + j];
      }
    }
    return out;
  }

  function softmaxInPlace(arr, len) {
    const n = len === undefined ? arr.length : len;
    let maxV = -Infinity;
    for (let i = 0; i < n; i++) {
      if (arr[i] > maxV) maxV = arr[i];
    }
    let sum = 0.0;
    for (let i = 0; i < n; i++) {
      const e = Math.exp(arr[i] - maxV);
      arr[i] = e;
      sum += e;
    }
    const inv = 1.0 / (sum + 1e-12);
    for (let i = 0; i < n; i++) arr[i] *= inv;
    return arr;
  }

  function l2Normalize(vec) {
    let sq = 0.0;
    for (let i = 0; i < vec.length; i++) sq += vec[i] * vec[i];
    const inv = 1.0 / Math.sqrt(sq + 1e-8);
    const out = new Float32Array(vec.length);
    for (let i = 0; i < vec.length; i++) out[i] = vec[i] * inv;
    return out;
  }

  function dotVec(a, b, bOffset, len) {
    let s = 0.0;
    const off = bOffset || 0;
    const n = len || a.length;
    for (let i = 0; i < n; i++) s += a[i] * b[off + i];
    return s;
  }

  function jaccardSubwordSim(textA, textB) {
    const wa = tokenizeWords(textA, 24);
    const wb = tokenizeWords(textB, 24);
    if (!wa.length || !wb.length) return 0;
    const sa = new Set();
    const sb = new Set();
    for (const w of wa) for (const f of wordSubwords(w)) sa.add(f);
    for (const w of wb) for (const f of wordSubwords(w)) sb.add(f);
    let inter = 0;
    for (const f of sa) if (sb.has(f)) inter++;
    const union = sa.size + sb.size - inter;
    return union > 0 ? inter / union : 0;
  }

  // ============================================================================
  // 1. Semantic Residual Attention Bi-Encoder + On-Device Online Fine-Tuning
  // ============================================================================
  class SemanticEncoderEngine {
    constructor(encData, kb) {
      this.cfg = encData.config;
      this.topics = encData.topics;
      this.topicLabels = encData.topic_labels;
      this.stopwords = new Set(encData.stopwords || []);
      this.kb = kb;
      this.kbById = new Map();
      for (let i = 0; i < kb.length; i++) this.kbById.set(kb[i].id, kb[i]);

      this.vocab = new Map();
      for (let i = 0; i < encData.vocab.length; i++) {
        this.vocab.set(encData.vocab[i], i);
      }
      this.idf = Float32Array.from(encData.idf);

      const w = encData.weights;
      this.E = dequantizeTensor(w.E);
      this.W_a = dequantizeTensor(w.W_a);
      this.b_a = dequantizeTensor(w.b_a);
      this.v_a = dequantizeTensor(w.v_a);
      this.ln1_gamma = dequantizeTensor(w.ln1_gamma);
      this.ln1_beta = dequantizeTensor(w.ln1_beta);
      this.W1 = dequantizeTensor(w.W1);
      this.b1 = dequantizeTensor(w.b1);
      this.W2 = dequantizeTensor(w.W2);
      this.b2 = dequantizeTensor(w.b2);
      this.ln2_gamma = dequantizeTensor(w.ln2_gamma);
      this.ln2_beta = dequantizeTensor(w.ln2_beta);
      this.W_proj = dequantizeTensor(w.W_proj);
      this.b_proj = dequantizeTensor(w.b_proj);
      this.W_top = dequantizeTensor(w.W_top);
      this.b_top = dequantizeTensor(w.b_top);

      // L2-normalize prototype rows once at load
      const rawP = dequantizeTensor(w.P);
      const N = this.cfg.n_entries;
      const Dp = this.cfg.d_proj;
      this.P_hat = new Float32Array(rawP.length);
      for (let r = 0; r < N; r++) {
        const off = r * Dp;
        let sq = 0.0;
        for (let j = 0; j < Dp; j++) sq += rawP[off + j] * rawP[off + j];
        const inv = 1.0 / Math.sqrt(sq + 1e-8);
        for (let j = 0; j < Dp; j++) this.P_hat[off + j] = rawP[off + j] * inv;
      }

      // Reusable scratch buffers
      const De = this.cfg.d_emb;
      const Dh = this.cfg.d_hid;
      this._ln1 = new Float32Array(De);
      this._h1 = new Float32Array(Dh);
      this._h = new Float32Array(De);
      this._ln2 = new Float32Array(De);
      this._zRaw = new Float32Array(Dp);
      this._preA = new Float32Array(this.cfg.d_att);
    }

    encode(text) {
      const words = tokenizeWords(text, 24);
      const De = this.cfg.d_emb;
      const Da = this.cfg.d_att;
      const Dh = this.cfg.d_hid;
      const Dp = this.cfg.d_proj;

      if (words.length === 0) {
        return {
          z: new Float32Array(Dp),
          words: [],
          wordAtt: [],
          knownRatio: 0,
          hasFeatures: false,
        };
      }

      const validWords = [];
      const U_rows = [];
      let contentKnown = 0.0;
      let contentTotal = 0;
      let allKnown = 0.0;

      for (let wi = 0; wi < words.length; wi++) {
        const w = words[wi];
        const feats = wordSubwords(w);
        const idxs = [];
        const wts = [];
        let exactHit = false;
        let subCHits = 0;
        let subCTotal = 0;
        let wSum = 0.0;

        for (let k = 0; k < feats.length; k++) {
          const f = feats[k];
          const isC = f.charCodeAt(0) === 67; // 'C'
          if (isC) subCTotal++;
          const fi = this.vocab.get(f);
          if (fi !== undefined) {
            const val = this.idf[fi];
            idxs.push(fi);
            wts.push(val);
            wSum += val;
            if (!isC) exactHit = true;
            else subCHits++;
          }
        }

        let credit = 0.0;
        if (idxs.length > 0) {
          const u = new Float32Array(De);
          const invSum = 1.0 / (wSum + 1e-8);
          for (let k = 0; k < idxs.length; k++) {
            const wt = wts[k] * invSum;
            const row = idxs[k] * De;
            for (let j = 0; j < De; j++) u[j] += wt * this.E[row + j];
          }
          validWords.push(wi);
          U_rows.push(u);
          if (exactHit) {
            credit = 1.0;
          } else {
            const frac = subCHits / Math.max(1, subCTotal);
            credit = frac >= 0.35 ? 0.85 * frac : 0.25 * frac;
          }
        }
        allKnown += credit;
        if (!this.stopwords.has(w) && w.length >= 2) {
          contentTotal++;
          contentKnown += credit;
        }
      }

      const knownRatio = contentTotal > 0 ? contentKnown / contentTotal : allKnown / words.length;
      const x = new Float32Array(De);
      const wordAtt = words.map((w) => ({ word: w, alpha: 0, effective: 0, known: false }));

      const M = validWords.length;
      if (M > 0) {
        const scores = new Float32Array(M);
        for (let k = 0; k < M; k++) {
          linearVec(U_rows[k], this.W_a, this.b_a, this._preA, De, Da);
          let sc = 0.0;
          for (let j = 0; j < Da; j++) sc += Math.tanh(this._preA[j]) * this.v_a[j];
          scores[k] = sc;
        }
        softmaxInPlace(scores, M);
        for (let k = 0; k < M; k++) {
          const eff = 0.6 * scores[k] + 0.4 / M;
          const u = U_rows[k];
          for (let j = 0; j < De; j++) x[j] += eff * u[j];
          const wi = validWords[k];
          wordAtt[wi].alpha = scores[k];
          wordAtt[wi].effective = eff;
          wordAtt[wi].known = true;
        }
      }

      // Residual MLP encoder head
      layerNormVec(x, this.ln1_gamma, this.ln1_beta, this._ln1, 1e-5);
      linearVec(this._ln1, this.W1, this.b1, this._h1, De, Dh);
      for (let j = 0; j < Dh; j++) this._h1[j] = gelu(this._h1[j]);
      linearVec(this._h1, this.W2, this.b2, this._h, Dh, De);
      for (let j = 0; j < De; j++) this._h[j] += x[j];
      layerNormVec(this._h, this.ln2_gamma, this.ln2_beta, this._ln2, 1e-5);
      linearVec(this._ln2, this.W_proj, this.b_proj, this._zRaw, De, Dp);
      const z = l2Normalize(this._zRaw);

      return { z, words, wordAtt, knownRatio, hasFeatures: M > 0 };
    }

    predict(text, customEntries, opts) {
      const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
      const enc = this.encode(text);
      const normQ = normalizeText(text);
      const N = this.cfg.n_entries;
      const Dp = this.cfg.d_proj;
      const custom = Array.isArray(customEntries) ? customEntries : [];
      const disabledSet = opts && opts.disabledBaseIds
        ? (typeof opts.disabledBaseIds.has === "function"
            ? opts.disabledBaseIds
            : (Array.isArray(opts.disabledBaseIds) && opts.disabledBaseIds.length > 0 ? new Set(opts.disabledBaseIds) : null))
        : null;
      const overrides = opts && opts.baseOverrides && typeof opts.baseOverrides === "object" ? opts.baseOverrides : null;

      // Check user-taught & web-learned custom entries (trained neural prototypes + lexical & keyword recall)
      const qWords = custom.length > 0
        ? tokenizeWords(normQ).filter((w) => w.length >= 3 && !this.stopwords.has(w))
        : [];
      const candidates = [];
      for (let i = 0; i < custom.length; i++) {
        const ce = custom[i];
        let bestLex = 0.0;
        let exact = false;
        const qs = ce.questions || [ce.question];
        for (const q of qs) {
          const nq = normalizeText(q);
          if (nq && nq === normQ) {
            exact = true;
            bestLex = 1.0;
            break;
          }
          const sim = jaccardSubwordSim(normQ, nq);
          if (sim > bestLex) bestLex = sim;
        }
        // Salient keyword overlap (helps recall downloaded /Learn_how articles on varied follow-up queries)
        let kwScore = 0.0;
        if (!exact && qWords.length > 0 && Array.isArray(ce.keywords) && ce.keywords.length > 0) {
          let hits = 0;
          for (let wi = 0; wi < qWords.length; wi++) {
            const qw = qWords[wi];
            let matched = false;
            for (let ki = 0; ki < ce.keywords.length; ki++) {
              const kw = ce.keywords[ki];
              if (!kw) continue;
              if (qw === kw) {
                matched = true;
                break;
              }
              const minL = Math.min(qw.length, kw.length);
              const maxL = Math.max(qw.length, kw.length);
              if (minL >= 4 && maxL - minL <= 3 && (qw.startsWith(kw) || kw.startsWith(qw))) {
                matched = true;
                break;
              }
              if (minL >= 5 && maxL - minL <= 4) {
                const stemL = Math.max(4, minL - 2);
                if (qw.slice(0, stemL) === kw.slice(0, stemL)) {
                  matched = true;
                  break;
                }
              }
              if (minL >= 5 && maxL - minL <= 1) {
                // Fast O(L) edit-distance <= 1 check for typos in learned keywords
                let i1 = 0, i2 = 0, diffs = 0;
                while (i1 < qw.length && i2 < kw.length) {
                  if (qw[i1] === kw[i2]) { i1++; i2++; }
                  else {
                    diffs++;
                    if (diffs > 1) break;
                    if (qw.length > kw.length) i1++;
                    else if (kw.length > qw.length) i2++;
                    else { i1++; i2++; }
                  }
                }
                if (diffs + (qw.length - i1) + (kw.length - i2) <= 1) {
                  matched = true;
                  break;
                }
              }
            }
            if (matched) hits++;
          }
          const overlap = hits / qWords.length;
          if (hits >= 2 && overlap >= 0.45) {
            kwScore = Math.min(0.88, 0.40 + 0.44 * overlap + Math.min(0.08, (hits - 2) * 0.03));
          } else if (qWords.length === 1 && hits === 1 && qWords[0].length >= 4) {
            // Single specific word (e.g. "docker", "fastapi", "борщ") matching a learned title/keyword
            const titleWords = tokenizeWords(normalizeText(qs[0] || ""));
            const inTitle = titleWords.some(
              (tw) => tw === qWords[0] || (Math.min(tw.length, qWords[0].length) >= 4 && tw.slice(0, 4) === qWords[0].slice(0, 4))
            );
            if (inTitle) kwScore = 0.78;
          }
        }
        let cos = 0.0;
        if (ce.prototype && ce.prototype.length === Dp && enc.hasFeatures) {
          cos = dotVec(enc.z, ce.prototype, 0, Dp);
        }
        // v2.6 Anti-Hallucination Gate for large (2,000+) auto-learned Wikipedia/npm/PyPI KBs:
        // In 96D space a random article can get cos ~0.58-0.66 with ZERO shared words!
        // Require real lexical/keyword overlap unless exact match.
        const hasLexEvidence = exact || bestLex >= 0.09 || kwScore >= 0.18;
        const covFactor = Math.min(1.0, 0.25 + 0.75 * enc.knownRatio);
        let score = exact
          ? 0.99
          : (hasLexEvidence
              ? Math.max(cos * 0.90 * covFactor, bestLex * 0.92, kwScore, 0.52 * cos * covFactor + 0.52 * bestLex)
              : Math.min(ce.autoLearned ? 0.24 : 0.30, cos * 0.42 * covFactor));
        if (!exact && isDisambiguationText(ce.answer)) {
          score *= 0.62;
        }
        candidates.push({
          isCustom: true,
          isCloud: Boolean(ce.isCloud),
          learnedFromWeb: Boolean(ce.learnedFromWeb),
          autoLearned: Boolean(ce.autoLearned),
          id: ce.id,
          topic: ce.isCloud ? "cloud" : (ce.autoLearned ? "auto" : (ce.learnedFromWeb ? "web" : "custom")),
          topicLabel: ce.topicLabel || (ce.isCloud ? "Общая база" : (ce.autoLearned ? "Авто-обучение" : (ce.learnedFromWeb ? "Из интернета" : "Ваши знания"))),
          title: ce.title || qs[0],
          answer: ce.answer,
          followup: ce.followup || "",
          sources: ce.sources || [],
          related: [],
          cosine: cos,
          lexical: bestLex,
          kwScore,
          score,
          exact,
        });
      }

      // Base trained neural prototypes (respecting optional cloud disabled_base_ids & overrides)
      let bestBaseCos = -1.0;
      let secondBaseCos = -1.0;
      const baseScores = new Float32Array(N);
      for (let r = 0; r < N; r++) {
        if (disabledSet && disabledSet.has(this.kb[r].id)) {
          baseScores[r] = -2.0;
          continue;
        }
        const c = enc.hasFeatures ? dotVec(enc.z, this.P_hat, r * Dp, Dp) : 0.0;
        baseScores[r] = c;
        if (c > bestBaseCos) {
          secondBaseCos = bestBaseCos;
          bestBaseCos = c;
        } else if (c > secondBaseCos) {
          secondBaseCos = c;
        }
      }

      // Collect top-5 base candidates + ANY base entry matching an explicit focus entity!
      const focusEntities = extractFocusEntities(text);
      const topBaseIdx = [];
      for (let k = 0; k < Math.min(5, N); k++) {
        let bi = -1;
        let bv = -1.5;
        for (let r = 0; r < N; r++) {
          if (baseScores[r] > bv && !topBaseIdx.includes(r)) {
            bv = baseScores[r];
            bi = r;
          }
        }
        if (bi >= 0) topBaseIdx.push(bi);
      }

      if (focusEntities.length > 0) {
        for (let r = 0; r < N; r++) {
          if (disabledSet && disabledSet.has(this.kb[r].id)) continue;
          if (topBaseIdx.includes(r)) continue;
          const entry = this.kb[r];
          const ov = overrides && overrides[entry.id] ? overrides[entry.id] : null;
          const titleToks = tokenizeEntities((ov && ov.title) || entry.title || "");
          if (focusEntities.some((fe) => hasWholeEntity(titleToks, fe))) {
            topBaseIdx.push(r);
          }
        }
      }

      for (const r of topBaseIdx) {
        const entry = this.kb[r];
        const ov = overrides && overrides[entry.id] ? overrides[entry.id] : null;
        candidates.push({
          isCustom: false,
          isOverridden: Boolean(ov),
          id: entry.id,
          topic: entry.topic,
          topicLabel: ov ? (this.topicLabels[entry.topic] || entry.topic) + " · ред." : (this.topicLabels[entry.topic] || entry.topic),
          title: (ov && ov.title) || entry.title,
          answer: rebrandText((ov && ov.answer) || entry.answer),
          followup: ov && ov.followup !== undefined ? rebrandText(ov.followup) : rebrandText(entry.followup || ""),
          related: entry.related || [],
          cosine: baseScores[r],
          score: baseScores[r],
          lang: entry.lang,
        });
      }

      // v2.5 Distinct-Entity Alignment & Anti-Confusion Guard!
      // Prevents e.g. "знаешь ли ты язык python/ruby" -> "rust", "php" -> "pH", "java" -> "javascript",
      // "c++" -> "запомни меня", "go" -> "hello", "kotlin" -> "запомни меня"!
      let missingEntities = [];
      let entityBoostApplied = false;
      if (focusEntities.length > 0 && candidates.length > 0) {
        const matchedAny = new Set();
        for (let i = 0; i < candidates.length; i++) {
          const c = candidates[i];
          const tToks = tokenizeEntities(c.title || "");
          const aToks = tokenizeEntities((c.answer || "").slice(0, 320));
          let titleHits = 0;
          let bodyHits = 0;
          for (let f = 0; f < focusEntities.length; f++) {
            const fe = focusEntities[f];
            if (hasWholeEntity(tToks, fe)) {
              titleHits++;
              matchedAny.add(fe);
            } else if (hasWholeEntity(aToks, fe)) {
              bodyHits++;
              matchedAny.add(fe);
            }
          }
          if (titleHits === focusEntities.length) {
            // Exact entity match in title! Preserve relative ranking between e.g. "python" vs "функция на python"
            const isShortDef = /^(?:что такое|what is|язык программирования|команды)\s+/i.test(c.title || "") || tToks.size <= focusEntities.length + 1;
            const queryLooksLikeDef = /^(?:а\s+)?(?:ты\s+)?(?:знаешь|знаеш|что такое|расскажи|объясни|слышал|кто такой|what is)(?=$|[^а-яёa-z0-9])/i.test(text.trim());
            const boost = isShortDef && queryLooksLikeDef ? 0.42 : 0.24;
            c.score = Math.min(0.99, Math.max(c.score + boost, isShortDef && queryLooksLikeDef ? 0.88 : 0.62));
            c._entityMatch = "title";
            entityBoostApplied = true;
          } else if (titleHits > 0) {
            c.score = Math.min(0.96, c.score + 0.14 * (titleHits / focusEntities.length));
            c._entityMatch = "partial";
          } else if (bodyHits > 0 && focusEntities.length === 1) {
            // Only mentioned in body, check whether title is actually about a RIVAL known entity!
            let rivalInTitle = false;
            for (const tt of tToks) {
              if (KNOWN_ENTITIES.has(tt) && !focusEntities.includes(tt)) { rivalInTitle = true; break; }
            }
            if (rivalInTitle) {
              c.score *= 0.22;
              c._entityMatch = "rival";
            } else {
              c.score = Math.min(c.score, 0.52);
              c._entityMatch = "body";
            }
          } else {
            // Candidate does NOT mention the requested focus entity at all!
            let rivalInTitle = false;
            for (const tt of tToks) {
              if (KNOWN_ENTITIES.has(tt) && !focusEntities.includes(tt)) { rivalInTitle = true; break; }
            }
            c.score = rivalInTitle ? Math.min(0.20, c.score * 0.18) : Math.min(0.28, c.score * 0.34);
            c._entityMatch = rivalInTitle ? "rival" : "miss";
          }
        }
        missingEntities = focusEntities.filter((fe) => !matchedAny.has(fe));
      }

      candidates.sort((a, b) => b.score - a.score);
      const best = candidates[0];
      const second = candidates[1] || { score: 0 };

      // Calibrated confidence (exact same formula as train.py for base entries, adjusted for entity guard)
      let confidence = 0.0;
      if (best && (best._entityMatch === "miss" || best._entityMatch === "rival")) {
        confidence = Math.min(0.26, Math.max(0, best.score));
      } else if (best && best._entityMatch === "title" && entityBoostApplied) {
        confidence = Math.min(0.99, Math.max(0.76, best.score));
      } else if (
        best &&
        best.isCustom &&
        (best.exact ||
          best.lexical >= 0.30 ||
          (best.kwScore || 0) >= 0.52 ||
          (best.lexical >= 0.20 && best.cosine >= 0.48) ||
          best.cosine >= 0.62)
      ) {
        confidence = Math.min(
          0.99,
          best.exact
            ? 0.99
            : Math.max(best.score, 0.72 * best.cosine + 0.42 * best.lexical, best.kwScore || 0)
        );
      } else if (enc.hasFeatures && best) {
        const margin = Math.max(0.0, bestBaseCos - Math.max(0, secondBaseCos));
        let cov = Math.min(1.0, 0.35 + 0.65 * enc.knownRatio);
        if (enc.knownRatio < 0.25) cov *= enc.knownRatio / 0.25;
        confidence = Math.max(0.0, Math.min(0.99, (0.82 * best.score + 0.32 * margin) * cov));
      }

      // Topic probability distribution (neural classifier head)
      const Nt = this.cfg.n_topics;
      const tLogits = new Float32Array(Nt);
      linearVec(enc.z, this.W_top, this.b_top, tLogits, Dp, Nt);
      softmaxInPlace(tLogits, Nt);
      const topicProbs = [];
      for (let i = 0; i < Nt; i++) {
        const key = this.topics[i];
        topicProbs.push({ key, label: this.topicLabels[key] || key, prob: tLogits[i] });
      }
      topicProbs.sort((a, b) => b.prob - a.prob);

      const lowThr = this.cfg.low_threshold;
      const medThr = this.cfg.med_threshold;
      let tier = "low";
      if (confidence >= medThr) tier = "high";
      else if (confidence >= lowThr) tier = "med";

      const latencyMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;

      return {
        best,
        topMatches: candidates.slice(0, 3),
        topicProbs: topicProbs.slice(0, 4),
        wordAtt: enc.wordAtt,
        knownRatio: enc.knownRatio,
        confidence,
        tier,
        focusEntities,
        missingEntities,
        thresholds: { low: lowThr, med: medThr },
        latencyMs,
      };
    }

    /**
     * Real on-device contrastive fine-tuning!
     * Optimizes a unit-norm prototype vector p in R^96 using Adam-like gradient steps
     * to pull positive query embeddings close while pushing away the top-20 hardest base negatives.
     */
    trainCustomPrototype(questions, steps) {
      const nSteps = steps || 28;
      const Dp = this.cfg.d_proj;
      const N = this.cfg.n_entries;
      const scale = this.cfg.cos_scale || 11.0;

      const posZ = [];
      for (const q of questions) {
        const e = this.encode(q);
        if (e.hasFeatures) posZ.push(e.z);
      }
      if (posZ.length === 0) {
        return {
          prototype: Array.from(new Float32Array(Dp)),
          losses: [0, 0],
          usedNeural: false,
        };
      }

      // Initialize prototype at L2-normalized centroid of positive phrasings
      let p = new Float32Array(Dp);
      for (const z of posZ) for (let j = 0; j < Dp; j++) p[j] += z[j];
      p = l2Normalize(p);

      // Select top-20 hardest existing base prototypes to push away safely
      const negSims = [];
      for (let r = 0; r < N; r++) {
        negSims.push({ r, sim: dotVec(p, this.P_hat, r * Dp, Dp) });
      }
      negSims.sort((a, b) => b.sim - a.sim);
      const hardNegs = negSims.slice(0, 20).map((o) => o.r);

      const m = new Float32Array(Dp);
      const v = new Float32Array(Dp);
      const lr = 0.08;
      const losses = [];

      for (let t = 1; t <= nSteps; t++) {
        const grad = new Float32Array(Dp);
        let totalLoss = 0.0;

        for (const z of posZ) {
          // InfoNCE over [pos_prototype, hard_negatives...]
          const K = 1 + hardNegs.length;
          const logits = new Float32Array(K);
          logits[0] = scale * dotVec(z, p, 0, Dp);
          for (let k = 0; k < hardNegs.length; k++) {
            logits[k + 1] = scale * dotVec(z, this.P_hat, hardNegs[k] * Dp, Dp);
          }
          softmaxInPlace(logits, K);
          totalLoss += -Math.log(Math.max(1e-8, logits[0]));
          const dLogit0 = (logits[0] - 1.0) * scale / posZ.length;
          for (let j = 0; j < Dp; j++) grad[j] += dLogit0 * z[j];
        }

        // Mild repulsion from hardest negatives directly on the hypersphere
        const repW = 0.18;
        for (let k = 0; k < Math.min(8, hardNegs.length); k++) {
          const off = hardNegs[k] * Dp;
          const s = dotVec(p, this.P_hat, off, Dp);
          if (s > 0.25) {
            totalLoss += repW * (s - 0.25) * (s - 0.25);
            const c = 2.0 * repW * (s - 0.25);
            for (let j = 0; j < Dp; j++) grad[j] += c * this.P_hat[off + j];
          }
        }
        losses.push(Number((totalLoss / posZ.length).toFixed(4)));

        // Riemannian projection of gradient onto tangent space of unit sphere + Adam step
        const gDotP = dotVec(grad, p, 0, Dp);
        const bc1 = 1 - Math.pow(0.9, t);
        const bc2 = 1 - Math.pow(0.999, t);
        for (let j = 0; j < Dp; j++) {
          const g = grad[j] - gDotP * p[j];
          m[j] = 0.9 * m[j] + 0.1 * g;
          v[j] = 0.999 * v[j] + 0.001 * g * g;
          p[j] -= lr * (m[j] / bc1) / (Math.sqrt(v[j] / bc2) + 1e-8);
        }
        p = l2Normalize(p);
      }

      return {
        prototype: Array.from(p, (x) => Math.round(x * 1e5) / 1e5),
        losses,
        usedNeural: true,
      };
    }
  }

  // ============================================================================
  // 2. BPE Tokenizer & Mini-GPT Decoder-Only Causal Transformer
  // ============================================================================
  class BPETokenizerJS {
    constructor(tokData, cfg) {
      this.vocab = tokData.vocab;
      this.tok2id = new Map();
      for (let i = 0; i < this.vocab.length; i++) this.tok2id.set(this.vocab[i], i);
      this.mergeRank = new Map();
      for (let i = 0; i < tokData.merges.length; i++) {
        const pair = tokData.merges[i];
        this.mergeRank.set(pair[0] + "\u0000" + pair[1], i);
      }
      this.spaceMark = cfg.space_mark || "▁";
      this.specialSet = new Set(["<PAD>", "<BOS>", "<EOS>", "<USER>", "<BOT>"]);
      this.cfg = cfg;
    }

    encodePlain(text) {
      const clean = String(text || "").trim().replace(/ё/g, "е").replace(/\s+/g, " ");
      if (!clean) return [];
      const ids = [];
      const parts = clean.split(" ");
      for (let pi = 0; pi < parts.length; pi++) {
        const piece = this.spaceMark + parts[pi];
        const syms = [];
        for (const ch of piece) {
          if (this.tok2id.has(ch)) syms.push(ch);
        }
        if (syms.length === 0) continue;
        while (syms.length >= 2) {
          let bestRank = Infinity;
          let bestI = -1;
          for (let i = 0; i < syms.length - 1; i++) {
            const r = this.mergeRank.get(syms[i] + "\u0000" + syms[i + 1]);
            if (r !== undefined && r < bestRank) {
              bestRank = r;
              bestI = i;
            }
          }
          if (bestI < 0) break;
          syms.splice(bestI, 2, syms[bestI] + syms[bestI + 1]);
        }
        for (let i = 0; i < syms.length; i++) ids.push(this.tok2id.get(syms[i]));
      }
      return ids;
    }

    encodePrompt(question) {
      const qIds = this.encodePlain(String(question || "").toLowerCase());
      const cap = Math.max(4, this.cfg.max_seq - 4);
      const trimmed = qIds.length > cap ? qIds.slice(0, cap) : qIds;
      return [this.cfg.user_id, ...trimmed, this.cfg.bot_id];
    }

    tokenPiece(id) {
      if (id < 0 || id >= this.vocab.length) return "";
      const t = this.vocab[id];
      if (this.specialSet.has(t)) return "";
      return t.split(this.spaceMark).join(" ");
    }

    tokenDisplay(id) {
      if (id < 0 || id >= this.vocab.length) return "?";
      return this.vocab[id];
    }

    decode(ids) {
      let s = "";
      for (let i = 0; i < ids.length; i++) s += this.tokenPiece(ids[i]);
      return s.trim();
    }
  }

  class MiniGPTEngine {
    constructor(gptData) {
      this.cfg = gptData.config;
      this.tokenizer = new BPETokenizerJS(gptData.tokenizer, this.cfg);
      const w = gptData.weights;

      this.W_tok = dequantizeTensor(w.W_tok);
      this.W_pos = dequantizeTensor(w.W_pos);
      this.ln_f_gamma = dequantizeTensor(w.ln_f_gamma);
      this.ln_f_beta = dequantizeTensor(w.ln_f_beta);
      this.b_lm = dequantizeTensor(w.b_lm);

      this.layers = [];
      for (let l = 0; l < this.cfg.n_layers; l++) {
        this.layers.push({
          ln1_g: dequantizeTensor(w[`l${l}_ln1_gamma`]),
          ln1_b: dequantizeTensor(w[`l${l}_ln1_beta`]),
          W_qkv: dequantizeTensor(w[`l${l}_W_qkv`]),
          b_qkv: dequantizeTensor(w[`l${l}_b_qkv`]),
          W_o: dequantizeTensor(w[`l${l}_W_o`]),
          b_o: dequantizeTensor(w[`l${l}_b_o`]),
          ln2_g: dequantizeTensor(w[`l${l}_ln2_gamma`]),
          ln2_b: dequantizeTensor(w[`l${l}_ln2_beta`]),
          W_ff1: dequantizeTensor(w[`l${l}_W_ff1`]),
          b_ff1: dequantizeTensor(w[`l${l}_b_ff1`]),
          W_ff2: dequantizeTensor(w[`l${l}_W_ff2`]),
          b_ff2: dequantizeTensor(w[`l${l}_b_ff2`]),
        });
      }
      this.dHead = this.cfg.d_model / this.cfg.n_heads;
      this.invSqrtDh = 1.0 / Math.sqrt(this.dHead);
    }

    /**
     * Exact forward pass returning last-position logits (Float32Array of size vocab_size).
     */
    forwardLastLogits(seq) {
      const D = this.cfg.d_model;
      const H = this.cfg.n_heads;
      const dh = this.dHead;
      const Dff = this.cfg.d_ff;
      const V = this.cfg.vocab_size;
      const maxSeq = this.cfg.max_seq;
      const start = Math.max(0, seq.length - maxSeq);
      const T = seq.length - start;

      // Token + positional embedding: x (T x D)
      let x = new Float32Array(T * D);
      for (let t = 0; t < T; t++) {
        const tid = seq[start + t];
        const tOff = tid * D;
        const pOff = t * D;
        const xOff = t * D;
        for (let j = 0; j < D; j++) {
          x[xOff + j] = this.W_tok[tOff + j] + this.W_pos[pOff + j];
        }
      }

      const lnBuf = new Float32Array(D);
      const qkvAll = new Float32Array(T * 3 * D);
      const ctxBuf = new Float32Array(D);
      const outBuf = new Float32Array(D);
      const ff1Buf = new Float32Array(Dff);
      const ff2Buf = new Float32Array(D);
      const scores = new Float32Array(T);

      for (let l = 0; l < this.cfg.n_layers; l++) {
        const ly = this.layers[l];
        // LN1 + QKV for all positions
        for (let t = 0; t < T; t++) {
          const xView = x.subarray(t * D, (t + 1) * D);
          layerNormVec(xView, ly.ln1_g, ly.ln1_b, lnBuf, 1e-5);
          const qkvView = qkvAll.subarray(t * 3 * D, (t + 1) * 3 * D);
          linearVec(lnBuf, ly.W_qkv, ly.b_qkv, qkvView, D, 3 * D);
        }

        const xMid = new Float32Array(T * D);
        // Multi-head causal self-attention
        for (let t = 0; t < T; t++) {
          ctxBuf.fill(0);
          const qBase = t * 3 * D;
          for (let h = 0; h < H; h++) {
            const hOff = h * dh;
            for (let s = 0; s <= t; s++) {
              const kBase = s * 3 * D + D + hOff;
              let dot = 0.0;
              for (let d = 0; d < dh; d++) {
                dot += qkvAll[qBase + hOff + d] * qkvAll[kBase + d];
              }
              scores[s] = dot * this.invSqrtDh;
            }
            softmaxInPlace(scores, t + 1);
            for (let s = 0; s <= t; s++) {
              const p = scores[s];
              const vBase = s * 3 * D + 2 * D + hOff;
              for (let d = 0; d < dh; d++) {
                ctxBuf[hOff + d] += p * qkvAll[vBase + d];
              }
            }
          }
          linearVec(ctxBuf, ly.W_o, ly.b_o, outBuf, D, D);
          const off = t * D;
          for (let j = 0; j < D; j++) xMid[off + j] = x[off + j] + outBuf[j];
        }

        // LN2 + FFN residual (on last layer we only strictly need last token t = T - 1!)
        const tStart = l === this.cfg.n_layers - 1 ? T - 1 : 0;
        const xNext = new Float32Array(T * D);
        for (let t = tStart; t < T; t++) {
          const xmView = xMid.subarray(t * D, (t + 1) * D);
          layerNormVec(xmView, ly.ln2_g, ly.ln2_b, lnBuf, 1e-5);
          linearVec(lnBuf, ly.W_ff1, ly.b_ff1, ff1Buf, D, Dff);
          for (let j = 0; j < Dff; j++) ff1Buf[j] = gelu(ff1Buf[j]);
          linearVec(ff1Buf, ly.W_ff2, ly.b_ff2, ff2Buf, Dff, D);
          const off = t * D;
          for (let j = 0; j < D; j++) xNext[off + j] = xMid[off + j] + ff2Buf[j];
        }
        x = xNext;
      }

      // Final LayerNorm + Weight-Tied LM head for last position
      const lastX = x.subarray((T - 1) * D, T * D);
      layerNormVec(lastX, this.ln_f_gamma, this.ln_f_beta, lnBuf, 1e-5);
      const logits = new Float32Array(V);
      for (let v = 0; v < V; v++) {
        const off = v * D;
        let s = this.b_lm[v];
        for (let j = 0; j < D; j++) s += lnBuf[j] * this.W_tok[off + j];
        logits[v] = s;
      }
      return logits;
    }

    sampleStep(seq, opts) {
      const temperature = opts.temperature !== undefined ? opts.temperature : 0.35;
      const topK = opts.topK !== undefined ? opts.topK : 12;
      const topP = opts.topP !== undefined ? opts.topP : 0.9;
      const V = this.cfg.vocab_size;

      const logits = this.forwardLastLogits(seq);
      logits[this.cfg.pad_id] = -1e9;
      logits[this.cfg.bos_id] = -1e9;
      logits[this.cfg.user_id] = -1e9;
      logits[this.cfg.bot_id] = -1e9;
      if (opts.ignoreEos) {
        logits[this.cfg.eos_id] = -1e9;
      }

      // Gentle repetition penalty on recent window when generating long sequences (> 28 tokens)
      const repPenalty = opts.repPenalty || (seq.length >= this.cfg.max_seq - 4 ? 1.14 : 1.0);
      if (repPenalty > 1.0 && seq.length > 8) {
        const winStart = Math.max(0, seq.length - 36);
        for (let wi = winStart; wi < seq.length; wi++) {
          const tid = seq[wi];
          if (tid <= 4) continue;
          if (logits[tid] > 0) logits[tid] /= repPenalty;
          else logits[tid] *= repPenalty;
        }
      }

      // Raw temperature-scaled softmax for inspection
      const effTemp = Math.max(0.05, temperature);
      const probs = new Float32Array(V);
      for (let i = 0; i < V; i++) probs[i] = logits[i] / effTemp;
      softmaxInPlace(probs, V);

      // Extract top candidates sorted by probability
      const indexed = [];
      for (let i = 0; i < V; i++) {
        if (probs[i] > 1e-6) indexed.push({ id: i, prob: probs[i] });
      }
      indexed.sort((a, b) => b.prob - a.prob);

      const top5 = indexed.slice(0, 5).map((item) => ({
        id: item.id,
        label: this.tokenizer.tokenDisplay(item.id),
        prob: item.prob,
      }));

      let chosen = indexed[0] || { id: this.cfg.eos_id, prob: 1.0 };
      if (temperature > 0.06 && indexed.length > 1) {
        // Apply Top-K
        let pool = topK > 0 ? indexed.slice(0, topK) : indexed;
        // Apply Top-P (nucleus)
        if (topP > 0 && topP < 1.0) {
          const nuc = [];
          let cum = 0.0;
          for (let i = 0; i < pool.length; i++) {
            nuc.push(pool[i]);
            cum += pool[i].prob;
            if (cum >= topP) break;
          }
          pool = nuc;
        }
        let sum = 0.0;
        for (let i = 0; i < pool.length; i++) sum += pool[i].prob;
        let r = Math.random() * sum;
        for (let i = 0; i < pool.length; i++) {
          r -= pool[i].prob;
          if (r <= 0) {
            chosen = pool[i];
            break;
          }
        }
      }

      return {
        tokenId: chosen.id,
        isEos: chosen.id === this.cfg.eos_id,
        piece: this.tokenizer.tokenPiece(chosen.id),
        label: this.tokenizer.tokenDisplay(chosen.id),
        prob: chosen.prob,
        top5,
      };
    }

    async generateStream(question, opts, onToken, signal) {
      const options = opts || {};
      const MAX_LIMIT = 10000;
      const MAX_TRACE = 160;
      const maxNew = Math.min(MAX_LIMIT, Math.max(8, Math.round(Number(options.maxTokens) || 60)));
      const seq = this.tokenizer.encodePrompt(question);
      const promptLen = seq.length;
      const trace = [];
      const genIds = [];
      let textSoFar = "";
      let probSum = 0;
      const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
      let lastPaint = 0;
      let stoppedBy = "max_tokens";

      for (let step = 0; step < maxNew; step++) {
        if (signal && signal.aborted) {
          stoppedBy = "aborted";
          break;
        }

        // Uses sliding-window attention in forwardLastLogits when seq.length > max_seq (supports up to 10,000 tokens!)
        const res = this.sampleStep(seq, options);
        if (res.isEos && !options.ignoreEos) {
          stoppedBy = "eos";
          break;
        }

        seq.push(res.tokenId);
        // Keep backing seq array bounded to 2*max_seq so memory stays O(1) even at 10,000 tokens
        if (seq.length > this.cfg.max_seq * 2) {
          seq.splice(0, seq.length - this.cfg.max_seq);
        }
        genIds.push(res.tokenId);
        probSum += Number(res.prob) || 0;
        textSoFar += res.piece;

        if (trace.length < MAX_TRACE) {
          trace.push({
            id: res.tokenId,
            label: res.label,
            piece: res.piece,
            prob: res.prob,
            top5: res.top5,
          });
        }

        const now = typeof performance !== "undefined" ? performance.now() : Date.now();
        // Smooth per-token stream on short outputs; throttled UI repaint on huge outputs (up to 10k tokens)
        if (onToken && (step < 80 || now - lastPaint >= 85 || step === maxNew - 1)) {
          lastPaint = now;
          onToken(rebrandText(textSoFar.trim()), res, step + 1, maxNew);
        }

        // Yield to event loop so Android WebView repaints & Stop button reacts immediately
        if (step < 120) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        } else if (step % 2 === 0) {
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }

      const elapsedMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
      const finalText = rebrandText(textSoFar.trim());
      const avgProb = genIds.length > 0 ? probSum / genIds.length : 0;
      const coherence = assessGptCoherence(finalText, { avgProb, temperature: options.temperature });
      return {
        text: finalText,
        tokens: genIds.length,
        maxTokens: maxNew,
        promptTokens: promptLen,
        elapsedMs,
        tokPerSec: elapsedMs > 0 ? (genIds.length / (elapsedMs / 1000)) : 0,
        avgProb,
        coherence,
        trace,
        traceTruncated: genIds.length > MAX_TRACE,
        slidingWindowUsed: (promptLen + genIds.length) > this.cfg.max_seq,
        stoppedBy,
      };
    }

    generateSync(question, opts) {
      const options = opts || {};
      const MAX_LIMIT = 10000;
      const MAX_TRACE = 160;
      const maxNew = Math.min(MAX_LIMIT, Math.max(8, Math.round(Number(options.maxTokens) || 60)));
      const seq = this.tokenizer.encodePrompt(question);
      const promptLen = seq.length;
      const genIds = [];
      const trace = [];
      let textOut = "";
      let stoppedBy = "max_tokens";
      const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
      for (let step = 0; step < maxNew; step++) {
        const res = this.sampleStep(seq, options);
        if (res.isEos && !options.ignoreEos) {
          stoppedBy = "eos";
          break;
        }
        seq.push(res.tokenId);
        if (seq.length > this.cfg.max_seq * 2) {
          seq.splice(0, seq.length - this.cfg.max_seq);
        }
        genIds.push(res.tokenId);
        textOut += res.piece;
        if (trace.length < MAX_TRACE) {
          trace.push({ id: res.tokenId, label: res.label, prob: res.prob });
        }
      }
      const elapsedMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
      const finalText = rebrandText(textOut.trim());
      const avgProb = trace.length > 0 ? trace.reduce((s, x) => s + (x.prob || 0), 0) / trace.length : 0.5;
      const coherence = assessGptCoherence(finalText, { avgProb, temperature: options.temperature });
      return {
        text: finalText,
        tokens: genIds.length,
        elapsedMs,
        tokPerSec: elapsedMs > 0 ? (genIds.length / (elapsedMs / 1000)) : 0,
        avgProb,
        coherence,
        trace,
        traceTruncated: genIds.length > MAX_TRACE,
        slidingWindowUsed: (promptLen + genIds.length) > this.cfg.max_seq,
        stoppedBy,
      };
    }
  }

  root.IskraNeural = {
    normalizeText,
    tokenizeWords,
    wordSubwords,
    canonicalizeEntityText,
    tokenizeEntities,
    extractFocusEntities,
    hasWholeEntity,
    rebrandText,
    assessGptCoherence,
    assessGptRelevance,
    isDisambiguationText,
    KNOWN_ENTITIES,
    SemanticEncoderEngine,
    MiniGPTEngine,
  };
})(typeof window !== "undefined" ? window : globalThis);
