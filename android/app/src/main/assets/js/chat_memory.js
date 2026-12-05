/**
 * illsuion gpt — Persistent User Profile & Multi-Turn Chat Memory Engine (v2.5)
 * -----------------------------------------------------------------------------
 * Fixes "amnesia between messages" across Hybrid, GPT, and API modes:
 *   1. Automatically extracts personal facts from natural Russian conversation
 *      (имя, возраст, город, профессия/учёба, любимый язык, изучаемые темы,
 *       проекты, интересы, антипатии, явные «запомни что…»).
 *   2. Maintains a per-chat sliding topic/entity stack (activeTopics, lastQuery,
 *      lastAnswer, lastIntent, lastEntities) persisted right inside each chat in IndexedDB.
 *   3. Resolves Russian pronouns & elliptical follow-ups ("а что он умеет?",
 *      "чем он лучше rust?", "а go?", "объясни проще", "приведи пример", "подробнее").
 *   4. Answers meta-memory questions ("что ты обо мне помнишь?", "о чём мы говорили?",
 *      "что я только что спросил?", "ты помнишь …?") offline with exact quotes.
 *   5. Handles casual Russian emotions/slang/smalltalk ("ой бляя", "бред", "лол",
 *      "круто", "как дела") gracefully offline without gibberish or wrong DB cards.
 *   6. Builds a compact memory block for external Free LLM API system prompts.
 */
