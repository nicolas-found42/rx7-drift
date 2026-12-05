(() => {
/* ============================================================
   TOKYO GARAGE DRIFT — RX-7 FD3S
   Single-file Three.js arcade drift game.
   Sections: helpers / qa hooks / renderer / audio / textures /
   garage / car / props / effects / physics / collisions / score /
   input / camera / hud / loop / qa api
   ============================================================ */

/* ---------------- QA + error hooks ---------------- */
window.__errors = [];
window.addEventListener('error', e => window.__errors.push('error: ' + (e.message || e)));
window.addEventListener('unhandledrejection', e => window.__errors.push('promise: ' + (e.reason || '')));
const _ce = console.error.bind(console);
console.error = (...a) => { window.__errors.push('console: ' + a.join(' ')); _ce(...a); };

/* ---------------- helpers ---------------- */
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, l, dt) => lerp(a, b, 1 - Math.exp(-l * dt));
const TAU = Math.PI * 2;
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const el = id => document.getElementById(id);
const fmt = n => Math.round(n).toLocaleString('en-US');
let _seed = 7;
const srand = () => { _seed = (_seed * 16807) % 2147483647; return (_seed - 1) / 2147483646; };

/* ---------------- renderer / scene ---------------- */
const canvas = el('gl');
let renderer;
try {
  renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (err) {
  document.body.innerHTML = '<div style="color:#e8e6e1;font:16px sans-serif;padding:40px">WebGL unavailable: ' + err + '</div>';
  throw err;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.toneMapping = ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.3;
const maxAniso = renderer.capabilities.getMaxAnisotropy();

const scene = new Scene();
scene.background = new Color(0x0b0c0f);
scene.fog = new FogExp2(0x0c0d10, 0.014);

const camera = new PerspectiveCamera(62, 1, 0.1, 220);
function onResize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  checkTouchMode();
}
window.addEventListener('resize', onResize);

/* ---------------- audio ---------------- */
class GameAudio {
  constructor() {
    this.ctx = null;
    this.failed = null;
    this.events = [];
    this.muted = localStorage.getItem('tgd_muted') === '1';
    this.engineGainV = 0; this.skidV = 0; this.scrapeV = 0; this.windV = 0;
  }
  init() {
    if (this.ctx || this.failed) { this.resume(); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = this.ctx = new AC({ latencyHint: 'interactive' });
      const master = this.master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.9;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16; comp.ratio.value = 8; comp.attack.value = 0.004; comp.release.value = 0.18;
      master.connect(comp); comp.connect(ctx.destination);

      // --- engine: 2-rotor 13B-ish growl from layered oscillators + rasp noise
      const eg = this.engineGain = ctx.createGain(); eg.gain.value = 0;
      const ef = this.engineFilter = ctx.createBiquadFilter();
      ef.type = 'lowpass'; ef.frequency.value = 400; ef.Q.value = 0.8;
      eg.connect(ef); ef.connect(master);
      const shaper = ctx.createWaveShaper();
      const curve = new Float32Array(256);
      for (let i = 0; i < 256; i++) { const x = i / 128 - 1; curve[i] = Math.tanh(2.6 * x) / Math.tanh(2.6); }
      shaper.curve = curve;
      shaper.connect(eg);
      const mkOsc = (type, mul, g) => {
        const o = ctx.createOscillator(); o.type = type;
        const og = ctx.createGain(); og.gain.value = g;
        o.connect(og); og.connect(shaper); o.start();
        return { o, mul };
      };
      this.oscs = [mkOsc('sawtooth', 1, 0.42), mkOsc('sawtooth', 2.006, 0.15), mkOsc('square', 0.5, 0.30), mkOsc('sawtooth', 3.01, 0.10)];
      // rotary rasp
      const nb = this.noiseBuf = (() => {
        const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
        const d = b.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        return b;
      })();
      const mkNoise = (filterType, freq, q, gain) => {
        const src = ctx.createBufferSource(); src.buffer = nb; src.loop = true;
        const f = ctx.createBiquadFilter(); f.type = filterType; f.frequency.value = freq; f.Q.value = q;
        const g = ctx.createGain(); g.gain.value = 0;
        src.connect(f); f.connect(g); g.connect(master); src.start();
        return { src, f, g, baseFreq: freq };
      };
      this.rasp = mkNoise('bandpass', 1500, 0.9, 0); this.rasp.g.connect(shaper);
      this.skid = mkNoise('bandpass', 850, 1.3, 0);
      this.skid2 = mkNoise('bandpass', 2200, 4, 0);
      this.scrape = mkNoise('bandpass', 480, 1.0, 0);
      this.wind = mkNoise('lowpass', 240, 0.6, 0);
      this.ready = true;
    } catch (e) { this.failed = e; }
  }
  resume() { if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); }
  setMuted(m) {
    this.muted = m; localStorage.setItem('tgd_muted', m ? '1' : '0');
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.02);
  }
  update(dt, s) {
    // s: {rpm, throttle, speed, skid, scrape, running, paused}
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    let rpm = s.rpm || 0;
    if (!s.running || s.paused) rpm = 800, s = Object.assign({}, s, { throttle: 0, skid: 0, scrape: 0 });
    const f0 = rpm / 60 * 2.5 * (1 + (Math.random() - 0.5) * 0.012);
    for (const { o, mul } of this.oscs) o.frequency.setTargetAtTime(Math.max(20, f0 * mul), t, 0.02);
    const th = s.running && !s.paused ? s.throttle : 0;
    this.engineFilter.frequency.setTargetAtTime(280 + th * 2500 + (rpm / 8500) * 1300, t, 0.05);
    const eTarget = s.running && !s.paused ? 0.15 + th * 0.22 + (rpm / 8500) * 0.12 : 0.0;
    this.engineGain.gain.setTargetAtTime(eTarget, t, 0.06);
    this.rasp.g.gain.setTargetAtTime(s.running && !s.paused ? 0.02 + th * 0.09 : 0, t, 0.08);
    this.rasp.f.frequency.setTargetAtTime(1100 + (rpm / 8500) * 1600, t, 0.08);
    const spd = s.speed || 0;
    this.skid.g.gain.setTargetAtTime(clamp(s.skid, 0, 1) * 0.42, t, 0.045);
    this.skid.f.frequency.setTargetAtTime(700 + Math.random() * 250 + spd * 6, t, 0.1);
    this.skid2.g.gain.setTargetAtTime(clamp(s.skid, 0, 1) * 0.20, t, 0.06);
    this.skid2.f.frequency.setTargetAtTime(1900 + Math.random() * 700, t, 0.12);
    this.scrape.g.gain.setTargetAtTime(clamp(s.scrape, 0, 1) * 0.3, t, 0.05);
    const wTarget = s.running && !s.paused ? Math.pow(clamp(spd / 42, 0, 1), 1.6) * 0.15 : 0;
    this.wind.g.gain.setTargetAtTime(wTarget, t, 0.1);
    this.wind.f.frequency.setTargetAtTime(200 + spd * 9, t, 0.1);
    this.engineGainV = this.engineGain.gain.value; this.skidV = this.skid.g.gain.value;
    this.scrapeV = this.scrape.g.gain.value; this.windV = this.wind.g.gain.value;
  }
  thump(strength) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    this.events.push({ name: 'thump', t: Math.round(this.ctx.currentTime * 1000) / 1000, strength: Math.round(strength * 100) / 100 });
    if (this.events.length > 24) this.events.shift();
    const ctx = this.ctx, t = ctx.currentTime;
    const g = ctx.createGain(); g.gain.setValueAtTime(clamp(strength, 0, 1) * 0.9, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 260;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
    src.connect(f); f.connect(g); g.connect(this.master); src.start(t); src.stop(t + 0.25);
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(64, t);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.16);
    const og = ctx.createGain(); og.gain.setValueAtTime(clamp(strength, 0, 1) * 0.7, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(og); og.connect(this.master); o.start(t); o.stop(t + 0.32);
  }
  shift() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    this.events.push({ name: 'shift', t: Math.round(this.ctx.currentTime * 1000) / 1000 });
    if (this.events.length > 24) this.events.shift();
    const ctx = this.ctx, t = ctx.currentTime;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 2500;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
    src.connect(f); f.connect(g); g.connect(this.master); src.start(t); src.stop(t + 0.06);
  }
}
const audio = new GameAudio();

