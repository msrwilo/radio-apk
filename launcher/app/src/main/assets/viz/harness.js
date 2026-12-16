// Arnés para correr los visualizadores de la radio de la Fortaleza dentro
// del launcher, en modo "ambiente" (sin audio real todavía, nada más de
// adorno, con una señal fingida que se mueve sola). Se puede cambiar de
// visualizador igual que en la app de la radio, con los botones nativos
// que llaman a vizSiguiente()/vizAnterior().
import * as THREE from './vendor/three.module.min.js';
import { buildVisualizers } from './visualizers.js';
import { buildVisualizers2 } from './visualizers2.js';
import { buildCarretera } from './carretera.js';

// Estado del coche que manda el launcher: km/h del GPS y modo claro/oscuro
const estado = { kmh: 0, oscuro: true, giro: 0, volante: null, rpm: 0 };
const hud = document.createElement('div');
hud.style.cssText = 'position:fixed;left:0;right:0;top:6%;text-align:center;font-family:sans-serif;pointer-events:none;display:none;text-shadow:0 2px 10px rgba(0,0,0,0.35)';
hud.innerHTML = '<div id="hudV" style="font-size:22vh;font-weight:700;line-height:1">0</div><div id="hudU" style="font-size:4.5vh;letter-spacing:0.5em;margin-top:1vh">KM/H</div>';
document.body.appendChild(hud);
const pintarHud = () => {
  document.getElementById('hudV').textContent = String(Math.round(estado.kmh));
  hud.style.color = estado.oscuro ? '#ffffff' : '#2b211b';
  hud.style.textShadow = estado.oscuro ? '0 0 4px #000, 0 0 10px #000, 0 0 22px #000, 0 0 30px rgba(61,232,255,0.55)' : '0 2px 10px rgba(0,0,0,0.35)';
  document.getElementById('hudU').style.color = estado.oscuro ? '#8ff3ff' : '#8a6c50';
};
window.vizEstado = (kmh, oscuro, giro, volante, rpm, luz) => { estado.luz = (luz === null || luz === undefined) ? null : Math.max(0, Math.min(1, +luz)); estado.kmh = Math.max(0, kmh || 0); estado.oscuro = !!oscuro; estado.giro = +giro || 0; estado.volante = (volante === null || volante === undefined) ? null : +volante; estado.rpm = +rpm || 0; pintarHud(); };

// ---- Audio (E0, 15 dic 2026) ----
// El launcher manda desde Android el espectro de lo que suene (Visualizer nativo, sesion 0) con
// window.audioFft(base64, sampleRate). Aqui se convierte en los mismos campos que usa la radio
// (spec, bass, mid, high, level, beat, kick, snare, hat, energy, build, drop, band...). Si no llega
// audio (silencio o sin permiso) se mueve con una senal suave para que no se vea muerto.
const ease = (dt, tau) => 1 - Math.exp(-dt / tau);
// Mismo analisis que la app de la radio (www/app.js, AudioState): bandas, seguidores en dB y detector de golpes
const BANDAS = { sub: [20, 60], kick: [60, 160], body: [160, 500], mids: [500, 2000], pres: [2000, 6000], air: [6000, 16000] };
const ONSETS = { kick: [40, 150, 1.6, 0.22], snare: [1500, 5000, 2.0, 0.16], hat: [7000, 14000, 1.8, 0.09] };
class Tracker {
  constructor(span) { this.min = span; this.c = null; this.dev = 3; this.v = 0; }
  push(db, dt, attack = 0.035, release = 0.16) {
    if (this.c === null) this.c = db;
    this.c += (db - this.c) * ease(dt, 2.5);
    this.dev += (Math.abs(db - this.c) - this.dev) * ease(dt, 2.5);
    const span = Math.max(this.min, this.dev * 3.2);
    const target = Math.max(0, Math.min(1, 0.42 + (db - this.c) / span));
    this.v += (target - this.v) * ease(dt, target > this.v ? attack : release);
    return this.v;
  }
}
class Onset {
  constructor(lo, hi, k, gap) { this.lo = lo; this.hi = hi; this.k = k; this.gap = gap; this.mean = 0; this.dev = 1; this.last = -9; this.prev = null; this.pulse = 0; this.count = 0; }
  push(bins, binHz, dt, t) {
    const a = Math.max(1, Math.floor(this.lo / binHz)), b = Math.min(bins.length - 1, Math.ceil(this.hi / binHz));
    let flux = 0;
    if (!this.prev || this.prev.length !== bins.length) this.prev = new Float32Array(bins.length).fill(-200);
    for (let i = a; i < b; i++) { const v = Math.max(bins[i], -100), d = v - Math.max(this.prev[i], -100); if (d > 0) flux += d; this.prev[i] = v; }
    flux /= Math.max(1, b - a);
    const hit = flux > this.mean + this.k * this.dev + 0.6 && t - this.last > this.gap;
    const r = ease(dt, 1.2);
    this.mean += (flux - this.mean) * r;
    this.dev += (Math.abs(flux - this.mean) - this.dev) * r;
    if (hit) { this.last = t; this.pulse = 1; this.count++; }
    else this.pulse *= Math.exp(-dt * 6);
    return hit;
  }
}

