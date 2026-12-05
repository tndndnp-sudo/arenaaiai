/**
 * illsuion gpt — Web Search, Downloader, Reader & /Learn_how Self-Learning Engine
 * ---------------------------------------------------------------------------------
 * Zero dependencies, zero API keys, works in:
 *   1) Android APK WebView (file:///android_asset/index.html with INTERNET + universal file access)
 *   2) Browser preview via server.py (direct CORS APIs + safe same-origin /api/fetch fallback)
 *   3) Node.js 18+ (for automated testing)
 *
 * Security:
 *   - Strictly HTTPS URLs only.
 *   - Pure string HTML parser — never injects untrusted HTML into DOM or executes scripts.
 *   - All downloaded text is strictly passive data formatted as plain Markdown (escaped by app.js).
 */
(function (root) {
  "use strict";

  const MAX_BATCH = 20;
  const MAX_BYTES_PER_REQ = 384 * 1024;
  const DEFAULT_TIMEOUT_MS = 9500;

  const EXTRA_STOPWORDS = new Set([
    "как", "что", "кто", "где", "когда", "зачем", "почему", "сколько", "какой", "какая",
    "какие", "какое", "чем", "чего", "кого", "кому", "куда", "откуда", "можно", "нужно",
    "надо", "есть", "быть", "это", "этот", "эта", "эти", "того", "том", "для", "про",
    "при", "под", "над", "без", "через", "после", "перед", "между", "или", "если", "чтобы",
    "так", "также", "тоже", "уже", "еще", "ещё", "очень", "просто", "быстро", "легко",
    "сделать", "делается", "делать", "работает", "расскажи", "объясни", "подскажи",
    "покажи", "напиши", "помоги", "найди", "изучи", "выучи", "узнай", "научись", "скажи",
    "пример", "примеры", "инструкция", "способ", "способы", "пошагово", "дома", "своими",
    "руками", "самый", "лучший", "новый", "правильно", "такое", "такой", "такая", "значит",
    "означает", "свои", "свой", "своя", "своё", "меня", "мне", "тебе", "него", "нее",
    "они", "она", "оно", "его", "их", "наш", "ваш", "все", "всё", "вся", "всех", "вот",
    "тут", "там", "здесь", "был", "была", "были", "будет", "может", "могут", "более",
    "менее", "около", "даже", "только", "лишь", "пока", "потому", "поэтому", "однако",
    "the", "and", "for", "with", "that", "this", "from", "into", "about", "what", "how",
    "why", "when", "where", "who", "which", "does", "make", "work", "works", "can", "you",
    "your", "are", "was", "were", "have", "has", "had", "will", "would", "should", "could",
    "use", "using", "used", "guide", "tutorial", "step", "steps", "learn", "explain", "tell",
    "best", "way", "ways", "simple", "easy", "quick", "example", "examples", "not", "but",
    "all", "any", "some", "more", "most", "other", "than", "then", "also", "just", "like",
    "http", "https", "www", "com", "org", "net", "html", "index", "page",
  ]);

  const CODE_HINTS =
    /\b(python|py|pip|pypi|javascript|js|typescript|ts|node|nodejs|npm|react|vue|angular|svelte|next|html|css|sql|mysql|postgres|postgresql|sqlite|mongodb|redis|docker|kubernetes|k8s|git|github|gitlab|ssh|linux|ubuntu|debian|bash|shell|zsh|terminal|vim|nginx|apache|apache2|api|rest|graphql|websocket|json|yaml|xml|regex|regexp|http|https|tcp|udp|dns|ssl|tls|java|kotlin|android|apk|gradle|swift|ios|flutter|dart|rust|cargo|golang|go|cpp|c\+\+|cmake|gcc|csharp|dotnet|php|laravel|ruby|rails|django|flask|fastapi|numpy|pandas|pytorch|tensorflow|keras|sklearn|opencv|ffmpeg|curl|wget|cron|systemd|iptables|wireguard|vpn|vscode|webpack|vite|tailwind|bootstrap|jwt|oauth|asyncio|async|await|код|программ|скрипт|библиотек|фреймворк|терминал|консол|команд|компил|ошибк|баг|сервер|бэкенд|фронтенд|верстк|база данных|репозитор|пакет|зависимост)\b/i;

  const HOWTO_HINTS =
    /^(как\s|каким\s+образом|инструкция|гайд|руководство|туториал|рецепт|настройка|установка|создание|решение|how\s+to\s|how\s+do\s|how\s+can\s|setup\s|install\s|configure\s|create\s|build\s|fix\s|recipe\s|guide\s)/i;

  const SKIP_WEB_HOSTS = new Set([
    "youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be",
    "tiktok.com", "www.tiktok.com", "instagram.com", "www.instagram.com",
    "facebook.com", "www.facebook.com", "vk.com", "m.vk.com", "ok.ru",
    "twitter.com", "x.com", "pinterest.com", "www.pinterest.com",
    "pinterest.ru", "linkedin.com", "www.linkedin.com",
    "amazon.com", "ozon.ru", "wildberries.ru", "market.yandex.ru", "avito.ru",
    "rutube.ru", "dzen.ru", "vimeo.com", "twitch.tv", "spotify.com",
    "apps.apple.com", "play.google.com", "duckduckgo.com",
  ]);

  const DIRECT_CORS_HOSTS = [
    ".wikipedia.org",
    ".wiktionary.org",
    ".wikibooks.org",
    ".wikihow.com",
    "api.stackexchange.com",
    "api.github.com",
    "raw.githubusercontent.com",
    "pypi.org",
    "registry.npmjs.org",
    "api.duckduckgo.com",
  ];

  const BOILERPLATE_RE =
    /(cookie|cookies|куки|политик[аиу]\s+конфиденциальност|privacy\s+policy|terms\s+of\s+(service|use)|accept\s+all|принять\s+все|согласие\s+на\s+обработку|подпишитесь|подписаться|войти\s+в\s+аккаунт|зарегистрироваться|sign\s+in|sign\s+up|log\s+in|subscribe\s+to|newsletter|copyright\s*©|все\s+права\s+защищены|all\s+rights\s+reserved|enable\s+javascript|включите\s+javascript|реклама\s*·|skip\s+to\s+(main\s+)?content|перейти\s+к\s+содержанию|навигация\s+по\s+сайту|share\s+this|поделиться\s+в\s+соцсетях|читайте\s+также:\s*$)/i;

  const NAMED_ENTITIES = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
    mdash: "—", ndash: "–", laquo: "«", raquo: "»", hellip: "…",
    copy: "©", reg: "®", trade: "™", deg: "°", times: "×", divide: "÷",
    plusmn: "±", bull: "•", middot: "·", lsquo: "‘", rsquo: "’",
    ldquo: "“", rdquo: "”", rarr: "→", larr: "←", uarr: "↑", darr: "↓",
    minus: "−", thinsp: " ", ensp: " ", emsp: " ", shy: "", zwj: "", zwnj: "",
  };

  // ---------- Basic Text Utilities ----------

  function normalize(s) {
    return String(s || "")
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/[^\p{L}\p{N}_+#.-]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function hasCyrillic(s) {
    return /[а-яё]/i.test(String(s || ""));
  }

  function contentTokens(s) {
    const raw = String(s || "")
      .toLowerCase()
      .replace(/ё/g, "е")
      .match(/[a-zа-я0-9_+#-]{2,}/g) || [];
    const out = [];
    for (const w of raw) {
      const clean = w.replace(/^[-_]+|[-_]+$/g, "");
      if (clean.length < 2) continue;
      if (/^\d+$/.test(clean) && clean.length < 3) continue;
      if (EXTRA_STOPWORDS.has(clean)) continue;
      out.push(clean);
    }
    return out;
  }

  function tokensMatch(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    const minL = Math.min(a.length, b.length);
    if (minL >= 4 && Math.abs(a.length - b.length) <= 4) {
      const stem = minL >= 6 ? minL - 2 : minL - 1;
      if (stem >= 4 && a.slice(0, stem) === b.slice(0, stem)) return true;
    }
    return false;
  }

  function decodeHtmlEntities(str) {
    return String(str || "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (full, ent) => {
      if (ent[0] === "#") {
        const code = ent[1].toLowerCase() === "x"
          ? parseInt(ent.slice(2), 16)
          : parseInt(ent.slice(1), 10);
        if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
          try { return String.fromCodePoint(code); } catch (_) { return ""; }
        }
        return "";
      }
      const key = ent.toLowerCase();
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, key) ? NAMED_ENTITIES[key] : full;
    });
  }

  function cleanSpace(s) {
    return String(s || "")
      .replace(/\r\n/g, "\n")
      .replace(/[\t\u00a0\u2000-\u200b]+/g, " ")
      .replace(/ {2,}/g, " ")
      .trim();
  }

  function stripTagsInline(html) {
    return cleanSpace(
      decodeHtmlEntities(
        String(html || "")
          .replace(/<br\s*\/?>/gi, " ")
          .replace(/<[^>]+>/g, " ")
      )
    );
  }

  function safeHost(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch (_) {
      return "";
    }
  }

  function isValidHttpsUrl(s) {
    try {
      const u = new URL(String(s || "").trim());
      return u.protocol === "https:" && Boolean(u.hostname) && u.hostname.includes(".");
    } catch (_) {
      return false;
    }
  }

  function isDirectCorsHost(url) {
    const h = safeHost(url);
    return DIRECT_CORS_HOSTS.some((suffix) =>
      suffix.startsWith(".") ? h.endsWith(suffix) || h === suffix.slice(1) : h === suffix
    );
  }

  function cleanSearchPhrase(query) {
    let q = String(query || "").trim();
    q = q
      .replace(/^(расскажи(\s+мне)?(\s+подробно)?\s+(про|о|об)\s+)/i, "")
      .replace(/^(объясни(\s+мне)?(\s+простыми\s+словами)?\s+)/i, "")
      .replace(/^(что\s+такое\s+|кто\s+такой\s+|кто\s+такая\s+|что\s+значит\s+|что\s+означает\s+)/i, "")
      .replace(/^(подскажи\s*,?\s*|помоги\s*,?\s*|научи(\s+меня)?\s*,?\s*|найди\s+)/i, "")
      .replace(/^(what\s+is\s+(a|an|the)?\s*|who\s+is\s+|explain\s+|tell\s+me\s+about\s+)/i, "")
      .replace(/[?!.]+$/, "")
      .trim();
    return q || query.trim();
  }

  function cleanWikiQuery(query) {
    let q = cleanSearchPhrase(query);
    q = q
      .replace(/^(как\s+(правильно\s+|быстро\s+|просто\s+|самостоятельно\s+|дома\s+)?)/i, "")
      .replace(/^(сделать|приготовить|сварить|пожарить|испечь|настроить|установить|подключить|создать|запустить|работает|устроен[аоы]?|использовать|выбрать|починить|решить)\s+/i, "")
      .replace(/^(how\s+to\s+|how\s+does\s+|how\s+do\s+(i|you)\s+)/i, "")
      .replace(/^(make|cook|install|setup|set\s+up|configure|use|create|build|fix)\s+/i, "")
      .trim();
    return q.length >= 2 ? q : cleanSearchPhrase(query);
  }

  function capitalize(s) {
    const t = String(s || "").trim();
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : "";
  }

  // ---------- Command Parser (/Learn_how, /web, /read, etc.) ----------

  function parseLearnCommand(rawText) {
    const text = String(rawText || "").replace(/\r\n/g, "\n").trim();
    if (!text) return null;

    // Match command at very beginning (case-insensitive)
    const m = text.match(
      /^\/(learn_how|learn-how|learnhow|learn|изучи|выучи|научись|read|прочитай|скачай|download|web|search|поиск|найти)(?:$|\s+([\s\S]*))$/i
    );
    if (!m) return null;

    const cmd = m[1].toLowerCase();
    const isSearchOnly = cmd === "web" || cmd === "search" || cmd === "поиск" || cmd === "найти";
    const rest = (m[2] || "").trim();

    if (!rest) {
      return {
        command: "/" + m[1],
        mode: isSearchOnly ? "search" : "learn",
        items: [],
        truncated: 0,
      };
    }

    // Split by lines first; if a single line contains `;` outside URLs, split by `;`
    let rawLines = rest.split("\n").map((l) => l.trim()).filter(Boolean);
    if (rawLines.length === 1 && !/^https?:\/\//i.test(rawLines[0]) && rawLines[0].includes(";")) {
      rawLines = rawLines[0].split(/\s*;\s*/).map((l) => l.trim()).filter(Boolean);
    }

    const seen = new Set();
    const items = [];
    for (let line of rawLines) {
      // Remove optional markdown list markers ("1. ", "2) ", "- ", "* ", "• ")
      line = line.replace(/^(?:\d{1,2}[.)]\s+|[-*•—–]\s+)/, "").trim();
      // Remove literal angle-bracket template wrapping if entire line is <...>
      if (line.startsWith("<") && line.endsWith(">") && line.indexOf(">") === line.length - 1) {
        line = line.slice(1, -1).trim();
      }
      if (!line) continue;

      // Support optional "custom question | https://..." or "custom question -> https://..."
      let customTitle = null;
      let directUrl = null;
      const pairM = line.match(/^(.+?)\s*(?:\||->|=>)\s*(https?:\/\/\S+)$/i);
      if (pairM) {
        customTitle = pairM[1].trim();
        directUrl = pairM[2].replace(/[),.;]+$/, "").trim();
      } else if (/^https?:\/\/\S+$/i.test(line)) {
        directUrl = line.replace(/[),.;]+$/, "").trim();
      }

      // Upgrade bare http:// check note (we only allow https:// cleanly)
      if (directUrl && directUrl.toLowerCase().startsWith("http://")) {
        directUrl = "https://" + directUrl.slice(7);
      }

      const key = (directUrl || normalize(line)).toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);

      items.push({
        raw: line,
        query: customTitle || (directUrl ? directUrl : line),
        url: directUrl && isValidHttpsUrl(directUrl) ? directUrl : null,
        invalidUrl: Boolean(directUrl && !isValidHttpsUrl(directUrl)),
      });
    }

    const truncated = Math.max(0, items.length - MAX_BATCH);
    return {
      command: "/" + m[1],
      mode: isSearchOnly ? "search" : "learn",
      items: items.slice(0, MAX_BATCH),
      truncated,
    };
  }

  // ---------- Safe Network Fetcher (APK WebView + Browser Proxy + Node) ----------

  function isBrowserHttp() {
    return (
      typeof location !== "undefined" &&
      location &&
      (location.protocol === "http:" || location.protocol === "https:")
    );
  }

  async function readLimitedText(resp, maxBytes) {
    if (resp.body && typeof resp.body.getReader === "function") {
      const reader = resp.body.getReader();
      const chunks = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            const need = maxBytes - total;
            if (value.byteLength >= need) {
              chunks.push(value.subarray(0, need));
              total += need;
              try { await reader.cancel(); } catch (_) {}
              break;
            }
            chunks.push(value);
            total += value.byteLength;
          }
        }
      } catch (_) {}
      const merged = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.byteLength;
      }
      // Try UTF-8 decoder (with windows-1251 fallback detection if charset header says so)
      const ctype = (resp.headers && resp.headers.get && resp.headers.get("content-type")) || "";
      const csM = ctype.match(/charset\s*=\s*([a-z0-9_-]+)/i);
      const charset = csM ? csM[1].toLowerCase() : "utf-8";
      try {
        return { text: new TextDecoder(charset, { fatal: false }).decode(merged), bytes: total };
      } catch (_) {
        return { text: new TextDecoder("utf-8", { fatal: false }).decode(merged), bytes: total };
      }
    }
    const full = await resp.text();
    const sliced = full.length > maxBytes ? full.slice(0, maxBytes) : full;
    return { text: sliced, bytes: sliced.length };
  }

  async function doFetchOnce(targetUrl, opts, isProxy) {
    const timeoutMs = (opts && opts.timeoutMs) || DEFAULT_TIMEOUT_MS;
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    let timer = null;
    let abortPoll = null;

    if (ctrl) {
      timer = setTimeout(() => ctrl.abort(), timeoutMs);
      if (opts && opts.abortCtrl) {
        if (opts.abortCtrl.aborted) {
          clearTimeout(timer);
          throw new Error("ABORTED");
        }
        abortPoll = setInterval(() => {
          if (opts.abortCtrl.aborted) ctrl.abort();
        }, 120);
      }
    }

    try {
      const headers = {};
      if (!isProxy && opts && opts.accept) headers["Accept"] = opts.accept;
      const resp = await fetch(targetUrl, {
        method: "GET",
        headers,
        signal: ctrl ? ctrl.signal : undefined,
        redirect: "follow",
        credentials: "omit",
      });
      if (!resp.ok) {
        throw new Error(`HTTP_${resp.status}`);
      }
      const ctype = (resp.headers && resp.headers.get && resp.headers.get("content-type")) || "";
      const { text, bytes } = await readLimitedText(resp, (opts && opts.maxBytes) || MAX_BYTES_PER_REQ);
      return { ok: true, status: resp.status, contentType: ctype, text, bytes, url: resp.url || targetUrl };
    } finally {
      if (timer) clearTimeout(timer);
      if (abortPoll) clearInterval(abortPoll);
    }
  }

  async function smartFetch(url, opts) {
    if (!isValidHttpsUrl(url)) {
      throw new Error("ONLY_HTTPS_ALLOWED");
    }
    if (opts && opts.abortCtrl && opts.abortCtrl.aborted) {
      throw new Error("ABORTED");
    }

    const inHttpBrowser = isBrowserHttp();
    const tryProxy = Boolean(inHttpBrowser && (!opts || opts.allowProxy !== false));

    // In browser preview (http://), skip direct fetch on known non-CORS hosts to avoid slow/console CORS error
    if (inHttpBrowser && !isDirectCorsHost(url) && tryProxy) {
      return await doFetchOnce("api/fetch?url=" + encodeURIComponent(url), opts, true);
    }

    try {
      return await doFetchOnce(url, opts, false);
    } catch (err) {
      if (opts && opts.abortCtrl && opts.abortCtrl.aborted) throw new Error("ABORTED");
      // Fallback to same-origin server.py proxy when running in regular HTTP browser
      if (tryProxy && !String(err && err.message || "").startsWith("HTTP_404")) {
        return await doFetchOnce("api/fetch?url=" + encodeURIComponent(url), opts, true);
      }
      throw err;
    }
  }

  async function fetchJson(url, opts) {
    const r = await smartFetch(
      url,
      Object.assign({ accept: "application/json", maxBytes: 1200 * 1024 }, opts)
    );
    return { data: JSON.parse(r.text), bytes: r.bytes };
  }

  // ---------- Pure-String Safe HTML & Markdown Extractors ----------

  function extractFromHtml(html, url) {
    const raw = String(html || "");
    const titleM = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    let title = titleM ? stripTagsInline(titleM[1]) : "";
    // Remove common trailing site branding (" | Habr", " — Википедия", " - MDN")
    title = title.replace(/\s+[|\-—–·]\s+[^|\-—–·]{2,36}$/, "").trim();

    const descM =
      raw.match(/<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i) ||
      raw.match(/<meta[^>]+content=["']([\s\S]*?)["'][^>]+name=["']description["'][^>]*>/i) ||
      raw.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i);
    const description = descM ? cleanSpace(decodeHtmlEntities(descM[1])) : "";

    // Remove dangerous/non-content blocks completely
    let cleaned = raw
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style|noscript|template|iframe|svg|canvas|form|nav|footer|aside|dialog|button|select)[^>]*>[\s\S]*?<\/\1>/gi, " ");

    // Focus on <article> or <main> if substantial
    const artM = cleaned.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
    const mainM = cleaned.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
    const bodyM = cleaned.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
    const candidateRegion =
      (artM && stripTagsInline(artM[1]).length > 260 ? artM[1] : null) ||
      (mainM && stripTagsInline(mainM[1]).length > 260 ? mainM[1] : null) ||
      (bodyM ? bodyM[1] : cleaned);

    // Extract code blocks first (and replace with placeholders so they don't pollute prose)
    const codeBlocks = [];
    const regionNoCode = candidateRegion.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, inner) => {
      const langM = inner.match(/class=["'][^"']*(?:language-|lang-)([a-z0-9_+-]+)/i);
      const lang = langM ? langM[1].toLowerCase() : "";
      const code = decodeHtmlEntities(
        inner
          .replace(/<br\s*\/?>/gi, "\n")
          .replace(/<\/(?:div|p|span|code|li)>/gi, "\n")
          .replace(/<[^>]+>/g, "")
      )
        .replace(/\r\n/g, "\n")
        .replace(/\n{3,}/g, "\n")
        .trim();
      if (code.length >= 12 && code.length <= 900 && codeBlocks.length < 4) {
        codeBlocks.push({ lang, code });
      }
      return "\n";
    });

    // Extract H1 if title empty
    if (!title) {
      const h1M = regionNoCode.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
      if (h1M) title = stripTagsInline(h1M[1]);
    }
    if (!title) title = safeHost(url) || "Веб-страница";

    // Extract WikiHow step markers (.whb bold headers inside step divs)
    const steps = [];
    const whRe = /<b[^>]*class=["'][^"']*\bwhb\b[^"']*["'][^>]*>([\s\S]*?)<\/b>([\s\S]{0,420}?)(?:<\/div>|<\/li>|<ul|<ol)/gi;
    let wm;
    while ((wm = whRe.exec(regionNoCode)) !== null && steps.length < 12) {
      const head = stripTagsInline(wm[1]).replace(/\.+$/, "");
      const body = stripTagsInline(wm[2]).slice(0, 220).replace(/\s+\S*$/, "");
      if (head.length >= 6 && head.length <= 160) {
        steps.push(body && body.length >= 25 ? `**${head}.** ${body}` : `**${head}**`);
      }
    }

    // Extract structured headings, paragraphs, and list items
    const paragraphs = [];
    const listItems = [];
    const seen = new Set();

    if (description && description.length >= 35 && !BOILERPLATE_RE.test(description)) {
      paragraphs.push(description);
      seen.add(description.slice(0, 60).toLowerCase());
    }

    const blockRe = /<(p|li|h2|h3|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/gi;
    let bm;
    while ((bm = blockRe.exec(regionNoCode)) !== null && paragraphs.length + listItems.length < 80) {
      const tag = bm[1].toLowerCase();
      const txt = stripTagsInline(bm[2]);
      if (txt.length < (tag.startsWith("h") ? 4 : 26)) continue;
      if (txt.length > 1400) continue;
      if (BOILERPLATE_RE.test(txt)) continue;
      const letters = (txt.match(/[a-zа-яё]/gi) || []).length;
      if (letters / Math.max(1, txt.length) < 0.42) continue;
      const sig = txt.slice(0, 60).toLowerCase();
      if (seen.has(sig)) continue;
      seen.add(sig);

      if (tag === "li") {
        if (txt.length >= 20 && txt.length <= 360) listItems.push(txt);
      } else if (tag === "p" || tag === "blockquote") {
        paragraphs.push(txt);
      }
    }

    // Fallback: plain text split if page used <div>s instead of <p>
    if (paragraphs.length === 0 && listItems.length === 0 && steps.length === 0) {
      const plain = decodeHtmlEntities(
        regionNoCode
          .replace(/<\/(?:div|section|br|tr|h[1-6])>/gi, "\n")
          .replace(/<[^>]+>/g, " ")
      );
      for (const ln of plain.split("\n")) {
        const t = cleanSpace(ln);
        if (t.length >= 45 && t.length <= 700 && !BOILERPLATE_RE.test(t)) {
          paragraphs.push(t);
          if (paragraphs.length >= 16) break;
        }
      }
    }

    return {
      title,
      description,
      paragraphs,
      steps: steps.length ? steps : listItems,
      codeBlocks,
      isHowToSteps: steps.length > 0,
    };
  }

  function extractFromPlainOrMarkdown(text, url) {
    const raw = String(text || "").replace(/\r\n/g, "\n");
    const codeBlocks = [];
    const noCode = raw.replace(/```([a-z0-9_+-]*)\n([\s\S]*?)```/gi, (_, lang, code) => {
      const trimmed = code.trim();
      if (trimmed.length >= 8 && trimmed.length <= 900 && codeBlocks.length < 4) {
        codeBlocks.push({ lang: lang || "", code: trimmed });
      }
      return "\n";
    });

    let title = "";
    const paragraphs = [];
    const steps = [];
    for (const block of noCode.split(/\n{2,}/)) {
      const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
      if (!lines.length) continue;
      const first = lines[0];
      if (!title && /^#\s+/.test(first)) {
        title = first.replace(/^#+\s+/, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").trim();
        continue;
      }
      for (const ln of lines) {
        // Strip markdown images/badges and keep link text
        const cleaned = ln
          .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
          .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
          .replace(/^#+\s+/, "")
          .replace(/<\/?[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        if (cleaned.length < 24 || BOILERPLATE_RE.test(cleaned)) continue;
        if (/^(?:[-*•]\s+|\d+[.)]\s+)/.test(ln)) {
          const item = cleaned.replace(/^(?:[-*•]\s+|\d+[.)]\s+)/, "").trim();
          if (item.length >= 16 && item.length <= 360) steps.push(item);
        } else if (cleaned.length >= 35) {
          paragraphs.push(cleaned);
        }
      }
      if (paragraphs.length + steps.length >= 45) break;
    }

    if (!title) {
      const pathTail = String(url || "").split("/").filter(Boolean).pop() || safeHost(url);
      title = decodeURIComponent(pathTail).replace(/\.(md|txt|json)$/i, "");
    }
    return { title, description: paragraphs[0] || "", paragraphs, steps, codeBlocks, isHowToSteps: false };
  }

  // ---------- Individual Free Zero-Key Knowledge Sources ----------

  async function searchWikipedia(query, lang, abortCtrl) {
    const cleanQ = cleanWikiQuery(query);
    const searchUrl =
      `https://${lang}.wikipedia.org/w/api.php?action=query&list=search` +
      `&srsearch=${encodeURIComponent(cleanQ)}&srlimit=3&utf8=1&format=json&origin=*`;
    const sRes = await fetchJson(searchUrl, { abortCtrl, timeoutMs: 8000 });
    let totalBytes = sRes.bytes;
    const hits = (sRes.data && sRes.data.query && sRes.data.query.search) || [];
    if (!hits.length) return { docs: [], bytes: totalBytes };

    // Filter out disambiguation pages if better hit exists
    const nonDisambig = hits.filter(
      (h) => !/\((значения|disambiguation)\)/i.test(h.title || "")
    );
    const chosen = (nonDisambig.length ? nonDisambig : hits).slice(0, 2);
    const pageIds = chosen.map((h) => h.pageid).join("|");

    const extUrl =
      `https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts|info` +
      `&inprop=url&explaintext=1&exsectionformat=plain&exchars=3800` +
      `&pageids=${pageIds}&format=json&origin=*`;
    const eRes = await fetchJson(extUrl, { abortCtrl, timeoutMs: 8500 });
    totalBytes += eRes.bytes;
    const pages = (eRes.data && eRes.data.query && eRes.data.query.pages) || {};

    const docs = [];
    for (const h of chosen) {
      const p = pages[String(h.pageid)];
      if (!p || !p.extract) continue;
      const paras = p.extract
        .split(/\n+/)
        .map((s) => cleanSpace(s))
        .filter((s) => s.length >= 38 && !/^(см\.\s+также|примечания|литература|ссылки|see also|references|external links)$/i.test(s));
      if (!paras.length) continue;
      docs.push({
        provider: lang === "ru" ? "Википедия" : "Wikipedia (EN)",
        title: p.title,
        url: p.fullurl || `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, "_"))}`,
        host: `${lang}.wikipedia.org`,
        paragraphs: paras,
        steps: [],
        codeBlocks: [],
        priority: 1.0,
      });
    }
    return { docs, bytes: totalBytes };
  }

  async function searchWikiHow(query, lang, abortCtrl) {
    const cleanQ = cleanSearchPhrase(query);
    const host = lang === "ru" ? "ru.wikihow.com" : "www.wikihow.com";
    const sUrl =
      `https://${host}/api.php?action=query&list=search` +
      `&srsearch=${encodeURIComponent(cleanQ)}&srlimit=2&utf8=1&format=json&origin=*`;
    const sRes = await fetchJson(sUrl, { abortCtrl, timeoutMs: 8500 });
    let totalBytes = sRes.bytes;
    const hits = (sRes.data && sRes.data.query && sRes.data.query.search) || [];
    if (!hits.length) return { docs: [], bytes: totalBytes };

    const top = hits[0];
    const pUrl =
      `https://${host}/api.php?action=parse&pageid=${top.pageid}&prop=text&format=json&origin=*`;
    const pRes = await fetchJson(pUrl, { abortCtrl, timeoutMs: 9000, maxBytes: 1200 * 1024 });
    totalBytes += pRes.bytes;
    const html = pRes.data && pRes.data.parse && pRes.data.parse.text && pRes.data.parse.text["*"];
    if (!html) return { docs: [], bytes: totalBytes };

    const parsed = extractFromHtml(html, `https://${host}/${encodeURIComponent(top.title.replace(/ /g, "-"))}`);
    if (!parsed.steps.length && !parsed.paragraphs.length) return { docs: [], bytes: totalBytes };

    return {
      docs: [{
        provider: "wikiHow",
        title: (lang === "ru" && !/^как\s/i.test(top.title) ? "Как " + top.title : top.title),
        url: `https://${host}/${encodeURIComponent(top.title.replace(/ /g, "-"))}`,
        host,
        paragraphs: parsed.paragraphs.slice(0, 4),
        steps: parsed.steps.slice(0, 10),
        codeBlocks: [],
        isHowToSteps: true,
        priority: 1.25,
      }],
      bytes: totalBytes,
    };
  }

  async function searchStackExchange(query, lang, abortCtrl) {
    const site = lang === "ru" ? "ru.stackoverflow" : "stackoverflow";
    const q = cleanSearchPhrase(query);
    const sUrl =
      `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance` +
      `&q=${encodeURIComponent(q)}&accepted=True&answers=1&pagesize=2&site=${site}`;
    const sRes = await fetchJson(sUrl, { abortCtrl, timeoutMs: 8000 });
    let totalBytes = sRes.bytes;
    let items = (sRes.data && sRes.data.items) || [];
    if (!items.length) {
      // Relax accepted=True requirement
      const sUrl2 =
        `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance` +
        `&q=${encodeURIComponent(q)}&answers=1&pagesize=2&site=${site}`;
      const sRes2 = await fetchJson(sUrl2, { abortCtrl, timeoutMs: 8000 });
      totalBytes += sRes2.bytes;
      items = (sRes2.data && sRes2.data.items) || [];
    }
    if (!items.length) return { docs: [], bytes: totalBytes };

    const topQ = items[0];
    const aUrl =
      `https://api.stackexchange.com/2.3/questions/${topQ.question_id}/answers` +
      `?order=desc&sort=votes&pagesize=1&site=${site}&filter=withbody`;
    const aRes = await fetchJson(aUrl, { abortCtrl, timeoutMs: 8000 });
    totalBytes += aRes.bytes;
    const ans = aRes.data && aRes.data.items && aRes.data.items[0];
    if (!ans || !ans.body) return { docs: [], bytes: totalBytes };

    const parsed = extractFromHtml(ans.body, topQ.link);
    return {
      docs: [{
        provider: lang === "ru" ? "Stack Overflow (RU)" : "Stack Overflow",
        title: decodeHtmlEntities(topQ.title || query),
        url: topQ.link,
        host: site + ".com",
        paragraphs: parsed.paragraphs.slice(0, 6),
        steps: parsed.steps.slice(0, 8),
        codeBlocks: parsed.codeBlocks.slice(0, 2),
        priority: 1.2,
      }],
      bytes: totalBytes,
    };
  }

  async function searchDuckDuckGoInstant(query, abortCtrl) {
    const url =
      `https://api.duckduckgo.com/?q=${encodeURIComponent(cleanSearchPhrase(query))}` +
      `&format=json&no_html=1&skip_disambig=1`;
    const r = await fetchJson(url, { abortCtrl, timeoutMs: 7000 });
    const d = r.data || {};
    const paras = [];
    if (d.AbstractText && d.AbstractText.length >= 35) paras.push(cleanSpace(d.AbstractText));
    if (d.Answer && String(d.Answer).length >= 12) paras.push(cleanSpace(String(d.Answer)));
    if (Array.isArray(d.RelatedTopics)) {
      for (const rt of d.RelatedTopics.slice(0, 4)) {
        if (rt && rt.Text && rt.Text.length >= 35) paras.push(cleanSpace(rt.Text));
      }
    }
    if (!paras.length) return { docs: [], bytes: r.bytes };
    const srcUrl = isValidHttpsUrl(d.AbstractURL) ? d.AbstractURL : "https://duckduckgo.com/";
    return {
      docs: [{
        provider: d.AbstractSource ? `DuckDuckGo (${d.AbstractSource})` : "DuckDuckGo",
        title: d.Heading || cleanSearchPhrase(query),
        url: srcUrl,
        host: safeHost(srcUrl),
        paragraphs: paras,
        steps: [],
        codeBlocks: [],
        priority: 0.95,
      }],
      bytes: r.bytes,
    };
  }

  function unwrapDdgHref(href) {
    let u = decodeHtmlEntities(String(href || "").trim());
    if (u.startsWith("//")) u = "https:" + u;
    try {
      const parsed = new URL(u);
      if (parsed.hostname.includes("duckduckgo.com") && parsed.searchParams.get("uddg")) {
        u = parsed.searchParams.get("uddg");
      }
    } catch (_) {}
    return isValidHttpsUrl(u) ? u : null;
  }

  async function searchDuckDuckGoWeb(query, lang, abortCtrl, onProgress) {
    const kl = lang === "ru" ? "ru-ru" : "wt-wt";
    const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=${kl}`;
    const res = await smartFetch(ddgUrl, {
      abortCtrl,
      timeoutMs: 9000,
      accept: "text/html,application/xhtml+xml",
    });
    let totalBytes = res.bytes;
    const html = res.text || "";

    // Extract search result links + snippets
    const links = [];
    const seenHosts = new Set();
    const aRe = /<a[^>]+class=["'][^"']*result__a[^"']*["'][^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = aRe.exec(html)) !== null && links.length < 6) {
      const target = unwrapDdgHref(m[1]);
      if (!target) continue;
      const host = safeHost(target);
      if (!host || SKIP_WEB_HOSTS.has(host) || seenHosts.has(host)) continue;
      // Skip already-covered wiki/SO direct duplicates unless needed
      seenHosts.add(host);
      links.push({ url: target, host, title: stripTagsInline(m[2]) });
    }

    // Grab inline search snippets as fast fallback
    const snippets = [];
    const snRe = /<(?:a|div)[^>]+class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div)>/gi;
    let sm;
    while ((sm = snRe.exec(html)) !== null && snippets.length < 5) {
      const t = stripTagsInline(sm[1]);
      if (t.length >= 35) snippets.push(t);
    }

    const docs = [];
    // Actually download and read the top 2 web pages in parallel!
    const toRead = links.slice(0, 2);
    if (toRead.length > 0) {
      if (onProgress) onProgress(`читаю ${toRead.map((x) => x.host).join(", ")}…`);
      const fetched = await Promise.allSettled(
        toRead.map((lk) => fetchSingleUrl(lk.url, abortCtrl, 7500))
      );
      for (let i = 0; i < fetched.length; i++) {
        const f = fetched[i];
        if (f.status === "fulfilled" && f.value && f.value.doc) {
          totalBytes += f.value.bytes;
          docs.push(f.value.doc);
        }
      }
    }

    if (docs.length === 0 && snippets.length > 0) {
      const first = links[0] || { url: "https://duckduckgo.com/", host: "duckduckgo.com", title: query };
      docs.push({
        provider: "Web-поиск",
        title: first.title || query,
        url: first.url,
        host: first.host,
        paragraphs: snippets,
        steps: [],
        codeBlocks: [],
        priority: 0.75,
      });
    }

    return { docs, bytes: totalBytes };
  }

  async function searchPyPIOrNpm(query, abortCtrl) {
    const q = String(query || "").trim();
    let totalBytes = 0;
    const docs = [];

    // Explicit PyPI/pip query: "pip install fastapi", "pypi requests"
    const pipM = q.match(/\b(?:pip\s+install|pypi)\s+([a-z0-9._-]{2,48})\b/i);
    if (pipM) {
      const pkg = pipM[1].toLowerCase();
      try {
        const r = await fetchJson(`https://pypi.org/pypi/${encodeURIComponent(pkg)}/json`, {
          abortCtrl,
          timeoutMs: 8000,
          maxBytes: 2400 * 1024,
        });
        totalBytes += r.bytes;
        const info = r.data && r.data.info;
        if (info && info.name) {
          const parsedDesc = extractFromPlainOrMarkdown(info.description || "", info.package_url || "");
          const paras = [];
          if (info.summary) paras.push(`${info.name} (v${info.version}) — ${info.summary}`);
          if (info.requires_python) paras.push(`Требуемая версия Python: ${info.requires_python}. Лицензия: ${info.license || "см. страницу пакета"}.`);
          paras.push(...parsedDesc.paragraphs.slice(0, 6));
          const codeBlocks = [{ lang: "bash", code: `pip install ${info.name}` }, ...parsedDesc.codeBlocks.slice(0, 1)];
          docs.push({
            provider: "PyPI",
            title: `${info.name} — Python пакет (v${info.version})`,
            url: info.package_url || `https://pypi.org/project/${info.name}/`,
            host: "pypi.org",
            paragraphs: paras,
            steps: parsedDesc.steps.slice(0, 6),
            codeBlocks,
            priority: 1.35,
          });
        }
      } catch (_) {}
    }

    // Explicit npm query: "npm install axios", "npm vite", "npmjs zod" (/latest is compact ~5 KB!)
    const npmM = q.match(/\b(?:npm\s+(?:install|i)|npmjs|npm)\s+(@?[a-z0-9._/-]{2,64})\b/i);
    if (npmM) {
      const pkg = npmM[1].toLowerCase();
      const encPkg = encodeURIComponent(pkg).replace("%2F", "/");
      try {
        const r = await fetchJson(`https://registry.npmjs.org/${encPkg}/latest`, {
          abortCtrl,
          timeoutMs: 8000,
          maxBytes: 400 * 1024,
        });
        totalBytes += r.bytes;
        const d = r.data;
        if (d && d.name) {
          const latest = d.version || "";
          const parsedReadme = extractFromPlainOrMarkdown(d.readme || "", "");
          const paras = [];
          if (d.description) paras.push(`${d.name}${latest ? " (v" + latest + ")" : ""} — ${d.description}`);
          if (Array.isArray(d.keywords) && d.keywords.length) {
            paras.push(`Ключевые возможности: ${d.keywords.slice(0, 10).join(", ")}.`);
          }
          if (d.homepage) paras.push(`Домашняя страница: ${d.homepage}.`);
          if (d.license) paras.push(`Лицензия: ${typeof d.license === "string" ? d.license : (d.license.type || "")}.`);
          paras.push(...parsedReadme.paragraphs.slice(0, 6));
          docs.push({
            provider: "npm",
            title: `${d.name} — npm пакет${latest ? " (v" + latest + ")" : ""}`,
            url: `https://www.npmjs.com/package/${d.name}`,
            host: "npmjs.com",
            paragraphs: paras,
            steps: parsedReadme.steps.slice(0, 6),
            codeBlocks: [{ lang: "bash", code: `npm install ${d.name}` }, ...parsedReadme.codeBlocks.slice(0, 1)],
            priority: 1.35,
          });
        }
      } catch (_) {}
    }

    return { docs, bytes: totalBytes };
  }

  async function searchGitHub(query, abortCtrl) {
    const cleanQ = cleanWikiQuery(query)
      .replace(/\b(github|гитхаб|repo|repository|репозитори[йяею]?)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (cleanQ.length < 2) return { docs: [], bytes: 0 };
    const sUrl =
      `https://api.github.com/search/repositories?q=${encodeURIComponent(cleanQ)}&sort=stars&order=desc&per_page=2`;
    const sRes = await fetchJson(sUrl, { abortCtrl, timeoutMs: 8000 });
    let totalBytes = sRes.bytes;
    const repos = (sRes.data && sRes.data.items) || [];
    if (!repos.length) return { docs: [], bytes: totalBytes };

    const repo = repos[0];
    const paras = [];
    if (repo.description) {
      paras.push(`${repo.full_name} (★ ${Number(repo.stargazers_count || 0).toLocaleString("en-US")}${repo.language ? ", " + repo.language : ""}) — ${repo.description}`);
    }
    if (Array.isArray(repo.topics) && repo.topics.length) {
      paras.push(`Теги: ${repo.topics.slice(0, 8).join(", ")}.`);
    }

    let steps = [];
    let codeBlocks = [];
    // Download raw README excerpt for real content!
    try {
      const rmUrl = `https://api.github.com/repos/${repo.full_name}/readme`;
      const rmRes = await fetchJson(rmUrl, { abortCtrl, timeoutMs: 7500, maxBytes: 800 * 1024 });
      totalBytes += rmRes.bytes;
      if (rmRes.data && rmRes.data.content) {
        const b64 = String(rmRes.data.content).replace(/\s+/g, "");
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const md = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
        const parsed = extractFromPlainOrMarkdown(md, repo.html_url);
        paras.push(...parsed.paragraphs.slice(0, 6));
        steps = parsed.steps.slice(0, 6);
        codeBlocks = parsed.codeBlocks.slice(0, 2);
      }
    } catch (_) {}

    if (!paras.length) return { docs: [], bytes: totalBytes };
    return {
      docs: [{
        provider: "GitHub",
        title: `${repo.name}${repo.description ? " — " + repo.description.slice(0, 60) : ""}`,
        url: repo.html_url,
        host: "github.com",
        paragraphs: paras,
        steps,
        codeBlocks,
        priority: 0.9,
      }],
      bytes: totalBytes,
    };
  }

  async function fetchSingleUrl(url, abortCtrl, timeoutMs) {
    const isJsonUrl = /\.json(\?|$)|\/json(\?|$)/i.test(url);
    const res = await smartFetch(url, {
      abortCtrl,
      timeoutMs: timeoutMs || 10500,
      maxBytes: isJsonUrl ? 1800 * 1024 : MAX_BYTES_PER_REQ,
      accept: "text/html,text/markdown,text/plain,application/json;q=0.9,*/*;q=0.5",
    });
    const ct = (res.contentType || "").toLowerCase();
    const host = safeHost(url);

    let parsed;
    if (ct.includes("application/json") || /\.json(\?|$)/i.test(url)) {
      let pretty = res.text.slice(0, 1200);
      let title = host;
      const paras = [];
      try {
        const obj = JSON.parse(res.text);
        if (obj && typeof obj === "object" && !Array.isArray(obj)) {
          title = String(obj.title || obj.name || obj.full_name || host);
          if (obj.description || obj.summary) paras.push(String(obj.description || obj.summary));
          if (obj.info && obj.info.summary) {
            title = obj.info.name || title;
            paras.push(`${obj.info.name} (v${obj.info.version}) — ${obj.info.summary}`);
          }
          const keys = Object.keys(obj).slice(0, 10);
          paras.push(`JSON-документ содержит поля: ${keys.join(", ")}.`);
        }
        pretty = JSON.stringify(obj, null, 2).slice(0, 700);
      } catch (_) {}
      parsed = {
        title,
        description: paras[0] || "",
        paragraphs: paras.length ? paras : [cleanSpace(res.text.slice(0, 500))],
        steps: [],
        codeBlocks: [{ lang: "json", code: pretty }],
        isHowToSteps: false,
      };
    } else if (ct.includes("text/plain") || ct.includes("text/markdown") || /\.(md|txt|rst)(\?|$)/i.test(url)) {
      parsed = extractFromPlainOrMarkdown(res.text, url);
    } else {
      parsed = extractFromHtml(res.text, url);
    }

    if (!parsed.paragraphs.length && !parsed.steps.length && !parsed.codeBlocks.length) {
      return { doc: null, bytes: res.bytes };
    }
    return {
      doc: {
        provider: host || "URL",
        title: parsed.title || host,
        url,
        host,
        paragraphs: parsed.paragraphs,
        steps: parsed.steps,
        codeBlocks: parsed.codeBlocks,
        isHowToSteps: parsed.isHowToSteps,
        priority: 1.1,
      },
      bytes: res.bytes,
    };
  }

  // ---------- Relevance Scoring, Extractive Synthesis & Paraphrasing ----------

  function scoreTextRelevance(text, qToks) {
    if (!qToks.length) return 0.35;
    const tToks = contentTokens(text);
    if (!tToks.length) return 0;
    let matched = 0;
    for (const qt of qToks) {
      if (tToks.some((tt) => tokensMatch(qt, tt))) matched++;
    }
    return matched / qToks.length;
  }

  function scoreDocument(doc, qToks, isDirectUrl) {
    if (isDirectUrl) return 10;
    const titleRel = scoreTextRelevance(doc.title || "", qToks);
    const sampleBody = [
      ...(doc.paragraphs || []).slice(0, 4),
      ...(doc.steps || []).slice(0, 4),
    ].join(" ");
    const bodyRel = scoreTextRelevance(sampleBody, qToks);
    const stepBonus = doc.isHowToSteps ? 0.16 : 0;
    const codeBonus = (doc.codeBlocks && doc.codeBlocks.length) ? 0.08 : 0;
    return (0.52 * titleRel + 0.48 * bodyRel + stepBonus + codeBonus) * (doc.priority || 1.0);
  }

  function extractSalientKeywords(title, query, paragraphs, steps) {
    const freq = new Map();
    const add = (str, weight) => {
      for (const w of contentTokens(str)) {
        if (w.length < 3) continue;
        freq.set(w, (freq.get(w) || 0) + weight);
      }
    };
    add(query, 4.0);
    add(title, 3.5);
    for (const p of (paragraphs || []).slice(0, 6)) add(p, 1.0);
    for (const s of (steps || []).slice(0, 8)) add(s, 1.0);

    return Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 18)
      .map(([w]) => w);
  }

  function buildTrainingQuestions(rawQuery, docTitle, isDirectUrl) {
    const out = [];
    const seen = new Set();
    const push = (q) => {
      const t = cleanSpace(String(q || "").replace(/[?!.]+$/, ""));
      const n = normalize(t);
      if (!n || n.length < 2 || seen.has(n)) return;
      seen.add(n);
      out.push(t);
    };

    if (!isDirectUrl || !/^https?:\/\//i.test(rawQuery)) {
      push(rawQuery);
      const cleaned = cleanSearchPhrase(rawQuery);
      push(cleaned);
      const core = cleanWikiQuery(rawQuery);
      if (core.length >= 3 && core !== cleaned) push(core);
      if (hasCyrillic(rawQuery)) {
        if (!/^как\s/i.test(rawQuery) && core.length >= 3) push(`что такое ${core}`);
      } else if (core.length >= 3 && !/^what\s/i.test(rawQuery)) {
        push(`what is ${core}`);
      }
    }

    if (docTitle && docTitle.length >= 2 && docTitle.length <= 120) {
      push(docTitle);
      const shortTitle = docTitle.split(/\s+[—–-]\s+/)[0].trim();
      if (shortTitle.length >= 2) {
        push(shortTitle);
        if (hasCyrillic(shortTitle) && !/^как\s/i.test(shortTitle)) {
          push(`что такое ${shortTitle}`);
          push(`расскажи про ${shortTitle}`);
        }
      }
    }

    if (isDirectUrl) {
      const host = safeHost(rawQuery);
      if (host && out.length === 0) push(host);
    }

    return out.slice(0, 6);
  }

  function trimToSentence(str, maxLen) {
    const t = cleanSpace(str);
    if (t.length <= maxLen) return t;
    const cut = t.slice(0, maxLen);
    const lastStop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
    if (lastStop >= maxLen * 0.52) return cut.slice(0, lastStop + 1).trim();
    return cut.replace(/\s+\S*$/, "").trim() + "…";
  }

  function synthesizeKnowledge(item, docs, bytesRead) {
    const isDirectUrl = Boolean(item.url);
    const qToks = contentTokens(isDirectUrl && item.query === item.url ? "" : item.query);
    const isHowTo = HOWTO_HINTS.test(item.query);

    // Rank docs by relevance
    const ranked = docs
      .map((d) => ({ doc: d, rel: scoreDocument(d, qToks, isDirectUrl) }))
      .sort((a, b) => b.rel - a.rel);

    // Reject completely irrelevant search hits (keep direct URLs unconditionally)
    const minRel = isDirectUrl ? 0 : (qToks.length >= 2 ? 0.20 : 0.16);
    const good = ranked.filter((x) => x.rel >= minRel).slice(0, 2);
    if (!good.length) return null;

    const primary = good[0].doc;
    const secondary = good[1] ? good[1].doc : null;
    const displayTitle =
      !isDirectUrl && item.query.length <= 90 && primary.title.length > 75
        ? capitalize(item.query)
        : (primary.title || capitalize(item.query));

    // Select best intro / summary paragraphs
    const allParas = [];
    const seenSig = new Set();
    const collectParas = (d, bonus) => {
      (d.paragraphs || []).forEach((p, idx) => {
        const sig = normalize(p).slice(0, 56);
        if (!sig || seenSig.has(sig)) return;
        seenSig.add(sig);
        const posScore = idx === 0 ? 0.42 : idx === 1 ? 0.25 : Math.max(0, 0.16 - idx * 0.02);
        const rel = scoreTextRelevance(p, qToks);
        allParas.push({ text: p, score: rel * 0.65 + posScore + bonus, idx, fromPrimary: d === primary });
      });
    };
    collectParas(primary, 0.22);
    if (secondary) collectParas(secondary, 0.0);

    // Keep primary's lead sentence first when coherent, then highest-scoring remaining
    const leadPara = allParas.find((p) => p.fromPrimary && p.idx === 0) || allParas[0];
    const restParas = allParas
      .filter((p) => p !== leadPara)
      .sort((a, b) => b.score - a.score);

    // Collect best steps / bullets
    const steps = [];
    const seenStep = new Set();
    for (const g of good) {
      for (const st of (g.doc.steps || [])) {
        const sig = normalize(st).slice(0, 48);
        if (!sig || seenStep.has(sig)) continue;
        seenStep.add(sig);
        steps.push(st);
        if (steps.length >= 10) break;
      }
      if (steps.length >= 10) break;
    }

    // Collect code snippet (up to 1 main + 1 followup)
    const codeBlocks = [];
    for (const g of good) {
      for (const cb of (g.doc.codeBlocks || [])) {
        if (cb && cb.code && cb.code.length >= 8) codeBlocks.push(cb);
      }
    }

    // Assemble crisp Markdown answer
    const parts = [];
    parts.push(`**${displayTitle}**`);
    let usedChars = displayTitle.length;

    if (leadPara) {
      const t = trimToSentence(leadPara.text, steps.length >= 3 ? 340 : 480);
      parts.push(t);
      usedChars += t.length;
    }

    const usedRest = [];
    if (steps.length >= 2 && (isHowTo || primary.isHowToSteps || steps.length >= 3)) {
      const shownSteps = steps.slice(0, 6);
      const listMd = shownSteps
        .map((st, i) => (isHowTo || primary.isHowToSteps ? `${i + 1}. ` : "- ") + trimToSentence(st, 220))
        .join("\n");
      parts.push(listMd);
      usedChars += listMd.length;
    } else {
      for (const p of restParas) {
        if (usedChars > 1050 || usedRest.length >= 2) break;
        const t = trimToSentence(p.text, 400);
        parts.push(t);
        usedRest.push(p);
        usedChars += t.length;
      }
    }

    if (codeBlocks.length > 0 && usedChars < 1450) {
      const cb = codeBlocks[0];
      const lang = cb.lang || "";
      const code = cb.code.slice(0, 520);
      parts.push("```" + lang + "\n" + code + "\n```");
    }

    const sources = good.map((g) => ({
      title: g.doc.title || g.doc.host,
      url: g.doc.url,
      host: g.doc.host || safeHost(g.doc.url),
      provider: g.doc.provider || g.doc.host,
    }));
    const srcLine = sources
      .map((s) => `[${s.provider}: ${s.host}](${s.url})`)
      .join(" · ");
    parts.push(`*Изучено из сети:* ${srcLine}`);

    // Build richer followup ("Подробнее") from remaining steps & paragraphs!
    const fParts = [];
    const extraSteps = steps.slice(6, 12);
    const extraParas = restParas.filter((p) => !usedRest.includes(p)).slice(0, 4);
    if (extraSteps.length) {
      fParts.push("**Дополнительные шаги:**");
      fParts.push(extraSteps.map((st, i) => `${i + 7}. ${trimToSentence(st, 240)}`).join("\n"));
    }
    for (const p of extraParas) {
      if (fParts.join("\n\n").length > 1800) break;
      fParts.push(trimToSentence(p.text, 480));
    }
    if (codeBlocks.length > 1 && fParts.join("\n\n").length < 1900) {
      const cb2 = codeBlocks[1];
      fParts.push("```" + (cb2.lang || "") + "\n" + cb2.code.slice(0, 600) + "\n```");
    }
    if (fParts.length) {
      fParts.push(`*Источники:* ${srcLine}`);
    }

    const questions = buildTrainingQuestions(
      item.query,
      primary.title,
      isDirectUrl
    );
    const keywords = extractSalientKeywords(
      primary.title,
      isDirectUrl && item.query === item.url ? "" : item.query,
      primary.paragraphs,
      steps
    );

    return {
      title: displayTitle,
      questions,
      keywords,
      answer: parts.join("\n\n"),
      followup: fParts.join("\n\n").slice(0, 2400),
      sources,
      providersUsed: Array.from(new Set(sources.map((s) => s.provider))),
      bytesRead,
      relevance: good[0].rel,
    };
  }

  // ---------- Main Orchestrator: Learn One Query / URL ----------

  async function researchItem(item, opts) {
    const abortCtrl = opts && opts.abortCtrl;
    const onProgress = (opts && opts.onProgress) || (() => {});
    let totalBytes = 0;
    const errors = [];

    if (item.invalidUrl) {
      return { ok: false, error: "Некорректная ссылка (поддерживаются только HTTPS-адреса).", bytesRead: 0 };
    }

    // Case 1: Direct URL download & read
    if (item.url) {
      onProgress(`скачиваю ${safeHost(item.url)}…`);
      try {
        const res = await fetchSingleUrl(item.url, abortCtrl, 12000);
        totalBytes += res.bytes;
        if (!res.doc) {
          return { ok: false, error: "Не удалось извлечь текст со страницы (возможно, пустая или требует JS-рендеринг).", bytesRead: totalBytes };
        }
        const synth = synthesizeKnowledge(item, [res.doc], totalBytes);
        return synth
          ? { ok: true, data: synth, bytesRead: totalBytes }
          : { ok: false, error: "На странице не найдено осмысленного текста.", bytesRead: totalBytes };
      } catch (err) {
        if (err && err.message === "ABORTED") throw err;
        return { ok: false, error: formatNetError(err, safeHost(item.url)), bytesRead: totalBytes };
      }
    }

    // Case 2: Multi-source web research for a natural query
    const query = item.query;
    const lang = hasCyrillic(query) ? "ru" : "en";
    const isHowTo = HOWTO_HINTS.test(query);
    const isCode = CODE_HINTS.test(query);

    const docs = [];
    const tasks = [];
    const taskNames = [];

    const addTask = (name, promise) => {
      taskNames.push(name);
      tasks.push(promise);
    };

    // Tier 1: Fast structured open APIs in parallel
    if (/\b(?:pip\s+install|pypi|npm\s+(?:install|i)|npmjs|npm)\s+@?[a-z0-9]/i.test(query)) {
      addTask("PyPI/npm", searchPyPIOrNpm(query, abortCtrl));
    }
    if (isHowTo) {
      addTask("wikiHow", searchWikiHow(query, lang, abortCtrl));
    }
    if (isCode) {
      addTask("StackOverflow", searchStackExchange(query, lang, abortCtrl));
    }
    addTask(lang === "ru" ? "Википедия" : "Wikipedia", searchWikipedia(query, lang, abortCtrl));
    addTask("DuckDuckGo", searchDuckDuckGoInstant(query, abortCtrl));

    onProgress(`ищу (${taskNames.join(", ")})…`);
    const settled = await Promise.allSettled(tasks);
    for (let i = 0; i < settled.length; i++) {
      const s = settled[i];
      if (s.status === "fulfilled" && s.value) {
        totalBytes += s.value.bytes || 0;
        if (Array.isArray(s.value.docs)) docs.push(...s.value.docs);
      } else if (s.status === "rejected") {
        if (s.reason && s.reason.message === "ABORTED") throw s.reason;
        errors.push(`${taskNames[i]}: ${s.reason && s.reason.message ? s.reason.message : "err"}`);
      }
    }

    if (abortCtrl && abortCtrl.aborted) throw new Error("ABORTED");

    // Check if Tier 1 already gave us a strong match
    let bestSoFar = docs.length ? synthesizeKnowledge(item, docs, totalBytes) : null;
    const needMore = !bestSoFar || (isHowTo && !docs.some((d) => d.isHowToSteps) && bestSoFar.relevance < 0.72) || bestSoFar.relevance < 0.48;

    // Tier 2: Full web search + page reading (DuckDuckGo HTML) + EN Wikipedia + GitHub fallback
    if (needMore) {
      const t2Tasks = [];
      const t2Names = [];
      t2Names.push("Web-поиск");
      t2Tasks.push(searchDuckDuckGoWeb(query, lang, abortCtrl, onProgress));

      if (lang === "ru") {
        // Also try English Wikipedia when query has Latin tech/brand terms
        if (/[a-z]{3,}/i.test(query)) {
          t2Names.push("Wikipedia EN");
          t2Tasks.push(searchWikipedia(query, "en", abortCtrl));
        }
        if (isCode && !docs.some((d) => d.provider && d.provider.includes("Stack"))) {
          t2Names.push("StackOverflow EN");
          t2Tasks.push(searchStackExchange(query, "en", abortCtrl));
        }
      }
      if (isCode || /\b(github|гитхаб|repo|репозитор|библиотек|open\s*source)\b/i.test(query) || !docs.length) {
        t2Names.push("GitHub");
        t2Tasks.push(searchGitHub(query, abortCtrl));
      }

      onProgress(`углублённый поиск (${t2Names.join(", ")})…`);
      const s2 = await Promise.allSettled(t2Tasks);
      for (let i = 0; i < s2.length; i++) {
        const s = s2[i];
        if (s.status === "fulfilled" && s.value) {
          totalBytes += s.value.bytes || 0;
          if (Array.isArray(s.value.docs)) docs.push(...s.value.docs);
        } else if (s.status === "rejected") {
          if (s.reason && s.reason.message === "ABORTED") throw s.reason;
          errors.push(`${t2Names[i]}: ${s.reason && s.reason.message ? s.reason.message : "err"}`);
        }
      }
    }

    if (!docs.length) {
      const allFailed = errors.length >= tasks.length;
      const hint = allFailed
        ? "Нет доступа к интернету или источники заблокированы сетью."
        : "Не удалось найти подходящие статьи по этому запросу.";
      return { ok: false, error: hint, details: errors.slice(0, 3).join("; "), bytesRead: totalBytes };
    }

    const finalSynth = synthesizeKnowledge(item, docs, totalBytes);
    if (!finalSynth) {
      return {
        ok: false,
        error: "Найденные страницы оказались не по теме — уточните формулировку или передайте прямую `https://` ссылку.",
        bytesRead: totalBytes,
      };
    }
    return { ok: true, data: finalSynth, bytesRead: totalBytes };
  }

  function formatNetError(err, host) {
    const msg = String((err && err.message) || err || "");
    if (msg === "ABORTED") return "Остановлено пользователем.";
    if (msg.includes("AbortError")) return `Превышено время ожидания (${host}).`;
    if (msg.startsWith("HTTP_")) return `Сервер ${host} вернул ошибку ${msg.replace("HTTP_", "HTTP ")}.`;
    if (msg === "ONLY_HTTPS_ALLOWED") return "Разрешены только защищённые HTTPS-ссылки.";
    return `Не удалось подключиться к ${host} (проверьте интернет или доступность сайта).`;
  }

  function formatBytes(n) {
    if (n < 1024) return `${n} Б`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} КБ`;
    return `${(n / (1024 * 1024)).toFixed(2)} МБ`;
  }

  function usageHelpMarkdown() {
    return (
      `**Команда \`/Learn_how\` — обучение из интернета**\n\n` +
      `Отправьте команду и перечислите с новой строки темы, вопросы или прямые \`https://\` ссылки — ` +
      `я сама найду информацию в сети (Википедия, wikiHow, Stack Overflow, GitHub, PyPI/npm и веб-страницы), ` +
      `прочитаю, составлю выжимку, дообучу нейросеть (**32 шага Adam**) и сохраню знания **навсегда** (будут работать даже офлайн).\n\n` +
      `**Пример:**\n` +
      "```text\n" +
      "/Learn_how\n\n" +
      "как сварить борщ\n\n" +
      "как настроить ssh ключ для git\n\n" +
      "что такое Docker\n\n" +
      "https://ru.wikipedia.org/wiki/Квантовый_компьютер\n" +
      "```\n\n" +
      `**Дополнительно:**\n` +
      `- \`вопрос | https://ссылка\` — выучить конкретную страницу под вашим вопросом\n` +
      `- \`/web <запрос>\` — быстро найти и ответить без обязательного сохранения\n` +
      `- За один раз можно передать до **${MAX_BATCH} запросов** (обучение можно остановить кнопкой **Стоп**).`
    );
  }

  root.IskraWebLearner = {
    MAX_BATCH,
    parseLearnCommand,
    smartFetch,
    extractFromHtml,
    extractFromPlainOrMarkdown,
    synthesizeKnowledge,
    researchItem,
    formatBytes,
    usageHelpMarkdown,
    cleanSearchPhrase,
    cleanWikiQuery,
  };
})(typeof window !== "undefined" ? window : globalThis);
