'use strict';
(() => {
  const { C, moveSlide, decodeMap, speedMultAt } = Shared;
  const DT = 1 / C.SIM_HZ;
  const $ = (id) => document.getElementById(id);
  const canvas = $('game');
  const ctx = canvas.getContext('2d');
  const TILE = C.TILE;
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);

  // ------------------------------------------------------------------ constants
  const SK = {
    bolt: { cd: 0.45, dur: 0.42 }, slash: { cd: 0.85, dur: 0.44 }, burst: { cd: 7.0, dur: 0.62 },
    quake: { cd: 9.0, dur: 0.9 }, dash: { cd: 2.4, dur: C.DASH_TIME },
  };
  const SK_ORDER = ['bolt', 'slash', 'burst', 'quake', 'dash'];
  const ACT_NAME = [null, 'bolt', 'slash', 'burst', 'quake', 'dash'];
  // attack-atlas frame lists (see tools/slice_chars.py: rows of 8)
  const ATK_FRAMES = { bolt: [0, 1, 5, 6], slash: [2, 3, 4, 7], burst: [8, 9, 13, 14, 15], quake: [16, 19, 22, 23], dash: [17, 18] };
  const PCOL = ['#b45cff', '#4fd8ff', '#ffd24f', '#ff6a8a', '#7dff8a', '#ff9a3c', '#e8e8ff', '#ff5cf0'];
  const PLAYER_SCALE = 0.86;
  const T_BLOCK = 17;

  const SMALL = new Set(['torch', 'torch_off', 'candelabra', 'candle', 'lantern_a', 'lantern', 'candle2', 'candle3', 'blood_small', 'blood_big', 'rat_dead', 'spider',
    'scratch', 'blood_splat', 'ribs', 'bones', 'skull', 'bone', 'arm', 'candle_stub', 'key_old', 'doll1', 'doll2', 'doll3', 'chest_small', 'key_silver', 'key_gold',
    'lever_off', 'lever_on', 'wisp_grey', 'wisp_red', 'skull_trap', 'blood_tile', 'rune_tile', 'crate_door', 'pit', 'wisp_blue', 'wisp_green']);
  const PSCALE = { web: 0.95, web_corner: 0.95, vines: 0.9, vines2: 0.9, mirror: 0.72, doll1: 0.52, doll2: 0.52, doll3: 0.55, chest_small: 0.7, bones: 0.7, ribs: 0.75, skull: 0.55,
    blood_big: 0.9, blood_splat: 0.8, skull_trap: 0.55, torch: 0.66, lantern: 0.62, lantern_a: 0.62, candelabra: 0.62, spider: 0.5, rat_dead: 0.6, scratch: 0.8, arm: 0.6, bone: 0.6 };
  const LIGHTS = {
    torch: [255, 150, 60, 240], lantern: [255, 190, 90, 200], lantern_a: [255, 190, 90, 200], candle: [255, 200, 110, 120], candle2: [255, 200, 110, 120],
    candle3: [255, 200, 110, 120], candle_stub: [255, 200, 110, 100], candelabra: [255, 190, 100, 175], altar_candles: [255, 170, 90, 200],
    pentagram_stand: [255, 40, 70, 210], wisp_blue: [90, 200, 255, 150], wisp_green: [100, 255, 170, 150], wisp_red: [255, 60, 70, 150], wisp_grey: [200, 210, 230, 120],
  };

  const touch = { on: false, mx: 0, my: 0, sprint: false, f: false, fLatch: 0, fire: false, aim: null, lastDir: 0, lastAt: -9999, seen: false, count: 0 };
  // ------------------------------------------------------------------ canvas sizing
  let W = 0, H = 0, DPR = 1, S = 1, ZOOM = 1;
  const dk = document.createElement('canvas');
  const dkc = dk.getContext('2d');
  // mức đồ hoạ: 0 = cao, 1 = vừa, 2 = thấp (nút FIX LAG chuyển vòng quanh)
  let perf = 0; try { perf = clamp(+localStorage.getItem('he_perf') || 0, 0, 2); } catch (e) { /* ignore */ }
  const PERF_NAME = ['CAO', 'VỪA', 'THẤP'];
  // tuỳ chọn trong CÀI ĐẶT (lưu he_opts): rung màn hình, tự toàn màn hình + khoá ngang (điện thoại)
  const opt = { shake: 1, fs: 1 };
  try { const o = JSON.parse(localStorage.getItem('he_opts') || '{}'); if (o.shake === 0) opt.shake = 0; if (o.fs === 0) opt.fs = 0; } catch (e) { /* ignore */ }
  const PERF_DPR = { get 0() { return touch.on ? 1.5 : 2; }, 1: 1, 2: 0.75 }, PERF_DK = [2, 3, 4], PERF_PART = [900, 350, 120];
  function resize() {
    DPR = Math.min(PERF_DPR[perf], window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    ZOOM = clamp(H / 640, 0.85, 1.7);
    S = ZOOM * DPR;
    dk.width = Math.ceil(canvas.width / PERF_DK[perf]); dk.height = Math.ceil(canvas.height / PERF_DK[perf]);
  }
  window.addEventListener('resize', resize);
  resize();

  // ------------------------------------------------------------------ asset loading
  const IMG = {};
  let SPR = null, PR = null, SKN = null, TDJ = null;
  const tileCv = [];
  const sprites = {}; // light sprites
  function loadImage(name, src) {
    return new Promise((res, rej) => { const im = new Image(); im.onload = () => { IMG[name] = im; res(); }; im.onerror = () => rej(new Error('Không tải được ' + src)); im.src = src; });
  }
  async function loadAll() {
    const imgs = ['tiles', 'props', 'attacks_p', 'moves_p', 'char_p2', 'char_r', 'mon_g', 'mon_s', 'mon_b', 'vfx_r', 'char_c', 'vfx_c', 'mon_t', 'vfx_t', 'char_e', 'char_ea', 'vfx_e'];
    let n = 0; const total = imgs.length + 4;
    const tick = () => { const w = (++n / total * 100) + '%'; $('loadbar').firstElementChild.style.width = w; const tb = $('tbar'); if (tb) tb.style.width = w; };
    const tasks = imgs.map((k) => loadImage(k, 'assets/' + k + '.png').then(tick));
    tasks.push(fetch('assets/sprites.json').then((r) => r.json()).then((j) => { SPR = j; tick(); }));
    tasks.push(fetch('assets/skins2.json').then((r) => r.json()).then((j) => { SKN = j; tick(); }));
    tasks.push(fetch('assets/tdt.json').then((r) => r.json()).then((j) => { TDJ = j; tick(); }));
    tasks.push(fetch('assets/props.json').then((r) => r.json()).then((j) => { PR = j; tick(); }));
    await Promise.all(tasks);
    // pre-scale ground tiles to TILE x TILE once
    for (let i = 0; i < 21; i++) {
      const c = document.createElement('canvas'); c.width = c.height = TILE;
      const g = c.getContext('2d'); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.drawImage(IMG.tiles, (i % 7) * 64, Math.floor(i / 7) * 64, 64, 64, 0, 0, TILE, TILE);
      tileCv.push(c);
    }
    // light sprites
    sprites.cut = radial(256, [[0, 'rgba(255,255,255,1)'], [0.3, 'rgba(255,255,255,.88)'], [0.65, 'rgba(255,255,255,.3)'], [1, 'rgba(255,255,255,0)']]);
  }
  function radial(size, stops) {
    const c = document.createElement('canvas'); c.width = c.height = size;
    const g = c.getContext('2d'); const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    for (const [o, col] of stops) gr.addColorStop(o, col);
    g.fillStyle = gr; g.fillRect(0, 0, size, size); return c;
  }
  const glowCache = {};
  function glow(r, g, b) {
    const k = r + ',' + g + ',' + b;
    return glowCache[k] || (glowCache[k] = radial(128, [[0, `rgba(${r},${g},${b},.55)`], [0.4, `rgba(${r},${g},${b},.22)`], [1, `rgba(${r},${g},${b},0)`]]));
  }

  // ------------------------------------------------------------------ audio (all synthesised)
  // mp3 hiệu ứng riêng cho từng nhân vật (0 Bóng Đêm, 1 Huyết Hoa, 2 Kim Tiền) + tiếng chết từng loại quái.
  // Thiếu file / chưa tải xong thì tự dùng tiếng synth bên dưới.
  const SKILL_SFX = ['bolt', 'slash', 'burst', 'quake', 'dash'];
  const SFX_NAMES = [].concat(...SKILL_SFX.map((n) => [0, 1, 2].map((k) => n + '_' + k)), ['die_g', 'die_s', 'die_b', 'die_t']);
  const SFXG = { bolt: 0.75, slash: 0.75, burst: 0.9, quake: 1.0, dash: 0.6, die_g: 0.8, die_s: 0.8, die_b: 1.0, die_t: 1.0 };
  const AU = {
    ctx: null, master: null, out: null, on: true, hb: 0,
    vol: { m: 1, music: 1, sfx: 1 },            // 0..1, chỉnh ở ÂM THANH, lưu he_audio
    load() {
      try {
        const j = JSON.parse(localStorage.getItem('he_audio') || '{}'); const v = (x, d) => (typeof x === 'number' && isFinite(x) ? Math.min(1, Math.max(0, x)) : d);
        this.vol.m = v(j.m, 1); this.vol.music = v(j.music, 1); this.vol.sfx = v(j.sfx, 1); if (j.on === false) this.on = false;
      } catch (e) { /* ignore */ }
    },
    save() { try { localStorage.setItem('he_audio', JSON.stringify({ m: this.vol.m, music: this.vol.music, sfx: this.vol.sfx, on: this.on })); } catch (e) { /* ignore */ } },
    applyVol() {
      if (!this.ctx) return; const t = this.ctx.currentTime;
      this.out.gain.setTargetAtTime(this.on ? 0.55 * this.vol.m : 0, t, 0.03);   // tổng
      this.master.gain.setTargetAtTime(this.vol.sfx, t, 0.03);                  // hiệu ứng + môi trường (drone, thì thầm...)
      if (this.bgm) { if (this.bgmGain) { const g = this.bgmGain.gain; g.cancelScheduledValues(t); g.setTargetAtTime(this.bgmLevel(), t, 0.05); } else this.bgm.volume = Math.min(1, this.bgmLevel()); }
      if (this.themeSrc && this.themeGain) { const g = this.themeGain.gain; g.cancelScheduledValues(t); g.setTargetAtTime(0.6 * this.vol.music, t, 0.05); }
    },
    init() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      this.ctx = new AC(); this.out = this.ctx.createGain(); this.out.connect(this.ctx.destination);
      this.master = this.ctx.createGain(); this.master.connect(this.out); this.applyVol();
      this.noiseBuf = this.ctx.createBuffer(1, this.ctx.sampleRate * 1.5, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.drone();
      setInterval(() => this.whisper(), 7000);
      this.music(); this.loadSfx();
      document.addEventListener('visibilitychange', () => { this.music(); this.themeSync(); });
    },
    resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); },
    toggle() {
      this.on = !this.on; this.save(); this.applyVol();
      this.music(); this.themeSync(); const b = document.getElementById('mutebtn'); if (b) b.textContent = this.on ? '🔊' : '🔇';
    },
    // nhạc nền (mp3 lặp) — đi qua WebAudio để chỉnh âm lượng được cả trên iOS, tắt theo phím M / nút 🔊
    bgm: null, bgmGain: null, bgmVol: 0.42,
    music() {
      if (!this.ctx) return;
      if (!this.bgm) {
        const a = new Audio('assets/music_ambient.mp3'); a.loop = true; a.preload = 'auto'; a.crossOrigin = 'anonymous';
        try {
          const src = this.ctx.createMediaElementSource(a); this.bgmGain = this.ctx.createGain(); this.bgmGain.gain.value = 0;
          src.connect(this.bgmGain); this.bgmGain.connect(this.out);
        } catch (e) { a.volume = Math.min(1, this.bgmLevel()); this.bgmGain = null; }
        this.bgm = a;
      }
      const a = this.bgm;
      if (this.on && !document.hidden) {
        const p = a.play(); if (p && p.catch) p.catch(() => {});
        if (this.bgmGain) { const g = this.bgmGain.gain, t = this.ctx.currentTime; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(this.bgmLevel(), t + 2.5); }
      } else a.pause();
    },
    bgmLevel() { return this.bgmVol * this.vol.music * (this.themeSrc ? 0.3 : 1); },
    // ---- mp3 hiệu ứng (tải 1 lần, phát qua WebAudio, đi theo thanh HIỆU ỨNG)
    sfx: {}, themeWant: false, themeSrc: null, themeGain: null,
    loadSfx() {
      const load = (key, url) => fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
        .then((b) => new Promise((ok, no) => this.ctx.decodeAudioData(b, ok, no)))
        .then((buf) => { this.sfx[key] = buf; if (key === 'theme') this.themeSync(); }).catch(() => { /* thiếu file -> dùng synth */ });
      for (const n of SFX_NAMES) load(n, 'assets/sfx/' + n + '.mp3');
      load('theme', 'assets/music_tdt.mp3');
    },
    buf(key, vol, rate) {
      const b = this.sfx[key]; if (!b) return false;
      const c = this.ctx, s = c.createBufferSource(), g = c.createGain();
      s.buffer = b; s.playbackRate.value = rate; g.gain.value = vol; s.connect(g); g.connect(this.master); s.start();
      return true;
    },
    // nhạc săn mồi Tiêu Dao Tử (đi theo thanh NHẠC NỀN): bật khi boss còn sống trên bản đồ, nhạc nền thường nhỏ lại
    theme(on) { if (on === this.themeWant) return; this.themeWant = on; this.themeSync(); },
    themeSync() {
      if (!this.ctx) return;
      const want = this.themeWant && this.on && !document.hidden && !!this.sfx.theme;
      const c = this.ctx, t = c.currentTime;
      if (want && !this.themeSrc) {
        const s = c.createBufferSource(), g = c.createGain();
        s.buffer = this.sfx.theme; s.loop = true; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.6 * this.vol.music, t + 2);
        s.connect(g); g.connect(this.out); s.start(); this.themeSrc = s; this.themeGain = g;
      } else if (!want && this.themeSrc) {
        const s = this.themeSrc, g = this.themeGain; this.themeSrc = null; this.themeGain = null;
        g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(0, t + 1.5);
        try { s.stop(t + 1.6); } catch (e) { /* đã dừng */ }
      } else return;
      if (this.bgmGain && this.on) { const bg = this.bgmGain.gain; bg.cancelScheduledValues(t); bg.setValueAtTime(bg.value, t); bg.linearRampToValueAtTime(this.bgmLevel(), t + 2); }
    },
    drone() {
      const c = this.ctx, g = c.createGain(); g.gain.value = 0.07;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 180;
      for (const f of [49, 50.6, 73.4]) { const o = c.createOscillator(); o.type = f > 70 ? 'sine' : 'sawtooth'; o.frequency.value = f; o.connect(lp); o.start(); }
      const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 0.07; lg.gain.value = 0.035; lfo.connect(lg); lg.connect(g.gain); lfo.start();
      lp.connect(g); g.connect(this.master);
    },
    tone(freq, dur, type = 'sine', vol = 0.2, slide = 0, delay = 0) {
      if (!this.ctx || !this.on) return; const c = this.ctx, t = c.currentTime + delay;
      const o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(freq, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
    },
    noise(dur, vol = 0.2, freq = 1200, q = 0.7, type = 'bandpass', sweep = 0, delay = 0) {
      if (!this.ctx || !this.on) return; const c = this.ctx, t = c.currentTime + delay;
      const s = c.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
      const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
      if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(40, freq + sweep), t + dur);
      const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random()); s.stop(t + dur + 0.02);
    },
    whisper() { if (!this.ctx || !this.on || Math.random() < 0.3) return; this.noise(rand(1.2, 2.4), 0.05, rand(500, 1800), 6, 'bandpass', rand(-300, 300)); if (Math.random() < 0.4) this.tone(rand(90, 160), 1.8, 'triangle', 0.025, -30); },
    heart() { this.tone(60, 0.14, 'sine', 0.55, -25); this.tone(52, 0.16, 'sine', 0.4, -20, 0.2); },
    play(name, vol = 1, arg) {
      if (!this.ctx || !this.on) return; this.resume(); const v = vol;
      // arg: kỹ năng -> skin của người dùng (0/1/2); 'die' -> loại quái (g/s/b/t)
      let key = null;
      if (SKILL_SFX.includes(name)) key = name + '_' + (arg === 1 || arg === 2 ? arg : 0);
      else if (name === 'die' && arg) key = 'die_' + arg;
      if (key && this.sfx[key] && this.buf(key, vol * (SFXG[key] || SFXG[key.slice(0, -2)] || 0.8), key.startsWith('die') ? 1 : 0.96 + Math.random() * 0.08)) return;
      switch (name) {
        case 'bolt': this.tone(820, 0.2, 'sawtooth', 0.11 * v, -600); this.noise(0.18, 0.08 * v, 2600, 1, 'bandpass', -1800); break;
        case 'slash': this.noise(0.22, 0.2 * v, 3000, 0.8, 'bandpass', -2200); this.tone(300, 0.18, 'triangle', 0.08 * v, -200); break;
        case 'burst': this.tone(140, 0.55, 'sine', 0.5 * v, -110); this.noise(0.5, 0.28 * v, 900, 0.5, 'lowpass', -700); this.tone(520, 0.35, 'sawtooth', 0.06 * v, -400); break;
        case 'warn': this.tone(90, 0.6, 'sawtooth', 0.07 * v, 60); break;
        case 'quake': this.tone(70, 0.8, 'sine', 0.6 * v, -45); this.noise(0.7, 0.4 * v, 500, 0.5, 'lowpass', -380); break;
        case 'dash': this.noise(0.24, 0.16 * v, 1800, 0.6, 'bandpass', 2400); break;
        case 'hit': this.noise(0.09, 0.2 * v, 1500, 1.5); this.tone(180, 0.08, 'square', 0.07 * v, -100); break;
        case 'die': this.tone(260, 0.5, 'sawtooth', 0.1 * v, -200); this.noise(0.4, 0.14 * v, 700, 1, 'bandpass', -500); break;
        case 'phit': this.tone(90, 0.25, 'sine', 0.55 * v, -50); this.noise(0.2, 0.3 * v, 600, 0.8, 'lowpass'); break;
        case 'key': [880, 1318, 1760].forEach((f, i) => this.tone(f, 0.5, 'sine', 0.16, 0, i * 0.1)); break;
        case 'gate': this.tone(55, 3.2, 'sawtooth', 0.22, -20); this.noise(3, 0.25, 300, 0.5, 'lowpass', -150); break;
        case 'heal': [520, 660, 880].forEach((f, i) => this.tone(f, 0.2, 'triangle', 0.1, 0, i * 0.06)); break;
        case 'down': this.tone(200, 0.9, 'sawtooth', 0.14, -150); break;
        case 'revive': [330, 440, 660].forEach((f, i) => this.tone(f, 0.35, 'sine', 0.14, 0, i * 0.09)); break;
        case 'roar': this.tone(70, 1.1, 'sawtooth', 0.32 * v, -30); this.tone(110, 0.9, 'square', 0.1 * v, -60); this.noise(1.0, 0.35 * v, 420, 0.7, 'lowpass', -200); break;
        case 'pounce': this.noise(0.35, 0.3 * v, 1400, 0.7, 'bandpass', 1800); this.tone(150, 0.3, 'sawtooth', 0.1 * v, 120); break;
        case 'land': this.tone(60, 0.6, 'sine', 0.55 * v, -35); this.noise(0.5, 0.35 * v, 600, 0.5, 'lowpass', -400); break;
        case 'sniff': [0, 0.16, 0.32].forEach((d) => this.noise(0.12, 0.12 * v, 2200, 2, 'bandpass', -900, d)); break;
        case 'frenzy': this.tone(90, 1.4, 'sawtooth', 0.28 * v, 90); this.tone(180, 1.2, 'square', 0.08 * v, 160); this.noise(1.2, 0.3 * v, 800, 0.6, 'lowpass', 600); break;
        case 'orb': this.tone(160, 0.5, 'sawtooth', 0.12 * v, 140); this.noise(0.4, 0.1 * v, 700, 1, 'bandpass', 700); break;
        case 'msg': this.tone(660, 0.1, 'sine', 0.06); break;
        case 'win': [392, 523, 659, 784].forEach((f, i) => this.tone(f, 0.8, 'triangle', 0.14, 0, i * 0.18)); break;
        case 'lose': [220, 185, 147, 110].forEach((f, i) => this.tone(f, 1.1, 'sawtooth', 0.1, -20, i * 0.3)); break;
      }
    },
  };
  AU.load();
  const near = (x, y) => { const d = Math.hypot(x - cam.x, y - cam.y); return clamp(1 - d / 760, 0, 1); };

  // ------------------------------------------------------------------ state
  let ws = null, myId = 0, connected = false, map = null, started = false;
  const snaps = [];
  let lastSnap = null, meInfo = { cd: [0, 0, 0, 0, 0], st: 100, rev: 0, dt: 0 };
  let isWorld = false, srvSkin = 0, PF = null;   // PF = hồ sơ nhân vật (level, chỉ số, kho đồ) do server gửi
  const loc = { skin: 0, x: 0, y: 0, face: 1, act: null, dashT: 0, dashX: 0, dashY: 0, mv: 0, offX: 0, offY: 0, hp: 100, st: 0, stamina: 100, seq: 0, ready: false, aim: 0 };
  const hist = [];
  const lcd = { bolt: 0, slash: 0, burst: 0, quake: 0, dash: 0 };
  const cam = { x: 0, y: 0, tx: 0, ty: 0, shake: 0 };
  let pendingSk = [];
  const keys = {}; const mouse = { x: 0, y: 0, l: false, r: false };
  let ground = null, sortedProps = [], overlayProps = [], lightProps = [], explored = null, minimapDirty = true;
  let tm = 0, ambient = 0.9, ping = 0, chatOpen = false, specIdx = 0, lastZone = '', zoneT = 0, gateOpen = false, status = 'play';
  const names = new Map(); // id -> {name,color}
  const particles = [], fxs = [], texts = [], stains = [];
  // Tiêu Dao Tử: dấu đánh hơi trên người chơi (id -> hết hạn), làm chậm (id -> hết hạn), thời gian chậm còn lại của mình
  const huntMark = new Map(), slowMark = new Map(); let slowLeft = 0;
  const eState = new Map();
  const mini = $('mini'), minic = mini.getContext('2d');
  let miniImg = null;

  // ------------------------------------------------------------------ map build
  function buildMap(msg) {
    map = decodeMap(msg);
    const gw = map.w * TILE, gh = map.h * TILE;
    ground = document.createElement('canvas'); ground.width = gw; ground.height = gh;
    const g = ground.getContext('2d');
    const hash = (x, y) => { let h = (x * 374761393 + y * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
      const i = y * map.w + x, t = map.ground[i];
      g.drawImage(tileCv[t] || tileCv[0], x * TILE, y * TILE);
      if (t === T_BLOCK && map.flags[i] === 1) { g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect(x * TILE, y * TILE, TILE, TILE); }
      const v = hash(x, y); g.fillStyle = `rgba(0,0,0,${(v * 0.14).toFixed(3)})`; g.fillRect(x * TILE, y * TILE, TILE, TILE);
    }
    // wall shadows cast on the floor south of walls, and a dark lip at the base of walls
    for (let y = 0; y < map.h - 1; y++) for (let x = 0; x < map.w; x++) {
      const i = y * map.w + x;
      if (map.flags[i] === 1 && map.flags[i + map.w] !== 1) {
        const gr = g.createLinearGradient(0, (y + 1) * TILE, 0, (y + 1) * TILE + 22);
        gr.addColorStop(0, 'rgba(0,0,0,.65)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr; g.fillRect(x * TILE, (y + 1) * TILE, TILE, 22);
        g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect(x * TILE, (y + 1) * TILE - 3, TILE, 3);
      }
    }
    const rest = [];
    for (const p of map.props) {
      if (p.d || (p.z && p.z < 0)) drawProp(g, p, 0, true);
      else if (p.z && p.z >= 1) overlayProps.push(p);
      else rest.push(p);
      if (p.l) lightProps.push(p);
    }
    sortedProps = rest.sort((a, b) => a.y - b.y);
    explored = new Uint8Array(map.w * map.h);
    miniImg = minic.createImageData(map.w, map.h);
    minimapDirty = true;
  }

  function propDims(p) {
    const r = PR[p.n]; if (!r) return null;
    const sc = PSCALE[p.n] || (SMALL.has(p.n) ? 0.62 : 1);
    return { r, w: r[2] * sc, h: r[3] * sc };
  }
  function drawProp(g, p, t, flat) {
    const d = propDims(p); if (!d) return;
    let x = p.x, y = p.y + (p.y2 || 0);
    if (p.float) y += Math.sin(t * 2 + p.x) * 4 - 16;
    if (p.d) g.drawImage(IMG.props, d.r[0], d.r[1], d.r[2], d.r[3], x - d.w / 2, y - d.h / 2, d.w, d.h);
    else g.drawImage(IMG.props, d.r[0], d.r[1], d.r[2], d.r[3], x - d.w / 2, y - d.h, d.w, d.h);
  }

  // ------------------------------------------------------------------ networking
  function connect(tok, srv, skin) {
    return new Promise((resolve, reject) => {
      ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
      let done = false;
      ws.onopen = () => ws.send(JSON.stringify({ t: 'join', tok, srv, skin, code: codeFor(skin) }));
      ws.onerror = () => { if (!done) reject(new Error('Không kết nối được server.')); };
      ws.onclose = () => { connected = false; if (!done) reject(new Error('Mất kết nối.')); else showDisconnected(); };
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.t === 'welcome') { myId = m.id; connected = true; srvSkin = m.skin || 0; for (const k of m.uk || []) unlocked.add(k); if (m.uk && m.uk.length) refreshLocks(); }
        else if (m.t === 'pf') onPf(m);
        else if (m.t === 'skin') onSkinAck(m);
        else if (m.t === 'roster') { for (const p of m.p) names.set(p.id, { name: p.name, skin: p.skin }); }
        else if (m.t === 'err') { const er = new Error(m.m); er.auth = !!m.auth; if (!done) { done = true; reject(er); } else { er.kicked = true; showKicked(m.m); } }
        else if (m.t === 'map') { buildMap(m); loc.x = m.spawn.x; loc.y = m.spawn.y; cam.x = loc.x; cam.y = loc.y; if (!done) { done = true; resolve(); } }
        else if (m.t === 's') onSnapshot(m);
        else if (m.t === 'pong') ping = Math.round(performance.now() - m.c);
      };
    });
  }
  let kickMsg = '';
  function showKicked(m) { kickMsg = m || ''; }
  function showDisconnected() {
    $('ovt').textContent = 'MẤT KẾT NỐI'; $('ovs').textContent = kickMsg ? kickMsg.toUpperCase() : 'SERVER ĐÃ NGẮT';
    $('ovb').innerHTML = '<button class="big" onclick="location.reload()">VÀO LẠI</button>'; $('overlay').style.display = 'flex';
  }

  function onSnapshot(s) {
    const now = performance.now();
    const pm = new Map(), em = new Map(), prm = new Map();
    for (const p of s.p) pm.set(p[0], p);
    if (s.nm) for (const [id, nm] of s.nm) names.set(id, { name: nm, skin: 0 });
    isWorld = !!(s.g && s.g.w);
    for (const e of s.e) em.set(e[0], e);
    for (const p of s.pr) prm.set(p[0], p);
    snaps.push({ t: now, s, pm, em, prm });
    while (snaps.length > 12) snaps.shift();
    lastSnap = s;
    if (s.me) {
      meInfo = s.me; slowLeft = s.me.sl || 0;
      for (let i = 0; i < 5; i++) { const k = SK_ORDER[i]; if (Math.abs(lcd[k] - s.me.cd[i]) > 0.35) lcd[k] = s.me.cd[i]; }
    }
    // register names for new ids come through events; reconcile local player
    const me = pm.get(myId);
    if (me) {
      loc.hp = me[3]; loc.st = me[7]; loc.kills = me[11] || 0;
      if (!loc.ready) { loc.x = me[1]; loc.y = me[2]; loc.ready = true; }
      const ack = s.a[myId] || 0;
      while (hist.length && hist[0].seq <= ack) hist.shift();
      const sim = { x: me[1], y: me[2] };
      if (loc.st === 0) for (const h of hist) moveSlide(map, sim, h.vx * DT, h.vy * DT, C.PLAYER_R);
      const dx = sim.x - loc.x, dy = sim.y - loc.y;
      if (Math.hypot(dx, dy) > 140 || loc.st !== 0) { loc.x = sim.x; loc.y = sim.y; loc.offX = loc.offY = 0; }
      else { loc.offX -= dx; loc.offY -= dy; loc.x = sim.x; loc.y = sim.y; }
      if (me[10] === 0 && loc.act && loc.act.k === 'dash') { /* keep */ }
    }
    for (const ev of s.ev) handleEvent(ev);
    gateOpen = !!s.g.gate; status = s.g.st;
    if (status !== 'play') showEnd(s); else if ($('overlay').dataset.end) { $('overlay').style.display = 'none'; delete $('overlay').dataset.end; }
  }

  function playerName(id) { const n = names.get(id); return n ? n.name : 'Người chơi'; }

  // ------------------------------------------------------------------ events -> effects
  function burstParticles(x, y, n, col, speed, life, size, grav = 0, glowing = true) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, v = rand(0.25, 1) * speed;
      particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rand(0.5, 1) * life, max: life, size: rand(0.6, 1) * size, col, g: grav, glow: glowing });
    }
  }
  function addText(x, y, txt, col, big) { texts.push({ x: x + rand(-8, 8), y, txt, col, t: 0, big }); }
  function feed(msg, cls) {
    const el = document.createElement('div'); el.textContent = msg; if (cls) el.className = cls;
    const f = $('feed'); f.appendChild(el); while (f.children.length > 7) f.removeChild(f.firstChild);
    setTimeout(() => { el.style.transition = 'opacity 1s'; el.style.opacity = 0; setTimeout(() => el.remove(), 1000); }, 11000);
  }
  const RCOL = [[210, 205, 208], [80, 170, 255], [185, 110, 255], [255, 176, 50]];
  const RARITY = ['Thường', 'Hiếm', 'Sử Thi', 'Huyền Thoại'];
  // Trừ Tà Sư: hiệu ứng riêng (vfx_e.png: hàng 'ground' = nổ/kiếm rơi/khói đất, hàng 'arc' = cung chém/tia). Chỉ phần hình, âm thanh & hạt dùng đường chung.
  function skin3Fx(ev) {
    const c = Math.cos(ev.a || 0), s = Math.sin(ev.a || 0), V = (o) => fxs.push(Object.assign({ t: 0, type: 'vfx', sk: 3, a: 0 }, o));
    switch (ev.k) {
      case 'bolt': V({ dur: 0.22, row: 'arc', f0: 0, f1: 2, x: ev.x + c * 26, y: ev.y - 14 + s * 26, a: ev.a, sc: 0.55, add: 1 }); break;
      case 'slash': if (Math.abs(s) > 0.5) V({ dur: 0.3, row: 'arc', f0: 2, f1: 6, x: ev.x + c * 44, y: ev.y - 14 + s * 44, a: ev.a, sc: 0.85 }); break;
      case 'burst': V({ dur: 0.6, row: 'ground', f0: 4, f1: 7, ground: 1, x: ev.x, y: ev.y - 4, sc: 1.7, sy: 0.7 }); break;
      case 'quake_warn': V({ dur: 0.62, row: 'ground', f0: 0, f1: 0, ground: 1, x: ev.x, y: ev.y, sc: 0.9, sy: 0.7, pulse: 1 }); break;
      case 'quake': V({ dur: 0.6, row: 'ground', f0: 3, f1: 6, x: ev.x, y: ev.y + 14, sc: 1.15, bottom: 1 }); V({ dur: 0.6, row: 'ground', f0: 5, f1: 7, ground: 1, x: ev.x, y: ev.y, sc: 1.4, sy: 0.6 }); break;
      case 'dash': V({ dur: 0.3, row: 'arc', f0: 3, f1: 3, x: ev.x + c * 30, y: ev.y - 14 + s * 30, a: ev.a, sc: 0.6, add: 1 }); break;
      case 'hit': V({ dur: 0.3, row: 'arc', f0: 7, f1: 7, x: ev.x, y: ev.y - 14, a: rand(-0.4, 0.4), sc: 0.5, add: 1 }); break;
    }
  }
  function handleEvent(ev) {
    if (ev.s === 3) skin3Fx(ev);
    switch (ev.k) {
      case 'join': names.set(ev.id, { name: ev.n, skin: ev.s || 0 }); break;
      case 'leave': feed(ev.n + ' đã rời đi.', 'sys'); break;
      case 'msg': feed(ev.m, 'sys'); AU.play('msg'); break;
      case 'chat': feed(ev.n + ': ' + ev.m); AU.play('msg'); break;
      case 'bolt': AU.play('bolt', near(ev.x, ev.y), ev.s); burstParticles(ev.x + Math.cos(ev.a) * 20, ev.y + Math.sin(ev.a) * 20 - 14, 8, sk(ev.s).hit, 120, 0.3, 3);
        if (ev.s === 1) fxs.push({ t: 0, dur: 0.16, type: 'vfx', row: 'beam', f0: 0, f1: 0, x: ev.x + Math.cos(ev.a) * 26, y: ev.y - 14 + Math.sin(ev.a) * 26, a: ev.a, sc: 0.5 });
        else if (ev.s === 2) fxs.push({ t: 0, dur: 0.2, type: 'vfx', sk: 2, row: 'koi', f0: 0, f1: 1, x: ev.x + Math.cos(ev.a) * 30, y: ev.y - 14 + Math.sin(ev.a) * 30, a: ev.a, sc: 0.62, mirror: Math.cos(ev.a) < 0 }); break;
      case 'slash': if (ev.s === 1) fxs.push({ t: 0, dur: 0.3, type: 'vfx', row: 'crescent', f0: 0, f1: 4, x: ev.x + Math.cos(ev.a) * 42, y: ev.y - 14 + Math.sin(ev.a) * 42, a: ev.a, sc: 0.62 });
        else if (ev.s === 2) fxs.push({ t: 0, dur: 0.3, type: 'vfx', sk: 2, row: 'crescent', f0: 0, f1: 4, x: ev.x + Math.cos(ev.a) * 46, y: ev.y - 14 + Math.sin(ev.a) * 46, a: ev.a, sc: 0.95 });
        else if (ev.s !== 3) fxs.push({ t: 0, dur: 0.28, type: 'slash', x: ev.x, y: ev.y - 14, a: ev.a });
        AU.play('slash', near(ev.x, ev.y), ev.s); burstParticles(ev.x + Math.cos(ev.a) * 60, ev.y + Math.sin(ev.a) * 60 - 14, 10, sk(ev.s).slash, 200, 0.35, 3); break;
      case 'burst': fxs.push({ t: 0, dur: 0.5, type: 'ring', x: ev.x, y: ev.y, r: 150, col: sk(ev.s).ring });
        if (ev.s === 1) fxs.push({ t: 0, dur: 0.6, type: 'vfx', ground: 1, row: 'vortex', f0: 0, f1: 5, x: ev.x, y: ev.y - 4, a: 0, sc: 1.4, sy: 0.82 });
        else if (ev.s === 2) fxs.push({ t: 0, dur: 0.6, type: 'vfx', sk: 2, ground: 1, row: 'ring', f0: 0, f1: 5, x: ev.x, y: ev.y - 4, a: 0, sc: 2.0, sy: 1.1 });
        AU.play('burst', near(ev.x, ev.y), ev.s); burstParticles(ev.x, ev.y, 34, sk(ev.s).burst, 360, 0.6, 4); shake(6, ev.x, ev.y); break;
      case 'quake_warn': fxs.push({ t: 0, dur: 0.62, type: 'warn', x: ev.x, y: ev.y, r: 105 });
        if (ev.s === 1) fxs.push({ t: 0, dur: 0.62, type: 'vfx', ground: 1, row: 'lily', f0: 0, f1: 0, x: ev.x, y: ev.y, a: 0, sc: 0.8, sy: 0.8, pulse: 1 });
        else if (ev.s === 2) fxs.push({ t: 0, dur: 0.62, type: 'vfx', sk: 2, ground: 1, row: 'mandala', f0: 0, f1: 0, x: ev.x, y: ev.y, a: 0, sc: 2.1, sy: 0.66, pulse: 1 });
        AU.play('warn', near(ev.x, ev.y)); break;
      case 'quake': fxs.push({ t: 0, dur: 0.6, type: 'quake', x: ev.x, y: ev.y, r: 105, sp: Array.from({ length: 16 }, () => ({ a: Math.random() * TAU, d: rand(0.1, 1), h: rand(28, 62) })) });
        fxs.push({ t: 0, dur: 0.45, type: 'ring', x: ev.x, y: ev.y, r: 120, col: ev.s === 1 ? '255,60,60' : sk(ev.s).ring });
        if (ev.s === 1) {
          fxs.push({ t: 0, dur: 0.6, type: 'vfx', ground: 1, row: 'lily', f0: 1, f1: 5, x: ev.x, y: ev.y, a: 0, sc: 0.9, sy: 0.8 });
          fxs.push({ t: 0, dur: 0.6, type: 'vfx', row: 'pillar', f0: 1, f1: 5, x: ev.x, y: ev.y + 14, a: 0, sc: 0.95, bottom: 1 });
        } else if (ev.s === 2) {
          fxs.push({ t: 0, dur: 0.6, type: 'vfx', sk: 2, ground: 1, row: 'mandala', f0: 1, f1: 5, x: ev.x, y: ev.y, a: 0, sc: 2.3, sy: 0.66 });
          fxs.push({ t: 0, dur: 0.6, type: 'vfx', sk: 2, row: 'pillar', f0: 1, f1: 5, x: ev.x, y: ev.y + 14, a: 0, sc: 1.5, bottom: 1 });
        }
        AU.play('quake', near(ev.x, ev.y), ev.s); burstParticles(ev.x, ev.y, 40, ev.s === 1 ? '#ff4a4a' : ev.s === 2 ? '#ffc94a' : '#9a5cff', 300, 0.7, 4, 200); shake(12, ev.x, ev.y); break;
      case 'dash': AU.play('dash', near(ev.x, ev.y), ev.s);
        if (ev.s === 1) fxs.push({ t: 0, dur: 0.34, type: 'vfx', row: 'dash', f0: 0, f1: 1, x: ev.x + Math.cos(ev.a) * 30, y: ev.y - 14 + Math.sin(ev.a) * 30, a: ev.a, sc: 0.55, mirror: Math.cos(ev.a) < 0 });
        else if (ev.s === 2) fxs.push({ t: 0, dur: 0.34, type: 'vfx', sk: 2, row: 'spear', f0: 1, f1: 3, x: ev.x + Math.cos(ev.a) * 34, y: ev.y - 14 + Math.sin(ev.a) * 34, a: ev.a, sc: 0.85, mirror: Math.cos(ev.a) < 0 });
        else if (ev.s !== 3) fxs.push({ t: 0, dur: 0.3, type: 'dashtrail', x: ev.x, y: ev.y - 10, a: ev.a });
        break;
      case 'hit': addText(ev.x, ev.y - 30, ev.c ? ev.d + '!' : ev.d, ev.c ? '#ffd24f' : sk(ev.s).txt, ev.d >= 50 || !!ev.c); AU.play('hit', near(ev.x, ev.y)); burstParticles(ev.x, ev.y - 10, 6, ev.s === 2 ? '#ffc94a' : ev.s ? '#ff6a6a' : '#ffb3ff', 150, 0.3, 3);
        if (ev.s === 1) fxs.push({ t: 0, dur: 0.32, type: 'vfx', row: 'dash', f0: 2, f1: 5, x: ev.x, y: ev.y - 14, a: rand(-0.4, 0.4), sc: 0.42, add: 1 });
        else if (ev.s === 2) fxs.push({ t: 0, dur: 0.32, type: 'vfx', sk: 2, row: 'spear', f0: 3, f1: 5, x: ev.x, y: ev.y - 14, a: rand(-0.4, 0.4), sc: 0.55, add: 1 }); break;
      case 'die': AU.play('die', near(ev.x, ev.y), ev.t); burstParticles(ev.x, ev.y - 10, 22, ev.t === 'g' ? '#7dff9a' : ev.t === 's' ? '#ff6a7a' : ev.t === 't' ? '#ff7040' : '#ff3050', 170, 0.8, 4, -40);
        stains.push({ x: ev.x, y: ev.y, r: rand(14, 22), a: 0.5 }); if (stains.length > 60) stains.shift(); if (ev.t === 'b' || ev.t === 't') { shake(18, ev.x, ev.y); } if (ev.t === 't') fxs.push({ t: 0, dur: 0.9, type: 'tfx', row: 'roar', f0: 2, f1: 5, x: ev.x, y: ev.y - 40, sc: 1.2 }); break;
      case 'phit': addText(ev.x, ev.y - 40, '-' + ev.d, '#ff5a6e', true); AU.play('phit', ev.id === myId ? 1 : near(ev.x, ev.y) * 0.7);
        burstParticles(ev.x, ev.y - 10, 10, '#ff3050', 160, 0.5, 3); if (ev.id === myId) { shake(8); flashHurt(); } break;
      case 'heal': addText(ev.x, ev.y - 40, ev.v ? '+' + ev.v : '+HP', '#7cf0cf'); AU.play('heal', ev.id === myId ? 1 : 0.4); burstParticles(ev.x, ev.y, 12, '#7cf0cf', 90, 0.8, 3, -60); break;
      case 'pimp': burstParticles(ev.x, ev.y, 10, ev.kind === 'bolt' ? sk(ev.s).hit : '#ff4466', 130, 0.35, 3);
        if (ev.kind === 'bolt' && ev.s === 1) fxs.push({ t: 0, dur: 0.32, type: 'vfx', row: 'beam', f0: 3, f1: 5, x: ev.x, y: ev.y, a: ev.a || 0, sc: 0.5 });
        else if (ev.kind === 'bolt' && ev.s === 2) fxs.push({ t: 0, dur: 0.34, type: 'vfx', sk: 2, row: 'koi', f0: 4, f1: 5, x: ev.x, y: ev.y, a: 0, sc: 0.7 }); break;
      case 'orb': AU.play('orb', near(ev.x, ev.y)); break;
      // ---------------- Tiêu Dao Tử
      case 'tspawn': feed('⚠ TIÊU DAO TỬ đã xuất hiện trong bí cảnh!', 'bad'); AU.play('roar', 0.6); shake(6);
        fxs.push({ t: 0, dur: 1.0, type: 'tfx', row: 'roar', f0: 0, f1: 5, x: ev.x, y: ev.y - 40, sc: 1.4 }); break;
      case 'troar_w': AU.play('warn', near(ev.x, ev.y)); fxs.push({ t: 0, dur: 0.65, type: 'twarn', x: ev.x, y: ev.y, r: ev.r, col: '200,140,255' }); break;
      case 'troar': AU.play('roar', near(ev.x, ev.y)); shake(14, ev.x, ev.y);
        fxs.push({ t: 0, dur: 0.75, type: 'tfx', row: 'roar', f0: 0, f1: 5, x: ev.x, y: ev.y - 45, sc: ev.r / 95, sy: 0.75 });
        fxs.push({ t: 0, dur: 0.6, type: 'ring', x: ev.x, y: ev.y, r: ev.r, col: '200,150,255' });
        for (const id of ev.ids) { slowMark.set(id, performance.now() + 3500); if (id === myId) { feed('Tiếng Gầm! Bạn bị giảm tốc độ.', 'bad'); slowLeft = 3.5; } }
        break;
      case 'tsniff_w': AU.play('sniff', near(ev.x, ev.y)); fxs.push({ t: 0, dur: 0.85, type: 'tfx', row: 'sniff', f0: 0, f1: 3, x: ev.x, y: ev.y + 10, sc: 0.9, bottom: true, ground: true }); break;
      case 'tsniff': huntMark.set(ev.id, performance.now() + ev.d * 1000);
        if (ev.id === myId) { feed('👃 Tiêu Dao Tử đã ĐÁNH HƠI thấy bạn — hắn đang tới!', 'bad'); AU.play('sniff'); }
        else feed('Tiêu Dao Tử đánh hơi thấy ' + ev.n + '.', 'sys');
        break;
      case 'tpounce_w': AU.play('warn', near(ev.x, ev.y)); fxs.push({ t: 0, dur: ev.w || 0.45, type: 'tfx', row: 'pounce', f0: 0, f1: 1, x: ev.x + Math.cos(ev.a) * 40, y: ev.y - 30 + Math.sin(ev.a) * 40, a: ev.a, sc: 0.75, mirror: Math.cos(ev.a) < 0 });
        fxs.push({ t: 0, dur: ev.w || 0.45, type: 'tline', x: ev.x, y: ev.y, a: ev.a, len: 520 }); break;
      case 'tpounce': AU.play('pounce', near(ev.x, ev.y)); fxs.push({ t: 0, dur: 0.4, type: 'tfx', row: 'pounce', f0: 2, f1: 3, follow: ev.id, x: ev.x, y: ev.y, a: ev.a, sc: 0.8, mirror: Math.cos(ev.a) < 0, oy: -40 }); break;
      case 'tland': AU.play('land', near(ev.x, ev.y)); shake(12, ev.x, ev.y);
        fxs.push({ t: 0, dur: 0.5, type: 'tfx', row: 'pounce', f0: 4, f1: 5, x: ev.x, y: ev.y + 18, sc: 0.85, bottom: true });
        burstParticles(ev.x, ev.y, 18, '#ff8a50', 200, 0.5, 4, 120); break;
      case 'tfrenzy': AU.play('frenzy', near(ev.x, ev.y)); shake(10, ev.x, ev.y); feed('🔥 Tiêu Dao Tử CUỒNG SÁT — nhanh và mạnh hơn!', 'bad');
        fxs.push({ t: 0, dur: 1.1, type: 'tfx', row: 'frenzy', f0: 0, f1: 5, follow: ev.id, x: ev.x, y: ev.y, sc: 1.0, bottom: true, oy: 18 }); break;
      case 'tfrenzy_end': break;
      case 'down': feed(ev.n + ' gục!', 'bad'); AU.play('down', ev.id === myId ? 1 : 0.5); break;
      case 'dead': feed(ev.n + ' đã chết.', 'bad'); break;
      case 'revive': AU.play('revive'); break;
      case 'key': AU.play('key'); feed(ev.n + ' nhặt được ' + ev.kn + '!', 'good'); break;
      case 'gate': AU.play('gate'); shake(10); fxs.push({ t: 0, dur: 1.2, type: 'flash' }); break;
      case 'escape': feed(ev.n + ' đã thoát!', 'good'); AU.play('win'); break;
      case 'end': AU.play(ev.s === 'won' ? 'win' : 'lose'); break;
      case 'xp': if (ev.id === myId) addText(ev.x, ev.y - 54, '+' + ev.d + ' XP', '#ffe38a'); break;
      case 'lvl':
        fxs.push({ t: 0, dur: 0.9, type: 'ring', x: ev.x, y: ev.y, r: 90, col: '255,210,80' }); burstParticles(ev.x, ev.y - 20, 26, '#ffd24f', 220, 0.9, 4, -30);
        addText(ev.x, ev.y - 70, 'LEVEL ' + ev.l + '!', '#ffd24f', true);
        if (ev.id === myId) { feed('LÊN CẤP ' + ev.l + '! Máu hồi đầy · +3 điểm chỉ số (bấm 🎒 → CHỈ SỐ)', 'good'); AU.play('win', 0.8); shake(5); } else feed(ev.n + ' lên cấp ' + ev.l + '.', 'sys');
        break;
      case 'loot': if (ev.id === myId) { feed('Nhặt được: ' + ev.n + ' [' + RARITY[ev.r] + ']', 'good'); AU.play('key', 0.7); } break;
      case 'full': if (ev.id === myId) feed('Kho đồ đầy! Mở 🎒 để vứt bớt hoặc dùng bình máu.', 'bad'); break;
      case 'respawn': if (ev.id === myId) { feed(ev.esc ? 'Bạn đã thoát! Quay về nghĩa địa.' : 'Bạn hồi sinh ở nghĩa địa.', ev.esc ? 'good' : 'sys'); AU.play(ev.esc ? 'win' : 'revive'); } break;
      case 'gate_close': AU.play('gate', 0.7); break;
      case 'reset': huntMark.clear(); slowMark.clear(); slowLeft = 0; stains.length = 0; particles.length = 0; hist.length = 0; loc.ready = false; break;
    }
  }
  let shakeAmt = 0;
  function shake(a, x, y) { if (!opt.shake) return; if (x !== undefined) a *= near(x, y); shakeAmt = Math.max(shakeAmt, a); }
  function flashHurt() { const h = $('hurt'); h.style.boxShadow = 'inset 0 0 160px 50px rgba(200,0,30,.65)'; setTimeout(() => (h.style.boxShadow = 'inset 0 0 160px 40px rgba(180,0,20,0)'), 200); }

  // ------------------------------------------------------------------ input
  addEventListener('keydown', (e) => {
    if (!started) return;
    if (uiOpen()) { // đang mở kho đồ / chọn nhân vật / cài đặt: phím chỉ dùng cho bảng đó
      if (e.repeat || (e.target && e.target.tagName === 'INPUT')) return;
      if (e.code === 'Escape' || (e.code === 'KeyI' && invp.classList.contains('on'))) { if (tpanel.classList.contains('on')) closePanel(); else if (invp.classList.contains('on')) closeInv(); else if (!pickFirst) closePick(); e.preventDefault(); }
      return;
    }
    if (chatOpen) { if (e.key === 'Escape') closeChat(); return; }
    if (e.repeat) { if (e.code === 'Space') e.preventDefault(); return; }
    const k = e.code;
    keys[k] = true;
    if (k === 'Enter') { openChat(); e.preventDefault(); }
    else if (k === 'KeyQ') queueSkill('burst');
    else if (k === 'KeyE') queueSkill('quake');
    else if (k === 'Space') { queueSkill('dash'); e.preventDefault(); }
    else if (k === 'Tab') { specIdx++; e.preventDefault(); }
    else if (k === 'KeyM') AU.toggle();
    else if (k === 'KeyI') openInv('inv');
    else if (k === 'KeyC') openInv('st');
    else if (k === 'KeyH') wsend({ t: 'quick' });
    else if (k === 'KeyP') openPick(false);
    else if (k === 'Escape') openPanel('set');
  });
  addEventListener('keyup', (e) => { keys[e.code] = false; });
  addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouse.l = mouse.r = false; });
  canvas.addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });
  canvas.addEventListener('mousedown', (e) => { if (!started || (touch.on && performance.now() - touch.lastAt < 900)) return; mouse.x = e.clientX; mouse.y = e.clientY; if (e.button === 0) { mouse.l = true; } if (e.button === 2) { mouse.r = true; } AU.resume(); });
  addEventListener('mouseup', (e) => { if (e.button === 0) mouse.l = false; if (e.button === 2) mouse.r = false; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  function openChat() { chatOpen = true; const c = $('chatin'); c.style.display = 'block'; c.style.bottom = '-12px'; const i = c.firstElementChild; i.value = ''; i.focus(); }
  function closeChat() { chatOpen = false; const c = $('chatin'); c.style.display = 'none'; c.firstElementChild.blur(); }
  $('chatin').firstElementChild.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const v = e.target.value.trim(); if (v && ws) ws.send(JSON.stringify({ t: 'chat', m: v })); closeChat(); }
    else if (e.key === 'Escape') closeChat();
    e.stopPropagation();
  });

  function mouseWorld() { return { x: cam.x + (mouse.x - W / 2) / ZOOM, y: cam.y + (mouse.y - H / 2) / ZOOM }; }
  function aimInfo() {
    const px = loc.x, py = loc.y - 14;
    if (touch.on) {
      if (touch.aim !== null) return { a: touch.aim, d: 210 };       // finger dragged on the attack button
      let best = null, bd = 430 * 430;                                 // otherwise: nearest monster in range
      if (lastSnap) for (const e of lastSnap.e) { const d2 = (e[2] - loc.x) * (e[2] - loc.x) + (e[3] - loc.y) * (e[3] - loc.y); if (d2 < bd) { bd = d2; best = e; } }
      if (best) return { a: Math.atan2(best[3] - py, best[2] - px), d: Math.sqrt(bd) };
      return { a: touch.lastDir, d: 200 };                             // otherwise: where we are walking
    }
    const m = mouseWorld();
    return { a: Math.atan2(m.y - py, m.x - px), d: Math.hypot(m.x - px, m.y - py) };
  }
  function canAct() { return loc.ready && loc.st === 0 && !loc.act; }
  function queueSkill(k) {
    if (!canAct() || lcd[k] > 0) return;
    const { a, d } = aimInfo();
    pendingSk.push({ k, a: Math.round(a * 1000) / 1000, d: Math.round(d) });
    lcd[k] = SK[k].cd;
    loc.act = { k, t: 0, dur: SK[k].dur };
    if (Math.cos(a) !== 0) loc.face = Math.cos(a) >= 0 ? 1 : -1;
    if (k === 'dash') { loc.dashT = C.DASH_TIME; loc.dashX = Math.cos(a); loc.dashY = Math.sin(a); }
  }

  // ------------------------------------------------------------------ fixed-step local simulation + send input
  let acc = 0, lastFrame = 0, lastPing = 0;
  function stepLocal() {
    for (const k in lcd) lcd[k] = Math.max(0, lcd[k] - DT);
    // chống kẹt: không còn ngón tay nào chạm màn hình mà joystick/nút vẫn "giữ" -> nhả hết
    if (touch.on && touch.seen && touch.count === 0 && (touch.mx || touch.my || touch.fire || touch.f || touch.aim !== null)) releaseTouch();
    // auto-fire while holding mouse
    if (mouse.l || touch.fire) queueSkill('bolt'); else if (mouse.r) queueSkill('slash');
    let mx = 0, my = 0;
    if (!chatOpen) { mx = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0); my = (keys.KeyS || keys.ArrowDown ? 1 : 0) - (keys.KeyW || keys.ArrowUp ? 1 : 0); }
    if (touch.on && (touch.mx || touch.my)) { mx = touch.mx; my = touch.my; }
    const ml = Math.hypot(mx, my); if (ml > 1) { mx /= ml; my /= ml; }
    const moving = ml > 0.05;
    let vx = 0, vy = 0, sprint = false;
    const ai = aimInfo();
    loc.aim = ai.a;
    if (loc.ready && loc.st === 0) {
      let speed = C.WALK;
      sprint = !!(keys.ShiftLeft || keys.ShiftRight || touch.sprint) && moving && meInfo.st > 4 && !loc.act;
      if (sprint) speed = C.SPRINT;
      if (loc.act && loc.act.k !== 'dash') speed *= 0.35;
      speed *= speedMultAt(map, loc.x, loc.y);
      if (slowLeft > 0) { slowLeft -= DT; speed *= 0.5; }
      vx = mx * speed; vy = my * speed;
      if (loc.dashT > 0) { loc.dashT -= DT; vx = loc.dashX * C.DASH_SPEED; vy = loc.dashY * C.DASH_SPEED; }
      moveSlide(map, loc, vx * DT, vy * DT, C.PLAYER_R);
      if (moving && Math.abs(mx) > 0.2 && !loc.act) loc.face = mx >= 0 ? 1 : -1;
      loc.mv = loc.dashT > 0 ? 3 : (moving && !(loc.act && loc.act.k !== 'dash') ? (sprint ? 2 : 1) : 0);
      if (loc.act) { loc.act.t += DT; if (loc.act.t >= loc.act.dur) loc.act = null; }
    } else { loc.act = null; loc.dashT = 0; loc.mv = 0; }
    const seq = ++loc.seq;
    hist.push({ seq, vx, vy });
    if (hist.length > 90) hist.shift();
    if (ws && ws.readyState === 1) {
      const msg = { t: 'in', seq, mx: Math.round(mx * 100) / 100, my: Math.round(my * 100) / 100, sp: sprint ? 1 : 0, f: keys.KeyF || touch.f || touch.fLatch ? 1 : 0, aim: Math.round(ai.a * 100) / 100 };
      if (pendingSk.length) msg.sk = pendingSk;
      ws.send(JSON.stringify(msg));
    }
    pendingSk = [];
    loc.offX *= 0.8; loc.offY *= 0.8;
  }

  // ------------------------------------------------------------------ interpolated world view
  function view() {
    const rt = performance.now() - 105;
    let a = null, b = null;
    for (let i = snaps.length - 1; i >= 0; i--) { if (snaps[i].t <= rt) { a = snaps[i]; b = snaps[i + 1] || null; break; } }
    if (!a) a = snaps[0];
    if (!a) return null;
    let k = 0;
    if (b && b.t > a.t) k = clamp((rt - a.t) / (b.t - a.t), 0, 1);
    const cur = b && k > 0.5 ? b : a;
    const out = { players: [], enemies: [], projs: [], pickups: cur.s.pk, g: cur.s.g };
    const pick = (A, B, id, getA) => { const x = A.get(id), y = B ? B.get(id) : null; return [x, y]; };
    for (const [id, p0] of (b ? b.pm : a.pm)) {
      const p1 = b ? b.pm.get(id) : p0; const p0a = a.pm.get(id) || p1;
      const o = { id, x: lerp(p0a[1], p1[1], a.pm.has(id) ? k : 1), y: lerp(p0a[2], p1[2], a.pm.has(id) ? k : 1), hp: p1[3], face: p1[4], act: p1[5], prog: p1[6], st: p1[7], mv: p1[8], aim: p1[9], inv: p1[10], kills: p1[11] || 0, skin: p1[12] || 0, rev: p1[13] || 0, lv: p1[14] || 1 };
      out.players.push(o);
    }
    for (const [id, e1] of (b ? b.em : a.em)) {
      const e0 = a.em.get(id);
      out.enemies.push({ id, type: e1[1], x: e0 ? lerp(e0[2], e1[2], k) : e1[2], y: e0 ? lerp(e0[3], e1[3], k) : e1[3], hp: e1[4], face: e1[5], anim: e1[6], stun: e1[7], max: e1[8], dir: e1[9] || 0, fz: e1[10] || 0 });
    }
    for (const [id, q1] of (b ? b.prm : a.prm)) {
      const q0 = a.prm.get(id);
      out.projs.push({ id, x: q0 ? lerp(q0[1], q1[1], k) : q1[1], y: q0 ? lerp(q0[2], q1[2], k) : q1[2], kind: q1[3], a: q1[4], skin: q1[5] || 0 });
    }
    return out;
  }

  // ------------------------------------------------------------------ drawing helpers
  // ---- sprite descriptors: {img, cell, ax, fy, pos, sc, fl}
  function L(sheet, img, frame) { const sh = SPR[sheet]; return { img, cell: sh.cell, ax: sh.anchor[0], fy: sh.anchor[1] + sh.feet, pos: sh.frames[frame], sc: PLAYER_SCALE, fl: true }; }
  function K(key, anim, i, fl) {
    const st = SKN[key], list = st.anims[anim]; const n = list.length;
    return { img: IMG[st.file.replace('.png', '')], cell: st.cell, ax: st.ax, fy: st.fy, pos: list[((Math.floor(i) % n) + n) % n], sc: st.sc || 1, fl: fl !== false };
  }
  function M(img, anim, i, sc) {
    const st = SKN.mon, list = st.anims[anim]; const n = list.length;
    return { img, cell: st.cell, ax: st.ax, fy: st.fy, pos: list[((Math.floor(i) % n) + n) % n], sc, fl: true };
  }
  function blit(g, d, x, y, flip, alpha, rot) {
    g.save();
    if (alpha < 1) g.globalAlpha = alpha;
    g.translate(x, y + 12);
    if (flip && d.fl) g.scale(-1, 1);
    if (rot) g.rotate(rot);
    g.drawImage(d.img, d.pos[0], d.pos[1], d.cell[0], d.cell[1], -d.ax * d.sc, -d.fy * d.sc, d.cell[0] * d.sc, d.cell[1] * d.sc);
    g.restore();
  }
  function shadow(g, x, y, r, a = 0.4) {
    g.save(); g.globalAlpha = a; g.fillStyle = '#000'; g.beginPath(); g.ellipse(x, y + 10, r, r * 0.4, 0, 0, TAU); g.fill(); g.restore();
  }
  function dirOf(aim) { const c = Math.cos(aim), s = Math.sin(aim); if (Math.abs(s) > Math.abs(c) * 1.2) return s > 0 ? 'down' : 'up'; return 'side'; }
  // per-skin accent colours: 0 = Bóng Đêm (purple), 1 = Huyết Hoa (red), 2 = Kim Tiền (gold)
  const SKC = [{ hit: '#d9a0ff', slash: '#c78bff', burst: '#c78bff', txt: '#ffe2ff', ring: '190,100,255' }, { hit: '#ff6a6a', slash: '#ff5a5a', burst: '#ff5a5a', txt: '#ffd0c8', ring: '255,70,70' }, { hit: '#ffc94a', slash: '#ffb938', burst: '#ffc94a', txt: '#fff0b8', ring: '255,190,60' }, { hit: '#dfe9ff', slash: '#cfe0ff', burst: '#cfe0ff', txt: '#f4f8ff', ring: '200,220,255' }];
  const sk = (s) => SKC[s === 1 || s === 2 || s === 3 ? s : 0];
  // Trừ Tà Sư: pose đòn lấy từ sheet 'ea' (đã có hiệu ứng dính liền ở pose: cung chém / vòng trăng / kiếm rơi)
  const TS_ACT = { bolt: ['cast', [0, 1, 3, 5]], slash: ['slash', [0, 1, 2, 3, 4, 5, 6, 7]], burst: ['burst', [1, 2, 3, 7]], quake: ['burst', [1, 2, 3, 4, 5, 6]] };
  const hurtT = {}, prevInv = {};
  const RED_ATK = { bolt: [0, 1, 1, 6], slash: [2, 3, 3, 7], burst: [4, 4, 5, 6], quake: [5, 5, 6, 7] };

  /** Pick the frame for a player. Returns {d: descriptor, bob: pixels}. */
  function playerSprite(pl, t, local, skin) {
    const act = local ? (loc.act ? loc.act.k : null) : ACT_NAME[pl.act];
    const prog = local ? (loc.act ? loc.act.t / loc.act.dur : 0) : pl.prog / 100;
    const mv = local ? loc.mv : pl.mv;
    const dir = dirOf(local ? loc.aim : pl.aim);
    const hop = mv ? -Math.abs(Math.sin(t * (mv === 2 ? 15 : 10))) * (mv === 2 ? 4 : 3) : 0;
    if (skin === 3) { // Trừ Tà Sư: 4 hướng x (đứng / đi / chạy) + pose đòn, lướt, bị đánh
      const left = pl.face < 0, E = (a, i) => K('e', a, i, false), A = (a, i) => K('ea', a, i, true);
      if (act && TS_ACT[act]) { const m = TS_ACT[act]; return { d: A(m[0], m[1][Math.min(m[1].length - 1, Math.floor(Math.min(0.999, prog) * m[1].length))]), bob: 0 }; }
      if (mv === 3 || act === 'dash') return { d: A('dash', t * 16), bob: 0 };
      const ht = hurtT[pl.id]; if (ht !== undefined && t - ht < 0.28) return { d: A('hurt', (t - ht) * 12), bob: 0 };
      const pre = mv === 2 ? 'run' : mv === 1 ? 'walk' : 'idle', fr = mv === 2 ? t * 14 : mv === 1 ? t * 10 : t * 6 + pl.id;
      return { d: E(pre + (dir === 'side' ? (left ? 'L' : 'R') : dir === 'up' ? 'Up' : 'Down'), fr), bob: 0 };
    }
    if (skin === 2) { // gold coin mask: front/back idle + two side walk cycles (left-facing and right-facing drawn separately)
      const left = pl.face < 0, kc = (a, i) => K('c', a, i, false), side = (i) => kc(left ? 'walkL' : 'walkR', i);
      const lunge = act ? -Math.sin(Math.min(1, prog) * Math.PI) * 4 : 0;
      const run = (act === 'dash' || mv === 3) ? 18 : (!act && mv === 2) ? 13 : 0; // sprint / dash use the dedicated run cycles
      if (dir === 'side') {
        if (run) return { d: kc(left ? 'runL' : 'runR', t * run), bob: 0 };
        if (act) return { d: side(Math.min(5, prog * 6)), bob: lunge };
        if (mv === 1) return { d: side(t * 10), bob: 0 };
        return { d: kc('idleFront2', t * 7 + pl.id), bob: 0 };
      }
      if (run) return { d: kc(dir === 'up' ? 'runUp' : 'runDown', t * run), bob: 0 };
      if (dir === 'up') return { d: kc('idleUp', act ? prog * 6 : mv ? t * 9 : t * 7 + pl.id), bob: act ? lunge : mv ? hop : 0 };
      return { d: kc('idleDown', act ? prog * 6 : t * 7 + pl.id), bob: act ? lunge : hop };
    }
    if (skin === 1) { // red spear
      if (act === 'dash' || mv === 3) return { d: K('r', 'runSide', t * 18), bob: 0 };
      if (act) { const l = RED_ATK[act]; return { d: K('r', 'attack', l[Math.min(l.length - 1, Math.floor(prog * l.length))]), bob: 0 }; }
      if (dir === 'side') {
        if (mv === 2) return { d: K('r', 'runSide', t * 13), bob: 0 };
        if (mv === 1) return { d: K('r', 'walkSide', t * 10), bob: 0 };
        return { d: K('r', 'idleFront2', t * 7 + pl.id), bob: 0 };
      }
      if (dir === 'up') return mv ? { d: K('r', 'walkUp', t * 9, false), bob: hop } : { d: K('r', 'idleUp', t * 7 + pl.id, false), bob: 0 };
      return { d: K('r', 'idleDown', t * 7 + pl.id, false), bob: hop };
    }
    // purple coat
    if (act) { const l = ATK_FRAMES[act]; return { d: L('attacks', IMG.attacks_p, l[Math.min(l.length - 1, Math.floor(prog * l.length))]), bob: 0 }; }
    if (mv === 3) return { d: L('attacks', IMG.attacks_p, ATK_FRAMES.dash[Math.floor(t * 14) % 2]), bob: 0 };
    if (dir === 'side') {
      if (mv === 2) return { d: L('moves', IMG.moves_p, 14 + (Math.floor(t * 14) % 8)), bob: 0 };
      if (mv === 1) return { d: L('moves', IMG.moves_p, 6 + (Math.floor(t * 11) % 8)), bob: 0 };
      return { d: L('moves', IMG.moves_p, Math.floor(t * 7 + pl.id) % 6), bob: 0 };
    }
    return { d: K('p2', dir === 'up' ? 'idleUp' : 'idleDown', t * 7 + pl.id, false), bob: hop };
  }
  const runRipple = {}; // player id -> last time a gold run ripple was spawned
  function drawPlayer(g, pl, t, local) {
    const col = PCOL[(pl.id - 1) % 8];
    if (pl.st === 2 || pl.st === 3) return;
    const x = pl.x, y = pl.y, skin = local ? loc.skin : pl.skin;
    shadow(g, x, y, 15);
    // coloured ring so players can tell each other apart
    g.save(); g.strokeStyle = col; g.globalAlpha = 0.75; g.lineWidth = 2; g.beginPath(); g.ellipse(x, y + 10, 17, 7, 0, 0, TAU); g.stroke(); g.restore();
    const flip = pl.face < 0;
    if (pl.st === 1) { // downed: lie on the ground
      const d = skin === 3 ? K('ea', 'death', 4, true) : skin === 2 ? K('c', 'idleDown', 0, true) : skin === 1 ? K('r', 'idleDown', 0, true) : L('moves', IMG.moves_p, 0);
      blit(g, d, x, y + 4, flip, 0.75, skin === 3 ? 0 : (flip ? -1 : 1) * Math.PI / 2 * 0.92);
      g.save(); g.fillStyle = '#000'; g.fillRect(x - 20, y - 36, 40, 5); g.fillStyle = '#7cf0cf'; g.fillRect(x - 19, y - 35, 38 * clamp(local ? meInfo.rev : (pl.rev || 0) / 100, 0, 1), 3); g.restore();
      return;
    }
    if (skin === 3) { // nhận biết "vừa bị đánh" (cờ bất tử bật lên không phải do lướt) để chiếu pose bị thương
      const a0 = local ? (loc.act ? loc.act.k : null) : ACT_NAME[pl.act], m0 = local ? loc.mv : pl.mv;
      if (pl.inv && !prevInv[pl.id] && !a0 && m0 !== 3) hurtT[pl.id] = t; prevInv[pl.id] = pl.inv;
    }
    const sp = playerSprite(pl, t, local, skin);
    const mvNow = local ? loc.mv : pl.mv, actNow = local ? (loc.act ? loc.act.k : null) : ACT_NAME[pl.act];
    if (skin === 2 && (mvNow >= 2 || actNow === 'dash') && Math.random() < 0.55) { // run effect: gold dust kicked up behind the feet
      const back = (pl.face < 0 ? 1 : -1) * 6;
      particles.push({ x: x + back + rand(-6, 6), y: y + 8 + rand(-2, 3), vx: rand(-25, 25) + back * 6, vy: rand(-45, -10), life: 0.45, max: 0.45, size: rand(2, 4.5), col: Math.random() < 0.5 ? '#ffc94a' : '#ff8a3a', g: 40, glow: true });
    }
    if (skin === 2 && mvNow >= 2 && t - (runRipple[pl.id] || 0) > 0.22) { runRipple[pl.id] = t; fxs.push({ t: 0, dur: 0.35, type: 'ring', x, y: y + 6, r: 26, col: '255,190,60' }); }
    if (skin === 3 && mvNow >= 2 && Math.random() < 0.4) particles.push({ x: x + (pl.face < 0 ? 5 : -5) + rand(-5, 5), y: y + 8 + rand(-2, 3), vx: rand(-20, 20), vy: rand(-40, -8), life: 0.4, max: 0.4, size: rand(2, 4), col: Math.random() < 0.5 ? '#dfe9ff' : '#9db4d8', g: 30, glow: true });
    const blink = pl.inv && Math.floor(t * 20) % 2 === 0 ? 0.45 : 1;
    blit(g, sp.d, x, y + sp.bob, flip, blink, 0);
  }
  function eStateOf(e, t) {
    let s = eState.get(e.id); if (!s) { s = { atk: 0, seed: Math.random() * 10, last: 0 }; eState.set(e.id, s); }
    if (e.anim === 2 && s.last !== 2) s.atk = t;
    s.last = e.anim; s.seen = t; return s;
  }
  const MON_SC = { g: 0.62, s: 0.52, b: 1.55 };
  // Tiêu Dao Tử: sprite 4 hướng (0 trước, 1 phải, 2 sau, 3 trái); hàng 0-3 đi bộ, 4-7 đứng/ra đòn
  const TDT_SC = 0.78;
  function tdtFrame(row, f) { const c = TDJ.char; return { img: IMG.mon_t, cell: c.cell, ax: c.ax, fy: c.fy, pos: [(f & 3) * c.cell[0], row * c.cell[1]], sc: TDT_SC, fl: false }; }
  function drawTDT(g, e, t, st) {
    const tt = t + st.seed, dir = e.dir & 3;
    shadow(g, e.x, e.y, 34, 0.5);
    if (e.fz) { // cuồng sát: lửa đỏ dưới chân
      vfxT(g, { row: 'frenzy', x: e.x, y: e.y + 16, sc: 0.62, bottom: true }, Math.floor(tt * 10) % 3, 0.75);
      g.save(); g.globalCompositeOperation = 'lighter'; lightSprite(g, e.x, e.y - 40, 110, [255, 50, 40], 0.5); g.restore(); g.globalAlpha = 1;
    }
    let d;
    if (e.anim === 1 || e.anim === 4) d = tdtFrame(dir, Math.floor(tt * (e.anim === 4 ? 16 : e.fz ? 11 : 7)));
    else if (e.anim === 2 || e.anim === 3) d = tdtFrame(4 + dir, Math.floor(tt * 12));
    else d = tdtFrame(4 + dir, Math.floor(tt * 2.2));
    const lift = e.anim === 4 ? -14 : 0;
    blit(g, d, e.x, e.y + lift, false, 1, 0);
    if (e.fz || e.stun || e.anim === 3) { g.save(); g.globalCompositeOperation = 'lighter'; blit(g, d, e.x, e.y + lift, false, e.fz ? 0.35 + Math.sin(t * 18) * 0.12 : 0.4, 0); g.restore(); }
  }
  // khung hiệu ứng skill Tiêu Dao Tử (vfx_t.png: 6 cột x 4 hàng)
  function vfxT(g, f, frame, alpha) {
    const V = TDJ.vfx, r = V.rows.indexOf(f.row), w = V.cell[0], h = V.cell[1], sc = f.sc;
    g.save(); g.translate(f.x, f.y); if (f.a) g.rotate(f.mirror ? f.a + Math.PI : f.a); if (f.mirror) g.scale(-1, 1); if (f.sy) g.scale(1, f.sy);
    g.globalAlpha = alpha;
    g.drawImage(IMG.vfx_t, frame * w, r * h, w, h, -w * sc / 2, f.bottom ? -h * sc : -h * sc / 2, w * sc, h * sc);
    g.restore(); g.globalAlpha = 1;
  }
  function drawEnemy(g, e, t) {
    const st = eStateOf(e, t);
    if (e.type === 't') { drawTDT(g, e, t, st); return; }
    const big = e.type === 'b', sc = MON_SC[e.type] || 0.6;
    const img = e.type === 'g' ? IMG.mon_g : e.type === 's' ? IMG.mon_s : IMG.mon_b;
    shadow(g, e.x, e.y, big ? 38 : 15, 0.45);
    const flip = e.face < 0;
    const tt = t + st.seed;
    let d;
    if (e.anim === 2) { const p = clamp((t - st.atk) / (big ? 0.4 : 0.34), 0, 0.999); d = M(img, 'attack', Math.floor(p * 8), sc); }
    else if (e.anim === 1) d = e.type === 's' ? M(img, 'move', [1, 2, 3, 4, 5, 6][Math.floor(tt * 14) % 6], sc) : M(img, 'move', [5, 6, 7, 0][Math.floor(tt * (big ? 6 : 8)) % 4], sc);
    else d = M(img, 'idle', tt * 6, sc);
    const float = Math.sin(tt * 3) * 2 - 6;
    blit(g, d, e.x, e.y + float + (big ? 8 : 0), flip, e.type === 's' ? 0.9 : 1, 0);
    if (e.stun) { g.save(); g.globalCompositeOperation = 'lighter'; blit(g, d, e.x, e.y + float + (big ? 8 : 0), flip, 0.45, 0); g.restore(); }
    if (!big && e.hp < e.max) {
      const w = 28, by = e.y + 12 - 132 * sc - 4; g.fillStyle = '#000'; g.fillRect(e.x - w / 2 - 1, by - 1, w + 2, 5);
      g.fillStyle = e.type === 'g' ? '#9be37d' : '#c06aff'; g.fillRect(e.x - w / 2, by, w * (e.hp / e.max), 3);
    }
  }
  // skin effect sprites (6 x 6 sheets, one effect per row): sk undefined = Huyết Hoa (vfx_r), sk 2 = Kim Tiền (vfx_c)
  function vfxFrame(g, f, frame, alpha) {
    const V = f.sk === 3 ? SKN.vfxe : f.sk === 2 ? SKN.vfxc : SKN.vfx, im = f.sk === 3 ? IMG.vfx_e : f.sk === 2 ? IMG.vfx_c : IMG.vfx_r, r = V.rows.indexOf(f.row), w = V.cell[0], h = V.cell[1], sc = f.sc * (f.pulse ? 1 + Math.sin(f.t * 22) * 0.06 : 1);
    g.save(); g.translate(f.x, f.y); if (f.a) g.rotate(f.a); if (f.mirror) g.scale(1, -1); if (f.sy) g.scale(1, f.sy);
    g.globalAlpha = alpha; if (f.add) g.globalCompositeOperation = 'lighter';
    g.drawImage(im, frame * w, r * h, w, h, -w * sc / 2, f.bottom ? -h * sc + 0 : -h * sc / 2, w * sc, h * sc);
    g.restore();
  }
  function lightSprite(g, x, y, r, rgb, a) {
    const s = glow(rgb[0], rgb[1], rgb[2]); g.globalAlpha = a; g.drawImage(s, x - r, y - r, r * 2, r * 2);
  }

  // ------------------------------------------------------------------ main render
  let lastView = null;
  function render(t, dt) {
    const v = view(); lastView = v;
    // camera target
    let target = null, tpl = null;
    if (v) {
      if (loc.st === 0 || !lastSnap) target = { x: loc.x + loc.offX, y: loc.y + loc.offY };
      else {
        const others = v.players.filter((p) => p.id !== myId && p.st === 0);
        if (others.length) { tpl = others[((specIdx % others.length) + others.length) % others.length]; target = { x: tpl.x, y: tpl.y }; }
        else target = { x: loc.x, y: loc.y };
      }
    } else target = { x: loc.x, y: loc.y };
    const lx = target.x, ly = target.y - 14;
    const m = mouseWorld();
    const lead = loc.st === 0 && !touch.on ? 0.14 : 0;
    const ax = lx + clamp((m.x - lx) * lead, -70, 70), ay = ly + clamp((m.y - ly) * lead, -50, 50);
    cam.x = lerp(cam.x, ax, 1 - Math.pow(0.0006, dt)); cam.y = lerp(cam.y, ay, 1 - Math.pow(0.0006, dt));
    const halfW = W / 2 / ZOOM, halfH = H / 2 / ZOOM;
    cam.x = clamp(cam.x, halfW - 20, map.w * TILE - halfW + 20); cam.y = clamp(cam.y, halfH - 20, map.h * TILE - halfH + 20);
    if (map.w * TILE < halfW * 2) cam.x = map.w * TILE / 2;
    shakeAmt *= Math.pow(0.02, dt);
    const sx = (Math.random() - 0.5) * shakeAmt, sy = (Math.random() - 0.5) * shakeAmt;
    const camX = cam.x + sx, camY = cam.y + sy;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(S, 0, 0, S, canvas.width / 2 - camX * S, canvas.height / 2 - camY * S);
    ctx.imageSmoothingEnabled = false;
    const vx0 = camX - halfW - 40, vy0 = camY - halfH - 40, vx1 = camX + halfW + 40, vy1 = camY + halfH + 40;

    // ground
    const gx0 = clamp(Math.floor(vx0), 0, ground.width), gy0 = clamp(Math.floor(vy0), 0, ground.height);
    const gx1 = clamp(Math.ceil(vx1), 0, ground.width), gy1 = clamp(Math.ceil(vy1), 0, ground.height);
    ctx.drawImage(ground, gx0, gy0, gx1 - gx0, gy1 - gy0, gx0, gy0, gx1 - gx0, gy1 - gy0);
    for (const s of stains) { ctx.globalAlpha = s.a; ctx.fillStyle = '#3a0610'; ctx.beginPath(); ctx.ellipse(s.x, s.y + 6, s.r, s.r * 0.5, 0, 0, TAU); ctx.fill(); }
    ctx.globalAlpha = 1;

    // exit gate bars (closed)
    const ex = map.exit;
    // ground-level effects
    for (const f of fxs) drawGroundFx(ctx, f);

    // collect drawables
    const list = [];
    for (const p of sortedProps) { if (p.x < vx0 - 60 || p.x > vx1 + 60 || p.y < vy0 - 20 || p.y > vy1 + 160) continue; list.push({ y: p.y, k: 0, p }); }
    if (v) {
      for (const pl of v.players) {
        if (pl.id === myId) continue;
        list.push({ y: pl.y, k: 1, pl });
      }
      for (const e of v.enemies) { if (e.x < vx0 - 80 || e.x > vx1 + 80 || e.y < vy0 - 80 || e.y > vy1 + 100) continue; list.push({ y: e.y, k: 2, e }); }
    }
    const mePl = { id: myId, x: loc.x + loc.offX, y: loc.y + loc.offY, face: loc.face, st: loc.st, inv: lastSnap ? (lastSnap.p.find((p) => p[0] === myId) || [])[10] : 0 };
    if (loc.ready) list.push({ y: mePl.y, k: 1, pl: mePl, local: true });
    list.sort((a, b) => a.y - b.y);

    // keys & pickups under entities
    if (v) {
      map.keys.forEach((k, i) => {
        if (lastSnap && lastSnap.g.keys[i]) return;
        const bob = Math.sin(t * 3 + i) * 3;
        const nm = ['key_old', 'key_silver', 'key_gold'][i];
        ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.6 + Math.sin(t * 4) * 0.2; ctx.drawImage(glow(255, 220, 100), k.x - 40, k.y - 40 + bob, 80, 80); ctx.restore();
        drawProp(ctx, { n: nm, x: k.x, y: k.y + bob, d: 1 }, t);
      });
      for (const pk of v.pickups) {
        const bob = Math.sin(t * 4 + pk[0]) * 2;
        if (pk[3]) { // vật phẩm rơi: hộp phát sáng theo độ hiếm
          const c = RCOL[pk[4] | 0] || RCOL[0], rot = Math.sin(t * 2 + pk[0]) * 0.25;
          ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.75; ctx.drawImage(glow(c[0], c[1], c[2]), pk[1] - 30, pk[2] - 34 + bob, 60, 60); ctx.restore();
          ctx.save(); ctx.translate(pk[1], pk[2] - 6 + bob); ctx.rotate(rot + Math.PI / 4); ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.fillRect(-6, -6, 12, 12); ctx.strokeRect(-6, -6, 12, 12); ctx.restore();
          continue;
        }
        ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.drawImage(glow(80, 255, 200), pk[1] - 18, pk[2] - 22 + bob, 36, 36); ctx.restore();
        ctx.fillStyle = '#7cf0cf'; ctx.beginPath(); ctx.arc(pk[1], pk[2] - 4 + bob, 4, 0, TAU); ctx.fill();
      }
    }

    for (const d of list) {
      if (d.k === 0) drawProp(ctx, d.p, t);
      else if (d.k === 1) drawPlayer(ctx, d.pl, t, !!d.local);
      else drawEnemy(ctx, d.e, t);
    }
    // closed gate bars drawn on top of the crypt entrance
    if (!gateOpen) drawProp(ctx, { n: 'bars_gate', x: ex.x, y: ex.y - 4 }, t);
    for (const p of overlayProps) { if (p.x < vx0 - 80 || p.x > vx1 + 80 || p.y < vy0 - 100 || p.y > vy1 + 100) continue; drawProp(ctx, p, t); }

    // projectiles
    if (v) for (const q of v.projs) {
      const bolt = q.kind === 0, red = bolt && q.skin === 1, gold = bolt && q.skin === 2, silver = bolt && q.skin === 3;
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(bolt ? (silver ? glow(190, 215, 255) : gold ? glow(255, 190, 70) : red ? glow(255, 60, 70) : glow(190, 110, 255)) : glow(255, 50, 80), q.x - (bolt ? 34 : 44), q.y - (bolt ? 34 : 44), bolt ? 68 : 88, bolt ? 68 : 88);
      if (!red && !gold && bolt) { ctx.fillStyle = silver ? '#f4f8ff' : '#f1d8ff'; ctx.beginPath(); ctx.arc(q.x, q.y, 6, 0, TAU); ctx.fill(); }
      ctx.restore();
      if (!bolt) { // boss shadow orb: dark core, red rim
        ctx.save(); ctx.fillStyle = '#1a0006'; ctx.strokeStyle = '#ff3b50'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(q.x, q.y, 8 + Math.sin(t * 20) * 1.2, 0, TAU); ctx.fill(); ctx.stroke(); ctx.restore();
      }
      if (red) vfxFrame(ctx, { row: 'beam', x: q.x, y: q.y, a: q.a, sc: 0.46, t: 0 }, 1 + (Math.floor(t * 18) % 2), 1);
      if (silver) vfxFrame(ctx, { sk: 3, row: 'arc', x: q.x, y: q.y, a: q.a, sc: 0.5, t: 0 }, 4, 1);
      if (gold) vfxFrame(ctx, { sk: 2, row: 'koi', x: q.x, y: q.y, a: q.a, sc: 0.55, t: 0, mirror: Math.cos(q.a) < 0 }, 2 + (Math.floor(t * 14) % 2), 1);
      if (Math.random() < 0.9) particles.push({ x: q.x, y: q.y, vx: rand(-20, 20), vy: rand(-20, 20), life: 0.35, max: 0.35, size: bolt ? 4 : 5, col: silver ? '#cfe0ff' : gold ? '#ffc94a' : red ? '#ff4a4a' : bolt ? '#b36bff' : '#ff4060', g: 0, glow: true });
    }

    // particles
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (const p of particles) {
      const a = clamp(p.life / p.max, 0, 1); ctx.globalAlpha = a; ctx.fillStyle = p.col;
      const s = p.size * (0.4 + a * 0.6); ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
    }
    ctx.restore();
    for (const f of fxs) drawAirFx(ctx, f);
    // dấu ĐÁNH HƠI (tâm ngắm) & làm chậm trên người chơi
    if (v && (huntMark.size || slowMark.size)) {
      const now = performance.now();
      const plist = v.players.map((pl) => (pl.id === myId ? { id: myId, x: mePl.x, y: mePl.y, st: loc.st } : pl));
      for (const pl of plist) {
        if (pl.st >= 2) continue;
        const hm = huntMark.get(pl.id);
        if (hm && hm > now) vfxT(ctx, { row: 'sniff', x: pl.x, y: pl.y - 62, sc: 0.32 }, 4 + (Math.floor(t * 4) % 2), 0.55 + Math.sin(t * 8) * 0.2);
        const sm = slowMark.get(pl.id);
        if (sm && sm > now) { ctx.save(); ctx.globalAlpha = 0.5; ctx.strokeStyle = '#c79bff'; ctx.lineWidth = 2; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.ellipse(pl.x, pl.y + 8, 20, 9, 0, t * 2, t * 2 + TAU); ctx.stroke(); ctx.restore(); }
      }
      for (const [k, v2] of huntMark) if (v2 < now) huntMark.delete(k);
      for (const [k, v2] of slowMark) if (v2 < now) slowMark.delete(k);
    }

    // glow lights (additive colour) ----------------------------------------------------
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    if (perf < 2) for (const p of lightProps) {
      if (p.x < vx0 - 200 || p.x > vx1 + 200 || p.y < vy0 - 200 || p.y > vy1 + 200) continue;
      const L = LIGHTS[p.n]; if (!L) continue;
      const fl = 1 + Math.sin(t * 9 + p.x * 0.3) * 0.05 + Math.sin(t * 23 + p.y) * 0.04;
      const yy = p.y - (p.d ? 0 : 22) + (p.float ? Math.sin(t * 2 + p.x) * 4 - 16 : 0) + (p.y2 || 0);
      const r = L[3] * fl * 0.9; lightSprite(ctx, p.x, yy, r, L, 0.28);
    }
    ctx.restore(); ctx.globalAlpha = 1;
    // gate glow
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; lightSprite(ctx, ex.x, ex.y - 40, 190 + Math.sin(t * 3) * 10, gateOpen ? [90, 255, 160] : [255, 60, 70], gateOpen ? 0.5 : 0.3); ctx.restore(); ctx.globalAlpha = 1;

    // ------------------------------------------------ darkness
    const zone = zoneAt(camX, camY);
    const outdoor = zone && (zone.n === 'Nghĩa Địa' || zone.n === 'Đầm Lầy Chết');
    ambient = lerp(ambient, outdoor ? 0.80 : 0.93, 1 - Math.pow(0.1, dt));
    dkc.globalCompositeOperation = 'source-over'; dkc.setTransform(1, 0, 0, 1, 0, 0);
    dkc.fillStyle = outdoor ? `rgba(6,8,24,${ambient})` : `rgba(4,2,9,${ambient})`; dkc.fillRect(0, 0, dk.width, dk.height);
    dkc.globalCompositeOperation = 'destination-out';
    const ds = S / PERF_DK[perf], dox = dk.width / 2 - camX * ds, doy = dk.height / 2 - camY * ds;
    const cut = (x, y, r, a) => { dkc.globalAlpha = a; dkc.drawImage(sprites.cut, (x * ds + dox) - r * ds, (y * ds + doy) - r * ds, r * 2 * ds, r * 2 * ds); };
    for (const p of lightProps) {
      if (p.x < vx0 - 300 || p.x > vx1 + 300 || p.y < vy0 - 300 || p.y > vy1 + 300) continue;
      const L = LIGHTS[p.n]; if (!L) continue;
      const fl = 1 + Math.sin(t * 9 + p.x * 0.3) * 0.05 + Math.sin(t * 23 + p.y) * 0.04;
      const yy = p.y - (p.d ? 0 : 22) + (p.float ? Math.sin(t * 2 + p.x) * 4 - 16 : 0) + (p.y2 || 0);
      cut(p.x, yy, L[3] * fl, 0.95);
    }
    cut(ex.x, ex.y - 40, 210, gateOpen ? 0.9 : 0.55);
    if (v) {
      for (const pl of v.players) { if (pl.st >= 2) continue; if (pl.id === myId) continue; cut(pl.x, pl.y - 14, pl.st === 1 ? 90 : 190, 0.85); }
      for (const q of v.projs) cut(q.x, q.y, q.kind === 0 ? 120 : 140, 0.9);
      for (const e of v.enemies) if (e.type === 'b') cut(e.x, e.y - 20, 170, 0.5); else if (e.type === 't') cut(e.x, e.y - 40, e.fz ? 170 : 120, e.fz ? 0.7 : 0.45);
      map.keys.forEach((k, i) => { if (!(lastSnap && lastSnap.g.keys[i])) cut(k.x, k.y, 70, 0.7); });
    }
    if (loc.ready && loc.st !== 2 && loc.st !== 3) cut(mePl.x, mePl.y - 14, loc.st === 1 ? 110 : 275, 1);
    else if (tpl) cut(tpl.x, tpl.y - 14, 275, 1);
    for (const f of fxs) if (f.type === 'ring' || f.type === 'quake' || f.type === 'slash' || f.type === 'tfx') cut(f.x, f.y, 150, 0.8 * (1 - f.t / f.dur));
    dkc.globalAlpha = 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(dk, 0, 0, canvas.width, canvas.height);

    // screen-space: vignette, name tags, floating text
    if (perf < 2) {
      const vg = ctx.createRadialGradient(canvas.width / 2, canvas.height / 2, canvas.height * 0.35, canvas.width / 2, canvas.height / 2, canvas.height * 0.95);
      vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.65)');
      ctx.fillStyle = vg; ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    if (loc.ready && lastSnap && loc.hp < 35 && loc.st === 0) { const a = (0.5 + 0.5 * Math.sin(t * 7)) * 0.35 * (1 - loc.hp / 35); ctx.fillStyle = `rgba(160,0,20,${a})`; ctx.fillRect(0, 0, canvas.width, canvas.height); }
    for (const f of fxs) if (f.type === 'flash') { ctx.fillStyle = `rgba(150,255,190,${0.45 * (1 - f.t / f.dur)})`; ctx.fillRect(0, 0, canvas.width, canvas.height); }

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    const toScreen = (x, y) => [(x - camX) * ZOOM + W / 2, (y - camY) * ZOOM + H / 2];
    ctx.textAlign = 'center'; ctx.font = '12px system-ui, "Segoe UI", Roboto, "Noto Sans", sans-serif';
    if (v) for (const pl of v.players) {
      if (pl.id === myId || pl.st >= 2) continue;
      const [px, py] = toScreen(pl.x, pl.y - 62);
      const nm = 'Lv.' + (pl.lv || 1) + ' ' + playerName(pl.id);
      ctx.fillStyle = 'rgba(0,0,0,.8)'; ctx.fillText(nm, px + 1, py + 1); ctx.fillStyle = PCOL[(pl.id - 1) % 8]; ctx.fillText(nm, px, py);
      ctx.fillStyle = '#000'; ctx.fillRect(px - 17, py + 5, 34, 5); ctx.fillStyle = pl.st === 1 ? '#888' : '#d8324a'; ctx.fillRect(px - 16, py + 6, 32 * clamp(pl.hp / 100, 0, 1), 3);
      if (pl.st === 1) { ctx.fillStyle = '#7cf0cf'; ctx.fillText(touch.on ? 'CHẠM CỨU ĐỂ CỨU' : 'GIỮ F ĐỂ CỨU', px, py - 12); }
    }
    if (loc.ready && loc.st === 0) { const [px, py] = toScreen(mePl.x, mePl.y - 62); ctx.fillStyle = 'rgba(0,0,0,.7)'; const mn = 'Lv.' + (PF ? PF.lvl : 1) + ' ' + playerName(myId); ctx.fillText(mn, px + 1, py + 1); ctx.fillStyle = PCOL[(myId - 1) % 8]; ctx.fillText(mn, px, py); }
    for (const tx of texts) {
      const [px, py] = toScreen(tx.x, tx.y - tx.t * 40); ctx.globalAlpha = clamp(1 - tx.t / 0.9, 0, 1);
      ctx.font = (tx.big ? 'bold 20px' : 'bold 14px') + ' system-ui, "Segoe UI", Roboto, "Noto Sans", sans-serif';
      ctx.fillStyle = '#000'; ctx.fillText(tx.txt, px + 1, py + 1); ctx.fillStyle = tx.col; ctx.fillText(tx.txt, px, py);
    }
    ctx.globalAlpha = 1;
    // aim reticle
    if (loc.st === 0 && started && !touch.on) {
      ctx.strokeStyle = 'rgba(255,120,140,.9)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(mouse.x, mouse.y, 9, 0, TAU); ctx.moveTo(mouse.x - 14, mouse.y); ctx.lineTo(mouse.x - 5, mouse.y); ctx.moveTo(mouse.x + 5, mouse.y); ctx.lineTo(mouse.x + 14, mouse.y); ctx.moveTo(mouse.x, mouse.y - 14); ctx.lineTo(mouse.x, mouse.y - 5); ctx.moveTo(mouse.x, mouse.y + 5); ctx.lineTo(mouse.x, mouse.y + 14); ctx.stroke();
    }
    if (ping) { ctx.textAlign = 'right'; ctx.fillStyle = 'rgba(200,200,220,.5)'; ctx.font = '11px system-ui, sans-serif'; ctx.fillText(ping + ' ms', W - 12, H - 10); }
    return { zone, v };
  }

  function drawGroundFx(g, f) {
    const p = f.t / f.dur;
    if (f.type === 'tfx' && f.ground) { vfxT(g, f, Math.min(f.f1, f.f0 + Math.floor(p * (f.f1 - f.f0 + 1))), 1); return; }
    if (f.type === 'twarn') {
      g.save(); g.globalAlpha = 0.2 + 0.4 * p; g.strokeStyle = `rgb(${f.col})`; g.lineWidth = 2; g.setLineDash([10, 6]); g.beginPath(); g.ellipse(f.x, f.y, f.r, f.r * 0.62, 0, 0, TAU); g.stroke();
      g.fillStyle = `rgba(${f.col},.16)`; g.beginPath(); g.ellipse(f.x, f.y, f.r * p, f.r * 0.62 * p, 0, 0, TAU); g.fill(); g.restore(); return;
    }
    if (f.type === 'tline') {
      g.save(); g.globalAlpha = 0.25 + 0.45 * p; g.strokeStyle = '#ff7a50'; g.lineWidth = 26; g.lineCap = 'round';
      g.beginPath(); g.moveTo(f.x, f.y); g.lineTo(f.x + Math.cos(f.a) * f.len * Math.min(1, p * 2.5), f.y + Math.sin(f.a) * f.len * Math.min(1, p * 2.5)); g.globalAlpha *= 0.35; g.stroke(); g.restore(); return;
    }
    if (f.type === 'vfx' && f.ground) vfxFrame(g, f, Math.min(f.f1, f.f0 + Math.floor(p * (f.f1 - f.f0 + 1))), f.pulse ? 0.85 : 1);
    else if (f.type === 'warn') {
      g.save(); g.globalAlpha = 0.25 + 0.35 * p; g.strokeStyle = '#c070ff'; g.lineWidth = 2; g.setLineDash([8, 6]); g.beginPath(); g.ellipse(f.x, f.y, f.r, f.r * 0.62, 0, 0, TAU); g.stroke();
      g.fillStyle = 'rgba(120,40,200,.22)'; g.beginPath(); g.ellipse(f.x, f.y, f.r * p, f.r * 0.62 * p, 0, 0, TAU); g.fill(); g.restore();
    } else if (f.type === 'ring') {
      g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = (1 - p) * 0.9; g.strokeStyle = `rgb(${f.col})`; g.lineWidth = 6 * (1 - p) + 1;
      g.beginPath(); g.ellipse(f.x, f.y, f.r * Math.sqrt(p), f.r * Math.sqrt(p) * 0.62, 0, 0, TAU); g.stroke(); g.restore();
    } else if (f.type === 'dashtrail') {
      g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = (1 - p) * 0.5; g.strokeStyle = '#b36bff'; g.lineWidth = 10 * (1 - p); g.lineCap = 'round';
      g.beginPath(); g.moveTo(f.x, f.y); g.lineTo(f.x + Math.cos(f.a) * 200 * Math.min(1, p * 3), f.y + Math.sin(f.a) * 200 * Math.min(1, p * 3)); g.stroke(); g.restore();
    }
  }
  function drawAirFx(g, f) {
    const p = f.t / f.dur;
    if (f.type === 'tfx' && !f.ground) {
      if (f.follow) { const v = lastView && lastView.enemies.find((e) => e.id === f.follow); if (v) { f.x = v.x; f.y = v.y + (f.oy || 0); } }
      vfxT(g, f, Math.min(f.f1, f.f0 + Math.floor(p * (f.f1 - f.f0 + 1))), p > 0.8 ? (1 - p) * 5 : 1); return;
    }
    if (f.type === 'vfx' && !f.ground) vfxFrame(g, f, Math.min(f.f1, f.f0 + Math.floor(p * (f.f1 - f.f0 + 1))), 1);
    else if (f.type === 'slash') {
      g.save(); g.translate(f.x, f.y); g.rotate(f.a); g.globalCompositeOperation = 'lighter';
      g.globalAlpha = (1 - p) * 0.9; g.strokeStyle = '#d9a0ff'; g.lineCap = 'round';
      const a0 = -1.35 + p * 0.6, a1 = 1.35 - p * 0.3;
      for (let i = 0; i < 3; i++) { g.lineWidth = 14 - i * 4; g.globalAlpha = (1 - p) * (0.3 + i * 0.3); g.beginPath(); g.arc(-10, 0, 78 - i * 2, a0, a1); g.stroke(); }
      g.restore();
    } else if (f.type === 'quake') {
      g.save(); g.globalCompositeOperation = 'lighter';
      const k = p < 0.35 ? p / 0.35 : 1 - (p - 0.35) / 0.65;
      for (const s of f.sp) {
        const bx = f.x + Math.cos(s.a) * f.r * s.d * 0.9, by = f.y + Math.sin(s.a) * f.r * s.d * 0.55;
        g.globalAlpha = clamp(k * 1.2, 0, 1); const h = s.h * k;
        g.fillStyle = '#b070ff'; g.beginPath(); g.moveTo(bx - 6, by); g.lineTo(bx, by - h); g.lineTo(bx + 6, by); g.closePath(); g.fill();
        g.fillStyle = '#f0e0ff'; g.beginPath(); g.moveTo(bx - 2, by); g.lineTo(bx, by - h * 0.85); g.lineTo(bx + 2, by); g.closePath(); g.fill();
      }
      g.restore();
    }
  }

  function zoneAt(x, y) {
    if (!map) return null; const tx = x / TILE, ty = y / TILE;
    for (const z of map.zones) if (tx >= z.x0 && tx <= z.x1 + 1 && ty >= z.y0 && ty <= z.y1 + 1) return z;
    return null;
  }

  // ------------------------------------------------------------------ HUD
  const skEls = [];
  function buildSkillBar() {
    const defs = [['bolt', '🟣', 'CHUỘT TRÁI', 'Cầu tối'], ['slash', '🌙', 'CHUỘT PHẢI', 'Chém'], ['burst', '💥', 'Q', 'Nổ'], ['quake', '⛓', 'E', 'Đập đất'], ['dash', '💨', 'SPACE', 'Lướt']];
    const bar = $('skills'); bar.innerHTML = '';
    defs.forEach(([k, ic, kb, nm]) => {
      const d = document.createElement('div'); d.className = 'sk';
      d.innerHTML = `<span class="kb">${kb === 'CHUỘT TRÁI' ? 'LMB' : kb === 'CHUỘT PHẢI' ? 'RMB' : kb}</span><span class="ic">${ic}</span><span class="nm">${nm}</span><div class="cd"></div><span class="cdt"></span>`;
      bar.appendChild(d); skEls.push({ k, d, cd: d.querySelector('.cd'), t: d.querySelector('.cdt') });
    });
  }
  const tbEls = [...document.querySelectorAll('.tb')].map((el) => ({ el, k: SK[el.dataset.k] ? el.dataset.k : null, cd: el.querySelector('.cd'), t: el.querySelector('.cdt') }));
  // đồng đội đang gục trong tầm cứu (84px, khớp REVIVE_R ở server)
  function nearDownedAlly() {
    if (!lastSnap || loc.st !== 0) return null;
    for (const p of lastSnap.p) if (p[0] !== myId && p[7] === 1 && Math.hypot(p[1] - loc.x, p[2] - loc.y) < 84) return p;
    return null;
  }
  let hudT = 0, hpLag = 100, avKey = '';
  // avatar nhân vật trong khung tròn (vẽ lại khi đổi skin / trạng thái)
  function drawAvatar() {
    const key = loc.skin + ':' + loc.st;
    if (key === avKey) return; avKey = key;
    const c = $('avatar'), g = c.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
    const bg = g.createRadialGradient(64, 54, 6, 64, 64, 66);
    bg.addColorStop(0, ['#3a1d52', '#4a1218', '#4a3410', '#2a3550'][loc.skin] || '#331018'); bg.addColorStop(1, '#050204');
    g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingEnabled = false;
    const d = loc.skin === 3 ? K('e', 'idleDown', 0, false) : loc.skin === 2 ? Object.assign(K('c', 'idleDown', 0, false), {}) : loc.skin === 1 ? K('r', 'idleDown', 0) : L('moves', IMG.moves_p, 0);
    const AV = [{ s: 2.5, y: 190, x: 0 }, { s: 2.3, y: 186, x: 0 }, { s: 2.3, y: 184, x: 18 }, { s: 2.3, y: 190, x: 0 }][loc.skin] || { s: 2.4, y: 186, x: 0 };
    d.sc *= AV.s; blit(g, d, 64 + AV.x, AV.y, false, 1, 0);
  }
  function updateHud(info, dt) {
    hudT -= dt; if (hudT > 0) return; hudT = 0.08;
    const hp = clamp(loc.hp, 0, 100), stam = clamp(meInfo.st, 0, 100);
    $('hpfill').style.width = hp + '%';
    if (hp >= hpLag) hpLag = hp; else hpLag = Math.max(hp, hpLag - 2.2); // vệt máu mất chạy chậm phía sau
    $('hplag').style.width = hpLag + '%';
    $('hptxt').textContent = meInfo.mh ? meInfo.hp + ' / ' + meInfo.mh : Math.round(hp) + ' / 100';
    hudLevel();
    $('stfill').style.width = stam + '%';
    $('pframe').classList.toggle('low', hp < 35 && loc.st === 0);
    $('pframe').classList.toggle('downed', loc.st !== 0);
    $('stfill').classList.toggle('tired', stam < 20);
    drawAvatar();
    const nm = playerName(myId); if ($('pname').textContent !== nm) $('pname').textContent = nm;
    for (const s of skEls) {
      const c = lcd[s.k], max = SK[s.k].cd;
      s.cd.style.height = (c > 0 ? (c / max) * 100 : 0) + '%'; s.t.textContent = c > 0.05 ? c.toFixed(c < 3 ? 1 : 0) : '';
      s.d.classList.toggle('ready', c <= 0.05 && loc.st === 0);
    }
    for (const t of tbEls) {
      if (!t.k) continue; const c = lcd[t.k], max = SK[t.k].cd;
      t.cd.style.height = (c > 0 ? (c / max) * 100 : 0) + '%'; t.t.textContent = c > 0.05 ? c.toFixed(c < 3 ? 1 : 0) : '';
      t.el.classList.toggle('ready', c <= 0.05 && loc.st === 0);
    }
    if (!lastSnap) return;
    const g = lastSnap.g, kn = g.keys.filter(Boolean).length;
    document.querySelectorAll('#keys .key').forEach((el) => el.classList.toggle('got', !!g.keys[+el.dataset.k]));
    let obj;
    if (g.st !== 'play') obj = '';
    else if (g.gate) obj = g.boss ? 'CỔNG ĐÃ MỞ! Vua Hồn Ma thức dậy ở Phòng Tế Lễ. Chạy tới cổng hầm mộ (đầm lầy, đông bắc) hoặc hạ nó!' : 'Cổng hầm mộ đã mở — chạy tới đầm lầy phía đông bắc!';
    else obj = ['Mục tiêu: tìm Chìa Khoá Gỉ ở nhà mộ trong nghĩa địa.', 'Mục tiêu: tìm Chìa Khoá Bạc trong thư viện của dinh thự (bàn dính máu).', 'Mục tiêu: xuống hầm, lấy Chìa Khoá Vàng trên bàn thờ Phòng Tế Lễ.'][kn] || '';
    // keys are picked in any order; just point at the nearest missing one
    if (g.w && g.st === 'play' && g.gate) obj = (g.boss ? 'CỔNG ĐÃ MỞ! Vua Hồn Ma đang thức. ' : 'Vua Hồn Ma đã ngã. ') + 'Chạy tới cổng hầm mộ (đầm lầy, đông bắc) — cổng đóng sau ' + g.gt + 's.';
    $('obj').textContent = obj + (g.w ? '' : g.st === 'play' ? `  [${kn}/3] ⏱ ${Math.floor(g.time / 60)}:${String(g.time % 60).padStart(2, '0')}` : '');
    const b = $('boss'); document.body.classList.toggle('boss', !!g.boss);
    const b2 = $('boss2');
    if (g.tdt) { b2.style.display = 'block'; b2.querySelector('.bar i').style.width = clamp(g.tdt[0] / g.tdt[1] * 100, 0, 100) + '%'; b2.classList.toggle('fz', !!g.tdt[2]); } else b2.style.display = 'none';
    document.body.classList.toggle('boss2', !!g.tdt && !!g.boss);
    document.body.classList.toggle('tdton', !!g.tdt);
    if (g.boss) { b.style.display = 'block'; b.querySelector('.bar i').style.width = clamp(g.boss[0] / g.boss[1] * 100, 0, 100) + '%'; } else b.style.display = 'none';
    // players list
    let html = '';
    if (g.w) { // thế giới chung: đông người nên chỉ hiện số người online + bảng xếp hạng top 5 (kèm bản thân)
      html = `<div class="row"><b style="color:#9fe8cf">🌐 ${g.n} đang online</b></div>`;
      let inTop = false;
      (g.top || []).forEach((r, i) => { if (r[0] === myId) inTop = true; html += `<div class="row"><span style="color:#8a8499;width:12px">${i + 1}</span><span style="${r[0] === myId ? 'color:#fff' : ''}">Lv${r[4] || 1} ${escapeHtml(r[1])}</span><span style="margin-left:auto;color:#8a8499">☠${r[2]}${r[3] ? ' ✔' + r[3] : ''}</span></div>`; });
      if (!inTop) html += `<div class="row" style="border-top:1px solid #3a1a22;margin-top:3px;padding-top:3px"><span>Lv${PF ? PF.lvl : 1} ${escapeHtml(playerName(myId))} (bạn)</span><span style="margin-left:auto;color:#8a8499">☠${loc.kills || 0}</span></div>`;
    } else for (const p of lastSnap.p) {
      const col = PCOL[(p[0] - 1) % 8]; const st = p[7];
      html += `<div class="row"><span class="dot" style="background:${col}"></span><span style="${st >= 2 ? 'opacity:.4;text-decoration:line-through' : ''}">Lv${p[14] || 1} ${escapeHtml(playerName(p[0]))}${p[0] === myId ? ' (bạn)' : ''}</span>` +
        `<span style="margin-left:auto;color:#8a8499">${st === 3 ? '✔' : st === 2 ? '✖' : st === 1 ? '⚠' : '☠' + (p[11] || 0)}</span></div>`;
    }
    $('plist').innerHTML = html;
    // center messages
    let c = '';
    if (loc.st === 1) c = `<div class="big" style="color:#ff5a6e">BẠN ĐÃ GỤC</div><div class="sm">Chờ đồng đội cứu... ${meInfo.dt}s</div>`;
    else if (loc.st === 2) c = `<div class="big" style="color:#ff5a6e">BẠN ĐÃ CHẾT</div><div class="sm">Tab: xem đồng đội</div>`;
    else if (loc.st === 3) c = `<div class="big" style="color:#7cf0cf">BẠN ĐÃ THOÁT</div><div class="sm">Tab: xem đồng đội</div>`;
    // gợi ý cứu đồng đội đang gục ở gần
    let near = null;
    if (loc.st === 0 && info.v) for (const o of info.v.players) if (o.id !== myId && o.st === 1 && Math.hypot(o.x - loc.x, o.y - loc.y) < 84) { near = o; break; }
    if (!near) touch.fLatch = 0;
    if (!c && near) {
      const holding = keys.KeyF || touch.f || touch.fLatch, nm = escapeHtml(playerName(near.id));
      c = `<div class="rv">${holding ? 'Đang cứu ' + nm + '...' : (touch.on ? 'Chạm nút <b>CỨU</b> để cứu ' + nm : 'Giữ <b>F</b> để cứu ' + nm)}<div class="rvb"><i style="width:${clamp(near.rev, 0, 100)}%"></i></div></div>`;
    }
    const fb = document.querySelector('.tb[data-k="f"]'); if (fb) { fb.classList.toggle('near', !!near); fb.classList.toggle('on', !!touch.fLatch); }
    $('center').innerHTML = c;
    // zone banner
    const z = info.zone ? info.zone.n : '';
    if (z && z !== lastZone) { lastZone = z; const el = $('zone'); el.textContent = z; el.style.opacity = 1; clearTimeout(zoneT); zoneT = setTimeout(() => (el.style.opacity = 0), 2600); }
    drawMinimap();
    AU.theme(status === 'play' && !!info.v && info.v.enemies.some((e) => e.type === 't'));
    // heartbeat
    const lowHp = loc.hp < 35 && loc.st === 0;
    let close = false;
    if (info.v) for (const e of info.v.enemies) if (Math.hypot(e.x - loc.x, e.y - loc.y) < 190) { close = true; break; }
    AU.hb -= 0.08 * (lowHp ? 1.4 : 1);
    if ((lowHp || close) && AU.hb <= 0) { AU.heart(); AU.hb = lowHp ? 0.75 : 1.2; }
  }
  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let exploreT = 0;
  function drawMinimap() {
    if (!map) return;
    const mx = Math.floor(loc.x / TILE), my = Math.floor(loc.y / TILE);
    for (let dy = -7; dy <= 7; dy++) for (let dx = -8; dx <= 8; dx++) {
      const x = mx + dx, y = my + dy; if (x < 0 || y < 0 || x >= map.w || y >= map.h || dx * dx / 64 + dy * dy / 49 > 1) continue;
      const i = y * map.w + x; if (!explored[i]) { explored[i] = 1; minimapDirty = true; }
    }
    if (minimapDirty) {
      const d = miniImg.data;
      for (let i = 0; i < explored.length; i++) {
        const o = i * 4;
        if (!explored[i]) { d[o] = 8; d[o + 1] = 6; d[o + 2] = 14; d[o + 3] = 255; continue; }
        const f = map.flags[i];
        if (f === 1) { d[o] = 70; d[o + 1] = 56; d[o + 2] = 96; } else if (f === 2) { d[o] = 36; d[o + 1] = 90; d[o + 2] = 74; } else { d[o] = 112; d[o + 1] = 98; d[o + 2] = 138; }
        d[o + 3] = 255;
      }
      minimapDirty = false;
    }
    minic.putImageData(miniImg, 0, 0);
    const dot = (x, y, c, s = 2) => { minic.fillStyle = c; minic.fillRect(Math.floor(x / TILE) - (s >> 1), Math.floor(y / TILE) - (s >> 1), s, s); };
    if (lastSnap) {
      const gk = lastSnap.g.keys; const nxt = map.keys.findIndex((k, i) => !gk[i]);
      if (nxt >= 0 && Math.floor(performance.now() / 400) % 2) dot(map.keys[nxt].x, map.keys[nxt].y, '#ffd24f', 3);
      if (lastSnap.g.gate && Math.floor(performance.now() / 300) % 2) dot(map.exit.x, map.exit.y, '#5dff9a', 4);
      const hunted = (huntMark.get(myId) || 0) > performance.now();
      for (const e of lastSnap.e) if (e[1] === 't' && (hunted || Math.hypot(e[2] - loc.x, e[3] - loc.y) < 700) && Math.floor(performance.now() / 250) % 2) dot(e[2], e[3], '#ff5030', 4);
      for (const p of lastSnap.p) if (p[7] < 2) dot(p[1], p[2], p[0] === myId ? '#ffffff' : PCOL[(p[0] - 1) % 8], p[0] === myId ? 3 : 2);
    }
  }

  function showEnd(s) {
    const o = $('overlay'); o.style.display = 'flex'; o.dataset.end = '1';
    const won = s.g.st === 'won';
    $('ovt').textContent = won ? 'THOÁT ĐƯỢC!' : 'TẤT CẢ ĐÃ CHẾT'; $('ovt').style.color = won ? '#7cf0cf' : '#ff5a6e';
    $('ovs').textContent = won ? 'HẦM MỘ ĐÃ ĐÓNG LẠI SAU LƯNG BẠN' : 'DINH THỰ NUỐT CHỬNG THÊM MỘT LINH HỒN';
    const rows = s.p.slice().sort((a, b) => (b[11] || 0) - (a[11] || 0)).map((p) => `${escapeHtml(playerName(p[0]))} — ${p[7] === 3 ? 'đã thoát' : 'đã chết'} · ${p[11] || 0} hạ gục`).join('<br>');
    $('ovb').innerHTML = rows + `<br><br><span style="color:#8a8499">Ván mới trong ${s.g.reset}s...</span>`;
  }

  // ------------------------------------------------------------------ loop
  function updateSim(dt) {
    tm += dt;
    for (let i = particles.length - 1; i >= 0; i--) { const p = particles[i]; p.life -= dt; if (p.life <= 0) { particles.splice(i, 1); continue; } p.x += p.vx * dt; p.y += p.vy * dt; p.vy += p.g * dt; p.vx *= 0.96; p.vy *= p.g ? 1 : 0.96; }
    if (particles.length > PERF_PART[perf]) particles.splice(0, particles.length - PERF_PART[perf]);
    for (let i = fxs.length - 1; i >= 0; i--) { fxs[i].t += dt; if (fxs[i].t >= fxs[i].dur) fxs.splice(i, 1); }
    for (let i = texts.length - 1; i >= 0; i--) { texts[i].t += dt; if (texts[i].t > 0.9) texts.splice(i, 1); }
    if (eState.size > 200) { const now = tm; for (const [k, s] of eState) if (now - s.seen > 5) eState.delete(k); }
  }
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - lastFrame) / 1000 || 0.016); lastFrame = now;
    if (!started || !map) return;
    acc += dt;
    let guard = 0;
    while (acc >= DT && guard++ < 5) { acc -= DT; stepLocal(); }
    updateSim(dt);
    const info = render(tm, dt);
    updateHud(info, dt);
    if (now - lastPing > 2000 && ws && ws.readyState === 1) { lastPing = now; ws.send(JSON.stringify({ t: 'ping', c: now })); }
  }

  // ------------------------------------------------------------------ touch controls
  function enableTouch() {
    if (touch.on) return; touch.on = true; document.body.classList.add('touch'); $('touch').style.display = 'block'; resize();
  }
  if ((window.matchMedia && matchMedia('(pointer: coarse)').matches) || /[?&]touch=1/.test(location.search)) enableTouch();
  addEventListener('touchstart', enableTouch, { once: true, passive: true });
  let releaseTouch = () => {};
  {
    const zone = $('joyzone'), joy = $('joy'), knob = $('knob'), JR = 48, DEAD = 0.22, SPR_ON = 1.35, SPR_OFF = 1.0;
    let joyId = null, ox = 0, oy = 0;
    const btns = [];
    const resetJoyPos = () => { joy.style.left = joy.style.top = joy.style.bottom = ''; };
    const releaseJoy = () => {
      joyId = null; touch.mx = touch.my = 0; touch.sprint = false;
      knob.style.transform = ''; joy.classList.remove('active', 'sprint'); resetJoyPos();
    };
    const joyMove = (e) => {
      let dx = e.clientX - ox, dy = e.clientY - oy; const d = Math.hypot(dx, dy);
      const k = d > JR ? JR / d : 1;
      knob.style.transform = `translate(${dx * k}px,${dy * k}px)`;
      if (d / JR > SPR_ON) touch.sprint = true; else if (d / JR < SPR_OFF) touch.sprint = false;
      joy.classList.toggle('sprint', touch.sprint);
      const m = Math.min(1, d / JR);
      if (m < DEAD) { touch.mx = touch.my = 0; return; }
      const m2 = (m - DEAD) / (1 - DEAD);                 // bỏ vùng chết rồi co giãn lại -> không giật khi vừa vượt vùng chết
      touch.mx = dx / d * m2; touch.my = dy / d * m2;
      touch.lastDir = Math.atan2(dy, dx);
    };
    // joystick nổi: chạm bất kỳ đâu ở nửa trái màn hình, tâm joystick = điểm chạm đầu tiên
    zone.addEventListener('pointerdown', (e) => {
      if (joyId !== null) return;
      joyId = e.pointerId; try { zone.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      AU.resume(); e.preventDefault();
      ox = clamp(e.clientX, 100, Math.max(100, window.innerWidth * 0.4)); oy = clamp(e.clientY, 100, window.innerHeight - 100);
      joy.style.left = (ox - 100) + 'px'; joy.style.top = (oy - 100) + 'px'; joy.style.bottom = 'auto';
      joy.classList.add('active');
      knob.style.transform = '';
      touch.mx = touch.my = 0; touch.sprint = false;
    });
    zone.addEventListener('pointermove', (e) => { if (e.pointerId === joyId) joyMove(e); });
    zone.addEventListener('lostpointercapture', (e) => { if (e.pointerId === joyId) releaseJoy(); });
    const endJoy = (e) => { if (e.pointerId === joyId) releaseJoy(); };
    zone.addEventListener('pointerup', endJoy); zone.addEventListener('pointercancel', endJoy);
    window.addEventListener('pointerup', endJoy, true); window.addEventListener('pointercancel', endJoy, true);

    document.querySelectorAll('.tb').forEach((b) => {
      const k = b.dataset.k; let pid = null, cx = 0, cy = 0;
      const rel = () => { pid = null; b.classList.remove('down'); if (k === 'f') touch.f = false; if (k === 'bolt') { touch.fire = false; touch.aim = null; } };
      btns.push(rel);
      b.addEventListener('pointerdown', (e) => {
        if (pid !== null) return;
        pid = e.pointerId; try { b.setPointerCapture(pid); } catch (err) { /* ignore */ } b.classList.add('down'); AU.resume(); e.preventDefault();
        const r = b.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2;
        if (k === 'f') { touch.f = true; touch.fLatch = touch.fLatch ? 0 : nearDownedAlly() ? 1 : 0; } else if (k === 'bolt') touch.fire = true; else if (k === 'pot') wsend({ t: 'quick' }); else queueSkill(k);
      });
      b.addEventListener('pointermove', (e) => {
        if (e.pointerId !== pid || k !== 'bolt') return;
        const dx = e.clientX - cx, dy = e.clientY - cy; touch.aim = Math.hypot(dx, dy) > 30 ? Math.atan2(dy, dx) : null;
      });
      const up = (e) => { if (e.pointerId === pid) rel(); };
      b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
      window.addEventListener('pointerup', up, true); window.addEventListener('pointercancel', up, true);
    });

    releaseTouch = () => { releaseJoy(); btns.forEach((f) => f()); mouse.l = mouse.r = false; };
    // theo dõi số ngón tay thật sự đang chạm
    const cnt = (e) => { touch.seen = true; touch.lastAt = performance.now(); touch.count = e.touches.length; if (touch.count === 0) releaseTouch(); };
    ['touchstart', 'touchmove', 'touchend', 'touchcancel'].forEach((n) => window.addEventListener(n, cnt, { passive: true, capture: true }));
    // mọi tình huống làm mất sự kiện nhả tay -> nhả hết
    window.addEventListener('blur', releaseTouch);
    window.addEventListener('pagehide', releaseTouch);
    document.addEventListener('visibilitychange', () => { if (document.hidden) releaseTouch(); });
    document.addEventListener('fullscreenchange', releaseTouch);
    window.addEventListener('orientationchange', releaseTouch);
    window.addEventListener('resize', releaseTouch);
    // block the browser's own gestures (pinch zoom / pull-to-refresh) during play
    document.addEventListener('touchmove', (e) => { if (started) e.preventDefault(); }, { passive: false });
  }

  // ------------------------------------------------------------------ FIX LAG
  function fixLag(auto) {
    // 1) đồng bộ lại mạng/dự đoán
    if (snaps.length > 1) snaps.splice(0, snaps.length - 1);
    if (snaps.length) snaps[0].t = performance.now();
    acc = 0; lastFrame = performance.now();
    loc.offX = loc.offY = 0;
    if (lastSnap) { const me = (lastSnap.p || []).find((p) => p[0] === myId); if (me && loc.st === 0) { loc.x = me[1]; loc.y = me[2]; const ack = lastSnap.a[myId] || 0; while (hist.length && hist[0].seq <= ack) hist.shift(); const sim = { x: me[1], y: me[2] }; for (const h of hist) moveSlide(map, sim, h.vx * DT, h.vy * DT, C.PLAYER_R); loc.x = sim.x; loc.y = sim.y; } }
    // 2) dọn hiệu ứng thừa
    particles.length = 0; texts.length = 0; if (stains.length > 20) stains.splice(0, stains.length - 20);
    eState.clear();
    // 3) hạ đồ hoạ một bậc (vòng: CAO -> VỪA -> THẤP -> CAO)
    perf = (perf + 1) % 3; try { localStorage.setItem('he_perf', String(perf)); } catch (e) { /* ignore */ }
    resize();
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: 'ping', c: performance.now() }));
    feed('Fix lag xong · đồ hoạ: ' + PERF_NAME[perf] + (perf === 0 ? ' (bấm lại nếu vẫn lag)' : ''), 'sys');
    const b = $('fixlag'); if (b) b.dataset.q = PERF_NAME[perf];
  }
  {
    const b = $('fixlag');
    if (b) {
      b.dataset.q = PERF_NAME[perf];
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); });
      b.addEventListener('click', (e) => { e.preventDefault(); fixLag(); });
    }
    addEventListener('keydown', (e) => { if (started && !chatOpen && e.code === 'KeyL' && !e.repeat) fixLag(); });
    const mb = $('mutebtn');
    if (mb) {
      mb.textContent = AU.on ? '🔊' : '🔇';
      mb.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); });
      mb.addEventListener('click', (e) => { e.preventDefault(); AU.toggle(); });
    }
  }

  // ------------------------------------------------------------------ menu · save · mã độc quyền · chọn nhân vật
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } };
  const lsDel = (k) => { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } };
  const play = $('play');
  // mã người chơi: server lưu level / chỉ số / kho đồ theo mã này (không bị XOÁ SAVE xoá)
  let PID = lsGet('he_pid');
  if (!/^[A-Za-z0-9_-]{16,48}$/.test(PID || '')) {
    const a = new Uint8Array(18); (window.crypto || window.msCrypto).getRandomValues(a);
    PID = [...a].map((b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join(''); lsSet('he_pid', PID);
  }
  let mySkin = 0, mySrv = 1, TOK = lsGet('he_tok') || '', myUser = lsGet('he_user') || '';
  try { const sv = JSON.parse(lsGet('he_save') || 'null'); if (sv) { mySkin = sv.skin | 0; mySrv = sv.srv === 2 ? 2 : 1; } else mySkin = +lsGet('he_skin') || 0; } catch (e) { /* ignore */ }
  if (![0, 1, 2, 3].includes(mySkin)) mySkin = 0;
  // ---- skin độc quyền (Kim Tiền = 2, Trừ Tà Sư = 3): mở bằng mã, server kiểm tra mã
  const LOCKED = [2, 3], SKIN_SUB = { 2: 'cá chép · tiền vàng', 3: 'kiếm bạc · trăng sáng' }, SKIN_NAME = { 2: 'Kim Tiền', 3: 'Trừ Tà Sư' };
  let codes = {}; const unlocked = new Set();
  try { codes = JSON.parse(lsGet('he_codes') || '{}') || {}; } catch (e) { codes = {}; }
  const legacyCode = lsGet('he_code');
  const codeFor = (skin) => codes[skin] || '';
  const saveCodes = () => lsSet('he_codes', JSON.stringify(codes));
  function refreshLocks() {
    for (const k of LOCKED) { const el = document.querySelector('.skinopt[data-s="' + k + '"]'), on = unlocked.has(k); el.classList.toggle('locked', !on); el.querySelector('.sub').textContent = on ? SKIN_SUB[k] : 'nhập mã để mở'; }
    $('coderow').style.display = LOCKED.every((k) => unlocked.has(k)) ? 'none' : 'flex';
    if (LOCKED.includes(mySkin) && !unlocked.has(mySkin)) selectSkin(0);
  }
  async function redeem(code, silent) {
    code = String(code || '').trim().toUpperCase(); const msg = $('codemsg'), btn = $('redeem');
    if (!code) { if (!silent) { msg.className = 'bad'; msg.textContent = 'Hãy nhập mã.'; } return false; }
    btn.disabled = true;
    try {
      const r = await fetch('/api/redeem?c=' + encodeURIComponent(code), { cache: 'no-store' }); const j = await r.json();
      if (j.ok && LOCKED.includes(j.skin)) {
        codes[j.skin] = code; saveCodes(); unlocked.add(j.skin); refreshLocks();
        if (!silent) { selectSkin(j.skin); msg.className = 'ok'; msg.textContent = '✦ Đã mở khoá ' + SKIN_NAME[j.skin].toUpperCase() + '!'; }
        return true;
      }
      if (silent) { for (const k of Object.keys(codes)) if (codes[k] === code) delete codes[k]; saveCodes(); }
      else { msg.className = 'bad'; msg.textContent = j.m || 'Mã không đúng.'; }
    } catch (e) { if (!silent) { msg.className = 'bad'; msg.textContent = 'Không kiểm tra được mã, thử lại.'; } }
    finally { btn.disabled = false; }
    return false;
  }
  $('redeem').addEventListener('click', () => redeem($('code').value));
  $('code').addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); redeem($('code').value); } });
  function selectSkin(i) {
    if (LOCKED.includes(i) && !unlocked.has(i)) { $('code').focus(); $('codemsg').className = 'bad'; $('codemsg').textContent = SKIN_NAME[i] + ' là skin độc quyền — nhập mã để mở.'; i = LOCKED.includes(mySkin) && !unlocked.has(mySkin) ? 0 : mySkin; }
    mySkin = i; lsSet('he_skin', String(i));
    document.querySelectorAll('.skinopt').forEach((el) => el.classList.toggle('sel', +el.dataset.s === i));
  }
  document.querySelectorAll('.skinopt').forEach((el) => el.addEventListener('click', () => selectSkin(+el.dataset.s)));
  { const want = mySkin; if (LOCKED.includes(want)) mySkin = 0; refreshLocks(); selectSkin(mySkin);
    // kiểm lại mã đã lưu với server (kể cả mã cũ he_code của bản trước)
    const tocheck = new Set(Object.values(codes)); if (legacyCode) tocheck.add(legacyCode);
    Promise.all([...tocheck].map((c) => redeem(c, true))).then(() => { if (LOCKED.includes(want) && unlocked.has(want)) selectSkin(want); }); }
  function drawSkinPreviews() {
    const draw = (id, d, dx = 0) => { const c = $(id), g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height); g.imageSmoothingEnabled = false; blit(g, d, c.width / 2 + dx, c.height - 22, false, 1, 0); };
    draw('sk0', Object.assign(L('moves', IMG.moves_p, 0), { sc: 1.0 }));
    draw('sk1', Object.assign(K('r', 'idleDown', 0), { sc: 1.1 }));
    draw('sk2', Object.assign(K('c', 'idleDown', 0, false), { sc: 0.98 }), 9);
    draw('sk3', Object.assign(K('e', 'idleDown', 0, false), { sc: 1.12 }));
  }
  // ---- tài khoản (đăng ký / đăng nhập) + chọn server 1 / 2
  const authBox = $('authbox'), srvBox = $('srvbox'); let authMode = 'login', svTimer = 0;
  const post = async (url, body) => { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' }); let j = null; try { j = await r.json(); } catch (e) { /* ignore */ } return { st: r.status, j: j || { ok: false, m: 'Lỗi server.' } }; };
  function setAuthMode(m) {
    authMode = m === 'reg' ? 'reg' : 'login';
    document.querySelectorAll('.authtabs button').forEach((b) => b.classList.toggle('on', b.dataset.a === authMode));
    $('au-pass2row').style.display = authMode === 'reg' ? '' : 'none'; $('au-go').textContent = authMode === 'reg' ? 'TẠO TÀI KHOẢN' : 'ĐĂNG NHẬP';
    $('au-pass').autocomplete = authMode === 'reg' ? 'new-password' : 'current-password'; $('au-msg').textContent = ''; $('au-msg').className = '';
  }
  document.querySelectorAll('.authtabs button').forEach((b) => b.addEventListener('click', () => setAuthMode(b.dataset.a)));
  function setSession(tok, name) { TOK = tok || ''; myUser = tok ? name : ''; if (tok) { lsSet('he_tok', tok); lsSet('he_user', name); } else { lsDel('he_tok'); lsDel('he_user'); } }
  function setServer(n) {
    mySrv = n === 2 ? 2 : 1;
    document.querySelectorAll('.modeopt[data-s]').forEach((el) => el.classList.toggle('sel', +el.dataset.s === mySrv));
  }
  document.querySelectorAll('.modeopt[data-s]').forEach((el) => el.addEventListener('click', () => setServer(+el.dataset.s)));
  async function refreshServers() {
    try {
      const r = await fetch('/api/servers', { cache: 'no-store' }); const j = await r.json();
      for (const sv of j.servers || []) { const el = $('sv' + sv.id); if (el) el.innerHTML = '<span class="on">● mở</span><br>' + sv.online + ' đang chơi'; }
    } catch (e) { for (const id of [1, 2]) $('sv' + id).textContent = 'không kết nối được'; }
  }
  function showAuth(msg) {
    authBox.style.display = ''; srvBox.style.display = 'none'; clearInterval(svTimer);
    if (msg) { $('au-msg').className = ''; $('au-msg').textContent = msg; }
    if (!$('au-user').value && myUser) $('au-user').value = myUser;
  }
  function showServers() {
    authBox.style.display = 'none'; srvBox.style.display = ''; $('who').textContent = myUser; setServer(mySrv);
    refreshServers(); clearInterval(svTimer); svTimer = setInterval(() => { if (menuEl.style.display === 'none') clearInterval(svTimer); else refreshServers(); }, 8000);
  }
  async function refreshAuth() {   // gọi mỗi khi mở form: có mã phiên thì kiểm tra với server
    if (!TOK) { showAuth(); return; }
    showServers();
    try { const { st, j } = await post('/api/me', { token: TOK }); if (st === 401 || (j && j.ok === false && st < 500)) { setSession(''); showAuth('Phiên đăng nhập đã hết hạn, hãy đăng nhập lại.'); } else if (j.ok) { myUser = j.name; $('who').textContent = j.name; } } catch (e) { /* mất mạng: để thử vào game */ }
  }
  async function submitAuth() {
    const user = $('au-user').value.trim(), pass = $('au-pass').value, msg = $('au-msg'), btn = $('au-go');
    msg.className = '';
    if (!user || !pass) { msg.textContent = 'Nhập tài khoản và mật khẩu.'; return; }
    if (authMode === 'reg' && pass !== $('au-pass2').value) { msg.textContent = 'Hai mật khẩu không giống nhau.'; return; }
    btn.disabled = true; msg.textContent = 'Đang xử lý…';
    try {
      const { j } = await post(authMode === 'reg' ? '/api/register' : '/api/login', authMode === 'reg' ? { user, pass, pid: PID } : { user, pass });
      if (j.ok) { setSession(j.token, j.name); $('au-pass').value = ''; $('au-pass2').value = ''; msg.textContent = ''; if (j.migrated) feedLater = 'Đã nhận lại nhân vật bạn từng chơi trên máy này.'; showServers(); }
      else msg.textContent = j.m || 'Không thành công.';
    } catch (e) { msg.textContent = 'Không kết nối được server.'; }
    btn.disabled = false;
  }
  let feedLater = '';
  $('au-go').addEventListener('click', submitAuth);
  for (const id of ['au-user', 'au-pass', 'au-pass2']) $(id).addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); submitAuth(); } });
  async function doLogout() { const t = TOK; setSession(''); try { await post('/api/logout', { token: t }); } catch (e) { /* ignore */ } }
  $('logout').addEventListener('click', async () => { await doLogout(); $('au-user').value = ''; showAuth(); refreshCont(); });
  setServer(mySrv); setAuthMode('login');
  // ---- chọn nhân vật ngay khi vào game (3 nhân vật + skin độc quyền); đổi lại bằng nút 👤 / phím P
  const pickEl = $('pick'); let pickFirst = false;
  function openPick(first) {
    pickFirst = !!first; clearInput(); selectSkin(mySkin);
    $('pickok').textContent = first ? 'VÀO TRẬN' : 'ĐỔI NHÂN VẬT'; $('codemsg').textContent = '';
    pickEl.classList.add('on');
  }
  function closePick() { pickEl.classList.remove('on'); pickFirst = false; }
  function confirmPick() {
    if (LOCKED.includes(mySkin) && !unlocked.has(mySkin)) { selectSkin(mySkin); return; }
    wsend({ t: 'skin', skin: mySkin, code: codeFor(mySkin) });
    loc.skin = mySkin; avKey = ''; names.set(myId, { name: playerName(myId), skin: mySkin }); closePick();
  }
  function onSkinAck(m) { loc.skin = m.skin; mySkin = m.skin; avKey = ''; lsSet('he_skin', String(m.skin)); patchSave({ skin: m.skin }); }
  $('pickok').addEventListener('click', confirmPick);
  function wsend(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
  function clearInput() { for (const k in keys) keys[k] = false; mouse.l = mouse.r = false; }

  let assetsReady = false;
  loadAll().then(() => { drawSkinPreviews(); play.disabled = false; play.textContent = 'VÀO GAME'; assetsReady = true; $('tload').classList.add('done'); refreshCont(); }).catch((e) => { $('err').textContent = e.message; $('tload').lastElementChild.textContent = 'LỖI TẢI: ' + e.message; });
  async function start(opts) {
    const cont = !!(opts && opts.cont);
    play.disabled = true; $('err').textContent = ''; play.textContent = 'ĐANG KẾT NỐI...';
    if (!TOK) { play.disabled = false; play.textContent = 'VÀO GAME'; showMenu(); return; }
    const name = myUser, srv = mySrv;
    try {
      AU.init(); AU.resume();
      loc.skin = cont ? mySkin : 0;
      await connect(TOK, srv, cont ? mySkin : 0);
      loc.skin = srvSkin; mySkin = srvSkin;
      names.set(myId, { name, skin: mySkin });
      buildSkillBar();
      $('menu').style.display = 'none'; $('title').style.display = 'none'; $('hud').style.display = 'block'; started = true; document.body.classList.add('playing');
      writeSave(name, srv, mySkin);
      goLandscape();
      if (location.hash) history.replaceState(null, '', location.pathname);
      feed('🌐 Server ' + srv + ' — thế giới chung, không giới hạn người.', 'sys'); if (feedLater) { feed(feedLater, 'sys'); feedLater = ''; }
      if (!cont) openPick(true);
    } catch (e) {
      play.disabled = false; play.textContent = 'VÀO GAME';
      if (e.auth) { setSession(''); showMenu(); showAuth('Cần đăng nhập lại.'); } else { $('err').textContent = e.message; if ($('title').style.display !== 'none') showMenu(); }
    }
  }
  // ------------------------------------------------------------------ cốt truyện mở đầu
  const STORY = [
    { ch: 'HỒI MỞ ĐẦU', t: 'MỘT THẾ GIỚI BÌNH THƯỜNG', x: [
      'Thế giới của các ngươi vốn bình thường. Có đèn điện, có sóng điện thoại, có những buổi sáng thức dậy mà nỗi lo lớn nhất chỉ là hoá đơn cuối tháng.',
      '<b>Thiên Tông</b> chỉ là một cái tên trong sách sử cũ: một dinh thự hoang trên đồi, nơi người già vẫn dặn trẻ con <em>đừng bén mảng</em> sau khi trời tối.' ] },
    { ch: 'ĐÊM THỨ NHẤT', t: 'KHE NỨT', x: [
      'Đêm ấy trời không mây, nhưng cũng không có trăng. Rồi bầu trời phía trên đồi Thiên Tông <em>nứt toạc</em> như tấm vải mục bị xé.',
      'Một khe nứt đen thẫm mở ra, rỉ xuống thứ <em>khí tức ô uế</em> sền sệt như máu đã cũ. Mọi chiếc đồng hồ trong bán kính trăm dặm cùng dừng lại ở <b>03:13</b>.' ] },
    { ch: 'NHỮNG NGÀY SAU', t: 'XÂM NHIỄM', x: [
      'Linh dị theo khe nứt tràn xuống thế gian. Sương không tan dù mặt trời đã lên. Radio rè rè đọc tên những người đã chết. Nghĩa địa cũ tự trồi đất, thư viện dinh thự lật sách trong đêm không người.',
      'Ai hít khí ô uế quá lâu, mắt dần trắng đục, rồi đi về phía khe nứt mà <em>không bao giờ quay lại</em>. Mỗi ngày khe nứt rộng thêm một gang tay. Thế giới đang bị nuốt từng mảng.' ] },
    { ch: 'BÍ CẢNH', t: 'BÊN KIA VẾT NỨT', x: [
      'Những người sống sót gọi nơi sau khe nứt là <b>bí cảnh</b>: một Thiên Tông méo mó phản chiếu, nơi người chết không được yên và kẻ cai quản chúng là <em>Vua Hồn Ma</em>.',
      'Đội thám hiểm thứ nhất vào, không ai ra. Đội thứ hai chỉ để lại một đoạn tín hiệu:',
      '<p class="quote">“…chìa khoá… ba chiếc… đừng để nó nghe thấy…”</p>' ] },
    { ch: 'LỜI THỀ', t: 'TIÊN PHONG', x: [
      'Các ngươi — từ <b>một đến tám người</b> — là đợt tiên phong kế tiếp. Không phải anh hùng, chỉ là những kẻ còn đủ gan, và còn người ở phía sau muốn bảo vệ.',
      'Ba chiếc <b>chìa khoá</b> giữ phong ấn cổng hầm mộ: một ở <b>nhà mộ nghĩa địa</b>, một ở <b>thư viện dinh thự</b>, một trên <b>bàn thờ hầm tế lễ</b>. Đủ ba chiếc, cổng ở <b>đầm lầy đông bắc</b> sẽ mở và <em>Vua Hồn Ma thức dậy</em>.' ] },
    { ch: 'LỜI DẶN CUỐI', t: 'ĐỪNG BỎ AI LẠI', x: [
      'Kẻ gục quá <b>35 giây</b> sẽ thuộc về bóng tối — hãy giữ <b>F</b> cạnh đồng đội để kéo họ về. Chạy nhanh thì quái nghe thấy xa hơn. Bóng tối luôn lắng nghe.',
      'Hạ Vua Hồn Ma để khép khe nứt, hoặc cùng nhau thoát ra. Chỉ có hai kết cục, và nếu thất bại, <em>ván mới sẽ lại bắt đầu</em>.',
      '<p class="quote">Cánh cổng bí cảnh đang mở. Bước vào đi.</p>' ] },
  ];
  const stEl = $('story'), stBody = $('stx'); let stIdx = 0, stOpen = false, stDone = null, stOpenedAt = 0, stTimer = 0, stTyping = false;
  function stRender() {
    const pg = STORY[stIdx]; stEl.dataset.p = String(stIdx);
    $('stch').textContent = pg.ch + ' · ' + (stIdx + 1) + '/' + STORY.length; $('stt').textContent = pg.t;
    $('stdots').innerHTML = STORY.map((_, i) => '<i class="' + (i === stIdx ? 'on' : '') + '"></i>').join('');
    $('sthint').textContent = stIdx === STORY.length - 1 ? 'CHẠM · SPACE ĐỂ BƯỚC VÀO' : 'CHẠM · SPACE ĐỂ TIẾP';
    stBody.innerHTML = pg.x.map((s) => (s.startsWith('<p') ? s : '<p>' + s + '</p>')).join('');
    // gõ chữ dần: ẩn rồi lộ từng đoạn
    const ps = [...stBody.children]; ps.forEach((p) => { p.style.opacity = 0; p.style.transition = 'opacity 1.1s'; });
    stTyping = true; let i = 0; clearInterval(stTimer);
    const reveal = () => { if (i < ps.length) { ps[i++].style.opacity = 1; } else { clearInterval(stTimer); stTyping = false; } };
    reveal(); stTimer = setInterval(reveal, 1700);
  }
  function stAdvance() {
    if (!stOpen || performance.now() - stOpenedAt < 350) return;
    if (stTyping) { clearInterval(stTimer); [...stBody.children].forEach((p) => { p.style.transition = 'none'; p.style.opacity = 1; }); stTyping = false; return; }
    if (stIdx < STORY.length - 1) { stIdx++; stRender(); } else stClose();
  }
  function stClose() {
    if (!stOpen) return; stOpen = false; clearInterval(stTimer); stEl.classList.remove('on'); stEl.style.display = 'none';
    try { localStorage.setItem('he_story', '1'); } catch (e) { /* ignore */ }
    const cb = stDone; stDone = null; if (cb) cb();
  }
  function showStory(cb) {
    stDone = cb || null; stIdx = 0; stOpen = true; stOpenedAt = performance.now(); stEl.style.display = ''; stEl.classList.add('on'); stRender();
  }
  stEl.addEventListener('click', (e) => { if (e.target.id !== 'stskip') stAdvance(); });
  $('stskip').addEventListener('click', (e) => { e.stopPropagation(); stClose(); });
  document.addEventListener('keydown', (e) => {
    if (!stOpen) return;
    if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) stAdvance(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stClose(); }
  }, true);
  $('storybtn').addEventListener('click', () => showStory(null));
  const storySeen = () => { try { return localStorage.getItem('he_story') === '1'; } catch (e) { return false; } };
  function startWithStory(cont) { if (storySeen()) start({ cont }); else showStory(() => start({ cont })); }
  play.addEventListener('click', () => startWithStory(false));
  // ------------------------------------------------------------------ màn hình tiêu đề · cài đặt · âm thanh · save
  const titleEl = $('title'), menuEl = $('menu'), tpanel = $('tpanel');
  // save = lần vào game gần nhất: tên tài khoản, server, nhân vật, thời điểm
  function readSave() { try { const j = JSON.parse(lsGet('he_save') || 'null'); if (j && j.name) return j; } catch (e) { /* ignore */ } return null; }
  function writeSave(name, srv, skin) { const o = readSave() || {}; lsSet('he_save', JSON.stringify(Object.assign(o, { name, srv, skin, t: Date.now() }))); }
  $('s-switch').addEventListener('click', () => { location.reload(); });
  $('s-logout').addEventListener('click', async () => { await doLogout(); location.reload(); });
  function patchSave(o) { const sv = readSave(); if (sv && sv.t !== undefined) lsSet('he_save', JSON.stringify(Object.assign(sv, o))); }
  const saveWhere = (sv) => 'Server ' + (sv.srv === 2 ? 2 : 1);
  function refreshCont() {
    const sv = readSave(), b = $('tb-cont'), sub = $('tcsub');
    b.disabled = !(sv && assetsReady);
    sub.textContent = sv ? saveWhere(sv) + ' · ' + sv.name + (sv.lvl ? ' · Lv.' + sv.lvl : '') : 'chưa có dữ liệu lưu';
    b.querySelector('.lbl').textContent = 'TIẾP TỤC';
  }
  refreshCont();

  // ngang là mặc định: lần chạm đầu tiên -> toàn màn hình + khoá hướng ngang (Chrome/Android); iOS không hỗ trợ nên dùng lớp nhắc xoay
  function goLandscape() {
    if (!touch.on || !opt.fs) return;
    try {
      const lock = () => { try { screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape').catch(() => {}); } catch (e) { /* ignore */ } };
      const de = document.documentElement;
      if (!document.fullscreenElement && de.requestFullscreen) de.requestFullscreen().then(lock, lock); else lock();
    } catch (e) { /* ignore */ }
  }
  $('rotate').addEventListener('click', () => { AU.init(); AU.resume(); const o = opt.fs; opt.fs = 1; goLandscape(); opt.fs = o; });
  let gestured = false;
  function firstGesture() { AU.init(); AU.resume(); AU.music(); if (!gestured) { gestured = true; goLandscape(); } }
  titleEl.addEventListener('pointerdown', firstGesture, true);

  // đốm lửa bay
  { const box = $('embers'); for (let i = 0; i < 18; i++) { const e = document.createElement('i'), z = 2 + Math.random() * 4; e.style.cssText = 'left:' + (Math.random() * 100) + '%;width:' + z + 'px;height:' + z + 'px;--dx:' + ((Math.random() - 0.5) * 120) + 'px;animation-duration:' + (9 + Math.random() * 12) + 's;animation-delay:' + (-Math.random() * 20) + 's'; box.appendChild(e); } }

  function showTitle() { menuEl.style.display = 'none'; closePanel(); titleEl.style.display = ''; refreshCont(); }
  function showMenu() { titleEl.style.display = 'none'; menuEl.style.display = 'flex'; refreshAuth(); }
  $('tb-new').addEventListener('click', () => { firstGesture(); showMenu(); });
  $('menuback').addEventListener('click', () => { if (!started && !stOpen) showTitle(); });
  $('tb-cont').addEventListener('click', () => {
    const sv = readSave(); if (!sv || !assetsReady) return; firstGesture();
    if (!TOK) { showMenu(); return; }   // chưa đăng nhập → mở form đăng nhập
    mySrv = sv.srv === 2 ? 2 : 1; mySkin = sv.skin | 0;
    const b = $('tb-cont'); b.disabled = true; b.querySelector('.lbl').textContent = 'ĐANG KẾT NỐI...';
    startWithStory(true);
    // nếu bị lỗi, start() mở lại form; trả nút về trạng thái thường khi quay lại tiêu đề
  });

  // ------------------------------------------------------------------ nhân vật: level · chỉ số · kho đồ (server giữ hết, client chỉ hiển thị + gửi lệnh)
  const invp = $('invp'); let invTab = 'inv', sel = null;     // sel = {inv:i} | {eq:'weapon'}
  const SLOTS = [['weapon', '🗡', 'VŨ KHÍ'], ['armor', '🥋', 'GIÁP'], ['charm', '📿', 'BÙA']];
  const ICON = { weapon: '🗡', armor: '🥋', charm: '📿', potion: '🧪' };
  const STATD = [['vit', 'SINH LỰC', '+10 máu tối đa / điểm'], ['str', 'CÔNG LỰC', '+4% sát thương / điểm'], ['agi', 'THÂN PHÁP', '+1% tốc chạy · +0.4% chí mạng'], ['def', 'PHÒNG NGỰ', '+1.5% giảm sát thương nhận']];
  const pct = (v, d = 0) => (v * 100).toFixed(d) + '%';
  const uiOpen = () => invp.classList.contains('on') || pickEl.classList.contains('on') || tpanel.classList.contains('on');
  function onPf(m) { PF = m; patchSave({ lvl: m.lvl }); if (invp.classList.contains('on')) renderInv(); }
  function itemLines(it) {
    if (it.k === 'potion') return ['Hồi ' + (it.p === 'hp2' ? '50% máu tối đa (tối thiểu 60)' : '25% máu tối đa (tối thiểu 25)'), 'Dùng: phím H / nút 🧪 (hồi chiêu 3 giây)'];
    const s = it.s || {}, o = [];
    if (s.atk) o.push('+' + pct(s.atk, 1) + ' sát thương'); if (s.hp) o.push('+' + s.hp + ' máu tối đa'); if (s.def) o.push('+' + s.def + ' phòng ngự (' + (s.def * 1.5).toFixed(1) + '% giảm sát thương)');
    if (s.spd) o.push('+' + pct(s.spd, 1) + ' tốc độ'); if (s.crit) o.push('+' + pct(s.crit, 1) + ' chí mạng');
    return o;
  }
  const cellHtml = (it, extra, cls) => it
    ? `<div class="cell r${it.r} ${cls || ''}" ${extra}>${ICON[it.k]}${it.q > 1 ? '<span class="q">' + it.q + '</span>' : ''}</div>`
    : `<div class="cell empty ${cls || ''}" ${extra}></div>`;
  function renderInv() {
    if (!PF) { $('itemtip').textContent = 'Đang tải hồ sơ...'; return; }
    for (const b of invp.querySelectorAll('.tabs button[data-t]')) b.classList.toggle('on', b.dataset.t === invTab);
    $('tab-inv').style.display = invTab === 'inv' ? '' : 'none'; $('tab-st').style.display = invTab === 'st' ? '' : 'none';
    if (invTab === 'inv') {
      $('eqrow').innerHTML = SLOTS.map(([k, ic, nm]) => { const it = PF.eq[k]; return it ? cellHtml(it, `data-eq="${k}"`, 'eq' + (sel && sel.eq === k ? ' sel' : '')).replace('</div>', `<span class="sl">${nm}</span></div>`) : `<div class="cell eq empty" data-eq="${k}"><span style="opacity:.35">${ic}</span><span class="sl">${nm}</span></div>`; }).join('');
      $('invgrid').innerHTML = PF.inv.map((it, i) => cellHtml(it, `data-i="${i}"`, sel && sel.inv === i ? 'sel' : '')).join('');
      const it = sel ? (sel.eq ? PF.eq[sel.eq] : PF.inv[sel.inv]) : null, tip = $('itemtip');
      if (!it) { tip.innerHTML = '<span style="color:#8a7880">Chạm vào một món để xem chi tiết. Quái rơi đồ khi bị hạ — đi tới gần hộp sáng để nhặt (boss luôn rơi đồ tốt). ' + PF.inv.filter(Boolean).length + '/' + PF.inv.length + ' ô.</span>'; }
      else {
        const acts = sel.eq ? '<button data-a="unequip">THÁO</button>' : it.k === 'potion' ? '<button data-a="use">DÙNG</button><button class="dim" data-a="drop">VỨT</button>' : '<button data-a="equip">TRANG BỊ</button><button class="dim" data-a="drop">VỨT</button>';
        tip.innerHTML = `<div class="nm c${it.r}">${escapeHtml(it.n)} <span style="font-weight:400;font-size:11px">[${RARITY[it.r]}${it.il ? ' · cấp ' + it.il : ''}]</span></div>` + itemLines(it).map((l) => '<div class="ln">' + l + '</div>').join('') + `<div class="acts">${acts}</div>`;
      }
    } else {
      const need = PF.lvl >= PF.maxLvl ? 0 : PF.xn;
      $('lvbig').innerHTML = `<div class="l">LEVEL ${PF.lvl}</div><div class="bar"><i style="width:${need ? Math.min(100, PF.xp / need * 100) : 100}%;background:linear-gradient(#ffe38a,#b97a12)"></i><b>${need ? PF.xp + ' / ' + need + ' XP' : 'TỐI ĐA'}</b></div><div style="font-size:12px;color:${PF.pts ? '#ffd24f' : '#8a7880'}">${PF.pts ? 'Còn ' + PF.pts + ' điểm chỉ số chưa dùng!' : 'Lên cấp để nhận +3 điểm chỉ số'}</div>`;
      $('strows').innerHTML = STATD.map(([k, nm, ds]) => `<div class="strow"><span class="nm">${nm}</span><span class="v">${PF.st[k]}</span><span class="ds">${ds}</span><button data-st="${k}" ${PF.pts ? '' : 'disabled'}>+</button></div>`).join('');
      const f = PF.fx, mm = (t) => Math.floor(t / 3600) + 'g ' + Math.floor(t % 3600 / 60) + 'p';
      $('sbox').innerHTML = [['Máu tối đa', f.maxHp], ['Sát thương', '×' + f.atk.toFixed(2)], ['Giảm sát thương nhận', pct(f.def, 1)], ['Tốc độ', '×' + f.spd.toFixed(2)], ['Chí mạng (×1.75)', pct(f.crit, 1)], ['Quái đã hạ', PF.kills], ['Boss đã hạ', PF.bossKills], ['Lần gục', PF.deaths], ['Lần thoát hầm', PF.escapes], ['Thời gian chơi', mm(PF.secs)]].map(([a, b]) => `<div>${a}<b>${b}</b></div>`).join('');
    }
  }
  function openInv(tab) { clearInput(); invTab = tab || 'inv'; sel = null; invp.classList.add('on'); renderInv(); }
  function closeInv() { invp.classList.remove('on'); sel = null; }
  invp.addEventListener('pointerdown', (e) => { if (e.target === invp) closeInv(); });
  $('invx').addEventListener('click', closeInv);
  invp.querySelectorAll('.tabs button[data-t]').forEach((b) => b.addEventListener('click', () => { invTab = b.dataset.t; sel = null; renderInv(); }));
  let dropArm = -1;
  invp.addEventListener('click', (e) => {
    if (!PF) return;
    const c = e.target.closest('.cell'), a = e.target.closest('[data-a]'), st = e.target.closest('[data-st]');
    if (st) { wsend({ t: 'alloc', k: st.dataset.st, n: e.shiftKey ? 5 : 1 }); return; }
    if (c) { sel = c.dataset.eq ? { eq: c.dataset.eq } : { inv: +c.dataset.i }; dropArm = -1; renderInv(); return; }
    if (a && sel) {
      const act = a.dataset.a;
      if (act === 'equip') { wsend({ t: 'equip', i: sel.inv }); sel = null; }
      else if (act === 'unequip') { wsend({ t: 'unequip', s: sel.eq }); sel = null; }
      else if (act === 'use') wsend({ t: 'use', i: sel.inv });
      else if (act === 'drop') { const it = PF.inv[sel.inv]; if (it && it.r >= 2 && dropArm !== sel.inv) { dropArm = sel.inv; a.textContent = 'CHẠM LẦN NỮA'; return; } wsend({ t: 'drop', i: sel.inv }); sel = null; dropArm = -1; }
      renderInv();
    }
  });
  // thanh level / bình máu trên HUD
  function hudLevel() {
    const tag = $('lvtag'); if (!PF) { tag.textContent = 'Lv.1'; return; }
    tag.textContent = 'Lv.' + PF.lvl; const need = PF.lvl >= PF.maxLvl ? 0 : PF.xn;
    $('xpfill').style.width = (need ? Math.min(100, PF.xp / need * 100) : 100) + '%'; $('xptxt').textContent = need ? PF.xp + '/' + need : 'MAX';
    $('ptsbadge').classList.toggle('on', PF.pts > 0); $('ptsbadge').textContent = '+' + PF.pts; $('invbtn').classList.toggle('hot', PF.pts > 0);
    const pots = PF.inv.reduce((a, it) => a + (it && it.k === 'potion' ? it.q : 0), 0);
    $('potn').textContent = pots; $('potn2').textContent = pots; $('potbtn').disabled = !pots; $('potbtn').classList.toggle('cd', (meInfo.pc || 0) > 0);
  }
  for (const [id, fn] of [['invbtn', () => (invp.classList.contains('on') ? closeInv() : openInv('inv'))], ['potbtn', () => wsend({ t: 'quick' })], ['pickbtn', () => openPick(false)], ['gearbtn', () => openPanel('set')]]) {
    const b = $(id); b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); }); b.addEventListener('click', (e) => { e.preventDefault(); fn(); });
  }

  // ---- bảng CÀI ĐẶT / ÂM THANH
  const segSet = (id, v) => $(id).querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === String(v)));
  const setRange = (id, v) => { const r = $(id); r.value = Math.round(v * 100); r.style.setProperty('--p', r.value + '%'); const lab = $('av-' + id.slice(2)); if (lab) lab.textContent = r.value + '%'; };
  function fmtSave() { const sv = readSave(); if (!sv) return 'Chưa có save.'; const d = sv.t ? new Date(sv.t) : null; return 'Save gần nhất: ' + sv.name + ' · ' + saveWhere(sv) + (sv.lvl ? ' · Lv.' + sv.lvl : '') + (d ? ' · ' + d.toLocaleDateString('vi-VN') + ' ' + d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : ''); }
  function syncPanel() {
    segSet('s-perf', perf); segSet('s-shake', opt.shake); segSet('s-fs', opt.fs); segSet('a-on', AU.on ? 1 : 0);
    setRange('a-m', AU.vol.m); setRange('a-music', AU.vol.music); setRange('a-sfx', AU.vol.sfx);
    $('s-saveinfo').textContent = fmtSave(); $('s-acc').textContent = TOK ? '👤 ' + myUser + (started ? ' · Server ' + mySrv : '') : 'Chưa đăng nhập'; $('smsg').textContent = ''; $('s-del').textContent = 'XOÁ SAVE (server · nhân vật)'; delArmed = 0;
  }
  function openPanel(which) {
    firstGesture();
    $('pset').style.display = which === 'set' ? '' : 'none'; $('paud').style.display = which === 'aud' ? '' : 'none';
    $('tptitle').textContent = which === 'set' ? 'CÀI ĐẶT' : 'ÂM THANH';
    syncPanel(); tpanel.classList.add('on');
  }
  function closePanel() { tpanel.classList.remove('on'); }
  $('tb-set').addEventListener('click', () => openPanel('set'));
  $('tb-aud').addEventListener('click', () => openPanel('aud'));
  $('tpback').addEventListener('click', closePanel);
  $('s-toaud').addEventListener('click', () => openPanel('aud'));
  tpanel.addEventListener('pointerdown', (e) => { if (e.target === tpanel) closePanel(); });
  $('s-perf').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; perf = +b.dataset.v; lsSet('he_perf', String(perf)); resize(); const f = $('fixlag'); if (f) f.dataset.q = PERF_NAME[perf]; segSet('s-perf', perf); });
  const saveOpts = () => lsSet('he_opts', JSON.stringify({ shake: opt.shake, fs: opt.fs }));
  $('s-shake').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; opt.shake = +b.dataset.v; saveOpts(); segSet('s-shake', opt.shake); });
  $('s-fs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; opt.fs = +b.dataset.v; saveOpts(); segSet('s-fs', opt.fs); });
  let delArmed = 0, delTimer = 0;
  $('s-del').addEventListener('click', () => {
    if (!readSave()) { $('smsg').textContent = 'Chưa có gì để xoá.'; return; }
    if (!delArmed) { delArmed = 1; $('s-del').textContent = 'CHẠM LẦN NỮA ĐỂ XOÁ'; clearTimeout(delTimer); delTimer = setTimeout(() => { delArmed = 0; $('s-del').textContent = 'XOÁ SAVE (server · nhân vật)'; }, 3500); return; }
    delArmed = 0; clearTimeout(delTimer);
    ['he_save', 'he_name', 'he_room', 'he_skin', 'he_story'].forEach(lsDel);
    selectSkin(0); lsDel('he_skin');
    $('s-del').textContent = 'XOÁ SAVE (server · nhân vật)'; $('s-saveinfo').textContent = fmtSave(); $('smsg').textContent = 'Đã xoá save.'; refreshCont();
  });
  for (const [id, key] of [['a-m', 'm'], ['a-music', 'music'], ['a-sfx', 'sfx']]) {
    const r = $(id);
    r.addEventListener('input', () => { AU.init(); AU.resume(); AU.vol[key] = +r.value / 100; setRange(id, AU.vol[key]); AU.applyVol(); AU.save(); });
    r.addEventListener('change', () => { if (key === 'sfx') AU.play('quake', 1, mySkin); });
  }
  $('a-on').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; AU.init(); AU.resume(); if (AU.on !== (b.dataset.v === '1')) AU.toggle(); segSet('a-on', AU.on ? 1 : 0); });
  $('a-test').addEventListener('click', () => { AU.init(); AU.resume(); if (!AU.on) { AU.toggle(); segSet('a-on', 1); } AU.play('burst', 1, mySkin); AU.play('roar', 0.6); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || started || stOpen) return;
    if (tpanel.classList.contains('on')) closePanel(); else if (menuEl.style.display !== 'none') showTitle();
  });
  // quay về tiêu đề (từ form) -> nút TIẾP TỤC trở lại bình thường
  new MutationObserver(() => { if (titleEl.style.display !== 'none') refreshCont(); }).observe(titleEl, { attributes: true, attributeFilter: ['style'] });

  requestAnimationFrame((t) => { lastFrame = t; requestAnimationFrame(frame); });
  // names of players we only learn from the snapshot: ask via events 'join' (sent when they connect).
  // For players already in the room before we joined, the server sends a roster (see 'roster' below).
  window.__he = { loc, cam, get map() { return map; }, get snaps() { return snaps; } };
})();