function crearAudio(THREE) {
  const N = 256;
  const texData = new Uint8Array(N * 2);
  const tex = new THREE.DataTexture(texData, N, 2, THREE.RedFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  const A = {
    N, tex, texData,
    spec: new Float32Array(N), wave: new Float32Array(1024),
    input: { yaw: 0, pitch: 0, x: 0, y: 0, strength: 0 },
    bass: 0, mid: 0, high: 0, level: 0, beat: 0, flow: 0, energy: 0, build: 0, drop: 0,
    kick: 0, snare: 0, hat: 0, simulated: true, silent: false,
    band: { sub: 0, kick: 0, body: 0, mids: 0, pres: 0, air: 0 },
    _mags: null, _sr: 44100, _ultimoFft: -1e9, _pico: 1e-3,
    _picoBanda: { sub: 1e-3, kick: 1e-3, body: 1e-3, mids: 1e-3, pres: 1e-3, air: 1e-3 },
    _db: null, _tracks: null, _levelTrack: new Tracker(8), _onsets: null, _specHi: new Float32Array(N).fill(-60),
    _loudFast: -60, _loudSlow: -60, _lastKick: -9, _lastDrop: -9,
    _t0: performance.now(),
    // db: espectro en dB (como getFloatFrequencyData de la radio), de 0 a sr/2
    nuevoDb(db, sr) { this._db = db; this._sr = sr; this._ultimoFft = performance.now(); },
    _dbBanda(f0, f1) {
      const arr = this._db, binHz = this._sr / 2 / arr.length;
      const a = Math.max(1, Math.floor(f0 / binHz)), b = Math.max(a + 1, Math.min(arr.length, Math.ceil(f1 / binHz)));
      let p = 0; for (let i = a; i < b; i++) p += Math.pow(10, arr[i] / 10);
      return 10 * Math.log10(p / (b - a) + 1e-12);
    },
    _dbEn(f) {
      const arr = this._db, binHz = this._sr / 2 / arr.length, x = f / binHz, i = Math.floor(x), k = x - i;
      return arr[Math.min(arr.length - 1, i)] * (1 - k) + arr[Math.min(arr.length - 1, i + 1)] * k;
    },
    _prom(f0, f1) {
      const m = this._mags, hz = this._sr / 2 / m.length;
      const a = Math.max(0, Math.floor(f0 / hz)), b = Math.max(a + 1, Math.min(m.length, Math.ceil(f1 / hz)));
      let s = 0; for (let i = a; i < b; i++) s += m[i];
      return s / (b - a);
    },
    actualizar(dt, t) {
      const real = this._db && (performance.now() - this._ultimoFft) < 600;
      this.simulated = !real;
      if (real) this._analizar(dt, t); else this._suave(dt, t);
      this.flow += dt * (0.35 + this.level * 1.4 + this.beat * 0.6);
      const d = this.texData;
      for (let k = 0; k < N; k++) {
        d[k] = Math.round(this.spec[k] * 255);
        d[N + k] = Math.max(0, Math.min(255, Math.round((this.wave[k * 4] * 0.5 + 0.5) * 255)));
      }
      this.tex.needsUpdate = true;
    },
    _analizar(dt, t) {
      const db = this._db, sr = this._sr, n = db.length, hz = sr / 2;
      if (!this._tracks) { this._tracks = {}; for (const k in BANDAS) this._tracks[k] = new Tracker(7); this._onsets = {}; for (const k in ONSETS) { const o = ONSETS[k]; this._onsets[k] = new Onset(o[0], o[1], o[2], o[3]); } }
      let pot = 0, mx = -200;
      for (let i = 1; i < n; i++) { pot += Math.pow(10, db[i] / 10); if (db[i] > mx) mx = db[i]; }
      const rms = 10 * Math.log10(pot + 1e-12);
      this.silent = mx < -88;
      const lo = 30, hi = 16000;
      for (let k = 0; k < N; k++) {
        const f0 = lo * Math.pow(hi / lo, k / N), f1 = lo * Math.pow(hi / lo, (k + 1) / N);
        const d = (f1 - f0) < 40 ? this._dbEn((f0 + f1) / 2) : this._dbBanda(f0, f1);
        const e = d + Math.log2((f0 + f1) / 2 / 1000) * 3;
        this._specHi[k] = e > this._specHi[k] ? e : this._specHi[k] - dt * 3;
        const v = Math.max(0, Math.min(1, (e - (this._specHi[k] - 26)) / 26));
        const s0 = this.spec[k];
        this.spec[k] = s0 + (v - s0) * ease(dt, v > s0 ? 0.03 : 0.14);
      }
      const B = this.band;
      for (const k in BANDAS) B[k] = this._tracks[k].push(this._dbBanda(BANDAS[k][0], BANDAS[k][1]), dt);
      this.bass = Math.min(1, B.kick * 0.7 + B.sub * 0.45);
      this.mid = (B.body + B.mids) * 0.5;
      this.high = (B.pres + B.air) * 0.5;
      this.level = this._levelTrack.push(rms, dt, 0.05, 0.3);
      const o = this._onsets, bh = hz / n;
      const kHit = o.kick.push(db, bh, dt, t), sHit = o.snare.push(db, bh, dt, t);
      o.hat.push(db, bh, dt, t);
      this.kick = o.kick.pulse; this.snare = o.snare.pulse; this.hat = o.hat.pulse;
      if (kHit) { this.beat = 1; this._lastKick = t; }
      else if (sHit && t - this._lastKick > 1.5) this.beat = Math.max(this.beat, 0.75);
      else this.beat *= Math.exp(-dt * 5);
      this._loudFast += (rms - this._loudFast) * ease(dt, 0.6);
      this._loudSlow += (rms - this._loudSlow) * ease(dt, 8);
      const trend = this._loudFast - this._loudSlow;
      this.energy += (Math.max(0, Math.min(1, (trend + 6) / 12)) - this.energy) * ease(dt, 0.4);
      this.build += (Math.max(0, Math.min(1, trend / 4)) - this.build) * ease(dt, 1.5);
      if (trend > 4 && t - this._lastDrop > 8) { this.drop = 1; this._lastDrop = t; } else this.drop *= Math.exp(-dt * 1.5);
      // forma de onda sintetica a partir de las bandas (la real no llega al launcher)
      for (let i = 0; i < 1024; i++) {
        const x = i / 1024 * 6.2832;
        this.wave[i] = 0.5 * (B.sub * Math.sin(x * 2) + B.kick * Math.sin(x * 5 + t) * 0.8 + B.body * Math.sin(x * 11 - t * 2) * 0.5 + B.mids * Math.sin(x * 23 + t * 3) * 0.3 + B.pres * Math.sin(x * 47) * 0.15);
      }
    },
    _suave(dt, t) {
      // Sin audio: movimiento lento para que no se vea muerto.
      for (let k = 0; k < N; k++) {
        const x = k / N;
        const n = 0.5 + 0.5 * Math.sin(k * 0.21 + t * 1.1) * Math.sin(k * 0.07 - t * 0.7);
        const v = Math.pow(1 - x, 1.4) * 0.3 * (0.45 + 0.55 * n);
        this.spec[k] += (v - this.spec[k]) * ease(dt, 0.2);
      }
      this.bass = 0.3 + 0.2 * Math.sin(t * 0.6); this.mid = 0.35 + 0.15 * Math.sin(t * 0.9 + 1); this.high = 0.25 + 0.15 * Math.sin(t * 1.3 + 2);
      this.level = 0.3; this.beat *= Math.exp(-dt * 5); this.kick *= Math.exp(-dt * 6); this.snare *= Math.exp(-dt * 6); this.hat *= Math.exp(-dt * 8);
      this.energy += (0.3 - this.energy) * ease(dt, 1); this.build *= Math.exp(-dt); this.drop *= Math.exp(-dt * 1.5);
      const B = this.band; B.sub = B.kick = this.bass; B.body = B.mids = this.mid; B.pres = B.air = this.high;
      for (let i = 0; i < 1024; i++) this.wave[i] *= 0.9;
    },
  };
  return A;
}

window.audioFft = (b64, sr) => {
  const bin = atob(b64);
  const n = bin.length >> 1; // pares real/imag con signo (Visualizer de Android)
  const db = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let re = bin.charCodeAt(2 * i), im = bin.charCodeAt(2 * i + 1);
    if (re > 127) re -= 256; if (im > 127) im -= 256;
    const m = Math.hypot(re, im);
    db[i] = m < 1 ? -95 : 20 * Math.log10(m / 181);
  }
  db[0] = -95;
  A.nuevoDb(db, sr || 44100);
  if (!window._fftContados) window._fftContados = 0;
  if (++window._fftContados % 15 === 1) console.log('Audio real: paquete ' + window._fftContados + ', sr ' + sr);
};