/* ---------------- canvas textures ---------------- */
function makeTex(w, h, draw, opts = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = Math.min(8, maxAniso);
  if (opts.repeat) { t.wrapS = t.wrapT = RepeatWrapping; t.repeat.set(opts.repeat[0], opts.repeat[1]); }
  return t;
}
function concreteDraw(base, seam) {
  return (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) {
      const v = 40 + Math.random() * 46;
      g.fillStyle = `rgba(${v},${v},${v + 4},${0.05 + Math.random() * 0.12})`;
      g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2.4, 1 + Math.random() * 2.4);
    }
    for (let i = 0; i < 14; i++) { // stains
      const x = Math.random() * w, y = Math.random() * h, r = 14 + Math.random() * 60;
      const gr = g.createRadialGradient(x, y, 2, x, y, r);
      gr.addColorStop(0, 'rgba(12,12,14,0.13)'); gr.addColorStop(1, 'rgba(12,12,14,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    }
    g.strokeStyle = seam; g.lineWidth = 2; g.globalAlpha = 0.5;
    g.strokeRect(1, 1, w - 2, h - 2);
    g.globalAlpha = 1;
  };
}
const floorTex = makeTex(512, 512, concreteDraw('#43454b', 'rgba(20,20,22,0.9)'), { repeat: [8, 5.5] });
const wallTex = makeTex(512, 512, concreteDraw('#4d5055', 'rgba(24,24,26,0.9)'), { repeat: [6, 1.5] });
const ceilTex = makeTex(256, 256, concreteDraw('#3a3c41', 'rgba(18,18,20,0.8)'), { repeat: [10, 7] });
const hazardTex = makeTex(256, 64, (g, w, h) => {
  g.fillStyle = '#c9a227'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#17181a';
  const step = 44;
  for (let x = -h; x < w + h; x += step * 2) {
    g.beginPath();
    g.moveTo(x, h); g.lineTo(x + h, 0); g.lineTo(x + h + 22, 0); g.lineTo(x + 22, h);
    g.closePath(); g.fill();
  }
  for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.14})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
}, { repeat: [10, 1] });
const stripeConeTex = makeTex(64, 128, (g, w, h) => {
  g.fillStyle = '#e0641e'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#f2f0ea'; g.fillRect(0, h * 0.42, w, h * 0.18);
  for (let i = 0; i < 300; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.12})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
});
function textTex(lines, opts = {}) {
  // lines: [{t, size, color, font, y}]  centered horizontally
  const w = opts.w || 512, h = opts.h || 256;
  const t = makeTex(w, h, (g) => {
    if (opts.bg) { g.fillStyle = opts.bg; g.fillRect(0, 0, w, h); }
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const L of lines) {
      g.fillStyle = L.color; g.font = `${L.weight || 700} ${L.size}px ${L.font || '"Hiragino Sans","Noto Sans CJK JP","Noto Sans",sans-serif'}`;
      g.fillText(L.t, w / 2, L.y);
    }
    if (opts.grain) for (let i = 0; i < 600; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.1})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
  });
  return t;
}
const radialShadowTex = makeTex(128, 128, (g, w, h) => {
  const gr = g.createRadialGradient(w / 2, h / 2, 6, w / 2, h / 2, w / 2);
  gr.addColorStop(0, 'rgba(0,0,0,0.85)'); gr.addColorStop(0.55, 'rgba(0,0,0,0.42)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
});
const smokeTex = makeTex(96, 96, (g, w, h) => {
  const gr = g.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w / 2);
  gr.addColorStop(0, 'rgba(235,235,232,0.85)'); gr.addColorStop(0.6, 'rgba(220,220,218,0.32)'); gr.addColorStop(1, 'rgba(210,210,208,0)');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
});
const rimTex = makeTex(128, 128, (g, w, h) => {
  g.fillStyle = '#151517'; g.fillRect(0, 0, w, h);
  const cx = w / 2;
  g.fillStyle = '#b9bcc2';
  g.beginPath(); g.arc(cx, cx, 58, 0, TAU); g.fill();
  g.fillStyle = '#222327';
  g.beginPath(); g.arc(cx, cx, 16, 0, TAU); g.fill();
  g.fillStyle = '#b9bcc2';
  for (let i = 0; i < 5; i++) {
    const a = i / 5 * TAU;
    g.save(); g.translate(cx, cx); g.rotate(a);
    g.fillRect(-7, -56, 14, 44);
    g.restore();
  }
  g.strokeStyle = '#8e9298'; g.lineWidth = 5; g.beginPath(); g.arc(cx, cx, 55, 0, TAU); g.stroke();
});
const plateTex = textTex([{ t: '品川 530', size: 74, color: '#1a5c2e', y: 116 }, { t: 'れ・46', size: 40, color: '#1a5c2e', y: 190 }], { w: 256, h: 256, bg: '#e8e6dc', grain: true });
const vendTex = makeTex(256, 460, (g, w, h) => {
  g.fillStyle = '#12203a'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#e8e6e1'; g.fillRect(0, 0, w, 60);
  g.fillStyle = '#c22a2a'; g.font = '700 30px "Hiragino Sans","Noto Sans",sans-serif'; g.textAlign = 'center';
  g.fillText('つめたいもの', w / 2, 40);
  for (let row = 0; row < 5; row++) for (let col = 0; col < 4; col++) {
    const cols = ['#d84a3a', '#e8b23a', '#3a9ad8', '#e8e6e1', '#3ab86a', '#d84a8a'];
    g.fillStyle = cols[(row * 4 + col) % cols.length];
    g.fillRect(14 + col * 60, 80 + row * 66, 46, 52);
    g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(14 + col * 60, 80 + row * 66, 46, 16);
  }
  g.fillStyle = '#0b1424'; g.fillRect(0, h - 70, w, 70);
  g.fillStyle = '#e8b23a'; g.font = '700 26px "Hiragino Sans","Noto Sans",sans-serif'; g.textAlign = 'center';
  g.fillText('ドリンク', w / 2, h - 28);
});
const noboriTex = makeTex(128, 512, (g, w, h) => {
  g.fillStyle = '#eceae2'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#c22a2a'; g.textAlign = 'center';
  g.font = '700 86px "Hiragino Sans","Noto Sans CJK JP",sans-serif';
  g.fillText('走', w / 2, 150); g.fillText('り', w / 2, 270); g.fillText('屋', w / 2, 390);
});
const shutterTex = makeTex(256, 256, (g, w, h) => {
  g.fillStyle = '#5a5d63'; g.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += 24) {
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, y + 20, w, 4);
    g.fillStyle = 'rgba(255,255,255,0.09)'; g.fillRect(0, y + 2, w, 5);
  }
  for (let i = 0; i < 800; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.16})`; g.fillRect(Math.random() * w, Math.random() * h, 3, 2); }
}, { repeat: [2, 2] });
const tailTexOff = makeTex(256, 64, (g, w, h) => {
  g.fillStyle = '#0c0c0e'; g.fillRect(0, 0, w, h);
  for (const cx of [40, 88, 168, 216]) {
    g.fillStyle = '#7a1410';
    g.beginPath(); g.roundRect(cx - 16, 12, 32, 40, 7); g.fill();
  }
});
const tailTexOn = makeTex(256, 64, (g, w, h) => {
  g.fillStyle = '#0c0c0e'; g.fillRect(0, 0, w, h);
  for (const cx of [40, 88, 168, 216]) {
    g.fillStyle = '#ff2a1e';
    g.beginPath(); g.roundRect(cx - 16, 12, 32, 40, 7); g.fill();
  }
});

/* ---------------- materials ---------------- */
const M = {
  floor: new MeshStandardMaterial({ map: floorTex, roughness: 0.94, metalness: 0.02 }),
  wall: new MeshStandardMaterial({ map: wallTex, roughness: 0.96, metalness: 0.0 }),
  ceil: new MeshStandardMaterial({ map: ceilTex, roughness: 0.95 }),
  hazard: new MeshStandardMaterial({ map: hazardTex, roughness: 0.8 }),
  pillar: new MeshStandardMaterial({ color: 0x55575d, roughness: 0.9 }),
  dark: new MeshStandardMaterial({ color: 0x191a1d, roughness: 0.9 }),
  tire: new MeshStandardMaterial({ color: 0x141416, roughness: 0.92 }),
  rim: new MeshStandardMaterial({ map: rimTex, roughness: 0.35, metalness: 0.75 }),
  metal: new MeshStandardMaterial({ color: 0x7c8087, roughness: 0.5, metalness: 0.7 }),
  markWhite: new MeshBasicMaterial({ color: 0xd9d7cf }),
  markYellow: new MeshBasicMaterial({ color: 0xd7a91e }),
  fixture: new MeshBasicMaterial({ color: 0xdfe6ea }),
  cone: new MeshStandardMaterial({ map: stripeConeTex, roughness: 0.8 }),
  shutter: new MeshStandardMaterial({ map: shutterTex, roughness: 0.7, metalness: 0.3 }),
};

/* ---------------- garage ---------------- */
const BOUNDS = { x: 31.35, z: 21.35 };
const collidables = [];   // {kind:'box',x,z,hx,hz,id} | {kind:'circle',x,z,r,id}
const cones = [];         // dynamic
const lightFlickerSafe = true; // nothing animates when stationary

function addBox(x, y, z, sx, sy, sz, mat, opts = {}) {
  const m = new Mesh(new BoxGeometry(sx, sy, sz), mat);
  m.position.set(x, y, z);
  if (opts.ry) m.rotation.y = opts.ry;
  if (opts.rz) m.rotation.z = opts.rz;
  if (opts.rx) m.rotation.x = opts.rx;
  scene.add(m);
  return m;
}
function addWallBoxCollider(x, z, hx, hz, id) { collidables.push({ kind: 'box', x, z, hx, hz, id }); }

function buildGarage() {
  // floor / ceiling
  const floor = new Mesh(new PlaneGeometry(64, 44), M.floor);
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const ceil = new Mesh(new PlaneGeometry(64, 44), M.ceil);
  ceil.rotation.x = Math.PI / 2; ceil.position.y = 3.1;
  scene.add(ceil);

  // perimeter walls (visual) + colliders
  const wallH = 3.1;
  addBox(0, wallH / 2, 21.7, 64.6, wallH, 0.7, M.wall);
  addBox(0, wallH / 2, -21.7, 64.6, wallH, 0.7, M.wall);
  addBox(31.7, wallH / 2, 0, 0.7, wallH, 44, M.wall);
  addBox(-31.7, wallH / 2, 0, 0.7, wallH, 44, M.wall);
  addWallBoxCollider(0, 21.7, 32.5, 0.5, 'wallN');
  addWallBoxCollider(0, -21.7, 32.5, 0.5, 'wallS');
  addWallBoxCollider(31.7, 0, 0.5, 22.5, 'wallE');
  addWallBoxCollider(-31.7, 0, 0.5, 22.5, 'wallW');
  // hazard base bands
  addBox(0, 0.3, 21.3, 63, 0.6, 0.1, M.hazard);
  addBox(0, 0.3, -21.3, 63, 0.6, 0.1, M.hazard);
  addBox(31.3, 0.3, 0, 0.1, 0.6, 43, M.hazard);
  addBox(-31.3, 0.3, 0, 0.1, 0.6, 43, M.hazard);

  // pillars
  const pillarGeo = new BoxGeometry(0.56, 3.1, 0.56);
  const pillarPositions = [];
  for (const px of [-25, -15, -5, 5, 15, 25]) for (const pz of [-15, -5, 5, 15]) pillarPositions.push([px, pz]);
  const bandGeo = new BoxGeometry(0.6, 0.55, 0.6);
  let bi = 0;
  for (const [px, pz] of pillarPositions) {
    const p = new Mesh(pillarGeo, M.pillar);
    p.position.set(px, 1.55, pz); scene.add(p);
    if ((bi % 3) === 0) {
      const b = new Mesh(bandGeo, M.hazard);
      b.position.set(px, 0.5, pz); scene.add(b);
    }
    collidables.push({ kind: 'box', x: px, z: pz, hx: 0.32, hz: 0.32, id: 'pillar' + bi });
    bi++;
  }

  // ceiling light fixtures (instanced, unlit bright)
  const fixGeo = new BoxGeometry(1.5, 0.09, 0.24);
  const positions = [];
  for (let fz = -15; fz <= 15; fz += 5) for (let fx = -30; fx <= 30; fx += 5) positions.push([fx, fz]);
  const fixtures = new InstancedMesh(fixGeo, M.fixture, positions.length);
  const dummy = new Object3D();
  positions.forEach(([fx, fz], i) => { dummy.position.set(fx, 3.04, fz); dummy.updateMatrix(); fixtures.setMatrixAt(i, dummy.matrix); });
  fixtures.instanceMatrix.needsUpdate = true;
  scene.add(fixtures);

  // ceiling pipes
  for (const pz of [-18, -12, 12, 18]) {
    const pipe = new Mesh(new CylinderGeometry(0.09, 0.09, 63, 10), M.metal);
    pipe.rotation.z = Math.PI / 2; pipe.position.set(0, 2.92, pz);
    scene.add(pipe);
  }
  const duct = addBox(24, 2.6, 19.4, 9, 0.7, 1.4, new MeshStandardMaterial({ color: 0x63666c, roughness: 0.6, metalness: 0.4 }));

  // parking stalls: painted lines (instanced, per-instance color)
  const lineGeo = new BoxGeometry(0.13, 0.02, 2.9);
  const stallXs = [];
  for (let k = 0; k < 23; k++) stallXs.push(-29.2 + k * 2.7);
  const lineCount = stallXs.length * 2;
  const lines = new InstancedMesh(lineGeo, new MeshBasicMaterial({}), lineCount);
  const white = new Color(0xd9d7cf);
  let li = 0;
  for (const sx of stallXs) {
    for (const sz of [19.0, -19.0]) {
      dummy.position.set(sx, 0.012, sz); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1);
      dummy.updateMatrix(); lines.setMatrixAt(li, dummy.matrix); lines.setColorAt(li, white); li++;
    }
  }
  lines.instanceMatrix.needsUpdate = true;
  if (lines.instanceColor) lines.instanceColor.needsUpdate = true;
  lines.renderOrder = 1;
  scene.add(lines);

  // lane dashes
  const dashGeo = new BoxGeometry(1.6, 0.02, 0.14);
  const dashes = [];
  for (let x = -28; x <= 28; x += 4) { dashes.push([x, 13.4]); dashes.push([x, -13.4]); }
  const dashMesh = new InstancedMesh(dashGeo, new MeshBasicMaterial({ color: 0xd7a91e }), dashes.length);
  dashes.forEach(([dx, dz], i) => { dummy.position.set(dx, 0.012, dz); dummy.updateMatrix(); dashMesh.setMatrixAt(i, dummy.matrix); });
  dashMesh.instanceMatrix.needsUpdate = true;
  dashMesh.renderOrder = 1;
  scene.add(dashMesh);

  // painted floor decals (text / arrows / ring)
  function floorDecal(tex, x, z, w, h, ry = 0) {
    const m = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.rotation.z = ry;
    m.position.set(x, 0.02, z); m.renderOrder = 1;
    scene.add(m);
    return m;
  }
  const slowTex = textTex([{ t: '徐行', size: 120, color: 'rgba(224,64,46,0.85)', y: 96 }, { t: 'SLOW', size: 64, color: 'rgba(224,64,46,0.85)', y: 196 }], { w: 512, h: 256 });
  floorDecal(slowTex, -22, 10, 6, 3, Math.PI / 2);
  const b2Tex = textTex([{ t: 'B2', size: 200, color: 'rgba(217,215,207,0.5)', y: 170 }], { w: 512, h: 256 });
  floorDecal(b2Tex, 8, 7, 8, 4, 0);
  const exitTex = textTex([{ t: '出口 EXIT', size: 88, color: 'rgba(215,169,30,0.9)', y: 128 }], { w: 512, h: 160 });
  floorDecal(exitTex, 22, 8, 7.5, 2.4, Math.PI / 2);
  // drift ring
  const ringTex = makeTex(512, 512, (g, w, h) => {
    g.strokeStyle = 'rgba(217,215,207,0.55)'; g.lineWidth = 10;
    g.beginPath(); g.arc(w / 2, h / 2, 236, 0, TAU); g.stroke();
    g.setLineDash([26, 20]);
    g.strokeStyle = 'rgba(224,64,46,0.5)'; g.lineWidth = 6;
    g.beginPath(); g.arc(w / 2, h / 2, 196, 0, TAU); g.stroke();
    g.fillStyle = 'rgba(217,215,207,0.5)';
    g.beginPath(); g.arc(w / 2, h / 2, 8, 0, TAU); g.fill();
  });
  floorDecal(ringTex, 0, 0, 13.2, 13.2, 0);

  // wall signs
  function wallSign(tex, x, y, z, w, h, ry, lit = true) {
    const m = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ map: tex }));
    m.position.set(x, y, z); m.rotation.y = ry;
    scene.add(m);
    return m;
  }
  const signB2 = textTex([
    { t: 'B2 駐車場', size: 92, color: '#e8e6e1', y: 104 },
    { t: 'PARKING', size: 44, color: '#9a978f', y: 196 }
  ], { w: 512, h: 256, bg: '#14161a', grain: true });
  wallSign(signB2, -10, 2.2, 21.28, 7, 3.5, Math.PI);
  const signExit = textTex([
    { t: '出口', size: 96, color: '#ffd24a', y: 108 },
    { t: 'EXIT →', size: 52, color: '#e8e6e1', y: 200 }
  ], { w: 512, h: 256, bg: '#0f3a1c', grain: true });
  wallSign(signExit, 31.28, 2.2, 8, 6.4, 3.2, -Math.PI / 2);
  const signSlow = textTex([
    { t: '走り屋集合', size: 70, color: '#e8e6e1', y: 100 },
    { t: 'STREET RACERS MEET', size: 34, color: '#e0402e', y: 186 }
  ], { w: 512, h: 256, bg: '#191b1f', grain: true });
  wallSign(signSlow, -31.28, 2.1, -12, 6.4, 3.2, Math.PI / 2);

  // neon-ish red sign
  const neonTex = textTex([{ t: '首都高', size: 110, color: '#ff3b2a', y: 96 }, { t: '下 B2', size: 80, color: '#ff6a55', y: 200 }], { w: 512, h: 256 });
  const neon = wallSign(neonTex, 2, 2.4, 21.26, 6, 3, Math.PI);
  neon.material = new MeshBasicMaterial({ map: neonTex });

  // shutter doors (west entry + east ramp exit)
  addBox(-31.3, 1.5, 16, 0.16, 2.6, 6, M.shutter);
  addBox(31.3, 1.6, 8, 0.16, 3.0, 6, M.shutter);

  // exit ramp (visual, blocked)
  const ramp = addBox(28.6, 0.5, 8, 5.6, 0.3, 5.4, new MeshStandardMaterial({ color: 0x4a4c52, roughness: 0.9 }), { rz: 0.24 });
  const barMat = M.hazard;
  const bar = addBox(24.6, 0.62, 8, 0.16, 0.16, 5.6, barMat);
  addBox(24.6, 0.3, 5.6, 0.14, 0.6, 0.14, M.metal);
  addBox(24.6, 0.3, 10.4, 0.14, 0.6, 0.14, M.metal);
  addWallBoxCollider(24.6, 8, 0.2, 2.9, 'rampbar');

  // vending machines
  function vending(x, z, ry) {
    const g = new Group();
    const body = new Mesh(new BoxGeometry(1.06, 1.83, 0.78), new MeshStandardMaterial({ color: 0x182238, roughness: 0.6 }));
    body.position.y = 0.915; g.add(body);
    const front = new Mesh(new PlaneGeometry(0.96, 1.68), new MeshBasicMaterial({ map: vendTex }));
    front.position.set(0, 0.95, 0.4); g.add(front);
    g.position.set(x, 0, z); g.rotation.y = ry;
    scene.add(g);
    const wx = x + Math.sin(ry + Math.PI) * 0.6, wz = z + Math.cos(ry + Math.PI) * 0.6;
    collidables.push({ kind: 'box', x, z, hx: 0.75, hz: 0.75, id: 'vend' + z });
    return g;
  }
  vending(30.5, -8.2, -Math.PI / 2);
  vending(30.5, -5.4, -Math.PI / 2);
  const vendLight = new PointLight(0xffd7e0, 6, 7, 1.8);
  vendLight.position.set(29.4, 1.5, -6.8); scene.add(vendLight);

  // nobori banners
  function nobori(x, z) {
    const m = new Mesh(new BoxGeometry(0.42, 2.0, 0.03), new MeshBasicMaterial({ map: noboriTex }));
    m.position.set(x, 2.0, z);
    scene.add(m);
    const rod = new Mesh(new CylinderGeometry(0.015, 0.015, 2.2, 6), M.metal);
    rod.rotation.x = Math.PI / 2; rod.position.set(x, 3.0, z);
    scene.add(rod);
  }
  nobori(28.5, -2.5); nobori(-18.5, -20.9);

  // tire stacks
  const tireGeo = new CylinderGeometry(0.34, 0.34, 0.22, 18);
  const stacks = [[-26.5, -18.5], [-23.6, -18.8], [25.6, 18.6]];
  stacks.forEach(([tx, tz], i) => {
    const n = 3 + (i % 2);
    for (let k = 0; k < n; k++) {
      const t = new Mesh(tireGeo, M.tire);
      t.position.set(tx + (srand() - 0.5) * 0.08, 0.11 + k * 0.22, tz + (srand() - 0.5) * 0.08);
      scene.add(t);
    }
    collidables.push({ kind: 'circle', x: tx, z: tz, r: 0.5, id: 'tires' + i });
  });

  // bollards near doors
  const bolGeo = new CylinderGeometry(0.07, 0.07, 0.85, 10);
  const bolMat = new MeshStandardMaterial({ color: 0xd7a91e, roughness: 0.6 });
  const bollards = [[-29.8, 13], [-29.8, 19], [29.9, 4.8], [29.9, 11.2], [-8, 21.1], [12, 21.1], [-12, -21.1], [16, -21.1]];
  bollards.forEach(([bx, bz], i) => {
    const b = new Mesh(bolGeo, bolMat); b.position.set(bx, 0.42, bz); scene.add(b);
    collidables.push({ kind: 'circle', x: bx, z: bz, r: 0.12, id: 'bol' + i });
  });

  // drain grate
  const grateTex = makeTex(128, 128, (g, w, h) => {
    g.fillStyle = '#2a2c30'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#101114';
    for (let y = 8; y < h; y += 16) g.fillRect(6, y, w - 12, 7);
  });
  const grate = new Mesh(new PlaneGeometry(1.6, 1.0), new MeshBasicMaterial({ map: grateTex }));
  grate.rotation.x = -Math.PI / 2; grate.position.set(-14, 0.015, 13.4); grate.renderOrder = 1;
  scene.add(grate);

  // parked cars
  const parkedSpecs = [
    { x: -26.5 + 2.7 * 2, z: 19.0, ry: Math.PI, color: 0x9aa0a6 },
    { x: -26.5 + 2.7 * 7, z: 19.0, ry: Math.PI, color: 0x3d5e78, cover: true },
    { x: -26.5 + 2.7 * 12, z: 19.0, ry: Math.PI, color: 0xc4c8cd },
    { x: -26.5 + 2.7 * 17, z: 19.0, ry: Math.PI, color: 0x46524b },
    { x: -26.5 + 2.7 * 4, z: -19.0, ry: 0, color: 0x8a4a3a },
    { x: -26.5 + 2.7 * 10, z: -19.0, ry: 0, color: 0xb0b4ba, cover: true },
    { x: -26.5 + 2.7 * 15, z: -19.0, ry: 0, color: 0x52565c },
  ];
  parkedSpecs.forEach((s, i) => { buildParkedCar(s); collidables.push({ kind: 'box', x: s.x, z: s.z, hx: 0.95, hz: 2.15, id: 'pcar' + i }); });

  // cones (dynamic)
  const coneGeo = new CylinderGeometry(0.05, 0.17, 0.54, 12);
  const coneBase = new CylinderGeometry(0.19, 0.21, 0.05, 12);
  const coneHomes = [
    [-9, 4], [-8.2, -4], [9, 4.5], [8.4, -4.2], [0, 9.4], [0, -9.4],
    [23.4, 5.2], [23.4, 6.4], [23.4, 9.6], [23.4, 10.8], [-20, 16.2], [18, -13.2],
  ];
  coneHomes.forEach(([cx, cz], i) => {
    const g = new Group();
    const body = new Mesh(coneGeo, M.cone); body.position.y = 0.27; g.add(body);
    const base = new Mesh(coneBase, M.dark); base.position.y = 0.025; g.add(base);
    g.position.set(cx, 0, cz);
    scene.add(g);
    cones.push({ g, x: cx, z: cz, vx: 0, vz: 0, yaw: srand() * TAU, vyaw: 0, home: [cx, cz], hits: 0, id: 'cone' + i });
  });
}

/* ---------------- parked car ---------------- */
function buildParkedCar({ x, z, ry, color, cover }) {
  const g = new Group();
  if (cover) {
    const cloth = new Mesh(new BoxGeometry(1.78, 0.92, 4.35), new MeshStandardMaterial({ color: 0x8f9299, roughness: 0.96 }));
    cloth.position.y = 0.52; cloth.rotation.y = (srand() - 0.5) * 0.05;
    g.add(cloth);
    const rope = new Mesh(new BoxGeometry(1.8, 0.02, 0.05), M.dark);
    rope.position.y = 0.86; g.add(rope);
  } else {
    const bodyMat = new MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.35 });
    const body = new Mesh(new BoxGeometry(1.72, 0.52, 4.3), bodyMat);
    body.position.y = 0.47; g.add(body);
    const cabin = new Mesh(new BoxGeometry(1.5, 0.42, 2.1), new MeshStandardMaterial({ color: 0x14161a, roughness: 0.3, metalness: 0.5 }));
    cabin.position.set(0, 0.9, -0.25); g.add(cabin);
    const wg = new CylinderGeometry(0.3, 0.3, 0.2, 14); wg.rotateZ(Math.PI / 2);
    for (const [wx, wz] of [[0.78, 1.35], [-0.78, 1.35], [0.78, -1.35], [-0.78, -1.35]]) {
      const w = new Mesh(wg, M.tire); w.position.set(wx, 0.3, wz); g.add(w);
    }
  }
  const sh = new Mesh(new PlaneGeometry(2.6, 5.0), new MeshBasicMaterial({ map: radialShadowTex, transparent: true, depthWrite: false, opacity: 0.5 }));
  sh.rotation.x = -Math.PI / 2; sh.position.y = 0.01; sh.renderOrder = 1;
  g.add(sh);
  g.position.set(x, 0, z); g.rotation.y = ry + (srand() - 0.5) * 0.06;
  scene.add(g);
}

/* ---------------- lighting ---------------- */
function buildLights() {
  scene.add(new HemisphereLight(0x8f98a3, 0x141518, 0.9));
  const dir = new DirectionalLight(0xdfe4ea, 0.45);
  dir.position.set(12, 18, 6);
  scene.add(dir);
  const pts = [
    [-20, 2.82, -10], [0, 2.82, -10], [20, 2.82, -10],
    [-20, 2.82, 10], [0, 2.82, 10], [20, 2.82, 10],
    [-28, 2.82, 0], [28, 2.82, 0],
  ];
  for (const [x, y, z] of pts) {
    const p = new PointLight(0xeef2f5, 30, 28, 1.6);
    p.position.set(x, y, z);
    scene.add(p);
  }
  const neon = new PointLight(0xff3524, 9, 15, 1.8);
  neon.position.set(2, 2.4, 20.4);
  scene.add(neon);
}

/* ---------------- RX-7 FD3S ---------------- */
function buildRX7() {
  const car = new Group();
  const bodyGroup = new Group(); // roll/pitch applied here
  car.add(bodyGroup);

  // body silhouette (X = toward nose, Y = up), extruded across width
  const s = new Shape();
  const pts = [
    [2.28, 0.16], [2.36, 0.30], [2.30, 0.44], [1.45, 0.56], [1.30, 0.62],
    [0.55, 1.06], [-0.25, 1.14], [-1.65, 0.78], [-2.05, 0.74], [-2.25, 0.80],
    [-2.30, 0.42], [-2.26, 0.22], [-2.15, 0.16],
  ];
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  const bodyGeo = new ExtrudeGeometry(s, { depth: 1.56, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.055, bevelSegments: 3, steps: 1, curveSegments: 4 });
  bodyGeo.translate(0, 0, -0.78);
  bodyGeo.rotateY(-Math.PI / 2);
  const bodyMat = new MeshPhongMaterial({ color: 0xc03028, specular: 0x8a8a8a, shininess: 72 });
  const body = new Mesh(bodyGeo, bodyMat);
  bodyGroup.add(body);

  // greenhouse glass
  const gs = new Shape();
  const gpts = [[1.24, 0.66], [0.52, 1.05], [-0.25, 1.125], [-1.58, 0.775], [-1.58, 0.68]];
  gs.moveTo(gpts[0][0], gpts[0][1]);
  for (let i = 1; i < gpts.length; i++) gs.lineTo(gpts[i][0], gpts[i][1]);
  gs.closePath();
  const glassGeo = new ExtrudeGeometry(gs, { depth: 1.36, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2, steps: 1, curveSegments: 4 });
  glassGeo.translate(0, 0, -0.68);
  glassGeo.rotateY(-Math.PI / 2);
  const glass = new Mesh(glassGeo, new MeshPhongMaterial({ color: 0x0b0e12, specular: 0xbfd2e2, shininess: 110 }));
  bodyGroup.add(glass);

  // underbody
  const under = new Mesh(new BoxGeometry(1.5, 0.12, 3.7), M.dark);
  under.position.y = 0.14; bodyGroup.add(under);

  // ducktail spoiler
  const spoiler = new Mesh(new BoxGeometry(1.5, 0.05, 0.3), bodyMat);
  spoiler.position.set(0, 0.87, -2.1); spoiler.rotation.x = 0.16;
  bodyGroup.add(spoiler);

  // FD fixed headlight lenses
  for (const sx of [-0.5, 0.5]) {
    const lens = new Mesh(new BoxGeometry(0.34, 0.07, 0.1), new MeshPhongMaterial({ color: 0x1a2129, specular: 0xcfe0ee, shininess: 120 }));
    lens.position.set(sx, 0.535, 2.06); lens.rotation.x = -0.28;
    bodyGroup.add(lens);
  }
  // amber indicator strip
  const strip = new Mesh(new BoxGeometry(0.9, 0.035, 0.05), new MeshBasicMaterial({ color: 0xd7a91e }));
  strip.position.set(0, 0.34, 2.33);
  bodyGroup.add(strip);

  // taillight band (swap texture on brake)
  const tailMat = new MeshBasicMaterial({ map: tailTexOff });
  const tail = new Mesh(new PlaneGeometry(1.0, 0.26), tailMat);
  tail.position.set(0, 0.58, -2.345); tail.rotation.y = Math.PI;
  bodyGroup.add(tail);

  // license plate
  const plate = new Mesh(new PlaneGeometry(0.32, 0.16), new MeshBasicMaterial({ map: plateTex }));
  plate.position.set(0.18, 0.3, -2.35); plate.rotation.y = Math.PI;
  bodyGroup.add(plate);

  // exhaust
  const exh = new Mesh(new CylinderGeometry(0.045, 0.05, 0.22, 12), new MeshStandardMaterial({ color: 0x9aa0a8, metalness: 0.9, roughness: 0.35 }));
  exh.rotation.x = Math.PI / 2; exh.position.set(0.42, 0.26, -2.32);
  bodyGroup.add(exh);

  // mirrors
  for (const sx of [-0.92, 0.92]) {
    const mir = new Mesh(new BoxGeometry(0.12, 0.07, 0.16), bodyMat);
    mir.position.set(sx, 0.74, 0.62);
    bodyGroup.add(mir);
  }

  // wheels
  const wheelGeo = new CylinderGeometry(0.31, 0.31, 0.23, 20);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimSide = new MeshStandardMaterial({ map: rimTex, roughness: 0.35, metalness: 0.75 });
  const wheels = [];
  for (const [wx, wz, front] of [[0.78, 1.2125, true], [-0.78, 1.2125, true], [0.78, -1.2125, false], [-0.78, -1.2125, false]]) {
    const steer = new Group();
    steer.position.set(wx, 0.31, wz);
    const wm = new Mesh(wheelGeo, [M.tire, rimSide, rimSide]);
    steer.add(wm);
    car.add(steer);
    wheels.push({ steer, wm, front });
  }

  // blob shadow
  const sh = new Mesh(new PlaneGeometry(3.1, 4.9), new MeshBasicMaterial({ map: radialShadowTex, transparent: true, depthWrite: false, opacity: 0.6 }));
  sh.rotation.x = -Math.PI / 2; sh.position.y = 0.012; sh.renderOrder = 1;
  car.add(sh);

  scene.add(car);
  return { car, bodyGroup, wheels, tailMat };
}

/* ---------------- skid marks & smoke ---------------- */
const MARKS = 420;
let skidMesh, skidDummy, skidIdx = 0;
function buildSkidMarks() {
  const geo = new PlaneGeometry(0.26, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new MeshBasicMaterial({ color: 0x0a0a0c, transparent: true, opacity: 0.4, depthWrite: false });
  skidMesh = new InstancedMesh(geo, mat, MARKS);
  skidMesh.renderOrder = 2;
  skidMesh.frustumCulled = false;
  skidDummy = new Object3D();
  skidDummy.scale.set(1, 1, 0.0001);
  skidDummy.updateMatrix();
  for (let i = 0; i < MARKS; i++) skidMesh.setMatrixAt(i, skidDummy.matrix);
  skidMesh.instanceMatrix.needsUpdate = true;
  scene.add(skidMesh);
}
function stampSkid(x0, z0, x1, z1) {
  const dx = x1 - x0, dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 0.05 || len > 3) return;
  skidDummy.position.set((x0 + x1) / 2, 0.016 + (skidIdx % 9) * 0.0006, (z0 + z1) / 2);
  skidDummy.rotation.set(0, Math.atan2(dx, dz), 0);
  skidDummy.scale.set(1, 1, len + 0.1);
  skidDummy.updateMatrix();
  skidMesh.setMatrixAt(skidIdx, skidDummy.matrix);
  skidIdx = (skidIdx + 1) % MARKS;
  skidMesh.instanceMatrix.needsUpdate = true;
}
function clearSkids() {
  skidDummy.scale.set(1, 1, 0.0001); skidDummy.updateMatrix();
  for (let i = 0; i < MARKS; i++) skidMesh.setMatrixAt(i, skidDummy.matrix);
  skidMesh.instanceMatrix.needsUpdate = true;
}

const SMOKE = 44;
let smokes = [];
function buildSmoke() {
  for (let i = 0; i < SMOKE; i++) {
    const m = new Sprite(new SpriteMaterial({ map: smokeTex, transparent: true, opacity: 0, depthWrite: false }));
    m.visible = false; m.renderOrder = 8;
    scene.add(m);
    smokes.push({ s: m, life: 0, max: 1, vx: 0, vz: 0 });
  }
}
let smokeIdx = 0;
function puff(x, z, vx, vz) {
  const p = smokes[smokeIdx]; smokeIdx = (smokeIdx + 1) % SMOKE;
  p.life = p.max = 0.85 + Math.random() * 0.3;
  p.s.visible = true;
  p.s.position.set(x + (Math.random() - 0.5) * 0.3, 0.25 + Math.random() * 0.2, z + (Math.random() - 0.5) * 0.3);
  p.vx = vx * 0.25 + (Math.random() - 0.5) * 0.8;
  p.vz = vz * 0.25 + (Math.random() - 0.5) * 0.8;
}
function updateSmoke(dt) {
  for (const p of smokes) {
    if (p.life <= 0) continue;
    p.life -= dt;
    if (p.life <= 0) { p.s.visible = false; p.s.material.opacity = 0; continue; }
    const t = 1 - p.life / p.max;
    p.s.position.x += p.vx * dt; p.s.position.z += p.vz * dt; p.s.position.y += 0.55 * dt;
    const sc = 0.7 + t * 2.1;
    p.s.scale.set(sc, sc, 1);
    p.s.material.opacity = 0.26 * (1 - t);
  }
}

/* ---------------- car physics ---------------- */
const CAR = {
  m: 1240, Iz: 1650, a: 1.2125, b: 1.2125, L: 2.425, hcg: 0.42,
  wheelR: 0.31,
  muF: 1.12, muR: 1.04,
  Cf: 72000, Cr: 62000,
  dragK: 0.42, rrK: 12,
  brakeMax: 9800, handbrake: 5200,
  power: 186000,
  gears: [3.22, 1.93, 1.35, 1.0, 0.79, 0.65], final: 4.1,
  shiftUp: 8300, shiftDown: 3600, idle: 900, redline: 8500,
  steerMaxLow: 0.62, steerMaxHigh: 0.52, steerRate: 3.4, steerReturn: 5.4,
  collisionR: 0.78, circleOffset: 1.05,
};
const START = { x: -24, z: 13, h: Math.PI / 2 };

const car = {
  x: START.x, z: START.z, h: START.h,
  vx: 0, vz: 0, w: 0,
  steer: 0, rpm: CAR.idle, gear: 0, shiftT: 0, reversing: false,
  vLong: 0, vLat: 0, slipF: 0, slipR: 0, ax: 0, ay: 0,
  FzF: 6100, FzR: 6100, speed: 0,
  satF: 0, satR: 0, hand: false,
};
function torqueAt(rpm) {
  const t = clamp(rpm / CAR.redline, 0, 1.05);
  return 140 + 95 * Math.exp(-Math.pow((rpm - 5200) / 3600, 2)) - 40 * Math.pow(Math.max(0, t - 0.98), 2);
}
function updateDrivetrain(h, throttle) {
  const ratio = car.reversing ? 3.48 : CAR.gears[car.gear];
  const gr = ratio * CAR.final;
  const wheelRps = Math.abs(car.vLong) / CAR.wheelR / TAU;
  let r = wheelRps * gr * 60;
  if (Math.abs(car.vLong) < 4) r = Math.max(r, CAR.idle + throttle * 2600);
  car.rpm = damp(car.rpm, clamp(r, CAR.idle, CAR.redline + 200), 11, h);
  car.shiftT -= h;
  if (!car.reversing && car.shiftT <= 0) {
    if (car.rpm > CAR.shiftUp && car.gear < CAR.gears.length - 1) {
      car.gear++; car.shiftT = 0.45; car.rpm *= 0.74; audio.shift();
    } else if (car.rpm < CAR.shiftDown && car.gear > 0) {
      car.gear--; car.shiftT = 0.4;
    }
  }
}
function engineForceMax(throttle) {
  const gr = (car.reversing ? 3.48 : CAR.gears[car.gear]) * CAR.final;
  let F = throttle * torqueAt(car.rpm) * gr * 0.85 / CAR.wheelR;
  const cap = CAR.power / Math.max(Math.abs(car.vLong), 2.6);
  F = Math.min(F, cap);
  if (car.rpm > CAR.redline) F *= 0.25;
  return F;
}
function physStep(h) {
  const inUp = keys.up ? 1 : 0, inDown = keys.down ? 1 : 0;
  const inSteer = (keys.left ? 1 : 0) - (keys.right ? 1 : 0);
  const hand = keys.hand;

  // steering
  const speedAbs = Math.hypot(car.vx, car.vz);
  const steerMax = lerp(CAR.steerMaxLow, CAR.steerMaxHigh, clamp(speedAbs / 36, 0, 1));
  const target = inSteer * steerMax;
  const rate = (Math.abs(target) > Math.abs(car.steer) ? CAR.steerRate : CAR.steerReturn);
  car.steer += clamp(target - car.steer, -rate * h, rate * h);
  // auto unwind: limit countersteer authority as the slide comes back into line
  // (keyboard has no partial lock — full opposing lock would over-rotate the car;
  //  steering INTO the slide stays unlimited so kicks and angle-holding work)
  const lastSlip = car.slipR || 0;
  if (Math.abs(lastSlip) > 0.15 && Math.sign(car.steer) === Math.sign(lastSlip)) {
    const cap = steerMax * (1 - 0.5 * clamp((Math.abs(lastSlip) - 0.15) / 0.35, 0, 1));
    car.steer = clamp(car.steer, -cap, cap);
  }

  // local frame
  const fX = Math.sin(car.h), fZ = Math.cos(car.h);
  const lX = Math.cos(car.h), lZ = -Math.sin(car.h);
  let vLong = car.vx * fX + car.vz * fZ;
  let vLat = car.vx * lX + car.vz * lZ;

  // slip angles (needed early so drive force can fade while sliding)
  const denom = Math.abs(vLong) + 0.55;
  const slipF = car.steer - Math.atan2(vLat + car.w * CAR.a, denom);
  const slipR = -Math.atan2(vLat - car.w * CAR.b, denom);

  // direction logic
  if (inDown && vLong < 0.5 && !car.reversing) car.reversing = true;
  if (car.reversing && inUp && vLong > -0.5) car.reversing = false;

  updateDrivetrain(h, car.reversing ? inDown : inUp);

  // wheelspin: a sliding rear tire transmits far less drive force — this keeps
  // throttle-on drifts from accelerating out of control
  const driveFade = Math.abs(slipR) > 0.22 ? 0.3 : 1;

  let Fdrive = 0, Fbrake = 0;
  if (!car.reversing) {
    Fdrive = inUp ? engineForceMax(1) : 0;
    if (!inUp && Math.abs(vLong) > 0.3) Fdrive -= Math.sign(vLong) * (40 + car.rpm * 0.08); // engine braking
    if (inDown) {
      if (vLong > 0.5) Fbrake = CAR.brakeMax;
      else if (vLong > -8) Fdrive -= 3200; // reverse creep force
    }
  } else {
    Fdrive = (inDown && vLong > -9) ? -engineForceMax(1) : 0; // reverse governor ~32 km/h
    if (!inDown && Math.abs(vLong) > 0.3) Fdrive += Math.sign(vLong) * (40 + car.rpm * 0.08);
    if (inUp && vLong < -0.5) Fbrake = CAR.brakeMax;
  }

  // resistances
  Fdrive *= driveFade;
  const Fres = -Math.sign(vLong) * (CAR.dragK * vLong * vLong + (Math.abs(vLong) > 0.2 ? CAR.rrK : 0));
  const axNow = (Fdrive + Fres - Math.sign(vLong) * Fbrake) / CAR.m;

  // loads with longitudinal transfer (lagged ax = suspension)
  car.ax = damp(car.ax, axNow, 9, h);
  const g = 9.81;
  let FzF = CAR.m * g * 0.5 - CAR.m * car.ax * CAR.hcg / CAR.L;
  let FzR = CAR.m * g * 0.5 + CAR.m * car.ax * CAR.hcg / CAR.L;
  FzF = clamp(FzF, CAR.m * g * 0.12, CAR.m * g * 1.4);
  FzR = clamp(FzR, CAR.m * g * 0.12, CAR.m * g * 1.4);
  car.FzF = FzF; car.FzR = FzR;

  // longitudinal tire use for combined slip
  const hb = hand && Math.abs(vLong) > 0.4 ? CAR.handbrake * Math.sign(vLong) : 0;
  const FxR = clamp(Fdrive + hb, -CAR.muR * FzR * 1.6, CAR.muR * FzR * 1.6);
  const FxF = clamp(-Math.sign(vLong) * Fbrake * 0.58, -CAR.muF * FzF * 1.4, CAR.muF * FzF * 1.4);

  // grip capacity: mu * load * lateral-transfer loss * combined-slip ellipse
  const muLoss = 1 - 0.10 * clamp(Math.abs(car.ay) / 9, 0, 1);
  const capF = CAR.muF * FzF * muLoss * Math.sqrt(Math.max(0.08, 1 - Math.pow(FxF / (CAR.muF * FzF), 2)));
  let capR = CAR.muR * FzR * muLoss * Math.sqrt(Math.max(0.08, 1 - Math.pow(FxR / (CAR.muR * FzR), 2)));
  if (hand) capR *= 0.3;
  if (Math.abs(slipR) > 0.18 && (car.reversing ? keys.down : keys.up) && !hand) capR *= 1.12; // drift sustain
  car.capF = capF; car.capR = capR;

  // front authority fades during big rear slides — creates a natural drift
  // equilibrium (full-lock keyboard countersteer must not over-rotate the car)
  const frontFade = 1 - 0.5 * clamp((Math.abs(slipR) - 0.3) / 0.5, 0, 1);
  let FyF = clamp(CAR.Cf * slipF, -capF * frontFade, capF * frontFade);
  if (Math.abs(slipR) > 0.35) FyF *= 1.08; // countersteer bite: skilled catch
  let FyR = CAR.Cr * slipR;
  // post-peak falloff: big slides want to rotate further — countersteer matters
  const peak = 0.14;
  const overR = Math.max(0, Math.abs(slipR) - peak) / 0.7;
  FyR = clamp(FyR * (1 - 0.18 * Math.min(1, overR)), -capR, capR);

  car.satF = clamp((Math.abs(slipF) - 0.09) / 0.14, 0, 1) * clamp(speedAbs / 6, 0, 1);
  car.satR = clamp((Math.abs(slipR) - 0.10) / 0.14, 0, 1) * clamp(speedAbs / 6, 0, 1);
  car.slipF = slipF; car.slipR = slipR; car.hand = hand;

  const ayTotal = (FyF * Math.cos(car.steer) + FyR) / CAR.m;
  let dw = (CAR.a * FyF * Math.cos(car.steer) - CAR.b * FyR) / CAR.Iz;
  dw += -car.w * (0.42 + (Math.abs(slipR) > 0.3 ? 2.4 : 0)); // stabilizer: fights spin-out

  // low-speed kinematic blend
  const sBlend = clamp((speedAbs - 1.2) / 2.2, 0, 1);
  const wKin = vLong / CAR.L * Math.tan(car.steer);
  car.w = lerp(car.w + dw * h, wKin, (1 - sBlend) * 0.9);
  car.w = clamp(car.w, -3.4, 3.4);
  vLat *= Math.exp(-h * (1 - sBlend) * 7);
  vLat *= Math.exp(-0.05 * h);

  vLong += axNow * h;
  vLat += ayTotal * h;

  car.vx = fX * vLong + lX * vLat;
  car.vz = fZ * vLong + lZ * vLat;
  car.x += car.vx * h;
  car.z += car.vz * h;
  car.h += car.w * h;
  car.ay = damp(car.ay, ayTotal, 10, h);
  car.vLong = vLong; car.vLat = vLat;
  car.speed = Math.hypot(car.vx, car.vz);

  if (!isFinite(car.x) || !isFinite(car.z) || !isFinite(car.h)) {
    window.__errors.push('physics NaN — reset');
    resetCar();
  }
}

/* ---------------- collisions ---------------- */
let collisions = 0, conesHit = 0, lastHitAt = {}, scrapeLevel = 0, shakeLevel = 0;
function resolveCollisions() {
  scrapeLevel = 0;
  const fX = Math.sin(car.h), fZ = Math.cos(car.h);
  const now = performance.now();
  for (const off of [CAR.circleOffset, -CAR.circleOffset]) {
    const cx = car.x + fX * off, cz = car.z + fZ * off;
    for (const ob of collidables) {
      let nx = 0, nz = 0, overlap = 0;
      if (ob.kind === 'box') {
        const qx = clamp(cx, ob.x - ob.hx, ob.x + ob.hx);
        const qz = clamp(cz, ob.z - ob.hz, ob.z + ob.hz);
        let dx = cx - qx, dz = cz - qz;
        const d = Math.hypot(dx, dz);
        if (d >= CAR.collisionR) continue;
        if (d < 1e-5) { nx = fX; nz = fZ; overlap = CAR.collisionR; }
        else { nx = dx / d; nz = dz / d; overlap = CAR.collisionR - d; }
      } else {
        const dx = cx - ob.x, dz = cz - ob.z;
        const d = Math.hypot(dx, dz);
        const rr = CAR.collisionR + ob.r;
        if (d >= rr || d < 1e-5) continue;
        nx = dx / d; nz = dz / d; overlap = rr - d;
      }
      // positional correction
      car.x += nx * overlap; car.z += nz * overlap;
      // velocity response
      const vn = car.vx * nx + car.vz * nz;
      if (vn < 0) {
        const j = -(1 + 0.24) * vn;
        car.vx += nx * j; car.vz += nz * j;
        // tangential scrub + spin from offset hits
        const tx = -nz, tz = nx;
        const vt = car.vx * tx + car.vz * tz;
        car.vx -= tx * vt * 0.09; car.vz -= tz * vt * 0.09;
        const rcx = cx - car.x, rcz = cz - car.z;
        const cross = rcx * nz - rcz * nx;
        car.w += clamp(cross * j * 198 / CAR.Iz, -1.4, 1.4); // offset hits yaw the car
        // event
        const imp = -vn;
        if (now - (lastHitAt[ob.id] || 0) > 350) {
          lastHitAt[ob.id] = now;
          collisions++;
          if (imp > 1.2) { audio.thump(clamp(imp / 9, 0.15, 1)); shakeLevel = Math.min(1, shakeLevel + imp / 11); }
          comboBreak();
        }
      } else {
        // resting contact: scrape
        const tx = -nz, tz = nx;
        const vt = car.vx * tx + car.vz * tz;
        if (Math.abs(vt) > 2.5) scrapeLevel = Math.max(scrapeLevel, clamp(Math.abs(vt) / 10, 0, 1));
      }
    }
  }
  // hard bounds failsafe
  car.x = clamp(car.x, -BOUNDS.x + 1, BOUNDS.x - 1);
  car.z = clamp(car.z, -BOUNDS.z + 1, BOUNDS.z - 1);
  // parallel wall graze: resting contact gets corrected away, so scrape is
  // driven by proximity to the four wall faces instead (rub the wall = scrape)
  const grazeFaces = [
    { dist: 21.2 - (car.z + fZ * CAR.circleOffset), vt: Math.abs(car.vx), side: 1 },
    { dist: 21.2 + (car.z - fZ * CAR.circleOffset), vt: Math.abs(car.vx), side: 1 },
  ];
  for (const g of grazeFaces) {
    if (g.dist > 0 && g.dist < CAR.collisionR + 0.12 && g.vt > 2.5) {
      scrapeLevel = Math.max(scrapeLevel, clamp(g.vt / 10, 0, 1));
    }
  }
  const grazeX = [
    { dist: 31.2 - (car.x + fX * CAR.circleOffset), vt: Math.abs(car.vz) },
    { dist: 31.2 + (car.x - fX * CAR.circleOffset), vt: Math.abs(car.vz) },
  ];
  for (const g of grazeX) {
    if (g.dist > 0 && g.dist < CAR.collisionR + 0.12 && g.vt > 2.5) {
      scrapeLevel = Math.max(scrapeLevel, clamp(g.vt / 10, 0, 1));
    }
  }
}
function updateCones(dt) {
  for (const c of cones) {
    const dx = c.x - car.x, dz = c.z - car.z;
    const d = Math.hypot(dx, dz);
    if (d < 1.1 && car.speed > 0.6) {
      const nx = dx / (d || 1), nz = dz / (d || 1);
      const kick = clamp(car.speed * 0.85, 1.4, 12);
      c.vx = nx * kick + car.vx * 0.35;
      c.vz = nz * kick + car.vz * 0.35;
      c.vyaw = (Math.random() - 0.5) * 14;
      if (c.hits === 0 || c.vx + c.vz > 2) { if (c.hits === 0) conesHit++; c.hits++; }
    }
    // integrate (substepped so fast cones cannot tunnel through thin props)
    const chunks = Math.max(1, Math.ceil(dt / 0.02));
    const h = dt / chunks;
    for (let k = 0; k < chunks; k++) {
      c.x += c.vx * h; c.z += c.vz * h;
      c.vx *= Math.exp(-2.4 * h); c.vz *= Math.exp(-2.4 * h);
      c.vyaw *= Math.exp(-2.2 * h);
      // cones must not pass through solid props
      if (Math.abs(c.vx) + Math.abs(c.vz) > 0.05) {
        for (const ob of collidables) {
          let nx = 0, nz = 0, overlap = 0;
          const R = 0.22;
          if (ob.kind === 'box') {
            const qx = clamp(c.x, ob.x - ob.hx, ob.x + ob.hx);
            const qz = clamp(c.z, ob.z - ob.hz, ob.z + ob.hz);
            const dx = c.x - qx, dz = c.z - qz;
            const d = Math.hypot(dx, dz);
            if (d >= R || d < 1e-5) continue;
            nx = dx / d; nz = dz / d; overlap = R - d;
          } else {
            const dx = c.x - ob.x, dz = c.z - ob.z;
            const d = Math.hypot(dx, dz);
            const rr = R + ob.r;
            if (d >= rr || d < 1e-5) continue;
            nx = dx / d; nz = dz / d; overlap = rr - d;
          }
          c.x += nx * overlap; c.z += nz * overlap;
          const vn = c.vx * nx + c.vz * nz;
          if (vn < 0) { c.vx -= nx * vn * 1.5; c.vz -= nz * vn * 1.5; c.vyaw += (Math.random() - 0.5) * 6; }
        }
      }
    }
    c.yaw += c.vyaw * dt;
    c.x = clamp(c.x, -BOUNDS.x + 0.4, BOUNDS.x - 0.4);
    c.z = clamp(c.z, -BOUNDS.z + 0.4, BOUNDS.z - 0.4);
    c.g.position.set(c.x, 0, c.z);
    c.g.rotation.y = c.yaw;
  }
}

/* ---------------- score ---------------- */
let score = 0, best = +(localStorage.getItem('tgd_best') || 0);
let driftActive = false, driftTime = 0, runPoints = 0, mult = 1, driftEndT = 0;
function updateScore(dt) {
  const slipDeg = Math.abs(Math.atan2(car.vLat, Math.abs(car.vLong) + 0.001)) * R2D;
  const active = car.speed > 6.5 && slipDeg > 10 && !car.reversing;
  if (active) {
    driftActive = true; driftEndT = 0.9;
    driftTime += dt;
    mult = Math.min(5, 1 + Math.floor(driftTime / 2.2));
    const pts = (slipDeg * 0.32 + 4) * car.speed * 0.055 * mult * dt;
    score += pts; runPoints += pts;
  } else if (driftActive) {
    driftEndT -= dt;
    if (driftEndT <= 0) {
      if (runPoints > 500) toast('DRIFT +' + fmt(runPoints));
      driftActive = false; driftTime = 0; runPoints = 0; mult = 1;
    }
  }
  if (score > best) { best = score; localStorage.setItem('tgd_best', String(Math.round(best))); }
}
function comboBreak() {
  if (driftActive || mult > 1) { driftActive = false; driftTime = 0; runPoints = 0; mult = 1; driftEndT = 0; }
  else { driftEndT = 0; }
}

/* ---------------- input ---------------- */
const keys = { up: false, down: false, left: false, right: false, hand: false };
const KEYMAP = {
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', Space: 'hand',
};
window.addEventListener('keydown', e => {
  if (KEYMAP[e.code] !== undefined) {
    keys[KEYMAP[e.code]] = true;
    e.preventDefault();
    return;
  }
  if (e.code === 'KeyM') { setMuted(!audio.muted); }
  else if (e.code === 'KeyR') { if (state !== 'menu') restart(); }
  else if (e.code === 'Enter' && state === 'menu') startGame();
  else if (e.code === 'Escape') { if (state === 'play') pauseGame(); else if (state === 'paused') resumeGame(); }
});
window.addEventListener('keyup', e => {
  if (KEYMAP[e.code] !== undefined) { keys[KEYMAP[e.code]] = false; e.preventDefault(); }
});
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'play') pauseGame(); });

// touch buttons
for (const btn of document.querySelectorAll('#touch .tbtn')) {
  const k = btn.dataset.k;
  const on = e => { e.preventDefault(); keys[k] = true; btn.classList.add('pressed'); };
  const off = e => { e.preventDefault(); keys[k] = false; btn.classList.remove('pressed'); };
  btn.addEventListener('pointerdown', on);
  btn.addEventListener('pointerup', off);
  btn.addEventListener('pointercancel', off);
  btn.addEventListener('pointerleave', off);
  btn.addEventListener('contextmenu', e => e.preventDefault());
}
function checkTouchMode() {
  const touch = matchMedia('(pointer: coarse)').matches || window.innerWidth < 700;
  document.body.classList.toggle('touch', touch);
}

/* ---------------- car visuals ---------------- */
let rx7, bodyGroup, wheels, tailMat, brakeOn = false;
function updateCarVisual(dt) {
  rx7.position.set(car.x, 0, car.z);
  rx7.rotation.y = car.h;
  // weight transfer: roll from lateral accel, pitch from longitudinal
  const rollT = clamp(car.ay * 0.038, -0.10, 0.10);
  const pitchT = clamp(-car.ax * 0.032, -0.07, 0.07);
  bodyGroup.rotation.z = damp(bodyGroup.rotation.z, rollT, 7, dt);
  bodyGroup.rotation.x = damp(bodyGroup.rotation.x, pitchT, 7, dt);
  // wheels
  const spin = (car.vLong / CAR.wheelR) * dt;
  for (const wh of wheels) {
    wh.wm.rotation.x -= spin * (wh.front ? 1 : 1);
    if (wh.front) wh.steer.rotation.y = car.steer;
  }
  // brake lights
  const braking = keys.down && car.vLong > 0.4 || keys.hand;
  if (braking !== brakeOn) {
    brakeOn = braking;
    tailMat.map = braking ? tailTexOn : tailTexOff;
    tailMat.needsUpdate = true;
  }
}

/* ---------------- effects (frame level) ---------------- */
let prevWheels = null;
function effects(dt) {
  const fX = Math.sin(car.h), fZ = Math.cos(car.h);
  const lX = Math.cos(car.h), lZ = -Math.sin(car.h);
  const rearOff = -CAR.b;
  const wPos = [
    [car.x + fX * rearOff + lX * 0.78, car.z + fZ * rearOff + lZ * 0.78],
    [car.x + fX * rearOff - lX * 0.78, car.z + fZ * rearOff - lZ * 0.78],
  ];
  const sliding = car.satR > 0.22 || (car.hand && car.speed > 3.5);
  if (prevWheels && sliding) {
    for (let i = 0; i < 2; i++) stampSkid(prevWheels[i][0], prevWheels[i][1], wPos[i][0], wPos[i][1]);
    if (car.speed > 5 && Math.random() < clamp(car.satR, 0, 1) * 0.75) {
      puff(wPos[Math.random() < 0.5 ? 0 : 1][0], wPos[0][1], car.vx, car.vz);
    }
  }
  prevWheels = wPos;
  // front scrub marks
  if (car.satF > 0.5 && car.speed > 7 && Math.random() < 0.4) {
    const fx0 = car.x + fX * CAR.a + lX * 0.78, fz0 = car.z + fZ * CAR.a + lZ * 0.78;
    stampSkid(fx0, fz0, fx0 + car.vx * dt, fz0 + car.vz * dt);
  }
  updateSmoke(dt);
  updateCones(dt);
  shakeLevel = Math.max(0, shakeLevel - dt * 2.4);
}

/* ---------------- camera ---------------- */
let camPos = new Vector3(), camLook = new Vector3(), camFov = 62;
let menuT = 0;
function updateCamera(dt) {
  if (state === 'menu') {
    menuT += dt;
    const a = menuT * 0.22;
    camPos.set(car.x + Math.sin(a) * 7.2, 2.3, car.z + Math.cos(a) * 7.2);
    camLook.set(car.x, 0.6, car.z);
    camFov = damp(camFov, 55, 2, dt);
  } else {
    const fX = Math.sin(car.h), fZ = Math.cos(car.h);
    let dirX = fX, dirZ = fZ;
    if (car.speed > 2.5) {
      const mixAmt = clamp(car.speed / 25 * 0.5, 0, 0.55);
      dirX = lerp(fX, car.vx / car.speed, mixAmt); dirZ = lerp(fZ, car.vz / car.speed, mixAmt);
      const dl = Math.hypot(dirX, dirZ) || 1; dirX /= dl; dirZ /= dl;
    }
    const back = 6.3 + clamp(car.speed, 0, 40) * 0.055;
    const height = 2.5 + clamp(car.speed, 0, 40) * 0.012;
    const desX = car.x - dirX * back, desZ = car.z - dirZ * back;
    const lam = 1 - Math.exp(-5.5 * dt);
    camPos.x = lerp(camPos.x, desX, lam);
    camPos.z = lerp(camPos.z, desZ, lam);
    camPos.y = lerp(camPos.y, height, lam);
    const lam2 = 1 - Math.exp(-9 * dt);
    camLook.x = lerp(camLook.x, car.x + fX * 3.4, lam2);
    camLook.z = lerp(camLook.z, car.z + fZ * 3.4, lam2);
    camLook.y = lerp(camLook.y, 1.0, lam2);
    camFov = damp(camFov, 62 + clamp(car.speed, 0, 42) * 0.42, 3, dt);
  }
  const shk = shakeLevel * 0.3;
  // keep the camera inside the garage — never behind a wall (black view)
  camPos.x = clamp(camPos.x, -BOUNDS.x + 0.5, BOUNDS.x - 0.5);
  camPos.z = clamp(camPos.z, -BOUNDS.z + 0.5, BOUNDS.z - 0.5);
  camera.position.set(
    camPos.x + (Math.random() - 0.5) * shk,
    camPos.y + (Math.random() - 0.5) * shk * 0.6,
    camPos.z + (Math.random() - 0.5) * shk
  );
  camera.lookAt(camLook);
  if (Math.abs(camera.fov - camFov) > 0.05) { camera.fov = camFov; camera.updateProjectionMatrix(); }
}
function snapCamera() {
  const fX = Math.sin(car.h), fZ = Math.cos(car.h);
  camPos.set(car.x - fX * 6.3, 2.5, car.z - fZ * 6.3);
  camLook.set(car.x + fX * 3.4, 1.0, car.z + fZ * 3.4);
}

/* ---------------- HUD ---------------- */
const hudEls = {
  speed: el('speed'), gear: el('gear'), rpmFill: el('rpmFill'),
  score: el('score'), best: el('best'), combo: el('combo'),
  banner: el('banner'), bannerTxt: el('bannerTxt'), toast: el('toast'),
};
let toastTimer = null;
function toast(t) {
  hudEls.toast.textContent = t;
  hudEls.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => hudEls.toast.classList.remove('show'), 1700);
}
let hudTick = 0, lastMult = 1;
function updateHUD(dt) {
  hudTick++;
  const kmh = Math.abs(car.vLong) * 3.6;
  hudEls.speed.textContent = String(Math.round(kmh));
  const gearLbl = car.reversing ? 'R' : (car.speed < 0.4 && !keys.up ? 'N' : String(car.gear + 1));
  hudEls.gear.textContent = gearLbl;
  hudEls.gear.classList.toggle('rev', car.reversing);
  const rp = clamp(car.rpm / CAR.redline * 100, 0, 100);
  hudEls.rpmFill.style.width = rp.toFixed(1) + '%';
  hudEls.rpmFill.classList.toggle('hot', rp > 95);
  if (hudTick % 3 === 0) {
    hudEls.score.textContent = fmt(score);
    hudEls.best.textContent = fmt(best);
  }
  if (driftActive && mult >= 1 && runPoints > 30) {
    hudEls.combo.classList.remove('hidden');
    hudEls.combo.textContent = 'DRIFT ×' + mult;
    if (mult !== lastMult) {
      hudEls.combo.classList.add('bump');
      setTimeout(() => hudEls.combo.classList.remove('bump'), 130);
    }
    hudEls.bannerTxt.innerHTML = 'DRIFT <span class="pts">+' + fmt(runPoints) + '</span>';
    hudEls.banner.classList.add('show');
  } else {
    hudEls.combo.classList.add('hidden');
    if (!driftActive && driftEndT <= 0) hudEls.banner.classList.remove('show');
  }
  lastMult = mult;
}

/* ---------------- state / flow ---------------- */
let state = 'menu'; // menu | play | paused
let starterT = 0;
function startGame() {
  if (state !== 'menu') return; // idempotence guard
  audio.init(); audio.resume();
  state = 'play';
  starterT = 0.9;
  el('overlay').classList.add('hidden');
  el('hud').classList.remove('hidden');
  snapCamera();
}
function pauseGame() {
  if (state !== 'play') return;
  state = 'paused';
  for (const k in keys) keys[k] = false;
  el('pauseStats').textContent = 'Score ' + fmt(score) + ' · Best ' + fmt(best);
  el('pauseCard').classList.remove('hidden');
  el('menuCard').classList.add('hidden');
  el('overlay').classList.remove('hidden');
}
function resumeGame() {
  if (state !== 'paused') return;
  state = 'play';
  el('overlay').classList.add('hidden');
  audio.resume();
}
function resetCar() {
  car.x = START.x; car.z = START.z; car.h = START.h;
  car.vx = car.vz = car.w = 0;
  car.steer = 0; car.gear = 0; car.rpm = CAR.idle; car.reversing = false;
  car.vLong = car.vLat = car.ax = car.ay = 0; car.speed = 0;
  prevWheels = null;
}
function restart() {
  resetCar();
  score = 0; driftActive = false; driftTime = 0; runPoints = 0; mult = 1;
  driftEndT = 0;
  collisions = 0; conesHit = 0;
  for (const c of cones) {
    c.x = c.home[0]; c.z = c.home[1]; c.vx = c.vz = c.vyaw = 0; c.hits = 0;
    c.g.position.set(c.x, 0, c.z);
  }
  clearSkids();
  for (const p of smokes) { p.life = 0; p.s.visible = false; }
  shakeLevel = 0; scrapeLevel = 0;
  snapCamera();
  if (state === 'paused') resumeGame();
  toast('RESTARTED');
}
function setMuted(m) {
  audio.setMuted(m);
  el('muteBtn').classList.toggle('off', m);
  el('icoSoundOn').classList.toggle('hidden', m);
  el('icoSoundOff').classList.toggle('hidden', !m);
  el('muteBtn').setAttribute('aria-pressed', String(m));
}
el('startBtn').addEventListener('click', startGame);
el('resumeBtn').addEventListener('click', resumeGame);
el('pRestartBtn').addEventListener('click', () => restart());
el('pMuteBtn').addEventListener('click', () => setMuted(!audio.muted));
el('muteBtn').addEventListener('click', () => setMuted(!audio.muted));
el('restartBtn').addEventListener('click', () => restart());
el('pauseBtn').addEventListener('click', () => { state === 'play' ? pauseGame() : resumeGame(); });

/* ---------------- build ---------------- */
buildGarage();
buildLights();
const built = buildRX7();
rx7 = built.car; bodyGroup = built.bodyGroup; wheels = built.wheels; tailMat = built.tailMat;
buildSkidMarks();
buildSmoke();
onResize();
setMuted(audio.muted);
checkTouchMode();
updateCarVisual(0.016);

/* ---------------- main loop ---------------- */
const H = 1 / 120;
let last = performance.now(), acc = 0, frames = 0, fps = 60, fpsAcc = 0, fpsN = 0;
function frame(now) {
  requestAnimationFrame(frame);
  frames++;
  let dt = (now - last) / 1000;
  last = now;
  if (dt <= 0) return;
  if (dt > 0.1) dt = 0.1;
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 1) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }

  if (state === 'play') {
    if (starterT > 0) {
      starterT -= dt;
      car.rpm = lerp(1400, 2600, Math.sin(clamp(1 - starterT / 0.9, 0, 1) * Math.PI));
    }
    acc += dt;
    let n = 0;
    while (acc >= H && n < 10) { physStep(H); resolveCollisions(); updateScore(H); acc -= H; n++; }
    if (n === 10) acc = 0;
    effects(dt);
    updateCarVisual(dt);
    updateCamera(dt);
    updateHUD(dt);
    audio.update(dt, {
      rpm: car.rpm,
      throttle: (car.reversing ? keys.down : keys.up) ? 1 : 0,
      speed: car.speed,
      skid: Math.max(car.satR * (car.hand ? 1.2 : 0.85), car.satF * 0.7) * clamp(car.speed / 7, 0, 1.2),
      scrape: scrapeLevel,
      running: true, paused: false,
    });
  } else {
    // menu / paused: keep rendering, idle camera / frozen scene
    if (state === 'menu') updateCarVisual(dt);
    updateCamera(dt);
    audio.update(dt, { rpm: CAR.idle, throttle: 0, speed: 0, skid: 0, scrape: 0, running: false, paused: state === 'paused' });
  }
  renderer.render(scene, camera);
}
requestAnimationFrame(frame);

/* ---------------- QA API ---------------- */
function telemetry() {
  return {
    state, frames, fps: Math.round(fps * 10) / 10,
    kmh: Math.round(Math.abs(car.vLong) * 3.6),
    speed: Math.round(car.speed * 100) / 100,
    gear: car.reversing ? 'R' : car.gear + 1,
    rpm: Math.round(car.rpm),
    steerDeg: Math.round(car.steer * R2D * 10) / 10,
    slipDeg: car.speed < 1 ? 0 : Math.round(Math.atan2(car.vLat, Math.abs(car.vLong) + 0.001) * R2D * 10) / 10,
    slipFrontDeg: Math.round(car.slipF * R2D * 10) / 10,
    slipRearDeg: Math.round(car.slipR * R2D * 10) / 10,
    rollDeg: Math.round(bodyGroup.rotation.z * R2D * 10) / 10,
    pitchDeg: Math.round(bodyGroup.rotation.x * R2D * 10) / 10,
    x: Math.round(car.x * 100) / 100, z: Math.round(car.z * 100) / 100,
    headingDeg: Math.round(((car.h * R2D) % 360 + 360) % 360 * 10) / 10,
    score: Math.round(score), best: Math.round(best), mult, driftActive,
    collisions, conesHit,
    muted: audio.muted,
    audioEvents: audio.events.slice(-8),
    shake: Math.round(shakeLevel * 1000) / 1000,
    scrapeRaw: Math.round(scrapeLevel * 1000) / 1000,
    runPoints: Math.round(runPoints), driftEndT: Math.round(driftEndT * 100) / 100,
    driftTime: Math.round(driftTime * 100) / 100,
    w: Math.round(car.w * 1000) / 1000,
    FzF: Math.round(car.FzF), FzR: Math.round(car.FzR),
    cones: cones.map(c => ({ id: c.id, x: Math.round(c.x * 100) / 100, z: Math.round(c.z * 100) / 100, hits: c.hits })),
    audio: {
      ctxState: audio.ctx ? audio.ctx.state : 'none',
      engineGain: Math.round((audio.engineGainV || 0) * 1000) / 1000,
      skid: Math.round((audio.skidV || 0) * 1000) / 1000,
      scrape: Math.round((audio.scrapeV || 0) * 1000) / 1000,
      wind: Math.round((audio.windV || 0) * 1000) / 1000,
      master: audio.ctx ? audio.master.gain.value : null,
      failed: audio.failed ? String(audio.failed) : null,
    },
    touchMode: document.body.classList.contains('touch'),
    viewport: { w: window.innerWidth, h: window.innerHeight },
  };
}
window.__game = {
  version: '1.0.0',
  ready: true,
  telemetry, startGame, pauseGame, resumeGame, restart, setMuted,
  press: (k, down) => { keys[k] = down; },
  step(sec) {
    const n = Math.max(1, Math.round(sec / H));
    for (let i = 0; i < n; i++) { physStep(H); resolveCollisions(); updateScore(H); }
    effects(sec); updateCarVisual(sec);
  },
  render: () => renderer.render(scene, camera),
  stats: () => ({
    calls: renderer.info.render.calls, tris: renderer.info.render.triangles,
    geoms: renderer.info.memory.geometries, texs: renderer.info.memory.textures,
  }),
  scene, camera, renderer, audio, car,
};
})();