(function (root) {
  "use strict";

  const MAX_TOPICS = 12;
  const MAX_LIST = 24;

  function emptyGlobalMemory() {
    return {
      name: "",
      age: "",
      city: "",
      role: "",
      favLang: "",
      learning: [],
      usesLang: [],
      likes: [],
      dislikes: [],
      projects: [],
      notes: [],
      updatedAt: 0,
    };
  }

  function ensureGlobalMemory(raw) {
    const base = emptyGlobalMemory();
    if (!raw || typeof raw !== "object") return base;
    base.name = String(raw.name || "").trim();
    base.age = String(raw.age || "").trim();
    base.city = String(raw.city || "").trim();
    base.role = String(raw.role || "").trim();
    base.favLang = String(raw.favLang || "").trim();
    for (const k of ["learning", "usesLang", "likes", "dislikes", "projects", "notes"]) {
      base[k] = Array.isArray(raw[k]) ? raw[k].map((s) => String(s || "").trim()).filter(Boolean).slice(0, MAX_LIST) : [];
    }
    base.updatedAt = Number(raw.updatedAt) || 0;
    return base;
  }

  function ensureChatMemory(chat) {
    if (!chat) return { activeTopics: [], lastQuery: "", lastAnswer: "", lastEntryId: null, lastIntent: "", lastEntities: [], facts: [] };
    if (!chat.memory || typeof chat.memory !== "object") {
      chat.memory = {
        activeTopics: [],
        lastQuery: "",
        lastAnswer: "",
        lastEntryId: chat.lastEntryId || null,
        lastIntent: "",
        lastEntities: [],
        facts: [],
      };
    }
    if (!Array.isArray(chat.memory.activeTopics)) chat.memory.activeTopics = [];
    if (!Array.isArray(chat.memory.lastEntities)) chat.memory.lastEntities = [];
    if (!Array.isArray(chat.memory.facts)) chat.memory.facts = [];
    return chat.memory;
  }

  function cleanVal(s, maxLen) {
    return String(s || "")
      .replace(/^[\s,:;—–-]+/, "")
      .replace(/[\s.!?,;:]+$/, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen || 90);
  }

  function addUnique(arr, val) {
    const v = cleanVal(val, 90);
    if (!v || v.length < 2) return false;
    const low = v.toLowerCase();
    if (arr.some((x) => x.toLowerCase() === low)) return false;
    arr.unshift(v);
    if (arr.length > MAX_LIST) arr.length = MAX_LIST;
    return true;
  }

  function isQuestionLike(raw) {
    const s = String(raw || "").trim().toLowerCase();
    if (s.includes("?")) return true;
    return /^(?:что|кто|где|когда|почему|зачем|как|какой|какая|какие|сколько|знаешь|ты знаешь|умеешь|можешь|подскажи|расскажи|объясни|покажи|напиши|сравни|переведи|придумай|сочини|посоветуй|реши|помоги|найди|помнишь|ты помнишь|скажи|сделай)(?=$|[^а-яёa-z0-9])/.test(s);
  }

  /**
   * Extract personal / conversational facts from a user message.
   * Returns { added: string[], pureStatement: boolean, changed: boolean }.
   */
  function extractAndStoreFacts(rawText, chat, globalMem) {
    const text = String(rawText || "").trim();
    if (!text || text.length < 4 || text.startsWith("/")) {
      return { added: [], pureStatement: false, changed: false };
    }
    // Skip explicit "запомни: X = Y" KB teaching syntax (handled by app.js)
    if (/^запомни\s*[:\-]\s*.+=.+/i.test(text)) {
      return { added: [], pureStatement: false, changed: false };
    }

    const gm = ensureGlobalMemory(globalMem);
    const cm = ensureChatMemory(chat);
    const added = [];
    const low = text.toLowerCase().replace(/ё/g, "е");
    const looksQ = isQuestionLike(text);

    // Don't extract facts from questions about user ("как меня зовут?", "сколько мне лет?")
    if (/^(?:как меня зовут|кто я|сколько мне лет|где я живу|какой мой|что я (?:люблю|учу|изучаю|делаю)|что ты обо мне)/.test(low)) {
      return { added: [], pureStatement: false, changed: false };
    }

    // 1. Explicit "запомни, что ..." / "учти, что ..."
    const mNote = text.match(/^(?:запомни|учти|имей в виду)[,:]?\s+(?:что\s+)?(.{4,140})$/i);
    if (mNote && !mNote[1].includes("=")) {
      const nv = cleanVal(mNote[1], 130);
      if (nv && addUnique(gm.notes, nv)) {
        addUnique(cm.facts, nv);
        added.push(`заметка: «${nv}»`);
      }
    }

    // 2. Name
    const mName = text.match(/(?:^|[,!. ]\s*)(?:меня зовут|мо[её] имя|зови меня|можешь звать меня)\s+([А-ЯЁA-Zа-яёa-z][А-ЯЁA-Zа-яёa-z0-9_-]{1,28})/i);
    if (mName) {
      const nm = mName[1].charAt(0).toUpperCase() + mName[1].slice(1);
      if (nm.toLowerCase() !== "как" && nm.toLowerCase() !== "кто" && gm.name !== nm) {
        gm.name = nm;
        added.push(`имя: **${nm}**`);
      }
    }

    // 3. Age
    const mAge = text.match(/(?:^|[,!. ]\s*)мне\s+(\d{1,2})\s*(?:лет|год|года)(?=$|[^а-яёa-z0-9])/i);
    if (mAge) {
      const a = Number(mAge[1]);
      if (a >= 5 && a <= 110 && gm.age !== String(a)) {
        gm.age = String(a);
        added.push(`возраст: **${a}**`);
      }
    }

    // 4. City / country
    const mCity = text.match(/(?:^|[,!. ]\s*)(?:я живу в|я сейчас в|я родом из|я из города|я из)\s+(?:городе\s+)?([А-ЯЁA-Zа-яёa-z-]{3,32}(?:\s+[А-ЯЁA-Zа-яёa-z-]{2,20})?)(?=$|[.,!?;]|\s+и\s)/i);
    if (mCity && !/^(?:этого|того|всех|них|интернета|россии\s+или)/i.test(mCity[1]) && !looksQ) {
      const ct = cleanVal(mCity[1], 40);
      if (ct && !/^(?:дома|сети|школы|работы|чата)$/i.test(ct) && gm.city !== ct) {
        gm.city = ct;
        added.push(`город/место: **${ct}**`);
      }
    }

    // 5. Favorite programming language
    const mFav = text.match(/(?:мой любимый язык(?:\s+программирования)?|любимый язык)\s*(?:—|-|:|это)?\s*([A-Za-zА-Яа-яЁё0-9+#._-]{1,28})/i);
    if (mFav && !looksQ) {
      const fl = cleanVal(mFav[1], 30);
      if (fl && !/^(?:какой|что|кто)$/i.test(fl) && gm.favLang !== fl) {
        gm.favLang = fl;
        added.push(`любимый язык: **${fl}**`);
      }
    }

    // 6. Learning / studying
    const mLearn = text.match(/(?:^|[,!. ]\s*)я\s+(?:сейчас\s+)?(?:учу|изучаю|осваиваю|разбираюсь в)\s+([^.,!?;]{2,55}?)(?=$|[.,!?;]|\s+(?:и\s+(?:делаю|пишу|создаю|хочу)|но\s|а\s))/i);
    if (mLearn && !looksQ) {
      const lv = cleanVal(mLearn[1], 55);
      if (lv && addUnique(gm.learning, lv)) {
        addUnique(cm.facts, `изучает ${lv}`);
        added.push(`изучаете: **${lv}**`);
      }
    }

    // 7. Programming / writing in language
    const mUses = text.match(/(?:^|[,!. ]\s*)я\s+(?:обычно\s+|сейчас\s+)?(?:пишу|кожу|кодю|программирую|разрабатываю)\s+на\s+([A-Za-zА-Яа-яЁё0-9+#._-]{1,30}(?:\s+и\s+[A-Za-zА-Яа-яЁё0-9+#._-]{1,25})?)/i);
    if (mUses && !looksQ) {
      const uv = cleanVal(mUses[1], 45);
      if (uv && addUnique(gm.usesLang, uv)) {
        addUnique(cm.facts, `пишет на ${uv}`);
        added.push(`пишете на: **${uv}**`);
      }
    }

    // 8. Project
    const mProj = text.match(/(?:^|[,!. ]\s*)(?:я\s+(?:сейчас\s+)?(?:делаю|создаю|пишу|разрабатываю)\s+(?:свой\s+|свою\s+|сво[её]\s+)?((?:игру|сайт|бота|телеграм[- ]?бота|приложение|проект|нейросеть|ии|сервер|скрипт|программу|мод|движок)[^.,!?;]{0,55})|мой проект\s*(?:—|-|:|это)?\s*([^.,!?;]{3,65}))/i);
    if (mProj && !looksQ) {
      const pv = cleanVal(mProj[1] || mProj[2], 65);
      if (pv && addUnique(gm.projects, pv)) {
        addUnique(cm.facts, `проект: ${pv}`);
        added.push(`проект: **${pv}**`);
      }
    }

    // 9. Role / occupation
    const mRole = text.match(/(?:^|[,!. ]\s*)я\s+(?:работаю|учусь на)\s+([^.,!?;]{3,45})/i);
    if (mRole && !looksQ) {
      const rv = cleanVal(mRole[1], 45);
      if (rv && gm.role !== rv) {
        gm.role = rv;
        added.push(`занятие: **${rv}**`);
      }
    }

    // 10. Likes / dislikes
    const mDis = text.match(/(?:^|[,!. ]\s*)я\s+(?:не люблю|ненавижу|терпеть не могу)\s+([^.,!?;]{2,50})/i);
    if (mDis && !looksQ) {
      const dv = cleanVal(mDis[1], 50);
      if (dv && addUnique(gm.dislikes, dv)) added.push(`не нравится: **${dv}**`);
    } else {
      const mLike = text.match(/(?:^|[,!. ]\s*)(?:я\s+(?:очень\s+)?(?:люблю|обожаю)|мне\s+(?:очень\s+)?нрав(?:ится|ятся))\s+([^.,!?;]{2,50})/i);
      if (mLike && !looksQ) {
        const lk = cleanVal(mLike[1], 50);
        if (lk && !/^(?:когда\s+ты|как\s+ты)/i.test(lk) && addUnique(gm.likes, lk)) {
          added.push(`нравится: **${lk}**`);
        }
      }
    }

    const changed = added.length > 0;
    if (changed) gm.updatedAt = Date.now();
    // Write back into provided globalMem object
    if (globalMem && typeof globalMem === "object") Object.assign(globalMem, gm);

    const pureStatement = changed && !looksQ && text.length <= 160 && !/(?:^|[^а-яёa-z0-9])(?:расскажи|объясни|помоги|подскажи|напиши|сравни|покажи|сделай|найди)(?=$|[^а-яёa-z0-9])/i.test(low);
    return { added, pureStatement, changed };
  }

  /**
   * Record a completed turn into chat.memory so follow-ups know the active topic(s).
   */
  function recordTurn(chat, info) {
    if (!chat || !info) return;
    const cm = ensureChatMemory(chat);
    cm.lastQuery = String(info.query || cm.lastQuery || "").slice(0, 400);
    cm.lastAnswer = String(info.answer || "").slice(0, 2200);
    if (info.entryId) cm.lastEntryId = info.entryId;
    if (info.intent) cm.lastIntent = info.intent;

    const ents = Array.isArray(info.entities) ? info.entities.filter(Boolean) : [];
    if (ents.length) cm.lastEntities = ents.slice(0, 5);

    const topicsToPush = Array.isArray(info.topics) ? info.topics : [];
    for (let i = topicsToPush.length - 1; i >= 0; i--) {
      const tp = topicsToPush[i];
      if (!tp || !tp.label) continue;
      const cleanLbl = cleanTopicLabel(tp.label);
      if (!cleanLbl || /^(?:привет|пока|спасибо|как дела|запомни меня|кто ты|hello|bye)$/i.test(cleanLbl)) continue;
      const key = cleanLbl.toLowerCase();
      cm.activeTopics = cm.activeTopics.filter((x) => x.label.toLowerCase() !== key);
      cm.activeTopics.unshift({
        label: cleanLbl,
        entity: tp.entity || cleanLbl.toLowerCase(),
        entryId: tp.entryId || null,
        ts: Date.now(),
      });
    }
    if (cm.activeTopics.length > MAX_TOPICS) cm.activeTopics.length = MAX_TOPICS;
  }

  function cleanTopicLabel(rawTitle) {
    return String(rawTitle || "")
      .replace(/^(?:что такое|кто такой|кто такая|как работает|как работают|как сделать|как настроить|расскажи про|язык программирования|команды|основы|what is)\s+/i, "")
      .replace(/[?!.]+$/, "")
      .trim();
  }

  function countGlobalFacts(gm) {
    const m = ensureGlobalMemory(gm);
    return (
      (m.name ? 1 : 0) + (m.age ? 1 : 0) + (m.city ? 1 : 0) + (m.role ? 1 : 0) + (m.favLang ? 1 : 0) +
      m.learning.length + m.usesLang.length + m.likes.length + m.dislikes.length + m.projects.length + m.notes.length
    );
  }

  function formatMemorySummary(chat, globalMem) {
    const m = ensureGlobalMemory(globalMem);
    const cm = ensureChatMemory(chat);
    const lines = [];
    if (m.name) lines.push(`- **Имя:** ${m.name}`);
    if (m.age) lines.push(`- **Возраст:** ${m.age}`);
    if (m.city) lines.push(`- **Город / место:** ${m.city}`);
    if (m.role) lines.push(`- **Занятие:** ${m.role}`);
    if (m.favLang) lines.push(`- **Любимый язык:** ${m.favLang}`);
    if (m.learning.length) lines.push(`- **Изучаете:** ${m.learning.join(", ")}`);
    if (m.usesLang.length) lines.push(`- **Пишете на:** ${m.usesLang.join(", ")}`);
    if (m.projects.length) lines.push(`- **Проекты:** ${m.projects.join("; ")}`);
    if (m.likes.length) lines.push(`- **Нравится:** ${m.likes.join(", ")}`);
    if (m.dislikes.length) lines.push(`- **Не нравится:** ${m.dislikes.join(", ")}`);
    if (m.notes.length) lines.push(`- **Заметки:** ${m.notes.map((n) => `«${n}»`).join("; ")}`);

    let out = "**🧠 Моя память**\n\n";
    if (lines.length) {
      out += "**О вас (сохраняется между чатами в IndexedDB):**\n" + lines.join("\n") + "\n\n";
    } else {
      out += "О вас пока ничего не сохранено. Просто напишите в чате, например: *«меня зовут Алекс, я учу Python и делаю бота»* — я запомню автоматически!\n\n";
    }

    if (cm.activeTopics.length) {
      out += `**Темы этого чата (${cm.activeTopics.length}):** ${cm.activeTopics.map((t) => `\`${t.label}\``).join(" → ")}\n\n`;
    } else {
      out += "В этом чате пока не обсуждались конкретные темы.\n\n";
    }

    const userTurns = chat && Array.isArray(chat.messages) ? chat.messages.filter((x) => x.role === "user").length : 0;
    out += `*Сообщений в этом чате: **${userTurns}**. Чтобы очистить память о себе, напишите: \`забудь всё обо мне\`.*`;
    return out;
  }

  /**
   * Handle direct meta-memory queries offline with exact accuracy!
   * Returns { handled: true, text, clearGlobal?: boolean } or null.
   */
  function answerMemoryQuery(rawText, chat, globalMem) {
    const text = String(rawText || "").trim();
    const low = text.toLowerCase().replace(/ё/g, "е").replace(/[?!.]+$/g, "").trim();
    const gm = ensureGlobalMemory(globalMem);
    const cm = ensureChatMemory(chat);
    const msgs = chat && Array.isArray(chat.messages) ? chat.messages : [];
    // Previous user messages (exclude current message if already pushed)
    const prevUserMsgs = msgs
      .filter((m) => m.role === "user" && m.text && m.text.trim() !== text)
      .slice(-40);
    const prevBotMsgs = msgs.filter((m) => m.role === "bot" && m.text && !m.streaming).slice(-20);

    // /memory or "что ты обо мне помнишь"
    if (
      /^\/memory\b/.test(low) ||
      /^(?:что ты (?:обо мне |про меня )?(?:помнишь|знаешь)|покажи (?:мою )?память|моя память|кто я такой|кто я)$/.test(low)
    ) {
      return { handled: true, text: formatMemorySummary(chat, gm), kind: "memory_summary" };
    }

    // Clear user profile
    if (/^(?:забудь вс[её] обо мне|забудь меня|очисти память обо мне|удали мою память|\/memory\s+clear)$/.test(low)) {
      return {
        handled: true,
        clearGlobal: true,
        text: "Готово — очистил все сохранённые факты о вас (база знаний и чаты не тронуты).",
        kind: "memory_clear",
      };
    }

    // Specific personal fact queries
    if (/^(?:как меня зовут|мо[её] имя|ты помнишь мо[её] имя|помнишь как меня зовут)$/.test(low)) {
      return {
        handled: true,
        text: gm.name
          ? `Вас зовут **${gm.name}**!`
          : "Вы пока не называли своё имя. Напишите, например: *«меня зовут Артём»* — и я запомню.",
        kind: "memory_fact",
      };
    }
    if (/^(?:сколько мне лет|мой возраст|ты помнишь сколько мне лет)$/.test(low)) {
      return {
        handled: true,
        text: gm.age ? `Вы говорили, что вам **${gm.age}**!` : "Вы пока не говорили свой возраст.",
        kind: "memory_fact",
      };
    }
    if (/^(?:где я живу|откуда я|мой город|из какого я города)$/.test(low)) {
      return {
        handled: true,
        text: gm.city ? `Вы говорили, что из **${gm.city}**!` : "Вы пока не называли свой город.",
        kind: "memory_fact",
      };
    }
    if (/^(?:какой мой любимый язык|какой язык я люблю|на ч[её]м я пишу)$/.test(low)) {
      if (gm.favLang || gm.usesLang.length) {
        const parts = [];
        if (gm.favLang) parts.push(`любимый язык — **${gm.favLang}**`);
        if (gm.usesLang.length) parts.push(`пишете на **${gm.usesLang.join(", ")}**`);
        return { handled: true, text: `Помню: ${parts.join("; ")}.`, kind: "memory_fact" };
      }
      return { handled: true, text: "Вы пока не говорили, какой ваш любимый язык программирования.", kind: "memory_fact" };
    }
    if (/^(?:что я (?:сейчас )?(?:учу|изучаю)|что я делаю|какой у меня проект|мой проект)$/.test(low)) {
      if (gm.learning.length || gm.projects.length) {
        const parts = [];
        if (gm.learning.length) parts.push(`**Изучаете:** ${gm.learning.join(", ")}`);
        if (gm.projects.length) parts.push(`**Проекты:** ${gm.projects.join("; ")}`);
        return { handled: true, text: parts.join("\n"), kind: "memory_fact" };
      }
      return { handled: true, text: "Вы пока не рассказывали, что сейчас изучаете или какой проект делаете.", kind: "memory_fact" };
    }
    if (/^(?:что я люблю|что мне нравится)$/.test(low)) {
      return {
        handled: true,
        text: gm.likes.length ? `Помню, вам нравится: **${gm.likes.join(", ")}**.` : "Вы пока не рассказывали, что любите.",
        kind: "memory_fact",
      };
    }

    // "что я только что спросил?" / "мой прошлый вопрос"
    if (/^(?:что я (?:только что |перед этим |ранее |прошлый раз )?(?:спросил|спрашивал|написал|писал|сказал)|какой был (?:мой )?(?:прошлый|предыдущий|последний) вопрос)$/.test(low)) {
      const last = prevUserMsgs[prevUserMsgs.length - 1];
      if (!last) {
        return { handled: true, text: "Это ваше первое сообщение в этом чате — прошлых вопросов ещё не было.", kind: "memory_history" };
      }
      const recent = prevUserMsgs.slice(-4).reverse();
      let out = `Ваш прошлый вопрос: **«${last.text.slice(0, 220)}»**`;
      if (recent.length > 1) {
        out += "\n\n**Последние сообщения в этом чате:**\n" + recent.map((m, i) => `${i + 1}. ${m.text.slice(0, 120)}`).join("\n");
      }
      return { handled: true, text: out, kind: "memory_history" };
    }

    // "повтори прошлый ответ"
    if (/^(?:повтори (?:свой )?(?:прошлый |предыдущий |последний )?ответ|что ты (?:только что |перед этим )?(?:сказал|ответил))$/.test(low)) {
      const lb = prevBotMsgs[prevBotMsgs.length - 1];
      if (!lb) return { handled: true, text: "Я ещё ничего не отвечал в этом чате.", kind: "memory_history" };
      return { handled: true, text: `Вот мой предыдущий ответ:\n\n${lb.text}`, kind: "memory_history" };
    }

    // "о чём мы говорили?" / "подведи итог чата"
    if (/^(?:о ч[её]м мы (?:только что )?(?:говорили|общались|разговаривали|болтали)|какие темы мы (?:обсуждали|проходили)|подведи итог(?:и)?(?: чата| разговора| диалога)?|история (?:этого )?чата|что ты помнишь из (?:этого )?(?:чата|разговора))$/.test(low)) {
      if (prevUserMsgs.length === 0 && cm.activeTopics.length === 0) {
        return { handled: true, text: "Мы только начали этот чат — ещё не успели обсудить темы!", kind: "memory_recap" };
      }
      let out = "**🧠 Итог нашего разговора в этом чате:**\n\n";
      if (cm.activeTopics.length) {
        out += `**Обсуждённые темы:** ${cm.activeTopics.map((t) => `\`${t.label}\``).join(" · ")}\n\n`;
      }
      const slice = prevUserMsgs.slice(-6);
      out += `**Ваши последние запросы (${slice.length} из ${prevUserMsgs.length}):**\n`;
      out += slice.map((m, i) => `${i + 1}. «${m.text.slice(0, 110)}${m.text.length > 110 ? "…" : ""}»`).join("\n");
      if (cm.facts.length) {
        out += `\n\n**Упомянутые факты:** ${cm.facts.slice(0, 6).join("; ")}.`;
      }
      return { handled: true, text: out, kind: "memory_recap" };
    }

    // "ты помнишь <X>?" -> search actual chat history & user facts!
    const mRem = low.match(/^(?:а\s+)?(?:ты\s+)?помнишь(?:\s+(?:про|о|что|как))?\s+(.{3,80})$/);
    if (mRem) {
      const needle = mRem[1].trim();
      const needleWords = needle.split(/[^a-zа-я0-9+#]+/).filter((w) => w.length >= 3);
      if (needleWords.length > 0) {
        const allFacts = [
          gm.name && `Имя: ${gm.name}`,
          gm.age && `Возраст: ${gm.age}`,
          gm.city && `Город: ${gm.city}`,
          gm.role && `Занятие: ${gm.role}`,
          gm.favLang && `Любимый язык: ${gm.favLang}`,
          ...gm.learning.map((x) => `Изучаете: ${x}`),
          ...gm.usesLang.map((x) => `Пишете на: ${x}`),
          ...gm.projects.map((x) => `Проект: ${x}`),
          ...gm.likes.map((x) => `Нравится: ${x}`),
          ...gm.dislikes.map((x) => `Не нравится: ${x}`),
          ...gm.notes.map((x) => `Заметка: ${x}`),
        ].filter(Boolean);

        const hitFacts = allFacts.filter((f) => needleWords.some((w) => f.toLowerCase().includes(w.slice(0, Math.max(3, w.length - 1)))));
        const hitMsgs = prevUserMsgs.filter((m) => {
          const ml = m.text.toLowerCase().replace(/ё/g, "е");
          return needleWords.some((w) => ml.includes(w.slice(0, Math.max(3, w.length - 1))));
        }).slice(-3);

        if (hitFacts.length || hitMsgs.length) {
          let out = `Да, помню про **«${needle}»**:\n\n`;
          if (hitFacts.length) out += hitFacts.map((f) => `- ${f}`).join("\n") + "\n";
          if (hitMsgs.length) {
            out += (hitFacts.length ? "\n" : "") + "**Из сообщений этого чата:**\n";
            out += hitMsgs.map((m) => `- Вы писали: *«${m.text.slice(0, 140)}»*`).join("\n");
          }
          return { handled: true, text: out, kind: "memory_search" };
        }
      }
    }

    return null;
  }

  /**
   * Simplify a Markdown answer to 2–3 crisp sentences (offline "объясни проще / короче").
   */
  function simplifyLastAnswer(lastAnswer, topicLabel) {
    const clean = String(lastAnswer || "")
      .replace(/\*Источник:[\s\S]*$/i, "")
      .replace(/\*Источники:[\s\S]*$/i, "")
      .replace(/```[\s\S]*?```/g, "")
      .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, "$1")
      .replace(/[*_`#>]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!clean) return null;
    const sents = clean.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length >= 20);
    const short = sents.slice(0, 2).join(" ") || clean.slice(0, 280);
    const hdr = topicLabel ? `**Если совсем коротко про ${topicLabel}:**\n\n` : "**Если совсем коротко:**\n\n";
    return hdr + (short.length > 360 ? short.slice(0, 355).replace(/\s+\S*$/, "") + "…" : short);
  }

  /**
   * Resolve contextual follow-ups and Russian pronouns using chat.memory.activeTopics.
   * Returns { resolvedQuery, usedMemory, note, action?: "simplify"|"example"|"followup", topicLabel? }.
   */
  function resolveFollowUp(rawText, chat) {
    const text = String(rawText || "").trim();
    const cm = ensureChatMemory(chat);
    const top = cm.activeTopics[0] || null;
    if (!text || !top) return { resolvedQuery: text, usedMemory: false, note: "" };

    const low = text.toLowerCase().replace(/ё/g, "е").replace(/[?!.]+$/g, "").trim();
    const words = low.split(/\s+/).filter(Boolean);

    // 1. "объясни проще" / "короче" / "кратко" / "в двух словах"
    if (/^(?:объясни проще|проще|простыми словами|попроще|короче|покороче|кратко|в двух словах|если коротко|по-простому|для чайников)$/.test(low)) {
      return {
        resolvedQuery: `объясни проще ${top.label}`,
        usedMemory: true,
        action: "simplify",
        topicLabel: top.label,
        note: `Память чата: упрощение прошлой темы «${top.label}»`,
      };
    }

    // 2. "приведи пример" / "пример кода"
    if (/^(?:приведи пример|дай пример|покажи пример|пример|пример кода|напиши пример|можно пример|а пример)$/.test(low)) {
      return {
        resolvedQuery: `пример ${top.label}`,
        usedMemory: true,
        action: "example",
        topicLabel: top.label,
        note: `Память чата: пример для темы «${top.label}»`,
      };
    }

    // 3. "подробнее" / "расскажи ещё" / "продолжи" / "дальше"
    if (/^(?:подробнее|расскажи подробнее|расскажи ещ[её]|ещ[её]|дальше|продолжи|продолжай|хочу больше|больше деталей)$/.test(low)) {
      return {
        resolvedQuery: `подробнее ${top.label}`,
        usedMemory: true,
        action: "followup",
        topicLabel: top.label,
        note: `Память чата: продолжение темы «${top.label}»`,
      };
    }

    // 4. Comparative follow-up: "а чем он отличается от rust?" / "сравни его с js" / "а лучше rust?"
    const mCmp = low.match(/^(?:а\s+)?(?:чем\s+(?:он|она|оно|они|это)\s+(?:отличается|лучше|хуже)\s+(?:от\s+)?|сравни\s+(?:его|ее|их|это)\s+с\s+|что лучше[,:]?\s*(?:он|она|оно|это)\s+или\s+|а\s+(?:он|она|оно)\s+лучше\s+)(.+)$/);
    if (mCmp && mCmp[1].trim().length >= 2) {
      const other = mCmp[1].trim();
      return {
        resolvedQuery: `сравни ${top.label} и ${other}`,
        usedMemory: true,
        topicLabel: top.label,
        note: `Память чата: «он/она» → «${top.label}», сравнение с «${other}»`,
      };
    }

    // 5. Short entity pivot: "а rust?" / "ну а go?" / "а язык kotlin?"
    const mPivot = low.match(/^(?:а|ну а|и)\s+(?:знаешь\s+|про\s+|о\s+)?(?:язык\s+)?([a-zа-я0-9+#._-]{1,28}(?:\s+[a-zа-я0-9+#._-]{1,20})?)$/);
    if (mPivot && words.length <= 4) {
      const cand = mPivot[1].trim();
      if (!/^(?:ты|он|она|оно|они|я|мы|вы|что|как|где|когда|почему|зачем|кто|да|нет|ок|понятно|дальше|еще|проще|короче|пример|затем|потом|теперь|если|тогда|еще|все|всё|сам|сама|тебя|меня)$/.test(cand)) {
        const hadKnow = /^знаешь|^ты знаешь|^умеешь|^слышал/i.test(cm.lastQuery || "");
        const hadLang = /(?:^|[^а-яёa-z0-9])язык/i.test(cm.lastQuery || "");
        const rewritten = hadKnow
          ? `знаешь ли ты ${hadLang ? "язык " : ""}${cand}`
          : `что такое ${cand}`;
        return {
          resolvedQuery: rewritten,
          usedMemory: true,
          topicLabel: cand,
          note: `Память чата: подставлен шаблон прошлого вопроса → «${rewritten}»`,
        };
      }
    }

    // 6. Pronoun resolution in follow-up: "а что он умеет?", "где его используют?", "расскажи про него", "на нём сложно?"
    const hasPronoun = /(?:^|[^а-яёa-z0-9])(?:он|она|оно|его|ее|ему|ей|ним|ней|нем|него|нее|они|их|ними|них|про это|об этом|для этого|в этом)(?=$|[^а-яёa-z0-9])/.test(low);
    const hasOwnEntity = root.IskraNeural && typeof root.IskraNeural.extractFocusEntities === "function"
      ? root.IskraNeural.extractFocusEntities(text).length > 0
      : false;
    if (hasPronoun && !hasOwnEntity && words.length <= 10) {
      const replaced = text.replace(/(^|[^а-яёa-z0-9])(?:про него|про неё|про нее|про них|о нём|о нем|о ней|о них|об этом)(?=$|[^а-яёa-z0-9])/gi, `$1про ${top.label}`);
      const rewritten = replaced !== text ? replaced : `${top.label} — ${text}`;
      return {
        resolvedQuery: rewritten,
        usedMemory: true,
        topicLabel: top.label,
        note: `Память чата: местоимение отнесено к теме «${top.label}»`,
      };
    }

    // 7. Ultra-short facet follow-up: "плюсы и минусы", "где применяется", "зачем нужен", "кто создал", "почему?"
    if (/^(?:а\s+)?(?:плюсы и минусы|минусы|плюсы|недостатки|преимущества|где (?:применяется|используется|используют)|для чего нужен|для чего нужна|зачем нужен|зачем нужна|кто создал|кто придумал|как работает|как установить|сложно учить|сложно ли учить|почему|зачем)$/.test(low)) {
      return {
        resolvedQuery: `${top.label}: ${text}`,
        usedMemory: true,
        topicLabel: top.label,
        note: `Память чата: уточнение по теме «${top.label}»`,
      };
    }

    return { resolvedQuery: text, usedMemory: false, note: "" };
  }

  /**
   * Graceful offline Russian handler for casual slang / emotional reactions / filler
   * so the bot NEVER outputs Mini-GPT gibberish or random unrelated wiki pages!
   */
  function matchSmalltalk(rawText, chat, globalMem) {
    const low = String(rawText || "").toLowerCase().replace(/ё/g, "е").replace(/[!?.,…~*]+/g, " ").replace(/\s+/g, " ").trim();
    if (!low) return null;
    const cm = ensureChatMemory(chat);
    const gm = ensureGlobalMemory(globalMem);
    const nameStr = gm.name ? `, **${gm.name}**` : "";
    const topLbl = cm.activeTopics[0] ? cm.activeTopics[0].label : "";

    // Frustration / swearing / criticizing a bad reply ("ой бляя", "че за бред", "почему ты пишешь бред", "ты тупишь", "не то")
    if (
      /^(?:ой\s+)?(?:бля+|блять|блин|пиздец|пздц|пипец|капец|жесть|мда+|ээ+|ау+|фу+|ох|уф|ёпт|епт|нах|хрень|фигня|ерунда|чушь|бред|кринж|что за бред|ч[её] за бред|ч[её] за хрень|что за фигня|ты (?:тупишь|ошибся|ошиблась|сломался|сломалась|гонишь|нес[её]шь бред|пишешь бред|тупой|тупая|глупый|дурак)|не то|неправильно|неверно|вообще не то|мимо|хватит бреда|не пиши бред|что с тобой)$/.test(low) ||
      /(?:почему|зачем|че|чё)\s+ты\s+(?:пишешь|нес[её]шь|выда[её]шь|говоришь)\s+(?:бред|чушь|фигню|ерунду|хрень|дичь)/.test(low)
    ) {
      const hint = topLbl
        ? ` Если речь про **${topLbl}** — напишите, что именно уточнить.`
        : "";
      return {
        intent: "reaction_oops",
        text: `Понял${nameStr}, извините за кривой ответ 😅${hint} Напишите вопрос чуть точнее (в режиме **«Гибрид»** с включённой **«Сетью»** я подключаю живой ИИ и проверяю факты, а в блоке **💭 Размышления** сразу видно, как я рассуждал).`,
      };
    }

    // Quick ping ("эй", "алло", "ты тут?", "ты живой?")
    if (/^(?:эй|алло|ал[её]|эй алло|тут|ты тут|ты здесь|ты живой|живой|ты живой вообще|при[её]м|проверка|тест)$/.test(low)) {
      return {
        intent: "smalltalk",
        text: `Да, я здесь${nameStr}! На связи и готов помогать. Спросите что угодно, попросите написать код или напишите \`/memory\`, чтобы посмотреть, что я помню.`,
      };
    }

    // Laughter
    if (/^(?:а?ха(?:ха)+|хе(?:хе)+|хи(?:хи)+|лол+|кек+|ржу|ору|смешно|пхах+|ахах+|хах+|азхах+|uwu|xd)$/.test(low)) {
      return {
        intent: "reaction_laugh",
        text: `Рад, что весело${nameStr} 😄 Чем займёмся дальше? Можете задать вопрос, сравнить любые две темы или попросить написать код.`,
      };
    }

    // Positive / ack
    if (/^(?:ок|окей|ok|okay|понял|поняла|понятно|ясно|ага|угу|ясно понятно|ладно|хорошо|добро|принято|круто|класс|супер|огонь|топ|найс|имба|кайф|норм|нормально|неплохо|молодец|красава|отлично|крутяк)$/.test(low)) {
      return {
        intent: "reaction_ok",
        text: topLbl
          ? `Отлично! Если нужно ещё что-то по теме **${topLbl}** (например, *«приведи пример»*, *«объясни проще»* или *«сравни с …»*) — просто напишите.`
          : `Договорились${nameStr}! Если появится вопрос или захотите что-то обсудить — я на связи.`,
      };
    }

    // Short yes/no without context
    if (/^(?:да|ага|конечно|нет|неа|не)$/.test(low)) {
      return {
        intent: "reaction_yesno",
        text: topLbl
          ? `Понял! Продолжим про **${topLbl}** — что именно разобрать (пример, плюсы/минусы или сравнение)?`
          : `Понял! Напишите, чем могу помочь.`,
      };
    }

    // Casual "как дела" / "чё как" / "привет бро че делаешь"
    if (/^(?:(?:привет|ку|здарова|здорова|хай|йоу|салют|дарова)(?:\s+(?:бро|друг|чувак|брат|ии|бот))?(?:\s+(?:как дела|как ты|ч[её] как|че как|ч[её] делаешь|что делаешь|как оно|что нового))?|как дела|как ты|ч[её] как|че как|ч[её] делаешь|что делаешь|как сам|как сама|что нового|ч[её] нового|как жизнь|как настроение|как оно)$/.test(low)) {
      const isHi = /^(?:привет|ку|здарова|здорова|хай|йоу|салют|дарова)/.test(low);
      return {
        intent: "smalltalk",
        text: isHi
          ? `Привет${nameStr}! Всё отлично — готов общаться, помогать с кодом, рассуждать и искать инфу. Что обсудим?`
          : `Всё отлично${nameStr}, раскладываю знания по графу и жду задач! Чем помочь прямо сейчас?`,
      };
    }

    // Identity check ("кто ты", "как тебя зовут")
    if (/^(?:кто ты|ты кто|как тебя зовут|тво[её] имя|что ты такое|ты бот|ты нейросеть|ты ии)$/.test(low)) {
      return {
        intent: "identity",
        text: `Я **illsuion gpt** — локальный ИИ с двумя встроенными нейросетями (**1,33M** параметров, офлайн), безлимитной базой в **IndexedDB**, графом рассуждений 💭, памятью чата 🧠 и подключением к бесплатным живым LLM API и интернету!`,
      };
    }

    // "скучно"
    if (/^(?:мне скучно|скучно|поговори со мной|давай поболтаем|давай поговорим|поболтаем)$/.test(low)) {
      return {
        intent: "smalltalk",
        text: `Давайте поболтаем${nameStr}! Можем сравнить любые технологии или фильмы, разобрать интересный научный факт, порешать задачку или пообсуждать ваш проект${gm.projects[0] ? ` (**${gm.projects[0]}**)` : ""}. Что выберете?`,
      };
    }

    return null;
  }

  /**
   * Detect prompts that need open-ended generation (live LLM API when online)
   * rather than a static encyclopedia card from the local DB!
   */
  function needsOpenGeneration(rawText) {
    const s = String(rawText || "").trim();
    const low = s.toLowerCase().replace(/ё/g, "е");
    if (!low || low.startsWith("/")) return false;
    // Creative / code writing / editing / translation / advice / solving / dialogue
    if (/(?:^|[^а-яёa-z0-9])(?:напиши|написать|сочини|придумай|сгенерируй|переведи|перевести|перепиши|переформулируй|отредактируй|исправь|почини|отладь|дебаг|составь|спланируй|посоветуй|порекомендуй|подбери|предложи|оцени|проанализируй|проверь|придумайте|накидай|сделай мне|сделай домашку|домашку|домашнее задание|создай код|напиши код|напиши скрипт|напиши функцию|напиши бота|напиши игру|напиши стих|напиши рассказ|напиши эссе|напиши письмо|объясни мне своими словами|как ты думаешь|как думаешь|тво[её] мнение|что ты думаешь|что поесть|что посмотреть|что почитать|что поиграть|какой фильм|сколько стоит|помоги написать|помоги решить|помоги сделать|помоги исправить|помоги с|реши задачу|реши пример|реши|объясни ошибку|почему не работает|в ч[её]м ошибка|расскажи историю|расскажи сказку)(?=$|[^а-яёa-z0-9])/.test(low)) {
      return true;
    }
    // Contains multi-line text or pasted code / stacktrace
    if (s.includes("\n") && s.length > 60) return true;
    if (/(?:traceback|syntaxerror|typeerror|referenceerror|exception|def |function |const |import |class |SELECT .+ FROM)/i.test(s)) return true;
    // Very conversational emotional / long free-form message (>18 words)
    if (low.split(/\s+/).length >= 18) return true;
    return false;
  }

  /**
   * Compact system-prompt addendum so external Free LLM APIs share our memory!
   */
  function buildMemorySystemPrompt(chat, globalMem) {
    const m = ensureGlobalMemory(globalMem);
    const cm = ensureChatMemory(chat);
    const parts = [];
    if (m.name) parts.push(`Имя пользователя: ${m.name}`);
    if (m.age) parts.push(`Возраст: ${m.age}`);
    if (m.city) parts.push(`Город: ${m.city}`);
    if (m.role) parts.push(`Занятие: ${m.role}`);
    if (m.favLang) parts.push(`Любимый язык: ${m.favLang}`);
    if (m.learning.length) parts.push(`Изучает: ${m.learning.slice(0, 6).join(", ")}`);
    if (m.usesLang.length) parts.push(`Пишет на: ${m.usesLang.slice(0, 6).join(", ")}`);
    if (m.projects.length) parts.push(`Проекты: ${m.projects.slice(0, 4).join("; ")}`);
    if (m.likes.length) parts.push(`Интересы/нравится: ${m.likes.slice(0, 6).join(", ")}`);
    if (m.dislikes.length) parts.push(`Не нравится: ${m.dislikes.slice(0, 4).join(", ")}`);
    if (m.notes.length) parts.push(`Заметки: ${m.notes.slice(0, 5).join("; ")}`);
    if (cm.activeTopics.length) parts.push(`Недавние темы в этом чате: ${cm.activeTopics.slice(0, 6).map((t) => t.label).join(", ")}`);
    if (!parts.length) return "";
    return "Память о пользователе и контекст этого чата (учитывай естественно, имя ассистента — illsuion gpt):\n- " + parts.join("\n- ");
  }

  root.IllsuionMemory = {
    emptyGlobalMemory,
    ensureGlobalMemory,
    ensureChatMemory,
    extractAndStoreFacts,
    recordTurn,
    countGlobalFacts,
    formatMemorySummary,
    answerMemoryQuery,
    resolveFollowUp,
    simplifyLastAnswer,
    matchSmalltalk,
    needsOpenGeneration,
    buildMemorySystemPrompt,
    cleanTopicLabel,
  };
})(typeof window !== "undefined" ? window : globalThis);
