/**
 * pspwlkMT — Privacy & Access Control:
 *  - Salted iterative SHA-256 PIN / password lock (pure JS fallback for file:// / non-HTTPS)
 *  - Working Decoy Calculator mode (type secret PIN + '=' to unlock!)
 *  - Auto-lock on background (onPause / visibilitychange)
 *  - Hidden private folder/file paths list
 *  - Optional Android FLAG_SECURE (block screenshots & recents preview)
 */
(function (root) {
  "use strict";

  const SEC_KEY = "pspwlk_sec_cfg_v1";

  const DEFAULT_SEC = {
    enabled: false,
    salt: "",
    hash: "",
    mode: "pin",          // "pin" | "calculator"
    autoLockBg: true,
    flagSecure: false,
    showHiddenDot: false, // show .dotfiles
    showPrivatePaths: false,
    privatePaths: [],     // user-hidden paths (hidden unless unlocked & toggled)
    onboarded: false,
  };

  let sec = loadSec();
  let locked = false;
  let calcExpr = "0";
  let calcSecretBuf = "";
  let calcJustEvaled = false;
  let onUnlockCb = null;

  // Pure JS SHA-256 (works inside file:// WebView & HTTP previews without SubtleCrypto)
  function sha256Hex(str) {
    const bytes = new TextEncoder().encode(String(str));
    const K = new Uint32Array([
      0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
      0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
      0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
      0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
      0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
      0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
      0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
    ]);
    const H = new Uint32Array([
      0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19
    ]);
    const bitLen = bytes.length * 8;
    const padLen = ((bytes.length + 9 + 63) >> 6) << 6;
    const buf = new Uint8Array(padLen);
    buf.set(bytes);
    buf[bytes.length] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(padLen - 8, Math.floor(bitLen / 4294967296), false);
    dv.setUint32(padLen - 4, bitLen >>> 0, false);
    const W = new Uint32Array(64);
    for (let off = 0; off < padLen; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = ((W[i-15]>>>7)|(W[i-15]<<25)) ^ ((W[i-15]>>>18)|(W[i-15]<<14)) ^ (W[i-15]>>>3);
        const s1 = ((W[i-2]>>>17)|(W[i-2]<<15)) ^ ((W[i-2]>>>19)|(W[i-2]<<13)) ^ (W[i-2]>>>10);
        W[i] = (W[i-16] + s0 + W[i-7] + s1) >>> 0;
      }
      let [a,b,c,d,e,f,g,h] = H;
      for (let i = 0; i < 64; i++) {
        const S1 = ((e>>>6)|(e<<26)) ^ ((e>>>11)|(e<<21)) ^ ((e>>>25)|(e<<7));
        const ch = (e & f) ^ ((~e) & g);
        const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
        const S0 = ((a>>>2)|(a<<30)) ^ ((a>>>13)|(a<<19)) ^ ((a>>>22)|(a<<10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0]=(H[0]+a)>>>0; H[1]=(H[1]+b)>>>0; H[2]=(H[2]+c)>>>0; H[3]=(H[3]+d)>>>0;
      H[4]=(H[4]+e)>>>0; H[5]=(H[5]+f)>>>0; H[6]=(H[6]+g)>>>0; H[7]=(H[7]+h)>>>0;
    }
    let out = "";
    for (let i = 0; i < 8; i++) out += H[i].toString(16).padStart(8, "0");
    return out;
  }

  function hashPin(pin, salt) {
    let cur = `${salt}:${pin}:pspwlkMT`;
    for (let i = 0; i < 2000; i++) cur = sha256Hex(cur + ":" + i);
    return cur;
  }

  function randomSalt() {
    const arr = new Uint8Array(12);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(arr);
    else for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
    return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  function loadSec() {
    try {
      const r = JSON.parse(localStorage.getItem(SEC_KEY) || "null");
      const merged = Object.assign({}, DEFAULT_SEC, r || {});
      if (!Array.isArray(merged.privatePaths)) merged.privatePaths = [];
      return merged;
    } catch (_) {
      return Object.assign({}, DEFAULT_SEC);
    }
  }

  function saveSec(patch) {
    sec = Object.assign({}, sec, patch || {});
    try { localStorage.setItem(SEC_KEY, JSON.stringify(sec)); } catch (_) {}
    try {
      if (window.PspwlkNative && window.PspwlkNative.setScreenSecure) {
        window.PspwlkNative.setScreenSecure(Boolean(sec.flagSecure));
      }
    } catch (_) {}
    return sec;
  }

  function setPin(pin, mode) {
    const clean = String(pin || "").trim();
    if (clean.length < 4) throw new Error("PIN/пароль должен быть не короче 4 символов");
    const m = mode === "calculator" ? "calculator" : "pin";
    if (m === "calculator" && !/^\d{4,12}$/.test(clean)) {
      throw new Error("Для режима «Калькулятор» используйте только цифры (4–12)");
    }
    const salt = randomSalt();
    const hash = hashPin(clean, salt);
    saveSec({ enabled: true, salt, hash, mode: m, onboarded: true });
    return true;
  }

  function disablePin(currentPin) {
    if (sec.enabled && !verifyPin(currentPin)) {
      throw new Error("Неверный текущий PIN/пароль");
    }
    saveSec({ enabled: false, salt: "", hash: "" });
    unlockUI();
    return true;
  }

  function verifyPin(candidate) {
    if (!sec.enabled || !sec.hash) return true;
    return hashPin(String(candidate || "").trim(), sec.salt) === sec.hash;
  }

  function isPathHidden(path) {
    if (!path) return false;
    const base = path.split("/").pop() || "";
    if (!sec.showHiddenDot && base.startsWith(".")) return true;
    if (!sec.showPrivatePaths && sec.privatePaths.some((p) => path === p || path.startsWith(p + "/"))) {
      return true;
    }
    return false;
  }

  function togglePrivatePath(path) {
    const set = new Set(sec.privatePaths);
    let added = false;
    if (set.has(path)) set.delete(path);
    else { set.add(path); added = true; }
    saveSec({ privatePaths: Array.from(set) });
    return added;
  }

  function lockNow(forceMode) {
    if (!sec.enabled) return false;
    locked = true;
    calcExpr = "0";
    calcSecretBuf = "";
    renderLockOverlay(forceMode || sec.mode);
    return true;
  }

  function unlockUI() {
    locked = false;
    const el = document.getElementById("lockOverlay");
    if (el) { el.classList.remove("open"); el.innerHTML = ""; }
    if (typeof onUnlockCb === "function") onUnlockCb();
  }

  function safeEvalCalc(expr) {
    const clean = expr.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-").replace(/[^0-9+\-*/().%]/g, "");
    if (!clean) return "0";
    try {
      const fn = new Function("return (" + clean.replace(/%/g, "/100") + ")");
      const v = fn();
      if (!Number.isFinite(v)) return "Ошибка";
      return String(Number(v.toPrecision(12)));
    } catch (_) {
      return "Ошибка";
    }
  }

  function renderLockOverlay(mode) {
    const el = document.getElementById("lockOverlay");
    if (!el) return;
    el.classList.add("open");

    if (mode === "calculator") {
      el.innerHTML =
        `<div class="calc-shell">` +
        `<div class="calc-top"><span class="calc-title">Калькулятор</span><span class="calc-hint">DEG</span></div>` +
        `<div class="calc-display" id="calcDisp">0</div>` +
        `<div class="calc-grid">` +
        `<button class="ck fn" data-ck="C">AC</button>` +
        `<button class="ck fn" data-ck="BS" aria-label="Удалить">${root.PspwlkIcons ? root.PspwlkIcons.svg("backspace", 20) : "DEL"}</button>` +
        `<button class="ck fn" data-ck="%">%</button>` +
        `<button class="ck op" data-ck="÷">÷</button>` +
        `<button class="ck" data-ck="7">7</button><button class="ck" data-ck="8">8</button><button class="ck" data-ck="9">9</button><button class="ck op" data-ck="×">×</button>` +
        `<button class="ck" data-ck="4">4</button><button class="ck" data-ck="5">5</button><button class="ck" data-ck="6">6</button><button class="ck op" data-ck="−">−</button>` +
        `<button class="ck" data-ck="1">1</button><button class="ck" data-ck="2">2</button><button class="ck" data-ck="3">3</button><button class="ck op" data-ck="+">+</button>` +
        `<button class="ck wide" data-ck="0">0</button><button class="ck" data-ck=".">.</button><button class="ck eq" data-ck="=">=</button>` +
        `</div></div>`;
      const disp = el.querySelector("#calcDisp");
      el.querySelectorAll("[data-ck]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const k = btn.dataset.ck;
          if (window.PspwlkThemes) window.PspwlkThemes.playKeyClick();
          if (k === "C") {
            calcExpr = "0"; calcSecretBuf = ""; calcJustEvaled = false;
          } else if (k === "BS") {
            calcExpr = calcExpr.length > 1 ? calcExpr.slice(0, -1) : "0";
            calcSecretBuf = calcSecretBuf.slice(0, -1);
          } else if (k === "=") {
            if (calcSecretBuf && verifyPin(calcSecretBuf)) {
              unlockUI();
              return;
            }
            if (verifyPin(calcExpr)) {
              unlockUI();
              return;
            }
            calcExpr = safeEvalCalc(calcExpr);
            calcSecretBuf = "";
            calcJustEvaled = true;
          } else {
            if (/^\d$/.test(k)) calcSecretBuf = (calcSecretBuf + k).slice(-12);
            else calcSecretBuf = "";
            if (calcJustEvaled && /^\d$/.test(k)) {
              calcExpr = k; calcJustEvaled = false;
            } else if (calcExpr === "0" && /^\d$/.test(k)) {
              calcExpr = k;
            } else if (calcExpr === "Ошибка") {
              calcExpr = /^\d$/.test(k) ? k : "0";
            } else {
              calcExpr = (calcExpr + k).slice(0, 24);
              calcJustEvaled = false;
            }
          }
          disp.textContent = calcExpr;
        });
      });
      return;
    }

    // Standard PIN / Password sleek glass lock screen
    el.innerHTML =
      `<div class="lock-card">` +
      `<div class="lock-icon">${root.PspwlkIcons ? root.PspwlkIcons.svg("lock", 28) : ""}</div>` +
      `<div class="lock-brand">pspwlkMT</div>` +
      `<div class="lock-sub">Введите PIN или пароль для доступа к файлам</div>` +
      `<input id="lockPinInput" class="lock-inp" type="password" placeholder="••••" autocomplete="off" autofocus>` +
      `<div id="lockErr" class="lock-err"></div>` +
      `<button id="btnLockUnlock" class="btn primary full">Разблокировать</button>` +
      `<div class="lock-numpad">` +
      ["1","2","3","4","5","6","7","8","9","C","0","BS"].map((d) => `<button type="button" class="np-btn" data-np="${d}">${d === "BS" ? (root.PspwlkIcons ? root.PspwlkIcons.svg("backspace", 17) : "DEL") : d}</button>`).join("") +
      `</div></div>`;
    const inp = el.querySelector("#lockPinInput");
    const err = el.querySelector("#lockErr");
    const tryUnlock = () => {
      if (verifyPin(inp.value)) {
        unlockUI();
      } else {
        err.textContent = "Неверный PIN / пароль";
        inp.value = "";
        el.querySelector(".lock-card").classList.remove("shake");
        void el.offsetWidth;
        el.querySelector(".lock-card").classList.add("shake");
      }
    };
    el.querySelector("#btnLockUnlock").addEventListener("click", tryUnlock);
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") tryUnlock(); });
    el.querySelectorAll("[data-np]").forEach((b) => {
      b.addEventListener("click", () => {
        const d = b.dataset.np;
        if (window.PspwlkThemes) window.PspwlkThemes.playKeyClick();
        if (d === "C") inp.value = "";
        else if (d === "BS") inp.value = inp.value.slice(0, -1);
        else inp.value += d;
        err.textContent = "";
      });
    });
    setTimeout(() => { try { inp.focus(); } catch (_) {} }, 60);
  }

  function showFirstRunPinPrompt(onDone) {
    if (sec.onboarded || sec.enabled) { if (onDone) onDone(); return; }
    const el = document.getElementById("lockOverlay");
    if (!el) { if (onDone) onDone(); return; }
    el.classList.add("open");
    el.innerHTML =
      `<div class="lock-card" style="max-width:390px">` +
      `<div class="lock-icon">${root.PspwlkIcons ? root.PspwlkIcons.svg("shield", 28) : ""}</div>` +
      `<div class="lock-brand">Защита pspwlkMT</div>` +
      `<div class="lock-sub">Задайте PIN, чтобы ограничить доступ к файлам. Можно включить маскировку под рабочий <strong>Калькулятор</strong> (ввод PIN + <code>=</code>).</div>` +
      `<div class="field-row" style="margin:10px 0 6px">` +
      `<label class="radio-chip"><input type="radio" name="obMode" value="calculator" checked> ${root.PspwlkIcons ? root.PspwlkIcons.svg("calc", 13) : ""} Калькулятор</label>` +
      `<label class="radio-chip"><input type="radio" name="obMode" value="pin"> ${root.PspwlkIcons ? root.PspwlkIcons.svg("lock", 13) : ""} Обычный PIN</label>` +
      `</div>` +
      `<input id="obPin1" class="lock-inp" type="password" inputmode="numeric" placeholder="Новый PIN (мин. 4 символа)">` +
      `<input id="obPin2" class="lock-inp" type="password" inputmode="numeric" placeholder="Повторите PIN" style="margin-top:8px">` +
      `<div id="obErr" class="lock-err"></div>` +
      `<div class="btn-row" style="margin-top:10px">` +
      `<button id="btnObSkip" class="btn ghost">Настроить позже</button>` +
      `<button id="btnObSave" class="btn primary">Включить защиту</button>` +
      `</div></div>`;
    el.querySelector("#btnObSkip").addEventListener("click", () => {
      saveSec({ onboarded: true });
      el.classList.remove("open");
      el.innerHTML = "";
      if (onDone) onDone();
    });
    el.querySelector("#btnObSave").addEventListener("click", () => {
      const p1 = el.querySelector("#obPin1").value.trim();
      const p2 = el.querySelector("#obPin2").value.trim();
      const mode = el.querySelector("input[name=obMode]:checked").value;
      const err = el.querySelector("#obErr");
      if (p1 !== p2) { err.textContent = "PIN-коды не совпадают"; return; }
      try {
        setPin(p1, mode);
        el.classList.remove("open");
        el.innerHTML = "";
        if (onDone) onDone(mode);
      } catch (e) {
        err.textContent = e.message;
      }
    });
  }

  function init(unlockCallback) {
    onUnlockCb = unlockCallback;
    saveSec({}); // re-apply FLAG_SECURE if set
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && sec.enabled && sec.autoLockBg && !locked) {
        lockNow();
      }
    });
    window.addEventListener("pspwlk:background", () => {
      if (sec.enabled && sec.autoLockBg && !locked) lockNow();
    });
    if (sec.enabled) {
      lockNow();
    }
  }

  root.PspwlkSecurity = {
    sha256Hex,
    init,
    getConfig: () => Object.assign({}, sec),
    saveConfig: saveSec,
    setPin,
    disablePin,
    verifyPin,
    lockNow,
    isLocked: () => locked,
    isPathHidden,
    togglePrivatePath,
    showFirstRunPinPrompt,
  };
})(typeof window !== "undefined" ? window : globalThis);
