/**
 * pspwlkMT — Fast Offline Syntax Highlighter (22 languages), Code Formatters & Project Templates
 * Zero external CDN dependencies — works 100% offline inside WebView!
 */
(function (root) {
  "use strict";

  const EXT_MAP = {
    py: "python", pyw: "python",
    js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript",
    ts: "typescript", tsx: "typescript",
    html: "html", htm: "html", svg: "xml",
    xml: "xml", plist: "xml", xsd: "xml", gradle: "groovy",
    css: "css", scss: "css", less: "css",
    java: "java", kt: "kotlin", kts: "kotlin",
    c: "c", h: "c", cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp",
    cs: "csharp", go: "go", rs: "rust",
    sh: "bash", bash: "bash", zsh: "bash", rc: "bash",
    smali: "smali",
    json: "json", jsonc: "json",
    yml: "yaml", yaml: "yaml",
    sql: "sql",
    md: "markdown", markdown: "markdown",
    prop: "ini", ini: "ini", cfg: "ini", conf: "ini", env: "ini", toml: "ini",
    lua: "lua", php: "php", diff: "diff", patch: "diff",
    txt: "plain", log: "log",
  };

  const LANGUAGES = [
    "plain", "python", "javascript", "typescript", "html", "css",
    "java", "kotlin", "c", "cpp", "csharp", "go", "rust",
    "bash", "smali", "xml", "json", "yaml", "sql", "markdown",
    "ini", "lua", "php", "diff", "log",
  ];

  const KW = {
    python: "False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case self print len range dict list set tuple int str float bool",
    javascript: "async await break case catch class const continue debugger default delete do else enum export extends false finally for from function get if import in instanceof let new null of return set static super switch this throw true try typeof undefined var void while with yield console window document Promise Array Object JSON Math",
    typescript: "abstract any as async await boolean break case catch class const continue declare default delete do else enum export extends false finally for from function get if implements import in infer instanceof interface keyof let module namespace never new null number object of package private protected public readonly return set static string super switch symbol this throw true try type typeof undefined unique unknown var void while with yield",
    java: "abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long native new null package private protected public return short static strictfp super switch synchronized this throw throws transient true false try void volatile while String System Override",
    kotlin: "abstract actual annotation as break by catch class companion const constructor continue crossinline data do dynamic else enum expect external false final finally for fun get if import in infix init inline inner interface internal is lateinit noinline null object open operator out override package private protected public reified return sealed set super suspend tailrec this throw true try typealias typeof val var vararg when where while Int Long String Boolean Unit Any List Map",
    c: "auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while NULL true false size_t uint8_t uint32_t int32_t include define ifdef ifndef endif pragma printf malloc free",
    cpp: "alignas alignof auto bool break case catch char class const constexpr continue decltype default delete do double dynamic_cast else enum explicit export extern false float for friend goto if inline int long mutable namespace new noexcept nullptr operator private protected public register reinterpret_cast return short signed sizeof static static_assert static_cast struct switch template this throw true try typedef typeid typename union unsigned using virtual void volatile while std string vector map cout cin endl",
    csharp: "abstract as base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using virtual void volatile while async await var",
    go: "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var true false nil iota int int64 string bool byte rune error fmt make len append",
    rust: "as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while i32 i64 u8 u32 u64 usize f64 bool str String Vec Option Result Some None Ok Err println",
    bash: "if then else elif fi for while until do done case esac in function select time export local readonly declare unset return exit break continue shift trap eval exec source echo printf cd pwd ls cp mv rm mkdir rmdir chmod chown chcon grep sed awk cat head tail find sort uniq su mount pm am toybox busybox true false",
    smali: "class super source implements field method end registers locals param prologue line goto if-eq if-ne if-lt if-ge if-gt if-le if-eqz if-nez const const-string const-wide move move-result move-result-object return return-void return-object invoke-virtual invoke-super invoke-direct invoke-static invoke-interface new-instance iget iput sget sput aget aput check-cast instance-of throw try_start try_end catch annotation public private protected static final synthetic constructor bridge",
    sql: "SELECT FROM WHERE AND OR NOT IN IS NULL AS JOIN LEFT RIGHT INNER OUTER FULL ON GROUP BY HAVING ORDER ASC DESC LIMIT OFFSET INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE VIEW INDEX DROP ALTER ADD COLUMN PRIMARY KEY FOREIGN REFERENCES UNIQUE DEFAULT CHECK PRAGMA EXPLAIN WITH UNION ALL DISTINCT COUNT SUM AVG MIN MAX CASE WHEN THEN ELSE END BEGIN COMMIT ROLLBACK AUTOINCREMENT INTEGER TEXT REAL BLOB",
    lua: "and break do else elseif end false for function goto if in local nil not or repeat return then true until while print pairs ipairs require table string math",
    php: "abstract and array as break callable case catch class clone const continue declare default die do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum eval exit extends final finally fn for foreach function global goto if implements include instanceof interface isset list match namespace new or print private protected public readonly require return static switch throw trait try unset use var while xor yield true false null",
    groovy: "as assert break case catch class const continue def default do else enum extends false finally for goto if implements import in instanceof interface new null package return super switch this throw throws trait true try while plugins android dependencies implementation buildTypes defaultConfig",
  };

  const KW_SETS = {};
  for (const [lang, list] of Object.entries(KW)) {
    KW_SETS[lang] = new Set(list.split(" "));
  }

  function detectLang(filename) {
    const base = String(filename || "").split("/").pop().toLowerCase();
    if (base === "build.prop" || base === "local.prop" || base === "default.prop") return "ini";
    if (base === "dockerfile" || base === "makefile") return "bash";
    if (base.endsWith(".blade.php")) return "php";
    const dot = base.lastIndexOf(".");
    if (dot < 0) return "plain";
    const ext = base.slice(dot + 1);
    return EXT_MAP[ext] || "plain";
  }

  function esc(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function highlight(code, lang) {
    const src = String(code || "");
    if (!src) return "";
    // Avoid freezing low-end devices on gigantic single files
    if (src.length > 220000 || lang === "plain") return esc(src);

    if (lang === "html" || lang === "xml") return highlightXml(src);
    if (lang === "json") return highlightJson(src);
    if (lang === "css") return highlightCss(src);
    if (lang === "ini") return highlightIni(src);
    if (lang === "yaml") return highlightYaml(src);
    if (lang === "markdown") return highlightMd(src);
    if (lang === "diff") return highlightDiff(src);
    if (lang === "log") return highlightLog(src);
    return highlightGeneric(src, lang);
  }

  function highlightXml(s) {
    return esc(s).replace(
      /(&lt;!--[\s\S]*?--&gt;)|(&lt;\/?)([\w:.-]+)((?:[^&]|&(?!gt;))*?)(\/?&gt;)/g,
      (_, cmt, open, tag, attrs, close) => {
        if (cmt) return `<span class="tok-cmt">${cmt}</span>`;
        const aHtml = attrs.replace(/([\w:.-]+)(=)(&quot;[^&]*&quot;|"[^"]*"|'[^']*')/g,
          '<span class="tok-attr">$1</span>$2<span class="tok-str">$3</span>');
        return `<span class="tok-pun">${open}</span><span class="tok-tag">${tag}</span>${aHtml}<span class="tok-pun">${close}</span>`;
      }
    );
  }

  function highlightJson(s) {
    return esc(s).replace(
      /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g,
      (m, str, colon, lit, num) => {
        if (str) return colon ? `<span class="tok-attr">${str}</span>${colon}` : `<span class="tok-str">${str}</span>`;
        if (lit) return `<span class="tok-kw">${lit}</span>`;
        if (num) return `<span class="tok-num">${num}</span>`;
        return m;
      }
    );
  }

  function highlightCss(s) {
    return esc(s).replace(
      /(\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(#(?:[0-9a-fA-F]{3,8})\b)|(@[\w-]+)|([\w-]+)(\s*:)|(\b\d+(?:\.\d+)?(?:px|em|rem|vh|vw|%|s|ms|deg|fr)?\b)/g,
      (m, cmt, str, hex, at, prop, col, num) => {
        if (cmt) return `<span class="tok-cmt">${cmt}</span>`;
        if (str) return `<span class="tok-str">${str}</span>`;
        if (hex) return `<span class="tok-num">${hex}</span>`;
        if (at) return `<span class="tok-kw">${at}</span>`;
        if (prop) return `<span class="tok-attr">${prop}</span>${col}`;
        if (num) return `<span class="tok-num">${num}</span>`;
        return m;
      }
    );
  }

  function highlightIni(s) {
    return esc(s).split("\n").map((ln) => {
      if (/^\s*[#;]/.test(ln)) return `<span class="tok-cmt">${ln}</span>`;
      if (/^\s*\[.*\]\s*$/.test(ln)) return `<span class="tok-tag">${ln}</span>`;
      const eq = ln.indexOf("=");
      if (eq > 0) {
        const k = ln.slice(0, eq);
        const v = ln.slice(eq + 1);
        return `<span class="tok-attr">${k}</span><span class="tok-pun">=</span><span class="tok-str">${v}</span>`;
      }
      return ln;
    }).join("\n");
  }

  function highlightYaml(s) {
    return esc(s).split("\n").map((ln) => {
      if (/^\s*#/.test(ln)) return `<span class="tok-cmt">${ln}</span>`;
      return ln.replace(/^(\s*-?\s*)([\w.-]+)(:)(.*)$/, (_, pre, k, col, rest) => {
        const val = rest.replace(/\b(true|false|null)\b/g, '<span class="tok-kw">$1</span>')
          .replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/g, '<span class="tok-str">$1</span>');
        return `${pre}<span class="tok-attr">${k}</span><span class="tok-pun">${col}</span>${val}`;
      });
    }).join("\n");
  }

  function highlightMd(s) {
    return esc(s).split("\n").map((ln) => {
      if (/^\s*#{1,6}\s/.test(ln)) return `<span class="tok-tag">${ln}</span>`;
      if (/^\s*```/.test(ln)) return `<span class="tok-cmt">${ln}</span>`;
      if (/^\s*&gt;/.test(ln)) return `<span class="tok-cmt">${ln}</span>`;
      return ln
        .replace(/(`[^`]+`)/g, '<span class="tok-fn">$1</span>')
        .replace(/(\*\*[^*]+\*\*)/g, '<span class="tok-kw">$1</span>');
    }).join("\n");
  }

  function highlightDiff(s) {
    return esc(s).split("\n").map((ln) => {
      if (ln.startsWith("+++") || ln.startsWith("---")) return `<span class="tok-attr">${ln}</span>`;
      if (ln.startsWith("@@")) return `<span class="tok-kw">${ln}</span>`;
      if (ln.startsWith("+")) return `<span class="tok-add">${ln}</span>`;
      if (ln.startsWith("-")) return `<span class="tok-del">${ln}</span>`;
      return ln;
    }).join("\n");
  }

  function highlightLog(s) {
    return esc(s).split("\n").map((ln) => {
      if (/\s[EF]\s|\s[EF]\/|FATAL|ERROR|Exception/.test(ln)) return `<span class="tok-del">${ln}</span>`;
      if (/\sW\s|\sW\/|WARN/.test(ln)) return `<span class="tok-num">${ln}</span>`;
      if (/\sI\s|\sI\//.test(ln)) return `<span class="tok-fn">${ln}</span>`;
      return ln;
    }).join("\n");
  }

  function highlightGeneric(src, lang) {
    const kwSet = KW_SETS[lang] || KW_SETS.javascript;
    const isSql = lang === "sql";
    const hashCmt = lang === "python" || lang === "bash" || lang === "smali" || lang === "php";
    const dashCmt = lang === "sql" || lang === "lua";

    const out = [];
    const n = src.length;
    let i = 0;
    while (i < n) {
      const ch = src[i];
      const next = src[i + 1] || "";

      // Comments
      if (hashCmt && ch === "#") {
        let j = src.indexOf("\n", i); if (j < 0) j = n;
        out.push(`<span class="tok-cmt">${esc(src.slice(i, j))}</span>`);
        i = j; continue;
      }
      if (!hashCmt && ch === "/" && next === "/") {
        let j = src.indexOf("\n", i); if (j < 0) j = n;
        out.push(`<span class="tok-cmt">${esc(src.slice(i, j))}</span>`);
        i = j; continue;
      }
      if (!hashCmt && ch === "/" && next === "*") {
        let j = src.indexOf("*/", i + 2); j = j < 0 ? n : j + 2;
        out.push(`<span class="tok-cmt">${esc(src.slice(i, j))}</span>`);
        i = j; continue;
      }
      if (dashCmt && ch === "-" && next === "-") {
        let j = src.indexOf("\n", i); if (j < 0) j = n;
        out.push(`<span class="tok-cmt">${esc(src.slice(i, j))}</span>`);
        i = j; continue;
      }

      // Python triple strings
      if (lang === "python" && (ch === '"' || ch === "'") && src[i + 1] === ch && src[i + 2] === ch) {
        const q3 = ch + ch + ch;
        let j = src.indexOf(q3, i + 3); j = j < 0 ? n : j + 3;
        out.push(`<span class="tok-str">${esc(src.slice(i, j))}</span>`);
        i = j; continue;
      }

      // Strings
      if (ch === '"' || ch === "'" || (ch === "`" && (lang === "javascript" || lang === "typescript" || lang === "go" || lang === "bash"))) {
        let j = i + 1;
        while (j < n && src[j] !== ch) {
          if (src[j] === "\\") j++;
          j++;
        }
        if (j < n) j++;
        out.push(`<span class="tok-str">${esc(src.slice(i, j))}</span>`);
        i = j; continue;
      }

      // Annotations / directives / C preprocessor
      if ((ch === "@" && /[a-zA-Z_]/.test(next)) || (ch === "." && lang === "smali" && /[a-z]/.test(next)) || (ch === "#" && (lang === "c" || lang === "cpp"))) {
        let j = i + 1;
        while (j < n && /[\w-]/.test(src[j])) j++;
        out.push(`<span class="tok-tag">${esc(src.slice(i, j))}</span>`);
        i = j; continue;
      }

      // Smali registers & type descriptors
      if (lang === "smali" && (ch === "v" || ch === "p") && /\d/.test(next) && (i === 0 || !/\w/.test(src[i - 1]))) {
        let j = i + 1;
        while (j < n && /\d/.test(src[j])) j++;
        out.push(`<span class="tok-attr">${esc(src.slice(i, j))}</span>`);
        i = j; continue;
      }
      if (lang === "smali" && ch === "L" && /[a-zA-Z]/.test(next)) {
        let j = i + 1;
        while (j < n && /[\w/$]/.test(src[j])) j++;
        if (src[j] === ";") {
          out.push(`<span class="tok-type">${esc(src.slice(i, j + 1))}</span>`);
          i = j + 1; continue;
        }
      }

      // Bash / PHP $vars
      if ((lang === "bash" || lang === "php") && ch === "$" && /[\w{]/.test(next)) {
        let j = i + 1;
        if (src[j] === "{") { while (j < n && src[j] !== "}") j++; if (j < n) j++; }
        else { while (j < n && /\w/.test(src[j])) j++; }
        out.push(`<span class="tok-attr">${esc(src.slice(i, j))}</span>`);
        i = j; continue;
      }

      // Numbers
      if (/\d/.test(ch) && (i === 0 || !/[a-zA-Z_$]/.test(src[i - 1]))) {
        let j = i + 1;
        while (j < n && /[0-9a-fA-FxXoObB._]/.test(src[j])) j++;
        out.push(`<span class="tok-num">${esc(src.slice(i, j))}</span>`);
        i = j; continue;
      }

      // Identifiers & keywords
      if (/[a-zA-Z_]/.test(ch)) {
        let j = i + 1;
        while (j < n && (lang === "smali" ? /[\w/-]/.test(src[j]) : /\w/.test(src[j]))) j++;
        const word = src.slice(i, j);
        const testW = isSql ? word.toUpperCase() : word;
        if (kwSet.has(testW)) {
          out.push(`<span class="tok-kw">${esc(word)}</span>`);
        } else if (src[j] === "(") {
          out.push(`<span class="tok-fn">${esc(word)}</span>`);
        } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word) && word.length > 1) {
          out.push(`<span class="tok-type">${esc(word)}</span>`);
        } else {
          out.push(esc(word));
        }
        i = j; continue;
      }

      out.push(esc(ch));
      i++;
    }
    return out.join("");
  }

  /** Lightweight offline code formatters. */
  function formatCode(code, lang) {
    const s = String(code || "");
    if (lang === "json") {
      return JSON.stringify(JSON.parse(s), null, 2);
    }
    if (lang === "xml" || lang === "html") {
      const cleaned = s.replace(/>\s*</g, ">\n<").trim();
      let pad = 0;
      return cleaned.split("\n").map((ln) => {
        ln = ln.trim();
        if (/^<\/\w/.test(ln)) pad = Math.max(0, pad - 1);
        const out = "  ".repeat(pad) + ln;
        if (/^<\w[^>]*[^/]>.*$/.test(ln) && !/<\/\w+>$/.test(ln) && !/^<(meta|link|br|hr|img|input)\b/i.test(ln)) pad++;
        return out;
      }).join("\n");
    }
    if (lang === "sql") {
      return s
        .replace(/\b(select|from|where|and|or|order by|group by|having|limit|join|left join|inner join|insert into|values|update|set|delete from|create table)\b/gi,
          (m) => m.toUpperCase())
        .replace(/\s+(FROM|WHERE|ORDER BY|GROUP BY|HAVING|LIMIT|LEFT JOIN|INNER JOIN|JOIN|SET|VALUES)\b/g, "\n$1");
    }
    // Generic brace/whitespace normalizer
    return s.split("\n").map((l) => l.replace(/[ \t]+$/, "")).join("\n");
  }

  const TEMPLATES = [
    { id: "py", label: "Python 3 скрипт", ext: "py", lang: "python", code: "#!/usr/bin/env python3\n# Created in pspwlkMT IDE\n\ndef main() -> None:\n    items = [\"root\", \"explorer\", \"ide\", \"vault\"]\n    for i, name in enumerate(items, 1):\n        print(f\"{i}. pspwlkMT :: {name}\")\n\nif __name__ == \"__main__\":\n    main()\n" },
    { id: "js", label: "JavaScript (ES2024)", ext: "js", lang: "javascript", code: "// Created in pspwlkMT IDE — press ▶ Run to execute!\nconst fib = (n) => (n <= 1 ? n : fib(n - 1) + fib(n - 2));\nfor (let i = 0; i <= 10; i++) {\n  console.log(`fib(${i}) = ${fib(i)}`);\n}\n" },
    { id: "html", label: "HTML5 + CSS + JS (Live Preview)", ext: "html", lang: "html", code: "<!doctype html>\n<html lang=\"ru\">\n<head>\n  <meta charset=\"utf-8\">\n  <title>pspwlkMT App</title>\n  <style>\n    body { background:#090b14; color:#e5e7eb; font-family:system-ui; display:grid; place-items:center; min-height:100vh; margin:0; }\n    .card { padding:28px; border-radius:18px; background:rgba(255,255,255,.06); border:1px solid #22d3ee66; text-align:center; }\n    button { background:linear-gradient(90deg,#22d3ee,#a855f7); color:#090b14; font-weight:700; border:0; padding:10px 18px; border-radius:10px; cursor:pointer; }\n  </style>\n</head>\n<body>\n  <div class=\"card\">\n    <h1>⚡ Hello from pspwlkMT</h1>\n    <p id=\"cnt\">Нажатий: 0</p>\n    <button onclick=\"tap()\">Нажми меня</button>\n  </div>\n  <script>\n    let n = 0;\n    function tap(){ document.getElementById('cnt').textContent = 'Нажатий: ' + (++n); }\n  </script>\n</body>\n</html>\n" },
    { id: "sh", label: "Android Root / Bash скрипт", ext: "sh", lang: "bash", code: "#!/system/bin/sh\n# pspwlkMT Shell Script\necho \"User: $(id)\"\necho \"Android: $(getprop ro.build.version.release) (SDK $(getprop ro.build.version.sdk))\"\necho \"Device: $(getprop ro.product.model)\"\ndf -h /data /storage/emulated/0 2>/dev/null\n" },
    { id: "cpp", label: "C++20 программа", ext: "cpp", lang: "cpp", code: "#include <iostream>\n#include <vector>\n\nint main() {\n    std::vector<int> nums = {1, 2, 3, 5, 8, 13};\n    int sum = 0;\n    for (int x : nums) sum += x;\n    std::cout << \"Sum = \" << sum << std::endl;\n    return 0;\n}\n" },
    { id: "kt", label: "Kotlin класс", ext: "kt", lang: "kotlin", code: "package com.pspwlk.demo\n\ndata class Node(val path: String, val size: Long, val isDir: Boolean)\n\nfun main() {\n    val list = listOf(Node(\"/system\", 0, true), Node(\"/sdcard/app.apk\", 2_450_000, false))\n    list.forEach { println(\"${it.path} (${it.size} B)\") }\n}\n" },
    { id: "java", label: "Java класс", ext: "java", lang: "java", code: "public class Main {\n    public static void main(String[] args) {\n        System.out.println(\"Hello from pspwlkMT!\");\n    }\n}\n" },
    { id: "rs", label: "Rust main.rs", ext: "rs", lang: "rust", code: "fn main() {\n    let langs = [\"Rust\", \"Kotlin\", \"Python\", \"Smali\"];\n    for (i, l) in langs.iter().enumerate() {\n        println!(\"{}: {}\", i + 1, l);\n    }\n}\n" },
    { id: "go", label: "Go main.go", ext: "go", lang: "go", code: "package main\n\nimport \"fmt\"\n\nfunc main() {\n\tfmt.Println(\"pspwlkMT Go template ready!\")\n}\n" },
    { id: "smali", label: "Smali класс (DEX)", ext: "smali", lang: "smali", code: ".class public Lcom/example/Hello;\n.super Ljava/lang/Object;\n.source \"Hello.java\"\n\n.method public static getTag()Ljava/lang/String;\n    .registers 1\n    const-string v0, \"pspwlkMT\"\n    return-object v0\n.end method\n" },
    { id: "sql", label: "SQL запрос", ext: "sql", lang: "sql", code: "SELECT name, type\nFROM sqlite_master\nWHERE type = 'table'\nORDER BY name ASC\nLIMIT 50;\n" },
    { id: "json", label: "JSON конфиг", ext: "json", lang: "json", code: "{\n  \"app\": \"pspwlkMT\",\n  \"version\": \"1.0.0\",\n  \"features\": [\"root\", \"dual-pane\", \"ide\", \"vault\", \"ota\"]\n}\n" },
  ];

  root.PspwlkSyntax = {
    LANGUAGES,
    TEMPLATES,
    detectLang,
    highlight,
    formatCode,
    esc,
  };
})(typeof window !== "undefined" ? window : globalThis);
