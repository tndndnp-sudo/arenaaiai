/**
 * illsuion gpt — GitHub Cloud Knowledge Base Sync & Pure-JS SHA-256
 * -----------------------------------------------------------------
 * Works offline (cached in localStorage) and syncs db/knowledge_base.json
 * from GitHub for BOTH User APK and Admin APK.
 * Admin APK can also push edits back to GitHub using a user-supplied
 * Fine-grained PAT stored strictly locally on the admin's device.
 */
(function (root) {
  "use strict";

  // ---------- Pure-JS UTF-8 SHA-256 (works inside file:// Android WebView without crypto.subtle) ----------
  const K256 = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  function rotr(x, n) {
    return (x >>> n) | (x << (32 - n));
  }

  function encodeUtf8(str) {
    if (typeof TextEncoder !== "undefined") {
      return new TextEncoder().encode(String(str));
    }
    const enc = unescape(encodeURIComponent(String(str)));
    const out = new Uint8Array(enc.length);
    for (let i = 0; i < enc.length; i++) out[i] = enc.charCodeAt(i);
    return out;
  }

  function decodeUtf8(bytes) {
    if (typeof TextDecoder !== "undefined") {
      return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    }
    let s = "";
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return decodeURIComponent(escape(s));
  }

  function sha256Hex(str) {
    const msg = encodeUtf8(str);
    const bitLen = msg.length * 8;
    const padLen = ((msg.length + 9 + 63) >> 6) << 6;
    const buf = new Uint8Array(padLen);
    buf.set(msg);
    buf[msg.length] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
    dv.setUint32(padLen - 4, bitLen >>> 0, false);

    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const w = new Uint32Array(64);

    for (let off = 0; off < padLen; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K256[i] + w[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }

    return [h0, h1, h2, h3, h4, h5, h6, h7]
      .map((x) => x.toString(16).padStart(8, "0"))
      .join("");
  }

  function constantTimeEq(a, b) {
    const sa = String(a || "");
    const sb = String(b || "");
    if (sa.length !== sb.length) return false;
    let diff = 0;
    for (let i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
    return diff === 0;
  }

  // ---------- Chunked UTF-8 <-> Base64 ----------
  function utf8ToBase64(str) {
    const bytes = encodeUtf8(str);
    const CHUNK = 0x8000;
    let bin = "";
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  }

  function base64ToUtf8(b64) {
    const clean = String(b64 || "").replace(/\s+/g, "");
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return decodeUtf8(bytes);
  }

  // ---------- Cloud DB Schema Normalization ----------
  function emptyDb() {
    return {
      schema: 1,
      app: "illsuion gpt",
      version: 0,
      updated_at: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
      note: "",
      disabled_base_ids: [],
      overrides: {},
      entries: [],
    };
  }

  function sanitizeEntry(raw, idx) {
    if (!raw || typeof raw !== "object") return null;
    const qs = Array.isArray(raw.questions)
      ? raw.questions.map((s) => String(s || "").trim()).filter(Boolean)
      : raw.question
        ? [String(raw.question).trim()].filter(Boolean)
        : [];
    const answer = String(raw.answer || "").trim();
    if (!qs.length || !answer) return null;
    const out = {
      id: String(raw.id || `cloud_${Date.now()}_${idx}`),
      title: String(raw.title || qs[0]).trim().slice(0, 180),
      questions: qs.slice(0, 16),
      answer: answer.slice(0, 40000), // generous ~10k+ tokens support
      followup: String(raw.followup || "").trim().slice(0, 20000),
      keywords: Array.isArray(raw.keywords)
        ? raw.keywords.map((k) => String(k || "").trim().toLowerCase()).filter(Boolean).slice(0, 24)
        : [],
      topicLabel: String(raw.topicLabel || "Общая база").trim().slice(0, 48),
      sources: Array.isArray(raw.sources)
        ? raw.sources
            .filter((s) => s && typeof s === "object" && /^https:\/\//i.test(String(s.url || "")))
            .slice(0, 5)
            .map((s) => ({
              title: String(s.title || s.host || "").slice(0, 120),
              url: String(s.url),
              host: String(s.host || "").slice(0, 80),
              provider: String(s.provider || s.host || "Web").slice(0, 48),
            }))
        : [],
      learnedFromWeb: Boolean(raw.learnedFromWeb),
      isCloud: true,
      updatedAt: String(raw.updatedAt || new Date().toISOString().replace(/\.\d+Z$/, "Z")),
    };
    if (Array.isArray(raw.prototype) && raw.prototype.length === 96 && raw.prototype.every((x) => typeof x === "number" && Number.isFinite(x))) {
      out.prototype = raw.prototype;
      out.usedNeural = true;
    }
    return out;
  }

  function normalizeDb(raw) {
    if (!raw || typeof raw !== "object") return emptyDb();
    const entries = [];
    const seenIds = new Set();
    if (Array.isArray(raw.entries)) {
      raw.entries.forEach((item, i) => {
        const clean = sanitizeEntry(item, i);
        if (!clean || seenIds.has(clean.id)) return;
        seenIds.add(clean.id);
        entries.push(clean);
      });
    }
    const disabled = Array.isArray(raw.disabled_base_ids)
      ? Array.from(new Set(raw.disabled_base_ids.map((s) => String(s || "").trim()).filter(Boolean)))
      : [];
    const overrides = {};
    if (raw.overrides && typeof raw.overrides === "object" && !Array.isArray(raw.overrides)) {
      for (const [k, v] of Object.entries(raw.overrides)) {
        if (!v || typeof v !== "object") continue;
        const ans = String(v.answer || "").trim();
        if (!ans) continue;
        overrides[k] = {
          title: v.title ? String(v.title).trim().slice(0, 180) : undefined,
          answer: ans.slice(0, 40000),
          followup: v.followup !== undefined ? String(v.followup).trim().slice(0, 20000) : undefined,
        };
      }
    }
    return {
      schema: 1,
      app: "illsuion gpt",
      version: Math.max(0, Math.round(Number(raw.version) || 0)),
      updated_at: String(raw.updated_at || new Date().toISOString().replace(/\.\d+Z$/, "Z")),
      note: String(raw.note || "").trim().slice(0, 400),
      disabled_base_ids: disabled,
      overrides,
      entries,
    };
  }

  function hydrateDbPrototypes(db, encoder) {
    const clean = normalizeDb(db);
    if (!encoder) return clean;
    for (const e of clean.entries) {
      if (!e.prototype || e.prototype.length !== encoder.cfg.d_proj) {
        const tr = encoder.trainCustomPrototype(e.questions, 28);
        e.prototype = tr.prototype;
        e.usedNeural = tr.usedNeural;
      }
      e.isCloud = true;
    }
    return clean;
  }

  // Strip bulky fields only if exporting compact JSON; keep rounded prototypes so user apps boot in 0 ms!
  function serializeDbForGitHub(db) {
    const clean = normalizeDb(db);
    const out = {
      schema: 1,
      app: "illsuion gpt",
      version: clean.version,
      updated_at: clean.updated_at,
      note: clean.note,
      disabled_base_ids: clean.disabled_base_ids,
      overrides: clean.overrides,
      entries: clean.entries.map((e) => {
        const item = {
          id: e.id,
          title: e.title,
          questions: e.questions,
          answer: e.answer,
          followup: e.followup || "",
          keywords: e.keywords || [],
          topicLabel: e.topicLabel || "Общая база",
          sources: e.sources || [],
          learnedFromWeb: Boolean(e.learnedFromWeb),
          updatedAt: e.updatedAt || clean.updated_at,
        };
        if (Array.isArray(e.prototype) && e.prototype.length === 96) {
          item.prototype = e.prototype.map((x) => Math.round(x * 1e4) / 1e4);
        }
        return item;
      }),
    };
    return JSON.stringify(out, null, 2) + "\n";
  }

  // ---------- Repo Path Validation ----------
  function parseRepoSpec(syncCfg) {
    const repoRaw = String((syncCfg && syncCfg.repo) || "").trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "");
    const parts = repoRaw.split("/");
    if (parts.length !== 2 || !/^[a-z0-9_.-]+$/i.test(parts[0]) || !/^[a-z0-9_.-]+$/i.test(parts[1])) {
      throw new Error("Некорректный формат репозитория (нужен owner/repo).");
    }
    const branch = String((syncCfg && syncCfg.branch) || "main").trim().replace(/^\/+|\/+$/g, "");
    if (!branch || /\s/.test(branch)) {
      throw new Error("Некорректное имя ветки.");
    }
    const path = String((syncCfg && syncCfg.path) || "db/knowledge_base.json").trim().replace(/^\/+/, "");
    if (!path || path.includes("..")) {
      throw new Error("Некорректный путь к файлу базы.");
    }
    return { owner: parts[0], repo: parts[1], branch, path };
  }

  function encodeGitHubPath(p) {
    return p.split("/").map(encodeURIComponent).join("/");
  }

  async function fetchWithTimeout(url, init, timeoutMs) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs || 12000) : null;
    try {
      return await fetch(url, Object.assign({}, init || {}, { signal: ctrl ? ctrl.signal : undefined, credentials: "omit" }));
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // ---------- Pull Shared DB from GitHub ----------
  async function pullFromGitHub(syncCfg, opts) {
    const spec = parseRepoSpec(syncCfg);
    const token = opts && opts.token ? String(opts.token).trim() : "";
    const preferApi = Boolean((opts && opts.preferApi) || token);
    const encodedPath = encodeGitHubPath(spec.path);
    const encodedBranch = spec.branch.split("/").map(encodeURIComponent).join("/");
    const cacheBust = Date.now();

    const apiUrl = `https://api.github.com/repos/${spec.owner}/${spec.repo}/contents/${encodedPath}?ref=${encodeURIComponent(spec.branch)}&_=${cacheBust}`;
    const rawUrl = `https://raw.githubusercontent.com/${spec.owner}/${spec.repo}/${encodedBranch}/${encodedPath}?t=${cacheBust}`;

    const tryApi = async () => {
      const headers = {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      };
      if (token) headers.Authorization = `Bearer ${token}`;
      const r = await fetchWithTimeout(apiUrl, { method: "GET", headers }, 12000);
      if (r.status === 404) throw new Error("DB_NOT_FOUND");
      if (r.status === 401) throw new Error("Токен GitHub недействителен или истёк (HTTP 401).");
      if (!r.ok) throw new Error(`GitHub API HTTP ${r.status}`);
      const meta = await r.json();
      if (!meta || typeof meta.content !== "string") {
        // Large files (>1 MB) can be fetched via download_url
        if (meta && meta.download_url) {
          const r2 = await fetchWithTimeout(meta.download_url, { method: "GET" }, 14000);
          if (!r2.ok) throw new Error(`Download HTTP ${r2.status}`);
          const txt = await r2.text();
          return { db: normalizeDb(JSON.parse(txt)), sha: meta.sha || null, bytes: txt.length, source: "github-api" };
        }
        throw new Error("Пустой ответ от GitHub Contents API.");
      }
      const jsonStr = base64ToUtf8(meta.content);
      return { db: normalizeDb(JSON.parse(jsonStr)), sha: meta.sha || null, bytes: jsonStr.length, source: "github-api" };
    };

    const tryRaw = async () => {
      const r = await fetchWithTimeout(rawUrl, { method: "GET", headers: { Accept: "application/json,text/plain,*/*" } }, 12000);
      if (r.status === 404) throw new Error("DB_NOT_FOUND");
      if (!r.ok) throw new Error(`raw.githubusercontent.com HTTP ${r.status}`);
      const txt = await r.text();
      return { db: normalizeDb(JSON.parse(txt)), sha: null, bytes: txt.length, source: "github-raw" };
    };

    const order = preferApi ? [tryApi, tryRaw] : [tryRaw, tryApi];
    let lastErr = null;
    for (const fn of order) {
      try {
        const res = await fn();
        if (opts && opts.encoder) {
          res.db = hydrateDbPrototypes(res.db, opts.encoder);
        }
        return Object.assign({ ok: true }, res);
      } catch (e) {
        lastErr = e;
        // Don't swallow explicit 401 token error in admin mode
        if (String(e && e.message).includes("401")) break;
      }
    }

    // In local server.py HTTP preview, also allow reading same-origin /db/knowledge_base.json as fallback
    if (
      typeof location !== "undefined" &&
      location &&
      (location.protocol === "http:" || location.protocol === "https:") &&
      (!opts || opts.allowLocalPreviewFallback !== false)
    ) {
      try {
        const rLocal = await fetchWithTimeout(`db/knowledge_base.json?t=${cacheBust}`, { method: "GET" }, 6000);
        if (rLocal.ok) {
          const txt = await rLocal.text();
          let db = normalizeDb(JSON.parse(txt));
          if (opts && opts.encoder) db = hydrateDbPrototypes(db, opts.encoder);
          return { ok: true, db, sha: null, bytes: txt.length, source: "local-preview" };
        }
      } catch (_) {}
    }

    const msg = lastErr && lastErr.message === "DB_NOT_FOUND"
      ? `Файл ${spec.path} ещё не создан в ${spec.owner}/${spec.repo} (${spec.branch}).`
      : formatSyncError(lastErr);
    return { ok: false, error: msg };
  }

  // ---------- Push Shared DB to GitHub (Admin only, requires user PAT) ----------
  async function getRemoteFileSha(spec, token) {
    const encodedPath = encodeGitHubPath(spec.path);
    const url = `https://api.github.com/repos/${spec.owner}/${spec.repo}/contents/${encodedPath}?ref=${encodeURIComponent(spec.branch)}&_=${Date.now()}`;
    const r = await fetchWithTimeout(
      url,
      {
        method: "GET",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "X-GitHub-Api-Version": "2022-11-28",
        },
      },
      12000
    );
    if (r.status === 404) return null; // Will create new file
    if (r.status === 401) throw new Error("Токен GitHub неверный или истёк (HTTP 401).");
    if (r.status === 403) throw new Error("Нет доступа к репозиторию (HTTP 403). Проверьте права токена.");
    if (!r.ok) throw new Error(`Ошибка чтения SHA (HTTP ${r.status}).`);
    const meta = await r.json();
    return meta && meta.sha ? String(meta.sha) : null;
  }

  async function pushToGitHub(syncCfg, db, tokenRaw, commitMessage) {
    const token = String(tokenRaw || "").trim();
    if (!token) {
      return { ok: false, error: "Укажите GitHub Personal Access Token (с правом Contents: Read and write)." };
    }
    let spec;
    try {
      spec = parseRepoSpec(syncCfg);
    } catch (e) {
      return { ok: false, error: e.message };
    }

    const nextDb = normalizeDb(db);
    nextDb.version = (Number(nextDb.version) || 0) + 1;
    nextDb.updated_at = new Date().toISOString().replace(/\.\d+Z$/, "Z");
    const jsonText = serializeDbForGitHub(nextDb);
    const b64Content = utf8ToBase64(jsonText);
    const encodedPath = encodeGitHubPath(spec.path);
    const putUrl = `https://api.github.com/repos/${spec.owner}/${spec.repo}/contents/${encodedPath}`;
    const msg = String(commitMessage || "").trim() ||
      `Update illsuion gpt cloud KB v${nextDb.version} (${nextDb.entries.length} entries)`;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const sha = await getRemoteFileSha(spec, token);
        const body = {
          message: msg,
          content: b64Content,
          branch: spec.branch,
        };
        if (sha) body.sha = sha;

        const r = await fetchWithTimeout(
          putUrl,
          {
            method: "PUT",
            headers: {
              Accept: "application/vnd.github+json",
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
              "X-GitHub-Api-Version": "2022-11-28",
            },
            body: JSON.stringify(body),
          },
          18000
        );

        if (r.status === 409 && attempt === 0) {
          // Concurrent update conflict — refetch latest SHA once and retry
          continue;
        }
        if (r.status === 401) {
          return { ok: false, error: "Токен GitHub неверный или истёк (HTTP 401)." };
        }
        if (r.status === 403) {
          return {
            ok: false,
            error: "Нет права на запись (HTTP 403). В Fine-grained PAT выдайте Contents: Read and write для этого репозитория.",
          };
        }
        if (r.status === 404) {
          return {
            ok: false,
            error: `Репозиторий ${spec.owner}/${spec.repo} или ветка "${spec.branch}" не найдены (HTTP 404).`,
          };
        }
        if (!r.ok) {
          let errDetail = "";
          try {
            const ej = await r.json();
            if (ej && ej.message) errDetail = `: ${ej.message}`;
          } catch (_) {}
          return { ok: false, error: `GitHub вернул HTTP ${r.status}${errDetail}` };
        }

        const resp = await r.json();
        const commitSha = resp && resp.commit && resp.commit.sha ? resp.commit.sha : "";
        const htmlUrl = resp && resp.content && resp.content.html_url ? resp.content.html_url : "";
        const newSha = resp && resp.content && resp.content.sha ? resp.content.sha : null;
        return {
          ok: true,
          db: nextDb,
          sha: newSha,
          commitSha,
          htmlUrl,
          bytes: jsonText.length,
          version: nextDb.version,
        };
      } catch (err) {
        if (attempt === 1) return { ok: false, error: formatSyncError(err) };
      }
    }
    return { ok: false, error: "Не удалось отправить обновление (конфликт SHA)." };
  }

  async function testGitHubConnection(syncCfg, tokenRaw) {
    const token = String(tokenRaw || "").trim();
    let spec;
    try {
      spec = parseRepoSpec(syncCfg);
    } catch (e) {
      return { ok: false, error: e.message };
    }
    const headers = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    try {
      const r = await fetchWithTimeout(`https://api.github.com/repos/${spec.owner}/${spec.repo}`, { method: "GET", headers }, 10000);
      if (r.status === 401) return { ok: false, error: "Токен недействителен (HTTP 401)." };
      if (r.status === 404) return { ok: false, error: `Репозиторий ${spec.owner}/${spec.repo} не найден.` };
      if (!r.ok) return { ok: false, error: `GitHub API HTTP ${r.status}.` };
      const repoInfo = await r.json();
      const canPush = repoInfo && repoInfo.permissions ? Boolean(repoInfo.permissions.push) : null;
      const sha = token ? await getRemoteFileSha(spec, token).catch(() => null) : null;
      return {
        ok: true,
        fullName: repoInfo.full_name,
        private: Boolean(repoInfo.private),
        canPush,
        hasToken: Boolean(token),
        fileExists: Boolean(sha),
      };
    } catch (err) {
      return { ok: false, error: formatSyncError(err) };
    }
  }

  function formatSyncError(err) {
    const m = String((err && err.message) || err || "");
    if (m.includes("AbortError")) return "Превышено время ожидания GitHub.";
    if (m.includes("Failed to fetch") || m.includes("NetworkError") || m.includes("fetch failed")) {
      return "Нет подключения к GitHub (проверьте интернет).";
    }
    return m || "Ошибка синхронизации с GitHub.";
  }

  root.IllsuionCloud = {
    sha256Hex,
    constantTimeEq,
    utf8ToBase64,
    base64ToUtf8,
    emptyDb,
    sanitizeEntry,
    normalizeDb,
    hydrateDbPrototypes,
    serializeDbForGitHub,
    parseRepoSpec,
    pullFromGitHub,
    pushToGitHub,
    testGitHubConnection,
  };
})(typeof window !== "undefined" ? window : globalThis);
