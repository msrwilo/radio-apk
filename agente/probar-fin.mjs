// Prueba del agente 0.1.15 (2 dic 2026) contra el agente SIMULADO (sin Edge ni YouTube). Uso: node probar-fin.mjs
// Revisa que, al terminar un video con la cola propia vacía, el agente toque la continuación que ya había anunciado
// («Después, YouTube pone»); que con cola propia siga mandando la cola; y que sin continuación leída quede en pausa.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'radio-fin-'));
fs.cpSync(aqui, tmp, { recursive: true, filter: (f) => !/node_modules|papelera|perfil-edge|config\.json|estado\.json|registro.*\.log|listas.*\.json|\.png$/.test(f) });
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
const video = (n, titulo, duracion = 4) => ({ proveedor: 'youtube', id: `fin${String(n).padStart(8, '0')}`, titulo, autor: 'Canal de prueba', duracion });
// Espera (hasta `ms`) a que el estado cumpla la condición; devuelve el último estado leído.
async function hasta(cond, ms = 12000) {
  let e = null;
  for (const t0 = Date.now(); Date.now() - t0 < ms;) { e = await pedir('GET', '/estado'); if (cond(e)) return e; await espera(300); }
  return e;
}

try {
  for (let i = 0; i < 30; i++) { try { if ((await pedir('GET', '/salud')).ok) break; } catch {} await espera(200); }
  ficha = (await pedir('POST', '/sesion', { clave: CLAVE, nombre: 'prueba' })).ficha;
  ok((await pedir('GET', '/salud')).version === '0.1.15', 'versión 0.1.15');

  // 1. Cola vacía y continuación leída: al terminar, suena la continuación anunciada.
  const a = video(1, 'Primera');
  const e1 = await pedir('POST', '/reproducir', a);
  ok(e1.codigo === 200 && e1.actual?.id === a.id && e1.cola.length === 1, 'suena la primera, sin nada más en la cola');
  const e2 = await hasta((e) => e.actual?.id === a.id && !!e.continuacion, 4000);
  const anunciada = e2.continuacion;
  ok(!!anunciada && /^[\w-]{11}$/.test(anunciada.id), `el agente anuncia la continuación (${anunciada?.titulo})`);
  const e3 = await hasta((e) => e.actual && e.actual.id !== a.id);
  ok(e3.actual?.id === anunciada.id, 'al terminar suena justo la continuación anunciada');
  ok(e3.actual?.automatico === true && e3.pausado === false, 'queda marcada «Automático» y sonando');
  ok(e3.cola.length === 1 && e3.indice === 0 && e3.historial.some((x) => x.id === a.id), 'la primera pasó al historial');

  // 2. Encadenado: la continuación trae su propia continuación y también se toca.
  const e4 = await hasta((e) => e.actual?.id === anunciada.id && !!e.continuacion, 4000);
  const segunda = e4.continuacion;
  const e5 = await hasta((e) => e.actual && e.actual.id !== anunciada.id, 30000);
  ok(!!segunda && e5.actual?.id === segunda.id, 'al terminar la continuación, suena la siguiente anunciada');

  // 3. Con cola propia manda la cola, no la continuación.
  const b = video(2, 'Segunda'), c = video(3, 'Tercera');
  await pedir('POST', '/reproducir', b);
  const e6 = await pedir('POST', '/cola/agregar', c);
  ok(e6.codigo === 200 && e6.cola.length === 2, 'suena la segunda y la tercera espera en la cola');
  const e7 = await hasta((e) => e.actual && e.actual.id !== b.id);
  ok(e7.actual?.id === c.id && !e7.actual.automatico, 'con cola propia sigue la cola (no la de YouTube)');

  // 4. Sin continuación leída: no inventa nada; queda en pausa en el mismo video.
  const d = video(4, 'Cuarta sinsig');
  await pedir('POST', '/reproducir', d);
  await espera(7000);
  const e8 = await pedir('GET', '/estado');
  ok(e8.actual?.id === d.id && e8.pausado === true && !e8.continuacion, 'sin continuación: queda en pausa y no cambia de video');

  // 5. «Siguiente» sigue igual.
  await pedir('POST', '/reproducir', video(5, 'Quinta', 60));
  const e9 = await hasta((e) => !!e.continuacion, 4000);
  const s = await pedir('POST', '/control', { accion: 'siguiente' });
  ok(s.codigo === 200 && s.actual?.id === e9.continuacion.id, '«Siguiente» con la cola vacía toca la continuación');
} catch (e) {
  console.log('ERROR en la prueba:', e); fallos++;
} finally {
  proc.kill();
  await espera(300);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}
console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo bien');
process.exit(fallos ? 1 : 0);