// Espectro que manda la radio: 512 valores de 0 a 255 = (dB + 100) * 3.2, igual que lo que lee la radio
window.audioMags = (b64, sr) => {
  const bin = atob(b64), n = bin.length;
  const db = new Float32Array(n);
  for (let i = 0; i < n; i++) db[i] = bin.charCodeAt(i) / 3.2 - 100;
  db[0] = -100;
  A.nuevoDb(db, sr || 44100);
  if (!window._fftContados) window._fftContados = 0;
  if (++window._fftContados % 15 === 1) console.log('Audio de la radio: paquete ' + window._fftContados + ', sr ' + sr);
};

let renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false });
renderer.setClearColor(0x0d0b0a, 1);
document.body.appendChild(renderer.domElement);

const A = crearAudio(THREE);
// E4 (15 dic 2026): solo los que eligió Wilo, en este orden
const ELEGIDOS = ['Carretera', 'Planetitas', 'Ballenas de luz', 'Túnel', 'Barro vivo', 'Espiral', 'Reacción', 'Remolino', 'Julia', 'Ciudad'];
const todos = [...buildCarretera(estado), ...buildVisualizers(), ...buildVisualizers2()];
const vizList = ELEGIDOS.map(n => todos.find(v => v.name === n)).filter(Boolean);
let index = 0;
let current = null;

