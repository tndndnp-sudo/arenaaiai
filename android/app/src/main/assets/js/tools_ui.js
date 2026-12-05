/**
 * pspwlkMT — Power Tools UI Modules:
 *  Hex Editor · LCS Code Diff · Folder Sync/Diff · SQLite Viewer · APK/AXML/DEX Inspector ·
 *  ZIP Explorer · Disk Usage Map · Duplicate Finder · Wi-Fi File Server · App Manager ·
 *  System Monitor · Live Logcat · getprop · Multi-Hash · Grep · RegExp Rename ·
 *  Chmod/Chown/SELinux · AES-256-GCM Vault
 */
(function (root) {
  "use strict";

  const B = () => root.PspwlkBridge;
  const ic = (name, sz = 13) => (root.PspwlkIcons ? root.PspwlkIcons.svg(name, sz) : "");
  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  function humanSize(b) {
    const n = Number(b) || 0;
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + " GB";
    if (n >= 1048576) return (n / 1048576).toFixed(2) + " MB";
    if (n >= 1024) return (n / 1024).toFixed(1) + " KB";
    return n + " B";
  }

  function detectMagic(hex) {
    const h = (hex || "").toLowerCase();
    if (h.startsWith("504b0304")) return "ZIP / APK / JAR";
    if (h.startsWith("6465780a")) return "Android DEX bytecode";
    if (h.startsWith("7f454c46")) return "ELF native binary (.so)";
    if (h.startsWith("53514c6974652066")) return "SQLite 3 database";
    if (h.startsWith("03000800")) return "Android Binary XML (AXML)";
    if (h.startsWith("02000c00")) return "Android Resource Table (ARSC)";
    if (h.startsWith("89504e47")) return "PNG image";
    if (h.startsWith("ffd8ff")) return "JPEG image";
    if (h.startsWith("25504446")) return "PDF document";
    if (h.startsWith("1f8b")) return "GZIP archive";
    if (h.startsWith("504d545631")) return "pspwlkMT AES-256-GCM Vault";
    return "Raw / Text";
  }

  /** Line-level LCS diff returning [{type:'eq'|'add'|'del', aLine, bLine, text}] */
  function computeDiff(aText, bText) {
    const a = String(aText || "").split("\n");
    const b = String(bText || "").split("\n");
    const m = Math.min(a.length, 600), n = Math.min(b.length, 600);
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const out = [];
    let i = 0, j = 0;
    while (i < m && j < n) {
      if (a[i] === b[j]) { out.push({ type: "eq", aLine: i + 1, bLine: j + 1, text: a[i] }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ type: "del", aLine: i + 1, bLine: "", text: a[i] }); i++; }
      else { out.push({ type: "add", aLine: "", bLine: j + 1, text: b[j] }); j++; }
    }
    while (i < m) { out.push({ type: "del", aLine: i + 1, bLine: "", text: a[i] }); i++; }
    while (j < n) { out.push({ type: "add", aLine: "", bLine: j + 1, text: b[j] }); j++; }
    return out;
  }

  // ==================== 1. HEX EDITOR ====================
  async function openHex(ui, filePath) {
    let offset = 0;
    const pageLen = 256;
    const render = async () => {
      ui.openModal(`HEX: ${filePath.split("/").pop()}`, `<div class="muted">Чтение байтов…</div>`);
      try {
        const r = await B().call("readHex", { path: filePath, offset, length: pageLen });
        const hex = r.hex || "";
        const bytes = [];
        for (let i = 0; i < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
        const magic = offset === 0 ? detectMagic(hex) : "";
        let rowsHtml = "";
        for (let row = 0; row < bytes.length; row += 16) {
          const addr = (offset + row).toString(16).padStart(8, "0");
          const slice = bytes.slice(row, row + 16);
          const hexCells = slice.map((b) => b.toString(16).padStart(2, "0")).join(" ").padEnd(47, " ");
          const ascii = slice.map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : ".")).join("");
          rowsHtml += `<div class="hex-row"><span class="hex-addr">${addr}</span><span class="hex-bytes">${esc(hexCells)}</span><span class="hex-asc">${esc(ascii)}</span></div>`;
        }
        const total = r.totalSize || bytes.length;
        ui.setModalBody(
          `<div class="tool-meta">` +
          `<span class="pill">Размер: ${humanSize(total)} (${total} B)</span>` +
          `<span class="pill">Offset: 0x${offset.toString(16).toUpperCase()}</span>` +
          (magic ? `<span class="pill accent">Magic: ${esc(magic)}</span>` : "") +
          `</div>` +
          `<div class="hex-view">${rowsHtml || '<div class="muted">(пусто)</div>'}</div>` +
          `<div class="btn-row" style="margin-top:8px">` +
          `<button class="btn ghost" id="hxPrev" ${offset <= 0 ? "disabled" : ""}>◀ Назад</button>` +
          `<input id="hxJump" class="inp sm" style="max-width:120px" placeholder="0x0" value="0x${offset.toString(16)}">` +
          `<button class="btn ghost" id="hxGo">Перейти</button>` +
          `<button class="btn ghost" id="hxNext" ${offset + pageLen >= total ? "disabled" : ""}>Вперёд ▶</button>` +
          `</div>` +
          `<details class="sub-box" style="margin-top:10px"><summary>${ic("edit", 12)} Записать HEX-патч по текущему offset (0x${offset.toString(16)})</summary>` +
          `<textarea id="hxPatch" class="inp mono" rows="3" style="margin-top:8px" placeholder="Пример: 50 4B 03 04">${esc(hex.replace(/(..)/g, "$1 ").trim())}</textarea>` +
          `<button class="btn primary" id="hxSave" style="margin-top:6px">${ic("save", 13)} Записать байты</button></details>`
        );
        document.getElementById("hxPrev").onclick = () => { offset = Math.max(0, offset - pageLen); render(); };
        document.getElementById("hxNext").onclick = () => { offset += pageLen; render(); };
        document.getElementById("hxGo").onclick = () => {
          const v = document.getElementById("hxJump").value.trim();
          offset = Math.max(0, v.startsWith("0x") ? parseInt(v, 16) : parseInt(v, 10) || 0);
          render();
        };
        document.getElementById("hxSave").onclick = async () => {
          try {
            const p = document.getElementById("hxPatch").value;
            const wr = await B().call("writeHex", { path: filePath, offset, hex: p });
            ui.toast(`Записано ${wr.written} байт`);
            render();
          } catch (e) { ui.toast("Ошибка: " + e.message); }
        };
      } catch (e) { ui.setModalBody(`<div class="err-box">${esc(e.message)}</div>`); }
    };
    render();
  }

  // ==================== 2. APK / AXML / DEX INSPECTOR ====================
  async function openApkInspector(ui, apkPath) {
    let dexSearch = "";
    const render = async () => {
      ui.openModal(`APK Inspector: ${apkPath.split("/").pop()}`, `<div class="muted">Анализ AndroidManifest, DEX и подписи…</div>`);
      try {
        const r = await B().call("inspectApk", { path: apkPath, dexSearch });
        const perms = (r.permissions || []).map((p) => {
          const dang = /STORAGE|INSTALL|ROOT|CAMERA|MICROPHONE|LOCATION|SMS|CONTACTS|ALL_PACKAGES/.test(p);
          return `<span class="pill ${dang ? "warn" : ""}">${esc(p.replace("android.permission.", ""))}</span>`;
        }).join(" ");
        const certs = (r.certs || []).map((c) =>
          `<div class="sub-box mono sm">` +
          `<div><strong>Subject:</strong> ${esc(c.subject || "—")}</div>` +
          `<div><strong>Algo:</strong> ${esc(c.algo || "—")}</div>` +
          `<div><strong>SHA-256:</strong> ${esc(c.sha256)}</div>` +
          `<div><strong>SHA-1:</strong> ${esc(c.sha1)}</div>` +
          `</div>`
        ).join("") || '<div class="muted">Подпись не обнаружена</div>';
        const dexRows = (r.dex || []).map((d) =>
          `<tr><td>${esc(d.name)}</td><td>v${esc(d.version)}</td><td>${humanSize(d.size)}</td><td>${d.classes}</td><td>${d.methods}</td><td>${d.strings}</td></tr>`
        ).join("");
        const hitsHtml = (r.dexHits || []).length
          ? `<div class="code-box mono sm" style="max-height:180px;overflow:auto">${r.dexHits.map((h) => `<div>${esc(h)}</div>`).join("")}</div>`
          : (dexSearch ? `<div class="muted">Строк с «${esc(dexSearch)}» не найдено</div>` : "");

        ui.setModalBody(
          `<div class="kv-grid">` +
          `<div><span>Имя</span><strong>${esc(r.label || "—")}</strong></div>` +
          `<div><span>Пакет</span><strong class="mono">${esc(r.packageName || "—")}</strong></div>` +
          `<div><span>Версия</span><strong>${esc(r.versionName)} (${r.versionCode ?? "?"})</strong></div>` +
          `<div><span>SDK</span><strong>min ${r.minSdk ?? "?"} · target ${r.targetSdk ?? "?"}</strong></div>` +
          `<div><span>Размер</span><strong>${humanSize(r.size)} (${r.totalEntries} файлов)</strong></div>` +
          `<div><span>Debuggable</span><strong>${r.debuggable ? "true" : "false"}</strong></div>` +
          `</div>` +
          `<div class="btn-row" style="margin:10px 0">` +
          `<button class="btn primary" id="apkBrowseZip">${ic("archive", 13)} Открыть как ZIP</button>` +
          `<button class="btn ghost" id="apkEditManifest">${ic("file-code", 13)} Манифест в IDE</button>` +
          `</div>` +
          `<h4 class="sec-h">DEX байткод & поиск строк</h4>` +
          `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Файл</th><th>Ver</th><th>Размер</th><th>Classes</th><th>Methods</th><th>Strings</th></tr></thead><tbody>${dexRows || "<tr><td colspan=6>Нет DEX</td></tr>"}</tbody></table></div>` +
          `<div class="field-row" style="margin:8px 0"><input id="dexSearchInp" class="inp" placeholder="Поиск строки в classes.dex…" value="${esc(dexSearch)}"><button class="btn ghost" id="dexSearchBtn">${ic("search", 13)} Найти</button></div>` +
          hitsHtml +
          `<h4 class="sec-h">Сертификат подписи</h4>${certs}` +
          `<h4 class="sec-h">Разрешения (${(r.permissions || []).length})</h4><div class="pill-wrap">${perms || '<span class="muted">Нет</span>'}</div>` +
          ((r.nativeLibs || []).length ? `<h4 class="sec-h">Native .so (${r.nativeLibs.length})</h4><div class="code-box mono sm">${r.nativeLibs.map(esc).join("<br>")}</div>` : "") +
          `<details class="sub-box" style="margin-top:10px"><summary>${ic("log", 12)} AndroidManifest.xml (AXML → XML)</summary>` +
          `<pre class="code-box mono sm" style="max-height:260px;overflow:auto">${root.PspwlkSyntax.highlight(r.manifestXml || "", "xml")}</pre></details>`
        );
        document.getElementById("apkBrowseZip").onclick = () => openZip(ui, apkPath);
        document.getElementById("apkEditManifest").onclick = () => {
          ui.closeModal();
          ui.openVirtualTab(apkPath.split("/").pop() + " :: AndroidManifest.xml", r.manifestXml || "", "xml");
        };
        document.getElementById("dexSearchBtn").onclick = () => {
          dexSearch = document.getElementById("dexSearchInp").value.trim();
          render();
        };
      } catch (e) { ui.setModalBody(`<div class="err-box">${esc(e.message)}</div>`); }
    };
    render();
  }

  // ==================== 3. ZIP / ARCHIVE EXPLORER ====================
  async function openZip(ui, zipPath) {
    ui.openModal(`Архив: ${zipPath.split("/").pop()}`, `<div class="muted">Чтение оглавления…</div>`);
    try {
      const r = await B().call("listZip", { path: zipPath });
      const rows = (r.entries || []).map((e) =>
        `<tr class="zip-row" data-entry="${esc(e.name)}" data-dir="${e.dir ? "1" : "0"}">` +
        `<td>${ic(e.dir ? "folder" : "file", 13)} <span class="mono sm">${esc(e.name)}</span></td>` +
        `<td class="mono sm r">${e.dir ? "DIR" : humanSize(e.size)}</td>` +
        `<td class="mono sm r muted">${esc(e.method)}</td></tr>`
      ).join("");
      ui.setModalBody(
        `<div class="tool-meta"><span class="pill">${r.totalEntries} записей</span><span class="pill">Архив: ${humanSize(r.archiveSize)}</span><span class="pill">Распакованный: ${humanSize(r.totalUncompressed)}</span></div>` +
        `<div class="field-row" style="margin:8px 0"><input id="zipFlt" class="inp" placeholder="Фильтр файлов в архиве..."><button class="btn primary" id="zipExtractBtn">${ic("upload", 13)} Распаковать сюда</button></div>` +
        `<div class="tbl-wrap" style="max-height:52vh"><table class="tbl" id="zipTbl"><thead><tr><th>Путь</th><th class="r">Размер</th><th class="r">Метод</th></tr></thead><tbody>${rows}</tbody></table></div>`
      );
      document.getElementById("zipFlt").oninput = (ev) => {
        const q = ev.target.value.toLowerCase();
        document.querySelectorAll("#zipTbl tbody tr").forEach((tr) => {
          tr.style.display = tr.dataset.entry.toLowerCase().includes(q) ? "" : "none";
        });
      };
      document.getElementById("zipExtractBtn").onclick = async () => {
        const dest = zipPath.replace(/\.(zip|apk|jar)$/i, "") + "_extracted";
        try {
          const ex = await B().call("extractZip", { path: zipPath, dest });
          ui.toast(`Распаковано ${ex.files} файлов в ${dest}`);
          ui.refreshPanels();
        } catch (e) { ui.toast("Ошибка: " + e.message); }
      };
      document.querySelectorAll(".zip-row").forEach((tr) => {
        if (tr.dataset.dir === "1") return;
        tr.onclick = async () => {
          const entry = tr.dataset.entry;
          try {
            const er = await B().call("readZipEntry", { path: zipPath, entry, decodeAxml: true });
            ui.closeModal();
            ui.openVirtualTab(`${zipPath.split("/").pop()} :: ${entry}`, er.text || "", er.decodedAxml ? "xml" : root.PspwlkSyntax.detectLang(entry));
          } catch (e) { ui.toast("Ошибка: " + e.message); }
        };
      });
    } catch (e) { ui.setModalBody(`<div class="err-box">${esc(e.message)}</div>`); }
  }

  // ==================== 4. SQLITE VIEWER & SQL EDITOR ====================
  async function openSqlite(ui, dbPath) {
    ui.openModal(`SQLite: ${dbPath.split("/").pop()}`, `<div class="muted">Открытие базы данных…</div>`);
    try {
      const r = await B().call("sqlTables", { path: dbPath });
      const chips = (r.tables || []).map((t) =>
        `<button class="chip" data-sql-tbl="${esc(t.name)}">${esc(t.name)} <span class="muted">(${t.rows})</span></button>`
      ).join("");
      const firstTbl = r.tables && r.tables[0] ? r.tables[0].name : "";
      ui.setModalBody(
        `<div class="tool-meta"><span class="pill">${humanSize(r.size)}</span><span class="pill">${(r.tables || []).length} таблиц</span>${r.viaRoot ? '<span class="pill accent">ROOT</span>' : ""}</div>` +
        `<div class="chip-row" style="margin:8px 0">${chips || '<span class="muted">Таблиц нет</span>'}</div>` +
        `<textarea id="sqlInput" class="inp mono" rows="3">${firstTbl ? `SELECT * FROM "${firstTbl}" LIMIT 100;` : "SELECT name, type FROM sqlite_master;"}</textarea>` +
        `<div class="btn-row" style="margin:8px 0"><button class="btn primary" id="sqlRunBtn">${ic("play", 12)} Выполнить SQL</button></div>` +
        `<div id="sqlOut" class="tbl-wrap" style="max-height:42vh"></div>`
      );
      const run = async (sql) => {
        const out = document.getElementById("sqlOut");
        out.innerHTML = '<div class="muted">Выполнение…</div>';
        try {
          const qr = await B().call("sqlQuery", { path: dbPath, sql, limit: 250 });
          if (!qr.readOnly) {
            out.innerHTML = `<div class="ok-box">Выполнено. Изменено строк: ${qr.changes ?? 0}</div>`;
            return;
          }
          const th = (qr.columns || []).map((c) => `<th>${esc(c)}</th>`).join("");
          const tb = (qr.rows || []).map((row) =>
            `<tr>${row.map((v) => `<td class="mono sm">${v === null ? '<span class="muted">NULL</span>' : esc(String(v))}</td>`).join("")}</tr>`
          ).join("");
          out.innerHTML = `<table class="tbl"><thead><tr>${th}</tr></thead><tbody>${tb || `<tr><td colspan="${Math.max(1, (qr.columns || []).length)}" class="muted">0 строк</td></tr>`}</tbody></table>`;
        } catch (e) { out.innerHTML = `<div class="err-box">${esc(e.message)}</div>`; }
      };
      document.getElementById("sqlRunBtn").onclick = () => run(document.getElementById("sqlInput").value);
      document.querySelectorAll("[data-sql-tbl]").forEach((b) => {
        b.onclick = () => {
          const q = `SELECT * FROM "${b.dataset.sqlTbl}" LIMIT 100;`;
          document.getElementById("sqlInput").value = q;
          run(q);
        };
      });
      if (firstTbl) run(`SELECT * FROM "${firstTbl}" LIMIT 100;`);
    } catch (e) { ui.setModalBody(`<div class="err-box">${esc(e.message)}</div>`); }
  }

  // ==================== 5. CODE DIFF & FOLDER DIFF ====================
  async function openCodeDiff(ui, pathA, pathB) {
    ui.openModal("Code Diff",
      `<div class="field-row"><input id="dfA" class="inp mono sm" value="${esc(pathA || "/storage/emulated/0/Projects/config_v1.json")}" placeholder="Файл A"></div>` +
      `<div class="field-row" style="margin-top:6px"><input id="dfB" class="inp mono sm" value="${esc(pathB || "/storage/emulated/0/Projects/config_v2.json")}" placeholder="Файл B"></div>` +
      `<div class="btn-row" style="margin:8px 0"><button class="btn primary" id="dfGo">Сравнить</button></div>` +
      `<div id="dfOut"></div>`
    );
    const go = async () => {
      const a = document.getElementById("dfA").value.trim();
      const b = document.getElementById("dfB").value.trim();
      const out = document.getElementById("dfOut");
      out.innerHTML = '<div class="muted">Сравнение…</div>';
      try {
        const [ra, rb] = await Promise.all([B().call("readFile", { path: a }), B().call("readFile", { path: b })]);
        const diff = computeDiff(ra.content, rb.content);
        let adds = 0, dels = 0;
        const rows = diff.map((d) => {
          if (d.type === "add") adds++;
          if (d.type === "del") dels++;
          const sign = d.type === "add" ? "+" : (d.type === "del" ? "−" : " ");
          return `<div class="diff-ln ${d.type}"><span class="dl-n">${d.aLine}</span><span class="dl-n">${d.bLine}</span><span class="dl-s">${sign}</span><span class="dl-t">${esc(d.text)}</span></div>`;
        }).join("");
        out.innerHTML =
          `<div class="tool-meta"><span class="pill ok">+${adds} добавлено</span><span class="pill warn">−${dels} удалено</span><span class="pill">${diff.length} строк</span></div>` +
          `<div class="diff-box">${rows}</div>`;
      } catch (e) { out.innerHTML = `<div class="err-box">${esc(e.message)}</div>`; }
    };
    document.getElementById("dfGo").onclick = go;
    if (pathA && pathB) go();
  }

  async function openFolderDiff(ui, dirA, dirB) {
    ui.openModal("⇄ Сравнение папок (A vs B)", `<div class="muted">Сканирование ${esc(dirA)} и ${esc(dirB)}…</div>`);
    try {
      const [ra, rb] = await Promise.all([B().call("listDir", { path: dirA }), B().call("listDir", { path: dirB })]);
      const mapA = new Map((ra.items || []).map((x) => [x.name, x]));
      const mapB = new Map((rb.items || []).map((x) => [x.name, x]));
      const allNames = Array.from(new Set([...mapA.keys(), ...mapB.keys()])).sort();
      const onlyA = [], onlyB = [], diff = [], same = [];
      for (const n of allNames) {
        const a = mapA.get(n), b = mapB.get(n);
        if (a && !b) onlyA.push(a);
        else if (!a && b) onlyB.push(b);
        else if (a.dir !== b.dir || (!a.dir && a.size !== b.size)) diff.push({ name: n, a, b });
        else same.push(n);
      }
      const rows = [
        ...onlyA.map((x) => `<tr class="tok-add"><td>Только в A</td><td class="mono sm">${esc(x.name)}</td><td class="r">${x.dir ? "DIR" : humanSize(x.size)}</td><td><button class="btn xs ghost" data-sync="ab" data-p="${esc(x.path)}">A → B</button></td></tr>`),
        ...onlyB.map((x) => `<tr class="tok-fn"><td>Только в B</td><td class="mono sm">${esc(x.name)}</td><td class="r">${x.dir ? "DIR" : humanSize(x.size)}</td><td><button class="btn xs ghost" data-sync="ba" data-p="${esc(x.path)}">B → A</button></td></tr>`),
        ...diff.map((d) => `<tr class="tok-num"><td>Отличаются</td><td class="mono sm">${esc(d.name)}</td><td class="r">${humanSize(d.a.size)} / ${humanSize(d.b.size)}</td><td><button class="btn xs ghost" data-cmp-a="${esc(d.a.path)}" data-cmp-b="${esc(d.b.path)}">Diff</button></td></tr>`),
      ].join("");
      ui.setModalBody(
        `<div class="tool-meta"><span class="pill">A: ${esc(dirA)}</span><span class="pill">B: ${esc(dirB)}</span><span class="pill ok">Только A: ${onlyA.length}</span><span class="pill accent">Только B: ${onlyB.length}</span><span class="pill warn">Разные: ${diff.length}</span><span class="pill">Одинаковые: ${same.length}</span></div>` +
        `<div class="tbl-wrap" style="max-height:50vh;margin-top:8px"><table class="tbl"><thead><tr><th>Статус</th><th>Имя</th><th class="r">Размер</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan=4 class="muted">Папки идентичны!</td></tr>'}</tbody></table></div>`
      );
      document.querySelectorAll("[data-sync]").forEach((btn) => {
        btn.onclick = async () => {
          const dst = btn.dataset.sync === "ab" ? dirB : dirA;
          await B().call("copy", { paths: [btn.dataset.p], dstDir: dst });
          ui.toast("Скопировано");
          ui.refreshPanels();
          openFolderDiff(ui, dirA, dirB);
        };
      });
      document.querySelectorAll("[data-cmp-a]").forEach((btn) => {
        btn.onclick = () => openCodeDiff(ui, btn.dataset.cmpA, btn.dataset.cmpB);
      });
    } catch (e) { ui.setModalBody(`<div class="err-box">${esc(e.message)}</div>`); }
  }

  // ==================== 6. DISK USAGE MAP (NOT IN MT!) ====================
  async function openDiskUsage(ui, dirPath) {
    ui.openModal(`Анализ диска: ${dirPath}`, `<div class="muted">Подсчёт размеров папок…</div>`);
    try {
      const r = await B().call("diskUsage", { path: dirPath });
      const total = Math.max(1, r.total || 1);
      const shades = [0.18, 0.14, 0.11, 0.09, 0.075, 0.06, 0.05, 0.04];
      const fsUsed = Math.max(0, (r.fsTotal || 0) - (r.fsFree || 0));
      const fsPct = r.fsTotal ? ((fsUsed * 100) / r.fsTotal).toFixed(1) : 0;
      const treemap = (r.items || []).slice(0, 8).map((it, i) => {
        const pct = Math.max(4, (it.size * 100) / total);
        const a = shades[i % shades.length];
        return `<div class="tm-cell" style="flex:${pct};background:rgba(255,255,255,${a});border-color:rgba(255,255,255,${(a + 0.1).toFixed(2)})" data-du-dir="${it.dir ? esc(it.path) : ""}" title="${esc(it.name)} — ${humanSize(it.size)}"><span>${esc(it.name)}</span><small>${humanSize(it.size)}</small></div>`;
      }).join("");
      const bars = (r.items || []).map((it, i) => {
        const pct = ((it.size * 100) / total).toFixed(1);
        const barOp = Math.max(0.28, 0.88 - i * 0.07).toFixed(2);
        return `<div class="du-row" data-du-dir="${it.dir ? esc(it.path) : ""}">` +
          `<div class="du-head"><span class="hit-title">${ic(it.dir ? "folder" : "file", 13)} <strong>${esc(it.name)}</strong> ${it.files ? `<small class="muted">(${it.files})</small>` : ""}</span><span class="mono sm">${humanSize(it.size)} (${pct}%)</span></div>` +
          `<div class="prog-track"><div class="prog-fill" style="width:${pct}%;opacity:${barOp}"></div></div></div>`;
      }).join("");
      ui.setModalBody(
        `<div class="tool-meta"><span class="pill accent">Раздел: ${humanSize(fsUsed)} / ${humanSize(r.fsTotal)} (${fsPct}%)</span><span class="pill">В папке: ${humanSize(r.total)}</span>${r.partial ? '<span class="pill warn">Лимит 18k файлов</span>' : ""}</div>` +
        `<div class="treemap">${treemap}</div>` +
        `<div style="max-height:42vh;overflow:auto;margin-top:8px">${bars || '<div class="muted">Пусто</div>'}</div>`
      );
      document.querySelectorAll("[data-du-dir]").forEach((el) => {
        if (!el.dataset.duDir) return;
        el.style.cursor = "pointer";
        el.onclick = () => openDiskUsage(ui, el.dataset.duDir);
      });
    } catch (e) { ui.setModalBody(`<div class="err-box">${esc(e.message)}</div>`); }
  }

  // ==================== 7. DUPLICATE FINDER (NOT IN MT!) ====================
  async function openDuplicates(ui, dirPath) {
    ui.openModal(`Поиск дубликатов: ${dirPath}`, `<div class="muted">Сравнение файлов по размеру и SHA-256…</div>`);
    try {
      const r = await B().call("findDuplicates", { path: dirPath, minBytes: 32 });
      const cards = (r.groups || []).map((g) =>
        `<div class="sub-box" style="margin-bottom:8px">` +
        `<div class="du-head"><span class="mono sm">SHA: ${esc(g.hash)}…</span><span class="pill warn">${humanSize(g.size)} × ${g.files.length}</span></div>` +
        g.files.map((fp, idx) =>
          `<div class="dup-line"><span class="mono sm" style="word-break:break-all">${esc(fp)}</span>` +
          (idx > 0 ? `<button class="btn xs danger" data-del-dup="${esc(fp)}" title="Удалить">${ic("trash", 12)}</button>` : `<span class="pill ok">оригинал</span>`) + `</div>`
        ).join("") + `</div>`
      ).join("");
      ui.setModalBody(
        `<div class="tool-meta"><span class="pill">Проверено: ${r.scanned}</span><span class="pill warn">Лишних: ${humanSize(r.wastedBytes)}</span><span class="pill">Групп: ${(r.groups || []).length}</span></div>` +
        `<div style="max-height:52vh;overflow:auto;margin-top:8px">${cards || '<div class="ok-box">Дубликаты не найдены</div>'}</div>`
      );
      document.querySelectorAll("[data-del-dup]").forEach((b) => {
        b.onclick = async () => {
          await B().call("delete", { paths: [b.dataset.delDup] });
          b.closest(".dup-line").remove();
          ui.toast("Копия удалена");
          ui.refreshPanels();
        };
      });
    } catch (e) { ui.setModalBody(`<div class="err-box">${esc(e.message)}</div>`); }
  }

  // ==================== 8. WI-FI FILE SERVER (NOT IN MT!) ====================
  async function openWifiServer(ui, curDir) {
    const render = async () => {
      ui.openModal("Wi-Fi File Server", `<div class="muted">Проверка статуса…</div>`);
      const st = await B().call("wifiStatus");
      ui.setModalBody(
        `<div class="sub-box">` +
        `<div style="font-size:15px;font-weight:700">${st.running ? '<span class="status-dot on"></span>Сервер запущен' : '<span class="status-dot"></span>Сервер остановлен'}</div>` +
        (st.running
          ? `<div class="wifi-url mono" id="wfUrl">${esc(st.url)}</div>` +
            `<div class="muted sm">Откройте эту ссылку в браузере на ПК или iPhone в той же Wi-Fi сети — можно скачивать и загружать файлы!</div>` +
            `<div class="btn-row" style="margin-top:10px"><button class="btn ghost" id="wfCopy">${ic("copy", 13)} Копировать URL</button><button class="btn danger" id="wfStop">${ic("stop", 13)} Остановить</button></div>`
          : `<div class="field" style="margin-top:10px"><label>Папка для доступа</label><input id="wfDir" class="inp mono sm" value="${esc(curDir)}"></div>` +
            `<div class="field-row" style="margin-top:8px"><div class="field"><label>Порт</label><input id="wfPort" class="inp" type="number" value="${st.port || 8787}"></div>` +
            `<div class="field"><label>PIN (опционально)</label><input id="wfPin" class="inp" type="password" placeholder="Пусто = без PIN"></div></div>` +
            `<div class="btn-row" style="margin-top:10px"><button class="btn primary" id="wfStart">${ic("play", 13)} Запустить Wi-Fi сервер</button></div>`) +
        `</div>`
      );
      const bs = document.getElementById("wfStart");
      if (bs) bs.onclick = async () => {
        try {
          await B().call("wifiStart", { dir: document.getElementById("wfDir").value.trim(), port: Number(document.getElementById("wfPort").value) || 8787, pin: document.getElementById("wfPin").value.trim() });
          render();
        } catch (e) { ui.toast("Ошибка: " + e.message); }
      };
      const bx = document.getElementById("wfStop");
      if (bx) bx.onclick = async () => { await B().call("wifiStop"); render(); };
      const bc = document.getElementById("wfCopy");
      if (bc) bc.onclick = () => { B().copyText(st.url); ui.toast("URL скопирован"); };
    };
    render();
  }

  // ==================== 9. APP MANAGER ====================
  async function openAppManager(ui) {
    let filter = "user";
    const render = async () => {
      ui.openModal("Приложения", `<div class="muted">Загрузка списка…</div>`);
      try {
        const r = await B().call("listApps", { filter });
        const rows = (r.apps || []).map((a) =>
          `<div class="app-item" data-search="${esc((a.name + " " + a.pkg).toLowerCase())}">` +
          `<div><strong>${esc(a.name)}</strong> ${a.system ? '<span class="pill">SYS</span>' : ""} ${!a.enabled ? '<span class="pill warn">FROZEN</span>' : ""}` +
          `<div class="mono sm muted">${esc(a.pkg)} · v${esc(a.version)} · ${humanSize(a.apkSize)}</div></div>` +
          `<div class="btn-row compact">` +
          `<button class="btn xs ghost" data-am="pull" data-pkg="${esc(a.pkg)}" title="Извлечь APK">${ic("apk", 13)}</button>` +
          `<button class="btn xs ghost" data-am="data" data-dir="${esc(a.dataDir)}" title="Открыть /data/data">${ic("folder-open", 13)}</button>` +
          `<button class="btn xs ghost" data-am="inspect" data-apk="${esc(a.apkPath)}" title="APK Inspector">${ic("search", 13)}</button>` +
          `<button class="btn xs ghost" data-am="${a.enabled ? "disable" : "enable"}" data-pkg="${esc(a.pkg)}" title="Freeze / Unfreeze (Root)">${ic(a.enabled ? "lock" : "unlock", 13)}</button>` +
          `<button class="btn xs ghost" data-am="clearCache" data-pkg="${esc(a.pkg)}" title="Очистить кэш (Root)">${ic("clear", 13)}</button>` +
          `</div></div>`
        ).join("");
        ui.setModalBody(
          `<div class="chip-row">${[["user","Пользовательские"],["system","Системные"],["disabled","Замороженные"],["all","Все"]].map(([k,l]) => `<button class="chip ${filter===k?"active":""}" data-af="${k}">${l}</button>`).join("")}</div>` +
          `<input id="amSearch" class="inp" style="margin:8px 0" placeholder="Поиск по имени или package…">` +
          `<div style="max-height:50vh;overflow:auto">${rows || '<div class="muted">Пусто</div>'}</div>`
        );
        document.querySelectorAll("[data-af]").forEach((b) => { b.onclick = () => { filter = b.dataset.af; render(); }; });
        document.getElementById("amSearch").oninput = (ev) => {
          const q = ev.target.value.toLowerCase();
          document.querySelectorAll(".app-item").forEach((el) => { el.style.display = el.dataset.search.includes(q) ? "" : "none"; });
        };
        document.querySelectorAll("[data-am]").forEach((b) => {
          b.onclick = async () => {
            const act = b.dataset.am;
            try {
              if (act === "pull") {
                const ex = await B().call("extractApk", { pkg: b.dataset.pkg });
                ui.toast("APK сохранён: " + ex.dest);
              } else if (act === "data") {
                ui.closeModal(); ui.navigateActive(b.dataset.dir);
              } else if (act === "inspect") {
                openApkInspector(ui, b.dataset.apk);
              } else {
                const ar = await B().call("appAction", { pkg: b.dataset.pkg, action: act });
                ui.toast(ar.out || "Готово");
                render();
              }
            } catch (e) { ui.toast("Ошибка: " + e.message); }
          };
        });
      } catch (e) { ui.setModalBody(`<div class="err-box">${esc(e.message)}</div>`); }
    };
    render();
  }

  // ==================== 10. SYSTEM MONITOR, LOGCAT, GETPROP ====================
  async function openSysMonitor(ui) {
    const render = async () => {
      ui.openModal("Системный монитор", `<div class="muted">Сбор метрик…</div>`);
      try {
        const s = await B().call("sysInfo");
        const ramPct = s.memTotal ? ((s.memUsed * 100) / s.memTotal).toFixed(1) : 0;
        const stPct = s.storageTotal ? ((s.storageUsed * 100) / s.storageTotal).toFixed(1) : 0;
        ui.setModalBody(
          `<div class="kv-grid">` +
          `<div><span>Устройство</span><strong>${esc(s.device)}</strong></div>` +
          `<div><span>Android</span><strong>${esc(s.android)}</strong></div>` +
          `<div><span>CPU / ABI</span><strong>${s.cores} ядер · ${esc(s.abi)}</strong></div>` +
          `<div><span>Root</span><strong>${s.root ? '<span class="status-dot on"></span>' + esc(s.suInfo || "uid=0") : '<span class="status-dot"></span>User'}</strong></div>` +
          `<div><span>Батарея</span><strong>${s.batteryPct >= 0 ? s.batteryPct + "%" : "—"} · ${s.batteryTempC ? s.batteryTempC.toFixed(1) + "°C" : ""}</strong></div>` +
          `<div><span>Kernel</span><strong class="mono sm">${esc(s.kernel)}</strong></div>` +
          `</div>` +
          `<div class="du-row" style="margin-top:10px"><div class="du-head"><span>RAM</span><span class="mono sm">${humanSize(s.memUsed)} / ${humanSize(s.memTotal)} (${ramPct}%)</span></div><div class="prog-track"><div class="prog-fill" style="width:${ramPct}%"></div></div></div>` +
          `<div class="du-row"><div class="du-head"><span>Память /data</span><span class="mono sm">${humanSize(s.storageUsed)} / ${humanSize(s.storageTotal)} (${stPct}%)</span></div><div class="prog-track"><div class="prog-fill" style="width:${stPct}%"></div></div></div>` +
          `<div class="btn-row" style="margin:8px 0"><button class="btn ghost" id="smRef">${ic("refresh", 13)} Обновить</button><button class="btn ghost" id="smLog">${ic("log", 13)} Logcat</button><button class="btn ghost" id="smProp">${ic("config", 13)} getprop</button></div>` +
          `<h4 class="sec-h">Разделы (df -h)</h4><pre class="code-box mono sm" style="max-height:130px;overflow:auto">${esc(s.df)}</pre>` +
          `<h4 class="sec-h">Процессы (ps)</h4>` +
          `<div class="field-row" style="margin-bottom:6px"><input id="killInp" class="inp sm" type="number" placeholder="PID для kill -9 (Root)"><button class="btn xs danger" id="killBtn">Kill</button></div>` +
          `<pre class="code-box mono sm" style="max-height:170px;overflow:auto">${esc(s.processes)}</pre>`
        );
        document.getElementById("smRef").onclick = render;
        document.getElementById("smLog").onclick = () => openLogcat(ui);
        document.getElementById("smProp").onclick = () => openGetprop(ui);
        document.getElementById("killBtn").onclick = async () => {
          const pid = Number(document.getElementById("killInp").value);
          if (!pid) return;
          try { await B().call("killPid", { pid }); ui.toast(`SIGKILL → ${pid}`); render(); } catch (e) { ui.toast(e.message); }
        };
      } catch (e) { ui.setModalBody(`<div class="err-box">${esc(e.message)}</div>`); }
    };
    render();
  }

  async function openLogcat(ui) {
    let level = "I", filter = "";
    const render = async () => {
      ui.openModal("Logcat", `<div class="muted">Чтение буфера…</div>`);
      const r = await B().call("logcat", { level, filter, lines: 220 });
      ui.setModalBody(
        `<div class="field-row"><select id="lcLvl" class="inp sm" style="max-width:95px">${["V","D","I","W","E","F"].map((l) => `<option ${l===level?"selected":""}>${l}</option>`).join("")}</select>` +
        `<input id="lcFlt" class="inp sm" placeholder="Фильтр по тегу/тексту…" value="${esc(filter)}"><button class="btn primary sm" id="lcGo">↻</button></div>` +
        `<pre class="code-box mono sm" style="max-height:56vh;overflow:auto;margin-top:8px">${root.PspwlkSyntax.highlight(r.text || "(пусто)", "log")}</pre>`
      );
      document.getElementById("lcGo").onclick = () => {
        level = document.getElementById("lcLvl").value;
        filter = document.getElementById("lcFlt").value;
        render();
      };
    };
    render();
  }

  async function openGetprop(ui) {
    ui.openModal("Android Properties (getprop)", `<div class="muted">Чтение свойств…</div>`);
    const r = await B().call("getprop");
    const lines = String(r.text || "").split("\n").filter(Boolean);
    ui.setModalBody(
      `<input id="gpFlt" class="inp" placeholder="Фильтр (например ro.build, persist, wifi)…">` +
      `<pre id="gpBox" class="code-box mono sm" style="max-height:58vh;overflow:auto;margin-top:8px">${esc(lines.join("\n"))}</pre>`
    );
    document.getElementById("gpFlt").oninput = (ev) => {
      const q = ev.target.value.toLowerCase();
      document.getElementById("gpBox").textContent = lines.filter((l) => l.toLowerCase().includes(q)).join("\n");
    };
  }

  // ==================== 11. HASHES, CHMOD/SELINUX, VAULT, GREP, BATCH RENAME ====================
  async function openHashes(ui, path) {
    ui.openModal(`Хеш-суммы: ${path.split("/").pop()}`, `<div class="muted">Вычисление…</div>`);
    try {
      const r = await B().call("hashes", { path });
      const rows = [["CRC32", r.crc32], ["MD5", r.md5], ["SHA-1", r.sha1], ["SHA-256", r.sha256], ["SHA-512", r.sha512]]
        .map(([k, v]) => `<div class="sub-box" style="margin-bottom:6px"><div class="du-head"><strong>${k}</strong><button class="btn xs ghost" data-cp="${esc(v)}" title="Копировать">${ic("copy", 12)}</button></div><div class="mono sm" style="word-break:break-all;margin-top:4px">${esc(v)}</div></div>`).join("");
      ui.setModalBody(
        `<div class="tool-meta"><span class="pill">${humanSize(r.size)} (${r.size} B)</span></div>` + rows +
        `<input id="hashCmp" class="inp mono sm" placeholder="Вставьте хеш для сверки…"><div id="hashCmpRes" class="sm" style="margin-top:6px"></div>`
      );
      document.querySelectorAll("[data-cp]").forEach((b) => { b.onclick = () => { B().copyText(b.dataset.cp); ui.toast("Скопировано"); }; });
      document.getElementById("hashCmp").oninput = (ev) => {
        const q = ev.target.value.trim().toLowerCase();
        const el = document.getElementById("hashCmpRes");
        if (!q) { el.textContent = ""; return; }
        const ok = [r.crc32, r.md5, r.sha1, r.sha256, r.sha512].some((x) => String(x || "").toLowerCase() === q);
        el.innerHTML = ok ? '<span class="pill ok">Совпадает</span>' : '<span class="pill warn">Не совпадает</span>';
      };
    } catch (e) { ui.setModalBody(`<div class="err-box">${esc(e.message)}</div>`); }
  }

  async function openChmod(ui, item) {
    const p = item.perms || "-rw-r--r--";
    const bits = {
      suid: p[3] === "s" || p[3] === "S", sgid: p[6] === "s" || p[6] === "S", sticky: p[9] === "t" || p[9] === "T",
      ur: p[1] === "r", uw: p[2] === "w", ux: p[3] === "x" || p[3] === "s",
      gr: p[4] === "r", gw: p[5] === "w", gx: p[6] === "x" || p[6] === "s",
      or: p[7] === "r", ow: p[8] === "w", ox: p[9] === "x" || p[9] === "t",
    };
    const st = await B().call("stat", { path: item.path }).catch(() => ({ stat: "", selinux: "" }));
    const seMatch = String(st.selinux || "").match(/u:object_r:[^\s]+/);
    ui.openModal(`Права: ${item.name}`,
      `<div class="chmod-grid">` +
      `<div></div><div>R (4)</div><div>W (2)</div><div>X (1)</div>` +
      `<div>Owner</div><input type=checkbox id=cm_ur ${bits.ur?"checked":""}><input type=checkbox id=cm_uw ${bits.uw?"checked":""}><input type=checkbox id=cm_ux ${bits.ux?"checked":""}>` +
      `<div>Group</div><input type=checkbox id=cm_gr ${bits.gr?"checked":""}><input type=checkbox id=cm_gw ${bits.gw?"checked":""}><input type=checkbox id=cm_gx ${bits.gx?"checked":""}>` +
      `<div>Other</div><input type=checkbox id=cm_or ${bits.or?"checked":""}><input type=checkbox id=cm_ow ${bits.ow?"checked":""}><input type=checkbox id=cm_ox ${bits.ox?"checked":""}>` +
      `</div>` +
      `<div class="chip-row" style="margin:8px 0">` +
      `<label class="radio-chip"><input type=checkbox id=cm_suid ${bits.suid?"checked":""}> SUID (4)</label>` +
      `<label class="radio-chip"><input type=checkbox id=cm_sgid ${bits.sgid?"checked":""}> SGID (2)</label>` +
      `<label class="radio-chip"><input type=checkbox id=cm_sticky ${bits.sticky?"checked":""}> Sticky (1)</label>` +
      `</div>` +
      `<div class="field-row"><input id="cmOct" class="inp mono" style="max-width:110px;font-size:18px;text-align:center" value="0644">` +
      `<div class="chip-row">${["0644","0755","0777","0600","0700"].map((m) => `<button class="chip" data-preset="${m}">${m}</button>`).join("")}</div></div>` +
      `<label class="radio-chip" style="margin:8px 0"><input type=checkbox id=cmRec> Рекурсивно (-R для папок)</label>` +
      `<div class="field-row" style="margin-top:8px"><div class="field"><label>Owner:Group (chown)</label><input id="cmOwn" class="inp mono sm" value="${esc(item.owner || "root:root")}"></div>` +
      `<div class="field"><label>SELinux (chcon)</label><input id="cmSe" class="inp mono sm" value="${esc(seMatch ? seMatch[0] : "")}" placeholder="u:object_r:system_file:s0"></div></div>` +
      `<div class="btn-row" style="margin-top:12px"><button class="btn primary" id="cmApply">${ic("check", 13)} Применить chmod</button><button class="btn ghost" id="cmApplyOwn">chown</button><button class="btn ghost" id="cmApplySe">chcon</button></div>` +
      (st.stat ? `<pre class="code-box mono sm" style="margin-top:10px;max-height:130px;overflow:auto">${esc(st.stat)}</pre>` : "")
    );
    const calcOct = () => {
      const g = (id) => document.getElementById(id).checked;
      const s = (g("cm_suid")?4:0)+(g("cm_sgid")?2:0)+(g("cm_sticky")?1:0);
      const u = (g("cm_ur")?4:0)+(g("cm_uw")?2:0)+(g("cm_ux")?1:0);
      const gr = (g("cm_gr")?4:0)+(g("cm_gw")?2:0)+(g("cm_gx")?1:0);
      const o = (g("cm_or")?4:0)+(g("cm_ow")?2:0)+(g("cm_ox")?1:0);
      document.getElementById("cmOct").value = `${s}${u}${gr}${o}`;
    };
    calcOct();
    document.querySelectorAll("[id^=cm_]").forEach((c) => c.addEventListener("change", calcOct));
    document.querySelectorAll("[data-preset]").forEach((b) => { b.onclick = () => { document.getElementById("cmOct").value = b.dataset.preset; }; });
    document.getElementById("cmApply").onclick = async () => {
      try { await B().call("chmod", { path: item.path, mode: document.getElementById("cmOct").value.trim(), recursive: document.getElementById("cmRec").checked }); ui.toast("chmod применён"); ui.refreshPanels(); } catch (e) { ui.toast(e.message); }
    };
    document.getElementById("cmApplyOwn").onclick = async () => {
      try { await B().call("chown", { path: item.path, owner: document.getElementById("cmOwn").value.trim(), recursive: document.getElementById("cmRec").checked }); ui.toast("chown применён"); ui.refreshPanels(); } catch (e) { ui.toast(e.message); }
    };
    document.getElementById("cmApplySe").onclick = async () => {
      try { await B().call("chcon", { path: item.path, context: document.getElementById("cmSe").value.trim() }); ui.toast("SELinux контекст обновлён"); } catch (e) { ui.toast(e.message); }
    };
  }

  function openVault(ui, filePath) {
    const isEnc = String(filePath || "").endsWith(".pmtv");
    ui.openModal("AES-256-GCM Сейф",
      `<div class="sub-box">` +
      `<div class="muted sm" style="margin-bottom:8px">Настоящее аутентифицированное шифрование <strong>AES-256-GCM + PBKDF2-HMAC-SHA256</strong> (120 000 итераций). Без пароля расшифровать <code>.pmtv</code> невозможно.</div>` +
      `<div class="field"><label>Файл</label><input id="vtPath" class="inp mono sm" value="${esc(filePath || "/storage/emulated/0/Vault/passwords_demo.txt")}"></div>` +
      `<div class="field" style="margin-top:8px"><label>Пароль шифрования</label><input id="vtPass" class="inp" type="password" placeholder="Минимум 4 символа"></div>` +
      `<label class="radio-chip" style="margin:10px 0"><input id="vtDel" type="checkbox"> Удалить исходник после операции</label>` +
      `<div class="btn-row">` +
      `<button class="btn ${isEnc?"ghost":"primary"}" id="vtEnc">${ic("lock", 13)} Зашифровать (.pmtv)</button>` +
      `<button class="btn ${isEnc?"primary":"ghost"}" id="vtDec">${ic("unlock", 13)} Расшифровать</button>` +
      `</div></div>`
    );
    const run = async (dec) => {
      const p = document.getElementById("vtPath").value.trim();
      const pw = document.getElementById("vtPass").value;
      const del = document.getElementById("vtDel").checked;
      try {
        const r = await B().call(dec ? "decryptFile" : "encryptFile", { path: p, password: pw, deleteOrig: del });
        ui.toast((dec ? "Расшифровано: " : "Зашифровано: ") + r.outPath.split("/").pop());
        ui.closeModal();
        ui.refreshPanels();
      } catch (e) { ui.toast("Ошибка: " + e.message); }
    };
    document.getElementById("vtEnc").onclick = () => run(false);
    document.getElementById("vtDec").onclick = () => run(true);
  }

  function openSearchGrep(ui, rootDir, defaultMode) {
    let mode = defaultMode || "name";
    ui.openModal("Поиск / Grep",
      `<div class="chip-row" style="margin-bottom:8px">` +
      `<button class="chip ${mode==="name"?"active":""}" id="sgName">${ic("folder", 12)} По имени</button>` +
      `<button class="chip ${mode==="grep"?"active":""}" id="sgGrep">${ic("file-text", 12)} Grep по тексту</button></div>` +
      `<div class="field-row"><input id="sgRoot" class="inp mono sm" value="${esc(rootDir)}"></div>` +
      `<div class="field-row" style="margin-top:6px"><input id="sgQ" class="inp" placeholder="Запрос или RegExp…"><button class="btn primary" id="sgGo">Искать</button></div>` +
      `<div class="chip-row" style="margin:6px 0"><label class="radio-chip"><input type=checkbox id="sgRe"> RegExp</label><label class="radio-chip"><input type=checkbox id="sgCs"> Учитывать регистр</label></div>` +
      `<div id="sgOut" style="max-height:46vh;overflow:auto;margin-top:8px"></div>`
    );
    const setM = (m) => {
      mode = m;
      document.getElementById("sgName").classList.toggle("active", m === "name");
      document.getElementById("sgGrep").classList.toggle("active", m === "grep");
    };
    document.getElementById("sgName").onclick = () => setM("name");
    document.getElementById("sgGrep").onclick = () => setM("grep");
    const go = async () => {
      const q = document.getElementById("sgQ").value.trim();
      const rt = document.getElementById("sgRoot").value.trim();
      if (!q) return;
      const out = document.getElementById("sgOut");
      out.innerHTML = '<div class="muted">Поиск…</div>';
      try {
        if (mode === "name") {
          const r = await B().call("searchFiles", { root: rt, query: q, regex: document.getElementById("sgRe").checked });
          out.innerHTML = (r.hits || []).map((h) =>
            `<div class="hit-row" data-hp="${esc(h.path)}" data-hd="${h.dir?"1":"0"}">${ic(h.dir ? "folder" : "file", 13)} <strong>${esc(h.name)}</strong><div class="mono sm muted">${esc(h.path)}</div></div>`
          ).join("") || '<div class="muted">Ничего не найдено</div>';
          out.querySelectorAll(".hit-row").forEach((el) => {
            el.onclick = () => {
              ui.closeModal();
              if (el.dataset.hd === "1") ui.navigateActive(el.dataset.hp);
              else ui.openFileInIde(el.dataset.hp);
            };
          });
        } else {
          const r = await B().call("grepFiles", { root: rt, query: q, regex: document.getElementById("sgRe").checked, caseSensitive: document.getElementById("sgCs").checked });
          out.innerHTML = (r.hits || []).map((h) =>
            `<div class="hit-row" data-hp="${esc(h.path)}" data-ln="${h.line}"><span class="pill accent">:${h.line}</span> <span class="mono sm">${esc(h.path.split("/").pop())}</span><div class="mono sm muted">${esc(h.text)}</div></div>`
          ).join("") || '<div class="muted">Совпадений не найдено</div>';
          out.querySelectorAll(".hit-row").forEach((el) => {
            el.onclick = () => { ui.closeModal(); ui.openFileInIde(el.dataset.hp, Number(el.dataset.ln)); };
          });
        }
      } catch (e) { out.innerHTML = `<div class="err-box">${esc(e.message)}</div>`; }
    };
    document.getElementById("sgGo").onclick = go;
    document.getElementById("sgQ").onkeydown = (e) => { if (e.key === "Enter") go(); };
    setTimeout(() => { try { document.getElementById("sgQ").focus(); } catch (_) {} }, 50);
  }

  function openBatchRename(ui, items) {
    if (!items || !items.length) { ui.toast("Выделите файлы в панели"); return; }
    ui.openModal(`Переименование (${items.length})`,
      `<div class="field-row"><div class="field"><label>Найти (RegExp)</label><input id="brPat" class="inp mono" placeholder="например \\.txt$"></div>` +
      `<div class="field"><label>Заменить на</label><input id="brRep" class="inp mono" placeholder=".bak"></div></div>` +
      `<div id="brPrev" class="code-box mono sm" style="max-height:36vh;overflow:auto;margin:10px 0"></div>` +
      `<button class="btn primary" id="brApply">${ic("check", 13)} Переименовать</button>`
    );
    const compute = () => {
      const p = document.getElementById("brPat").value;
      const rep = document.getElementById("brRep").value;
      let re = null;
      try { if (p) re = new RegExp(p, "g"); } catch (_) {}
      return items.map((it) => {
        const nextName = re ? it.name.replace(re, rep) : it.name;
        const parent = it.path.slice(0, it.path.lastIndexOf("/")) || "/";
        return { src: it.path, oldName: it.name, newName: nextName, dst: (parent === "/" ? "" : parent) + "/" + nextName };
      });
    };
    const preview = () => {
      document.getElementById("brPrev").innerHTML = compute().map((r) =>
        r.oldName === r.newName
          ? `<div class="muted">${esc(r.oldName)}</div>`
          : `<div><span class="tok-del">${esc(r.oldName)}</span> → <span class="tok-add">${esc(r.newName)}</span></div>`
      ).join("");
    };
    document.getElementById("brPat").oninput = preview;
    document.getElementById("brRep").oninput = preview;
    preview();
    document.getElementById("brApply").onclick = async () => {
      let n = 0;
      for (const r of compute()) {
        if (r.oldName !== r.newName && r.newName.trim()) {
          await B().call("rename", { src: r.src, dst: r.dst });
          n++;
        }
      }
      ui.toast(`Переименовано: ${n}`);
      ui.closeModal();
      ui.refreshPanels();
    };
  }

  root.PspwlkTools = {
    humanSize,
    detectMagic,
    computeDiff,
    openHex,
    openApkInspector,
    openZip,
    openSqlite,
    openCodeDiff,
    openFolderDiff,
    openDiskUsage,
    openDuplicates,
    openWifiServer,
    openAppManager,
    openSysMonitor,
    openLogcat,
    openGetprop,
    openHashes,
    openChmod,
    openVault,
    openSearchGrep,
    openBatchRename,
  };
})(typeof window !== "undefined" ? window : globalThis);
