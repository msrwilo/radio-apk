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
  hud.style.color = estado.oscuro ? '#e8dcc8' : '#2b211b';
  document.getElementById('hudU').style.color = estado.oscuro ? '#a8916f' : '#8a6c50';
};
window.vizEstado = (kmh, oscuro, giro, volante, rpm) => { estado.kmh = Math.max(0, kmh || 0); estado.oscuro = !!oscuro; estado.giro = +giro || 0; estado.volante = (volante === null || volante === undefined) ? null : +volante; estado.rpm = +rpm || 0; pintarHud(); };

// ---- Audio (E0, 15 dic 2026) ----
// El launcher manda desde Android el espectro de lo que suene (Visualizer nativo, sesion 0) con
// window.audioFft(base64, sampleRate). Aqui se convierte en los mismos campos que usa la radio
// (spec, bass, mid, high, level, beat, kick, snare, hat, energy, build, drop, band...). Si no llega
// audio (silencio o sin permiso) se mueve con una senal suave para que no se vea muerto.
const ease = (dt, tau) => 1 - Math.exp(-dt / tau);
const BANDAS = { sub: [20, 60], kick: [60, 120], body: [120, 400], mids: [400, 2000], pres: [2000, 6000], air: [6000, 16000] };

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
    _prev: { kick: 0, mids: 0, air: 0 }, _ultKick: -9, _ultDrop: -9, _rapido: 0, _lento: 0,
    _t0: performance.now(),
    nuevoFft(mags, sr) { this._mags = mags; this._sr = sr; this._ultimoFft = performance.now(); },
    _prom(f0, f1) {
      const m = this._mags, hz = this._sr / 2 / m.length;
      const a = Math.max(0, Math.floor(f0 / hz)), b = Math.max(a + 1, Math.min(m.length, Math.ceil(f1 / hz)));
      let s = 0; for (let i = a; i < b; i++) s += m[i];
      return s / (b - a);
    },
    actualizar(dt, t) {
      const real = this._mags && (performance.now() - this._ultimoFft) < 600;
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
      const m = this._mags;
      let max = 0; for (let i = 0; i < m.length; i++) if (m[i] > max) max = m[i];
      this._pico = Math.max(max, this._pico * Math.exp(-dt * 0.35), 1e-3);
      this.silent = max < 0.004;
      for (let k = 0; k < N; k++) {
        const f0 = 30 * Math.pow(16000 / 30, k / N), f1 = 30 * Math.pow(16000 / 30, (k + 1) / N);
        const v = Math.max(0, Math.min(1, Math.pow(this._prom(f0, f1) / (this._pico * 0.7), 0.7)));
        const s0 = this.spec[k];
        this.spec[k] = s0 + (v - s0) * ease(dt, v > s0 ? 0.03 : 0.14);
      }
      const B = this.band;
      for (const k in BANDAS) {
        const v = this._prom(BANDAS[k][0], BANDAS[k][1]);
        this._picoBanda[k] = Math.max(v, this._picoBanda[k] * Math.exp(-dt * 0.3), 1e-3);
        B[k] = Math.max(0, Math.min(1, v / this._picoBanda[k]));
      }
      this.bass = Math.min(1, B.kick * 0.7 + B.sub * 0.45);
      this.mid = (B.body + B.mids) * 0.5;
      this.high = (B.pres + B.air) * 0.5;
      let tot = 0; for (let k = 0; k < N; k++) tot += this.spec[k];
      const nivel = tot / N;
      this.level += (nivel - this.level) * ease(dt, 0.15);
      // golpes: subida brusca de la banda baja (bombo), media (caja) y alta (hi-hat)
      const P = this._prev;
      const kHit = B.kick > P.kick * 1.3 + 0.12 && t - this._ultKick > 0.18;
      const sHit = B.mids > P.mids * 1.35 + 0.15;
      const hHit = B.air > P.air * 1.4 + 0.15;
      P.kick += (B.kick - P.kick) * ease(dt, 0.12); P.mids += (B.mids - P.mids) * ease(dt, 0.12); P.air += (B.air - P.air) * ease(dt, 0.12);
      if (kHit) { this.beat = 1; this.kick = 1; this._ultKick = t; }
      else { this.beat *= Math.exp(-dt * 5); this.kick *= Math.exp(-dt * 6); }
      if (sHit) this.snare = 1; else this.snare *= Math.exp(-dt * 6);
      if (hHit) this.hat = 1; else this.hat *= Math.exp(-dt * 8);
      this._rapido += (this.level - this._rapido) * ease(dt, 0.6);
      this._lento += (this.level - this._lento) * ease(dt, 8);
      const tendencia = this._rapido - this._lento;
      this.energy += (Math.max(0, Math.min(1, (tendencia + 0.15) / 0.3)) - this.energy) * ease(dt, 0.4);
      this.build += (Math.max(0, Math.min(1, tendencia / 0.1)) - this.build) * ease(dt, 1.5);
      if (tendencia > 0.12 && t - this._ultDrop > 8) { this.drop = 1; this._ultDrop = t; } else this.drop *= Math.exp(-dt * 1.5);
      for (let i = 0; i < 1024; i++) this.wave[i] *= 0.9;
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
  const n = bin.length >> 1; // pares real/imag con signo
  const mags = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let re = bin.charCodeAt(2 * i), im = bin.charCodeAt(2 * i + 1);
    if (re > 127) re -= 256; if (im > 127) im -= 256;
    mags[i] = Math.hypot(re, im) / 181;
  }
  mags[0] = 0; // el primer par es DC/Nyquist
  A.nuevoFft(mags, sr || 44100);
  if (!window._fftContados) window._fftContados = 0;
  if (++window._fftContados % 15 === 1) console.log('Audio real: paquete ' + window._fftContados + ', pico ' + Math.max(...mags).toFixed(3) + ', sr ' + sr);
};

// Espectro que manda la radio (512 magnitudes de 0 a 255, ya en escala de dB)
window.audioMags = (b64, sr) => {
  const bin = atob(b64), n = bin.length;
  const mags = new Float32Array(n);
  for (let i = 0; i < n; i++) mags[i] = bin.charCodeAt(i) / 255;
  mags[0] = 0;
  A.nuevoFft(mags, sr || 44100);
  if (!window._fftContados) window._fftContados = 0;
  if (++window._fftContados % 15 === 1) console.log('Audio de la radio: paquete ' + window._fftContados + ', pico ' + Math.max(...mags).toFixed(3) + ', sr ' + sr);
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
