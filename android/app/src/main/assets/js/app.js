/**
 * pspwlkMT — Core Controller:
 *  Dual-Pane Root Explorer · Multi-Tab Syntax-Highlighted IDE · Root Terminal ·
 *  Custom Tools Hub · Theme & Visuals Studio · Privacy & Calculator Lock · In-App OTA
 */
(function () {
  "use strict";

  const B = window.PspwlkBridge;
  const T = window.PspwlkThemes;
  const S = window.PspwlkSyntax;
  const SEC = window.PspwlkSecurity;
  const TOOLS = window.PspwlkTools;
  const UPD = window.PspwlkUpdater;

  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const BM_KEY = "pspwlk_bookmarks_v1";

  const DEFAULT_BOOKMARKS = [
    { label: "📱 SDCard", path: "/storage/emulated/0" },
    { label: "⚡ Projects", path: "/storage/emulated/0/Projects" },
    { label: "📥 Download", path: "/storage/emulated/0/Download" },
    { label: "🔐 Vault", path: "/storage/emulated/0/Vault" },
    { label: "🧩 / (Root)", path: "/" },
    { label: "⚙ /system", path: "/system" },
    { label: "🗄 /data/data", path: "/data/data" },
    { label: "🛡 Magisk", path: "/data/adb/modules" },
  ];

  const state = {
    view: "files", // files | ide | term | tools | settings
    splitMode: window.innerWidth >= 780,
    activePane: "A",
    sortBy: "name", // name | size | time | ext
    sortAsc: true,
    rootMode: false,
    env: B.getEnv(),
    panes: {
      A: { path: "/storage/emulated/0/Projects", items: [], selected: new Set(), history: [], filter: "", viaRoot: false },
      B: { path: "/system", items: [], selected: new Set(), history: [], filter: "", viaRoot: false },
    },
    tabs: [], // { id, path, title, lang, content, orig, encoding, virtual, dirty }
    activeTabId: null,
    ideWrap: false,
    ideBackup: true,
    termCwd: "/storage/emulated/0",
    termRoot: false,
    termHistory: [],
    termHistIdx: -1,
    latestOtaPlan: null,
    bookmarks: loadBookmarks(),
  };

  function loadBookmarks() {
    try {
      const r = JSON.parse(localStorage.getItem(BM_KEY) || "null");
      return Array.isArray(r) && r.length ? r : DEFAULT_BOOKMARKS.slice();
    } catch (_) { return DEFAULT_BOOKMARKS.slice(); }
  }
  function saveBookmarks() {
    try { localStorage.setItem(BM_KEY, JSON.stringify(state.bookmarks)); } catch (_) {}
  }

  // ==================== Toast & Modal Helpers ====================
  let toastTimer = null;
  function toast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = String(msg);
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2800);
  }

  function openModal(title, bodyHtml) {
    const ov = document.getElementById("modalOverlay");
    document.getElementById("modalTitle").textContent = title;
    document.getElementById("modalBody").innerHTML = bodyHtml;
    ov.classList.add("open");
  }
  function setModalBody(html) {
    const b = document.getElementById("modalBody");
    if (b) b.innerHTML = html;
  }
  function closeModal() {
    const ov = document.getElementById("modalOverlay");
    if (ov) ov.classList.remove("open");
  }

  const uiApi = {
    toast, openModal, setModalBody, closeModal,
    refreshPanels: () => { loadPane("A"); loadPane("B"); },
    navigateActive: (path) => { setView("files"); navigate(state.activePane, path); },
    openFileInIde,
    openVirtualTab,
  };

  // ==================== File Icons & Sorting ====================
  function fileIcon(it) {
    if (it.dir) {
      if (it.name === "Vault") return "🔐";
      if (it.name === "Projects") return "⚡";
      if (it.name === "Download") return "📥";
      if (it.name === "DCIM") return "🖼";
      if (it.link) return "🔗";
      return "📁";
    }
    const n = it.name.toLowerCase();
    if (n.endsWith(".pmtv")) return "🔒";
    if (n.endsWith(".apk")) return "📦";
    if (n.endsWith(".zip") || n.endsWith(".jar") || n.endsWith(".tar") || n.endsWith(".gz") || n.endsWith(".7z")) return "🗜";
    if (n.endsWith(".db") || n.endsWith(".sqlite") || n.endsWith(".sqlite3")) return "🗄";
    if (n.endsWith(".py")) return "🐍";
    if (n.endsWith(".js") || n.endsWith(".ts")) return "🟨";
    if (n.endsWith(".html") || n.endsWith(".htm")) return "🌐";
    if (n.endsWith(".css") || n.endsWith(".scss")) return "🎨";
    if (n.endsWith(".java") || n.endsWith(".kt")) return "☕";
    if (n.endsWith(".c") || n.endsWith(".cpp") || n.endsWith(".h") || n.endsWith(".rs") || n.endsWith(".go")) return "⚙";
    if (n.endsWith(".sh") || n.endsWith(".bash")) return "💻";
    if (n.endsWith(".smali") || n.endsWith(".dex") || n.endsWith(".so")) return "🧬";
    if (n.endsWith(".json") || n.endsWith(".xml") || n.endsWith(".yml") || n.endsWith(".yaml") || n.endsWith(".prop")) return "📋";
    if (n.endsWith(".png") || n.endsWith(".jpg") || n.endsWith(".jpeg") || n.endsWith(".webp") || n.endsWith(".gif") || n.endsWith(".svg")) return "🖼";
    if (n.endsWith(".mp3") || n.endsWith(".wav") || n.endsWith(".ogg") || n.endsWith(".flac")) return "🎵";
    if (n.endsWith(".mp4") || n.endsWith(".mkv") || n.endsWith(".webm")) return "🎬";
    if (n.endsWith(".md") || n.endsWith(".txt")) return "📝";
    return "📄";
  }

  function sortItems(items) {
    const dir = state.sortAsc ? 1 : -1;
    return items.slice().sort((a, b) => {
      if (a.dir !== b.dir) return a.dir ? -1 : 1;
      if (state.sortBy === "size") return (a.size - b.size) * dir;
      if (state.sortBy === "time") return ((a.mtime || 0) - (b.mtime || 0)) * dir;
      if (state.sortBy === "ext") {
        const ea = a.name.includes(".") ? a.name.split(".").pop().toLowerCase() : "";
        const eb = b.name.includes(".") ? b.name.split(".").pop().toLowerCase() : "";
        return ea.localeCompare(eb) * dir || a.name.localeCompare(b.name);
      }
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) * dir;
    });
  }

  function fmtDate(it) {
    if (it.mtimeStr) return it.mtimeStr.slice(0, 16);
    if (!it.mtime) return "";
    const d = new Date(it.mtime);
    const p = (n) => (n < 10 ? "0" + n : n);
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  // ==================== Dual-Pane Explorer ====================
  async function loadPane(pid) {
    const pane = state.panes[pid];
    const listEl = document.getElementById("list" + pid);
    if (!listEl) return;
    listEl.innerHTML = `<div class="empty-msg">Загрузка ${esc(pane.path)}…</div>`;
    try {
      const r = await B.call("listDir", { path: pane.path, useRoot: state.rootMode });
      pane.path = r.path || pane.path;
      pane.viaRoot = Boolean(r.viaRoot);
      pane.items = r.items || [];
      pane.selected.clear();
      renderPane(pid);
    } catch (e) {
      listEl.innerHTML =
        `<div class="err-box" style="margin:12px">${esc(e.message)}` +
        (B.isNative ? `<div class="btn-row" style="margin-top:8px"><button class="btn xs primary" id="permRetry${pid}">Выдать доступ к файлам</button><button class="btn xs ghost" id="rootRetry${pid}">Запросить Root (su)</button></div>` : "") +
        `</div>`;
      const pr = document.getElementById("permRetry" + pid);
      if (pr) pr.onclick = () => B.requestStoragePermission();
      const rr = document.getElementById("rootRetry" + pid);
      if (rr) rr.onclick = () => probeRoot(true);
    }
    updateSelectionBar();
  }

  function navigate(pid, nextPath) {
    const pane = state.panes[pid];
    if (pane.path !== nextPath) pane.history.push(pane.path);
    pane.path = nextPath || "/";
    pane.filter = "";
    const flt = document.getElementById("flt" + pid);
    if (flt) flt.value = "";
    state.activePane = pid;
    syncPaneActiveStyle();
    loadPane(pid);
  }

  function goUp(pid) {
    const p = state.panes[pid].path;
    if (p === "/") return;
    const i = p.lastIndexOf("/");
    navigate(pid, i <= 0 ? "/" : p.slice(0, i));
  }

  function renderPane(pid) {
    const pane = state.panes[pid];
    const bcEl = document.getElementById("bc" + pid);
    const listEl = document.getElementById("list" + pid);
    const statEl = document.getElementById("stat" + pid);
    if (!listEl) return;

    // Breadcrumbs
    const segs = pane.path === "/" ? [] : pane.path.split("/").filter(Boolean);
    let acc = "";
    bcEl.innerHTML =
      `<button class="bc-seg" data-bc="/">/</button>` +
      segs.map((s) => {
        acc += "/" + s;
        return `<span class="bc-sep">›</span><button class="bc-seg" data-bc="${esc(acc)}">${esc(s)}</button>`;
      }).join("") +
      (pane.viaRoot ? `<span class="bc-root">#</span>` : "");
    bcEl.querySelectorAll("[data-bc]").forEach((b) => {
      b.onclick = (e) => { e.stopPropagation(); navigate(pid, b.dataset.bc); };
    });

    const secCfg = SEC.getConfig();
    const privSet = new Set(secCfg.privatePaths || []);
    const q = pane.filter.toLowerCase();
    const visible = sortItems(pane.items.filter((it) => {
      if (SEC.isPathHidden(it.path)) return false;
      if (q && !it.name.toLowerCase().includes(q)) return false;
      return true;
    }));

    let html = "";
    if (pane.path !== "/") {
      html += `<div class="f-row up-row" data-up="1"><span class="f-ico">↩</span><div class="f-main"><div class="f-name">..</div><div class="f-sub">На уровень выше</div></div></div>`;
    }
    for (const it of visible) {
      const sel = pane.selected.has(it.path);
      const isPriv = privSet.has(it.path);
      html +=
        `<div class="f-row${sel ? " sel" : ""}${it.hidden ? " dot" : ""}" data-path="${esc(it.path)}">` +
        `<button class="f-chk" data-chk="${esc(it.path)}" aria-label="Выбрать">${sel ? "✓" : ""}</button>` +
        `<span class="f-ico">${fileIcon(it)}</span>` +
        `<div class="f-main">` +
        `<div class="f-name">${esc(it.name)}${it.link ? ` <span class="muted">→ ${esc(it.target)}</span>` : ""}${isPriv ? ' <span class="priv-tag">скрыт</span>' : ""}</div>` +
        `<div class="f-sub"><span>${it.dir ? "DIR" : TOOLS.humanSize(it.size)}</span>` +
        `<span class="mono">${esc((it.perms || "").slice(0, 10))}</span>` +
        (it.owner ? `<span class="mono hide-xs">${esc(it.owner)}</span>` : "") +
        `<span class="hide-xs">${esc(fmtDate(it))}</span></div>` +
        `</div>` +
        `<button class="f-more" data-more="${esc(it.path)}" title="Действия">⋮</button>` +
        `</div>`;
    }
    if (!visible.length && pane.path === "/") html = `<div class="empty-msg">Пустая папка</div>`;
    else if (!visible.length) html += `<div class="empty-msg">Нет видимых файлов${q ? " по фильтру" : ""}</div>`;
    listEl.innerHTML = html;

    const totalSize = visible.reduce((a, x) => a + (x.dir ? 0 : x.size), 0);
    const dirs = visible.filter((x) => x.dir).length;
    statEl.textContent = `${dirs} пап. · ${visible.length - dirs} файл. · ${TOOLS.humanSize(totalSize)}` + (pane.selected.size ? ` · выбр. ${pane.selected.size}` : "");

    // Bind events
    listEl.querySelectorAll("[data-up]").forEach((el) => { el.onclick = () => goUp(pid); });
    listEl.querySelectorAll(".f-row[data-path]").forEach((row) => {
      const p = row.dataset.path;
      const item = pane.items.find((x) => x.path === p);
      if (!item) return;
      row.onclick = (e) => {
        if (e.target.closest("[data-chk]") || e.target.closest("[data-more]")) return;
        state.activePane = pid;
        syncPaneActiveStyle();
        if (pane.selected.size > 0) {
          toggleSelect(pid, p);
        } else {
          handleOpenItem(pid, item);
        }
      };
      row.oncontextmenu = (e) => {
        e.preventDefault();
        state.activePane = pid;
        openItemMenu(pid, item);
      };
    });
    listEl.querySelectorAll("[data-chk]").forEach((btn) => {
      btn.onclick = (e) => { e.stopPropagation(); state.activePane = pid; syncPaneActiveStyle(); toggleSelect(pid, btn.dataset.chk); };
    });
    listEl.querySelectorAll("[data-more]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        state.activePane = pid;
        const item = pane.items.find((x) => x.path === btn.dataset.more);
        if (item) openItemMenu(pid, item);
      };
    });
  }

  function toggleSelect(pid, path) {
    const pane = state.panes[pid];
    if (pane.selected.has(path)) pane.selected.delete(path);
    else pane.selected.add(path);
    B.haptic(8);
    renderPane(pid);
    updateSelectionBar();
  }

  function syncPaneActiveStyle() {
    document.getElementById("paneA").classList.toggle("active-pane", state.activePane === "A");
    document.getElementById("paneB").classList.toggle("active-pane", state.activePane === "B");
    document.getElementById("tabPaneA").classList.toggle("active", state.activePane === "A");
    document.getElementById("tabPaneB").classList.toggle("active", state.activePane === "B");
    const grid = document.getElementById("panesGrid");
    grid.classList.toggle("split", state.splitMode);
    document.getElementById("paneA").style.display = (state.splitMode || state.activePane === "A") ? "flex" : "none";
    document.getElementById("paneB").style.display = (state.splitMode || state.activePane === "B") ? "flex" : "none";
    document.getElementById("btnSplitToggle").classList.toggle("active", state.splitMode);
  }

  function updateSelectionBar() {
    const pane = state.panes[state.activePane];
    const other = state.activePane === "A" ? "B" : "A";
    const bar = document.getElementById("selBar");
    if (!bar) return;
    if (pane.selected.size === 0) {
      bar.style.display = "none";
      return;
    }
    bar.style.display = "flex";
    document.getElementById("selCount").textContent = `Выбрано: ${pane.selected.size} (${state.activePane} → ${other})`;
  }

  async function handleOpenItem(pid, item) {
    if (item.dir) { navigate(pid, item.path); return; }
    const n = item.name.toLowerCase();
    if (n.endsWith(".pmtv")) return TOOLS.openVault(uiApi, item.path);
    if (n.endsWith(".apk")) return TOOLS.openApkInspector(uiApi, item.path);
    if (n.endsWith(".zip") || n.endsWith(".jar")) return TOOLS.openZip(uiApi, item.path);
    if (n.endsWith(".db") || n.endsWith(".sqlite") || n.endsWith(".sqlite3")) return TOOLS.openSqlite(uiApi, item.path);
    if (n.endsWith(".so") || n.endsWith(".dex") || n.endsWith(".bin") || n.endsWith(".o")) return TOOLS.openHex(uiApi, item.path);
    if (/\.(png|jpe?g|webp|gif)$/.test(n)) return openImagePreview(item);
    return openFileInIde(item.path);
  }

  async function openImagePreview(item) {
    openModal(`🖼 ${item.name}`, `<div class="muted">Загрузка изображения…</div>`);
    try {
      const r = await B.call("readFileBase64", { path: item.path });
      const ext = item.name.split(".").pop().toLowerCase();
      const mime = ext === "png" ? "image/png" : (ext === "gif" ? "image/gif" : (ext === "webp" ? "image/webp" : "image/jpeg"));
      setModalBody(`<div style="text-align:center"><img src="data:${mime};base64,${r.base64}" style="max-width:100%;max-height:64vh;border-radius:10px"></div><div class="muted sm" style="text-align:center;margin-top:6px">${TOOLS.humanSize(r.size)}</div>`);
    } catch (e) { setModalBody(`<div class="err-box">${esc(e.message)}</div>`); }
  }

  function openItemMenu(pid, item) {
    const other = pid === "A" ? "B" : "A";
    const otherPath = state.panes[other].path;
    const isPriv = (SEC.getConfig().privatePaths || []).includes(item.path);
    const acts = [
      !item.dir && ["edit", "⚡ Открыть в IDE (код)"],
      !item.dir && ["hex", "🔢 HEX-редактор"],
      !item.dir && item.name.toLowerCase().endsWith(".apk") && ["apk", "📦 APK / AXML / DEX Inspector"],
      !item.dir && /\.(zip|apk|jar)$/i.test(item.name) && ["zip", "🗜 Просмотр архива"],
      !item.dir && ["sql", "🗄 Открыть как SQLite БД"],
      ["copy", `📋 Копировать → Панель ${other}`],
      ["move", `✂ Переместить → Панель ${other}`],
      ["rename", "✏ Переименовать"],
      ["zipmake", "🗜 Запаковать в ZIP"],
      !item.dir && ["vault", item.name.endsWith(".pmtv") ? "🔓 Расшифровать (AES-256)" : "🔐 Зашифровать (AES-256)"],
      !item.dir && ["diff", "🔀 Сравнить (Code Diff)"],
      !item.dir && ["hash", "#️⃣ Хеши (MD5 / SHA-256 / CRC32)"],
      ["chmod", "🔑 Права (chmod / chown / SELinux)"],
      ["hide", isPriv ? "👁 Убрать из скрытых" : "🙈 Скрыть из списка (приватный)"],
      ["copypath", "📎 Копировать путь"],
      item.dir && ["disk", "🗺 Анализ размера папки"],
      item.dir && ["term", ">_ Открыть в терминале"],
      item.dir && ["bookmark", "⭐ В закладки"],
      ["delete", "🗑 Удалить"],
    ].filter(Boolean);

    openModal(`${fileIcon(item)} ${item.name}`,
      `<div class="mono sm muted" style="word-break:break-all;margin-bottom:10px">${esc(item.path)} · ${item.dir?"DIR":TOOLS.humanSize(item.size)} · ${esc(item.perms||"")}</div>` +
      `<div class="act-grid">${acts.map(([id, lbl]) => `<button class="act-btn${id==="delete"?" danger":""}" data-ia="${id}">${lbl}</button>`).join("")}</div>`
    );
    document.querySelectorAll("[data-ia]").forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.ia;
        closeModal();
        try {
          if (id === "edit") return openFileInIde(item.path);
          if (id === "hex") return TOOLS.openHex(uiApi, item.path);
          if (id === "apk") return TOOLS.openApkInspector(uiApi, item.path);
          if (id === "zip") return TOOLS.openZip(uiApi, item.path);
          if (id === "sql") return TOOLS.openSqlite(uiApi, item.path);
          if (id === "vault") return TOOLS.openVault(uiApi, item.path);
          if (id === "hash") return TOOLS.openHashes(uiApi, item.path);
          if (id === "chmod") return TOOLS.openChmod(uiApi, item);
          if (id === "disk") return TOOLS.openDiskUsage(uiApi, item.path);
          if (id === "diff") return TOOLS.openCodeDiff(uiApi, item.path, "");
          if (id === "copypath") { B.copyText(item.path); return toast("📎 Путь скопирован"); }
          if (id === "bookmark") {
            state.bookmarks.push({ label: "⭐ " + item.name, path: item.path });
            saveBookmarks();
            renderBookmarks();
            return toast("⭐ Добавлено в закладки");
          }
          if (id === "term") {
            state.termCwd = item.path;
            document.getElementById("termCwdLabel").textContent = item.path;
            return setView("term");
          }
          if (id === "hide") {
            const added = SEC.togglePrivatePath(item.path);
            renderPane("A"); renderPane("B");
            return toast(added ? "🙈 Скрыто! Показать можно в «Стиль → Приватность»" : "👁 Снова отображается");
          }
          if (id === "copy" || id === "move") {
            await B.call(id, { paths: [item.path], dstDir: otherPath });
            toast(id === "copy" ? `✓ Скопировано в ${other}` : `✓ Перемещено в ${other}`);
            return uiApi.refreshPanels();
          }
          if (id === "rename") {
            promptText("Переименовать", item.name, async (nv) => {
              if (!nv || nv === item.name) return;
              const par = item.path.slice(0, item.path.lastIndexOf("/")) || "/";
              await B.call("rename", { src: item.path, dst: (par === "/" ? "" : par) + "/" + nv });
              toast("✓ Переименовано");
              uiApi.refreshPanels();
            });
            return;
          }
          if (id === "zipmake") {
            const out = item.path + ".zip";
            await B.call("createZip", { paths: [item.path], outPath: out });
            toast("🗜 Создан: " + out.split("/").pop());
            return uiApi.refreshPanels();
          }
          if (id === "delete") {
            confirmBox(`Удалить «${item.name}»?`, `Путь: ${item.path}`, async () => {
              await B.call("delete", { paths: [item.path] });
              toast("🗑 Удалено");
              uiApi.refreshPanels();
            });
          }
        } catch (e) { toast("Ошибка: " + e.message); }
      };
    });
  }

  function promptText(title, defVal, onOk) {
    openModal(title,
      `<input id="prInp" class="inp" value="${esc(defVal || "")}">` +
      `<div class="btn-row" style="margin-top:12px"><button class="btn ghost" id="prNo">Отмена</button><button class="btn primary" id="prYes">OK</button></div>`
    );
    const inp = document.getElementById("prInp");
    document.getElementById("prNo").onclick = closeModal;
    const ok = () => { const v = inp.value.trim(); closeModal(); onOk(v); };
    document.getElementById("prYes").onclick = ok;
    inp.onkeydown = (e) => { if (e.key === "Enter") ok(); };
    setTimeout(() => { inp.focus(); inp.select(); }, 40);
  }

  function confirmBox(title, msg, onOk) {
    openModal(title,
      `<div class="muted">${esc(msg)}</div>` +
      `<div class="btn-row" style="margin-top:14px"><button class="btn ghost" id="cfNo">Отмена</button><button class="btn danger" id="cfYes">Удалить</button></div>`
    );
    document.getElementById("cfNo").onclick = closeModal;
    document.getElementById("cfYes").onclick = () => { closeModal(); onOk(); };
  }

  // ==================== Multi-Tab IDE / Code Editor ====================
  async function openFileInIde(path, jumpLine) {
    const existing = state.tabs.find((t) => t.path === path && !t.virtual);
    if (existing) {
      state.activeTabId = existing.id;
      setView("ide");
      renderIde();
      if (jumpLine) jumpToLine(jumpLine);
      return;
    }
    try {
      const r = await B.call("readFile", { path, encoding: "UTF-8" });
      const title = path.split("/").pop() || path;
      const tab = {
        id: "t_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
        path, title,
        lang: S.detectLang(title),
        content: r.content || "",
        orig: r.content || "",
        encoding: r.encoding || "UTF-8",
        virtual: false,
        dirty: false,
      };
      state.tabs.push(tab);
      state.activeTabId = tab.id;
      setView("ide");
      renderIde();
      if (r.truncated) toast("⚠️ Файл обрезан до 2 MB (используйте HEX-редактор)");
      if (jumpLine) jumpToLine(jumpLine);
    } catch (e) { toast("Не удалось открыть: " + e.message); }
  }

  function openVirtualTab(title, content, lang) {
    const tab = {
      id: "tv_" + Date.now(),
      path: "", title, lang: lang || "plain",
      content: content || "", orig: content || "",
      encoding: "UTF-8", virtual: true, dirty: false,
    };
    state.tabs.push(tab);
    state.activeTabId = tab.id;
    setView("ide");
    renderIde();
  }

  function getActiveTab() {
    return state.tabs.find((t) => t.id === state.activeTabId) || null;
  }

  function renderIde() {
    const bar = document.getElementById("ideTabs");
    const ta = document.getElementById("ideTextarea");
    const pre = document.getElementById("ideHighlight");
    const gut = document.getElementById("ideGutter");
    const langSel = document.getElementById("ideLangSel");
    const encSel = document.getElementById("ideEncSel");
    const empty = document.getElementById("ideEmpty");
    const wrap = document.getElementById("ideEditorWrap");

    bar.innerHTML = state.tabs.map((t) =>
      `<div class="ide-tab${t.id === state.activeTabId ? " active" : ""}" data-tid="${t.id}">` +
      `<span>${t.dirty ? "● " : ""}${esc(t.title)}</span>` +
      `<button class="tab-x" data-tx="${t.id}">×</button></div>`
    ).join("") + `<button class="ide-tab-add" id="btnIdeNewTab" title="Новый файл / шаблон">＋</button>`;

    bar.querySelectorAll("[data-tid]").forEach((el) => {
      el.onclick = (e) => {
        if (e.target.closest("[data-tx]")) return;
        state.activeTabId = el.dataset.tid;
        renderIde();
      };
    });
    bar.querySelectorAll("[data-tx]").forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        const idx = state.tabs.findIndex((t) => t.id === b.dataset.tx);
        if (idx >= 0) state.tabs.splice(idx, 1);
        if (state.activeTabId === b.dataset.tx) state.activeTabId = state.tabs[Math.max(0, idx - 1)]?.id || null;
        renderIde();
      };
    });
    document.getElementById("btnIdeNewTab").onclick = openTemplatePicker;

    const tab = getActiveTab();
    if (!tab) {
      empty.style.display = "flex";
      wrap.style.display = "none";
      document.getElementById("ideStatus").textContent = "Нет открытых файлов";
      return;
    }
    empty.style.display = "none";
    wrap.style.display = "flex";
    if (!langSel.options.length) {
      langSel.innerHTML = S.LANGUAGES.map((l) => `<option value="${l}">${l}</option>`).join("");
    }
    langSel.value = tab.lang;
    encSel.value = tab.encoding || "UTF-8";
    ta.value = tab.content;
    wrap.classList.toggle("wrap-on", state.ideWrap);
    syncIdeHighlight(tab);
  }

  function syncIdeHighlight(tab) {
    if (!tab) return;
    const pre = document.getElementById("ideHighlight");
    const gut = document.getElementById("ideGutter");
    const ta = document.getElementById("ideTextarea");
    const lines = tab.content.split("\n");
    pre.innerHTML = S.highlight(tab.content, tab.lang) + "\n";
    let g = "";
    for (let i = 1; i <= lines.length; i++) g += i + "\n";
    gut.textContent = g;
    const pos = ta.selectionStart || 0;
    const before = tab.content.slice(0, pos);
    const curLn = before.split("\n").length;
    const curCol = pos - before.lastIndexOf("\n");
    document.getElementById("ideStatus").textContent =
      `${tab.path || "(виртуальный)"} · Стр ${curLn}:${curCol} · ${lines.length} стр · ${tab.content.length} симв · ${tab.lang.toUpperCase()}`;
  }

  function jumpToLine(ln) {
    const ta = document.getElementById("ideTextarea");
    const lines = ta.value.split("\n");
    const target = Math.max(1, Math.min(ln, lines.length));
    let off = 0;
    for (let i = 0; i < target - 1; i++) off += lines[i].length + 1;
    ta.focus();
    ta.setSelectionRange(off, off + (lines[target - 1] || "").length);
    ta.scrollTop = Math.max(0, (target - 5) * 20);
    document.getElementById("ideHighlight").scrollTop = ta.scrollTop;
    document.getElementById("ideGutter").scrollTop = ta.scrollTop;
  }

  async function saveActiveTab(forceAsk) {
    const tab = getActiveTab();
    if (!tab) return;
    if (tab.virtual || !tab.path || forceAsk) {
      const def = tab.path || (state.panes[state.activePane].path + "/" + (tab.title.replace(/[^a-zA-Z0-9._-]/g, "_") || "script.txt"));
      return promptText("Сохранить как (полный путь)", def, async (p) => {
        if (!p) return;
        tab.path = p; tab.title = p.split("/").pop(); tab.virtual = false;
        tab.lang = S.detectLang(tab.title);
        await saveActiveTab(false);
      });
    }
    try {
      const r = await B.call("writeFile", { path: tab.path, content: tab.content, encoding: tab.encoding, backup: state.ideBackup });
      tab.orig = tab.content; tab.dirty = false;
      renderIde();
      toast(`💾 Сохранено (${TOOLS.humanSize(r.bytes)})${r.viaRoot ? " [ROOT]" : ""}`);
      uiApi.refreshPanels();
    } catch (e) { toast("Ошибка сохранения: " + e.message); }
  }

  function openTemplatePicker() {
    const dir = state.panes[state.activePane].path;
    openModal("✨ Новый файл / шаблон проекта",
      `<div class="muted sm" style="margin-bottom:8px">Папка: <code class="mono">${esc(dir)}</code></div>` +
      `<div class="tpl-grid">${S.TEMPLATES.map((t) =>
        `<button class="tpl-card" data-tpl="${t.id}"><strong>${esc(t.label)}</strong><span class="mono sm muted">.${t.ext} · ${t.lang}</span></button>`
      ).join("")}</div>`
    );
    document.querySelectorAll("[data-tpl]").forEach((b) => {
      b.onclick = () => {
        const tpl = S.TEMPLATES.find((x) => x.id === b.dataset.tpl);
        closeModal();
        promptText("Имя нового файла", `main.${tpl.ext}`, (name) => {
          if (!name) return;
          const p = (dir === "/" ? "" : dir) + "/" + name;
          const tab = {
            id: "t_" + Date.now(), path: p, title: name, lang: tpl.lang,
            content: tpl.code, orig: "", encoding: "UTF-8", virtual: false, dirty: true,
          };
          state.tabs.push(tab);
          state.activeTabId = tab.id;
          setView("ide");
          renderIde();
          toast("✨ Шаблон создан — нажмите 💾 для записи на диск");
        });
      };
    });
  }

  async function runActiveTab() {
    const tab = getActiveTab();
    if (!tab) return;
    if (tab.lang === "html" || tab.title.endsWith(".svg")) {
      openModal(`🌐 Live Preview: ${tab.title}`,
        `<iframe id="livePreviewFrame" sandbox="allow-scripts" style="width:100%;height:62vh;border:1px solid var(--border);border-radius:10px;background:#fff"></iframe>`
      );
      document.getElementById("livePreviewFrame").srcdoc = tab.content;
      return;
    }
    if (tab.lang === "markdown") {
      const mdHtml = esc(tab.content)
        .replace(/^### (.+)$/gm, "<h3>$1</h3>").replace(/^## (.+)$/gm, "<h2>$1</h2>").replace(/^# (.+)$/gm, "<h1>$1</h1>")
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/`([^`]+)`/g, "<code>$1</code>")
        .replace(/^- (.+)$/gm, "<li>$1</li>").replace(/\n/g, "<br>");
      openModal(`📝 Preview: ${tab.title}`, `<div class="sub-box" style="line-height:1.6">${mdHtml}</div>`);
      return;
    }
    if (tab.lang === "javascript") {
      const logs = [];
      const fakeConsole = {
        log: (...a) => logs.push(a.map(fmtVal).join(" ")),
        warn: (...a) => logs.push("[WARN] " + a.map(fmtVal).join(" ")),
        error: (...a) => logs.push("[ERR] " + a.map(fmtVal).join(" ")),
        info: (...a) => logs.push(a.map(fmtVal).join(" ")),
      };
      const t0 = performance.now();
      let errStr = "";
      try {
        const fn = new Function("console", tab.content);
        const ret = fn(fakeConsole);
        if (ret !== undefined) logs.push("→ " + fmtVal(ret));
      } catch (e) { errStr = String(e.stack || e.message || e); }
      const ms = (performance.now() - t0).toFixed(1);
      openModal(`▶ JS Output (${ms} ms)`,
        `<pre class="code-box mono sm" style="max-height:55vh;overflow:auto">${esc(logs.join("\n") || "(нет вывода)")}${errStr ? `\n<span class="tok-del">${esc(errStr)}</span>` : ""}</pre>`
      );
      return;
    }
    openModal(`▶ Выполнение (${tab.lang})`, `<div class="muted">Запуск…</div>`);
    try {
      const r = await B.call("runCode", { lang: tab.lang, path: tab.path, code: tab.content, root: state.rootMode });
      setModalBody(
        `<div class="tool-meta"><span class="pill ${r.exitCode === 0 ? "ok" : "warn"}">exit ${r.exitCode}</span></div>` +
        `<pre class="code-box mono sm" style="max-height:55vh;overflow:auto">${esc(r.stdout || "")}${r.stderr ? `<span class="tok-del">${esc(r.stderr)}</span>` : ""}</pre>`
      );
    } catch (e) { setModalBody(`<div class="err-box">${esc(e.message)}</div>`); }
  }

  function fmtVal(v) {
    if (typeof v === "string") return v;
    try { return JSON.stringify(v, null, 2); } catch (_) { return String(v); }
  }

  // ==================== Built-in Root/User Terminal ====================
  function termAppend(html) {
    const out = document.getElementById("termOut");
    const div = document.createElement("div");
    div.className = "term-block";
    div.innerHTML = html;
    out.appendChild(div);
    out.scrollTop = out.scrollHeight;
  }

  async function termExec(rawCmd) {
    const cmd = String(rawCmd || "").trim();
    if (!cmd) return;
    state.termHistory.unshift(cmd);
    state.termHistIdx = -1;
    if (cmd === "clear" || cmd === "cls") {
      document.getElementById("termOut").innerHTML = "";
      return;
    }
    const promptSym = state.termRoot ? "#" : "$";
    termAppend(`<span class="term-prompt">${state.termRoot ? "root" : "user"}@pspwlk:${esc(state.termCwd)} ${promptSym}</span> ${esc(cmd)}`);

    if (cmd.startsWith("cd ")) {
      const target = cmd.slice(3).trim();
      state.termCwd = target.startsWith("/") ? target : (state.termCwd === "/" ? "/" + target : state.termCwd + "/" + target);
      document.getElementById("termCwdLabel").textContent = state.termCwd;
      return;
    }
    try {
      const r = await B.call("execShell", { cmd, cwd: state.termCwd, root: state.termRoot, timeoutMs: 25000 });
      let html = "";
      if (r.stdout) html += `<pre class="term-std">${esc(r.stdout)}</pre>`;
      if (r.stderr) html += `<pre class="term-err">${esc(r.stderr)}</pre>`;
      if (r.exitCode !== 0) html += `<span class="term-rc">[exit ${r.exitCode}]</span>`;
      if (html) termAppend(html);
    } catch (e) {
      termAppend(`<pre class="term-err">${esc(e.message)}</pre>`);
    }
  }

  // ==================== Custom Tools Hub ====================
  function renderToolsHub() {
    const el = document.getElementById("toolsGrid");
    if (!el) return;
    const curDir = state.panes[state.activePane].path;
    const cards = [
      { id: "grep", ico: "🔍", name: "Поиск & Grep", desc: "Поиск файлов и RegExp-поиск текста внутри кода", tag: "Pro" },
      { id: "diff_file", ico: "🔀", name: "Code Diff", desc: "Построчное сравнение файлов как в VS Code", tag: "LCS" },
      { id: "diff_dir", ico: "⇄", name: "Folder Diff / Sync", desc: "Сравнение и синхронизация панелей A и B", tag: "New" },
      { id: "disk", ico: "🗺", name: "Disk Treemap", desc: "Визуальная карта занятого места на диске", tag: "Нет в MT" },
      { id: "dups", ico: "👯", name: "Поиск дубликатов", desc: "Находит копии файлов по SHA-256 и чистит", tag: "Нет в MT" },
      { id: "wifi", ico: "📡", name: "Wi-Fi File Server", desc: "Обмен файлами с ПК/iPhone в браузере + PIN", tag: "Нет в MT" },
      { id: "apps", ico: "📱", name: "App Manager", desc: "APK pull, freeze/unfreeze, очистка кэша, /data", tag: "Root" },
      { id: "apk", ico: "📦", name: "APK / DEX Inspector", desc: "AXML → XML, подпись SHA-256, поиск строк DEX", tag: "MT+" },
      { id: "sqlite", ico: "🗄", name: "SQLite Studio", desc: "Таблицы и SQL-запросы (вкл. /data/data под Root)", tag: "Root" },
      { id: "hex", ico: "🔢", name: "HEX-редактор", desc: "Просмотр, magic bytes и бинарные патчи", tag: "Low-level" },
      { id: "vault", ico: "🔐", name: "AES-256 Сейф", desc: "Шифрование файлов в .pmtv (GCM + PBKDF2)", tag: "Privacy" },
      { id: "sysmon", ico: "📊", name: "System Monitor", desc: "RAM, CPU, батарея, df -h, процессы & kill -9", tag: "Root" },
      { id: "logcat", ico: "📜", name: "Live Logcat", desc: "Системные логи Android с фильтром уровней", tag: "Dev" },
      { id: "getprop", ico: "⚙", name: "getprop / props", desc: "Поиск по всем системным свойствам Android", tag: "System" },
      { id: "rename", ico: "✏", name: "RegExp Rename", desc: "Пакетное переименование выделенных файлов", tag: "Batch" },
      { id: "remount", ico: "💾", name: "Remount RW", desc: "Перемонтировать /system, /vendor или / в RW", tag: "Root" },
    ];
    el.innerHTML = cards.map((c) =>
      `<button class="hub-card" data-hub="${c.id}">` +
      `<div class="hub-top"><span class="hub-ico">${c.ico}</span><span class="hub-tag">${esc(c.tag)}</span></div>` +
      `<div class="hub-name">${esc(c.name)}</div>` +
      `<div class="hub-desc">${esc(c.desc)}</div></button>`
    ).join("");
    el.querySelectorAll("[data-hub]").forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.hub;
        const p = state.panes[state.activePane];
        const firstSel = Array.from(p.selected)[0];
        if (id === "grep") return TOOLS.openSearchGrep(uiApi, curDir, "grep");
        if (id === "diff_file") {
          const selA = Array.from(state.panes.A.selected)[0] || "";
          const selB = Array.from(state.panes.B.selected)[0] || "";
          return TOOLS.openCodeDiff(uiApi, selA, selB);
        }
        if (id === "diff_dir") return TOOLS.openFolderDiff(uiApi, state.panes.A.path, state.panes.B.path);
        if (id === "disk") return TOOLS.openDiskUsage(uiApi, curDir);
        if (id === "dups") return TOOLS.openDuplicates(uiApi, curDir);
        if (id === "wifi") return TOOLS.openWifiServer(uiApi, curDir);
        if (id === "apps") return TOOLS.openAppManager(uiApi);
        if (id === "apk") return TOOLS.openApkInspector(uiApi, firstSel || "/storage/emulated/0/Download/sample_app.apk");
        if (id === "sqlite") return TOOLS.openSqlite(uiApi, firstSel || "/data/data/com.pspwlk.mt/databases/settings.db");
        if (id === "hex") return TOOLS.openHex(uiApi, firstSel || "/storage/emulated/0/Download/sample_app.apk");
        if (id === "vault") return TOOLS.openVault(uiApi, firstSel || "/storage/emulated/0/Vault/passwords_demo.txt");
        if (id === "sysmon") return TOOLS.openSysMonitor(uiApi);
        if (id === "logcat") return TOOLS.openLogcat(uiApi);
        if (id === "getprop") return TOOLS.openGetprop(uiApi);
        if (id === "rename") {
          const selItems = p.items.filter((x) => p.selected.has(x.path));
          return TOOLS.openBatchRename(uiApi, selItems.length ? selItems : p.items.slice(0, 10));
        }
        if (id === "remount") {
          openModal("💾 Remount RW / RO (Root)",
            `<div class="chip-row" style="margin-bottom:10px">${["/", "/system", "/vendor", "/product"].map((mp) => `<button class="chip" data-rmp="${mp}">${mp}</button>`).join("")}</div>` +
            `<input id="rmPath" class="inp mono" value="/system">` +
            `<div class="btn-row" style="margin-top:10px"><button class="btn primary" id="rmRw">Mount RW (запись)</button><button class="btn ghost" id="rmRo">Mount RO (чтение)</button></div>`
          );
          document.querySelectorAll("[data-rmp]").forEach((x) => { x.onclick = () => { document.getElementById("rmPath").value = x.dataset.rmp; }; });
          document.getElementById("rmRw").onclick = async () => { const r = await B.call("remount", { mount: document.getElementById("rmPath").value, rw: true }); toast(r.out || "Done"); closeModal(); };
          document.getElementById("rmRo").onclick = async () => { const r = await B.call("remount", { mount: document.getElementById("rmPath").value, rw: false }); toast(r.out || "Done"); closeModal(); };
        }
      };
    });
  }

  // ==================== Style / Security / OTA Studio ====================
  function renderSettingsStudio() {
    const el = document.getElementById("settingsBody");
    if (!el) return;
    const tc = T.getConfig();
    const sc = SEC.getConfig();
    const oc = UPD.loadCfg();
    const cfg = window.PSPWLK_CONFIG || {};

    const themeCards = T.THEMES.map((tm) =>
      `<button class="th-card${tc.theme === tm.id ? " active" : ""}" data-set-th="${tm.id}">` +
      `<div class="th-dots">${tm.colors.map((c) => `<span style="background:${c}"></span>`).join("")}</div>` +
      `<div class="th-name">${tm.emoji} ${esc(tm.name)}</div>` +
      `<div class="th-short">${esc(tm.short)}</div>` +
      `<div class="th-perk">${tm.perkIcon} ${esc(tm.perkDesc)}</div></button>`
    ).join("");

    el.innerHTML =
      `<section class="st-sec">` +
      `<h3>🎨 Темы и вайб-эффекты</h3>` +
      `<div class="th-grid">${themeCards}</div>` +
      `<div class="sliders-grid">` +
      `<label>Интенсивность частиц <span id="vFx">${Math.round(tc.fxIntensity * 100)}%</span><input type=range id="sFx" min=0 max=1.5 step=0.1 value="${tc.fxIntensity}"></label>` +
      `<label>Плотность стекла <span id="vGl">${Math.round(tc.glassOpacity * 100)}%</span><input type=range id="sGl" min=0.45 max=0.95 step=0.05 value="${tc.glassOpacity}"></label>` +
      `<label>Размер шрифта <span id="vFs">${tc.fontSize}px</span><input type=range id="sFs" min=11 max=17 step=1 value="${tc.fontSize}"></label>` +
      `<label>Скругление углов <span id="vRd">${tc.radius}px</span><input type=range id="sRd" min=4 max=20 step=2 value="${tc.radius}"></label>` +
      `</div>` +
      `<div class="chip-row" style="margin-top:10px">` +
      `<label class="radio-chip"><input type=checkbox id="cCrt" ${tc.crtLines?"checked":""}> CRT-линии (Hacker)</label>` +
      `<label class="radio-chip"><input type=checkbox id="cGar" ${tc.garland?"checked":""}> Гирлянда (Новый год)</label>` +
      `<label class="radio-chip"><input type=checkbox id="cSnd" ${tc.soundClicks?"checked":""}> Звуки мех. клавиш</label>` +
      `<label class="radio-chip"><input type=checkbox id="cRed" ${tc.reduceMotion?"checked":""}> Откл. анимации</label>` +
      `</div></section>` +

      `<section class="st-sec">` +
      `<h3>🛡️ Приватность, скрытие и блокировка</h3>` +
      `<div class="tool-meta" style="margin-bottom:10px">` +
      `<span class="pill ${sc.enabled?"ok":"warn"}">${sc.enabled ? "🔒 Защита ВКЛ (" + (sc.mode === "calculator" ? "Калькулятор" : "PIN") + ")" : "🔓 Защита ВЫКЛ"}</span>` +
      `<span class="pill">Скрытых путей: ${sc.privatePaths.length}</span>` +
      `</div>` +
      `<div class="field-row">` +
      `<select id="secMode" class="inp sm" style="max-width:210px"><option value="calculator" ${sc.mode==="calculator"?"selected":""}>🧮 Маскировка: Калькулятор</option><option value="pin" ${sc.mode==="pin"?"selected":""}>🔐 Обычный PIN / пароль</option></select>` +
      `<input id="secPin" class="inp sm" type="password" placeholder="Новый PIN (мин. 4)">` +
      `<button class="btn primary sm" id="btnSetPin">${sc.enabled ? "Сменить PIN" : "Включить"}</button>` +
      (sc.enabled ? `<button class="btn ghost sm" id="btnLockTest">🔒 Заблокировать</button><button class="btn danger sm" id="btnOffPin">Выкл</button>` : "") +
      `</div>` +
      `<div class="muted sm" style="margin:6px 0 10px">В режиме <strong>«Калькулятор»</strong> посторонний увидит обычный работающий калькулятор. Чтобы войти в <code>pspwlkMT</code>, введите свой цифровой PIN и нажмите <code>=</code>.</div>` +
      `<div class="chip-row">` +
      `<label class="radio-chip"><input type=checkbox id="cAutoLock" ${sc.autoLockBg?"checked":""}> Автоблок при сворачивании</label>` +
      `<label class="radio-chip"><input type=checkbox id="cFlagSec" ${sc.flagSecure?"checked":""}> Блок скриншотов (FLAG_SECURE)</label>` +
      `<label class="radio-chip"><input type=checkbox id="cDot" ${sc.showHiddenDot?"checked":""}> Показывать .dot файлы</label>` +
      `<label class="radio-chip"><input type=checkbox id="cPriv" ${sc.showPrivatePaths?"checked":""}> Показывать скрытые папки</label>` +
      `</div>` +
      (sc.privatePaths.length ? `<div class="sub-box" style="margin-top:8px"><div class="sm muted">Скрытые пути:</div>${sc.privatePaths.map((p) => `<div class="dup-line"><span class="mono sm">${esc(p)}</span><button class="btn xs ghost" data-unhide="${esc(p)}">Показать</button></div>`).join("")}</div>` : "") +
      `</section>` +

      `<section class="st-sec">` +
      `<h3>⚡ Автообновления прямо внутри APK (In-App OTA)</h3>` +
      `<div class="tool-meta" style="margin-bottom:10px">` +
      `<span class="pill accent">Версия: v${esc(cfg.version)} (code ${cfg.versionCode})</span>` +
      `<span class="pill">Native APK: v${esc(window.__PSPWLK_NATIVE_VERSION__)} (${window.__PSPWLK_NATIVE_CODE__})</span>` +
      (window.__PSPWLK_OTA_ACTIVE__ ? '<span class="pill ok">OTA активен ✓</span>' : "") +
      `</div>` +
      `<div class="field-row">` +
      `<div class="field"><label>GitHub Repo</label><input id="otaRepo" class="inp mono sm" value="${esc(oc.repo)}"></div>` +
      `<div class="field"><label>Ветка</label><input id="otaBranch" class="inp mono sm" value="${esc(oc.branch)}"></div>` +
      `</div>` +
      `<div class="field" style="margin-top:8px"><label>GitHub Read-Only Token (только для приватного репо — хранится локально на телефоне)</label>` +
      `<input id="otaTok" class="inp mono sm" type="password" value="${esc(oc.token)}" placeholder="github_pat_... (необязательно для публичного репо)"></div>` +
      `<div class="chip-row" style="margin:8px 0">` +
      `<label class="radio-chip"><input type=checkbox id="cOtaAuto" ${oc.autoCheck?"checked":""}> Автопроверка при запуске</label>` +
      `<label class="radio-chip"><input type=checkbox id="cOtaRoot" ${oc.preferRootInstall?"checked":""}> Ставить APK через Root (pm install -r)</label>` +
      `</div>` +
      `<div class="btn-row">` +
      `<button class="btn ghost" id="btnOtaSave">💾 Сохранить</button>` +
      `<button class="btn primary" id="btnOtaCheck">🔄 Проверить обновления</button>` +
      (window.__PSPWLK_OTA_ACTIVE__ ? `<button class="btn danger" id="btnOtaReset">↩ Откатить OTA</button>` : "") +
      `</div>` +
      `<div id="otaStatusBox" style="margin-top:10px"></div>` +
      `</section>` +

      (!B.isNative ? `<section class="st-sec"><h3>🧪 Веб-превью</h3><button class="btn ghost" id="btnResetDemo">↻ Сбросить демо-файлы</button></section>` : "");

    // Theme events
    el.querySelectorAll("[data-set-th]").forEach((b) => {
      b.onclick = () => {
        const meta = T.setTheme(b.dataset.setTh);
        syncTopbarThemePerk();
        renderSettingsStudio();
        toast(`${meta.emoji} Тема: ${meta.name}`);
      };
    });
    const bindSlider = (id, key, labelId, fmt, rebuild) => {
      document.getElementById(id).oninput = (ev) => {
        const v = Number(ev.target.value);
        document.getElementById(labelId).textContent = fmt(v);
        T.saveConfig({ [key]: v });
        if (rebuild) T.rebuildParticles();
      };
    };
    bindSlider("sFx", "fxIntensity", "vFx", (v) => Math.round(v * 100) + "%", true);
    bindSlider("sGl", "glassOpacity", "vGl", (v) => Math.round(v * 100) + "%", false);
    bindSlider("sFs", "fontSize", "vFs", (v) => v + "px", false);
    bindSlider("sRd", "radius", "vRd", (v) => v + "px", false);
    document.getElementById("cCrt").onchange = (e) => T.saveConfig({ crtLines: e.target.checked });
    document.getElementById("cGar").onchange = (e) => T.saveConfig({ garland: e.target.checked });
    document.getElementById("cSnd").onchange = (e) => T.saveConfig({ soundClicks: e.target.checked });
    document.getElementById("cRed").onchange = (e) => { T.saveConfig({ reduceMotion: e.target.checked }); T.rebuildParticles(); };

    // Security events
    document.getElementById("btnSetPin").onclick = () => {
      try {
        SEC.setPin(document.getElementById("secPin").value, document.getElementById("secMode").value);
        toast("🔒 PIN-защита сохранена!");
        syncLockBtn();
        renderSettingsStudio();
      } catch (e) { toast(e.message); }
    };
    const blt = document.getElementById("btnLockTest");
    if (blt) blt.onclick = () => SEC.lockNow();
    const boff = document.getElementById("btnOffPin");
    if (boff) boff.onclick = () => {
      promptText("Введите текущий PIN для отключения", "", (cur) => {
        try { SEC.disablePin(cur); toast("🔓 Защита отключена"); syncLockBtn(); renderSettingsStudio(); }
        catch (e) { toast(e.message); }
      });
    };
    document.getElementById("cAutoLock").onchange = (e) => SEC.saveConfig({ autoLockBg: e.target.checked });
    document.getElementById("cFlagSec").onchange = (e) => { SEC.saveConfig({ flagSecure: e.target.checked }); toast(e.target.checked ? "🛡 Скриншоты заблокированы" : "Скриншоты разрешены"); };
    document.getElementById("cDot").onchange = (e) => { SEC.saveConfig({ showHiddenDot: e.target.checked }); renderPane("A"); renderPane("B"); };
    document.getElementById("cPriv").onchange = (e) => { SEC.saveConfig({ showPrivatePaths: e.target.checked }); renderPane("A"); renderPane("B"); };
    el.querySelectorAll("[data-unhide]").forEach((b) => {
      b.onclick = () => { SEC.togglePrivatePath(b.dataset.unhide); renderSettingsStudio(); renderPane("A"); renderPane("B"); };
    });

    // OTA events
    const saveOta = () => UPD.saveCfg({
      repo: document.getElementById("otaRepo").value,
      branch: document.getElementById("otaBranch").value,
      token: document.getElementById("otaTok").value,
      autoCheck: document.getElementById("cOtaAuto").checked,
      preferRootInstall: document.getElementById("cOtaRoot").checked,
    });
    document.getElementById("btnOtaSave").onclick = () => { saveOta(); toast("✓ Настройки OTA сохранены"); };
    document.getElementById("btnOtaCheck").onclick = () => { saveOta(); runUpdateCheck(false, document.getElementById("otaStatusBox")); };
    const bor = document.getElementById("btnOtaReset");
    if (bor) bor.onclick = async () => { await UPD.clearOtaCache(); toast("↩ Откат к встроенной версии APK…"); setTimeout(() => location.reload(), 400); };
    const brd = document.getElementById("btnResetDemo");
    if (brd) brd.onclick = () => { B.resetDemoVfs(); uiApi.refreshPanels(); toast("↻ Демо-файлы сброшены"); };
  }

  async function runUpdateCheck(silent, boxEl) {
    if (boxEl) boxEl.innerHTML = `<div class="muted">Проверка db/version.json на GitHub…</div>`;
    try {
      const res = await UPD.checkForUpdate();
      const p = res.plan;
      state.latestOtaPlan = p.hasUpdate ? p : null;
      const dot = document.getElementById("otaBadgeDot");
      if (dot) dot.style.display = p.hasUpdate ? "block" : "none";
      if (!p.hasUpdate) {
        if (boxEl) boxEl.innerHTML = `<div class="ok-box">✓ У вас актуальная версия <strong>v${esc(p.latestName || window.PSPWLK_CONFIG.version)}</strong> (code ${p.curCode}).</div>`;
        return;
      }
      const html =
        `<div class="sub-box" style="border-color:var(--accent)">` +
        `<div style="font-weight:700;font-size:14px">🚀 Доступно обновление: v${esc(p.latestName)} (code ${p.latestCode})</div>` +
        `<div class="muted sm" style="margin:6px 0">${esc(p.changelog || "Новые улучшения и исправления.")}</div>` +
        `<div class="tool-meta"><span class="pill accent">${p.canHotOta ? "⚡ Мгновенный Hot OTA (" + TOOLS.humanSize(p.otaSize) + ")" : "📦 Полный APK (" + TOOLS.humanSize(p.apkSize) + ")"}</span></div>` +
        `<div id="otaProgWrap" style="display:none;margin:8px 0"><div class="prog-track"><div id="otaProgFill" class="prog-fill" style="width:0%"></div></div><div id="otaProgLbl" class="mono sm muted" style="margin-top:4px"></div></div>` +
        `<div class="btn-row" style="margin-top:8px"><button class="btn primary" id="btnDoUpdate">${p.canHotOta ? "⚡ Обновить прямо сейчас (OTA)" : "📦 Скачать и установить внутри APK"}</button></div>` +
        `</div>`;
      if (boxEl) {
        boxEl.innerHTML = html;
      } else if (!silent) {
        openModal("🚀 Обновление pspwlkMT", html);
      } else {
        toast(`🚀 Доступна v${p.latestName} — нажмите 🔄`);
        return;
      }
      const btn = document.getElementById("btnDoUpdate");
      if (btn) btn.onclick = async () => {
        btn.disabled = true;
        const pw = document.getElementById("otaProgWrap");
        const pf = document.getElementById("otaProgFill");
        const pl = document.getElementById("otaProgLbl");
        if (pw) pw.style.display = "block";
        try {
          if (p.canHotOta) {
            await UPD.applyHotOta(p, (pct, msg) => {
              if (pf) pf.style.width = pct + "%";
              if (pl) pl.textContent = msg;
            });
          } else {
            await UPD.applyApkUpdate(p);
          }
        } catch (e) {
          btn.disabled = false;
          if (pl) pl.textContent = "Ошибка: " + e.message;
          toast("Ошибка OTA: " + e.message);
        }
      };
    } catch (e) {
      if (boxEl) boxEl.innerHTML = `<div class="err-box">${esc(e.message)}</div>`;
      else if (!silent) toast("OTA: " + e.message);
    }
  }

  // ==================== Navigation & Topbar ====================
  function setView(v) {
    state.view = v;
    ["files", "ide", "term", "tools", "settings"].forEach((k) => {
      const sec = document.getElementById("view_" + k);
      if (sec) sec.classList.toggle("active", k === v);
      const nav = document.querySelector(`[data-nav="${k}"]`);
      if (nav) nav.classList.toggle("active", k === v);
    });
    if (v === "tools") renderToolsHub();
    if (v === "settings") renderSettingsStudio();
    if (v === "ide") renderIde();
  }

  function syncTopbarThemePerk() {
    const meta = T.getThemeMeta();
    const tc = T.getConfig();
    const perkBtn = document.getElementById("btnThemePerk");
    if (perkBtn) {
      perkBtn.textContent = `${meta.perkIcon} ${meta.perkLabel}`;
      perkBtn.title = meta.perkDesc;
      const on = (meta.id === "vibe" && tc.lofiPlaying) || (meta.id === "hacker" && tc.soundClicks);
      perkBtn.classList.toggle("active", on);
    }
    const thBtn = document.getElementById("btnQuickTheme");
    if (thBtn) thBtn.textContent = meta.emoji;
  }

  function syncLockBtn() {
    const b = document.getElementById("btnLockNow");
    if (!b) return;
    const sc = SEC.getConfig();
    b.textContent = sc.enabled ? (sc.mode === "calculator" ? "🧮" : "🔒") : "🔓";
    b.title = sc.enabled ? "Мгновенно заблокировать" : "Включить PIN / Калькулятор";
  }

  function renderBookmarks() {
    const bar = document.getElementById("bmBar");
    if (!bar) return;
    bar.innerHTML = state.bookmarks.map((bm) =>
      `<button class="bm-chip" data-bm="${esc(bm.path)}">${esc(bm.label)}</button>`
    ).join("");
    bar.querySelectorAll("[data-bm]").forEach((b) => {
      b.onclick = () => navigate(state.activePane, b.dataset.bm);
    });
  }

  async function probeRoot(force) {
    const pill = document.getElementById("rootPill");
    try {
      const r = await B.call("checkRoot", { force });
      state.rootMode = Boolean(r.root);
      state.termRoot = Boolean(r.root);
      pill.textContent = r.root ? (B.isNative ? "ROOT #" : "DEMO #") : "USER";
      pill.className = "root-pill " + (r.root ? "on" : "off");
      pill.title = r.suInfo || "";
      const trBtn = document.getElementById("btnTermRoot");
      if (trBtn) trBtn.classList.toggle("active", state.termRoot);
      if (force) {
        toast(r.root ? `✓ Root получен (${r.suInfo})` : "Root недоступен (работа в User-режиме)");
        uiApi.refreshPanels();
      }
    } catch (_) {
      pill.textContent = "USER";
      pill.className = "root-pill off";
    }
  }

  function openQuickThemePopup() {
    const cur = T.getConfig().theme;
    openModal("🎨 Выберите стиль pspwlkMT",
      `<div class="th-grid">${T.THEMES.map((tm) =>
        `<button class="th-card${cur === tm.id ? " active" : ""}" data-qt="${tm.id}">` +
        `<div class="th-dots">${tm.colors.map((c) => `<span style="background:${c}"></span>`).join("")}</div>` +
        `<div class="th-name">${tm.emoji} ${esc(tm.name)}</div>` +
        `<div class="th-short">${esc(tm.short)}</div></button>`
      ).join("")}</div>`
    );
    document.querySelectorAll("[data-qt]").forEach((b) => {
      b.onclick = () => {
        const meta = T.setTheme(b.dataset.qt);
        syncTopbarThemePerk();
        closeModal();
        toast(`${meta.emoji} ${meta.name}`);
      };
    });
  }

  // ==================== Bind Everything & Boot ====================
  function boot() {
    T.init();
    SEC.init(() => {});

    // Android back button integration
    window.__pspwlkOnBack = function () {
      const ov = document.getElementById("modalOverlay");
      if (ov && ov.classList.contains("open")) { closeModal(); return true; }
      if (state.view !== "files") { setView("files"); return true; }
      const p = state.panes[state.activePane];
      if (p.selected.size > 0) { p.selected.clear(); renderPane(state.activePane); updateSelectionBar(); return true; }
      if (p.path !== "/") { goUp(state.activePane); return true; }
      return false;
    };

    // Native OTA progress listener
    window.addEventListener("pspwlk:otaProgress", (ev) => {
      const d = ev.detail || {};
      const pf = document.getElementById("otaProgFill");
      const pl = document.getElementById("otaProgLbl");
      if (pf) pf.style.width = (d.pct || 0) + "%";
      if (pl) pl.textContent = d.message || "";
      if (d.stage === "done" || d.stage === "error" || d.stage === "perm") toast(d.message);
    });

    window.addEventListener("pspwlk:resume", (ev) => {
      if (ev.detail && ev.detail.storageGranted) uiApi.refreshPanels();
    });

    // Bottom dock
    document.querySelectorAll("[data-nav]").forEach((b) => {
      b.onclick = () => { B.haptic(8); setView(b.dataset.nav); };
    });

    // Topbar
    document.getElementById("rootPill").onclick = () => probeRoot(true);
    document.getElementById("btnQuickTheme").onclick = openQuickThemePopup;
    document.getElementById("btnThemePerk").onclick = () => {
      const res = T.triggerThemePerk();
      syncTopbarThemePerk();
      if (res && res.toast) toast(res.toast);
    };
    document.getElementById("btnLockNow").onclick = () => {
      if (SEC.getConfig().enabled) SEC.lockNow();
      else setView("settings");
    };
    document.getElementById("btnOtaTop").onclick = () => {
      if (state.latestOtaPlan) runUpdateCheck(false);
      else setView("settings");
    };
    document.getElementById("modalClose").onclick = closeModal;
    document.getElementById("modalOverlay").onclick = (e) => { if (e.target.id === "modalOverlay") closeModal(); };

    // Explorer controls
    document.getElementById("tabPaneA").onclick = () => { state.activePane = "A"; syncPaneActiveStyle(); updateSelectionBar(); };
    document.getElementById("tabPaneB").onclick = () => { state.activePane = "B"; syncPaneActiveStyle(); updateSelectionBar(); };
    document.getElementById("btnSplitToggle").onclick = () => { state.splitMode = !state.splitMode; syncPaneActiveStyle(); };
    document.getElementById("btnNewItem").onclick = () => {
      const dir = state.panes[state.activePane].path;
      openModal("➕ Создать в " + dir,
        `<div class="act-grid">` +
        `<button class="act-btn" id="mkDirBtn">📁 Новая папка</button>` +
        `<button class="act-btn" id="mkFileBtn">📄 Пустой файл</button>` +
        `<button class="act-btn" id="mkTplBtn">⚡ Файл кода из шаблона</button>` +
        `<button class="act-btn" id="mkSymBtn">🔗 Симлинк (ln -s)</button>` +
        `</div>`
      );
      document.getElementById("mkDirBtn").onclick = () => promptText("Имя папки", "new_folder", async (n) => {
        if (!n) return;
        await B.call("mkdir", { path: (dir === "/" ? "" : dir) + "/" + n });
        loadPane(state.activePane);
      });
      document.getElementById("mkFileBtn").onclick = () => promptText("Имя файла", "note.txt", async (n) => {
        if (!n) return;
        const p = (dir === "/" ? "" : dir) + "/" + n;
        await B.call("mkfile", { path: p, content: "" });
        loadPane(state.activePane);
        openFileInIde(p);
      });
      document.getElementById("mkTplBtn").onclick = openTemplatePicker;
      document.getElementById("mkSymBtn").onclick = () => promptText("Цель симлинка (target)", "/system/build.prop", (tgt) => {
        if (!tgt) return;
        promptText("Имя ссылки", "link_" + tgt.split("/").pop(), async (nm) => {
          if (!nm) return;
          await B.call("symlink", { target: tgt, linkPath: (dir === "/" ? "" : dir) + "/" + nm });
          loadPane(state.activePane);
        });
      });
    };
    document.getElementById("btnSearchTop").onclick = () => TOOLS.openSearchGrep(uiApi, state.panes[state.activePane].path, "name");
    document.getElementById("sortSel").onchange = (e) => {
      state.sortBy = e.target.value;
      renderPane("A"); renderPane("B");
    };
    document.getElementById("btnSortDir").onclick = () => {
      state.sortAsc = !state.sortAsc;
      document.getElementById("btnSortDir").textContent = state.sortAsc ? "↑" : "↓";
      renderPane("A"); renderPane("B");
    };

    ["A", "B"].forEach((pid) => {
      document.getElementById("up" + pid).onclick = () => goUp(pid);
      document.getElementById("ref" + pid).onclick = () => loadPane(pid);
      document.getElementById("all" + pid).onclick = () => {
        const p = state.panes[pid];
        const vis = p.items.filter((it) => !SEC.isPathHidden(it.path));
        if (p.selected.size === vis.length) p.selected.clear();
        else vis.forEach((it) => p.selected.add(it.path));
        state.activePane = pid;
        renderPane(pid); updateSelectionBar();
      };
      document.getElementById("flt" + pid).oninput = (ev) => {
        state.panes[pid].filter = ev.target.value;
        renderPane(pid);
      };
      document.getElementById("pane" + pid).onclick = () => {
        if (state.activePane !== pid) { state.activePane = pid; syncPaneActiveStyle(); updateSelectionBar(); }
      };
    });

    // Multi-selection actions bar
    const selPaths = () => Array.from(state.panes[state.activePane].selected);
    const otherDir = () => state.panes[state.activePane === "A" ? "B" : "A"].path;
    document.getElementById("selCopy").onclick = async () => { await B.call("copy", { paths: selPaths(), dstDir: otherDir() }); toast("✓ Скопировано"); uiApi.refreshPanels(); };
    document.getElementById("selMove").onclick = async () => { await B.call("move", { paths: selPaths(), dstDir: otherDir() }); toast("✓ Перемещено"); uiApi.refreshPanels(); };
    document.getElementById("selZip").onclick = () => promptText("Имя архива", "bundle.zip", async (nm) => {
      if (!nm) return;
      const d = state.panes[state.activePane].path;
      await B.call("createZip", { paths: selPaths(), outPath: (d === "/" ? "" : d) + "/" + nm });
      toast("🗜 Архив создан"); uiApi.refreshPanels();
    });
    document.getElementById("selRen").onclick = () => {
      const p = state.panes[state.activePane];
      TOOLS.openBatchRename(uiApi, p.items.filter((x) => p.selected.has(x.path)));
    };
    document.getElementById("selDel").onclick = () => {
      const list = selPaths();
      confirmBox(`Удалить выбранные (${list.length})?`, list.slice(0, 5).join("\n"), async () => {
        await B.call("delete", { paths: list });
        toast("🗑 Удалено: " + list.length); uiApi.refreshPanels();
      });
    };
    document.getElementById("selClr").onclick = () => {
      state.panes[state.activePane].selected.clear();
      renderPane(state.activePane); updateSelectionBar();
    };

    // IDE Editor bindings
    const ta = document.getElementById("ideTextarea");
    const pre = document.getElementById("ideHighlight");
    const gut = document.getElementById("ideGutter");
    ta.addEventListener("scroll", () => {
      pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft;
      gut.scrollTop = ta.scrollTop;
    });
    ta.addEventListener("input", () => {
      const tab = getActiveTab();
      if (!tab) return;
      tab.content = ta.value;
      tab.dirty = tab.content !== tab.orig;
      syncIdeHighlight(tab);
      const tEl = document.querySelector(`.ide-tab[data-tid="${tab.id}"] span`);
      if (tEl) tEl.textContent = (tab.dirty ? "● " : "") + tab.title;
    });
    ta.addEventListener("click", () => syncIdeHighlight(getActiveTab()));
    ta.addEventListener("keyup", () => syncIdeHighlight(getActiveTab()));
    ta.addEventListener("keydown", (e) => {
      // Tab -> 2 spaces
      if (e.key === "Tab") {
        e.preventDefault();
        insertAtCursor(ta, "  ");
      }
      // Ctrl+S -> save
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveActiveTab(false);
      }
      // Auto-indent on Enter
      if (e.key === "Enter") {
        const pos = ta.selectionStart;
        const lineStart = ta.value.lastIndexOf("\n", pos - 1) + 1;
        const curLine = ta.value.slice(lineStart, pos);
        const indent = (curLine.match(/^[ \t]*/) || [""])[0];
        const extra = /[{:(\[]\s*$/.test(curLine) ? "  " : "";
        if (indent || extra) {
          e.preventDefault();
          insertAtCursor(ta, "\n" + indent + extra);
        }
      }
      // Auto-close brackets/quotes
      const pairs = { "{": "}", "[": "]", "(": ")", '"': '"', "'": "'" };
      if (pairs[e.key] && ta.selectionStart === ta.selectionEnd) {
        const next = ta.value[ta.selectionStart] || "";
        if (!/\w/.test(next)) {
          e.preventDefault();
          const s = ta.selectionStart;
          ta.value = ta.value.slice(0, s) + e.key + pairs[e.key] + ta.value.slice(s);
          ta.setSelectionRange(s + 1, s + 1);
          ta.dispatchEvent(new Event("input"));
        }
      }
    });

    // Programmer quick-symbol strip
    const symBar = document.getElementById("ideSymBar");
    ["TAB", "{", "}", "[", "]", "(", ")", "<", ">", "=", "=>", ";", ":", '"', "'", "$", "/", "\\", "|", "&", "!", "_", "#"].forEach((sym) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "sym-btn"; b.textContent = sym;
      b.onclick = () => insertAtCursor(ta, sym === "TAB" ? "  " : sym);
      symBar.appendChild(b);
    });

    document.getElementById("ideLangSel").onchange = (e) => {
      const tab = getActiveTab(); if (!tab) return;
      tab.lang = e.target.value; syncIdeHighlight(tab);
    };
    document.getElementById("ideEncSel").onchange = async (e) => {
      const tab = getActiveTab(); if (!tab) return;
      tab.encoding = e.target.value;
      if (tab.path && !tab.virtual && !tab.dirty) {
        const r = await B.call("readFile", { path: tab.path, encoding: tab.encoding });
        tab.content = tab.orig = r.content || "";
        renderIde();
      }
    };
    document.getElementById("btnIdeSave").onclick = () => saveActiveTab(false);
    document.getElementById("btnIdeRun").onclick = runActiveTab;
    document.getElementById("btnIdeFmt").onclick = () => {
      const tab = getActiveTab(); if (!tab) return;
      try {
        tab.content = S.formatCode(tab.content, tab.lang);
        tab.dirty = tab.content !== tab.orig;
        renderIde();
        toast("✨ Код отформатирован");
      } catch (e) { toast("Ошибка форматирования: " + e.message); }
    };
    document.getElementById("btnIdeWrap").onclick = () => {
      state.ideWrap = !state.ideWrap;
      document.getElementById("ideEditorWrap").classList.toggle("wrap-on", state.ideWrap);
      document.getElementById("btnIdeWrap").classList.toggle("active", state.ideWrap);
    };
    document.getElementById("btnIdeFind").onclick = () => {
      const fbar = document.getElementById("ideFindBar");
      fbar.style.display = fbar.style.display === "flex" ? "none" : "flex";
      if (fbar.style.display === "flex") document.getElementById("ideFindInp").focus();
    };
    document.getElementById("btnIdeReplaceAll").onclick = () => {
      const tab = getActiveTab(); if (!tab) return;
      const q = document.getElementById("ideFindInp").value;
      const rep = document.getElementById("ideRepInp").value;
      const useRe = document.getElementById("ideFindRe").checked;
      if (!q) return;
      try {
        const re = useRe ? new RegExp(q, "g") : new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g");
        const hits = (tab.content.match(re) || []).length;
        tab.content = tab.content.replace(re, rep);
        tab.dirty = tab.content !== tab.orig;
        renderIde();
        toast(`Заменено совпадений: ${hits}`);
      } catch (e) { toast("RegExp error: " + e.message); }
    };
    document.getElementById("btnIdeGoto").onclick = () => promptText("Перейти к строке #", "1", (v) => jumpToLine(Number(v) || 1));
    document.getElementById("btnIdeDiff").onclick = () => {
      const tab = getActiveTab(); if (!tab) return;
      const diff = TOOLS.computeDiff(tab.orig, tab.content);
      const html = diff.filter((d) => d.type !== "eq").length
        ? diff.map((d) => `<div class="diff-ln ${d.type}"><span class="dl-n">${d.aLine}</span><span class="dl-n">${d.bLine}</span><span class="dl-s">${d.type==="add"?"+":d.type==="del"?"−":" "}</span><span class="dl-t">${esc(d.text)}</span></div>`).join("")
        : '<div class="ok-box">✓ Нет несохранённых изменений</div>';
      openModal(`🔀 Изменения: ${tab.title}`, `<div class="diff-box">${html}</div>`);
    };
    document.getElementById("btnIdeEmptyNew").onclick = openTemplatePicker;

    // Terminal bindings
    const tInp = document.getElementById("termInput");
    document.getElementById("btnTermRun").onclick = () => { termExec(tInp.value); tInp.value = ""; };
    tInp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { termExec(tInp.value); tInp.value = ""; }
      else if (e.key === "ArrowUp" && state.termHistory.length) {
        e.preventDefault();
        state.termHistIdx = Math.min(state.termHistory.length - 1, state.termHistIdx + 1);
        tInp.value = state.termHistory[state.termHistIdx];
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        state.termHistIdx = Math.max(-1, state.termHistIdx - 1);
        tInp.value = state.termHistIdx >= 0 ? state.termHistory[state.termHistIdx] : "";
      }
    });
    document.getElementById("btnTermRoot").onclick = () => {
      state.termRoot = !state.termRoot;
      document.getElementById("btnTermRoot").classList.toggle("active", state.termRoot);
      toast(state.termRoot ? "Режим терминала: ROOT (#)" : "Режим терминала: USER ($)");
    };
    document.getElementById("btnTermClear").onclick = () => { document.getElementById("termOut").innerHTML = ""; };
    document.querySelectorAll("[data-tcmd]").forEach((b) => { b.onclick = () => termExec(b.dataset.tcmd); });
    termAppend(`<span class="muted">pspwlkMT Shell v${esc(window.PSPWLK_CONFIG.version)} · введите команду или нажмите быстрый чип выше.</span>`);

    // Initial render
    const sd = state.env.sdcard || "/storage/emulated/0";
    if (B.isNative) {
      state.panes.A.path = sd;
      state.panes.B.path = "/";
      state.termCwd = sd;
    }
    syncTopbarThemePerk();
    syncLockBtn();
    renderBookmarks();
    syncPaneActiveStyle();
    probeRoot(false).then(() => { loadPane("A"); loadPane("B"); });

    // Responsive split fallback
    window.addEventListener("resize", () => {
      if (window.innerWidth >= 900 && !state.splitMode) { state.splitMode = true; syncPaneActiveStyle(); }
    });

    // Prompt first-run PIN setup (optional — user can skip or pick Calculator decoy!)
    if (!SEC.isLocked()) {
      SEC.showFirstRunPinPrompt((mode) => {
        syncLockBtn();
        if (mode) toast(mode === "calculator" ? "🧮 Маскировка «Калькулятор» включена!" : "🔐 PIN-защита включена!");
      });
    }

    // Silent OTA check on startup
    if (UPD.loadCfg().autoCheck) {
      setTimeout(() => runUpdateCheck(true), 2400);
    }

    if (typeof window.__PSPWLK_MARK_BOOT_OK__ === "function") {
      window.__PSPWLK_MARK_BOOT_OK__();
    }
  }

  function insertAtCursor(ta, text) {
    const s = ta.selectionStart, e = ta.selectionEnd;
    ta.value = ta.value.slice(0, s) + text + ta.value.slice(e);
    ta.setSelectionRange(s + text.length, s + text.length);
    ta.focus();
    ta.dispatchEvent(new Event("input"));
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
