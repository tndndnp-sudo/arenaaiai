/**
 * illsuion gpt Admin — Password-Protected Cloud Database Manager & GitHub Publisher
 * ---------------------------------------------------------------------------------
 * Bundled ONLY in illsuion-gpt-admin.apk (excluded from illsuion-gpt.apk for regular users).
 */
(function (root) {
  "use strict";

  const ADMIN_KEYS = {
    unlockedPersist: "illsuion_admin_remember_v1",
    customPassHash: "illsuion_admin_pass_hash_v1",
    ghToken: "illsuion_admin_gh_token_v1",
    syncCfg: "illsuion_admin_sync_cfg_v1",
    dirty: "illsuion_admin_dirty_v1",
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
  function lsDel(k) {
    try {
      localStorage.removeItem(k);
    } catch (_) {}
  }
  function esc(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function initAdmin(ctx) {
    const cfg = ctx.appConfig;
    const cloud = root.IllsuionCloud;
    if (!cfg || !cfg.isAdmin || !cloud) return;

    const SALT = cfg.adminSalt || "illsuion-gpt-v2:";
    const DEFAULT_HASH = cfg.adminPassHash || "";

    let unlocked = false;
    let activeTab = "cloud"; // "cloud" | "base" | "github" | "security"
    let editingCloudId = null;
    let editingBaseId = null;
    let dirty = Boolean(lsGet(ADMIN_KEYS.dirty, false));
    let failedAttempts = 0;

    function getExpectedHash() {
      return lsGet(ADMIN_KEYS.customPassHash, "") || DEFAULT_HASH;
    }

    function verifyPassword(plain) {
      const candidate = cloud.sha256Hex(SALT + String(plain || ""));
      return cloud.constantTimeEq(candidate, getExpectedHash());
    }

    function setDirty(val) {
      dirty = Boolean(val);
      lsSet(ADMIN_KEYS.dirty, dirty);
      const dot = document.getElementById("adminDirtyDot");
      if (dot) dot.style.display = dirty ? "inline-block" : "none";
      const badge = document.getElementById("adminDirtyBanner");
      if (badge) badge.style.display = dirty ? "flex" : "none";
    }

    // ---------- 1. Inject Lock Screen Overlay ----------
    const lockEl = document.createElement("div");
    lockEl.id = "adminLockOverlay";
    lockEl.className = "lock-overlay";
    lockEl.setAttribute("role", "dialog");
    lockEl.setAttribute("aria-modal", "true");
    lockEl.innerHTML =
      `<div class="lock-card">` +
      `<div class="lock-badge">ADMIN EDITION</div>` +
      `<div class="lock-logo" aria-hidden="true">` +
      `<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor">` +
      `<path d="M12 2L14.8 9.2L22 12L14.8 14.8L12 22L9.2 14.8L2 12L9.2 9.2L12 2Z"/></svg></div>` +
      `<h2>illsuion gpt Admin</h2>` +
      `<p>Введите пароль администратора для доступа к приложению, редактору базы знаний и публикации на GitHub.</p>` +
      `<form id="adminLockForm" autocomplete="off">` +
      `<div class="pass-wrap">` +
      `<input id="adminPassInput" type="password" placeholder="Пароль администратора" autocomplete="off" spellcheck="false" required>` +
      `<button type="button" id="btnTogglePassVis" class="pass-eye" title="Показать/скрыть пароль" aria-label="Показать пароль">👁</button>` +
      `</div>` +
      `<label class="lock-remember"><input type="checkbox" id="chkRememberAdmin"> Запомнить вход на этом устройстве</label>` +
      `<div id="adminLockErr" class="lock-err" role="alert"></div>` +
      `<button type="submit" id="btnAdminUnlock" class="btn-primary lock-submit">Войти</button>` +
      `</form>` +
      `</div>`;
    document.body.appendChild(lockEl);

    function showLock() {
      unlocked = false;
      lockEl.classList.add("open");
      const inp = document.getElementById("adminPassInput");
      const err = document.getElementById("adminLockErr");
      if (err) err.textContent = "";
      if (inp) {
        inp.value = "";
        setTimeout(() => inp.focus(), 60);
      }
      const m = document.getElementById("adminModal");
      if (m) m.classList.remove("open");
      try { root.dispatchEvent(new Event("illsuion:lockchange")); } catch (_) {}
    }

    function hideLock() {
      unlocked = true;
      lockEl.classList.remove("open");
      try { root.dispatchEvent(new Event("illsuion:lockchange")); } catch (_) {}
    }

    // Check remembered hash token (matches current expected hash so password change invalidates old sessions)
    const remembered = lsGet(ADMIN_KEYS.unlockedPersist, "");
    if (remembered && cloud.constantTimeEq(remembered, cloud.sha256Hex("ok:" + getExpectedHash()))) {
      hideLock();
    } else {
      showLock();
    }

    document.getElementById("btnTogglePassVis").addEventListener("click", () => {
      const inp = document.getElementById("adminPassInput");
      inp.type = inp.type === "password" ? "text" : "password";
      inp.focus();
    });

    document.getElementById("adminLockForm").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const inp = document.getElementById("adminPassInput");
      const err = document.getElementById("adminLockErr");
      const btn = document.getElementById("btnAdminUnlock");
      const val = inp.value;
      if (verifyPassword(val)) {
        failedAttempts = 0;
        err.textContent = "";
        const rem = document.getElementById("chkRememberAdmin").checked;
        if (rem) lsSet(ADMIN_KEYS.unlockedPersist, cloud.sha256Hex("ok:" + getExpectedHash()));
        else lsDel(ADMIN_KEYS.unlockedPersist);
        hideLock();
        ctx.showToast("Добро пожаловать, админ!");
      } else {
        failedAttempts++;
        err.textContent = "Неверный пароль. Попробуйте ещё раз.";
        inp.select();
        if (failedAttempts >= 4) {
          btn.disabled = true;
          const wait = Math.min(8, failedAttempts - 2);
          err.textContent = `Неверный пароль. Подождите ${wait} сек…`;
          setTimeout(() => { btn.disabled = false; }, wait * 1000);
        }
      }
    });

    // ---------- 2. Inject Admin Buttons into Sidebar ----------
    const sideFoot = document.querySelector(".sidebar-foot");
    if (sideFoot) {
      const btnAdmin = document.createElement("button");
      btnAdmin.id = "btnOpenAdmin";
      btnAdmin.className = "nav-action nav-action-admin";
      btnAdmin.innerHTML =
        `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` +
        `<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>` +
        `<span>Админ: База GitHub</span>` +
        `<span id="adminDirtyDot" class="dirty-dot" style="display:${dirty ? "inline-block" : "none"}" title="Есть несохранённые изменения"></span>`;
      btnAdmin.addEventListener("click", () => {
        if (!unlocked) { showLock(); return; }
        ctx.closeSidebarIfMobile();
        openAdminModal();
      });

      const btnLock = document.createElement("button");
      btnLock.id = "btnAdminLockNow";
      btnLock.className = "nav-action";
      btnLock.innerHTML =
        `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` +
        `<rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>` +
        `<span>Заблокировать</span>`;
      btnLock.addEventListener("click", () => {
        lsDel(ADMIN_KEYS.unlockedPersist);
        showLock();
      });

      sideFoot.insertBefore(btnAdmin, sideFoot.firstChild);
      sideFoot.appendChild(btnLock);
    }

    // Subtle Admin pill in topbar brand
    const brandName = document.querySelector(".brand-name");
    if (brandName) {
      brandName.innerHTML = `illsuion gpt <span class="admin-chip">ADMIN</span>`;
    }

    // ---------- 3. Inject Admin Database Modal ----------
    const modal = document.createElement("div");
    modal.id = "adminModal";
    modal.className = "modal-overlay";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.innerHTML =
      `<div class="modal modal-wide">` +
      `<div class="modal-head">` +
      `<h2>Админ-панель · База GitHub</h2>` +
      `<button class="icon-btn" id="btnCloseAdminModal" aria-label="Закрыть">` +
      `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>` +
      `</button></div>` +
      `<div class="admin-tabs" role="tablist">` +
      `<button class="admin-tab active" data-tab="cloud">Облачная база</button>` +
      `<button class="admin-tab" data-tab="base">Встроенная (194)</button>` +
      `<button class="admin-tab" data-tab="github">GitHub</button>` +
      `<button class="admin-tab" data-tab="security">Пароль</button>` +
      `</div>` +
      `<div id="adminDirtyBanner" class="dirty-banner" style="display:${dirty ? "flex" : "none"}">` +
      `<span>Есть локальные правки — не загружены на GitHub</span>` +
      `<button class="btn-mini-accent" id="btnQuickGoPush">Загрузить →</button>` +
      `</div>` +
      `<div id="adminModalBody" class="modal-body"></div>` +
      `</div>`;
    document.body.appendChild(modal);

    document.getElementById("btnCloseAdminModal").addEventListener("click", () => modal.classList.remove("open"));
    modal.addEventListener("click", (ev) => { if (ev.target === modal) modal.classList.remove("open"); });
    modal.querySelector(".admin-tabs").addEventListener("click", (ev) => {
      const b = ev.target.closest(".admin-tab");
      if (!b) return;
      activeTab = b.dataset.tab;
      editingCloudId = null;
      editingBaseId = null;
      renderAdminBody();
    });
    document.getElementById("btnQuickGoPush").addEventListener("click", () => {
      activeTab = "github";
      renderAdminBody();
    });

    function openAdminModal(tab) {
      if (!unlocked) { showLock(); return; }
      if (tab) activeTab = tab;
      editingCloudId = null;
      editingBaseId = null;
      renderAdminBody();
      modal.classList.add("open");
    }

    function autoKeywords(title, qs, answer) {
      const stop = ctx.encoder.stopwords || new Set();
      const raw = `${title} ${qs.join(" ")} ${answer.slice(0, 800)}`
        .toLowerCase()
        .replace(/ё/g, "е")
        .match(/[a-zа-я0-9_+#-]{3,}/g) || [];
      const freq = new Map();
      for (const w of raw) {
        if (stop.has(w) || /^\d+$/.test(w)) continue;
        freq.set(w, (freq.get(w) || 0) + 1);
      }
      return Array.from(freq.entries()).sort((a, b) => b[1] - a[1]).slice(0, 18).map(([w]) => w);
    }

    function renderAdminBody() {
      modal.querySelectorAll(".admin-tab").forEach((b) => {
        b.classList.toggle("active", b.dataset.tab === activeTab);
      });
      const body = document.getElementById("adminModalBody");
      const db = ctx.getCloudDb();
      const ovCount = Object.keys(db.overrides || {}).length;
      const disCount = (db.disabled_base_ids || []).length;

      if (activeTab === "cloud") {
        renderCloudTab(body, db, ovCount, disCount);
      } else if (activeTab === "base") {
        renderBaseTab(body, db);
      } else if (activeTab === "github") {
        renderGitHubTab(body, db, ovCount, disCount);
      } else if (activeTab === "security") {
        renderSecurityTab(body);
      }
    }

    // ---------- TAB 1: Cloud Entries Editor ----------
    function renderCloudTab(body, db, ovCount, disCount) {
      const editItem = editingCloudId && editingCloudId !== "__new__"
        ? db.entries.find((e) => e.id === editingCloudId)
        : null;
      const isFormOpen = Boolean(editingCloudId);
      const localItems = ctx.getCustomKB();
      const localCount = localItems.length;
      const autoLocalCount = localItems.filter((x) => x.autoLearned).length;

      const formHtml = isFormOpen
        ? `<div class="admin-editor">` +
          `<div class="xray-title">${editItem ? "Редактировать запись" : "Новая запись в общую базу"}</div>` +
          `<div class="field"><label for="admTitle">Заголовок</label>` +
          `<input id="admTitle" type="text" value="${esc(editItem ? editItem.title : "")}" placeholder="Например: Как настроить VPN"></div>` +
          `<div class="field"><label for="admTopic">Категория / метка</label>` +
          `<input id="admTopic" type="text" value="${esc(editItem ? (editItem.topicLabel || "Общая база") : "Общая база")}" placeholder="Общая база"></div>` +
          `<div class="field"><label for="admQs">Вопросы / триггеры (каждый с новой строки)</label>` +
          `<textarea id="admQs" rows="3" placeholder="как настроить vpn&#10;инструкция по vpn&#10;подключить vpn">${esc(editItem ? (editItem.questions || []).join("\n") : "")}</textarea></div>` +
          `<div class="field"><label for="admAns">Ответ (поддерживается Markdown, до 40 000 симв.)</label>` +
          `<textarea id="admAns" rows="6" placeholder="Подробный ответ…">${esc(editItem ? editItem.answer : "")}</textarea></div>` +
          `<div class="field"><label for="admFup">Дополнение по кнопке «Подробнее» (необязательно)</label>` +
          `<textarea id="admFup" rows="3" placeholder="Дополнительные детали, шаги или код…">${esc(editItem ? (editItem.followup || "") : "")}</textarea></div>` +
          `<div class="field"><label for="admKws">Ключевые слова через запятую (авто, если пусто)</label>` +
          `<input id="admKws" type="text" value="${esc(editItem ? (editItem.keywords || []).join(", ") : "")}" placeholder="vpn, настройка, wireguard"></div>` +
          `<div class="btn-row">` +
          `<button id="btnAdmSaveEntry" class="btn-primary">Обучить и сохранить</button>` +
          `<button id="btnAdmCancelEntry" class="btn-secondary">Отмена</button>` +
          `</div></div>`
        : "";

      const listHtml = db.entries.length === 0
        ? `<div style="font-size:13px;color:var(--text-muted);padding:10px 0">Облачная база пока пуста. Добавьте первую запись или перенесите темы из <code>/Learn_how</code>!</div>`
        : `<div class="field"><input id="admCloudSearch" type="search" placeholder="Поиск по облачной базе (${db.entries.length})…"></div>` +
          `<div id="admCloudList" class="custom-list"></div>`;

      body.innerHTML =
        `<div class="stat-grid">` +
        `<div class="stat-card"><div class="stat-val">v${db.version || 0}</div><div class="stat-lbl">Версия базы</div></div>` +
        `<div class="stat-card"><div class="stat-val">${db.entries.length}</div><div class="stat-lbl">Облачных тем</div></div>` +
        `<div class="stat-card"><div class="stat-val">${ovCount}</div><div class="stat-lbl">Правок базовых</div></div>` +
        `<div class="stat-card"><div class="stat-val">${disCount}</div><div class="stat-lbl">Скрыто</div></div>` +
        `</div>` +
        `<div class="btn-row">` +
        `<button id="btnAdmNewEntry" class="btn-primary">+ Добавить тему</button>` +
        (localCount > 0
          ? `<button id="btnAdmPromoteLocal" class="btn-secondary">⬆ Перенести мои знания (${localCount}${autoLocalCount ? `, авто: ${autoLocalCount}` : ""})</button>`
          : "") +
        `<button id="btnAdmSyncPull" class="btn-secondary">🔄 Скачать с GitHub</button>` +
        `</div>` +
        formHtml +
        listHtml;

      document.getElementById("btnAdmNewEntry").addEventListener("click", () => {
        editingCloudId = "__new__";
        renderAdminBody();
      });

      const promoteBtn = document.getElementById("btnAdmPromoteLocal");
      if (promoteBtn) {
        promoteBtn.addEventListener("click", () => {
          const locals = ctx.getCustomKB();
          let added = 0;
          const next = cloud.normalizeDb(ctx.getCloudDb());
          for (const item of locals) {
            const qs = item.questions || [item.question];
            const norm0 = root.IskraNeural.normalizeText(qs[0] || "");
            if (!norm0) continue;
            const tr = item.prototype && item.prototype.length === 96
              ? { prototype: item.prototype, usedNeural: true }
              : ctx.encoder.trainCustomPrototype(qs, 32);
            const rec = {
              id: "cloud_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
              title: item.title || qs[0],
              questions: qs,
              answer: item.answer,
              followup: item.followup || "",
              keywords: (item.keywords && item.keywords.length) ? item.keywords : autoKeywords(item.title || "", qs, item.answer),
              topicLabel: item.learnedFromWeb ? "Общая база · Web" : "Общая база",
              sources: item.sources || [],
              learnedFromWeb: Boolean(item.learnedFromWeb),
              isCloud: true,
              prototype: tr.prototype,
              usedNeural: tr.usedNeural,
              updatedAt: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
            };
            const idx = next.entries.findIndex(
              (x) => root.IskraNeural.normalizeText((x.questions || [])[0] || "") === norm0
            );
            if (idx >= 0) next.entries[idx] = Object.assign({}, rec, { id: next.entries[idx].id });
            else next.entries.unshift(rec);
            added++;
          }
          ctx.setCloudDb(next);
          setDirty(true);
          renderAdminBody();
          ctx.showToast(`Перенесено в общую базу: ${added}. Загрузите на GitHub!`);
        });
      }

      document.getElementById("btnAdmSyncPull").addEventListener("click", async () => {
        const res = await ctx.pullCloudDb({ preferApi: true, token: lsGet(ADMIN_KEYS.ghToken, "") });
        if (res.ok) {
          setDirty(false);
          renderAdminBody();
          ctx.showToast(`Загружено v${res.db.version} (${res.db.entries.length} тем)`);
        } else {
          ctx.showToast(res.error || "Ошибка загрузки");
        }
      });

      if (isFormOpen) {
        document.getElementById("btnAdmCancelEntry").addEventListener("click", () => {
          editingCloudId = null;
          renderAdminBody();
        });
        document.getElementById("btnAdmSaveEntry").addEventListener("click", () => {
          const title = document.getElementById("admTitle").value.trim();
          const topic = document.getElementById("admTopic").value.trim() || "Общая база";
          const qs = document.getElementById("admQs").value.split("\n").map((s) => s.trim()).filter(Boolean);
          const ans = document.getElementById("admAns").value.trim();
          const fup = document.getElementById("admFup").value.trim();
          const kwsRaw = document.getElementById("admKws").value.trim();
          if (!qs.length || !ans) {
            ctx.showToast("Заполните хотя бы 1 вопрос и ответ");
            return;
          }
          const finalTitle = title || qs[0];
          const kws = kwsRaw
            ? kwsRaw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean).slice(0, 24)
            : autoKeywords(finalTitle, qs, ans);
          const trained = ctx.encoder.trainCustomPrototype(qs, 32);
          const next = cloud.normalizeDb(ctx.getCloudDb());
          const nowIso = new Date().toISOString().replace(/\.\d+Z$/, "Z");
          const rec = {
            id: editItem ? editItem.id : ("cloud_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6)),
            title: finalTitle,
            questions: qs,
            answer: ans,
            followup: fup,
            keywords: kws,
            topicLabel: topic,
            sources: editItem ? (editItem.sources || []) : [],
            learnedFromWeb: editItem ? Boolean(editItem.learnedFromWeb) : false,
            isCloud: true,
            prototype: trained.prototype,
            usedNeural: trained.usedNeural,
            updatedAt: nowIso,
          };
          if (editItem) {
            const idx = next.entries.findIndex((e) => e.id === editItem.id);
            if (idx >= 0) next.entries[idx] = rec;
          } else {
            next.entries.unshift(rec);
          }
          ctx.setCloudDb(next);
          setDirty(true);
          editingCloudId = null;
          renderAdminBody();
          ctx.showToast(editItem ? "Запись обновлена (не забудьте загрузить на GitHub)" : "Добавлено и обучено!");
        });
      }

      const drawList = (filter) => {
        const list = document.getElementById("admCloudList");
        if (!list) return;
        const q = String(filter || "").trim().toLowerCase();
        const items = db.entries.filter((e) =>
          !q ||
          (e.title || "").toLowerCase().includes(q) ||
          (e.questions || []).some((x) => x.toLowerCase().includes(q)) ||
          (e.answer || "").toLowerCase().includes(q)
        );
        if (!items.length) {
          list.innerHTML = '<div style="font-size:12.5px;color:var(--text-muted);padding:6px 0">Ничего не найдено.</div>';
          return;
        }
        list.innerHTML = items.map((e) => {
          const preview = e.answer.length > 160 ? e.answer.slice(0, 158) + "…" : e.answer;
          return (
            `<div class="custom-card">` +
            `<div class="custom-card-body">` +
            `<div class="custom-card-q"><span class="learn-tag-cloud">${esc(e.topicLabel || "Общая база")}</span>${esc(e.title)}</div>` +
            `<div class="custom-card-a">${esc(preview)}</div>` +
            `<div class="custom-card-meta">${e.questions.length} вопр. · ${(e.keywords || []).length} ключей · ${e.prototype ? "вектор ℝ⁹⁶ ✓" : "без вектора"}</div>` +
            `</div>` +
            `<div class="card-actions">` +
            `<button class="icon-btn" data-adm-edit="${esc(e.id)}" title="Редактировать">✎</button>` +
            `<button class="icon-btn" data-adm-del="${esc(e.id)}" title="Удалить">✕</button>` +
            `</div></div>`
          );
        }).join("");
      };

      const searchInp = document.getElementById("admCloudSearch");
      if (searchInp) {
        drawList("");
        searchInp.addEventListener("input", () => drawList(searchInp.value));
        document.getElementById("admCloudList").addEventListener("click", (ev) => {
          const eb = ev.target.closest("[data-adm-edit]");
          if (eb) {
            editingCloudId = eb.dataset.admEdit;
            renderAdminBody();
            return;
          }
          const dbBtn = ev.target.closest("[data-adm-del]");
          if (dbBtn) {
            const next = cloud.normalizeDb(ctx.getCloudDb());
            next.entries = next.entries.filter((x) => x.id !== dbBtn.dataset.admDel);
            ctx.setCloudDb(next);
            setDirty(true);
            renderAdminBody();
            ctx.showToast("Удалено (загрузите на GitHub для применения)");
          }
        });
      }
    }

    // ---------- TAB 2: Built-in 194 Base Entries Override / Disable ----------
    function renderBaseTab(body, db) {
      const disSet = new Set(db.disabled_base_ids || []);
      const overrides = db.overrides || {};
      const editEntry = editingBaseId ? ctx.encoder.kbById.get(editingBaseId) : null;
      const editOv = editEntry && overrides[editEntry.id] ? overrides[editEntry.id] : null;

      const editorHtml = editEntry
        ? `<div class="admin-editor">` +
          `<div class="xray-title">Переопределить встроенную тему: <code>${esc(editEntry.id)}</code></div>` +
          `<div class="field"><label for="admBaseTitle">Заголовок</label>` +
          `<input id="admBaseTitle" type="text" value="${esc((editOv && editOv.title) || editEntry.title)}"></div>` +
          `<div class="field"><label for="admBaseAns">Новый ответ (Markdown)</label>` +
          `<textarea id="admBaseAns" rows="6">${esc((editOv && editOv.answer) || editEntry.answer)}</textarea></div>` +
          `<div class="field"><label for="admBaseFup">Продолжение («Подробнее»)</label>` +
          `<textarea id="admBaseFup" rows="3">${esc(editOv && editOv.followup !== undefined ? editOv.followup : (editEntry.followup || ""))}</textarea></div>` +
          `<div class="btn-row">` +
          `<button id="btnAdmBaseSave" class="btn-primary">Сохранить правку</button>` +
          (editOv ? `<button id="btnAdmBaseReset" class="btn-secondary">Сбросить к оригиналу</button>` : "") +
          `<button id="btnAdmBaseCancel" class="btn-secondary">Отмена</button>` +
          `</div></div>`
        : "";

      body.innerHTML =
        `<div style="font-size:12.5px;color:var(--text-secondary)">Здесь можно отредактировать или скрыть любой из <strong>${ctx.encoder.kb.length}</strong> встроенных ответов — правки сохранятся в <code>db/knowledge_base.json</code> и применятся у всех пользователей после публикации на GitHub.</div>` +
        editorHtml +
        `<div class="field"><input id="admBaseSearch" type="search" placeholder="Поиск по id, заголовку или тексту (${ctx.encoder.kb.length} тем)…"></div>` +
        `<div id="admBaseList" class="custom-list"></div>`;

      if (editEntry) {
        document.getElementById("btnAdmBaseCancel").addEventListener("click", () => {
          editingBaseId = null;
          renderAdminBody();
        });
        document.getElementById("btnAdmBaseSave").addEventListener("click", () => {
          const title = document.getElementById("admBaseTitle").value.trim();
          const ans = document.getElementById("admBaseAns").value.trim();
          const fup = document.getElementById("admBaseFup").value.trim();
          if (!ans) { ctx.showToast("Ответ не может быть пустым"); return; }
          const next = cloud.normalizeDb(ctx.getCloudDb());
          next.overrides[editEntry.id] = { title: title || editEntry.title, answer: ans, followup: fup };
          ctx.setCloudDb(next);
          setDirty(true);
          editingBaseId = null;
          renderAdminBody();
          ctx.showToast("Переопределение сохранено!");
        });
        const rb = document.getElementById("btnAdmBaseReset");
        if (rb) {
          rb.addEventListener("click", () => {
            const next = cloud.normalizeDb(ctx.getCloudDb());
            delete next.overrides[editEntry.id];
            ctx.setCloudDb(next);
            setDirty(true);
            editingBaseId = null;
            renderAdminBody();
            ctx.showToast("Возвращён исходный ответ");
          });
        }
      }

      const drawBase = (filter) => {
        const list = document.getElementById("admBaseList");
        const q = String(filter || "").trim().toLowerCase();
        const matches = ctx.encoder.kb.filter((e) =>
          !q ||
          e.id.toLowerCase().includes(q) ||
          (e.title || "").toLowerCase().includes(q) ||
          (e.answer || "").toLowerCase().includes(q)
        );
        const shown = matches.slice(0, 40);
        list.innerHTML = shown.map((e) => {
          const isDis = disSet.has(e.id);
          const isOv = Boolean(overrides[e.id]);
          const ansTxt = (isOv ? overrides[e.id].answer : e.answer);
          const tag = isDis
            ? '<span class="learn-tag-off">СКРЫТО</span>'
            : isOv
              ? '<span class="learn-tag-web">ИЗМЕНЕНО</span>'
              : "";
          return (
            `<div class="custom-card${isDis ? " card-muted" : ""}">` +
            `<div class="custom-card-body">` +
            `<div class="custom-card-q">${tag}${esc((isOv && overrides[e.id].title) || e.title)} <code style="font-size:10px;opacity:.6">${esc(e.id)}</code></div>` +
            `<div class="custom-card-a">${esc(ansTxt.slice(0, 120))}${ansTxt.length > 120 ? "…" : ""}</div>` +
            `</div>` +
            `<div class="card-actions">` +
            `<button class="icon-btn" data-base-edit="${esc(e.id)}" title="Изменить">✎</button>` +
            `<button class="icon-btn" data-base-toggle="${esc(e.id)}" title="${isDis ? "Показать" : "Скрыть"}">${isDis ? "👁" : "⊘"}</button>` +
            `</div></div>`
          );
        }).join("") + (matches.length > 40 ? `<div style="font-size:11.5px;color:var(--text-muted);text-align:center;padding:6px">Показано 40 из ${matches.length} — уточните поиск</div>` : "");
      };

      const inp = document.getElementById("admBaseSearch");
      drawBase("");
      inp.addEventListener("input", () => drawBase(inp.value));
      document.getElementById("admBaseList").addEventListener("click", (ev) => {
        const eb = ev.target.closest("[data-base-edit]");
        if (eb) {
          editingBaseId = eb.dataset.baseEdit;
          renderAdminBody();
          return;
        }
        const tb = ev.target.closest("[data-base-toggle]");
        if (tb) {
          const id = tb.dataset.baseToggle;
          const next = cloud.normalizeDb(ctx.getCloudDb());
          const s = new Set(next.disabled_base_ids);
          if (s.has(id)) s.delete(id);
          else s.add(id);
          next.disabled_base_ids = Array.from(s);
          ctx.setCloudDb(next);
          setDirty(true);
          renderAdminBody();
        }
      });
    }

    // ---------- TAB 3: GitHub Publish & Sync ----------
    function renderGitHubTab(body, db, ovCount, disCount) {
      const sc = ctx.getSyncCfg();
      const savedToken = lsGet(ADMIN_KEYS.ghToken, "");
      const sizeKb = (cloud.serializeDbForGitHub(db).length / 1024).toFixed(1);

      body.innerHTML =
        `<div class="chart-card" style="font-size:12.5px;color:var(--text-secondary);line-height:1.5">` +
        `<strong style="color:var(--text)">Текущая база: v${db.version || 0}</strong> · ` +
        `${db.entries.length} тем · ${ovCount} правок · ${disCount} скрыто · ~<code>${sizeKb} КБ</code><br>` +
        `Обновлено: <code>${esc(db.updated_at || "—")}</code>` +
        `</div>` +

        `<div class="field"><label for="ghRepo">Репозиторий GitHub (owner/repo)</label>` +
        `<input id="ghRepo" type="text" value="${esc(sc.repo)}" placeholder="tndndnp-sudo/arenaaiai"></div>` +

        `<div class="field-grid-2">` +
        `<div class="field"><label for="ghBranch">Ветка</label>` +
        `<input id="ghBranch" type="text" value="${esc(sc.branch)}" placeholder="arena/18f50696-arenaaiai"></div>` +
        `<div class="field"><label for="ghPath">Путь к файлу базы</label>` +
        `<input id="ghPath" type="text" value="${esc(sc.path)}" placeholder="db/knowledge_base.json"></div>` +
        `</div>` +

        `<div class="field"><label for="ghToken">GitHub Token (Fine-grained PAT, хранится только на этом телефоне)</label>` +
        `<input id="ghToken" type="password" value="${esc(savedToken)}" placeholder="github_pat_…" autocomplete="off" spellcheck="false">` +
        `<small>Токен НЕ встроен в APK и никуда не отправляется, кроме <code>api.github.com</code> при публикации.</small></div>` +

        `<div class="field"><label for="ghNote">Объявление для пользователей (необязательно, синхронизируется с базой)</label>` +
        `<input id="ghNote" type="text" value="${esc(db.note || "")}" placeholder="Например: Добавлены новые ответы по Python и Linux"></div>` +

        `<div class="field"><label for="ghCommitMsg">Сообщение коммита</label>` +
        `<input id="ghCommitMsg" type="text" value="" placeholder="Update illsuion gpt cloud KB v${(db.version || 0) + 1}"></div>` +

        `<div class="btn-row">` +
        `<button id="btnGhPush" class="btn-primary">☁️ Загрузить базу на GitHub</button>` +
        `<button id="btnGhPull" class="btn-secondary">🔄 Скачать с GitHub</button>` +
        `<button id="btnGhTest" class="btn-secondary">Проверить токен</button>` +
        `</div>` +
        `<div id="ghStatusBox" class="train-status"></div>` +

        `<div class="modal-divider"><span>резервная копия JSON</span></div>` +
        `<div class="btn-row">` +
        `<button id="btnGhExportJson" class="btn-secondary">Экспорт / Копировать JSON</button>` +
        `<button id="btnGhImportJson" class="btn-secondary">Импорт JSON</button>` +
        `<input id="ghImportFile" type="file" accept=".json" style="display:none">` +
        `</div>` +

        `<details class="admin-help">` +
        `<summary>Как получить GitHub Token за 1 минуту (инструкция)</summary>` +
        `<ol>` +
        `<li>Откройте <strong>GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens</strong>.</li>` +
        `<li>Нажмите <strong>Generate new token</strong>.</li>` +
        `<li>В разделе <strong>Repository access</strong> выберите <em>Only select repositories</em> → <code>${esc(sc.repo)}</code>.</li>` +
        `<li>В <strong>Repository permissions → Contents</strong> поставьте <strong>Read and write</strong>, сгенерируйте токен и вставьте выше.</li>` +
        `</ol>` +
        `</details>`;

      const saveInputs = () => {
        const nextCfg = {
          repo: document.getElementById("ghRepo").value.trim() || cfg.defaultRepo,
          branch: document.getElementById("ghBranch").value.trim() || cfg.defaultBranch,
          path: document.getElementById("ghPath").value.trim() || cfg.defaultDbPath,
        };
        ctx.setSyncCfg(nextCfg);
        const tok = document.getElementById("ghToken").value.trim();
        if (tok) lsSet(ADMIN_KEYS.ghToken, tok);
        else lsDel(ADMIN_KEYS.ghToken);
        const noteVal = document.getElementById("ghNote").value.trim();
        const curDb = ctx.getCloudDb();
        if (curDb.note !== noteVal) {
          curDb.note = noteVal;
          ctx.setCloudDb(curDb);
          setDirty(true);
        }
        return { nextCfg, tok };
      };

      const setSt = (msg, isErr) => {
        const el = document.getElementById("ghStatusBox");
        if (!el) return;
        el.textContent = msg;
        el.classList.add("visible");
        el.classList.toggle("err", Boolean(isErr));
      };

      document.getElementById("btnGhTest").addEventListener("click", async () => {
        const { nextCfg, tok } = saveInputs();
        setSt("Проверяю подключение к api.github.com…", false);
        const res = await cloud.testGitHubConnection(nextCfg, tok);
        if (res.ok) {
          const permTxt = !res.hasToken
            ? "только чтение (токен не указан)"
            : res.canPush === true
              ? "запись разрешена ✓"
              : res.canPush === false
                ? "НЕТ права записи (проверьте Contents: Read and write)"
                : "токен принят";
          setSt(`✓ ${res.fullName} · ${permTxt} · файл ${res.fileExists ? "найден" : "будет создан"}`, res.hasToken && res.canPush === false);
        } else {
          setSt("✗ " + res.error, true);
        }
      });

      document.getElementById("btnGhPull").addEventListener("click", async () => {
        const { nextCfg, tok } = saveInputs();
        setSt("Скачиваю db/knowledge_base.json с GitHub…", false);
        const res = await ctx.pullCloudDb({ syncCfg: nextCfg, preferApi: true, token: tok });
        if (res.ok) {
          setDirty(false);
          renderAdminBody();
          setSt(`✓ Скачана версия v${res.db.version} (${res.db.entries.length} тем, источник: ${res.source})`, false);
        } else {
          setSt("✗ " + res.error, true);
        }
      });

      document.getElementById("btnGhPush").addEventListener("click", async () => {
        const { nextCfg, tok } = saveInputs();
        const commitMsg = document.getElementById("ghCommitMsg").value.trim();
        const btn = document.getElementById("btnGhPush");
        btn.disabled = true;
        setSt("Загружаю базу знаний на GitHub…", false);
        try {
          const res = await cloud.pushToGitHub(nextCfg, ctx.getCloudDb(), tok, commitMsg);
          if (res.ok) {
            ctx.setCloudDb(cloud.hydrateDbPrototypes(res.db, ctx.encoder));
            setDirty(false);
            const shortSha = res.commitSha ? res.commitSha.slice(0, 7) : "ok";
            renderAdminBody();
            setSt(`✓ Опубликовано! Версия v${res.version} · коммит ${shortSha} · ${(res.bytes / 1024).toFixed(1)} КБ. Все пользователи получат обновление при запуске или по кнопке «Обновить базу».`, false);
            ctx.showToast(`База v${res.version} загружена на GitHub!`);
          } else {
            setSt("✗ " + res.error, true);
          }
        } finally {
          const b2 = document.getElementById("btnGhPush");
          if (b2) b2.disabled = false;
        }
      });

      document.getElementById("btnGhExportJson").addEventListener("click", () => {
        saveInputs();
        const txt = cloud.serializeDbForGitHub(ctx.getCloudDb());
        ctx.exportJsonFile("knowledge_base.json", txt);
      });

      document.getElementById("btnGhImportJson").addEventListener("click", () => {
        document.getElementById("ghImportFile").click();
      });

      document.getElementById("ghImportFile").addEventListener("change", (ev) => {
        const file = ev.target.files && ev.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const parsed = JSON.parse(String(reader.result));
            const next = cloud.hydrateDbPrototypes(parsed, ctx.encoder);
            ctx.setCloudDb(next);
            setDirty(true);
            renderAdminBody();
            ctx.showToast(`Импортировано: ${next.entries.length} тем (v${next.version})`);
          } catch (_) {
            ctx.showToast("Ошибка чтения JSON");
          }
          ev.target.value = "";
        };
        reader.readAsText(file);
      });
    }

    // ---------- TAB 4: Security / Password ----------
    function renderSecurityTab(body) {
      const hasCustom = Boolean(lsGet(ADMIN_KEYS.customPassHash, ""));
      const hasToken = Boolean(lsGet(ADMIN_KEYS.ghToken, ""));
      body.innerHTML =
        `<div class="chart-card" style="font-size:12.5px;color:var(--text-secondary);line-height:1.5">` +
        `Пароль проверяется локально через солёный <strong>SHA-256</strong>.<br>` +
        `Текущий статус: <strong>${hasCustom ? "изменён на этом устройстве" : "стандартный из сборки"}</strong> · ` +
        `GitHub-токен: <strong>${hasToken ? "сохранён локально" : "не задан"}</strong>` +
        `</div>` +
        `<div class="field"><label for="pwCur">Текущий пароль</label><input id="pwCur" type="password" autocomplete="off"></div>` +
        `<div class="field"><label for="pwNew">Новый пароль (минимум 4 символа)</label><input id="pwNew" type="password" autocomplete="off"></div>` +
        `<div class="btn-row">` +
        `<button id="btnPwChange" class="btn-primary">Сменить пароль</button>` +
        (hasCustom ? `<button id="btnPwReset" class="btn-secondary">Сбросить на стандартный</button>` : "") +
        `</div>` +
        `<div class="modal-divider"><span>действия</span></div>` +
        `<div class="btn-row">` +
        (hasToken ? `<button id="btnClearToken" class="btn-secondary">Удалить GitHub-токен</button>` : "") +
        `<button id="btnLockFromModal" class="btn-secondary">🔒 Заблокировать сейчас</button>` +
        `</div>`;

      document.getElementById("btnPwChange").addEventListener("click", () => {
        const cur = document.getElementById("pwCur").value;
        const nw = document.getElementById("pwNew").value;
        if (!verifyPassword(cur)) { ctx.showToast("Неверный текущий пароль"); return; }
        if (nw.length < 4) { ctx.showToast("Новый пароль слишком короткий"); return; }
        lsSet(ADMIN_KEYS.customPassHash, cloud.sha256Hex(SALT + nw));
        lsDel(ADMIN_KEYS.unlockedPersist);
        renderAdminBody();
        ctx.showToast("Локальный пароль изменён");
      });
      const rbtn = document.getElementById("btnPwReset");
      if (rbtn) {
        rbtn.addEventListener("click", () => {
          lsDel(ADMIN_KEYS.customPassHash);
          lsDel(ADMIN_KEYS.unlockedPersist);
          renderAdminBody();
          ctx.showToast("Пароль сброшен к стандартному");
        });
      }
      const cbtn = document.getElementById("btnClearToken");
      if (cbtn) {
        cbtn.addEventListener("click", () => {
          lsDel(ADMIN_KEYS.ghToken);
          renderAdminBody();
          ctx.showToast("GitHub-токен удалён с устройства");
        });
      }
      document.getElementById("btnLockFromModal").addEventListener("click", () => {
        lsDel(ADMIN_KEYS.unlockedPersist);
        showLock();
      });
    }

    return { openAdminModal, showLock, setDirty };
  }

  root.IllsuionAdmin = { initAdmin };
})(typeof window !== "undefined" ? window : globalThis);