// E5 (15 dic 2026): los mismos ajustes que en la radio (los manda el launcher con vizAjustes)
// auto: segundos entre cambios (0 apagado, -1 tiempos al azar); random: orden aleatorio; quality: calidad.
const CALIDAD = { auto: 1, alta: 1, media: 0.85, baja: 0.7, ahorro: 0.55 };
const ajustes = { auto: 0, random: 0, quality: 'auto' };
let siguienteCambio = Infinity;
const programarCambio = () => {
  const s = ajustes.auto === -1 ? [60, 180, 300, 900][Math.floor(Math.random() * 4)] : ajustes.auto;
  siguienteCambio = s > 0 ? performance.now() + s * 1000 : Infinity;
};
const cambiarSolo = () => {
  if (ajustes.random && vizList.length > 1) {
    let j = index; while (j === index) j = Math.floor(Math.random() * vizList.length);
    crearVisualizador(j);
  } else crearVisualizador(index + 1);
};
window.vizAjustes = (auto, random, quality) => {
  const cambio = auto !== ajustes.auto, calidad = quality !== ajustes.quality;
  ajustes.auto = auto | 0; ajustes.random = random ? 1 : 0; ajustes.quality = CALIDAD[quality] ? quality : 'auto';
  if (cambio) programarCambio();
  if (calidad) ajustarTamano();
};

function ajustarTamano() {
  const w = window.innerWidth, h = window.innerHeight;
  const pr = Math.min(window.devicePixelRatio || 1, (current && current.maxDpr) || 1) * (CALIDAD[ajustes.quality] || 1);
  renderer.setPixelRatio(pr);
  renderer.setSize(w, h, true);
  if (current && current.inst.resize) current.inst.resize(w, h, pr);
}

function crearVisualizador(i) {
  if (current) {
    try { current.inst.dispose(); } catch (e) { console.warn('dispose fallo', e); }
  }
  index = (i + vizList.length) % vizList.length;
  const def = vizList[index];
  try {
    renderer.toneMapping = THREE.NoToneMapping; renderer.toneMappingExposure = 1;
    renderer.setClearColor(0x0d0b0a, 1); A.input.yaw = A.input.pitch = A.input.vyaw = A.input.vpitch = 0;
    current = { maxDpr: def.maxDpr || 1, inst: def.create({ THREE, renderer, A, mobile: true }) };
  } catch (e) {
    console.error('Visualizador fallo: ' + def.name, e);
    current = null;
  }
  hud.style.display = def.velocimetro ? 'block' : 'none';
  pintarHud();
  ajustarTamano();
  programarCambio();
  console.log('Visualizador: ' + def.name + ' (' + (index + 1) + '/' + vizList.length + ')');
}

