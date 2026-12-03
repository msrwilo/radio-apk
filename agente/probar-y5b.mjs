// Prueba de Y5b (listas de la cuenta de YouTube, agente 0.1.10) contra el agente SIMULADO (sin Edge ni YouTube).
// Uso: node probar-y5b.mjs. Revisa GET /listas/cuenta y /listas/cuenta/:id, la memoria de 10 minutos y `refrescar=1`,
// fallo (502) y vacío (cuenta: []), reproducir con origen «cuenta» (ahora / final / aleatorio), «Copiar a mis listas»
// con 500 canciones, que las listas de la cuenta no se puedan editar y que las propias sigan igual.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'radio-y5b-'));
fs.cpSync(aqui, tmp, { recursive: true, filter: (f) => !/node_modules|papelera|perfil-edge|config\.json|estado\.json|registro\.log|listas.*\.json/.test(f) });
const sal = crypto.randomBytes(16).toString('hex');
const CLAVE = 'clave-de-prueba';
const PUERTO = 8798;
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
  ok((await pedir('GET', '/listas/cuenta')).codigo === 401, 'sin ficha: 401');
  ficha = (await pedir('POST', '/sesion', { clave: CLAVE, nombre: 'prueba' })).ficha;
  ok(/^0\.1\.(1\d|[2-9]\d)$/.test((await pedir('GET', '/salud')).version), 'versión 0.1.10 o posterior');

  // Vista principal: las listas de la cuenta.
  const c = await pedir('GET', '/listas/cuenta');
  ok(c.codigo === 200 && Array.isArray(c.cuenta) && c.cuenta.length === 4 && c.leido, 'GET /listas/cuenta trae 4 listas y la hora de lectura');
  ok(c.cuenta.every((l) => l.id && l.nombre && 'total' in l && 'miniatura' in l && !('items' in l)), 'cada lista con id, nombre, total y miniatura (sin canciones)');
  ok(c.cuenta.some((l) => l.id === 'LL') && c.cuenta.some((l) => l.id === 'WL'), 'incluye «Me gusta» (LL) y «Ver más tarde» (WL) cuando YouTube las da');
  const n1 = await lecturas();
  await pedir('GET', '/listas/cuenta');
  ok((await lecturas()) === n1, 'la segunda vez sale de la memoria (no vuelve a leer YouTube)');
  await pedir('GET', '/listas/cuenta?refrescar=1');
  ok((await lecturas()) === n1 + 1, '«refrescar=1» vuelve a leer');

  // Una lista.
  const l = await pedir('GET', '/listas/cuenta/PLsim00001');
  ok(l.codigo === 200 && l.id === 'PLsim00001' && l.nombre === 'Para trabajar en el taller' && l.items.length === 12, 'GET /listas/cuenta/:id trae nombre y 12 canciones');
  ok(l.items.every((x) => x.proveedor === 'youtube' && /^[\w-]{11}$/.test(x.id) && x.titulo && !('uid' in x)), 'canciones con la forma de la cola, sin uid (no son editables)');
  const n2 = await lecturas();
  await pedir('GET', '/listas/cuenta/PLsim00001');
  ok((await lecturas()) === n2, 'la lista también sale de la memoria');
  const g = await pedir('GET', '/listas/cuenta/PLsimgrande');
  ok(g.items.length === 500, 'una lista de 600 en YouTube se lee hasta 500 (el tope)');
  ok((await pedir('GET', '/listas/cuenta/' + encodeURIComponent('mal id!'))).codigo === 400, 'identificador no válido: 400');
  const nx = await pedir('GET', '/listas/cuenta/PLnoexiste');
  ok(nx.codigo === 200 && nx.items.length === 0, 'una lista que YouTube no muestra: 200 con items vacío');

  // No se editan desde el agente.
  for (const accion of ['renombrar', 'agregar', 'quitar', 'mover', 'borrar']) {
    const r = await pedir('POST', `/listas/cuenta/PLsim00001/${accion}`, { nombre: 'x' });
    ok(r.codigo === 404, `«${accion}» sobre una lista de la cuenta: 404 (no se modifican)`);
  }
  ok((await pedir('POST', '/listas/propia/PLsim00001/borrar')).codigo === 404, 'tampoco por la ruta de las propias');

  // Reproducir una lista de la cuenta.
  const e1 = await pedir('POST', '/listas/reproducir', { origen: 'cuenta', id: 'WL', modo: 'ahora', aleatorio: false });
  ok(e1.codigo === 200 && e1.actual?.titulo === 'Ver más tarde · canción 1', '«Reproducir» toca la primera');
  ok(e1.actual?.lista?.origen === 'cuenta' && e1.actual.lista.id === 'WL' && e1.actual.lista.nombre === 'Ver más tarde', 'lo que entra a la cola lleva lista: { origen: cuenta, id, nombre }');
  ok(e1.cola.length === 3 && new Set(e1.cola.map((x) => x.uid)).size === 3, 'el resto queda como pendiente, cada una con uid nuevo');
  const e2 = await pedir('POST', '/listas/reproducir', { origen: 'cuenta', id: 'PLsim00001', modo: 'final', aleatorio: false });
  ok(e2.codigo === 200 && e2.cola.length === 15 && e2.actual?.titulo === 'Ver más tarde · canción 1', '«Al final de la cola» agrega 12 sin tocar lo que suena');
  const e3 = await pedir('POST', '/listas/reproducir', { origen: 'cuenta', id: 'PLsim00001', modo: 'ahora', aleatorio: true });
  ok(e3.codigo === 200 && e3.cola.length === 12 && e3.cola.every((x) => x.lista?.id === 'PLsim00001'), '«Reproducir» reemplaza lo pendiente (aleatorio: 12 de la lista)');
  ok(e3.cola.map((x) => x.titulo).join() !== l.items.map((x) => x.titulo).join(), 'aleatorio cambia el orden');
  const nr = await pedir('POST', '/listas/reproducir', { origen: 'cuenta', id: 'PLnoexiste', modo: 'ahora' });
  ok(nr.codigo === 400 && /YouTube no mostró/.test(nr.error), 'reproducir una lista sin canciones leídas: 400 en texto llano');
  ok((await pedir('POST', '/cola/vaciar')).codigo === 200, 'vaciar la cola');

  // «Copiar a mis listas»: la app manda las canciones a POST /listas/propia (500 canciones caben en el cuerpo).
  const cp = await pedir('POST', '/listas/propia', { nombre: g.nombre, items: g.items });
  ok(cp.codigo === 200 && cp.nombre === 'Todo lo que escucho' && cp.items.length === 500 && cp.items.every((x) => x.uid), 'copiar una lista de 500 crea una propia igual, con uid');
  const res = (await pedir('GET', '/listas')).propias;
  ok(res.length === 1 && res[0].total === 500, 'aparece en «Mis listas»');
  ok((await pedir('POST', `/listas/propia/${cp.id}/quitar`, { uid: cp.items[0].uid })).items.length === 499, 'la copia sí se puede editar');
  ok((await pedir('GET', '/listas/cuenta/PLsimgrande')).items.length === 500, 'la de la cuenta no cambia');

  // Fallos.
  await pedir('POST', '/simulado/listas', { modo: 'falla', olvidar: true });
  const f = await pedir('GET', '/listas/cuenta');
  ok(f.codigo === 502 && f.error === 'YouTube no respondió. Intenta otra vez', 'si YouTube no carga: 502 en texto llano');
  ok((await pedir('GET', '/listas/cuenta/PLsim00001')).codigo === 502, 'una lista con YouTube caído: 502');
  ok((await pedir('POST', '/listas/reproducir', { origen: 'cuenta', id: 'PLsim00001', modo: 'ahora' })).codigo === 502, 'reproducir con YouTube caído: 502');
  await pedir('POST', '/simulado/listas', { modo: 'vacio' });
  const v = await pedir('GET', '/listas/cuenta');
  ok(v.codigo === 200 && v.cuenta.length === 0, 'si YouTube no deja leer: 200 con cuenta vacía');
  const nv = await lecturas();
  await pedir('GET', '/listas/cuenta');
  ok((await lecturas()) === nv + 1, 'una lectura vacía no se guarda en memoria');
  await pedir('POST', '/simulado/listas', { modo: 'normal' });
  ok((await pedir('GET', '/listas/cuenta')).cuenta.length === 4, 'al volver YouTube, se leen otra vez');

  // Lo anterior sigue igual.
  ok((await pedir('GET', '/inicio?proveedor=youtube')).codigo === 200, 'GET /inicio sigue funcionando');
  ok((await pedir('GET', '/estado')).codigo === 200, 'GET /estado sigue funcionando');
} catch (e) {
  console.log('ERROR en la prueba:', e); fallos++;
} finally {
  proc.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo bien');
process.exit(fallos ? 1 : 0);
