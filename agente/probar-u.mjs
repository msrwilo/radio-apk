// Prueba del agente 0.1.16 (etapa U, 3 dic 2026) contra el agente SIMULADO. Uso: node probar-u.mjs
// Revisa las rutas de la bandeja (ficha local), las de actualización y que, al cerrarlo para actualizar mientras suena,
// al volver a arrancar retome la misma canción.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'radio-u-'));
fs.cpSync(aqui, tmp, { recursive: true, filter: (f) => !/node_modules|papelera|perfil-edge|config\.json|estado\.json|registro.*\.log|listas.*\.json|bandeja\.token|actualizacion|reanudar|\.png$/.test(f) });
const sal = crypto.randomBytes(16).toString('hex');
const CLAVE = 'clave-de-prueba';
const PUERTO = 8799;
fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({
  puerto: PUERTO, claveHash: crypto.scryptSync(CLAVE, Buffer.from(sal, 'hex'), 32).toString('hex'), sal, fichas: [],
}));
const base = `http://127.0.0.1:${PUERTO}/api`;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
let ficha = '';
async function pedir(metodo, ruta, cuerpo, extra = {}) {
  const r = await fetch(base + ruta, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(ficha ? { Authorization: `Bearer ${ficha}` } : {}), ...extra },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  return { codigo: r.status, ...(await r.json().catch(() => ({}))) };
}
let fallos = 0;
const ok = (cond, texto) => { console.log(`${cond ? 'OK   ' : 'FALLA'} ${texto}`); if (!cond) fallos++; };
function arrancar() {
  const p = spawn(process.execPath, ['agente.js', '--simulado'], { cwd: tmp, stdio: 'ignore' });
  const fin = new Promise((r) => p.on('exit', r));
  return { p, fin };
}
async function listo() {
  for (let i = 0; i < 40; i++) { try { if ((await pedir('GET', '/salud')).ok) return true; } catch {} await espera(200); }
  return false;
}

let a = arrancar();
try {
  ok(await listo(), 'el agente arranca');
  ok((await pedir('GET', '/salud')).version === '0.1.16', 'versión 0.1.16');
  const token = fs.readFileSync(path.join(tmp, 'bandeja.token'), 'utf8');
  ok(/^[0-9a-f]{48}$/.test(token), 'deja bandeja.token');

  // Rutas locales: sin la ficha de la bandeja no entran, ni siquiera con ficha de dispositivo.
  ficha = (await pedir('POST', '/sesion', { clave: CLAVE, nombre: 'prueba' })).ficha;
  ok((await pedir('GET', '/local/estado')).codigo === 401, 'local/estado sin ficha de bandeja: 401');
  ok((await pedir('GET', '/local/estado', null, { 'X-Bandeja': 'x' + token.slice(1) })).codigo === 401, 'con ficha de bandeja falsa: 401');
  const B = { 'X-Bandeja': token };
  const v1 = await pedir('GET', '/local/estado', null, B);
  ok(v1.codigo === 200 && v1.version === '0.1.16' && v1.conectado === true && v1.actual === null, 'local/estado responde a la bandeja');
  const vv = await pedir('POST', '/local/ventana', { accion: 'ocultar' }, B);
  ok(vv.codigo === 200 && vv.ventana === false, 'local/ventana oculta la ventana');

  // Actualización desde la app.
  ok((await pedir('GET', '/actualizacion')).estado === 'sin-bandeja', 'sin bandeja: estado «sin-bandeja»');
  ok((await pedir('POST', '/actualizacion')).codigo === 409, 'sin bandeja: pedir actualización da 409');
  fs.mkdirSync(path.join(tmp, 'actualizacion'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'actualizacion', 'actualizacion.json'), JSON.stringify({ disponible: '0.1.17', estado: 'lista', revisado: new Date().toISOString() }));
  const ia = await pedir('GET', '/actualizacion');
  ok(ia.actual === '0.1.16' && ia.disponible === '0.1.17' && ia.estado === 'lista', 'informa la versión disponible que dejó la bandeja');
  ok((await pedir('POST', '/actualizacion')).codigo === 202 && fs.existsSync(path.join(tmp, 'actualizacion', 'pedido')), 'pedir actualización deja el pedido');
  ficha = '';
  ok((await pedir('GET', '/actualizacion')).codigo === 401, 'actualizacion sin ficha: 401');
  const fichaGuardada = (await pedir('POST', '/sesion', { clave: CLAVE, nombre: 'prueba2' })).ficha;
  ficha = fichaGuardada;

  // Cerrar para actualizar mientras suena: al volver retoma la misma canción.
  const cancion = { proveedor: 'youtube', id: 'uuu00000001', titulo: 'Para retomar', autor: 'Canal', duracion: 600 };
  const e1 = await pedir('POST', '/reproducir', cancion);
  ok(e1.codigo === 200 && e1.actual?.id === cancion.id && e1.pausado === false, 'suena una canción larga');
  await espera(2500);
  const c = await pedir('POST', '/local/cerrar', { reanudar: true }, B);
  ok(c.codigo === 200, 'local/cerrar responde');
  const salio = await Promise.race([a.fin.then(() => true), espera(5000).then(() => false)]);
  ok(salio, 'el agente se cierra solo');
  ok(fs.existsSync(path.join(tmp, 'reanudar.json')), 'deja reanudar.json');

  a = arrancar();
  ok(await listo(), 'vuelve a arrancar');
  let e2 = null;
  for (let i = 0; i < 30; i++) { e2 = await pedir('GET', '/estado'); if (e2.pausado === false) break; await espera(200); }
  ok(e2.actual?.id === cancion.id && e2.pausado === false, 'retoma la misma canción, sonando');
  ok(!fs.existsSync(path.join(tmp, 'reanudar.json')), 'reanudar.json se usa una sola vez');
  const token2 = fs.readFileSync(path.join(tmp, 'bandeja.token'), 'utf8');
  ok(token2 !== token, 'la ficha de la bandeja cambia en cada arranque');

  // Cerrar sin reanudar: al volver queda en pausa.
  await pedir('POST', '/local/cerrar', { reanudar: false }, { 'X-Bandeja': token2 });
  await Promise.race([a.fin, espera(5000)]);
  ok(!fs.existsSync(path.join(tmp, 'reanudar.json')), 'cerrar sin reanudar no deja reanudar.json');
  a = arrancar();
  await listo();
  await espera(800);
  ok((await pedir('GET', '/estado')).pausado === true, 'sin reanudar, arranca en pausa');
} finally {
  a.p.kill();
  console.log(fallos ? `\n${fallos} FALLA(S)` : '\nTodo bien');
  process.exitCode = fallos ? 1 : 0;
}
