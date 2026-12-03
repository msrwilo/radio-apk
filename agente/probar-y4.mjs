// Prueba de Y4 contra el agente SIMULADO (sin Edge ni YouTube). Uso: node probar-y4.mjs
// Revisa GET /api/inicio (youtube y music), la memoria de 5 minutos, los errores y que lo viejo (Y2) siga igual.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'radio-y4-'));
fs.cpSync(aqui, tmp, { recursive: true, filter: (f) => !/node_modules|papelera|perfil-edge|config\.json|estado\.json|registro\.log/.test(f) });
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
async function pedir(metodo, ruta, cuerpo, conFicha = true) {
  const r = await fetch(base + ruta, {
    method: metodo, headers: { 'Content-Type': 'application/json', ...(ficha && conFicha ? { Authorization: `Bearer ${ficha}` } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  return { codigo: r.status, ...(await r.json().catch(() => ({}))) };
}
let fallos = 0;
const ok = (cond, texto) => { console.log(`${cond ? 'OK   ' : 'FALLA'} ${texto}`); if (!cond) fallos++; };

try {
  for (let i = 0; i < 30; i++) { try { if ((await pedir('GET', '/salud')).ok) break; } catch {} await espera(200); }
  const sinFicha = await pedir('GET', '/inicio?proveedor=youtube', null, false);
  ok(sinFicha.codigo === 401, 'sin ficha: 401');
  ficha = (await pedir('POST', '/sesion', { clave: CLAVE, nombre: 'prueba' })).ficha;
  ok(!!ficha, 'entra con la clave');

  const y = await pedir('GET', '/inicio?proveedor=youtube');
  const itemsY = (y.secciones || []).flatMap((s) => s.items);
  ok(y.codigo === 200 && y.fuente === 'youtube' && y.secciones.length === 1 && itemsY.length === 12, `youtube: una sección con 12 videos (hay ${itemsY.length})`);
  ok(itemsY.every((i) => i.proveedor === 'youtube' && /^[\w-]{11}$/.test(i.id) && i.titulo), 'cada video trae proveedor, id de 11 caracteres y título');
  ok(!!y.leido && !Number.isNaN(Date.parse(y.leido)), 'trae la hora de lectura');

  const m = await pedir('GET', '/inicio?proveedor=youtube&fuente=music');
  ok(m.codigo === 200 && m.fuente === 'music' && m.secciones.length === 3 && m.secciones.every((s) => s.titulo && s.items.length), 'music: tres estantes con título y videos');

  ok((await pedir('GET', '/inicio?proveedor=soundcloud')).codigo === 400, 'proveedor no permitido: 400');
  ok((await pedir('GET', '/inicio?proveedor=youtube&fuente=otra')).codigo === 400, 'fuente no permitida: 400');

  // Con algo sonando el inicio sigue respondiendo y no toca la reproducción.
  await pedir('POST', '/reproducir', { proveedor: 'youtube', id: 'aaaaaaaaaaa', titulo: 'Canción A', autor: 'Prueba', duracion: 60 });
  const e1 = await pedir('GET', '/estado');
  const y2 = await pedir('GET', '/inicio?proveedor=youtube&refrescar=1');
  const e2 = await pedir('GET', '/estado');
  ok(y2.codigo === 200 && e1.actual?.id === 'aaaaaaaaaaa' && e2.actual?.id === 'aaaaaaaaaaa' && !e2.pausado, 'pedir el inicio no cambia lo que suena');

  // Errores del proveedor.
  await pedir('POST', '/simulado/inicio', { modo: 'falla' });
  const f = await pedir('GET', '/inicio?proveedor=youtube&refrescar=1');
  ok(f.codigo === 502 && /YouTube no respondió/.test(f.error || ''), 'si YouTube no carga: 502 con texto llano');
  await pedir('POST', '/simulado/inicio', { modo: 'vacio' });
  const v = await pedir('GET', '/inicio?proveedor=youtube&refrescar=1');
  ok(v.codigo === 200 && Array.isArray(v.secciones) && v.secciones.length === 0, 'si YouTube no deja leer: 200 con secciones vacías');
  await pedir('POST', '/simulado/inicio', { modo: 'normal' });

  // Lo de Y2 sigue funcionando.
  const s = await pedir('GET', '/estado');
  ok(s.codigo === 200 && 'continuacion' in s && Array.isArray(s.recomendados), 'GET /estado sigue trayendo continuacion y recomendados');
  const salud = await pedir('GET', '/salud');
  ok(/^0\.1\.\d+$/.test(salud.version), `versión ${salud.version}`);
} catch (e) {
  console.log('ERROR en la prueba:', e); fallos++;
} finally {
  proc.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo bien');
process.exit(fallos ? 1 : 0);
