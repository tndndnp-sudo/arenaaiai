/**
 * Iskra Local AI — Safe Deterministic Offline Tools (zero eval / zero Function)
 */
(function (root) {
  "use strict";

  function fmtNum(n) {
    if (!Number.isFinite(n)) return String(n);
    if (Math.abs(n) < 1e-12) return "0";
    if (Number.isInteger(n) && Math.abs(n) < 1e15) {
      return n.toLocaleString("ru-RU").replace(/\u00a0/g, " ");
    }
    const rounded = Number(n.toPrecision(10));
    return String(rounded).replace(".", ",");
  }

  function fmtNumPlain(n) {
    if (!Number.isFinite(n)) return String(n);
    if (Math.abs(n) < 1e-12) return "0";
    if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
    return String(Number(n.toPrecision(8)));
  }

  // ---------- Safe Recursive-Descent Math Evaluator ----------
  function tokenizeMath(expr) {
    const tokens = [];
    let i = 0;
    const s = expr;
    while (i < s.length) {
      const ch = s[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (/[0-9.]/.test(ch)) {
        let num = "";
        let dots = 0;
        while (i < s.length && /[0-9.]/.test(s[i])) {
          if (s[i] === ".") dots++;
          if (dots > 1) return null;
          num += s[i++];
        }
        if (i < s.length && (s[i] === "e" || s[i] === "E") && /[0-9+-]/.test(s[i + 1] || "")) {
          num += s[i++];
          if (s[i] === "+" || s[i] === "-") num += s[i++];
          while (i < s.length && /[0-9]/.test(s[i])) num += s[i++];
        }
        const val = Number(num);
        if (Number.isNaN(val)) return null;
        tokens.push({ t: "num", v: val });
        continue;
      }
      if (/[a-zA-Zπ√]/.test(ch)) {
        if (ch === "√") {
          tokens.push({ t: "id", v: "sqrt" });
          i++;
          continue;
        }
        if (ch === "π") {
          tokens.push({ t: "num", v: Math.PI });
          i++;
          continue;
        }
        let id = "";
        while (i < s.length && /[a-zA-Z0-9_]/.test(s[i])) id += s[i++];
        const low = id.toLowerCase();
        if (low === "pi") tokens.push({ t: "num", v: Math.PI });
        else if (low === "e") tokens.push({ t: "num", v: Math.E });
        else if (low === "deg") {
          tokens.push({ t: "op", v: "*" });
          tokens.push({ t: "num", v: Math.PI / 180 });
        } else if (low === "mod") {
          tokens.push({ t: "op", v: "%" });
        } else if (["sqrt", "abs", "sin", "cos", "tan", "tg", "ctg", "asin", "acos", "atan",
                    "log", "log10", "log2", "ln", "exp", "round", "floor", "ceil", "cbrt"].includes(low)) {
          tokens.push({ t: "id", v: low });
        } else {
          return null;
        }
        continue;
      }
      if (ch === "*" && s[i + 1] === "*") {
        tokens.push({ t: "op", v: "^" });
        i += 2;
        continue;
      }
      if ("+-*/^%()!".includes(ch)) {
        tokens.push({ t: ch === "(" || ch === ")" ? ch : "op", v: ch });
        i++;
        continue;
      }
      return null;
    }
    return tokens;
  }

  function factorial(n) {
    if (!Number.isInteger(n) || n < 0 || n > 170) throw new Error("Факториал определён для целых чисел от 0 до 170");
    let r = 1;
    for (let i = 2; i <= n; i++) r *= i;
    return r;
  }

  function applyFunc(name, arg) {
    switch (name) {
      case "sqrt": if (arg < 0) throw new Error("Корень из отрицательного числа"); return Math.sqrt(arg);
      case "cbrt": return Math.cbrt(arg);
      case "abs": return Math.abs(arg);
      case "sin": return Math.sin(arg);
      case "cos": return Math.cos(arg);
      case "tan":
      case "tg": return Math.tan(arg);
      case "ctg": return 1 / Math.tan(arg);
      case "asin": return Math.asin(arg);
      case "acos": return Math.acos(arg);
      case "atan": return Math.atan(arg);
      case "log":
      case "log10": if (arg <= 0) throw new Error("Логарифм определён для x > 0"); return Math.log10(arg);
      case "log2": if (arg <= 0) throw new Error("Логарифм определён для x > 0"); return Math.log2(arg);
      case "ln": if (arg <= 0) throw new Error("Логарифм определён для x > 0"); return Math.log(arg);
      case "exp": return Math.exp(arg);
      case "round": return Math.round(arg);
      case "floor": return Math.floor(arg);
      case "ceil": return Math.ceil(arg);
      default: throw new Error("Неизвестная функция");
    }
  }

  function safeEvalMath(rawExpr) {
    let expr = rawExpr
      .replace(/,/g, ".")
      .replace(/[×·✕]/g, "*")
      .replace(/[÷:]/g, "/")
      .replace(/[−–—]/g, "-")
      .replace(/²/g, "^2")
      .replace(/³/g, "^3")
      .replace(/⁴/g, "^4")
      .replace(/корень\s+из\s+/gi, "sqrt ")
      .replace(/квадратный\s+корень\s+из\s+/gi, "sqrt ")
      .replace(/\s+в\s+квадрате/gi, "^2")
      .replace(/\s+в\s+кубе/gi, "^3")
      .replace(/\s+в\s+степени\s+/gi, "^")
      .replace(/\s+умножить\s+на\s+/gi, "*")
      .replace(/\s+разделить\s+на\s+/gi, "/")
      .replace(/\s+поделить\s+на\s+/gi, "/")
      .replace(/\s+плюс\s+/gi, "+")
      .replace(/\s+минус\s+/gi, "-")
      .replace(/град(?:усов|уса|ус)?|°/gi, " deg ")
      .trim();

    const tokens = tokenizeMath(expr);
    if (!tokens || tokens.length === 0) return null;
    // Require at least one operator, function, or factorial (don't hijack bare numbers like "42")
    const hasOp = tokens.some((tk) => tk.t === "op" || tk.t === "id");
    if (!hasOp) return null;

    let pos = 0;
    const peek = () => tokens[pos];
    const consume = () => tokens[pos++];

    function parseExpr() {
      let left = parseTerm();
      while (peek() && peek().t === "op" && (peek().v === "+" || peek().v === "-")) {
        const op = consume().v;
        const right = parseTerm();
        left = op === "+" ? left + right : left - right;
      }
      return left;
    }

    function parseTerm() {
      let left = parseUnary();
      while (peek() && peek().t === "op" && (peek().v === "*" || peek().v === "/" || peek().v === "%")) {
        const op = consume().v;
        const right = parseUnary();
        if (op === "*") left *= right;
        else if (op === "/") {
          if (right === 0) throw new Error("Деление на ноль!");
          left /= right;
        } else {
          if (right === 0) throw new Error("Деление по модулю на ноль!");
          left %= right;
        }
      }
      return left;
    }

    function parseUnary() {
      if (peek() && peek().t === "op" && (peek().v === "+" || peek().v === "-")) {
        const op = consume().v;
        const val = parseUnary();
        return op === "-" ? -val : val;
      }
      return parsePower();
    }

    function parsePower() {
      let base = parsePostfix();
      if (peek() && peek().t === "op" && peek().v === "^") {
        consume();
        const exp = parseUnary();
        base = Math.pow(base, exp);
      }
      return base;
    }

    function parsePostfix() {
      let val = parsePrimary();
      while (peek() && peek().t === "op" && peek().v === "!") {
        consume();
        val = factorial(val);
      }
      return val;
    }

    function parsePrimary() {
      const tk = peek();
      if (!tk) throw new Error("Неожиданный конец выражения");
      if (tk.t === "num") {
        consume();
        // Implicit multiplication: e.g. 2(3+4) or 2sqrt(9)
        if (peek() && (peek().t === "(" || peek().t === "id")) {
          return tk.v * parsePrimary();
        }
        return tk.v;
      }
      if (tk.t === "id") {
        const fn = consume().v;
        let arg;
        if (peek() && peek().t === "(") {
          consume();
          arg = parseExpr();
          if (!peek() || peek().t !== ")") throw new Error("Не закрыта скобка");
          consume();
        } else {
          arg = parseUnary();
        }
        return applyFunc(fn, arg);
      }
      if (tk.t === "(") {
        consume();
        const val = parseExpr();
        if (!peek() || peek().t !== ")") throw new Error("Не закрыта скобка");
        consume();
        return val;
      }
      throw new Error("Некорректный синтаксис");
    }

    const result = parseExpr();
    if (pos !== tokens.length) return null;
    if (!Number.isFinite(result)) throw new Error("Результат вышел за пределы диапазона");
    return { expr, result };
  }

  // ---------- Linear & Quadratic Equation Solver ----------
  function parsePolySide(side) {
    // Returns [a, b, c] for a*x^2 + b*x + c
    let s = side
      .replace(/\s+/g, "")
      .replace(/,/g, ".")
      .replace(/[−–—]/g, "-")
      .replace(/х/gi, "x") // Russian х -> Latin x
      .replace(/x²/gi, "x^2")
      .replace(/x\*\*2/gi, "x^2")
      .replace(/\*/g, "");
    if (!s) return null;
    if (s[0] !== "+" && s[0] !== "-") s = "+" + s;
    const termRe = /([+-](?:(?:\d+(?:\.\d+)?)(?:x(?:\^2)?)?|x(?:\^2)?))/gi;
    const matches = s.match(termRe);
    if (!matches || matches.join("") !== s) return null;
    let a = 0, b = 0, c = 0;
    for (const raw of matches) {
      const m = raw.toLowerCase();
      if (m.endsWith("x^2")) {
        const coef = m.slice(0, -3);
        a += coef === "+" ? 1 : coef === "-" ? -1 : Number(coef);
      } else if (m.endsWith("x")) {
        const coef = m.slice(0, -1);
        b += coef === "+" ? 1 : coef === "-" ? -1 : Number(coef);
      } else {
        c += Number(m);
      }
    }
    if ([a, b, c].some((v) => Number.isNaN(v))) return null;
    return [a, b, c];
  }

  function trySolveEquation(text) {
    let cleaned = text
      .replace(/^(?:реши(?:\s+уравнение)?|solve(?:\s+equation)?|уравнение|найди\s+[xх])[:\s]*/i, "")
      .replace(/[?!.]+$/, "")
      .trim();
    const parts = cleaned.split("=");
    if (parts.length !== 2) return null;
    if (!/[xх]/i.test(cleaned)) return null;
    const L = parsePolySide(parts[0]);
    const R = parsePolySide(parts[1]);
    if (!L || !R) return null;

    const a = L[0] - R[0];
    const b = L[1] - R[1];
    const c = L[2] - R[2];

    if (Math.abs(a) < 1e-12) {
      if (Math.abs(b) < 1e-12) {
        return {
          tool: "Уравнение",
          answer: Math.abs(c) < 1e-12
            ? `Уравнение \`${cleaned}\` имеет **бесконечно много решений** (тождество \`0 = 0\`).`
            : `Уравнение \`${cleaned}\` **не имеет решений** (противоречие).`,
        };
      }
      const x = -c / b;
      return {
        tool: "Уравнение",
        answer:
          `Решаем линейное уравнение \`${cleaned}\`:\n\n` +
          `1. Приводим к виду \`${fmtNumPlain(b)}x = ${fmtNumPlain(-c)}\`\n` +
          `2. Делим на \`${fmtNumPlain(b)}\`:\n\n` +
          `**Ответ:** \`x = ${fmtNum(x)}\``,
      };
    }

    const D = b * b - 4 * a * c;
    let body =
      `Решаем квадратное уравнение \`${cleaned}\`:\n\n` +
      `- Коэффициенты: \`a = ${fmtNumPlain(a)}\`, \`b = ${fmtNumPlain(b)}\`, \`c = ${fmtNumPlain(c)}\`\n` +
      `- Дискриминант: \`D = b² − 4ac = ${fmtNumPlain(D)}\`\n\n`;

    if (D > 1e-12) {
      const sd = Math.sqrt(D);
      const x1 = (-b - sd) / (2 * a);
      const x2 = (-b + sd) / (2 * a);
      body += `**Два корня:** \`x₁ = ${fmtNum(x1)}\`, \`x₂ = ${fmtNum(x2)}\``;
    } else if (Math.abs(D) <= 1e-12) {
      const x = -b / (2 * a);
      body += `**Один корень (D = 0):** \`x = ${fmtNum(x)}\``;
    } else {
      const re = -b / (2 * a);
      const im = Math.sqrt(-D) / Math.abs(2 * a);
      body += `**Вещественных корней нет** (\`D < 0\`).\nКомплексные корни: \`x₁,₂ = ${fmtNumPlain(re)} ± ${fmtNumPlain(im)}i\`.`;
    }
    return { tool: "Уравнение", answer: body };
  }

  // ---------- Unit Converter ----------
  const UNIT_GROUPS = {
    length: {
      м: 1, метр: 1, метра: 1, метров: 1, m: 1, meter: 1, meters: 1,
      км: 1000, километр: 1000, километра: 1000, километров: 1000, km: 1000,
      см: 0.01, сантиметр: 0.01, сантиметров: 0.01, cm: 0.01,
      мм: 0.001, миллиметр: 0.001, миллиметров: 0.001, mm: 0.001,
      дюйм: 0.0254, дюйма: 0.0254, дюймов: 0.0254, in: 0.0254, inch: 0.0254, inches: 0.0254,
      фут: 0.3048, фута: 0.3048, футов: 0.3048, ft: 0.3048, feet: 0.3048,
      ярд: 0.9144, ярда: 0.9144, ярдов: 0.9144, yd: 0.9144,
      миля: 1609.344, мили: 1609.344, миль: 1609.344, милю: 1609.344, mi: 1609.344, mile: 1609.344, miles: 1609.344,
    },
    weight: {
      г: 1, гр: 1, грамм: 1, грамма: 1, граммов: 1, g: 1, gram: 1, grams: 1,
      мг: 0.001, mg: 0.001,
      кг: 1000, килограмм: 1000, килограмма: 1000, килограммов: 1000, kg: 1000,
      т: 1e6, тонна: 1e6, тонны: 1e6, тонн: 1e6,
      фунт: 453.59237, фунта: 453.59237, фунтов: 453.59237, фунты: 453.59237, lb: 453.59237, lbs: 453.59237,
      унция: 28.349523, унции: 28.349523, унций: 28.349523, oz: 28.349523,
    },
    data: {
      бит: 0.125, бита: 0.125, битa: 0.125, bit: 0.125, bits: 0.125,
      байт: 1, байта: 1, байтов: 1, b: 1, byte: 1, bytes: 1,
      кб: 1024, kb: 1024, килобайт: 1024,
      мб: 1048576, mb: 1048576, мегабайт: 1048576,
      гб: 1073741824, gb: 1073741824, гигабайт: 1073741824,
      тб: 1099511627776, tb: 1099511627776, терабайт: 1099511627776,
    },
    speed: {
      "м/с": 1, "m/s": 1,
      "км/ч": 1 / 3.6, "km/h": 1 / 3.6, kmh: 1 / 3.6,
      "миль/ч": 0.44704, mph: 0.44704,
      узел: 0.514444, узла: 0.514444, узлов: 0.514444, узлы: 0.514444, knots: 0.514444,
    },
    time: {
      сек: 1, секунд: 1, секунды: 1, с: 1, s: 1, sec: 1, seconds: 1,
      мин: 60, минут: 60, минуты: 60, min: 60, minutes: 60,
      ч: 3600, час: 3600, часа: 3600, часов: 3600, часы: 3600, h: 3600, hr: 3600, hours: 3600,
      д: 86400, день: 86400, дня: 86400, дней: 86400, сутки: 86400, суток: 86400, day: 86400, days: 86400,
    },
  };

  function normTempUnit(u) {
    const s = u.toLowerCase().replace(/°/g, "");
    if (["c", "с", "цельсий", "цельсия", "celsius"].includes(s)) return "C";
    if (["f", "ф", "фаренгейт", "фаренгейта", "fahrenheit"].includes(s)) return "F";
    if (["k", "к", "кельвин", "кельвина", "кельвины", "kelvin"].includes(s)) return "K";
    return null;
  }

  function tryConvertUnits(text) {
    const m = text
      .trim()
      .replace(/^(?:конвертируй|переведи|сколько\s+будет|сколько|convert)\s+/i, "")
      .match(/^(-?\d+(?:[.,]\d+)?)\s*([°a-zа-яё/]+)\s+(?:в|во|to|in)\s+([°a-zа-яё/]+)[?!.]*$/i);
    if (!m) return null;
    const val = Number(m[1].replace(",", "."));
    const uFrom = m[2].toLowerCase().replace(/ё/g, "е");
    const uTo = m[3].toLowerCase().replace(/ё/g, "е");

    const tF = normTempUnit(uFrom);
    const tT = normTempUnit(uTo);
    if (tF && tT) {
      let c = val;
      if (tF === "F") c = (val - 32) * 5 / 9;
      if (tF === "K") c = val - 273.15;
      let res = c;
      if (tT === "F") res = c * 9 / 5 + 32;
      if (tT === "K") res = c + 273.15;
      const sym = (u) => (u === "K" ? "K" : `°${u}`);
      return {
        tool: "Конвертер",
        answer: `**${fmtNum(val)} ${sym(tF)} = ${fmtNum(res)} ${sym(tT)}**`,
      };
    }

    for (const grp of Object.values(UNIT_GROUPS)) {
      if (grp[uFrom] !== undefined && grp[uTo] !== undefined) {
        const res = val * (grp[uFrom] / grp[uTo]);
        return {
          tool: "Конвертер",
          answer: `**${fmtNum(val)} ${m[2]} = ${fmtNum(res)} ${m[3]}**`,
        };
      }
    }
    return null;
  }

  // ---------- Number Base Converter ----------
  function tryConvertBase(text) {
    const clean = text.trim().replace(/^(?:переведи|конвертируй|convert)\s+/i, "").replace(/[?!.]+$/, "");
    const m = clean.match(/^(0x[0-9a-f]+|0b[01]+|0o[0-7]+|\d+)\s+(?:в|to|in)\s+(двоичн[а-яё]*|бинарн[а-яё]*|bin(?:ary)?|2|шестнадцатеричн[а-яё]*|hex|16|восьмеричн[а-яё]*|oct(?:al)?|8|десятичн[а-яё]*|dec(?:imal)?|10)$/i);
    if (!m) return null;
    const rawNum = m[1].toLowerCase();
    let n;
    if (rawNum.startsWith("0x")) n = parseInt(rawNum.slice(2), 16);
    else if (rawNum.startsWith("0b")) n = parseInt(rawNum.slice(2), 2);
    else if (rawNum.startsWith("0o")) n = parseInt(rawNum.slice(2), 8);
    else n = parseInt(rawNum, 10);
    if (!Number.isSafeInteger(n)) return null;

    const tgt = m[2].toLowerCase();
    let label = "десятичной", out = n.toString(10);
    if (/^(двоич|бинар|bin|2)/.test(tgt)) { label = "двоичной (base 2)"; out = "0b" + n.toString(2); }
    else if (/^(шестн|hex|16)/.test(tgt)) { label = "шестнадцатеричной (base 16)"; out = "0x" + n.toString(16).toUpperCase(); }
    else if (/^(восьм|oct|8)/.test(tgt)) { label = "восьмеричной (base 8)"; out = "0o" + n.toString(8); }

    return {
      tool: "Системы счисления",
      answer:
        `\`${m[1]}\` в ${label}: **\`${out}\`**\n\n` +
        `- DEC (10): \`${n.toString(10)}\`\n` +
        `- BIN (2): \`${n.toString(2)}\`\n` +
        `- OCT (8): \`${n.toString(8)}\`\n` +
        `- HEX (16): \`0x${n.toString(16).toUpperCase()}\``,
    };
  }

  // ---------- Secure Random Helper ----------
  function randInt(min, max) {
    const span = max - min + 1;
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return min + (buf[0] % span);
    }
    return min + Math.floor(Math.random() * span);
  }

  function generatePassword(len) {
    const L = Math.min(64, Math.max(8, len || 16));
    const sets = [
      "abcdefghijkmnopqrstuvwxyz",
      "ABCDEFGHJKLMNPQRSTUVWXYZ",
      "23456789",
      "!@#$%^&*-_=+",
    ];
    const all = sets.join("");
    const chars = sets.map((s) => s[randInt(0, s.length - 1)]);
    while (chars.length < L) chars.push(all[randInt(0, all.length - 1)]);
    for (let i = chars.length - 1; i > 0; i--) {
      const j = randInt(0, i);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return chars.join("");
  }

  // ---------- Main Tool Router ----------
  function runLocalTool(input, ctx) {
    const text = String(input || "").trim();
    if (!text) return null;
    const low = text.toLowerCase().replace(/ё/g, "е").replace(/[?!.]+$/, "").trim();

    // 1. Inline Quick-Teach command: "запомни: вопрос = ответ"
    const teachM = text.match(/^(?:запомни|научись|выучи|remember)\s*:\s*([^=]+?)\s*=\s*(.+)$/is);
    if (teachM) {
      return {
        tool: "Обучение",
        action: "teach",
        question: teachM[1].trim(),
        teachAnswer: teachM[2].trim(),
      };
    }

    // 2. Local Name Memory
    const nameSet = text.match(/^(?:меня\s+зовут|мо[её]\s+имя|зови\s+меня|my\s+name\s+is)\s+([A-Za-zА-Яа-яЁё-]{2,28})[.!]*$/i);
    if (nameSet) {
      const name = nameSet[1][0].toUpperCase() + nameSet[1].slice(1);
      return {
        tool: "Память",
        action: "set_name",
        userName: name,
        answer: `Приятно познакомиться, **${name}**! Я запомнила твоё имя локально на этом устройстве.`,
      };
    }
    if (/^(?:как\s+меня\s+зовут|помнишь\s+мо[её]\s+имя|кто\s+я|what\s+is\s+my\s+name)$/.test(low)) {
      const saved = ctx && ctx.userName;
      return {
        tool: "Память",
        answer: saved
          ? `Тебя зовут **${saved}**!`
          : `Ты ещё не называл(а) своё имя. Напиши, например: \`меня зовут Алексей\`, и я запомню локально.`,
      };
    }

    // 3. Date / Time / New Year countdown
    if (/^(?:который\s+час|сколько\s+времени|текущее\s+время|время\s+сейчас|what\s+time\s+is\s+it)$/.test(low)) {
      const now = new Date();
      const tStr = now.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      return { tool: "Часы", answer: `Сейчас **${tStr}** (по часам устройства).` };
    }
    if (/^(?:какой\s+сегодня\s+день|какое\s+сегодня\s+число|сегодняшняя\s+дата|какая\s+дата|дата\s+сегодня|what\s+date\s+is\s+it|today\s+date)$/.test(low)) {
      const now = new Date();
      const dStr = now.toLocaleDateString("ru-RU", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
      const tStr = now.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
      return { tool: "Календарь", answer: `Сегодня **${dStr}**, время **${tStr}**.` };
    }
    if (/сколько\s+дней\s+до\s+нового\s+года/.test(low)) {
      const now = new Date();
      const ny = new Date(now.getFullYear() + 1, 0, 1);
      const days = Math.ceil((ny - now) / 86400000);
      return { tool: "Календарь", answer: `До **${now.getFullYear() + 1} года** осталось примерно **${days} дн.**` };
    }

    // 4. Password / Coin / Dice / Random
    const pwM = low.match(/(?:сгенерируй|создай|придумай|сделай|generate)\s+(?:над[её]жный\s+)?(?:пароль|password)(?:\s+(?:из\s+|длиной\s+)?(\d+))?/);
    if (pwM) {
      const len = pwM[1] ? parseInt(pwM[1], 10) : 16;
      const pw = generatePassword(len);
      return {
        tool: "Генератор паролей",
        answer: `Сгенерирован локально (${pw.length} симв., никуда не отправляется):\n\n\`\`\`text\n${pw}\n\`\`\``,
      };
    }
    if (/^(?:подбрось|брось|кинь|flip)\s+(?:монетку|монету|a?\s*coin)/.test(low)) {
      const side = randInt(0, 1) === 0 ? "**Орёл** 🪙" : "**Решка** 🪙";
      return { tool: "Рандом", answer: `Выпало: ${side}` };
    }
    if (/^(?:брось|кинь|подбрось|roll)\s+(?:кубик|кость|dice)/.test(low)) {
      const n = randInt(1, 6);
      return { tool: "Рандом", answer: `На кубике выпало: **${n}** 🎲` };
    }
    const rndM = low.match(/(?:случайное\s+число|рандом|random(?:\s+number)?)\s+(?:от\s+|from\s+)?(-?\d+)\s+(?:до|to|-)\s+(-?\d+)/);
    if (rndM) {
      let a = parseInt(rndM[1], 10), b = parseInt(rndM[2], 10);
      if (a > b) [a, b] = [b, a];
      return { tool: "Рандом", answer: `Случайное число от ${a} до ${b}: **${randInt(a, b)}**` };
    }

    // 5. Text utilities
    const countM = text.match(/^(?:посчитай\s+(?:слова|символы|буквы)|word\s+count)\s*:\s*(.+)$/is);
    if (countM) {
      const s = countM[1].trim();
      const words = s ? s.split(/\s+/).length : 0;
      const noSpace = s.replace(/\s/g, "").length;
      return {
        tool: "Анализ текста",
        answer: `- Слов: **${words}**\n- Символов (с пробелами): **${s.length}**\n- Символов (без пробелов): **${noSpace}**`,
      };
    }
    const revM = text.match(/^(?:переверни\s+текст|реверс|reverse)\s*:\s*(.+)$/is);
    if (revM) {
      const rev = Array.from(revM[1].trim()).reverse().join("");
      return { tool: "Текст", answer: `\`${rev}\`` };
    }

    // 6. BMI Calculator: "имт 75 180"
    const bmiM = low.match(/^(?:имт|bmi)\s+(\d+(?:[.,]\d+)?)\s+(?:кг\s+)?(\d+(?:[.,]\d+)?)(?:\s*(?:см|м))?$/);
    if (bmiM) {
      const w = Number(bmiM[1].replace(",", "."));
      let h = Number(bmiM[2].replace(",", "."));
      if (h > 3) h = h / 100;
      if (w > 10 && h > 0.5 && h < 2.8) {
        const bmi = w / (h * h);
        let cat = "Норма";
        if (bmi < 18.5) cat = "Недостаточный вес";
        else if (bmi < 25) cat = "Нормальный вес";
        else if (bmi < 30) cat = "Избыточный вес";
        else cat = "Ожирение";
        return {
          tool: "Калькулятор ИМТ",
          answer: `При весе **${fmtNum(w)} кг** и росте **${fmtNum(h * 100)} см**:\n\n- **ИМТ = ${bmi.toFixed(1)}** (${cat})\n\n*Ориентировочный показатель ВОЗ, не заменяет консультацию врача.*`,
        };
      }
    }

    // 7. Number base converter
    const baseRes = tryConvertBase(text);
    if (baseRes) return baseRes;

    // 8. Unit converter
    const unitRes = tryConvertUnits(text);
    if (unitRes) return unitRes;

    // 9. Percentage shortcut: "15% от 4800" / "25 процентов от 300"
    const pctM = low.match(/^(?:сколько\s+(?:будет\s+)?|посчитай\s+)?(-?\d+(?:[.,]\d+)?)\s*(?:%|процент(?:ов|а)?)\s+(?:от|of)\s+(-?\d+(?:[.,]\d+)?)$/);
    if (pctM) {
      const p = Number(pctM[1].replace(",", "."));
      const base = Number(pctM[2].replace(",", "."));
      const val = base * (p / 100);
      return {
        tool: "Калькулятор",
        answer:
          `**${fmtNum(p)}% от ${fmtNum(base)} = ${fmtNum(val)}**\n\n` +
          `- Со скидкой −${fmtNum(p)}%: **${fmtNum(base - val)}**\n` +
          `- С наценкой +${fmtNum(p)}%: **${fmtNum(base + val)}**`,
      };
    }

    // 10. Linear / Quadratic equation solver
    if (text.includes("=")) {
      const eqRes = trySolveEquation(text);
      if (eqRes) return eqRes;
    }

    // 11. Safe Math expression evaluator
    const strippedMath = text
      .replace(/^(?:сколько\s+будет|посчитай|вычисли|реши|чему\s+равно|calc|calculate|what\s+is)\s+/i, "")
      .replace(/[?=\s]+$/, "")
      .trim();

    if (strippedMath && strippedMath.length <= 120) {
      try {
        const res = safeEvalMath(strippedMath);
        if (res) {
          return {
            tool: "Калькулятор",
            answer: `\`${strippedMath}\` = **${fmtNum(res.result)}**`,
          };
        }
      } catch (err) {
        if (/^[0-9\s+\-*/^%().,√!×·÷]+$/.test(strippedMath)) {
          return { tool: "Калькулятор", answer: `Не удалось вычислить: **${err.message}**` };
        }
      }
    }

    return null;
  }

  root.IskraTools = {
    runLocalTool,
    safeEvalMath,
    trySolveEquation,
    tryConvertUnits,
    tryConvertBase,
  };
})(typeof window !== "undefined" ? window : globalThis);
