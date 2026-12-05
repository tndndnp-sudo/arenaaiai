/**
 * pspwlkMT — 6 Animated Vibe Themes + Canvas FX + Offline WebAudio Synth
 * Themes: vibe (default), hacker, halloween, newyear, sakura, oled
 */
(function (root) {
  "use strict";

  const CFG_KEY = "pspwlk_theme_cfg_v1";

  const THEMES = [
    {
      id: "vibe",
      name: "Vibe Neon",
      emoji: "🌌",
      short: "Aurora · Glass · Lo-Fi",
      barBg: "#090B14",
      colors: ["#22d3ee", "#a855f7", "#f472b6"],
      perkIcon: "🎵",
      perkLabel: "Lo-Fi",
      perkDesc: "Встроенный офлайн Lo-Fi ambient синтезатор (аккорды + мягкий дождь)",
    },
    {
      id: "hacker",
      name: "Hacker Matrix",
      emoji: "💻",
      short: "Matrix Rain · CRT · Clicks",
      barBg: "#030905",
      colors: ["#00ff88", "#00d4aa", "#39ff14"],
      perkIcon: "⌨",
      perkLabel: "Клики",
      perkDesc: "Звук механических клавиш + эффект CRT scanlines + Matrix дождь",
    },
    {
      id: "halloween",
      name: "Halloween",
      emoji: "🎃",
      short: "Летучие мыши · Туман · Паутина",
      barBg: "#0E0714",
      colors: ["#ff7a18", "#9d4edd", "#ff2a6d"],
      perkIcon: "🦇",
      perkLabel: "Стая",
      perkDesc: "Запустить пролёт стаи летучих мышей и вспышку молнии!",
    },
    {
      id: "newyear",
      name: "Новый год",
      emoji: "❄️",
      short: "Снег · Гирлянда · Салют · Таймер",
      barBg: "#06101F",
      colors: ["#38bdf8", "#facc15", "#f87171"],
      perkIcon: "🎆",
      perkLabel: "Салют",
      perkDesc: "Фейерверк на экране + гирлянда + обратный отсчёт до Нового года!",
    },
    {
      id: "sakura",
      name: "Sakura Tokyo",
      emoji: "🌸",
      short: "Лепестки · Неон-индиго",
      barBg: "#120B18",
      colors: ["#f9a8d4", "#ec4899", "#818cf8"],
      perkIcon: "🌸",
      perkLabel: "Порыв",
      perkDesc: "Вихрь лепестков сакуры по экрану",
    },
    {
      id: "oled",
      name: "Minimal OLED",
      emoji: "🖤",
      short: "Pure #000 · 0% лишнего",
      barBg: "#000000",
      colors: ["#ffffff", "#60a5fa", "#34d399"],
      perkIcon: "⚡",
      perkLabel: "Turbo",
      perkDesc: "Ноль анимаций — максимальная экономия батареи AMOLED",
    },
  ];

  const DEFAULT_CFG = {
    theme: "vibe",
    fxIntensity: 0.8,   // 0..1.5
    glassOpacity: 0.72, // 0.45..0.95
    fontSize: 13,       // 11..17
    radius: 12,         // 4..20
    crtLines: true,
    garland: true,
    soundClicks: false,
    lofiPlaying: false,
    reduceMotion: false,
  };

  let cfg = loadConfig();
  let canvas = null;
  let ctx = null;
  let rafId = null;
  let W = 0, H = 0, DPR = 1;
  let particles = [];
  let matrixCols = [];
  let fireworks = [];
  let bursts = [];
  let nyTimerId = null;
  let flashAlpha = 0;

  // Offline WebAudio state
  let audioCtx = null;
  let lofiNodes = null;
  let lofiInterval = null;

  function loadConfig() {
    try {
      const raw = JSON.parse(localStorage.getItem(CFG_KEY) || "null");
      return Object.assign({}, DEFAULT_CFG, raw || {});
    } catch (_) {
      return Object.assign({}, DEFAULT_CFG);
    }
  }

  function saveConfig(next) {
    cfg = Object.assign({}, cfg, next || {});
    try {
      localStorage.setItem(CFG_KEY, JSON.stringify(Object.assign({}, cfg, { lofiPlaying: false })));
    } catch (_) {}
    applyVars();
    return cfg;
  }

  function getThemeMeta(id) {
    return THEMES.find((t) => t.id === (id || cfg.theme)) || THEMES[0];
  }

  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audioCtx = new AC();
    }
    if (audioCtx.state === "suspended") {
      try { audioCtx.resume(); } catch (_) {}
    }
    return audioCtx;
  }

  /** Soft tactile mechanical key click (WebAudio, zero audio files needed). */
  function playKeyClick(pitchMult) {
    if (!cfg.soundClicks) return;
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = cfg.theme === "hacker" ? "square" : "triangle";
    const base = (cfg.theme === "hacker" ? 540 : 420) * (pitchMult || (0.92 + Math.random() * 0.16));
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(110, now + 0.025);
    gain.gain.setValueAtTime(0.035, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + 0.03);
  }

  /** Soft offline Lo-Fi ambient chord pad + gentle filtered rain noise. */
  function toggleLofi(force) {
    const want = typeof force === "boolean" ? force : !cfg.lofiPlaying;
    if (!want) {
      cfg.lofiPlaying = false;
      if (lofiInterval) { clearInterval(lofiInterval); lofiInterval = null; }
      if (lofiNodes) {
        try { lofiNodes.master.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.35); } catch (_) {}
        const old = lofiNodes;
        setTimeout(() => {
          try { old.noise.stop(); } catch (_) {}
          try { old.master.disconnect(); } catch (_) {}
        }, 420);
        lofiNodes = null;
      }
      return false;
    }
    const ac = ensureAudio();
    if (!ac) return false;
    const master = ac.createGain();
    master.gain.setValueAtTime(0.0001, ac.currentTime);
    master.gain.exponentialRampToValueAtTime(0.11, ac.currentTime + 0.8);
    master.connect(ac.destination);

    // Gentle filtered pink-ish rain
    const bufSize = ac.sampleRate * 2;
    const buf = ac.createBuffer(1, bufSize, ac.sampleRate);
    const data = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < bufSize; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + w * 0.029;
      b1 = 0.985 * b1 + w * 0.032;
      b2 = 0.950 * b2 + w * 0.048;
      data[i] = (b0 + b1 + b2 + w * 0.01) * 0.35;
    }
    const noise = ac.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;
    const lp = ac.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 680;
    const ng = ac.createGain();
    ng.gain.value = 0.22;
    noise.connect(lp); lp.connect(ng); ng.connect(master);
    noise.start();

    // Dreamy maj7 / m9 progression
    const chords = [
      [220.0, 261.63, 329.63, 392.0],   // Am7
      [174.61, 220.0, 261.63, 329.63],  // Fmaj7
      [196.0, 246.94, 293.66, 369.99],  // Gmaj7
      [164.81, 196.0, 246.94, 293.66],  // Em7
    ];
    let step = 0;
    const playChord = () => {
      if (!cfg.lofiPlaying || !audioCtx) return;
      const now = ac.currentTime;
      const notes = chords[step++ % chords.length];
      notes.forEach((freq, idx) => {
        const o = ac.createOscillator();
        const f = ac.createBiquadFilter();
        const g = ac.createGain();
        o.type = idx === 0 ? "sine" : "triangle";
        o.frequency.setValueAtTime(freq + (Math.random() - 0.5) * 0.6, now);
        f.type = "lowpass";
        f.frequency.setValueAtTime(520, now);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.14 / notes.length, now + 0.9);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 4.3);
        o.connect(f); f.connect(g); g.connect(master);
        o.start(now + idx * 0.04);
        o.stop(now + 4.4);
      });
    };
    cfg.lofiPlaying = true;
    lofiNodes = { master, noise };
    playChord();
    lofiInterval = setInterval(playChord, 4200);
    return true;
  }

  function spawnFirework(cx, cy) {
    const x = cx || (W * (0.18 + Math.random() * 0.64));
    const y = cy || (H * (0.16 + Math.random() * 0.36));
    const palette = ["#38bdf8", "#facc15", "#f87171", "#a855f7", "#4ade80", "#f472b6", "#ffffff"];
    const c1 = palette[Math.floor(Math.random() * palette.length)];
    const c2 = palette[Math.floor(Math.random() * palette.length)];
    const count = 46;
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.14;
      const spd = 1.6 + Math.random() * 4.4;
      fireworks.push({
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 1.0,
        decay: 0.012 + Math.random() * 0.014,
        color: i % 2 === 0 ? c1 : c2,
        size: 1.8 + Math.random() * 2.2,
      });
    }
  }

  function triggerBatSwarm() {
    flashAlpha = 0.42;
    for (let i = 0; i < 16; i++) {
      bursts.push({
        kind: "bat",
        x: -30 - Math.random() * 140,
        y: H * (0.1 + Math.random() * 0.7),
        vx: 4 + Math.random() * 4.5,
        vy: (Math.random() - 0.5) * 2.2,
        wing: Math.random() * Math.PI * 2,
        size: 12 + Math.random() * 14,
        life: 1,
      });
    }
  }

  function triggerSakuraGust() {
    for (let i = 0; i < 34; i++) {
      bursts.push({
        kind: "petal",
        x: -20 - Math.random() * 180,
        y: Math.random() * H * 0.85,
        vx: 3.5 + Math.random() * 4,
        vy: 0.5 + Math.random() * 1.8,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.14,
        size: 6 + Math.random() * 7,
        life: 1,
      });
    }
  }

  /** Activate theme-specific fun perk button from topbar. */
  function triggerThemePerk() {
    const id = cfg.theme;
    if (id === "vibe") {
      const on = toggleLofi();
      return { active: on, toast: on ? "🎵 Lo-Fi Ambient включён (офлайн)" : "🔇 Lo-Fi выключен" };
    }
    if (id === "hacker") {
      saveConfig({ soundClicks: !cfg.soundClicks });
      if (cfg.soundClicks) playKeyClick(1.1);
      return { active: cfg.soundClicks, toast: cfg.soundClicks ? "⌨ Звуки мех. клавиш ВКЛ" : "⌨ Звуки клавиш ВЫКЛ" };
    }
    if (id === "halloween") {
      triggerBatSwarm();
      return { active: false, toast: "🦇 Бу! Стая летучих мышей!" };
    }
    if (id === "newyear") {
      spawnFirework(W * 0.28, H * 0.24);
      setTimeout(() => spawnFirework(W * 0.72, H * 0.22), 200);
      setTimeout(() => spawnFirework(W * 0.5, H * 0.18), 420);
      setTimeout(() => spawnFirework(W * 0.38, H * 0.34), 680);
      return { active: false, toast: "🎆 С наступающим Новым годом!" };
    }
    if (id === "sakura") {
      triggerSakuraGust();
      return { active: false, toast: "🌸 Порыв ветра с лепестками!" };
    }
    return { active: false, toast: "🖤 Minimal OLED — 0% лишних эффектов" };
  }

  function applyVars() {
    const html = document.documentElement;
    html.setAttribute("data-theme", cfg.theme);
    html.style.setProperty("--glass-alpha", String(cfg.glassOpacity));
    html.style.setProperty("--ui-font-size", cfg.fontSize + "px");
    html.style.setProperty("--ui-radius", cfg.radius + "px");
    html.classList.toggle("crt-on", cfg.theme === "hacker" && cfg.crtLines);
    html.classList.toggle("halloween-fx", cfg.theme === "halloween");
    html.classList.toggle("newyear-fx", cfg.theme === "newyear" && cfg.garland);

    const garlandEl = document.getElementById("nyGarland");
    if (garlandEl) garlandEl.style.display = (cfg.theme === "newyear" && cfg.garland) ? "flex" : "none";
    const spiderEl = document.getElementById("hwDecor");
    if (spiderEl) spiderEl.style.display = cfg.theme === "halloween" ? "block" : "none";
    const nyBar = document.getElementById("nyCountdownPill");
    if (nyBar) nyBar.style.display = cfg.theme === "newyear" ? "inline-flex" : "none";

    const meta = getThemeMeta(cfg.theme);
    try {
      if (window.PspwlkNative && window.PspwlkNative.setSystemBars) {
        window.PspwlkNative.setSystemBars(meta.barBg, false);
      }
    } catch (_) {}
  }

  function setTheme(themeId) {
    const valid = THEMES.some((t) => t.id === themeId) ? themeId : "vibe";
    if (valid !== "vibe" && cfg.lofiPlaying) toggleLofi(false);
    saveConfig({ theme: valid });
    rebuildParticles();
    if (valid === "newyear") {
      setTimeout(() => spawnFirework(W * 0.5, H * 0.25), 180);
    } else if (valid === "halloween") {
      triggerBatSwarm();
    } else if (valid === "sakura") {
      triggerSakuraGust();
    }
    updateNyCountdown();
    return getThemeMeta(valid);
  }

  function resize() {
    if (!canvas) return;
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.max(1, Math.floor(W * DPR));
    canvas.height = Math.max(1, Math.floor(H * DPR));
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    rebuildParticles();
  }

  function rebuildParticles() {
    particles = [];
    matrixCols = [];
    if (!W || !H || cfg.reduceMotion || cfg.fxIntensity <= 0.05 || cfg.theme === "oled") return;
    const mult = cfg.fxIntensity;
    if (cfg.theme === "vibe") {
      const n = Math.round(38 * mult);
      for (let i = 0; i < n; i++) {
        particles.push({
          x: Math.random() * W,
          y: Math.random() * H,
          r: 1.2 + Math.random() * 2.6,
          vx: (Math.random() - 0.5) * 0.35,
          vy: -0.15 - Math.random() * 0.35,
          hue: [188, 274, 326][i % 3],
          a: 0.25 + Math.random() * 0.55,
          ph: Math.random() * Math.PI * 2,
        });
      }
      // Large soft aurora orbs
      for (let i = 0; i < 3; i++) {
        particles.push({
          orb: true,
          x: W * (0.2 + i * 0.3),
          y: H * (0.25 + (i % 2) * 0.45),
          r: Math.min(W, H) * (0.28 + i * 0.06),
          vx: (i % 2 ? 0.22 : -0.18),
          vy: (i % 2 ? -0.15 : 0.2),
          color: i === 0 ? "rgba(34,211,238,0.11)" : (i === 1 ? "rgba(168,85,247,0.12)" : "rgba(244,114,182,0.08)"),
        });
      }
    } else if (cfg.theme === "hacker") {
      const fs = 14;
      const cols = Math.ceil(W / (fs * 1.15));
      for (let i = 0; i < cols; i++) {
        matrixCols.push({
          x: i * fs * 1.15,
          y: Math.random() * H,
          speed: (1.5 + Math.random() * 3.4) * Math.max(0.4, mult),
          len: 8 + Math.floor(Math.random() * 14),
        });
      }
    } else if (cfg.theme === "newyear") {
      const n = Math.round(80 * mult);
      for (let i = 0; i < n; i++) {
        const layer = Math.random();
        particles.push({
          x: Math.random() * W,
          y: Math.random() * H,
          r: 1.0 + layer * 3.2,
          vy: 0.45 + layer * 1.4,
          sway: Math.random() * Math.PI * 2,
          swayAmp: 0.3 + layer * 0.9,
          a: 0.28 + layer * 0.62,
        });
      }
    } else if (cfg.theme === "halloween") {
      // Glowing embers + drifting bats
      const embers = Math.round(30 * mult);
      for (let i = 0; i < embers; i++) {
        particles.push({
          kind: "ember",
          x: Math.random() * W,
          y: Math.random() * H,
          r: 1.5 + Math.random() * 3.2,
          vy: -0.25 - Math.random() * 0.55,
          ph: Math.random() * Math.PI * 2,
          color: i % 3 === 0 ? "#c084fc" : "#ff7a18",
        });
      }
      const bats = Math.max(3, Math.round(6 * mult));
      for (let i = 0; i < bats; i++) {
        particles.push({
          kind: "bat",
          x: Math.random() * W,
          y: H * (0.08 + Math.random() * 0.48),
          vx: (0.7 + Math.random() * 1.1) * (i % 2 ? 1 : -1),
          wing: Math.random() * Math.PI * 2,
          size: 9 + Math.random() * 8,
        });
      }
    } else if (cfg.theme === "sakura") {
      const n = Math.round(42 * mult);
      for (let i = 0; i < n; i++) {
        particles.push({
          x: Math.random() * W,
          y: Math.random() * H,
          vx: 0.45 + Math.random() * 0.85,
          vy: 0.55 + Math.random() * 1.1,
          size: 4.5 + Math.random() * 6,
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 0.04,
          sway: Math.random() * Math.PI * 2,
          a: 0.35 + Math.random() * 0.48,
        });
      }
    }
  }

  const MATRIX_CHARS = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄ0123456789ABCDEF#$_";

  function drawBat(c, x, y, sz, wing, alpha) {
    c.save();
    c.translate(x, y);
    const flap = Math.sin(wing) * 0.45;
    c.fillStyle = `rgba(22, 10, 34, ${alpha})`;
    c.strokeStyle = `rgba(255, 122, 24, ${alpha * 0.5})`;
    c.lineWidth = 0.8;
    c.beginPath();
    c.moveTo(0, 0);
    c.quadraticCurveTo(-sz * 0.55, -sz * (0.65 + flap), -sz, sz * (0.1 - flap));
    c.quadraticCurveTo(-sz * 0.45, sz * 0.15, 0, sz * 0.32);
    c.quadraticCurveTo(sz * 0.45, sz * 0.15, sz, sz * (0.1 - flap));
    c.quadraticCurveTo(sz * 0.55, -sz * (0.65 + flap), 0, 0);
    c.fill();
    c.stroke();
    c.restore();
  }

  function drawPetal(c, x, y, sz, rot, alpha) {
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    c.fillStyle = `rgba(249, 168, 212, ${alpha})`;
    c.beginPath();
    c.ellipse(0, 0, sz, sz * 0.52, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  let frameTick = 0;
  function loop() {
    rafId = requestAnimationFrame(loop);
    if (!ctx || !W || !H) return;
    frameTick++;

    if (cfg.theme === "oled" && fireworks.length === 0 && bursts.length === 0) {
      ctx.clearRect(0, 0, W, H);
      return;
    }

    if (cfg.theme === "hacker" && !cfg.reduceMotion && cfg.fxIntensity > 0.05) {
      ctx.fillStyle = "rgba(3, 9, 5, 0.16)";
      ctx.fillRect(0, 0, W, H);
      ctx.font = "600 13px monospace";
      for (let i = 0; i < matrixCols.length; i++) {
        const col = matrixCols[i];
        const ch = MATRIX_CHARS[(frameTick + i * 7 + Math.floor(col.y)) % MATRIX_CHARS.length];
        ctx.fillStyle = `rgba(0, 255, 136, ${0.22 * Math.min(1.3, cfg.fxIntensity)})`;
        ctx.fillText(ch, col.x, col.y);
        if (Math.random() < 0.08) {
          ctx.fillStyle = "rgba(180, 255, 210, 0.55)";
          ctx.fillText(ch, col.x, col.y);
        }
        col.y += col.speed;
        if (col.y > H + 30 && Math.random() > 0.96) col.y = -20;
      }
    } else {
      ctx.clearRect(0, 0, W, H);
    }

    if (!cfg.reduceMotion && cfg.fxIntensity > 0.05) {
      if (cfg.theme === "vibe") {
        for (const p of particles) {
          if (p.orb) {
            p.x += p.vx; p.y += p.vy;
            if (p.x < -p.r * 0.3 || p.x > W + p.r * 0.3) p.vx *= -1;
            if (p.y < -p.r * 0.3 || p.y > H + p.r * 0.3) p.vy *= -1;
            const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
            g.addColorStop(0, p.color);
            g.addColorStop(1, "rgba(0,0,0,0)");
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
            ctx.fill();
          } else {
            p.ph += 0.025;
            p.x += p.vx + Math.sin(p.ph) * 0.14;
            p.y += p.vy;
            if (p.y < -10) { p.y = H + 10; p.x = Math.random() * W; }
            if (p.x < -10) p.x = W + 10;
            if (p.x > W + 10) p.x = -10;
            const a = p.a * (0.65 + 0.35 * Math.sin(p.ph));
            ctx.fillStyle = `hsla(${p.hue}, 92%, 70%, ${a})`;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      } else if (cfg.theme === "newyear") {
        for (const p of particles) {
          p.sway += 0.018;
          p.x += Math.sin(p.sway) * p.swayAmp + 0.18;
          p.y += p.vy;
          if (p.y > H + 10) { p.y = -10; p.x = Math.random() * W; }
          if (p.x > W + 10) p.x = -10;
          ctx.fillStyle = `rgba(224, 242, 254, ${p.a})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (cfg.theme === "halloween") {
        // Bottom creeping fog
        const fog = ctx.createLinearGradient(0, H * 0.72, 0, H);
        fog.addColorStop(0, "rgba(157, 78, 221, 0)");
        fog.addColorStop(1, "rgba(157, 78, 221, 0.16)");
        ctx.fillStyle = fog;
        ctx.fillRect(0, H * 0.72, W, H * 0.28);
        for (const p of particles) {
          if (p.kind === "ember") {
            p.ph += 0.03;
            p.y += p.vy;
            p.x += Math.sin(p.ph) * 0.4;
            if (p.y < -12) { p.y = H + 12; p.x = Math.random() * W; }
            ctx.globalAlpha = 0.28 + 0.3 * Math.sin(p.ph);
            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
            ctx.fill();
            ctx.globalAlpha = 1;
          } else {
            p.wing += 0.22;
            p.x += p.vx;
            p.y += Math.sin(p.wing * 0.3) * 0.45;
            if (p.x > W + 40) p.x = -40;
            if (p.x < -40) p.x = W + 40;
            drawBat(ctx, p.x, p.y, p.size, p.wing, 0.75);
          }
        }
      } else if (cfg.theme === "sakura") {
        for (const p of particles) {
          p.sway += 0.025;
          p.rot += p.vrot;
          p.x += p.vx + Math.sin(p.sway) * 0.6;
          p.y += p.vy;
          if (p.y > H + 15) { p.y = -15; p.x = Math.random() * W; }
          if (p.x > W + 15) p.x = -15;
          drawPetal(ctx, p.x, p.y, p.size, p.rot, p.a);
        }
      }
    }

    // One-shot bursts (bat swarm / sakura gust)
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      b.x += b.vx; b.y += b.vy;
      if (b.kind === "bat") {
        b.wing += 0.38;
        drawBat(ctx, b.x, b.y, b.size, b.wing, 0.92);
      } else {
        b.rot += b.vrot;
        drawPetal(ctx, b.x, b.y, b.size, b.rot, 0.85);
      }
      if (b.x > W + 80 || b.y > H + 80) bursts.splice(i, 1);
    }

    // Fireworks
    for (let i = fireworks.length - 1; i >= 0; i--) {
      const f = fireworks[i];
      f.x += f.vx; f.y += f.vy;
      f.vy += 0.06;
      f.vx *= 0.985;
      f.life -= f.decay;
      if (f.life <= 0) { fireworks.splice(i, 1); continue; }
      ctx.globalAlpha = Math.max(0, f.life);
      ctx.fillStyle = f.color;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.size * f.life + 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // Halloween lightning flash
    if (flashAlpha > 0.005) {
      ctx.fillStyle = `rgba(216, 180, 254, ${flashAlpha})`;
      ctx.fillRect(0, 0, W, H);
      flashAlpha *= 0.84;
    }
  }

  function updateNyCountdown() {
    const el = document.getElementById("nyCountdownPill");
    if (!el || cfg.theme !== "newyear") return;
    const now = new Date();
    const target = new Date(now.getFullYear() + 1, 0, 1, 0, 0, 0);
    const diff = Math.max(0, Math.floor((target - now) / 1000));
    const d = Math.floor(diff / 86400);
    const h = Math.floor((diff % 86400) / 3600);
    const m = Math.floor((diff % 3600) / 60);
    const s = diff % 60;
    const pad = (n) => (n < 10 ? "0" + n : String(n));
    el.textContent = `🎄 До ${now.getFullYear() + 1}: ${d}д ${pad(h)}:${pad(m)}:${pad(s)}`;
  }

  function init() {
    canvas = document.getElementById("fxCanvas");
    if (canvas) ctx = canvas.getContext("2d");
    buildGarland();
    applyVars();
    resize();
    window.addEventListener("resize", resize);
    if (!rafId) loop();
    if (!nyTimerId) {
      updateNyCountdown();
      nyTimerId = setInterval(updateNyCountdown, 1000);
    }
    document.addEventListener("keydown", () => playKeyClick());
  }

  function buildGarland() {
    const g = document.getElementById("nyGarland");
    if (!g || g.childElementCount > 0) return;
    const colors = ["#ef4444", "#facc15", "#38bdf8", "#4ade80", "#e879f9", "#fb923c"];
    for (let i = 0; i < 24; i++) {
      const bulb = document.createElement("span");
      bulb.className = "ny-bulb";
      bulb.style.setProperty("--bc", colors[i % colors.length]);
      bulb.style.animationDelay = ((i % 6) * 0.28) + "s";
      g.appendChild(bulb);
    }
  }

  root.PspwlkThemes = {
    THEMES,
    DEFAULT_CFG,
    init,
    getConfig: () => Object.assign({}, cfg),
    saveConfig,
    getThemeMeta,
    setTheme,
    triggerThemePerk,
    spawnFirework,
    toggleLofi,
    playKeyClick,
    rebuildParticles,
  };
})(typeof window !== "undefined" ? window : globalThis);
