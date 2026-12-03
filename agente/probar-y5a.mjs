// Prueba de Y5a (listas propias, agente 0.1.9) contra el agente SIMULADO (sin Edge ni YouTube). Uso: node probar-y5a.mjs
// Revisa crear, renombrar, agregar, quitar, mover, borrar (a la papelera), reproducir (ahora / final / aleatorio),
// el evento SSE «listas», que lo guardado sobreviva a un reinicio y los errores en texto llano.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'radio-y5a-'));
fs.cpSync(aqui, tmp, { recursive: true, filter: (f) => !/node_modules|papelera|perfil-edge|config\.json|estado\.json|registro\.log|listas.*\.json/.test(f) });
const sal = crypto.randomBytes(16).toString('hex');
const CLAVE = 'clave-de-prueba';
const PUERTO = 8799;
fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({
  puerto: PUERTO, claveHash: crypto.scryptSync(CLAVE, Buffer.from(sal, 'hex'), 32).toString('hex'), sal, fichas: [],
}));
let proc = null;
const arrancar = () => { proc = spawn(process.execPath, ['agente.js', '--simulado'], { cwd: tmp, stdio: 'ignore' }); };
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
const cancion = (n, extra = {}) => ({ proveedor: 'youtube', id: `lis${String(n).padStart(8, '0')}`, titulo: `Canción ${n}`, autor: 'Canal', duracion: 60, miniatura: null, ...extra });
async function esperarSalud() { for (let i = 0; i < 30; i++) { try { if ((await pedir('GET', '/salud')).ok) return; } catch {} await espera(200); } }

