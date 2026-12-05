/**
 * illsuion gpt — Local Semantic Knowledge Graph & Multi-Hop Reasoning Engine (v2.4)
 * ---------------------------------------------------------------------------------
 * Goes beyond returning a single memorized KB card verbatim:
 *   1. Indexes ALL base (194) + GitHub cloud + manual + /Learn_how + unlimited auto-learned
 *      entries into a packed Float32Array(N × 96) semantic matrix + IDF inverted keyword index.
 *   2. Decomposes the user's question (compare / relation / causal / multi-part / howto / explain / synthesis).
 *   3. Runs Multi-Hop Graph Retrieval:
 *        • Hop 1: primary nodes for the full query AND each decomposed sub-clause
 *        • Hop 2: bridge nodes linking distinct concepts via ℝ⁹⁶ cosine geometry + shared rare IDF terms
 *   4. Performs MMR (Maximal Marginal Relevance) sentence selection across linked topics so
 *      the response synthesizes ideas into a fresh, non-redundant analytical answer with a
 *      transparent step-by-step reasoning chain ("💭 Ход рассуждений").
 *   5. Also builds compact RAG context blocks when the user chats in external Free API mode!
 */
(function (root) {
  "use strict";

  const RU_EXTRA_STOP = new Set([
    "это", "как", "что", "для", "или", "при", "про", "без", "над", "под", "между", "через",
    "так", "также", "такой", "такая", "такое", "такие", "если", "когда", "чтобы", "потому",
    "поэтому", "очень", "более", "менее", "может", "могут", "можно", "нужно", "надо", "есть",
    "быть", "был", "была", "были", "будет", "этого", "этой", "этом", "этих", "свой", "свои",
    "его", "ее", "их", "она", "они", "оно", "мы", "вы", "он", "все", "всё", "вся", "всех",
    "один", "одна", "одно", "два", "две", "три", "другой", "другие", "которые", "который",
    "которая", "которое", "является", "источник", "википедия", "статья", "расскажи", "объясни",
    "скажи", "покажи", "напиши", "сравни", "связан", "связаны", "связано", "связь", "общего",
    "отличие", "отличия", "разница", "лучше", "чем", "почему", "зачем", "влияет", "влияние",
    "знаешь", "знаеш", "умеешь", "можешь", "слышал", "слыхал", "подскажи", "язык", "языки", "языке", "языков", "программирования", "программирование", "такое", "такой", "такая",
    "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "have", "has",
    "package", "install", "npm", "pypi", "https", "http", "www", "org", "com", "wiki",
  ]);

  const SIMPLE_DIRECT_IDS = new Set([
    "greet_hello", "greet_bye", "greet_thanks", "greet_howareyou",
    "meta_who", "meta_name", "meta_help", "meta_creator",
  ]);

  function norm(s) {
    if (root.IskraNeural && typeof root.IskraNeural.normalizeText === "function") {
      return root.IskraNeural.normalizeText(String(s || ""));
    }
    return String(s || "").toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9]+/g, " ").trim();
  }

  function tokenizeContent(str, extraSw) {
    const clean = String(str || "")
      .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, "$1")
      .replace(/https?:\/\/\S+/g, " ")
      .replace(/```[\s\S]*?```/g, " ")
      .toLowerCase()
      .replace(/ё/g, "е");
    const raw = clean.match(/[a-zа-я0-9_+#-]{3,}/g) || [];
    const out = [];
    for (let i = 0; i < raw.length; i++) {
      const w = raw[i];
      if (/^\d+$/.test(w)) continue;
      if (RU_EXTRA_STOP.has(w)) continue;
      if (extraSw && extraSw.has(w)) continue;
      out.push(w);
    }
    return out;
  }

  // Lightweight Russian/English stem for cross-form concept linking ("нейросети" <-> "нейросеть")
  function lightStem(w) {
    if (!w || w.length < 5) return w;
    if (/[а-я]/.test(w)) {
      return w.replace(/(?:иями|ями|ами|иях|ого|ему|ыми|ими|ость|ение|ание|ция|ции|тию|ией|ой|ей|ых|их|ом|ем|ам|ям|ах|ях|ов|ев|ий|ый|ая|яя|ое|ее|ые|ие|ую|юю|ть|ти|ет|ит|ут|ют|ат|ят|ся|сь|а|я|о|е|и|ы|у|ю)$/, "");
    }
    return w.replace(/(?:tions|tion|ings|ing|ment|ness|able|ible|ies|ied|ed|es|s)$/, "");
  }

  function stripMarkdownForSentence(md) {
    return String(md || "")
      .replace(/\*Источник:[\s\S]*$/i, "")
      .replace(/\*Источники:[\s\S]*$/i, "")
      .replace(/\*Полная статья:[\s\S]*$/i, "")
      .replace(/```[\s\S]*?```/g, "")
      .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, "$1")
      .replace(/[*_`#>]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function extractCodeBlock(md) {
    const m = String(md || "").match(/```[a-zA-Z0-9_+-]*\n[\s\S]*?```/);
    return m ? m[0] : "";
  }

  function splitSentences(md) {
    const plain = stripMarkdownForSentence(md);
    if (!plain) return [];
    const parts = plain
      .replace(/([.!?…])\s+(?=[А-ЯA-ZЁ0-9«"(])/g, "$1\u0000")
      .replace(/\s*[•▪]\s+/g, "\u0000")
      .split("\u0000")
      .map((s) => s.trim())
      .filter((s) => s.length >= 28 && s.length <= 360);
    if (parts.length > 0) return parts;
    return plain.length >= 20 ? [plain.slice(0, 320)] : [];
  }

  function cosineFlat(a, bArr, bOff, dim) {
    let dot = 0;
    for (let j = 0; j < dim; j++) dot += a[j] * bArr[bOff + j];
    return dot;
  }

  function cosineTwoFlat(arr, offA, offB, dim) {
    let dot = 0;
    for (let j = 0; j < dim; j++) dot += arr[offA + j] * arr[offB + j];
    return dot;
  }

  // ---------- Query Intent & Clause Decomposition ----------
  function analyzeQuery(rawQuery, stopwords) {
    const q = String(rawQuery || "").trim();
    const low = q.toLowerCase().replace(/ё/g, "е");

    let intent = "synthesis";
    let clauses = [];

    // 1. Comparison: "сравни X и Y", "X vs Y", "чем отличается X от Y", "разница между X и Y", "что лучше X или Y"
    let m;
    if ((m = low.match(/(?:чем\s+отлича\w+|разниц[аы]\s+между|отличи\w+\s+между|сравни(?:ть)?)\s+(.+?)\s+(?:и|от|с|vs\.?|против)\s+(.+?)[\s?!.]*$/i))) {
      intent = "compare";
      clauses = [m[1].trim(), m[2].trim()];
    } else if ((m = low.match(/^(.{2,55}?)\s+(?:vs\.?|против|или)\s+(.{2,55}?)[\s?!.]*$/i))) {
      intent = "compare";
      clauses = [m[1].trim(), m[2].trim()];
    } else if ((m = low.match(/что\s+лучше[\s:,—-]*(.+?)\s+(?:или|vs\.?)\s+(.+?)[\s?!.]*$/i))) {
      intent = "compare";
      clauses = [m[1].trim(), m[2].trim()];
    }
    // 2. Relationship / Causal bridge: "как связаны X и Y", "связь между X и Y", "что общего у X и Y", "как X влияет на Y"
    else if ((m = low.match(/(?:как\s+связан\w*|связ[ьи]\s+между|что\s+общего\s+(?:у|между)|пересечени\w*\s+между)\s+(.+?)\s+(?:и|с)\s+(.+?)[\s?!.]*$/i))) {
      intent = "relation";
      clauses = [m[1].trim(), m[2].trim()];
    } else if ((m = low.match(/как\s+(.{2,50}?)\s+(?:влияет|воздействует|помогает|относится|работает\s+с|используется\s+в|применяется\s+в)\s+(?:на\s+|в\s+|для\s+)?(.{2,50}?)[\s?!.]*$/i))) {
      intent = "relation";
      clauses = [m[1].trim(), m[2].trim()];
    } else if (/^(?:почему|зачем|из-за\s+чего|что\s+будет\s+если|к\s+чему\s+приводит)(?=$|[^а-яa-z0-9])/i.test(low)) {
      intent = "causal";
    }
    // 3. Multi-part question: split by "?", ";", "а также", "и ещё", "и как", "и что"
    else if (/[;]|(\?.+\S)|(?:^|\s)(?:а\s+также|и\s+еще|и\s+расскажи|и\s+объясни|и\s+что\s+такое|и\s+как)(?=$|\s|[?!.,])/i.test(low)) {
      const parts = q
        .split(/\s*(?:[;?]+|(?<=\s|^)а\s+также(?=\s|$)|(?<=\s|^)и\s+ещ[её](?=\s|$)|(?<=\s|^)и\s+(?=расскажи|объясни|что\s+такое|как\s+работает|как\s+устроен))\s*/i)
        .map((s) => s.trim())
        .filter((s) => s.length >= 3);
      if (parts.length >= 2) {
        intent = "multi";
        clauses = parts.slice(0, 4);
      }
    }
    // 4. How-to / practical guide
    else if (/^(?:как\s+(?:сделать|настроить|приготовить|сварить|научиться|начать|выбрать|создать|установить|улучшить|починить)|пошагово|инструкция|план)(?=$|[^а-яa-z0-9])/i.test(low)) {
      intent = "howto";
    }
    // 5. Direct familiarity check ("знаешь ли ты язык python?", "ты знаешь docker?", "слышал про rust?")
    else if (/^(?:а\s+)?(?:ты\s+)?(?:знаешь|знаеш|слышал|слыхал|умеешь\s+(?:писать\s+на|работать\s+с|в)|разбираешься\s+в)(?:\s+ли)?(?:\s+ты)?(?=$|\s|[?!.,])/i.test(low)) {
      intent = "yesno_know";
    }
    // 6. Explain / analogy
    else if (/(?:^|[^а-яa-z0-9])(?:простыми\s+словами|на\s+пальцах|объясни|аналоги|поразмышляй|подумай|проанализируй|рассуждай)(?=$|[^а-яa-z0-9])/i.test(low)) {
      intent = "explain";
    }

    // If single query still contains "X и Y" with two distinct content stems, grab bonus sub-clauses for recall
    if (clauses.length === 0) {
      const pairM = low.match(/(?:про|о|об|что\s+такое)?\s*([a-zа-я0-9_+#-]{3,}(?:\s+[a-zа-я0-9_+#-]{3,})?)\s+и\s+([a-zа-я0-9_+#-]{3,}(?:\s+[a-zа-я0-9_+#-]{3,})?)[\s?!.]*$/i);
      if (pairM && !RU_EXTRA_STOP.has(pairM[1].trim()) && !RU_EXTRA_STOP.has(pairM[2].trim())) {
        const a = pairM[1].trim(), b = pairM[2].trim();
        if (lightStem(a) !== lightStem(b)) {
          clauses = [a, b];
          if (intent === "synthesis") intent = "relation";
        }
      }
    }

    const qTokens = tokenizeContent(q, stopwords);
    const qStems = Array.from(new Set(qTokens.map(lightStem).filter((s) => s.length >= 3)));
    return {
      raw: q,
      intent,
      clauses: clauses.length ? clauses : [q],
      tokens: qTokens,
      stems: qStems,
    };
  }

  function encodeQueryVec(encoder, text) {
    if (typeof encoder.encode === "function") {
      const r = encoder.encode(text);
      if (r && r.hasFeatures && r.z) return r.z;
    }
    const dim = (encoder.cfg && (encoder.cfg.proj_dim || encoder.cfg.d_proj)) || 96;
    return new Float32Array(dim);
  }

  function createReasoner(encoder) {
    const DIM = (encoder.cfg && (encoder.cfg.proj_dim || encoder.cfg.d_proj)) || 96;
    const stopwords = encoder.stopwords || new Set();

    // Cached semantic graph index (rebuilt lazily only when KB signature changes)
    let cacheSig = "";
    let nodes = [];              // { idx, id, title, topicLabel, answer, followup, related, isBase, isCloud, autoLearned, stems: Set, rawTerms: Map, sourceUrl }
    let protoFlat = new Float32Array(0);
    let hasProto = new Uint8Array(0);
    let inverted = new Map();    // stem -> Int32Array / number[] of node indices
    let idf = new Map();         // stem -> float IDF weight
    let approxEdges = 0;

    function computeSignature(allCustomKB, predictOpts) {
      const dis = (predictOpts && predictOpts.disabledBaseIds) ? predictOpts.disabledBaseIds.length : 0;
      const ov = (predictOpts && predictOpts.baseOverrides) ? Object.keys(predictOpts.baseOverrides).length : 0;
      const cLen = allCustomKB ? allCustomKB.length : 0;
      const headId = cLen > 0 ? String(allCustomKB[0].id || "") : "";
      const tailId = cLen > 1 ? String(allCustomKB[cLen - 1].id || "") : "";
      return `${encoder.kb.length}|${cLen}|${headId}|${tailId}|${dis}|${ov}`;
    }

    function invalidate() {
      cacheSig = "";
    }

    function ensureIndex(allCustomKB, predictOpts) {
      const sig = computeSignature(allCustomKB, predictOpts);
      if (sig === cacheSig && nodes.length > 0) return;

      const disSet = new Set((predictOpts && predictOpts.disabledBaseIds) || []);
      const ovMap = (predictOpts && predictOpts.baseOverrides) || {};
      const nextNodes = [];

      // 1. Base trained 194 KB entries (use encoder.P_hat directly!)
      const baseKb = encoder.kb || [];
      for (let i = 0; i < baseKb.length; i++) {
        const b = baseKb[i];
        if (disSet.has(b.id)) continue;
        const merged = ovMap[b.id] ? Object.assign({}, b, ovMap[b.id]) : b;
        nextNodes.push({
          id: b.id,
          title: String(merged.title || b.id),
          topicLabel: String(merged.topicLabel || merged.topic || "База"),
          answer: String(merged.answer || ""),
          followup: String(merged.followup || ""),
          keywords: Array.isArray(merged.keywords) ? merged.keywords : [],
          questions: Array.isArray(merged.questions) ? merged.questions : [],
          related: Array.isArray(merged.related) ? merged.related : [],
          isBase: true,
          baseRow: i,
          isCloud: false,
          autoLearned: false,
          proto: null,
        });
      }

      // 2. Cloud + Manual + /Learn_how + Unlimited Auto-learned entries
      const ckb = Array.isArray(allCustomKB) ? allCustomKB : [];
      for (let i = 0; i < ckb.length; i++) {
        const c = ckb[i];
        if (!c || !c.answer) continue;
        nextNodes.push({
          id: String(c.id || `c_${i}`),
          title: String(c.title || (c.questions && c.questions[0]) || "Запись"),
          topicLabel: c.isCloud ? "Облако" : (c.autoLearned ? "Авто-обучение" : (c.learnedFromWeb ? "Интернет" : "Личное")),
          answer: String(c.answer || ""),
          followup: String(c.followup || ""),
          keywords: Array.isArray(c.keywords) ? c.keywords : [],
          questions: Array.isArray(c.questions) ? c.questions : [],
          related: Array.isArray(c.related) ? c.related : [],
          isBase: false,
          baseRow: -1,
          isCloud: Boolean(c.isCloud),
          autoLearned: Boolean(c.autoLearned),
          proto: Array.isArray(c.prototype) && c.prototype.length === DIM ? c.prototype : null,
        });
      }

      const N = nextNodes.length;
      const flat = new Float32Array(N * DIM);
      const hp = new Uint8Array(N);
      const inv = new Map();

      for (let i = 0; i < N; i++) {
        const nd = nextNodes[i];
        nd.idx = i;
        const off = i * DIM;
        if (nd.isBase && encoder.P_hat && (nd.baseRow + 1) * DIM <= encoder.P_hat.length) {
          for (let j = 0; j < DIM; j++) flat[off + j] = encoder.P_hat[nd.baseRow * DIM + j];
          hp[i] = 1;
        } else if (nd.proto) {
          let nrm = 0;
          for (let j = 0; j < DIM; j++) {
            const v = nd.proto[j];
            flat[off + j] = v;
            nrm += v * v;
          }
          if (nrm > 1e-6) {
            const invN = 1 / Math.sqrt(nrm);
            for (let j = 0; j < DIM; j++) flat[off + j] *= invN;
            hp[i] = 1;
          }
        }

        // Index stems from title + keywords + questions + first 350 chars of answer
        const titleToks = tokenizeContent(`${nd.title} ${nd.keywords.join(" ")} ${nd.questions.slice(0, 3).join(" ")}`, stopwords);
        const bodyToks = tokenizeContent(nd.answer.slice(0, 380), stopwords);
        const stemSet = new Set();
        const titleStemSet = new Set();
        const stemLabel = new Map();
        for (const t of titleToks) {
          const st = lightStem(t);
          if (st.length < 3) continue;
          stemSet.add(st);
          titleStemSet.add(st);
          if (!stemLabel.has(st)) stemLabel.set(st, t);
        }
        for (const t of bodyToks) {
          const st = lightStem(t);
          if (st.length < 3) continue;
          stemSet.add(st);
          if (!stemLabel.has(st)) stemLabel.set(st, t);
        }
        nd.stems = stemSet;
        nd.titleStems = titleStemSet;
        nd.stemLabel = stemLabel;
        if (root.IskraNeural && typeof root.IskraNeural.tokenizeEntities === "function") {
          nd.titleEnts = root.IskraNeural.tokenizeEntities(`${nd.title} ${nd.keywords.join(" ")}`);
          nd.bodyEnts = root.IskraNeural.tokenizeEntities(nd.answer.slice(0, 340));
        } else {
          nd.titleEnts = titleStemSet;
          nd.bodyEnts = stemSet;
        }

        for (const st of stemSet) {
          let list = inv.get(st);
          if (!list) {
            list = [];
            inv.set(st, list);
          }
          list.push(i);
        }
      }

      const idfMap = new Map();
      let sharedBuckets = 0;
      const logBase = Math.log(N + 2);
      for (const [st, list] of inv.entries()) {
        const df = list.length;
        const w = Math.max(0.15, Math.log((N + 1) / (df + 0.5)) / logBase);
        idfMap.set(st, w);
        if (df >= 2 && df <= 40) sharedBuckets += Math.min(df, 8);
      }

      nodes = nextNodes;
      protoFlat = flat;
      hasProto = hp;
      inverted = inv;
      idf = idfMap;
      approxEdges = sharedBuckets + baseKb.reduce((acc, b) => acc + ((b.related && b.related.length) || 0), 0);
      cacheSig = sig;
    }

    function scoreNodesForClause(clauseText, topK) {
      const N = nodes.length;
      if (N === 0) return [];
      const qVec = encodeQueryVec(encoder, clauseText);
      let qNormSq = 0;
      for (let j = 0; j < DIM; j++) qNormSq += qVec[j] * qVec[j];
      const hasQVec = qNormSq > 1e-6;
      const qToks = tokenizeContent(clauseText, stopwords);
      const qStems = Array.from(new Set(qToks.map(lightStem).filter((s) => s.length >= 3)));
      const qNormStr = norm(clauseText);

      // Accumulate IDF lexical hits via inverted index (super fast even at 20,000 nodes!)
      const lexScores = new Float32Array(N);
      let maxPossibleIdf = 0;
      for (const st of qStems) {
        const w = idf.get(st) || 0.75;
        maxPossibleIdf += w;
        const list = inverted.get(st);
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const ni = list[k];
          const boost = nodes[ni].titleStems.has(st) ? 1.55 : 0.7;
          lexScores[ni] += w * boost;
        }
      }
      const normDenom = Math.max(0.8, maxPossibleIdf * 1.4);
      const neural = root.IskraNeural || {};
      const focusEnts = typeof neural.extractFocusEntities === "function" ? neural.extractFocusEntities(clauseText) : [];
      const knownSet = neural.KNOWN_ENTITIES || null;
      const hasEnt = typeof neural.hasWholeEntity === "function" ? neural.hasWholeEntity : ((s, e) => s && s.has(e));
      const isDisamb = typeof neural.isDisambiguationText === "function" ? neural.isDisambiguationText : (() => false);

      // v2.6 Scale vector cosine by query vocabulary coverage so unknown slang ("эй алло")
      // NEVER matches random Wikipedia / Einstein nodes via 96D geometry noise!
      let qKnownCov = 1.0;
      if (typeof encoder.encode === "function") {
        try {
          const qe = encoder.encode(clauseText);
          qKnownCov = Math.min(1.0, 0.22 + 0.78 * qe.knownRatio);
          if (qe.knownRatio < 0.25) qKnownCov *= qe.knownRatio / 0.25;
        } catch (_) {}
      }

      const best = [];
      for (let i = 0; i < N; i++) {
        const rawCos = (hasQVec && hasProto[i]) ? cosineFlat(qVec, protoFlat, i * DIM, DIM) : 0;
        const cos = rawCos * qKnownCov;
        const lex = Math.min(1.0, lexScores[i] / normDenom);
        let exactBonus = 0;
        if (qNormStr.length >= 3) {
          const nt = norm(nodes[i].title);
          if (nt === qNormStr) exactBonus = 0.35;
          else if (nt.length >= 4 && (qNormStr.includes(nt) || nt.includes(qNormStr))) exactBonus = 0.16;
        }
        let combined = hasQVec
          ? (cos * 0.60 + lex * 0.48 + exactBonus)
          : (lex * 0.85 + exactBonus);

        // Require at least minimal lexical evidence when query has content stems
        // (eliminates random Wikipedia article collisions in 2,000+ node KBs!)
        if (qStems.length > 0 && lex === 0 && exactBonus === 0 && focusEnts.length === 0) {
          const isAuto = String(nodes[i].id || "").startsWith("auto_");
          combined = Math.min(isAuto ? 0.24 : 0.31, combined * 0.60);
        }
        if (exactBonus === 0 && isDisamb(nodes[i].answer)) {
          combined *= 0.62;
        }

        // v2.5 Distinct-Entity Alignment Guard inside Reasoning Graph!
        if (focusEnts.length > 0) {
          const tEnts = nodes[i].titleEnts;
          const bEnts = nodes[i].bodyEnts;
          let tHits = 0;
          let bHits = 0;
          for (let f = 0; f < focusEnts.length; f++) {
            if (hasEnt(tEnts, focusEnts[f])) tHits++;
            else if (hasEnt(bEnts, focusEnts[f])) bHits++;
          }
          if (tHits === focusEnts.length) {
            const isDef = /^(?:что такое|what is|язык программирования|команды)\s+/i.test(nodes[i].title || "") || (tEnts && tEnts.size <= focusEnts.length + 2);
            combined = Math.min(0.99, Math.max(combined + (isDef ? 0.38 : 0.22), isDef ? 0.88 : 0.62));
          } else if (tHits > 0) {
            combined = Math.min(0.95, combined + 0.12 * (tHits / focusEnts.length));
          } else if (bHits > 0 && focusEnts.length === 1) {
            let rival = false;
            if (knownSet && tEnts) {
              for (const tt of tEnts) {
                if (knownSet.has(tt) && !focusEnts.includes(tt)) { rival = true; break; }
              }
            }
            combined = rival ? Math.min(0.18, combined * 0.18) : Math.min(0.46, combined * 0.72);
          } else {
            combined = Math.min(0.22, combined * 0.24);
          }
        }

        if (combined < 0.20) continue;
        if (best.length < topK) {
          best.push({ idx: i, score: combined, cos, lex });
          if (best.length === topK) best.sort((a, b) => b.score - a.score);
        } else if (combined > best[best.length - 1].score) {
          best[best.length - 1] = { idx: i, score: combined, cos, lex };
          best.sort((a, b) => b.score - a.score);
        }
      }
      best.sort((a, b) => b.score - a.score);
      return best;
    }

    function sharedTermsBetween(idxA, idxB, maxTerms) {
      const a = nodes[idxA];
      const b = nodes[idxB];
      if (!a || !b) return [];
      const hits = [];
      for (const st of a.stems) {
        if (b.stems.has(st)) {
          const w = idf.get(st) || 0.2;
          if (w < 0.24) continue; // ignore ultra-common generic words
          hits.push({ stem: st, label: a.stemLabel.get(st) || b.stemLabel.get(st) || st, w });
        }
      }
      hits.sort((x, y) => y.w - x.w);
      return hits.slice(0, maxTerms || 6);
    }

    function pairLinkStrength(idxA, idxB) {
      const cos = (hasProto[idxA] && hasProto[idxB])
        ? Math.max(0, cosineTwoFlat(protoFlat, idxA * DIM, idxB * DIM, DIM))
        : 0;
      const shared = sharedTermsBetween(idxA, idxB, 6);
      const idfSum = shared.reduce((s, x) => s + x.w, 0);
      const lexBridge = Math.min(1, idfSum / 2.2);
      const explicitRel =
        (nodes[idxA].related && nodes[idxA].related.includes(nodes[idxB].id)) ||
        (nodes[idxB].related && nodes[idxB].related.includes(nodes[idxA].id))
          ? 0.25
          : 0;
      return {
        strength: Math.min(1, cos * 0.52 + lexBridge * 0.45 + explicitRel),
        cos,
        shared,
        explicit: explicitRel > 0,
      };
    }

    // Hop-2 expansion: find neighbor/bridge nodes connecting primary concepts!
    function findNeighborsAndBridges(primaryIdxs, maxExtra) {
      const exclude = new Set(primaryIdxs);
      const candScores = new Map();

      // Gather candidate pool via shared rare stems + explicit related edges (O(1) sparse traversal!)
      for (const pi of primaryIdxs) {
        const pn = nodes[pi];
        for (const rid of pn.related || []) {
          const found = nodes.find((x) => x.id === rid);
          if (found && !exclude.has(found.idx)) {
            candScores.set(found.idx, (candScores.get(found.idx) || 0) + 0.55);
          }
        }
        // Check rare informative stems
        const rankedStems = Array.from(pn.stems)
          .map((st) => ({ st, w: idf.get(st) || 0 }))
          .filter((x) => x.w >= 0.35)
          .sort((a, b) => b.w - a.w)
          .slice(0, 14);
        for (const { st, w } of rankedStems) {
          const list = inverted.get(st);
          if (!list || list.length > 60) continue;
          for (let k = 0; k < list.length; k++) {
            const ni = list[k];
            if (exclude.has(ni)) continue;
            candScores.set(ni, (candScores.get(ni) || 0) + w * 0.32);
          }
        }
      }

      // If sparse pool is small, add closest vector neighbors in ℝ⁹⁶ (capped sample for speed at huge N)
      const step = nodes.length > 3500 ? Math.ceil(nodes.length / 3500) : 1;
      for (let i = 0; i < nodes.length; i += step) {
        if (exclude.has(i) || !hasProto[i]) continue;
        let maxC = 0;
        for (const pi of primaryIdxs) {
          if (!hasProto[pi]) continue;
          const c = cosineTwoFlat(protoFlat, pi * DIM, i * DIM, DIM);
          if (c > maxC) maxC = c;
        }
        if (maxC >= 0.46) {
          candScores.set(i, Math.max(candScores.get(i) || 0, maxC * 0.72));
        }
      }

      const scored = [];
      for (const [ci] of candScores.entries()) {
        if (primaryIdxs.length >= 2) {
          const linkA = pairLinkStrength(primaryIdxs[0], ci);
          const linkB = pairLinkStrength(primaryIdxs[1], ci);
          // True bridge maximizes geometric mean of connections to BOTH A and B!
          const bridgeScore = Math.sqrt(Math.max(0, linkA.strength) * Math.max(0, linkB.strength));
          if (bridgeScore >= 0.24) {
            const allShared = [...linkA.shared, ...linkB.shared]
              .map((x) => x.label)
              .filter((v, i, arr) => arr.indexOf(v) === i)
              .slice(0, 5);
            scored.push({
              idx: ci,
              score: bridgeScore,
              isBridge: true,
              sharedLabels: allShared,
              viaA: linkA.strength,
              viaB: linkB.strength,
            });
          }
        } else if (primaryIdxs.length === 1) {
          const lk = pairLinkStrength(primaryIdxs[0], ci);
          if (lk.strength >= 0.28) {
            scored.push({
              idx: ci,
              score: lk.strength,
              isBridge: false,
              sharedLabels: lk.shared.map((x) => x.label).slice(0, 4),
            });
          }
        }
      }
      scored.sort((a, b) => b.score - a.score);
      return scored.slice(0, maxExtra || 3);
    }

    // MMR extractive sentence picker (avoids copying near-duplicate lines!)
    function pickKeySentences(nodeIdx, qStemSet, count, alreadyStems) {
      const nd = nodes[nodeIdx];
      const sents = splitSentences(nd.answer);
      if (!sents.length) return [];
      const chosen = [];
      const usedStems = new Set(alreadyStems || []);

      const pool = sents.map((s, pos) => {
        const toks = tokenizeContent(s, stopwords);
        const sts = new Set(toks.map(lightStem).filter((x) => x.length >= 3));
        let qHit = 0;
        for (const st of sts) {
          if (qStemSet.has(st)) qHit += idf.get(st) || 0.6;
        }
        const posBoost = pos === 0 ? 0.55 : (pos === 1 ? 0.22 : 0);
        const infoBoost = Math.min(0.45, sts.size * 0.045);
        return { text: s, sts, base: qHit + posBoost + infoBoost, pos };
      });

      for (let k = 0; k < Math.min(count, pool.length); k++) {
        let bestI = -1;
        let bestVal = -999;
        for (let i = 0; i < pool.length; i++) {
          const p = pool[i];
          if (!p) continue;
          let overlap = 0;
          if (p.sts.size > 0 && usedStems.size > 0) {
            let inter = 0;
            for (const st of p.sts) if (usedStems.has(st)) inter++;
            overlap = inter / p.sts.size;
          }
          const mmr = p.base - 0.85 * overlap;
          if (mmr > bestVal) {
            bestVal = mmr;
            bestI = i;
          }
        }
        if (bestI < 0) break;
        const pick = pool[bestI];
        pool[bestI] = null;
        chosen.push(pick.text);
        for (const st of pick.sts) usedStems.add(st);
      }
      return chosen;
    }

    function capTitle(t) {
      const s = String(t || "").trim();
      return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
    }

    // ---------- Main Multi-Hop Synthesis & Reasoning Entry ----------
    function reason(query, allCustomKB, predictOpts, opts) {
      const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
      ensureIndex(allCustomKB, predictOpts);

      const basePred = encoder.predict(query, allCustomKB, predictOpts);
      const synthesisEnabled = !opts || opts.enableReasoning !== false;

      // Keep crisp greetings / jokes / casual meta replies direct (never "synthesize" 3 greetings!)
      if (
        !synthesisEnabled ||
        (basePred.best &&
          basePred.tier !== "low" &&
          (SIMPLE_DIRECT_IDS.has(basePred.best.id) || /^(?:greet_|en_hello|en_bye|fun_joke|fun_riddle|fun_compliment)/.test(basePred.best.id)) &&
          norm(query).split(/\s+/).length <= 7)
      ) {
        return {
          mode: "direct",
          pred: basePred,
          answer: basePred.best ? basePred.best.answer : "",
          graphStats: { nodes: nodes.length, edges: approxEdges },
        };
      }

      const plan = analyzeQuery(query, stopwords);
      const qStemSet = new Set(plan.stems);
      const thoughtSteps = [];

      const intentNames = {
        compare: "Сравнение двух понятий",
        relation: "Поиск связи и общих механизмов",
        causal: "Причинно-следственный анализ",
        multi: "Составной вопрос (несколько подтем)",
        howto: "Практический синтез и шаги",
        yesno_know: "Проверка знания конкретной темы",
        explain: "Объяснение и связывание идей",
        synthesis: "Синтез знаний по графу тем",
      };
      if (opts && opts.memoryNote) {
        thoughtSteps.push(`0. ${opts.memoryNote}.`);
      }
      thoughtSteps.push(`1. Разбор запроса: тип «${intentNames[plan.intent]}», ключевые концепты: ${plan.stems.length ? plan.stems.slice(0, 7).join(", ") : "контекст целиком"}${basePred.focusEntities && basePred.focusEntities.length ? ` · фокус-сущности: [${basePred.focusEntities.join(", ")}]` : ""}.`);

      // Hop 1: Retrieve per clause + full query
      const primaryHits = [];
      const seenPrimary = new Set();

      if (plan.clauses.length >= 2) {
        thoughtSteps.push(`2. Декомпозиция на подтемы (${plan.clauses.length}): ${plan.clauses.map((c) => `«${c}»`).join(" ↔ ")}.`);
        for (const cl of plan.clauses) {
          const hits = scoreNodesForClause(cl, 3);
          const pick = hits.find((h) => !seenPrimary.has(h.idx));
          if (pick && pick.score >= 0.29) {
            seenPrimary.add(pick.idx);
            primaryHits.push(Object.assign({ clause: cl }, pick));
          }
        }
      }

      const globalHits = scoreNodesForClause(query, 5);
      for (const gh of globalHits) {
        if (primaryHits.length >= 4) break;
        if (!seenPrimary.has(gh.idx) && gh.score >= 0.34) {
          seenPrimary.add(gh.idx);
          primaryHits.push(Object.assign({ clause: query }, gh));
        }
      }

      // Ensure basePred.best is considered when confident
      if (basePred.best && basePred.tier !== "low") {
        const bIdx = nodes.findIndex((n) => n.id === basePred.best.id);
        if (bIdx >= 0 && !seenPrimary.has(bIdx)) {
          seenPrimary.add(bIdx);
          primaryHits.unshift({ idx: bIdx, score: basePred.confidence, cos: basePred.confidence, lex: 0.5, clause: query });
        }
      }

      if (plan.intent !== "compare" && plan.intent !== "relation" && plan.intent !== "multi") {
        primaryHits.sort((a, b) => b.score - a.score);
      }

      // Strict anti-hallucination gate (v2.6):
      // 1) Missing explicit entity -> honest low.
      // 2) If Bi-Encoder returned tier="low", ONLY allow graph synthesis when Hop-1 has REAL lexical overlap
      //    (prevents "эй алло" or "сделай домашку" from synthesizing random Einstein / France articles!).
      const missingEntities = Array.isArray(basePred.missingEntities) ? basePred.missingEntities : [];
      const topHit = primaryHits[0] || null;
      const topScore = Math.max(basePred.confidence || 0, topHit ? topHit.score : 0);
      const strongLexHit = Boolean(topHit && topHit.lex >= 0.24 && topHit.score >= 0.48);
      const strongCompare = (plan.intent === "compare" || plan.intent === "relation") && primaryHits.length >= 2 && primaryHits[0].lex >= 0.18 && primaryHits[1].lex >= 0.18;
      const isMissingOnlySingle = missingEntities.length > 0 && basePred.focusEntities && basePred.focusEntities.length === missingEntities.length && topScore < 0.55;
      if (
        isMissingOnlySingle ||
        primaryHits.length === 0 ||
        (basePred.tier === "low" && !strongLexHit && !strongCompare)
      ) {
        return {
          mode: "low",
          pred: basePred,
          missingEntities,
          thoughtSteps: [
            ...thoughtSteps,
            missingEntities.length
              ? `🛡 Защита от подмены: тема «${missingEntities.join(", ")}» отсутствует в локальной базе (${nodes.length} тем) — не подменяю другой темой.`
              : `🛡 Проверка точности: в локальной базе (${nodes.length} тем) нет надёжного совпадения (уверенность ${Math.round((basePred.confidence || 0) * 100)}%, знание слов ${Math.round((basePred.knownRatio || 0) * 100)}%) — не склеиваю случайные статьи.`,
          ],
          graphStats: { nodes: nodes.length, edges: approxEdges },
        };
      }

      const primaryIdxs = primaryHits.slice(0, 3).map((h) => h.idx);
      thoughtSteps.push(
        `3. Hop-1 (поиск в ℝ⁹⁶ + IDF по ${nodes.length} темам): ` +
        primaryHits.slice(0, 4).map((h) => `«${capTitle(nodes[h.idx].title)}» (${Math.round(Math.min(0.99, h.score) * 100)}%)`).join(", ") + "."
      );

      // Hop 2: Graph expansion — ONLY keep genuinely meaningful bridges/neighbors (no noisy single-word Wikipedia junk!)
      const rawNeighbors = findNeighborsAndBridges(primaryIdxs.slice(0, 2), 4);
      const neighbors = rawNeighbors
        .filter((nb) => nb.score >= 0.45 && ((nb.sharedLabels && nb.sharedLabels.length >= 2) || nb.score >= 0.58))
        .slice(0, 3);
      const linksFound = [];
      if (primaryIdxs.length >= 2) {
        const directLk = pairLinkStrength(primaryIdxs[0], primaryIdxs[1]);
        linksFound.push({
          from: capTitle(nodes[primaryIdxs[0]].title),
          to: capTitle(nodes[primaryIdxs[1]].title),
          strength: Math.max(0, Math.min(0.99, directLk.strength)),
          pct: Math.round(directLk.strength * 100),
          cosPct: Math.round(directLk.cos * 100),
          shared: directLk.shared.map((x) => x.label),
        });
      }
      for (const nb of neighbors) {
        linksFound.push({
          from: capTitle(nodes[primaryIdxs[0]].title),
          to: capTitle(nodes[nb.idx].title),
          strength: Math.max(0, Math.min(0.99, nb.score)),
          pct: Math.round(nb.score * 100),
          shared: nb.sharedLabels,
          isBridge: Boolean(nb.isBridge),
        });
      }

      if (neighbors.length > 0) {
        thoughtSteps.push(
          `4. Hop-2 (граф связей · ~${approxEdges} рёбер): найдены ${neighbors.some((n) => n.isBridge) ? "мосты" : "смежные темы"} — ` +
          neighbors.map((n) => `«${capTitle(nodes[n.idx].title)}» (${Math.round(n.score * 100)}%${n.sharedLabels.length ? ", общее: " + n.sharedLabels.slice(0, 3).join("/") : ""})`).join("; ") + "."
        );
      } else {
        thoughtSteps.push(`4. Hop-2: прямых сильных мостов не найдено — опираюсь на первичные узлы.`);
      }

      // ---- Compose synthesized analytical Russian response ----
      const usedStems = new Set();
      const usedNodes = [];
      const scoreByIdx = new Map();
      primaryHits.forEach((h) => scoreByIdx.set(h.idx, Math.max(0, Math.min(0.99, h.score))));
      neighbors.forEach((n) => {
        if (!scoreByIdx.has(n.idx)) scoreByIdx.set(n.idx, Math.max(0, Math.min(0.99, n.score)));
      });
      const markNode = (idx, role) => {
        if (!usedNodes.some((u) => u.id === nodes[idx].id)) {
          const sc = scoreByIdx.has(idx) ? scoreByIdx.get(idx) : Math.max(0.35, Math.min(0.99, topScore * 0.8));
          usedNodes.push({
            id: nodes[idx].id,
            title: capTitle(nodes[idx].title),
            topicLabel: nodes[idx].topicLabel,
            role,
            score: sc,
            pct: Math.round(sc * 100),
          });
        }
      };

      let out = "";

      if (plan.intent === "compare" && primaryIdxs.length >= 2) {
        const a = nodes[primaryIdxs[0]];
        const b = nodes[primaryIdxs[1]];
        const lk = pairLinkStrength(a.idx, b.idx);
        const sA = pickKeySentences(a.idx, qStemSet, 2, usedStems);
        const sB = pickKeySentences(b.idx, qStemSet, 2, usedStems);
        markNode(a.idx, "A");
        markNode(b.idx, "B");

        const uniqueA = Array.from(a.titleStems).filter((s) => !b.stems.has(s)).map((s) => a.stemLabel.get(s) || s).slice(0, 4);
        const uniqueB = Array.from(b.titleStems).filter((s) => !a.stems.has(s)).map((s) => b.stemLabel.get(s) || s).slice(0, 4);
        const sharedLbls = lk.shared.map((x) => x.label);

        out += `**Сравнение: ${capTitle(a.title)} vs ${capTitle(b.title)}**\n\n`;
        out += `- **${capTitle(a.title)}:** ${sA.join(" ") || stripMarkdownForSentence(a.answer).slice(0, 260)}\n`;
        out += `- **${capTitle(b.title)}:** ${sB.join(" ") || stripMarkdownForSentence(b.answer).slice(0, 260)}\n\n`;

        out += `**Что их объединяет** *(сходство в ℝ⁹⁶: ${Math.round(lk.cos * 100)}%)*:\n`;
        if (sharedLbls.length > 0) {
          out += `Обе темы пересекаются вокруг понятий: ${sharedLbls.map((w) => `\`${w}\``).join(", ")}. `;
        }
        if (neighbors.length > 0) {
          const br = nodes[neighbors[0].idx];
          markNode(br.idx, "мост");
          const brSent = pickKeySentences(br.idx, qStemSet, 1, usedStems)[0] || "";
          out += `В моей базе их связывает смежная тема **${capTitle(br.title)}**${brSent ? `: ${brSent}` : "."}\n\n`;
        } else {
          out += lk.cos >= 0.45
            ? `Векторно они относятся к близкой предметной области и часто дополняют друг друга.\n\n`
            : `Они относятся к разным областям, поэтому чаще применяются для разных слоёв задачи.\n\n`;
        }

        out += `**Ключевые различия и вывод:**\n`;
        if (uniqueA.length || uniqueB.length) {
          out += `**${capTitle(a.title)}** фокусируется на *${uniqueA.join(", ") || a.topicLabel.toLowerCase()}*, тогда как **${capTitle(b.title)}** делает упор на *${uniqueB.join(", ") || b.topicLabel.toLowerCase()}*. `;
        }
        out += `Выбор зависит от цели: если ближе задачи уровня **«${capTitle(a.title)}»**, берите первый вариант; если важнее свойства **«${capTitle(b.title)}»** — второй (а в реальных системах их нередко комбинируют).`;
        thoughtSteps.push(`5. Синтез: сопоставлены тезисы A и B, выделено ${sharedLbls.length} общих концептов и различия.`);
      } else if ((plan.intent === "relation" || plan.intent === "causal") && primaryIdxs.length >= 2) {
        const a = nodes[primaryIdxs[0]];
        const b = nodes[primaryIdxs[1]];
        const lk = pairLinkStrength(a.idx, b.idx);
        const sA = pickKeySentences(a.idx, qStemSet, 2, usedStems);
        const sB = pickKeySentences(b.idx, qStemSet, 2, usedStems);
        markNode(a.idx, "узел 1");
        markNode(b.idx, "узел 2");

        const bridge = neighbors[0] ? nodes[neighbors[0].idx] : null;
        if (bridge) markNode(bridge.idx, "мост");

        const chain = bridge
          ? `\`${capTitle(a.title)}\` ⇄ \`${capTitle(bridge.title)}\` ⇄ \`${capTitle(b.title)}\``
          : `\`${capTitle(a.title)}\` ⇄ \`${capTitle(b.title)}\``;

        out += `**Как связаны ${capTitle(a.title)} и ${capTitle(b.title)}**\n\n`;
        out += `Цепочка связей: ${chain} *(индекс связи: **${Math.round(lk.strength * 100)}%**)*\n\n`;
        out += `1. **Основа — ${capTitle(a.title)}:** ${sA.join(" ")}\n`;
        if (bridge) {
          const sBr = pickKeySentences(bridge.idx, qStemSet, 1, usedStems);
          out += `2. **Связующее звено — ${capTitle(bridge.title)}:** ${sBr.join(" ") || `объединяет контекст обеих тем.`}\n`;
          out += `3. **Вторая сторона — ${capTitle(b.title)}:** ${sB.join(" ")}\n\n`;
        } else {
          out += `2. **Вторая сторона — ${capTitle(b.title)}:** ${sB.join(" ")}\n\n`;
        }

        const sharedLbls = lk.shared.map((x) => x.label);
        out += `**💡 Вывод:** `;
        if (sharedLbls.length > 0) {
          out += `Точки пересечения проходят через ${sharedLbls.map((w) => `\`${w}\``).join(", ")}. `;
        }
        if (lk.strength >= 0.45) {
          out += `Эти темы тесно взаимодействуют: изменение или понимание **${capTitle(a.title)}** напрямую помогает разобраться в **${capTitle(b.title)}**${bridge ? ` через **${capTitle(bridge.title)}**` : ""}.`;
        } else {
          out += `Прямая связь между ними косвенная (${Math.round(lk.strength * 100)}%)${bridge ? `, но они сходятся в точке **${capTitle(bridge.title)}**` : ""}. Чем больше тем я изучу в фоне, тем точнее будут мосты между ними.`;
        }
        thoughtSteps.push(`5. Синтез: построена причинно-логическая цепочка ${bridge ? "из 3 узлов (через мост)" : "из 2 узлов"}.`);
      } else if (plan.intent === "multi" && primaryHits.length >= 2) {
        out += `Разберу все части вопроса и покажу, как они стыкуются:\n\n`;
        for (let i = 0; i < Math.min(3, primaryHits.length); i++) {
          const nd = nodes[primaryHits[i].idx];
          markNode(nd.idx, `часть ${i + 1}`);
          const sents = pickKeySentences(nd.idx, qStemSet, 2, usedStems);
          out += `**${i + 1}. ${capTitle(nd.title)}**\n${sents.join(" ")}\n\n`;
        }
        const lk01 = pairLinkStrength(primaryHits[0].idx, primaryHits[1].idx);
        const sh = lk01.shared.map((x) => x.label);
        out += `**🔗 Как это связано вместе:** `;
        if (sh.length > 0) {
          out += `между темами есть общие опоры — ${sh.map((w) => `\`${w}\``).join(", ")} *(близость ${Math.round(lk01.strength * 100)}%)*.`;
        } else {
          out += `эти подтемы дополняют друг друга с разных сторон *(семантическая близость ${Math.round(lk01.cos * 100)}%)*.`;
        }
        thoughtSteps.push(`5. Синтез: объединены ${Math.min(3, primaryHits.length)} подтемы без дублирования (MMR).`);
      } else {
        // Rich Synthesis for general / explain / howto / causal single-topic queries
        const main = nodes[primaryIdxs[0]];
        markNode(main.idx, "основа");
        const mainSents = pickKeySentences(main.idx, qStemSet, plan.intent === "howto" ? 4 : 3, usedStems);
        const codeBlk = extractCodeBlock(main.answer);

        const supporting = [];
        for (let i = 1; i < primaryHits.length && supporting.length < 2; i++) {
          if (primaryHits[i].score >= 0.36) supporting.push({ idx: primaryHits[i].idx, shared: sharedTermsBetween(main.idx, primaryHits[i].idx, 3).map((x) => x.label), pct: Math.round(pairLinkStrength(main.idx, primaryHits[i].idx).strength * 100) });
        }
        for (const nb of neighbors) {
          if (supporting.length >= 2) break;
          if (!supporting.some((s) => s.idx === nb.idx) && nb.idx !== main.idx) {
            supporting.push({ idx: nb.idx, shared: nb.sharedLabels, pct: Math.round(nb.score * 100) });
          }
        }

        // Preserve practical step/code fidelity while synthesizing links!
        if (plan.intent === "yesno_know") {
          const cleanLbl = capTitle(main.title).replace(/^(?:Что такое|Кто такой|Кто такая|Язык программирования|Команды)\s+/i, "");
          const niceLbl = cleanLbl.charAt(0).toUpperCase() + cleanLbl.slice(1);
          out += `**Да, знаю — ${niceLbl}!**\n\n${mainSents.slice(0, 3).join(" ") || stripMarkdownForSentence(main.answer).slice(0, 440)}\n\n`;
          if (codeBlk) out += `${codeBlk}\n\n`;
        } else if (codeBlk && (plan.intent === "howto" || /код|пример|python|js|sql|git|bash|html|css|rust|go/i.test(query))) {
          out += `${mainSents.slice(0, 2).join(" ")}\n\n${codeBlk}\n\n`;
        } else {
          const lead = plan.intent === "explain"
            ? `**Если объяснять суть (${capTitle(main.title)}):**\n\n`
            : plan.intent === "causal"
              ? `**Анализ причины (${capTitle(main.title)}):**\n\n`
              : `**${capTitle(main.title)} — синтез по базе знаний**\n\n`;
          out += `${lead}${mainSents.join(" ") || stripMarkdownForSentence(main.answer).slice(0, 420)}\n\n`;
        }

        if (supporting.length > 0) {
          out += `**🔗 Связь с другими изученными темами:**\n`;
          for (const sp of supporting) {
            const sn = nodes[sp.idx];
            markNode(sn.idx, "связь");
            const sSent = pickKeySentences(sn.idx, qStemSet, 1, usedStems)[0] || "";
            const tag = sp.shared.length ? ` *(через: ${sp.shared.slice(0, 3).join(", ")})*` : ` *(связь ${sp.pct}%)*`;
            out += `- **${capTitle(sn.title)}**${tag}${sSent ? ` — ${sSent}` : ""}\n`;
          }
          if (plan.intent === "yesno_know") {
            out += `\n*Можете спросить дальше: «приведи пример», «объясни проще» или «сравни его с Rust / JS» — я помню контекст нашего чата!*`;
          } else {
            out += `\n**💡 Вывод:** **${capTitle(main.title)}** лучше всего рассматривать не изолированно, а в связке с ${supporting.map((s) => `**${capTitle(nodes[s.idx].title)}**`).join(" и ")} — вместе они дают более полную картину.`;
          }
          thoughtSteps.push(`5. Синтез: скомбинирована главная тема «${capTitle(main.title)}» + ${supporting.length} связанные темы через MMR.`);
        } else if (plan.intent === "yesno_know") {
          out += `*Можете спросить дальше: «приведи пример», «объясни проще» или «чем он отличается от …» — я помню контекст нашего чата!*`;
          thoughtSteps.push(`5. Подтверждено знание темы «${capTitle(main.title)}».`);
        } else {
          out = main.answer;
          thoughtSteps.push(`5. Прямой ответ: подходящих смежных связей пока мало, использована наиболее точная запись.`);
        }
      }

      if (root.IskraNeural && typeof root.IskraNeural.rebrandText === "function") {
        out = root.IskraNeural.rebrandText(out);
      }

      const latencyMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
      const relatedIds = [
        ...(nodes[primaryIdxs[0]].related || []),
        ...neighbors.map((n) => nodes[n.idx].id),
      ].filter((v, i, a) => a.indexOf(v) === i).slice(0, 4);

      return {
        mode: "reasoned",
        pred: basePred,
        intent: plan.intent,
        intentLabel: intentNames[plan.intent],
        answer: out.trim(),
        thoughtSteps,
        usedNodes,
        linksFound,
        confidence: Math.min(0.99, Math.max(basePred.confidence || 0, primaryHits[0].score)),
        tier: topScore >= 0.495 ? "high" : "med",
        primaryEntryId: nodes[primaryIdxs[0]].id,
        hasFollowup: Boolean(nodes[primaryIdxs[0]].followup),
        related: relatedIds,
        latencyMs,
        graphStats: { nodes: nodes.length, edges: approxEdges },
      };
    }

    // ---------- Local RAG Context Builder for External Free LLM API mode ----------
    function buildRagContext(query, allCustomKB, predictOpts, maxNodes) {
      ensureIndex(allCustomKB, predictOpts);
      const hits = scoreNodesForClause(query, maxNodes || 4).filter((h) => h.score >= 0.34);
      if (!hits.length) return { text: "", used: [] };
      const neighbors = findNeighborsAndBridges(hits.slice(0, 2).map((h) => h.idx), 2);
      const blocks = [];
      const used = [];
      const add = (idx, score) => {
        const nd = nodes[idx];
        if (used.some((u) => u.id === nd.id)) return;
        used.push({ id: nd.id, title: capTitle(nd.title), score: Math.round(score * 100) });
        const txt = stripMarkdownForSentence(nd.answer).slice(0, 420);
        blocks.push(`[${used.length}] ${capTitle(nd.title)} (${nd.topicLabel}): ${txt}`);
      };
      hits.forEach((h) => add(h.idx, h.score));
      neighbors.forEach((n) => add(n.idx, n.score));
      return {
        text:
          "Ниже релевантные заметки из локальной базы знаний пользователя illsuion gpt. " +
          "Опирайся на них, связывай идеи между собой и рассуждай свободно (не копируй дословно):\n" +
          blocks.join("\n"),
        used,
      };
    }

    function getGraphStats(allCustomKB, predictOpts) {
      ensureIndex(allCustomKB, predictOpts);
      return { nodes: nodes.length, edges: approxEdges, vocabStems: inverted.size };
    }

    return {
      analyzeQuery,
      reason,
      buildRagContext,
      getGraphStats,
      invalidate,
    };
  }

  root.IllsuionReasoner = {
    createReasoner,
    analyzeQuery,
    lightStem,
    splitSentences,
  };
})(typeof window !== "undefined" ? window : globalThis);
