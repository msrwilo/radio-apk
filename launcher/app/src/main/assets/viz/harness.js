// Arnés mínimo para correr uno de los visualizadores de la radio de la
// Fortaleza dentro del launcher, en modo "ambiente" (sin audio real todavía,
// nada más de adorno, con una señal fingida que se mueve sola).
import * as THREE from './vendor/three.module.min.js';
import { buildVisualizers2 } from './visualizers2.js';

function crearAudioFalso(THREE) {
  const datos = new Uint8Array(256);
  for (let i = 0; i < datos.length; i++) datos[i] = 40 + Math.floor(Math.random() * 60);
  const tex = new THREE.DataTexture(datos, 256, 1, THREE.RedFormat, THREE.UnsignedByteType);
  tex.needsUpdate = true;
  return {
    tex,
    input: { yaw: 0, pitch: 0, x: 0, y: 0, strength: 0 },
    flow: 0, bass: 0, mid: 0, high: 0, level: 0, beat: 0,
    _t0: performance.now(),
    actualizar() {
      const t = (performance.now() - this._t0) / 1000;
      this.flow = t * 0.15;
      this.bass = 0.35 + 0.25 * Math.sin(t * 0.6);
      this.mid = 0.4 + 0.2 * Math.sin(t * 0.9 + 1.0);
      this.high = 0.3 + 0.2 * Math.sin(t * 1.3 + 2.0);
      this.level = 0.4 + 0.1 * Math.sin(t * 0.4);
      this.beat = Math.max(0, Math.sin(t * 0.5)) > 0.97 ? 1 : this.beat * 0.9;
    }
  };
}

const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false });
renderer.setClearColor(0x0d0b0a, 1);
document.body.appendChild(renderer.domElement);

const A = crearAudioFalso(THREE);
const lista = buildVisualizers2();
const elegido = lista.find(v => v.name === 'Espiral') || lista[0];
const viz = elegido.create({ THREE, renderer, A, mobile: true });

function ajustarTamano() {
  const w = window.innerWidth, h = window.innerHeight;
  const pr = Math.min(window.devicePixelRatio || 1, elegido.maxDpr || 1);
  renderer.setPixelRatio(pr);
  renderer.setSize(w, h, true);
  if (viz.resize) viz.resize(w, h, pr);
}
ajustarTamano();
window.addEventListener('resize', ajustarTamano);

let ultimoT = performance.now();
function cuadro() {
  const ahora = performance.now();
  const dt = Math.min(0.1, (ahora - ultimoT) / 1000);
  ultimoT = ahora;
  A.actualizar();
  viz.update(dt, ahora / 1000);
  requestAnimationFrame(cuadro);
}
requestAnimationFrame(cuadro);
