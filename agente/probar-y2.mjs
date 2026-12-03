// Prueba de Y2 contra el agente SIMULADO (sin Edge ni YouTube). Uso: node probar-y2.mjs
// Crea una copia temporal del agente con una clave de prueba, la arranca con --simulado y revisa la regla de la fila.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'radio-y2-'));
fs.cpSync(aqui, tmp, { recursive: true, filter: (f) => !/node_modules|papelera|perfil-edge|config\.json|estado\.json|registro\.log/.test(f) });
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
const item = (id, titulo) => ({ proveedor: 'youtube', id, titulo, autor: 'Prueba', duracion: 60 });
async function hasta(fn, ms = 8000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await espera(300); } return null; }

try {
  for (let i = 0; i < 30; i++) { try { if ((await pedir('GET', '/salud')).ok) break; } catch {} await espera(200); }
  ficha = (await pedir('POST', '/sesion', { clave: CLAVE, nombre: 'prueba' })).ficha;
  ok(!!ficha, 'entra con la clave');

  // Escucha el flujo de eventos todo el tiempo.
  const eventos = [];
  const ctl = new AbortController();
  (async () => {
    const r = await fetch(`${base}/eventos?ficha=${ficha}`, { signal: ctl.signal });
    const lector = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { value, done } = await lector.read().catch(() => ({ done: true }));
      if (done) return;
      buf += dec.decode(value);
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const bloque = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = /^event: (.+)$/m.exec(bloque)?.[1]; const d = /^data: (.+)$/m.exec(bloque)?.[1];
        if (ev && d && ev !== 'latido') { try { eventos.push({ ev, d: JSON.parse(d) }); } catch {} }
      }
    }
  })().catch(() => {});

  // 1) Un video suelto: aparece la continuación y los recomendados.
  await pedir('POST', '/reproducir', item('aaaaaaaaaaa', 'Canción A'));
  let e = await hasta(async () => { const x = await pedir('GET', '/estado'); return x.continuacion ? x : null; });
  ok(!!e, '/api/estado trae `continuacion` poco después de tocar');
  ok(e && e.recomendados.length === 5, '/api/estado trae 5 `recomendados`');
  ok(e && !e.recomendados.some((r) => r.id === e.continuacion.id), 'los recomendados no repiten la continuación');
  const cont1 = e?.continuacion;

  // 2) El flujo: `estado` es corto (sin recomendados) y `siguientes` trae la lista.
  const sig = eventos.filter((x) => x.ev === 'siguientes').pop();
  ok(sig && sig.d.id === 'aaaaaaaaaaa' && sig.d.recomendados.length === 5, 'el flujo manda el evento `siguientes` con la lista');
  ok(eventos.filter((x) => x.ev === 'estado').every((x) => !('recomendados' in x.d)), 'los eventos `estado` no llevan la lista (ahorra datos)');
  ok(eventos.filter((x) => x.ev === 'estado').some((x) => x.d.continuacion?.id === cont1?.id), 'los eventos `estado` sí llevan la continuación');

  // 3) Con cola vacía, Siguiente toca la continuación de YouTube.
  const s1 = await pedir('POST', '/control', { accion: 'siguiente' });
  ok(s1.codigo === 200 && s1.actual?.id === cont1?.id, 'cola vacía: Siguiente toca la continuación de YouTube');
  ok(s1.actual?.automatico === true, 'la continuación queda marcada como automática');
  ok(s1.historial?.some((x) => x.id === 'aaaaaaaaaaa'), 'el video anterior pasa al historial');
  ok(!s1.continuacion || s1.continuacion.id !== cont1?.id, 'nunca se muestra la continuación vieja como si fuera del video nuevo');
  e = await hasta(async () => { const x = await pedir('GET', '/estado'); return x.continuacion && x.continuacion.id !== cont1.id ? x : null; });
  ok(!!e, 'al cambiar de video se vuelve a leer la continuación (del video nuevo)');

  // 4) Con cola propia, manda la cola.
  await pedir('POST', '/cola/vaciar');
  await pedir('POST', '/reproducir', item('bbbbbbbbbbb', 'Canción B'));
  await pedir('POST', '/cola/agregar', item('ccccccccccc', 'Canción C'));
  await hasta(async () => (await pedir('GET', '/estado')).continuacion);
  const s2 = await pedir('POST', '/control', { accion: 'siguiente' });
  ok(s2.actual?.id === 'ccccccccccc' && !s2.actual?.automatico, 'con cola propia: Siguiente toca la de la cola, no la de YouTube');
  // y al acabarse la cola, la siguiente vuelve a ser la de YouTube
  await hasta(async () => (await pedir('GET', '/estado')).continuacion);
  const s3 = await pedir('POST', '/control', { accion: 'siguiente' });
  ok(s3.codigo === 200 && s3.actual?.automatico === true, 'cuando la cola se acaba, Siguiente sigue con la de YouTube');

  // 5) Sin poder leer: error claro y nada roto.
  await pedir('POST', '/cola/vaciar');
  await pedir('POST', '/reproducir', item('ddddddddddd', 'Canción sinsig'));
  const s4 = await pedir('POST', '/control', { accion: 'siguiente' });
  ok(s4.codigo === 409 && /qué sigue/.test(s4.error || ''), 'si YouTube no deja leer, Siguiente avisa con 409 en texto llano');
  const e4 = await pedir('GET', '/estado');
  ok(e4.actual?.id === 'ddddddddddd' && e4.continuacion === null && Array.isArray(e4.recomendados) && e4.recomendados.length === 0, 'el estado queda intacto, con listas vacías');

  // 6) Alguien pone un video a mano en Prometeo: se adopta y se lee su continuación.
  await pedir('POST', '/cola/vaciar');
  await pedir('POST', '/simulado/cambiar', { id: 'mano0000001', titulo: 'A mano' });
  e = await hasta(async () => { const x = await pedir('GET', '/estado'); return x.actual?.id === 'mano0000001' && x.continuacion ? x : null; }, 10000);
  ok(!!e, 'video puesto a mano: se adopta y se lee su continuación');

  ctl.abort();
} catch (x) {
  console.log('ERROR de la prueba:', x); fallos++;
} finally {
  proc.kill();
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}
console.log(fallos ? `\n${fallos} falla(s)` : '\nTodo bien.');
process.exit(fallos ? 1 : 0);