window.vizSiguiente = () => crearVisualizador(index + 1);
window.vizAnterior = () => crearVisualizador(index - 1);
window.vizIr = (i) => crearVisualizador(i);
window.vizNombres = () => JSON.stringify(vizList.map(v => v.name));

const inicial = vizList.findIndex(v => v.name === 'Carretera');
crearVisualizador(inicial >= 0 ? inicial : 0);
window.addEventListener('resize', ajustarTamano);

let animando = true;
// Interaccion (solo en pantalla completa, como en la app de la radio): arrastrar gira, el dedo mueve las particulas
window.vizInteractivo = false;
window.vizSetInteractivo = (v) => { window.vizInteractivo = !!v; if (!v) { const I = A.input; I.active = false; } };
(function () {
  let pid = null, lx = 0, ly = 0;
  const I = () => A.input;
  window.addEventListener('pointerdown', (e) => {
    if (!window.vizInteractivo || pid !== null) return;
    pid = e.pointerId; lx = e.clientX; ly = e.clientY;
    const i = I(); i.active = true; i.idle = 0;
    i.x = e.clientX / window.innerWidth * 2 - 1; i.y = -(e.clientY / window.innerHeight * 2 - 1);
  });
  window.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pid) return;
    const W = window.innerWidth, H = window.innerHeight, i = I();
    const dx = e.clientX - lx, dy = e.clientY - ly; lx = e.clientX; ly = e.clientY;
    i.x = e.clientX / W * 2 - 1; i.y = -(e.clientY / H * 2 - 1);
    const k = 4 / Math.max(W, 1), kp = 2.2 / Math.max(H, 1);
    i.yaw += dx * k; i.pitch = Math.max(-1.1, Math.min(1.1, i.pitch + dy * kp));
    i.vyaw = dx * k * 60; i.vpitch = dy * kp * 60;
  });
  const fin = (e) => { if (e.pointerId !== pid) return; pid = null; const i = I(); i.active = false; i.idle = 0; };
  window.addEventListener('pointerup', fin);
  window.addEventListener('pointercancel', fin);
})();
function inerciaInput(dt) {
  const i = A.input;
  i.idle = (i.idle || 0) + dt;
  i.vyaw = i.vyaw || 0; i.vpitch = i.vpitch || 0;
  i.yaw += i.vyaw * dt; i.pitch = Math.max(-1.1, Math.min(1.1, i.pitch + i.vpitch * dt * 0.3));
  i.vyaw *= Math.exp(-dt * 2.5); i.vpitch *= Math.exp(-dt * 4);
  if (i.idle > 6) {
    i.yaw = Math.atan2(Math.sin(i.yaw), Math.cos(i.yaw));
    const k = Math.exp(-dt * 0.7); i.yaw *= k; i.pitch *= k;
  } else if (!i.active) { i.vyaw *= Math.exp(-dt * 10); }
}
let ultimoT = performance.now();
function cuadro() {
  if (!animando) return;
  const ahora = performance.now();
  if (ahora > siguienteCambio) cambiarSolo();
  const fps = ajustes.quality === 'ahorro' ? 30 : (vizList[index] && vizList[index].fps);
  if (fps && ahora - ultimoT < 1000 / fps - 4) { requestAnimationFrame(cuadro); return; }
  const dt = Math.min(0.1, (ahora - ultimoT) / 1000);
  ultimoT = ahora;
  inerciaInput(dt);
  A.actualizar(dt, ahora / 1000);
  if (current) current.inst.update(dt, ahora / 1000);
  requestAnimationFrame(cuadro);
}
requestAnimationFrame(cuadro);

// El GPU del coche a veces pierde el contexto WebGL (poca memoria, cambios
// de foco de la ventana). Sin esto el visualizador se queda congelado para
// siempre en vez de recuperarse.
renderer.domElement.addEventListener('webglcontextlost', (e) => {
  console.warn('Contexto WebGL perdido, se recarga la pagina');
  animando = false;
  e.preventDefault();
  setTimeout(() => location.reload(), 300);
}, false);

document.addEventListener('visibilitychange', () => {
  animando = document.visibilityState === 'visible';
  if (animando) {
    ultimoT = performance.now();
    requestAnimationFrame(cuadro);
  }
});