try {
  arrancar();
  await esperarSalud();
  ok((await pedir('GET', '/listas', null, false)).codigo === 401, 'sin ficha: 401');
  ficha = (await pedir('POST', '/sesion', { clave: CLAVE, nombre: 'prueba' })).ficha;
  ok(!!ficha, 'entra con la clave');
  ok(/^0\.1\.(9|\d{2,})$/.test((await pedir('GET', '/salud')).version || ''), 'versión 0.1.9 o posterior');

  // Flujo SSE: debe llegar el evento «listas» al conectar y al cambiar.
  const eventos = [];
  const ctl = new AbortController();
  fetch(`${base}/eventos?ficha=${ficha}`, { signal: ctl.signal }).then(async (r) => {
    const rd = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { value, done } = await rd.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let i; while ((i = buf.indexOf('\n\n')) >= 0) {
        const bloque = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = /^event: (.*)$/m.exec(bloque)?.[1]; const d = /^data: (.*)$/m.exec(bloque)?.[1];
        if (ev === 'listas') eventos.push(JSON.parse(d));
      }
    }
  }).catch(() => {});
  await espera(400);
  ok(eventos.length >= 1 && Array.isArray(eventos[0].propias) && eventos[0].propias.length === 0, 'SSE: al conectar llega «listas» (vacío)');

  const vacio = await pedir('GET', '/listas');
  ok(vacio.codigo === 200 && vacio.propias.length === 0, 'GET /listas vacío');

  // Crear.
  ok((await pedir('POST', '/listas/propia', { nombre: '   ' })).codigo === 400, 'nombre vacío: 400');
  ok((await pedir('POST', '/listas/propia', { nombre: 'x'.repeat(81) })).codigo === 400, 'nombre de 81 caracteres: 400');
  const a = await pedir('POST', '/listas/propia', { nombre: '  Para   el taller ' });
  ok(a.codigo === 200 && a.nombre === 'Para el taller' && a.id.length === 8 && a.items.length === 0, 'crea una lista vacía (espacios limpios, id de 8)');
  await espera(200);
  ok(eventos.at(-1).propias.length === 1 && eventos.at(-1).propias[0].nombre === 'Para el taller', 'SSE: «listas» llega al crear');

  // Agregar.
  const g1 = await pedir('POST', `/listas/propia/${a.id}/agregar`, cancion(1));
  const g2 = await pedir('POST', `/listas/propia/${a.id}/agregar`, cancion(2));
  const g3 = await pedir('POST', `/listas/propia/${a.id}/agregar`, cancion(3));
  ok(g1.codigo === 200 && g3.items.length === 3 && g3.items.every((x) => x.uid), 'agrega 3 canciones, cada una con uid');
  ok(g2.items.map((x) => x.id).join() === [cancion(1).id, cancion(2).id].join(), 'respeta el orden de llegada');
  const rep = await pedir('POST', `/listas/propia/${a.id}/agregar`, cancion(2));
  ok(rep.codigo === 409 && /Ya está en esta lista/.test(rep.error), 'repetida: 409 «Ya está en esta lista»');
  ok((await pedir('POST', `/listas/propia/${a.id}/agregar`, { proveedor: 'soundcloud', id: 'aaaaaaaaaaa' })).codigo === 400, 'proveedor no permitido: 400');
  ok((await pedir('POST', `/listas/propia/${a.id}/agregar`, { proveedor: 'youtube', id: 'corto' })).codigo === 400, 'id no válido: 400');
  ok((await pedir('POST', '/listas/propia/noexiste/agregar', cancion(9))).codigo === 404, 'lista que no existe: 404');

  // Resumen y detalle.
  const r1 = await pedir('GET', '/listas');
  ok(r1.propias[0].total === 3 && r1.propias[0].miniatura?.includes(cancion(1).id) && !('items' in r1.propias[0]), 'resumen: total, miniatura de la primera, sin canciones');
  const d = await pedir('GET', `/listas/propia/${a.id}`);
  ok(d.codigo === 200 && d.items.length === 3, 'GET de la lista trae las canciones');

  // Mover, quitar, renombrar.
  const [u1, u2, u3] = d.items.map((x) => x.uid);
  const mv = await pedir('POST', `/listas/propia/${a.id}/mover`, { uid: u3, a: 0 });
  ok(mv.items.map((x) => x.uid).join() === [u3, u1, u2].join(), 'mover al principio');
  const mv2 = await pedir('POST', `/listas/propia/${a.id}/mover`, { uid: u3, a: 99 });
  ok(mv2.items.at(-1).uid === u3, 'mover más allá del final lo deja al final');
  ok((await pedir('POST', `/listas/propia/${a.id}/mover`, { uid: u3, a: 'x' })).codigo === 400, 'mover con posición mala: 400');
  const q = await pedir('POST', `/listas/propia/${a.id}/quitar`, { uid: u1 });
  ok(q.items.length === 2 && !q.items.some((x) => x.uid === u1), 'quitar');
  const rn = await pedir('POST', `/listas/propia/${a.id}/renombrar`, { nombre: 'Otra' });
  ok(rn.nombre === 'Otra', 'renombrar');
  ok((await pedir('POST', `/listas/propia/${a.id}/renombrar`, { nombre: '' })).codigo === 400, 'renombrar vacío: 400');

  // Guardar como lista (con items), con repetidas dentro.
  const b = await pedir('POST', '/listas/propia', { nombre: 'Desde la cola', items: [cancion(5), cancion(6), cancion(5), { ...cancion(7), automatico: true }] });
  ok(b.codigo === 200 && b.items.length === 3 && !b.items.some((x) => 'automatico' in x), 'crear con items: sin repetidas ni campos ajenos');
  ok((await pedir('POST', '/listas/propia', { nombre: 'Mala', items: [{ proveedor: 'youtube', id: 'x' }] })).codigo === 400, 'crear con un item inválido: 400');

  // Reproducir: sin cola ('ahora').
  let e = await pedir('POST', '/listas/reproducir', { origen: 'propia', id: b.id, modo: 'ahora', aleatorio: false });
  ok(e.codigo === 200 && e.actual?.id === cancion(5).id && e.cola.length === 3 && e.indice === 0 && !e.pausado, 'reproducir sin cola: toca la primera y deja 2 pendientes');
  ok(e.cola.every((x) => x.lista?.id === b.id && x.lista?.nombre === 'Desde la cola' && x.lista?.origen === 'propia'), 'cada canción de la cola lleva la marca de la lista');
  ok(e.cola[0].uid !== b.items[0].uid, 'uid nuevo en la cola (distinto del de la lista)');

  // Con cola pendiente: reemplaza lo que faltaba, lo que suena pasa al historial.
  await pedir('POST', '/cola/agregar', cancion(40));
  await pedir('POST', '/cola/agregar', cancion(41));
  e = await pedir('POST', '/listas/reproducir', { origen: 'propia', id: a.id, modo: 'ahora', aleatorio: false });
  ok(e.codigo === 200 && e.actual?.id === cancion(2).id && !e.pausado, 'reproducir con cola: toca la primera de la lista (la 2)');
  ok(e.cola.length === 2 && !e.cola.some((x) => [cancion(40).id, cancion(41).id].includes(x.id)), 'se quitó lo que faltaba por sonar; solo queda la lista');
  ok(e.historial.at(-1)?.id === cancion(5).id, 'lo que sonaba pasó al historial');

  // Final.
  e = await pedir('POST', '/listas/reproducir', { origen: 'propia', id: b.id, modo: 'final', aleatorio: false });
  ok(e.codigo === 200 && e.cola.length === 5 && e.cola.slice(-3).map((x) => x.id).join() === b.items.map((x) => x.id).join(), 'al final: agrega las 3 sin tocar lo que suena');

  // Aleatorio: misma cantidad, mismas canciones.
  const grande = await pedir('POST', '/listas/propia', { nombre: 'Grande', items: Array.from({ length: 30 }, (_, i) => cancion(100 + i)) });
  e = await pedir('POST', '/listas/reproducir', { origen: 'propia', id: grande.id, modo: 'ahora', aleatorio: true });
  const orig = grande.items.map((x) => x.id);
  const ids = e.cola.map((x) => x.id);
  ok(ids.length === 30 && [...ids].sort().join() === [...orig].sort().join() && ids.join() !== orig.join(), 'aleatorio: las mismas 30 canciones en otro orden');

  // Errores de reproducir.
  ok((await pedir('POST', '/listas/reproducir', { origen: 'propia', id: 'noexiste', modo: 'ahora' })).codigo === 404, 'reproducir lista que no existe: 404');
  const vac = await pedir('POST', '/listas/propia', { nombre: 'Vacía' });
  const rv = await pedir('POST', '/listas/reproducir', { origen: 'propia', id: vac.id, modo: 'ahora' });
  ok(rv.codigo === 400 && /vacía/.test(rv.error), 'reproducir lista vacía: 400 «La lista está vacía»');
  ok((await pedir('POST', '/listas/reproducir', { origen: 'otra', id: 'x', modo: 'ahora' })).codigo === 400, 'origen desconocido: 400 (desde 0.1.10 «cuenta» sí existe; se prueba en probar-y5b.mjs)');
  ok((await pedir('POST', '/listas/reproducir', { origen: 'otro', id: 'x', modo: 'ahora' })).codigo === 400, 'origen no válido: 400');
  ok((await pedir('POST', '/listas/reproducir', { origen: 'propia', id: grande.id, modo: 'raro' })).codigo === 400, 'modo no válido: 400');

  // Borrar: pasa a la papelera.
  const bo = await pedir('POST', `/listas/propia/${vac.id}/borrar`);
  ok(bo.ok === true, 'borrar responde ok');
  ok((await pedir('GET', `/listas/propia/${vac.id}`)).codigo === 404, 'la lista borrada ya no está');
  const pap = JSON.parse(fs.readFileSync(path.join(tmp, 'listas-papelera.json'), 'utf8'));
  ok(pap.listas.some((l) => l.id === vac.id && l.nombre === 'Vacía' && l.borrada), 'quedó en listas-papelera.json con fecha de borrado');
  await espera(200);
  ok(!eventos.at(-1).propias.some((l) => l.id === vac.id), 'SSE: «listas» llega al borrar');

  // Persistencia: reiniciar el agente.
  const antes = (await pedir('GET', '/listas')).propias.map((l) => `${l.id}:${l.total}`).join();
  ctl.abort(); proc.kill(); await espera(600);
  arrancar(); await esperarSalud();
  const despues = (await pedir('GET', '/listas')).propias.map((l) => `${l.id}:${l.total}`).join();
  ok(antes === despues && antes.length > 0, 'después de reiniciar el agente las listas siguen igual');
  const dd = await pedir('GET', `/listas/propia/${a.id}`);
  ok(dd.nombre === 'Otra' && dd.items.length === 2, 'el contenido de una lista sobrevive al reinicio');
  ok(!fs.existsSync(path.join(tmp, 'listas.json.tmp')), 'no queda archivo temporal a medias');

  // Lo anterior sigue igual.
  const s = await pedir('GET', '/estado');
  ok(s.codigo === 200 && 'continuacion' in s && Array.isArray(s.recomendados), 'GET /estado sigue trayendo continuacion y recomendados');
  ok((await pedir('GET', '/inicio?proveedor=youtube')).codigo === 200, 'GET /inicio sigue funcionando');
} catch (e) {
  console.log('ERROR en la prueba:', e); fallos++;
} finally {
  proc?.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo bien');
process.exit(fallos ? 1 : 0);
