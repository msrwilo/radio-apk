// Prueba de Y9 (listas de reproducción en la búsqueda, agente 0.1.14) contra el agente SIMULADO (sin Edge ni YouTube).
// Uso: node probar-y9.mjs. Revisa que la búsqueda traiga `listas` con su posición, GET /listas/youtube/:id,
// reproducir con origen «youtube» (ahora / final / aleatorio / desde), «Reproducir desde aquí» en las tres clases de
// listas, que no se puedan editar y que lo anterior siga igual.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'radio-y9-'));
fs.cpSync(aqui, tmp, { recursive: true, filter: (f) => !/node_modules|papelera|perfil-edge|config\.json|estado\.json|registro\.log|listas.*\.json/.test(f) });
const sal = crypto.randomBytes(16).toString('hex');
const CLAVE = 'clave-de-prueba';
const PUERTO = 8799;
fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({
  puerto: PUERTO, claveHash: crypto.scryptSync(CLAVE, Buffer.from(sal, 'hex'), 32).toString('hex'), sal, fichas: [],
}));
const proc = spawn(process.execPath, ['agente.js', '--simulado'], { cwd: tmp, stdio: 'ignore' });
const base = `http://127.0.0.1:${PUERTO}/api`;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
let ficha = '';
async function pedir(metodo, ruta, cuerpo) {
  const r = await fetch(base + ruta, {
    method: metodo, headers: { 'Content-Type': 'application/json', ...(ficha ? { Authorization: `Bearer ${ficha}` } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  return { codigo: r.status, ...(await r.json().catch(() => ({}))) };
}
let fallos = 0;
const ok = (cond, texto) => { console.log(`${cond ? 'OK   ' : 'FALLA'} ${texto}`); if (!cond) fallos++; };
const lecturas = async () => (await pedir('POST', '/simulado/listas', {})).lecturas;

try {
  for (let i = 0; i < 30; i++) { try { if ((await pedir('GET', '/salud')).ok) break; } catch {} await espera(200); }
  ficha = (await pedir('POST', '/sesion', { clave: CLAVE, nombre: 'prueba' })).ficha;
  ok(/^0\.1\.(1[4-9]|[2-9]\d)$/.test((await pedir('GET', '/salud')).version), 'versión 0.1.14 o posterior');

  // Búsqueda con listas.
  const b = await pedir('GET', '/buscar?proveedor=youtube&q=jazz');
  ok(b.codigo === 200 && b.resultados.length === 3 && b.resultados.every((x) => /^[\w-]{11}$/.test(x.id)), 'la búsqueda sigue trayendo los videos en «resultados»');
  ok(Array.isArray(b.listas) && b.listas.length === 2, 'y además dos listas en «listas»');
  ok(b.listas.every((l) => l.id && l.nombre && 'autor' in l && 'total' in l && 'miniatura' in l && Number.isInteger(l.antesDe)), 'cada lista con id, nombre, autor, total, miniatura y antesDe');
  ok(b.listas[0].antesDe === 2 && b.listas[1].antesDe === 3, 'antesDe nunca pasa del número de videos (2 y 3)');
  const sl = await pedir('GET', '/buscar?proveedor=youtube&q=sinlistas');
  ok(sl.codigo === 200 && sl.resultados.length === 3 && sl.listas.length === 0, 'sin listas: «listas» vacío');
  ok((await pedir('GET', '/buscar?proveedor=youtube&q=falla')).codigo === 502, 'búsqueda con YouTube caído: 502');

  // Abrir una lista de la búsqueda.
  const l = await pedir('GET', '/listas/youtube/PLsimbus01');
  ok(l.codigo === 200 && l.id === 'PLsimbus01' && l.nombre === 'Lista buscada' && l.autor === 'Canal de listas' && l.items.length === 7, 'GET /listas/youtube/:id trae nombre, canal y 7 canciones');
  ok(l.items.every((x) => x.proveedor === 'youtube' && !('uid' in x)), 'canciones sin uid (no editables)');
  const n1 = await lecturas();
  await pedir('GET', '/listas/youtube/PLsimbus01');
  ok((await lecturas()) === n1, 'la segunda vez sale de la memoria');
  await pedir('GET', '/listas/youtube/PLsimbus01?refrescar=1');
  ok((await lecturas()) === n1 + 1, '«refrescar=1» vuelve a leer');
  ok((await pedir('GET', '/listas/youtube/' + encodeURIComponent('mal id!'))).codigo === 400, 'identificador no válido: 400');
  for (const accion of ['renombrar', 'agregar', 'quitar', 'mover', 'borrar']) {
    ok((await pedir('POST', `/listas/youtube/PLsimbus01/${accion}`, { nombre: 'x' })).codigo === 404, `«${accion}» sobre una lista de YouTube: 404`);
  }

  // Reproducir.
  const e1 = await pedir('POST', '/listas/reproducir', { origen: 'youtube', id: 'PLsimbus01', modo: 'ahora', aleatorio: false });
  ok(e1.codigo === 200 && e1.actual?.titulo === 'Lista buscada · canción 1' && e1.cola.length === 7, '«Reproducir» toca la primera y deja el resto');
  ok(e1.actual?.lista?.origen === 'youtube' && e1.actual.lista.id === 'PLsimbus01' && e1.actual.lista.nombre === 'Lista buscada', 'marca lista: { origen: youtube, id, nombre }');
  const e2 = await pedir('POST', '/listas/reproducir', { origen: 'youtube', id: 'OLAKsim02', modo: 'final', aleatorio: false });
  ok(e2.codigo === 200 && e2.cola.length === 11 && e2.actual?.titulo === 'Lista buscada · canción 1', '«Al final de la cola» agrega 4 sin tocar lo que suena');
  const e3 = await pedir('POST', '/listas/reproducir', { origen: 'youtube', id: 'PLsimbus01', modo: 'ahora', aleatorio: true });
  ok(e3.codigo === 200 && e3.cola.length === 7 && new Set(e3.cola.map((x) => x.titulo)).size === 7 && e3.cola.every((x) => x.lista?.id === 'PLsimbus01'), '«Aleatorio» reemplaza lo pendiente con las 7');

  // Reproducir desde aquí, en las tres clases.
  const d1 = await pedir('POST', '/listas/reproducir', { origen: 'youtube', id: 'PLsimbus01', modo: 'ahora', desde: 4 });
  ok(d1.codigo === 200 && d1.actual?.titulo === 'Lista buscada · canción 5' && d1.cola.length === 3 && d1.cola[2].titulo === 'Lista buscada · canción 7', 'desde la 5.ª (YouTube): suena la 5 y siguen la 6 y la 7');
  const d2 = await pedir('POST', '/listas/reproducir', { origen: 'cuenta', id: 'PLsim00001', modo: 'ahora', desde: 10 });
  ok(d2.codigo === 200 && d2.actual?.titulo === 'Para trabajar en el taller · canción 11' && d2.cola.length === 2, 'desde la 11.ª (cuenta): suena la 11 y sigue la 12');
  const propia = await pedir('POST', '/listas/propia', { nombre: 'Prueba Y9', items: [1, 2, 3].map((n) => ({ proveedor: 'youtube', id: `prop${String(n).padStart(7, '0')}`, titulo: `Propia ${n}`, autor: 'x', duracion: 20 })) });
  const d3 = await pedir('POST', '/listas/reproducir', { origen: 'propia', id: propia.id, modo: 'ahora', desde: 1 });
  ok(d3.codigo === 200 && d3.actual?.titulo === 'Propia 2' && d3.cola.length === 2, 'desde la 2.ª (propia): suena la 2 y sigue la 3');
  ok((await pedir('POST', '/listas/reproducir', { origen: 'youtube', id: 'PLsimbus01', modo: 'ahora', desde: 7 })).codigo === 400, 'desde fuera de la lista: 400');
  ok((await pedir('POST', '/listas/reproducir', { origen: 'youtube', id: 'PLsimbus01', modo: 'ahora', desde: 1.5 })).codigo === 400, 'desde no entero: 400');
  ok((await pedir('POST', '/listas/reproducir', { origen: 'youtube', id: 'PLsimbus01', modo: 'ahora', desde: 2, aleatorio: true })).codigo === 400, 'desde con aleatorio: 400');
  ok((await pedir('POST', '/listas/reproducir', { origen: 'otra', id: 'PLsimbus01', modo: 'ahora' })).codigo === 400, 'origen desconocido: 400');

  // Copiar a mis listas (la app usa POST /listas/propia con las canciones).
  const copia = await pedir('POST', '/listas/propia', { nombre: l.nombre, items: l.items });
  ok(copia.codigo === 200 && copia.items.length === 7 && copia.items.every((x) => x.uid), 'copiar a mis listas: 7 canciones, ahora con uid (editable)');

  // Errores de YouTube.
  await pedir('POST', '/simulado/listas', { modo: 'falla', olvidar: true });
  ok((await pedir('GET', '/listas/youtube/PLsimbus01')).codigo === 502, 'lista con YouTube caído: 502');
  await pedir('POST', '/simulado/listas', { modo: 'vacio' });
  const v = await pedir('GET', '/listas/youtube/PLsimbus01');
  ok(v.codigo === 200 && v.items.length === 0, 'si YouTube no muestra las canciones: 200 con items vacío');
  ok((await pedir('POST', '/listas/reproducir', { origen: 'youtube', id: 'PLsimbus01', modo: 'ahora' })).codigo === 400, 'reproducirla vacía: 400');
  await pedir('POST', '/simulado/listas', { modo: 'normal', olvidar: true });

  // Lo anterior sigue igual.
  ok((await pedir('GET', '/listas/cuenta')).cuenta.length === 4, 'las listas de la cuenta siguen');
  ok((await pedir('GET', '/inicio?proveedor=youtube')).codigo === 200, 'GET /inicio sigue funcionando');
} catch (e) {
  console.log('ERROR en la prueba:', e); fallos++;
} finally {
  proc.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo bien');
process.exit(fallos ? 1 : 0);
