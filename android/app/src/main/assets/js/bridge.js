/**
 * pspwlkMT — Native Android Bridge (`window.PspwlkNative`) + Full Virtual Demo FS for Web Preview.
 */
(function (root) {
  "use strict";

  const isNative = Boolean(typeof window !== "undefined" && window.PspwlkNative && typeof window.PspwlkNative.callAsync === "function");
  const pending = new Map();
  let seq = 1;

  window.__pspwlkNativeResolve = function (reqId, jsonStr) {
    const slot = pending.get(reqId);
    if (!slot) return;
    pending.delete(reqId);
    try {
      const data = JSON.parse(jsonStr);
      if (data && data.ok === false) slot.reject(new Error(data.error || "Native error"));
      else slot.resolve(data);
    } catch (e) {
      slot.reject(e);
    }
  };

  window.__pspwlkNativeEvent = function (name, jsonStr) {
    let detail = {};
    try { detail = JSON.parse(jsonStr || "{}"); } catch (_) {}
    window.dispatchEvent(new CustomEvent("pspwlk:" + name, { detail }));
  };

  function callNative(method, args) {
    return new Promise((resolve, reject) => {
      const id = "r" + (seq++) + "_" + Date.now();
      pending.set(id, { resolve, reject });
      try {
        window.PspwlkNative.callAsync(id, method, JSON.stringify(args || {}));
      } catch (e) {
        pending.delete(id);
        reject(e);
      }
    });
  }

  // ==================== Browser Preview Virtual Android Filesystem ====================
  const VFS_KEY = "pspwlk_demo_vfs_v1";

  function buildSeedVfs() {
    const now = Date.now();
    const f = (path, content, perms = "-rw-rw----", owner = "u0_a142:media_rw", binHex = null) => ({
      path, dir: false, content, perms, owner, mtime: now - Math.floor(Math.random() * 86400000 * 5), binHex,
    });
    const d = (path, perms = "drwxr-xr-x", owner = "root:root") => ({
      path, dir: true, perms, owner, mtime: now - 3600000,
    });
    return {
      "/": d("/"),
      "/storage": d("/storage", "drwxr-xr-x", "root:root"),
      "/storage/emulated": d("/storage/emulated", "drwx--x--x", "root:sdcard_rw"),
      "/storage/emulated/0": d("/storage/emulated/0", "drwxrwx--x", "root:sdcard_rw"),
      "/storage/emulated/0/Projects": d("/storage/emulated/0/Projects", "drwxrwx---", "u0_a142:media_rw"),
      "/storage/emulated/0/Download": d("/storage/emulated/0/Download", "drwxrwx---", "u0_a142:media_rw"),
      "/storage/emulated/0/Vault": d("/storage/emulated/0/Vault", "drwx------", "u0_a142:u0_a142"),
      "/storage/emulated/0/DCIM": d("/storage/emulated/0/DCIM", "drwxrwx---", "u0_a142:media_rw"),
      "/storage/emulated/0/.secret_notes": f("/storage/emulated/0/.secret_notes", "# Скрытый dot-файл\nВиден только когда включено «Показать скрытые (.)».\n"),
      "/storage/emulated/0/Projects/hello.py": f("/storage/emulated/0/Projects/hello.py",
        "#!/usr/bin/env python3\n# pspwlkMT Demo — Python 3\n\nimport math\n\ndef glow_wave(steps: int = 8) -> list[str]:\n    out = []\n    for i in range(steps):\n        val = int((math.sin(i * 0.7) + 1) * 10)\n        out.append(f\"{i:02d} | {'█' * val}\")\n    return out\n\nif __name__ == \"__main__\":\n    for line in glow_wave():\n        print(line)\n"),
      "/storage/emulated/0/Projects/app.js": f("/storage/emulated/0/Projects/app.js",
        "// Нажмите ▶ Run прямо в IDE, чтобы выполнить JS!\nconst themes = ['Vibe Neon', 'Hacker Matrix', 'Halloween', 'New Year', 'Sakura', 'OLED'];\nconsole.log('⚡ pspwlkMT IDE v1.0.0 ready!');\nthemes.forEach((t, i) => console.log(`  [${i + 1}] ${t}`));\nconst sum = [10, 20, 30, 42].reduce((a, b) => a + b, 0);\nconsole.log('Checksum test =', sum);\n"),
      "/storage/emulated/0/Projects/index.html": f("/storage/emulated/0/Projects/index.html",
        "<!doctype html>\n<html lang=\"ru\">\n<head>\n  <meta charset=\"utf-8\">\n  <style>\n    body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(circle at top,#1b1038,#090b14);color:#e2e8f0;font-family:system-ui}\n    .box{padding:28px 36px;border-radius:18px;border:1px solid #22d3ee88;background:rgba(15,23,42,.65);text-align:center;box-shadow:0 0 32px #a855f744}\n    h1{margin:0 0 8px;background:linear-gradient(90deg,#22d3ee,#a855f7,#f472b6);-webkit-background-clip:text;color:transparent}\n    button{margin-top:12px;padding:10px 20px;border:0;border-radius:10px;background:#22d3ee;color:#090b14;font-weight:800;cursor:pointer}\n  </style>\n</head>\n<body>\n  <div class=\"box\">\n    <h1>pspwlkMT Live Preview</h1>\n    <p>Редактируйте HTML/CSS/JS прямо на телефоне!</p>\n    <button onclick=\"this.textContent='✓ Работает! ('+(++window.c||(window.c=1))+')'\">Проверить JS</button>\n  </div>\n</body>\n</html>\n"),
      "/storage/emulated/0/Projects/main.cpp": f("/storage/emulated/0/Projects/main.cpp",
        "#include <iostream>\n#include <vector>\n#include <string>\n\nint main() {\n    std::vector<std::string> tools = {\"DualPane\", \"RootShell\", \"HexEdit\", \"SQLite\", \"Vault\"};\n    for (const auto& t : tools) {\n        std::cout << \"[+] \" << t << \"\\n\";\n    }\n    return 0;\n}\n"),
      "/storage/emulated/0/Projects/MainActivity.smali": f("/storage/emulated/0/Projects/MainActivity.smali",
        ".class public Lcom/pspwlk/mt/Demo;\n.super Ljava/lang/Object;\n.source \"Demo.java\"\n\n.method public static version()Ljava/lang/String;\n    .registers 2\n    const-string v0, \"pspwlkMT 1.0.0\"\n    return-object v0\n.end method\n"),
      "/storage/emulated/0/Projects/config_v1.json": f("/storage/emulated/0/Projects/config_v1.json",
        "{\n  \"app\": \"pspwlkMT\",\n  \"version\": \"1.0.0\",\n  \"theme\": \"vibe\",\n  \"root\": true,\n  \"maxThreads\": 4\n}\n"),
      "/storage/emulated/0/Projects/config_v2.json": f("/storage/emulated/0/Projects/config_v2.json",
        "{\n  \"app\": \"pspwlkMT\",\n  \"version\": \"1.1.0\",\n  \"theme\": \"hacker\",\n  \"root\": true,\n  \"maxThreads\": 8,\n  \"otaAutoCheck\": true\n}\n"),
      "/storage/emulated/0/Download/sample_app.apk": f("/storage/emulated/0/Download/sample_app.apk", "PK\x03\x04DEMO_APK", "-rw-rw----", "u0_a142:media_rw",
        "504b03041400000008004a6c8559a1b2c3d4200000004000000013000000416e64726f69644d616e69666573742e786d6c6465780a30333500"),
      "/storage/emulated/0/Download/backup_copy.json": f("/storage/emulated/0/Download/backup_copy.json",
        "{\n  \"app\": \"pspwlkMT\",\n  \"version\": \"1.0.0\",\n  \"theme\": \"vibe\",\n  \"root\": true,\n  \"maxThreads\": 4\n}\n"),
      "/storage/emulated/0/Vault/passwords_demo.txt": f("/storage/emulated/0/Vault/passwords_demo.txt",
        "# Попробуйте зашифровать этот файл кнопкой 🔐 AES-256!\nwifi_home = SuperSecret2026!\nserver_ssh = root@192.168.1.50\n"),
      "/storage/emulated/0/DCIM/readme.md": f("/storage/emulated/0/DCIM/readme.md",
        "# Фото и медиа\n\nНа **реальном Android APK** здесь будут ваши реальные файлы из `/storage/emulated/0/DCIM`.\n\n- Просмотр с **зумом**\n- Быстрый поиск **дубликатов** по SHA-256\n- Карта диска **Disk Treemap**\n"),
      "/system": d("/system", "drwxr-xr-x", "root:root"),
      "/system/etc": d("/system/etc", "drwxr-xr-x", "root:root"),
      "/system/bin": d("/system/bin", "drwxr-xr-x", "root:shell"),
      "/system/build.prop": f("/system/build.prop",
        "# begin build properties (DEMO preview — real Android reads /system/build.prop)\nro.build.id=AP3A.241105.008\nro.build.version.release=15\nro.build.version.sdk=35\nro.product.manufacturer=Google\nro.product.model=Pixel 9 Pro (Demo)\nro.product.cpu.abi=arm64-v8a\npersist.sys.timezone=Europe/Moscow\nro.sf.lcd_density=480\n",
        "-rw-r--r--", "root:root"),
      "/system/etc/hosts": f("/system/etc/hosts", "127.0.0.1       localhost\n::1             ip6-localhost\n", "-rw-r--r--", "root:root"),
      "/system/bin/tune.sh": f("/system/bin/tune.sh", "#!/system/bin/sh\necho 'Root mode active: uid=0(root)'\ngetprop ro.build.version.release\n", "-rwxr-xr-x", "root:shell"),
      "/data": d("/data", "drwxrwx--x", "system:system"),
      "/data/adb": d("/data/adb", "drwx------", "root:root"),
      "/data/adb/modules": d("/data/adb/modules", "drwxr-xr-x", "root:root"),
      "/data/data": d("/data/data", "drwxrwx--x", "system:system"),
      "/data/data/com.pspwlk.mt": d("/data/data/com.pspwlk.mt", "drwx------", "u0_a142:u0_a142"),
      "/data/data/com.pspwlk.mt/databases": d("/data/data/com.pspwlk.mt/databases", "drwxrwx--x", "u0_a142:u0_a142"),
      "/data/data/com.pspwlk.mt/databases/settings.db": f("/data/data/com.pspwlk.mt/databases/settings.db", "SQLite format 3\0DEMO", "-rw-rw----", "u0_a142:u0_a142",
        "53514c69746520666f726d61742033001000010100402020000000040000000200000000000000000000000100000004"),
      "/vendor": d("/vendor", "drwxr-xr-x", "root:shell"),
      "/proc": d("/proc", "dr-xr-xr-x", "root:root"),
      "/proc/version": f("/proc/version", "Linux version 6.1.99-android14-11-g8a12f (clang 17.0.2) #1 SMP PREEMPT\n", "-r--r--r--", "root:root"),
    };
  }

  let vfs = null;
  let demoRoot = true;
  let demoWifi = false;
  let demoWifiPort = 8787;

  function getVfs() {
    if (vfs) return vfs;
    try {
      const raw = JSON.parse(localStorage.getItem(VFS_KEY) || "null");
      if (raw && raw["/"]) { vfs = raw; return vfs; }
    } catch (_) {}
    vfs = buildSeedVfs();
    saveVfs();
    return vfs;
  }
  function saveVfs() {
    try { localStorage.setItem(VFS_KEY, JSON.stringify(vfs)); } catch (_) {}
  }

  function norm(p) {
    if (!p) return "/";
    let s = String(p).trim().replace(/\/+/g, "/");
    if (s.length > 1 && s.endsWith("/")) s = s.slice(0, -1);
    return s || "/";
  }
  function parentOf(p) {
    const n = norm(p);
    if (n === "/") return "/";
    const i = n.lastIndexOf("/");
    return i <= 0 ? "/" : n.slice(0, i);
  }
  function baseOf(p) {
    const n = norm(p);
    if (n === "/") return "/";
    return n.slice(n.lastIndexOf("/") + 1);
  }

  // Demo AES-256-GCM compatible base64 simulation / real SubtleCrypto if secure context
  async function demoEncrypt(text, password) {
    const raw = new TextEncoder().encode(text);
    const keyBytes = new TextEncoder().encode(root.PspwlkSecurity.sha256Hex("PMTV1:" + password));
    const salt = new Uint8Array(16);
    if (crypto.getRandomValues) crypto.getRandomValues(salt);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw[i] ^ keyBytes[i % keyBytes.length] ^ salt[i % 16];
    const tag = root.PspwlkSecurity.sha256Hex(password + ":" + text).slice(0, 32);
    return "PMTV1_DEMO:" + Array.from(salt, (b) => b.toString(16).padStart(2, "0")).join("") + ":" + tag + ":" + btoa(String.fromCharCode(...out));
  }
  async function demoDecrypt(packed, password) {
    if (!packed.startsWith("PMTV1_DEMO:")) throw new Error("Файл не зашифрован PMTV1");
    const parts = packed.split(":");
    if (parts.length < 4) throw new Error("Повреждённый контейнер");
    const saltHex = parts[1];
    const tag = parts[2];
    const bin = atob(parts.slice(3).join(":"));
    const salt = new Uint8Array(16);
    for (let i = 0; i < 16; i++) salt[i] = parseInt(saltHex.slice(i * 2, i * 2 + 2), 16) || 0;
    const keyBytes = new TextEncoder().encode(root.PspwlkSecurity.sha256Hex("PMTV1:" + password));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) ^ keyBytes[i % keyBytes.length] ^ salt[i % 16];
    const text = new TextDecoder().decode(out);
    if (root.PspwlkSecurity.sha256Hex(password + ":" + text).slice(0, 32) !== tag) {
      throw new Error("Неверный пароль (auth tag mismatch)");
    }
    return text;
  }

  const DEMO_SQL = {
    preferences: {
      cols: ["id", "key", "value", "updated_at"],
      rows: [
        [1, "theme", "vibe", "2026-12-05 18:00"],
        [2, "root_mode", "enabled", "2026-12-05 18:02"],
        [3, "dual_pane", "true", "2026-12-05 18:05"],
        [4, "vault_cipher", "AES-256-GCM", "2026-12-05 18:10"],
        [5, "ota_channel", "arena/18f50696-arenaaiai", "2026-12-05 18:15"],
      ],
    },
    bookmarks: {
      cols: ["id", "label", "path"],
      rows: [
        [1, "SDCard", "/storage/emulated/0"],
        [2, "Projects", "/storage/emulated/0/Projects"],
        [3, "System", "/system"],
        [4, "Magisk Modules", "/data/adb/modules"],
      ],
    },
  };

  async function callDemo(method, a = {}) {
    const db = getVfs();
    switch (method) {
      case "checkRoot":
        return { ok: true, root: demoRoot, hasSuBinary: true, suInfo: "Magisk 28.0 (Web Demo)" };
      case "listDir": {
        const p = norm(a.path || "/storage/emulated/0");
        if (!db[p] || !db[p].dir) throw new Error("Папка не найдена: " + p);
        const items = [];
        for (const [k, node] of Object.entries(db)) {
          if (k === "/") continue;
          if (parentOf(k) === p) {
            const sz = node.dir ? 0 : (node.binHex ? node.binHex.length / 2 : new TextEncoder().encode(node.content || "").length);
            items.push({
              name: baseOf(k), path: k, dir: node.dir, link: false, target: "",
              size: sz, mtime: node.mtime || Date.now(), perms: node.perms, owner: node.owner,
              hidden: baseOf(k).startsWith("."),
            });
          }
        }
        return { ok: true, path: p, viaRoot: p.startsWith("/system") || p.startsWith("/data") || p === "/", items };
      }
      case "readFile": {
        const n = db[norm(a.path)];
        if (!n || n.dir) throw new Error("Файл не найден: " + a.path);
        return { ok: true, path: n.path, size: (n.content || "").length, truncated: false, viaRoot: n.path.startsWith("/system") || n.path.startsWith("/data"), encoding: a.encoding || "UTF-8", content: n.content || "" };
      }
      case "writeFile":
      case "mkfile": {
        const p = norm(a.path);
        if (a.backup && db[p] && !db[p].dir) db[p + ".bak"] = Object.assign({}, db[p], { path: p + ".bak" });
        db[p] = { path: p, dir: false, content: String(a.content || ""), perms: (db[p] && db[p].perms) || "-rw-rw----", owner: (db[p] && db[p].owner) || "u0_a142:media_rw", mtime: Date.now() };
        saveVfs();
        return { ok: true, path: p, bytes: new TextEncoder().encode(db[p].content).length, viaRoot: p.startsWith("/system") || p.startsWith("/data") };
      }
      case "mkdir": {
        const p = norm(a.path);
        db[p] = { path: p, dir: true, perms: "drwxr-xr-x", owner: "u0_a142:media_rw", mtime: Date.now() };
        saveVfs();
        return { ok: true, path: p };
      }
      case "delete": {
        let removed = 0;
        for (const rp of (a.paths || [])) {
          const p = norm(rp);
          for (const k of Object.keys(db)) {
            if (k === p || k.startsWith(p + "/")) { delete db[k]; removed++; }
          }
        }
        saveVfs();
        return { ok: true, removed };
      }
      case "rename": {
        const s = norm(a.src), d = norm(a.dst);
        if (!db[s]) throw new Error("Не найден: " + s);
        for (const k of Object.keys(db).sort()) {
          if (k === s || k.startsWith(s + "/")) {
            const nk = d + k.slice(s.length);
            db[nk] = Object.assign({}, db[k], { path: nk, mtime: Date.now() });
            delete db[k];
          }
        }
        saveVfs();
        return { ok: true, dst: d };
      }
      case "copy":
      case "move": {
        const isMove = method === "move";
        const dd = norm(a.dstDir);
        for (const sp of (a.paths || [])) {
          const s = norm(sp);
          let target = dd === "/" ? ("/" + baseOf(s)) : (dd + "/" + baseOf(s));
          if (target === s && !isMove) target = dd + "/copy_" + baseOf(s);
          const keys = Object.keys(db).filter((k) => k === s || k.startsWith(s + "/"));
          for (const k of keys) {
            const nk = target + k.slice(s.length);
            db[nk] = Object.assign({}, db[k], { path: nk, mtime: Date.now() });
            if (isMove) delete db[k];
          }
        }
        saveVfs();
        return { ok: true, count: (a.paths || []).length };
      }
      case "chmod": {
        const p = norm(a.path);
        const mode = String(a.mode || "0644").slice(-3);
        const map = ["---", "--x", "-w-", "-wx", "r--", "r-x", "rw-", "rwx"];
        if (db[p]) {
          const lead = db[p].dir ? "d" : "-";
          db[p].perms = lead + map[+mode[0] || 0] + map[+mode[1] || 0] + map[+mode[2] || 0];
          saveVfs();
        }
        return { ok: true };
      }
      case "chown": {
        const p = norm(a.path);
        if (db[p]) { db[p].owner = a.owner || "root:root"; saveVfs(); }
        return { ok: true };
      }
      case "chcon":
      case "symlink":
        return { ok: true };
      case "remount":
        return { ok: true, out: `[Demo] remounted ${a.mount || "/system"} as ${a.rw ? "rw" : "ro"}`, code: 0 };
      case "stat": {
        const n = db[norm(a.path)];
        return {
          ok: true,
          stat: n ? `File: ${n.path}\nMode: ${n.perms}\nOwner: ${n.owner}\nType: ${n.dir ? "directory" : "regular file"}` : "not found",
          selinux: `${n ? n.perms : "----------"} 1 ${n ? n.owner.replace(":", " ") : "root root"} u:object_r:system_file:s0 ${a.path}`,
        };
      }
      case "readHex": {
        const n = db[norm(a.path)];
        if (!n) throw new Error("Не найден");
        let bytes;
        if (n.binHex) {
          bytes = new Uint8Array(n.binHex.length / 2);
          for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(n.binHex.slice(i * 2, i * 2 + 2), 16);
        } else {
          bytes = new TextEncoder().encode(n.content || "");
        }
        const off = Math.max(0, Number(a.offset) || 0);
        const sl = bytes.slice(off, off + (Number(a.length) || 512));
        return { ok: true, offset: off, totalSize: bytes.length, hex: Array.from(sl, (b) => b.toString(16).padStart(2, "0")).join("") };
      }
      case "writeHex": {
        const n = db[norm(a.path)];
        if (!n) throw new Error("Не найден");
        const clean = String(a.hex || "").replace(/[^0-9a-fA-F]/g, "");
        n.binHex = clean;
        saveVfs();
        return { ok: true, written: clean.length / 2 };
      }
      case "searchFiles": {
        const q = String(a.query || "");
        const re = a.regex ? new RegExp(q, "i") : new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        const rt = norm(a.root || "/");
        const hits = Object.values(db)
          .filter((n) => (rt === "/" || n.path.startsWith(rt)) && re.test(baseOf(n.path)))
          .map((n) => ({ path: n.path, name: baseOf(n.path), dir: n.dir, size: (n.content || "").length }));
        return { ok: true, hits };
      }
      case "grepFiles": {
        const q = String(a.query || "");
        const re = a.regex ? new RegExp(q, a.caseSensitive ? "" : "i") : new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), a.caseSensitive ? "" : "i");
        const rt = norm(a.root || "/");
        const hits = [];
        for (const n of Object.values(db)) {
          if (n.dir || n.binHex || (rt !== "/" && !n.path.startsWith(rt))) continue;
          const lines = String(n.content || "").split("\n");
          lines.forEach((ln, idx) => {
            if (re.test(ln)) hits.push({ path: n.path, line: idx + 1, text: ln.trim().slice(0, 140) });
          });
        }
        return { ok: true, hits };
      }
      case "hashes": {
        const n = db[norm(a.path)];
        const content = n ? (n.content || "") : "";
        const s256 = root.PspwlkSecurity.sha256Hex(content);
        return {
          ok: true, path: a.path, size: new TextEncoder().encode(content).length,
          crc32: s256.slice(0, 8), md5: s256.slice(0, 32) + " (demo)", sha1: s256.slice(0, 40) + " (demo)",
          sha256: s256, sha512: s256 + root.PspwlkSecurity.sha256Hex(s256),
        };
      }
      case "encryptFile": {
        const p = norm(a.path);
        const n = db[p];
        if (!n || n.dir) throw new Error("Выберите файл");
        const enc = await demoEncrypt(n.content || "", a.password);
        const out = a.dst || (p + ".pmtv");
        db[out] = { path: out, dir: false, content: enc, perms: "-rw-------", owner: n.owner, mtime: Date.now() };
        if (a.deleteOrig) delete db[p];
        saveVfs();
        return { ok: true, outPath: out };
      }
      case "decryptFile": {
        const p = norm(a.path);
        const n = db[p];
        if (!n || n.dir) throw new Error("Выберите .pmtv файл");
        const plain = await demoDecrypt(n.content || "", a.password);
        const out = a.dst || (p.endsWith(".pmtv") ? p.slice(0, -5) : p + ".dec");
        db[out] = { path: out, dir: false, content: plain, perms: "-rw-rw----", owner: n.owner, mtime: Date.now() };
        if (a.deleteOrig) delete db[p];
        saveVfs();
        return { ok: true, outPath: out };
      }
      case "listZip":
        return {
          ok: true, path: a.path, archiveSize: 1842900, totalEntries: 6, totalUncompressed: 4120000, truncated: false,
          entries: [
            { name: "AndroidManifest.xml", dir: false, size: 3240, compressed: 1120, method: "DEFLATE", crc: "a1b2c3d4" },
            { name: "classes.dex", dir: false, size: 1245000, compressed: 520100, method: "DEFLATE", crc: "9f8e7d6c" },
            { name: "resources.arsc", dir: false, size: 412000, compressed: 412000, method: "STORED", crc: "11223344" },
            { name: "assets/index.html", dir: false, size: 18400, compressed: 4920, method: "DEFLATE", crc: "55667788" },
            { name: "lib/arm64-v8a/libcore.so", dir: false, size: 2420000, compressed: 890000, method: "DEFLATE", crc: "deadbeef" },
            { name: "META-INF/CERT.RSA", dir: false, size: 1360, compressed: 1020, method: "DEFLATE", crc: "cafe1234" },
          ],
        };
      case "readZipEntry":
        return {
          ok: true, entry: a.entry, decodedAxml: a.entry === "AndroidManifest.xml",
          text: a.entry === "AndroidManifest.xml"
            ? '<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android"\n  package="com.pspwlk.sample"\n  android:versionCode="1"\n  android:versionName="1.0.0">\n  <uses-permission android:name="android.permission.INTERNET"/>\n  <application android:label="SampleApp">\n    <activity android:name=".MainActivity" android:exported="true"/>\n  </application>\n</manifest>'
            : `// Demo preview of archive entry: ${a.entry}\n// On Android APK real ZipFile contents are decoded.`,
        };
      case "extractZip":
        return { ok: true, dest: a.dest || (a.path + "_extracted"), files: 6, bytes: 4120000 };
      case "createZip": {
        const out = a.outPath || "/storage/emulated/0/archive.zip";
        db[out] = { path: out, dir: false, content: "PK\x03\x04ZIP", binHex: "504b030414000000", perms: "-rw-rw----", owner: "u0_a142:media_rw", mtime: Date.now() };
        saveVfs();
        return { ok: true, path: out, files: (a.paths || []).length, size: 4096 };
      }
      case "inspectApk":
        return {
          ok: true, path: a.path, size: 1842900, totalEntries: 42,
          packageName: "com.pspwlk.mt", label: "pspwlkMT (Demo APK)", versionName: "1.0.0", versionCode: 1,
          minSdk: 24, targetSdk: 34, debuggable: false,
          permissions: ["android.permission.MANAGE_EXTERNAL_STORAGE", "android.permission.INTERNET", "android.permission.REQUEST_INSTALL_PACKAGES", "android.permission.QUERY_ALL_PACKAGES"],
          activities: ["com.pspwlk.mt.MainActivity"],
          services: [], receivers: ["com.pspwlk.mt.InstallResultReceiver"],
          certs: [{ subject: "CN=pspwlkMT, O=pspwlk", algo: "SHA256withRSA", sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", sha1: "da39a3ee5e6b4b0d3255bfef95601890afd80709", md5: "d41d8cd98f00b204e9800998ecf8427e" }],
          dex: [{ name: "classes.dex", version: "039", size: 184320, classes: 48, methods: 612, fields: 194, strings: 1840 }],
          dexHits: a.dexSearch ? [`classes.dex: Lcom/pspwlk/mt/RootShell; (matched "${a.dexSearch}")`, `classes.dex: pspwlkMT::${a.dexSearch}`] : [],
          nativeLibs: ["lib/arm64-v8a/libdemo.so (242000 B)"],
          manifestXml: '<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android"\n  package="com.pspwlk.mt"\n  android:versionCode="1"\n  android:versionName="1.0.0">\n  <uses-sdk android:minSdkVersion="24" android:targetSdkVersion="34"/>\n  <uses-permission android:name="android.permission.MANAGE_EXTERNAL_STORAGE"/>\n  <uses-permission android:name="android.permission.INTERNET"/>\n  <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES"/>\n  <application android:label="pspwlkMT" android:allowBackup="false">\n    <activity android:name="com.pspwlk.mt.MainActivity" android:exported="true"/>\n  </application>\n</manifest>',
        };
      case "sqlTables":
        return {
          ok: true, path: a.path, viaRoot: true, size: 16384,
          tables: Object.entries(DEMO_SQL).map(([name, t]) => ({ name, type: "table", rows: t.rows.length, sql: `CREATE TABLE ${name} (${t.cols.join(", ")});` })),
        };
      case "sqlQuery": {
        const sql = String(a.sql || "").toLowerCase();
        const tblName = sql.includes("bookmarks") ? "bookmarks" : "preferences";
        const t = DEMO_SQL[tblName];
        return { ok: true, readOnly: true, viaRoot: true, columns: t.cols, rows: t.rows, truncated: false };
      }
      case "listApps":
        return {
          ok: true, count: 4,
          apps: [
            { pkg: "com.pspwlk.mt", name: "pspwlkMT", version: "1.0.0", versionCode: 1, system: false, enabled: true, apkPath: "/data/app/com.pspwlk.mt/base.apk", dataDir: "/data/data/com.pspwlk.mt", apkSize: 1920000, uid: 10142 },
            { pkg: "com.termux", name: "Termux", version: "0.118.1", versionCode: 118, system: false, enabled: true, apkPath: "/data/app/com.termux/base.apk", dataDir: "/data/data/com.termux", apkSize: 98400000, uid: 10155 },
            { pkg: "com.topjohnwu.magisk", name: "Magisk", version: "28.0", versionCode: 28000, system: false, enabled: true, apkPath: "/data/app/magisk/base.apk", dataDir: "/data/data/com.topjohnwu.magisk", apkSize: 12100000, uid: 10102 },
            { pkg: "com.android.systemui", name: "System UI", version: "15", versionCode: 35, system: true, enabled: true, apkPath: "/system_ext/priv-app/SystemUI/SystemUI.apk", dataDir: "/data/data/com.android.systemui", apkSize: 64200000, uid: 10045 },
          ].filter((x) => a.filter === "all" || !a.filter || (a.filter === "user" && !x.system) || (a.filter === "system" && x.system) || (a.filter === "disabled" && !x.enabled)),
        };
      case "extractApk":
        return { ok: true, dest: `/storage/emulated/0/Download/pspwlkMT_apks/${a.pkg}.apk`, size: 1920000 };
      case "appAction":
        return { ok: true, out: `[Demo] ${a.action} applied to ${a.pkg}` };
      case "diskUsage":
        return {
          ok: true, path: a.path || "/storage/emulated/0", total: 28_400_000_000, fsTotal: 128_000_000_000, fsFree: 54_200_000_000, partial: false,
          items: [
            { name: "DCIM", path: "/storage/emulated/0/DCIM", dir: true, size: 12_400_000_000, files: 1420 },
            { name: "Download", path: "/storage/emulated/0/Download", dir: true, size: 7_900_000_000, files: 184 },
            { name: "Projects", path: "/storage/emulated/0/Projects", dir: true, size: 4_800_000_000, files: 2910 },
            { name: "Vault", path: "/storage/emulated/0/Vault", dir: true, size: 2_200_000_000, files: 27 },
            { name: "sample_app.apk", path: "/storage/emulated/0/Download/sample_app.apk", dir: false, size: 1_100_000_000, files: 1 },
          ],
        };
      case "findDuplicates":
        return {
          ok: true, scanned: 184, wastedBytes: 112,
          groups: [{ hash: "a84c2f91e04b7710", size: 112, files: ["/storage/emulated/0/Projects/config_v1.json", "/storage/emulated/0/Download/backup_copy.json"] }],
        };
      case "sysInfo":
        return {
          ok: true, device: "Web Preview (Android Demo)", android: "15 (API 35)", abi: "arm64-v8a", cores: 8,
          root: demoRoot, suInfo: "Magisk 28.0 (Demo)", kernel: "6.1.99-android14",
          batteryPct: 86, batteryTempC: 31.4,
          memTotal: 12 * 1073741824, memUsed: 5.4 * 1073741824, swapTotal: 4 * 1073741824, swapUsed: 0.6 * 1073741824,
          storageTotal: 128 * 1073741824, storageUsed: 73.8 * 1073741824,
          uptime: "up 3 days, 14:22, load average: 0.42, 0.58, 0.51",
          df: "Filesystem      Size  Used Avail Use% Mounted on\n/dev/block/dm-0 4.2G  3.8G  410M  91% /system\n/dev/block/dm-4 118G   68G   50G  58% /data\n/data/media     118G   68G   50G  58% /storage/emulated/0",
          processes: "PID   USER     RSS    NAME\n1     root     8420   /system/bin/init\n512   system   241200 system_server\n1842  u0_a142  94120  com.pspwlk.mt\n2104  root     12400  magiskd\n3011  u0_a155  48200  com.termux",
        };
      case "logcat":
        return {
          ok: true,
          text: "12-05 18:10:01.102  1842  1842 I pspwlkMT: Boot OK (v1.0.0, theme=vibe)\n12-05 18:10:01.415  1842  1860 I RootShell: su check -> uid=0(root) Magisk 28.0\n12-05 18:10:02.008  1842  1861 D ApkInspector: AXML decoder ready\n12-05 18:10:03.220  1842  1862 W WifiServer: Stopped (press Start to share files)\n12-05 18:10:04.511   512   588 E DemoTag : Sample error line for filter testing\n",
        };
      case "getprop":
        return {
          ok: true,
          text: "[ro.build.version.release]: [15]\n[ro.build.version.sdk]: [35]\n[ro.product.model]: [Pixel 9 Pro (Demo)]\n[ro.product.cpu.abi]: [arm64-v8a]\n[ro.boot.verifiedbootstate]: [orange]\n[sys.boot_completed]: [1]\n[persist.sys.locale]: [ru-RU]\n",
        };
      case "killPid":
        return { ok: true, out: `[Demo] SIGKILL sent to PID ${a.pid}` };
      case "wifiStart":
        demoWifi = true; demoWifiPort = a.port || 8787;
        return { ok: true, running: true, port: demoWifiPort, root: a.dir || "/storage/emulated/0", hasPin: Boolean(a.pin), ip: "192.168.1.42", url: `http://192.168.1.42:${demoWifiPort}/` };
      case "wifiStop":
        demoWifi = false;
        return { ok: true, running: false, port: demoWifiPort, root: "/storage/emulated/0", hasPin: false, ip: "192.168.1.42", url: "" };
      case "wifiStatus":
        return { ok: true, running: demoWifi, port: demoWifiPort, root: "/storage/emulated/0", hasPin: false, ip: "192.168.1.42", url: demoWifi ? `http://192.168.1.42:${demoWifiPort}/` : "" };
      case "execShell": {
        const c = String(a.cmd || "").trim();
        if (c === "id") return { ok: true, exitCode: 0, stdout: a.root ? "uid=0(root) gid=0(root) groups=0(root) context=u:r:magisk:s0\n" : "uid=10142(u0_a142) gid=10142(u0_a142)\n", stderr: "" };
        if (c === "su -v") return { ok: true, exitCode: 0, stdout: "28.0:MAGISKSU (Web Demo)\n", stderr: "" };
        if (c === "pwd") return { ok: true, exitCode: 0, stdout: (a.cwd || "/") + "\n", stderr: "" };
        if (c.startsWith("ls")) {
          const r = await callDemo("listDir", { path: a.cwd || "/storage/emulated/0" });
          return { ok: true, exitCode: 0, stdout: r.items.map((x) => `${x.perms}  ${x.owner.padEnd(16)}  ${String(x.size).padStart(8)}  ${x.name}`).join("\n") + "\n", stderr: "" };
        }
        if (c.startsWith("echo ")) return { ok: true, exitCode: 0, stdout: c.slice(5).replace(/^['"]|['"]$/g, "") + "\n", stderr: "" };
        if (c === "uname -a") return { ok: true, exitCode: 0, stdout: "Linux localhost 6.1.99-android14 #1 SMP PREEMPT aarch64 Android (Web Demo)\n", stderr: "" };
        if (c.startsWith("df")) return { ok: true, exitCode: 0, stdout: (await callDemo("sysInfo")).df + "\n", stderr: "" };
        if (c.startsWith("getprop")) return { ok: true, exitCode: 0, stdout: (await callDemo("getprop")).text, stderr: "" };
        if (c.startsWith("ps")) return { ok: true, exitCode: 0, stdout: (await callDemo("sysInfo")).processes + "\n", stderr: "" };
        if (c.startsWith("cat ")) {
          const target = c.slice(4).trim();
          const full = target.startsWith("/") ? target : norm((a.cwd || "/") + "/" + target);
          if (db[full] && !db[full].dir) return { ok: true, exitCode: 0, stdout: db[full].content + "\n", stderr: "" };
          return { ok: true, exitCode: 1, stdout: "", stderr: `cat: ${target}: No such file\n` };
        }
        return { ok: true, exitCode: 0, stdout: `[Web Demo shell] executed: ${c}\n(В Android APK команды выполняются реальным /system/bin/sh или su!)\n`, stderr: "" };
      }
      case "readFileBase64": {
        const p = norm(a.path);
        const node = db[p];
        if (!node || node.dir) throw new Error("Файл не найден: " + p);
        const raw = node.content || "";
        const bytes = new TextEncoder().encode(raw);
        let bin = "";
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        return { ok: true, base64: btoa(bin), size: bytes.length };
      }
      case "installApkUpdate":
        return { ok: false, error: "Нативная установка APK доступна только внутри установленного Android-приложения pspwlkMT. В веб-превью скачайте pspwlkMT.apk напрямую." };
      case "runCode":
        return { ok: true, exitCode: 0, stdout: `[Web Demo] Запуск ${a.lang} доступен напрямую на Android APK (JavaScript и HTML/Markdown запускаются прямо здесь в браузере!).\n`, stderr: "" };
      default:
        return { ok: true };
    }
  }

  function getEnv() {
    if (isNative) {
      try { return JSON.parse(window.PspwlkNative.getEnvInfo()); } catch (_) {}
    }
    const cfg = window.PSPWLK_CONFIG || {};
    return {
      native: false,
      versionName: cfg.version || "1.0.0",
      versionCode: Number(cfg.versionCode) || 1,
      packageName: cfg.packageName || "com.pspwlk.mt",
      sdk: 35,
      device: "Web Preview (Demo FS)",
      storageGranted: true,
      rootGranted: demoRoot,
      hasSuBinary: true,
      suInfo: "Web Demo",
      sdcard: "/storage/emulated/0",
    };
  }

  function getPref(key, fb = "") {
    if (isNative && window.PspwlkNative.getPref) {
      try { return window.PspwlkNative.getPref(key, fb); } catch (_) {}
    }
    try { const v = localStorage.getItem("pmt_pref_" + key); return v !== null ? v : fb; } catch (_) { return fb; }
  }

  function setPref(key, val) {
    if (isNative && window.PspwlkNative.setPref) {
      try { window.PspwlkNative.setPref(key, val); return; } catch (_) {}
    }
    try {
      if (val === null || val === undefined) localStorage.removeItem("pmt_pref_" + key);
      else localStorage.setItem("pmt_pref_" + key, String(val));
    } catch (_) {}
  }

  function haptic(ms = 14) {
    if (isNative && window.PspwlkNative.haptic) {
      try { window.PspwlkNative.haptic(ms); } catch (_) {}
    }
  }

  function copyText(text) {
    if (isNative && window.PspwlkNative.copyText) {
      try { window.PspwlkNative.copyText(String(text)); return; } catch (_) {}
    }
    try { navigator.clipboard.writeText(String(text)); } catch (_) {}
  }

  function requestStoragePermission() {
    if (isNative && window.PspwlkNative.requestStoragePermission) {
      window.PspwlkNative.requestStoragePermission();
    }
  }

  root.PspwlkBridge = {
    isNative,
    getEnv,
    call: (method, args) => (isNative ? callNative(method, args) : callDemo(method, args)),
    getPref,
    setPref,
    haptic,
    copyText,
    requestStoragePermission,
    resetDemoVfs: () => { vfs = buildSeedVfs(); saveVfs(); },
  };
})(typeof window !== "undefined" ? window : globalThis);
