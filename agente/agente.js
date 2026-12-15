// Agente de control remoto de La Fortaleza Radio (se instala en Prometeo).
// Rutas, clave y fichas: ver WIKI/sistemas/radio-backend.md §4. Decisiones técnicas: radio-trd.md §5 y §7.
//
//   node agente.js                 arranca el agente
//   node agente.js --clave         pone o cambia la clave (borra todas las fichas)
//   node agente.js --fichas        lista las fichas y deja revocar una
//   node agente.js --abrir-perfil  abre Edge a la vista para instalar el bloqueador (una vez)
//   node agente.js --simulado      arranca sin Edge ni YouTube, con un reproductor falso (para pruebas)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { execFile } from 'node:child_process';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { crearSimulado } from './proveedores/simulado.js';

const VERSION = '0.1.17';
const aqui = path.dirname(fileURLToPath(import.meta.url));
const rConfig = path.join(aqui, 'config.json');
const rEstado = path.join(aqui, 'estado.json');
const rListas = path.join(aqui, 'listas.json');
const rListasPapelera = path.join(aqui, 'listas-papelera.json');
const rLog = path.join(aqui, 'registro.log');
// Etapa U (3 dic 2026): la bandeja de Prometeo maneja el agente y sus actualizaciones. Ver radio-backend.md §6.
const rToken = path.join(aqui, 'bandeja.token');
const dActualizacion = path.join(aqui, 'actualizacion');
const rActualizacion = path.join(dActualizacion, 'actualizacion.json');
const rPedido = path.join(dActualizacion, 'pedido');
const rReanudar = path.join(aqui, 'reanudar.json');
const args = process.argv.slice(2);
const simulado = args.includes('--simulado');

// ---------- utilidades ----------
const ahora = () => new Date().toISOString();
function log(m) {
  const l = `${ahora()} ${m}`;
  console.log(l);
  try { fs.appendFileSync(rLog, l + '\n'); } catch {}
}
function escribirJSON(ruta, obj) {
  const tmp = ruta + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, ruta);
}
function leerJSON(ruta, def) {
  try { return JSON.parse(fs.readFileSync(ruta, 'utf8')); } catch { return def; }
}
const corto = (e) => String(e?.message || e).replace(/\s+/g, ' ').slice(0, 160);
const hashClave = (clave, sal) => crypto.scryptSync(clave, Buffer.from(sal, 'hex'), 32).toString('hex');
const hashFicha = (f) => crypto.createHash('sha256').update(f).digest('hex');
const iguales = (a, b) => {
  const A = Buffer.from(String(a)); const B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
};

// ---------- configuración ----------
const CONFIG_BASE = {
  puerto: 8787,
  origenes: ['https://lafortalezaceramica.com'],
  claveHash: null,
  sal: null,
  fichas: [],
  perfilEdge: 'perfil-edge',
};
const config = { ...CONFIG_BASE, ...leerJSON(rConfig, {}) };
// La APK de la radio (Capacitor) llama desde el origen https://localhost (21 nov 2026). La ficha de acceso se sigue exigiendo.
if (!config.origenes.includes('https://localhost')) config.origenes.push('https://localhost');
const guardarConfig = () => escribirJSON(rConfig, config);
const rutaPerfil = path.resolve(aqui, config.perfilEdge);
// Ficha local de la bandeja: se renueva en cada arranque y solo existe en el disco de Prometeo. El túnel de Cloudflare
// también entra por 127.0.0.1, así que la dirección no basta para saber que quien pregunta es la bandeja.
const fichaBandeja = crypto.randomBytes(24).toString('hex');
let cerrando = false;

// ---------- órdenes de terminal ----------
function pedir(pregunta, oculto = false) {
  return new Promise((resolver) => {
    let callar = false;
    const salida = new Writable({
      write(chunk, enc, cb) { if (!callar) process.stdout.write(chunk, enc); cb(); },
    });
    const rl = readline.createInterface({ input: process.stdin, output: salida, terminal: true });
    rl.question(pregunta, (r) => { callar = false; rl.close(); if (oculto) console.log(''); resolver(r); });
    callar = oculto;
  });
}

if (args.includes('--clave')) {
  const c1 = await pedir('Clave nueva (mínimo 8 caracteres): ', true);
  if (c1.length < 8) { console.log('Muy corta. No se cambió nada.'); process.exit(1); }
  const c2 = await pedir('Repite la clave: ', true);
  if (c1 !== c2) { console.log('No coinciden. No se cambió nada.'); process.exit(1); }
  config.sal = crypto.randomBytes(16).toString('hex');
  config.claveHash = hashClave(c1, config.sal);
  config.fichas = [];
  guardarConfig();
  console.log('Clave guardada. Se borraron todas las fichas: cada dispositivo tendrá que entrar otra vez.');
  process.exit(0);
}

if (args.includes('--fichas')) {
  if (!config.fichas.length) { console.log('No hay fichas.'); process.exit(0); }
  config.fichas.forEach((f, i) => console.log(`${i + 1}. ${f.nombre}  creada ${f.creada}  último uso ${f.ultimoUso || 'nunca'}`));
  const n = Number(await pedir('Número a revocar (Enter para salir): '));
  if (Number.isInteger(n) && n >= 1 && n <= config.fichas.length) {
    const [q] = config.fichas.splice(n - 1, 1);
    guardarConfig();
    console.log(`Revocada: ${q.nombre}`);
  }
  process.exit(0);
}

// Edge (se carga solo cuando hace falta; con --simulado no se usa)
const ARGS_EDGE = [
  // 0.1.13: sin la marca de navegador automatizado (navigator.webdriver queda en false). Lo mismo que hace la
  // herramienta oficial de Playwright para agentes.
  '--disable-blink-features=AutomationControlled',
  '--autoplay-policy=no-user-gesture-required',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
];
async function lanzarEdge({ visible }) {
  const { chromium } = await import('playwright-core');
  return chromium.launchPersistentContext(rutaPerfil, {
    channel: 'msedge', headless: false, viewport: null, chromiumSandbox: true,
    // 0.1.13: se quitan los interruptores de Playwright que delatan la automatización o que dejan a Edge distinto de uno
    // normal (sin actualizar componentes, sin pruebas de campo, sin red en segundo plano, sin sincronizar).
    ignoreDefaultArgs: [
      '--disable-extensions', '--enable-automation',
      '--disable-component-update', '--disable-field-trial-config', '--disable-background-networking',
      '--disable-sync', '--metrics-recording-only', '--disable-default-apps',
      '--disable-component-extensions-with-background-pages',
    ],
    args: [...ARGS_EDGE, ...(visible ? [] : ['--window-position=-32000,-32000'])],
  });
}

if (args.includes('--abrir-perfil')) {
  const ctx = await lanzarEdge({ visible: true });
  const p = ctx.pages()[0] || (await ctx.newPage());
  await p.goto('https://microsoftedge.microsoft.com/addons/Microsoft-Edge-Extensions-Home');
  console.log('Instala tu bloqueador de anuncios en esta ventana y luego CIERRA la ventana de Edge.');
  await new Promise((r) => ctx.on('close', r));
  process.exit(0);
}

if (!config.claveHash) {
  console.log('Falta la clave. Primero ejecuta:  node agente.js --clave');
  process.exit(1);
}

// ---------- estado (cola) ----------
const estado = {
  cola: [], indice: 0, historial: [], pausado: true, posicion: 0, duracion: null, envivo: false, error: null, actualizado: null,
  ...leerJSON(rEstado, {}),
};
estado.pausado = true; // tras un reinicio queda en pausa
estado.error = null;
estado.duracion = null;
if (!Array.isArray(estado.cola)) estado.cola = [];
if (!Array.isArray(estado.historial)) estado.historial = [];
if (!Number.isInteger(estado.indice) || estado.indice < 0) estado.indice = 0;

// ---------- listas propias (Y5a, 23 nov 2026) ----------
// listas.json: { version, listas: [ { id, nombre, creada, modificada, items: [ elemento con uid propio ] } ] }.
// Una lista borrada pasa a listas-papelera.json (con `borrada`); nada se borra del todo.
const MAX_LISTAS = 200;
const MAX_ITEMS = 1000;
const listas = leerJSON(rListas, { version: 1, listas: [] });
if (!Array.isArray(listas.listas)) listas.listas = [];
listas.version = 1;
const papeleraListas = leerJSON(rListasPapelera, { version: 1, listas: [] });
if (!Array.isArray(papeleraListas.listas)) papeleraListas.listas = [];
papeleraListas.version = 1;

const proveedores = {};
let ctx = null;
let conectado = simulado;
// Decisión de Wilo (21 nov 2026): la ventana de Edge se ve en Prometeo. Con --oculta arranca fuera de pantalla.
let ventanaVisible = !args.includes('--oculta');
const clientes = new Set();
let ultimoEnviado = '';
let ultimoSiguientes = '';

// Y2 (23 nov 2026): lo que YouTube pondría después y sus recomendados, del video que suena. No se guardan en estado.json
// (se vuelven a leer). Solo valen para el video `siguientesId`: de otro video nunca se muestran.
let continuacion = null;
let recomendados = [];
let siguientesId = null;
let refrescando = false;
let proximoIntento = 0;
const intentosSig = new Map(); // id de video -> intentos de lectura

const actual = () => estado.cola[estado.indice] || null;

// Regla de Wilo (21 nov 2026): lo que ya sonó sale de la cola. Pasa al historial (los últimos 30) para poder volver con «anterior».
// Después de recortar, lo que suena es siempre el primero de la cola.
function recortar() {
  if (estado.indice > 0) {
    estado.historial.push(...estado.cola.splice(0, estado.indice));
    if (estado.historial.length > 30) estado.historial.splice(0, estado.historial.length - 30);
    estado.indice = 0;
  }
}

function vista(corta = false) {
  const a = actual();
  const vigente = !!(a && siguientesId === a.id);
  return {
    conectado,
    proveedor: a?.proveedor || null,
    actual: a,
    pausado: estado.pausado,
    posicion: estado.posicion,
    duracion: estado.envivo ? null : estado.duracion ?? a?.duracion ?? null,
    envivo: !!estado.envivo,
    cola: estado.cola,
    indice: estado.indice,
    historial: estado.historial,
    error: estado.error,
    ventana: ventanaVisible,
    // `continuacion`: lo que YouTube tiene a continuación (null si no se pudo leer). `recomendados`: los del lateral, sin la
    // continuación. El flujo de eventos trae solo la continuación; los recomendados llegan en el evento «siguientes».
    continuacion: vigente ? continuacion : null,
    ...(corta ? {} : { recomendados: vigente ? recomendados : [] }),
  };
}
const cargaSiguientes = () => {
  const a = actual();
  const vigente = !!(a && siguientesId === a.id);
  return { id: a?.id || null, continuacion: vigente ? continuacion : null, recomendados: vigente ? recomendados : [] };
};
function emitirSiguientes(forzar = false) {
  const s = JSON.stringify(cargaSiguientes());
  if (!forzar && s === ultimoSiguientes) return;
  ultimoSiguientes = s;
  for (const r of clientes) r.write(`event: siguientes\ndata: ${s}\n\n`);
}
function emitir(forzar = true) {
  const s = JSON.stringify(vista(true));
  if (!forzar && s === ultimoEnviado) return;
  ultimoEnviado = s;
  for (const r of clientes) r.write(`event: estado\ndata: ${s}\n\n`);
  emitirSiguientes();
}
function guardar() {
  estado.actualizado = ahora();
  escribirJSON(rEstado, {
    cola: estado.cola, indice: estado.indice, historial: estado.historial, pausado: estado.pausado,
    posicion: estado.posicion, actualizado: estado.actualizado,
  });
}

function resumenListas() {
  return {
    propias: listas.listas.map((l) => {
      const p = l.items[0];
      return {
        id: l.id, nombre: l.nombre, total: l.items.length, modificada: l.modificada,
        miniatura: p ? p.miniatura || `https://i.ytimg.com/vi/${p.id}/hqdefault.jpg` : null,
      };
    }),
  };
}
function emitirListas() {
  const s = JSON.stringify(resumenListas());
  for (const r of clientes) r.write(`event: listas\ndata: ${s}\n\n`);
}
function guardarListas() {
  escribirJSON(rListas, listas);
  emitirListas();
}

// Una operación a la vez, para que dos órdenes no se pisen.
let cadena = Promise.resolve();
let ocupado = 0;
// 0.1.17: ninguna orden puede quedarse colgada para siempre. Si una tarda más de TIEMPO_ORDEN_MS (Edge congelado,
// página que no responde), la orden falla con error, el candado se suelta y se recupera Edge. Antes, una sola orden
// colgada paraba la revisión de cada segundo («pasmado en una canción») y dejaba sin respuesta las órdenes de la app.
const TIEMPO_ORDEN_MS = 60000;
function enCola(fn) {
  const p = cadena.then(async () => {
    ocupado++;
    let t;
    try {
      return await Promise.race([
        fn(),
        new Promise((_, no) => {
          t = setTimeout(() => {
            log(`Una orden tardó más de ${TIEMPO_ORDEN_MS / 1000} s`);
            recuperar('una orden se colgó');
            no(err(504, 'Prometeo tardó demasiado. Intento recuperarlo, vuelve a probar en unos segundos'));
          }, TIEMPO_ORDEN_MS);
        }),
      ]);
    } finally { clearTimeout(t); ocupado--; }
  });
  cadena = p.catch(() => {});
  return p;
}

// Reinicia Edge cuando no responde. Guarda lo que sonaba para retomarlo en el mismo segundo (ver reanudarTrasActualizar).
let recuperando = false;
function matarEdgeDelPerfil() {
  return new Promise((ok) => {
    if (process.platform !== 'win32') return ok();
    const ruta = String(rutaPerfil).replace(/'/g, "''");
    const ps = `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${ruta}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 15000 }, () => ok());
  });
}
async function recuperar(motivo) {
  if (recuperando || cerrando || !ctx) return;
  recuperando = true;
  log(`Recupero Edge: ${motivo}`);
  try { if (!estado.pausado && actual()) escribirJSON(rReanudar, { hora: ahora(), posicion: estado.posicion }); } catch {}
  const cerrar = ctx.close().catch(() => {});
  await Promise.race([cerrar, new Promise((r) => setTimeout(r, 8000))]);
  await matarEdgeDelPerfil(); // si Edge estaba colgado, se mata el de este perfil; el evento «close» lo vuelve a abrir
  setTimeout(() => { recuperando = false; }, 60000);
}
const err = (codigo, mensaje, detalle) => Object.assign(new Error(mensaje), { codigo, detalle });

// ---------- Edge y ventana ----------
async function colocar(page, visible) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { windowId } = await cdp.send('Browser.getWindowForTarget');
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
    await cdp.send('Browser.setWindowBounds', {
      windowId,
      bounds: visible ? { left: 80, top: 60, width: 1100, height: 720 } : { left: -32000, top: -32000 },
    });
  } finally {
    await cdp.detach().catch(() => {});
  }
}

async function conectarEdge() {
  try {
    ctx = await lanzarEdge({ visible: ventanaVisible });
    const p = ctx.pages()[0] || (await ctx.newPage());
    await colocar(p, ventanaVisible).catch((e) => log(`No pude acomodar la ventana: ${corto(e)}`));
    const { crearYoutube } = await import('./proveedores/youtube.js');
    proveedores.youtube = crearYoutube({
      ctx, log,
      colocarPagina: (pg) => colocar(pg, ventanaVisible),
      alFinal: () => enCola(finDeVideo),
    });
    conectado = true;
    estado.error = null;
    log('Edge abierto');
    // 0.1.13: deja constancia de si Edge se presenta como automatizado.
    p.evaluate(() => ({ webdriver: navigator.webdriver, ua: navigator.userAgent.slice(0, 160) }))
      .then((r) => log(`Edge: navigator.webdriver = ${r.webdriver}; ${r.ua}`))
      .catch(() => {});
    ctx.on('close', () => {
      conectado = false; ctx = null; delete proveedores.youtube;
      if (cerrando) return;
      estado.pausado = true;
      log('Edge se cerró; reintento en 5 s');
      emitir();
      setTimeout(conectarEdge, 5000);
    });
    emitir();
    reanudarTrasActualizar();
  } catch (e) {
    conectado = false;
    log(`No pude abrir Edge: ${corto(e)}. Reintento en 30 s`);
    setTimeout(conectarEdge, 30000);
  }
}

// ---------- bandeja y actualización (etapa U, 3 dic 2026) ----------
// Si la bandeja cerró el agente para actualizarlo mientras sonaba algo, al volver retoma esa canción en el mismo segundo.
function reanudarTrasActualizar() {
  const r = leerJSON(rReanudar, null);
  if (!r) return;
  try { fs.unlinkSync(rReanudar); } catch {}
  if (Date.now() - Date.parse(r.hora || 0) > 10 * 60 * 1000 || !actual()) return;
  log(`Retomo lo que sonaba antes de actualizar (segundo ${Math.floor(r.posicion || 0)})`);
  enCola(() => tocarActual(Math.max(0, (r.posicion || 0) - 2))).then(() => { guardar(); emitir(); })
    .catch((e) => log(`No pude retomar: ${corto(e)}`));
}
async function cerrarAgente({ reanudar }) {
  cerrando = true;
  log(`Cerrando a pedido de la bandeja${reanudar ? ' (para actualizar)' : ''}`);
  if (reanudar && !estado.pausado && actual()) {
    try { escribirJSON(rReanudar, { hora: ahora(), posicion: estado.posicion }); } catch {}
  }
  try { guardar(); } catch {}
  try { await ctx?.close(); } catch {}
  setTimeout(() => process.exit(0), 300);
}
const vistaBandeja = () => {
  const a = actual();
  return {
    version: VERSION, conectado, pausado: estado.pausado, ventana: ventanaVisible, error: estado.error,
    actual: a ? { titulo: a.titulo || '', autor: a.autor || '' } : null, clientes: clientes.size,
  };
};
function infoActualizacion() {
  return { actual: VERSION, disponible: null, estado: 'sin-bandeja', revisado: null, error: null, ...leerJSON(rActualizacion, {}), actual: VERSION };
}

// ---------- reproducción ----------
async function detenerTodo() {
  for (const p of Object.values(proveedores)) await p.detener().catch(() => {});
}

async function tocarActual(desde = 0) {
  recortar();
  const it = actual();
  if (!it) {
    await detenerTodo();
    estado.pausado = true; estado.posicion = 0; estado.duracion = null;
    continuacion = null; recomendados = []; siguientesId = null;
    guardar(); emitir();
    return;
  }
  const prov = proveedores[it.proveedor];
  if (!prov) throw err(502, 'Prometeo no tiene el navegador abierto', 'Edge no está conectado todavía');
  try {
    await prov.reproducir(it, desde);
    estado.pausado = false; estado.error = null; estado.posicion = desde; estado.duracion = it.duracion ?? null; estado.envivo = false;
  } catch (e) {
    estado.pausado = true;
    estado.error = `No se pudo reproducir «${it.titulo}»: ${corto(e)}`;
    log(estado.error); // 0.1.11: antes solo llegaba a la app (las letras rojas)
    throw err(502, estado.error, corto(e));
  } finally {
    guardar(); emitir();
  }
}

// Y2: lee de YouTube lo que sigue del video `id`. Se llama desde la revisión de cada segundo (no bloquea las órdenes).
// Hasta 4 intentos por video, separados 2.5 s, porque el lateral de YouTube tarda en dibujarse. Si no se puede leer,
// el proveedor deja el diagnóstico en registro.log y la lista queda vacía; nada más se rompe.
async function refrescarSiguientes(id) {
  const prov = proveedores.youtube;
  if (!prov?.siguientes || refrescando || Date.now() < proximoIntento) return;
  const n = intentosSig.get(id) || 0;
  if (n >= 4) { siguientesId = id; return; }
  if (intentosSig.size > 50) intentosSig.clear();
  intentosSig.set(id, n + 1);
  refrescando = true;
  try {
    const r = await prov.siguientes(id);
    if (actual()?.id !== id) return; // cambió de video mientras se leía
    if (r.continuacion) {
      continuacion = r.continuacion; recomendados = r.recomendados || []; siguientesId = id;
      emitir();
    } else {
      proximoIntento = Date.now() + 2500;
      if (n + 1 >= 4) { continuacion = null; recomendados = []; siguientesId = id; emitir(); }
    }
  } catch (e) {
    proximoIntento = Date.now() + 2500;
    log(`Siguientes de YouTube: ${corto(e)}`);
  } finally { refrescando = false; }
}

// Y2: «Siguiente» con la cola propia agotada: toca lo que YouTube tiene a continuación (queda en la cola como automático).
async function seguirConYoutube() {
  const a = actual();
  let c = a && siguientesId === a.id ? continuacion : null;
  if (!c && a && proveedores.youtube?.siguientes) { // todavía no se había leído: se lee ahora
    const r = await proveedores.youtube.siguientes(a.id).catch(() => null);
    if (r?.continuacion && actual()?.id === a.id) {
      c = r.continuacion; continuacion = c; recomendados = r.recomendados || []; siguientesId = a.id;
    }
  }
  if (!c) throw err(409, 'YouTube todavía no dice qué sigue. Intenta en unos segundos', 'sin continuación');
  log(`Siguiente: se cola la continuación de YouTube ${c.id}`);
  estado.cola.push({
    uid: crypto.randomUUID(), proveedor: 'youtube', id: c.id,
    titulo: texto(c.titulo, 200) || c.id, autor: texto(c.autor, 120),
    duracion: c.duracion || null, miniatura: c.miniatura || `https://i.ytimg.com/vi/${c.id}/hqdefault.jpg`,
    automatico: true,
  });
  estado.indice = estado.cola.length - 1;
  await tocarActual();
}

// Termina un video: pasa al siguiente de la cola; si falla, salta hasta 3 que no se puedan tocar.
async function finDeVideo() {
  for (let intento = 0; intento < 4; intento++) {
    if (estado.indice + 1 >= estado.cola.length) {
      // 0.1.15 (2 dic 2026, Wilo: que lo que viene sea lo mismo en la app y en YouTube): con la cola propia agotada, si ya
      // se leyó la continuación de YouTube de este video (la que la app enseña en «Después, YouTube pone»), el agente la
      // toca él mismo, igual que «Siguiente». Antes se dejaba a la reproducción automática de YouTube, que a veces ponía
      // otro video distinto del anunciado. Solo en el primer intento: si el video no se puede tocar, no se insiste.
      const a = actual();
      if (intento === 0 && a && siguientesId === a.id && continuacion) {
        try { await seguirConYoutube(); return; } catch (e) { log(`No pude tocar la continuación de YouTube: ${corto(e)}`); }
      }
      // Sin continuación leída: no se detiene nada. Si YouTube pone otro video con su reproducción automática, la revisión
      // de cada segundo lo adopta y lo muestra; si no pone nada, queda en pausa al final del video.
      estado.pausado = true;
      guardar(); emitir();
      return;
    }
    estado.indice++;
    try { await tocarActual(); return; } catch (e) { log(`Salto un video: ${corto(e)}`); }
  }
}

async function control(accion, segundo) {
  const it = actual();
  const prov = it && proveedores[it.proveedor];
  const cargado = prov ? await prov.cargado() : false;
  switch (accion) {
    case 'pausa':
      if (prov) await prov.control('pausa');
      estado.pausado = true; break;
    case 'reanudar':
      if (!it) break;
      if (cargado) { await prov.control('reanudar'); estado.pausado = false; }
      else await tocarActual(estado.posicion);
      break;
    case 'siguiente':
      // Regla de la fila (Y2): primero la cola propia, en su orden; cuando se acaba, sigue la de YouTube.
      if (estado.indice + 1 < estado.cola.length) { estado.indice++; await tocarActual(); }
      else await seguirConYoutube();
      break;
    case 'anterior':
      if (estado.posicion > 3 || estado.historial.length === 0) {
        if (cargado) { await prov.control('ir', 0); estado.posicion = 0; } else await tocarActual(0);
      } else {
        // Vuelve al último del historial; el que sonaba queda como siguiente en la cola.
        recortar();
        estado.cola.unshift(estado.historial.pop());
        await tocarActual();
      }
      break;
    case 'ir':
      if (cargado) { await prov.control('ir', segundo); estado.posicion = segundo; }
      break;
  }
  guardar(); emitir();
}

// YouTube puso otro video solo (reproducción automática).
// Si hay algo esperando en la cola, manda la cola: se toca lo que sigue. Si no hay nada, se adopta el video de YouTube
// para que la pantalla muestre lo que de verdad suena; el anterior pasa al historial.
let cambioVisto = null;
// `esperado` es lo que sonaba al verlo (null si no había nada: alguien puso un video a mano en Prometeo).
async function cambioDeYoutube(esperado, s) {
  const it = actual();
  if (esperado ? (!it || it.uid !== esperado.uid) : !!it) return; // ya cambió por otra orden
  if (it && estado.indice + 1 < estado.cola.length) {
    log(`YouTube quiso poner ${s.id}; hay cola, sigue la cola`);
    await finDeVideo();
    return;
  }
  log(`YouTube puso ${s.id} («${texto(s.titulo, 60)}»); se adopta`);
  estado.cola.push({
    uid: crypto.randomUUID(), proveedor: 'youtube', id: s.id,
    titulo: texto(s.titulo, 200) || s.id, autor: texto(s.autor, 120),
    duracion: s.duracion || null, miniatura: `https://i.ytimg.com/vi/${s.id}/hqdefault.jpg`,
    automatico: true,
  });
  if (it) { estado.indice++; recortar(); } else estado.indice = 0; // con la cola vacía, el adoptado es el primero
  estado.pausado = s.pausado; estado.posicion = s.posicion; estado.duracion = s.duracion || null; estado.envivo = !!s.envivo; estado.error = null;
  guardar(); emitir();
}

// Revisa el estado real del reproductor cada segundo.
let ticks = 0;
let fallosLectura = 0, ultimaPos = -1, desdePos = Date.now(), intentoReanudar = false;
setInterval(async () => {
  const it = actual();
  // Sin nada en la cola también se mira YouTube: si alguien puso un video a mano en Prometeo, se adopta.
  const prov = it ? proveedores[it.proveedor] : proveedores.youtube;
  if (!prov || ocupado) return;
  // 0.1.17: la lectura tiene límite de 5 s; con 20 fallas seguidas Edge se recupera.
  const s = await Promise.race([prov.estado().catch(() => null), new Promise((r) => setTimeout(() => r(null), 5000))]);
  if (ocupado) return;
  if (!s) {
    if (conectado && ++fallosLectura >= 20) { fallosLectura = 0; recuperar('Edge no responde a la lectura del reproductor'); }
    return;
  }
  fallosLectura = 0;
  // ¿YouTube cambió de video por su cuenta? Dos lecturas seguidas iguales para no confundirse a media transición.
  if (s.id && (!it || s.id !== it.id) && !s.anuncio && /^[\w-]{11}$/.test(s.id)) {
    if (cambioVisto === s.id) { cambioVisto = null; enCola(() => cambioDeYoutube(it, s)).catch((e) => log(`Cambio de YouTube: ${corto(e)}`)); }
    else cambioVisto = s.id;
    return;
  }
  cambioVisto = null;
  if (!it) return; // sin cola y sin video ajeno: nada que actualizar
  if (s.id === it.id && siguientesId !== it.id && !s.anuncio) refrescarSiguientes(it.id).catch(() => {});
  estado.pausado = s.pausado; estado.posicion = s.posicion;
  estado.envivo = !!s.envivo;
  // 0.1.17: si dice que suena pero el segundo no avanza, primero se intenta reanudar y luego se recupera Edge.
  const alFinal = s.duracion && s.posicion >= s.duracion - 3;
  if (!estado.pausado && !s.envivo && !s.anuncio && !alFinal) {
    if (Math.abs((s.posicion || 0) - ultimaPos) > 0.5) { ultimaPos = s.posicion || 0; desdePos = Date.now(); intentoReanudar = false; }
    else {
      const quieto = Date.now() - desdePos;
      if (quieto > 40000 && !intentoReanudar) {
        intentoReanudar = true; log('La canción lleva 40 s sin avanzar; intento reanudar');
        prov.control('reanudar').catch(() => {});
      } else if (quieto > 100000) { desdePos = Date.now(); intentoReanudar = false; recuperar('la canción no avanza'); }
    }
  } else { desdePos = Date.now(); intentoReanudar = false; }
  if (s.duracion) estado.duracion = s.duracion;
  if (++ticks % 10 === 0 && !estado.pausado) guardar();
  emitir(false);
}, 1000);
// Latido cada 15 s como evento con nombre: la app lo oye y sabe que el flujo sigue vivo aunque nada cambie
// (los comentarios «: latido» no llegan al código de la página). Se deja también el comentario para proxies viejos.
setInterval(() => { for (const r of clientes) r.write(`: latido\n\nevent: latido\ndata: ${Date.now()}\n\n`); }, 15000);

// ---------- acceso: fichas y bloqueo por intentos ----------
const intentos = new Map(); // ip -> { fallos, hasta }
const ipDe = (req) => String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '');
function bloqueado(ip) {
  const i = intentos.get(ip);
  return !!(i && i.hasta && i.hasta > Date.now());
}
function fallo(ip) {
  const i = intentos.get(ip) || { fallos: 0, hasta: 0 };
  if (i.hasta && i.hasta <= Date.now()) { i.fallos = 0; i.hasta = 0; }
  i.fallos++;
  if (i.fallos >= 5) i.hasta = Date.now() + 15 * 60 * 1000;
  intentos.set(ip, i);
}
function fichaDe(req, url) {
  const h = req.headers.authorization || '';
  const f = h.startsWith('Bearer ') ? h.slice(7) : url.searchParams.get('ficha') || '';
  if (!f) return null;
  const hf = hashFicha(f);
  const reg = config.fichas.find((x) => iguales(x.hash, hf));
  if (!reg) return null;
  const antes = reg.ultimoUso ? Date.parse(reg.ultimoUso) : 0;
  if (Date.now() - antes > 10 * 60 * 1000) { reg.ultimoUso = ahora(); guardarConfig(); }
  return reg;
}

// ---------- HTTP ----------
function responder(res, codigo, cuerpo) {
  const t = JSON.stringify(cuerpo);
  res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(t);
}
function leerCuerpo(req) {
  return new Promise((resolver, rechazar) => {
    let t = '';
    req.on('data', (c) => { t += c; if (t.length > 600000) { rechazar(err(413, 'Cuerpo demasiado grande')); req.destroy(); } });
    req.on('end', () => { try { resolver(t ? JSON.parse(t) : {}); } catch { rechazar(err(400, 'JSON no válido')); } });
    req.on('error', rechazar);
  });
}
function texto(v, max) { return typeof v === 'string' ? v.slice(0, max) : ''; }
function normalizarItem(b) {
  if (b.proveedor !== 'youtube') throw err(400, 'Proveedor no permitido');
  if (!/^[\w-]{11}$/.test(String(b.id || ''))) throw err(400, 'Identificador de video no válido');
  const d = Number(b.duracion);
  const m = typeof b.miniatura === 'string' && b.miniatura.startsWith('https://') && b.miniatura.length <= 400 ? b.miniatura : null;
  return {
    uid: crypto.randomUUID(), proveedor: 'youtube', id: b.id,
    titulo: texto(b.titulo, 200) || b.id, autor: texto(b.autor, 120),
    duracion: Number.isFinite(d) && d > 0 ? Math.round(d) : null, miniatura: m,
  };
}
const ACCIONES = ['pausa', 'reanudar', 'siguiente', 'anterior', 'ir'];

function nombreLista(v) {
  const n = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  if (!n || n.length > 80) throw err(400, 'El nombre debe tener entre 1 y 80 caracteres');
  return n;
}
function buscarLista(id) {
  const l = listas.listas.find((x) => x.id === id);
  if (!l) throw err(404, 'No encontré esa lista');
  return l;
}
const mismoVideo = (a, b) => a.proveedor === b.proveedor && a.id === b.id;
// Y5b: listas de la cuenta de YouTube. Se guardan en memoria 10 minutos (no en archivo); `refrescar=1` las vuelve a leer.
// Una lectura vacía o fallida no se guarda.
const ID_LISTA = /^[\w-]{2,64}$/;
const memoriaCuenta = new Map(); // 'cuenta' | 'l:<id>' -> { t, promesa }
function deMemoria(llave, refrescar, leer, vacia) {
  const c = memoriaCuenta.get(llave);
  if (!refrescar && c && Date.now() - c.t < 10 * 60 * 1000) return c.promesa;
  const promesa = Promise.resolve().then(leer);
  const entrada = { t: Date.now(), promesa };
  memoriaCuenta.set(llave, entrada);
  const olvidar = () => { if (memoriaCuenta.get(llave) === entrada) memoriaCuenta.delete(llave); };
  promesa.then((r) => { if (vacia(r)) olvidar(); }, olvidar);
  return promesa;
}
function proveedorConListas() {
  const prov = proveedores.youtube;
  if (!prov) throw err(502, 'Prometeo no tiene el navegador abierto');
  if (!prov.listasCuenta) throw err(501, 'Este proveedor no tiene listas de la cuenta');
  return prov;
}
async function listasDeCuenta(refrescar) {
  const prov = proveedorConListas();
  try {
    return await deMemoria('cuenta', refrescar, () => prov.listasCuenta(), (r) => !r.cuenta.length);
  } catch (e) {
    log(`Listas de la cuenta: ${corto(e)}`);
    throw err(502, 'YouTube no respondió. Intenta otra vez', corto(e));
  }
}
async function listaDeCuenta(id, refrescar) {
  if (!ID_LISTA.test(id)) throw err(400, 'Identificador de lista no válido');
  const prov = proveedorConListas();
  try {
    const r = await deMemoria(`l:${id}`, refrescar, () => prov.listaCuenta(id), (x) => !x.items.length);
    // El nombre que se ve en la vista principal manda si la página no dio uno.
    const resumen = memoriaCuenta.has('cuenta') ? (await memoriaCuenta.get('cuenta').promesa.catch(() => null))?.cuenta?.find((x) => x.id === id) : null;
    return { ...r, nombre: (r.nombre && r.nombre !== 'Lista de YouTube') ? r.nombre : (resumen?.nombre || r.nombre) };
  } catch (e) {
    log(`Lista ${id} de la cuenta: ${corto(e)}`);
    throw err(502, 'YouTube no respondió. Intenta otra vez', corto(e));
  }
}

function barajar(a) {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [r[i], r[j]] = [r[j], r[i]]; }
  return r;
}

async function manejar(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const origen = req.headers.origin;
  if (origen) {
    if (!config.origenes.includes(origen)) return responder(res, 403, { error: 'Origen no permitido' });
    res.setHeader('Access-Control-Allow-Origin', origen);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.headers['access-control-request-private-network']) res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (!url.pathname.startsWith('/api/')) return responder(res, 404, { error: 'No existe' });
  const ruta = url.pathname.slice(5);
  const ip = ipDe(req);

  if (req.method === 'GET' && ruta === 'salud') return responder(res, 200, { ok: true, version: VERSION });

  if (req.method === 'POST' && ruta === 'sesion') {
    if (bloqueado(ip)) return responder(res, 429, { error: 'Demasiados intentos; espera 15 minutos', detalle: 'bloqueado' });
    const b = await leerCuerpo(req);
    const clave = typeof b.clave === 'string' ? b.clave : '';
    if (!clave || !iguales(hashClave(clave, config.sal), config.claveHash)) {
      fallo(ip);
      log(`Clave incorrecta desde ${ip}`);
      if (bloqueado(ip)) return responder(res, 429, { error: 'Demasiados intentos; espera 15 minutos', detalle: 'bloqueado' });
      return responder(res, 401, { error: 'Clave incorrecta' });
    }
    intentos.delete(ip);
    const ficha = crypto.randomBytes(32).toString('hex');
    config.fichas.push({ hash: hashFicha(ficha), nombre: texto(b.nombre, 40) || 'dispositivo', creada: ahora(), ultimoUso: ahora() });
    guardarConfig();
    log(`Ficha nueva para «${texto(b.nombre, 40) || 'dispositivo'}»`);
    return responder(res, 200, { ficha });
  }

  // Rutas de la bandeja (solo con la ficha local de bandeja.token, que nunca sale de Prometeo).
  if (ruta.startsWith('local/')) {
    if (!iguales(req.headers['x-bandeja'] || '', fichaBandeja)) return responder(res, 401, { error: 'Solo la bandeja' });
    if (req.method === 'GET' && ruta === 'local/estado') return responder(res, 200, vistaBandeja());
    if (req.method === 'POST' && ruta === 'local/cerrar') {
      const b = await leerCuerpo(req);
      responder(res, 200, { ok: true });
      return cerrarAgente({ reanudar: b.reanudar === true });
    }
    if (req.method === 'POST' && ruta === 'local/ventana') {
      const b = await leerCuerpo(req);
      if (!['mostrar', 'ocultar'].includes(b.accion)) return responder(res, 400, { error: 'Acción no válida' });
      ventanaVisible = b.accion === 'mostrar';
      if (ctx) for (const p of ctx.pages()) await colocar(p, ventanaVisible).catch(() => {});
      emitir();
      return responder(res, 200, vistaBandeja());
    }
    return responder(res, 404, { error: 'No existe' });
  }

  if (!fichaDe(req, url)) return responder(res, 401, { error: 'Falta entrar con la clave', detalle: 'ficha no válida' });

  // Actualización del agente (la aplica la bandeja; el agente solo informa y deja el pedido).
  if (req.method === 'GET' && ruta === 'actualizacion') return responder(res, 200, infoActualizacion());
  if (req.method === 'POST' && ruta === 'actualizacion') {
    const info = infoActualizacion();
    if (info.estado === 'sin-bandeja') return responder(res, 409, { error: 'Prometeo no tiene la bandeja de la radio', detalle: 'sin-bandeja' });
    fs.mkdirSync(dActualizacion, { recursive: true });
    fs.writeFileSync(rPedido, ahora());
    log('Actualización pedida desde la app');
    return responder(res, 202, { ok: true });
  }

  if (req.method === 'GET' && ruta === 'estado') return responder(res, 200, vista());

  if (req.method === 'GET' && ruta === 'eventos') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
    });
    res.write(`event: estado\ndata: ${JSON.stringify(vista(true))}\n\n`);
    res.write(`event: siguientes\ndata: ${JSON.stringify(cargaSiguientes())}\n\n`);
    res.write(`event: listas\ndata: ${JSON.stringify(resumenListas())}\n\n`);
    clientes.add(res);
    req.on('close', () => clientes.delete(res));
    return;
  }

  if (req.method === 'GET' && ruta === 'buscar') {
    const nombre = url.searchParams.get('proveedor') || '';
    const q = (url.searchParams.get('q') || '').trim().slice(0, 120);
    if (nombre !== 'youtube') return responder(res, 400, { error: 'Proveedor no permitido' });
    if (!q) return responder(res, 400, { error: 'Escribe algo para buscar' });
    const prov = proveedores[nombre];
    if (!prov) throw err(502, 'Prometeo no tiene el navegador abierto');
    try {
      // Y9 (0.1.14): el proveedor devuelve { resultados, listas }; uno anterior devolvía solo los videos.
      const r = await prov.buscar(q);
      return responder(res, 200, Array.isArray(r) ? { resultados: r, listas: [] } : { resultados: r.resultados || [], listas: r.listas || [] });
    } catch (e) {
      throw err(502, 'YouTube no respondió. Intenta otra vez', corto(e));
    }
  }

  // Y4: inicio de YouTube (o de YouTube Music) con recomendaciones de la sesión del perfil de Edge.
  if (req.method === 'GET' && ruta === 'inicio') {
    const nombre = url.searchParams.get('proveedor') || '';
    const fuente = url.searchParams.get('fuente') || 'youtube';
    if (nombre !== 'youtube') return responder(res, 400, { error: 'Proveedor no permitido' });
    if (!['youtube', 'music'].includes(fuente)) return responder(res, 400, { error: 'Fuente no permitida' });
    const prov = proveedores[nombre];
    if (!prov) throw err(502, 'Prometeo no tiene el navegador abierto');
    if (!prov.inicio) throw err(501, 'Este proveedor no tiene inicio');
    try {
      return responder(res, 200, await prov.inicio(fuente, url.searchParams.get('refrescar') === '1'));
    } catch (e) {
      throw err(502, 'YouTube no respondió. Intenta otra vez', corto(e));
    }
  }

  // Y5a: listas propias (se guardan en el agente; las ven todos los dispositivos).
  if (req.method === 'GET' && ruta === 'listas') return responder(res, 200, resumenListas());
  const mGet = req.method === 'GET' && /^listas\/propia\/([\w-]+)$/.exec(ruta);
  if (mGet) return responder(res, 200, buscarLista(mGet[1]));

  // Y5b: listas de la cuenta de YouTube (solo leer).
  if (req.method === 'GET' && ruta === 'listas/cuenta') {
    return responder(res, 200, await listasDeCuenta(url.searchParams.get('refrescar') === '1'));
  }
  // Y9: una lista cualquiera de YouTube (la que salió en la búsqueda). Misma lectura y memoria que las de la cuenta.
  const mYoutube = req.method === 'GET' && /^listas\/youtube\/([^/]+)$/.exec(ruta);
  if (mYoutube) return responder(res, 200, await listaDeCuenta(decodeURIComponent(mYoutube[1]), url.searchParams.get('refrescar') === '1'));
  const mCuenta = req.method === 'GET' && /^listas\/cuenta\/([^/]+)$/.exec(ruta);
  if (mCuenta) return responder(res, 200, await listaDeCuenta(decodeURIComponent(mCuenta[1]), url.searchParams.get('refrescar') === '1'));

  if (req.method !== 'POST') return responder(res, 404, { error: 'No existe' });
  const b = await leerCuerpo(req);

  if (ruta === 'listas/propia') {
    const nombre = nombreLista(b.nombre);
    if (listas.listas.length >= MAX_LISTAS) throw err(409, `Ya tienes ${MAX_LISTAS} listas; borra alguna`);
    const items = [];
    if (b.items !== undefined) {
      if (!Array.isArray(b.items)) throw err(400, 'Las canciones deben ir en una lista');
      for (const x of b.items) {
        const it = normalizarItem(x || {});
        if (!items.some((y) => mismoVideo(y, it)) && items.length < MAX_ITEMS) items.push(it);
      }
    }
    const f = ahora();
    const l = { id: crypto.randomBytes(4).toString('hex'), nombre, creada: f, modificada: f, items };
    listas.listas.push(l);
    guardarListas();
    log(`Lista nueva «${nombre}» (${items.length} canciones)`);
    return responder(res, 200, l);
  }

  const mPost = /^listas\/propia\/([\w-]+)\/(renombrar|agregar|quitar|mover|borrar)$/.exec(ruta);
  if (mPost) {
    const l = buscarLista(mPost[1]);
    const toca = () => { l.modificada = ahora(); guardarListas(); };
    switch (mPost[2]) {
      case 'renombrar':
        l.nombre = nombreLista(b.nombre); toca();
        return responder(res, 200, l);
      case 'agregar': {
        const it = normalizarItem(b);
        if (l.items.some((y) => mismoVideo(y, it))) throw err(409, 'Ya está en esta lista');
        if (l.items.length >= MAX_ITEMS) throw err(409, `Una lista admite hasta ${MAX_ITEMS} canciones`);
        l.items.push(it); toca();
        return responder(res, 200, l);
      }
      case 'quitar': {
        const i = l.items.findIndex((x) => x.uid === b.uid);
        if (i >= 0) { l.items.splice(i, 1); toca(); }
        return responder(res, 200, l);
      }
      case 'mover': {
        const a = Number(b.a);
        if (!Number.isInteger(a)) throw err(400, 'Posición no válida');
        const i = l.items.findIndex((x) => x.uid === b.uid);
        if (i >= 0) {
          const [it] = l.items.splice(i, 1);
          l.items.splice(Math.max(0, Math.min(a, l.items.length)), 0, it);
          toca();
        }
        return responder(res, 200, l);
      }
      case 'borrar': {
        listas.listas.splice(listas.listas.indexOf(l), 1);
        papeleraListas.listas.push({ ...l, borrada: ahora() });
        escribirJSON(rListasPapelera, papeleraListas);
        guardarListas();
        log(`Lista «${l.nombre}» a la papelera`);
        return responder(res, 200, { ok: true });
      }
    }
  }

  if (ruta === 'listas/reproducir') {
    if (!['propia', 'cuenta', 'youtube'].includes(b.origen)) throw err(400, 'Origen no válido');
    if (!['ahora', 'final'].includes(b.modo)) throw err(400, 'Modo no válido');
    const deYoutube = b.origen !== 'propia';
    // De YouTube (la cuenta o una lista de la búsqueda) se usa lo mismo que la app vio (memoria de 10 minutos), no una lectura nueva.
    const l = deYoutube ? await listaDeCuenta(String(b.id || ''), false) : buscarLista(String(b.id || ''));
    if (!l.items.length) throw err(400, deYoutube ? 'YouTube no mostró canciones en esa lista' : 'La lista está vacía');
    // Y9: «Reproducir desde aquí»: `desde` es la posición de la canción con la que empieza; las anteriores no entran.
    let desde = 0;
    if (b.desde !== undefined && b.desde !== null) {
      desde = Number(b.desde);
      if (!Number.isInteger(desde) || desde < 0 || desde >= l.items.length) throw err(400, 'Esa canción ya no está en la lista');
      if (b.aleatorio === true) throw err(400, 'No se puede empezar en una canción y en orden aleatorio');
    }
    const orden = b.aleatorio === true ? barajar(l.items) : l.items.slice(desde);
    const nombreMarca = b.origen === 'youtube' && (!l.nombre || l.nombre === 'Lista de YouTube') && typeof b.nombre === 'string' && b.nombre.trim() ? b.nombre.replace(/\s+/g, ' ').trim().slice(0, 120) : l.nombre;
    const marca = { origen: b.origen, id: l.id, nombre: nombreMarca };
    // Cada canción entra a la cola con uid nuevo (la misma canción puede estar en la cola y en la lista).
    const nuevos = orden.map((x) => ({
      uid: crypto.randomUUID(), proveedor: x.proveedor, id: x.id, titulo: x.titulo, autor: x.autor,
      duracion: x.duracion, miniatura: x.miniatura, lista: marca,
    }));
    await enCola(async () => {
      if (b.modo === 'final') {
        const vacia = estado.cola.length === 0;
        estado.cola.push(...nuevos);
        if (vacia) { estado.indice = 0; await tocarActual(); } else { guardar(); emitir(); }
      } else {
        // «Reproducir»: se quita lo que faltaba por sonar (queda lo que suena, que pasa al historial al tocar la primera).
        const hay = estado.cola.length > 0;
        if (hay) estado.cola.splice(estado.indice + 1);
        estado.cola.push(...nuevos);
        estado.indice = hay ? estado.indice + 1 : 0;
        await tocarActual();
      }
    });
    log(`Lista ${b.origen === 'cuenta' ? 'de la cuenta ' : b.origen === 'youtube' ? 'de YouTube ' : ''}«${nombreMarca}»: ${b.modo === 'final' ? 'al final de la cola' : 'a reproducir'}${b.aleatorio === true ? ' (aleatorio)' : ''}${desde ? ` desde la ${desde + 1}` : ''}`);
    return responder(res, 200, vista());
  }

  if (ruta === 'reproducir') {
    const it = normalizarItem(b);
    await enCola(async () => {
      const pos = estado.cola.length ? estado.indice + 1 : 0;
      estado.cola.splice(pos, 0, it);
      estado.indice = pos;
      await tocarActual();
    });
    return responder(res, 200, vista());
  }

  if (ruta === 'cola/agregar') {
    const it = normalizarItem(b);
    await enCola(async () => {
      const vacia = estado.cola.length === 0;
      if (b.siguiente === true && !vacia) estado.cola.splice(estado.indice + 1, 0, it);
      else estado.cola.push(it);
      if (vacia) { estado.indice = 0; await tocarActual(); } else { guardar(); emitir(); }
    });
    return responder(res, 200, vista());
  }

  if (ruta === 'cola/quitar') {
    await enCola(async () => {
      const i = estado.cola.findIndex((x) => x.uid === b.uid);
      if (i < 0) return;
      const sonaba = !estado.pausado;
      estado.cola.splice(i, 1);
      if (i < estado.indice) { estado.indice--; guardar(); emitir(); return; }
      if (i > estado.indice) { guardar(); emitir(); return; }
      // se quitó el que está en turno
      if (estado.cola.length === 0) { estado.indice = 0; await tocarActual(); return; }
      if (i < estado.cola.length) {
        if (sonaba) await tocarActual(); else { estado.posicion = 0; guardar(); emitir(); }
      } else {
        estado.indice = estado.cola.length - 1; estado.pausado = true; estado.posicion = 0;
        await detenerTodo(); guardar(); emitir();
      }
    });
    return responder(res, 200, vista());
  }

  if (ruta === 'cola/mover') {
    const a = Number(b.a);
    if (!Number.isInteger(a)) throw err(400, 'Posición no válida');
    await enCola(async () => {
      const i = estado.cola.findIndex((x) => x.uid === b.uid);
      if (i < 0) return;
      const enTurno = actual()?.uid;
      const [it] = estado.cola.splice(i, 1);
      estado.cola.splice(Math.max(0, Math.min(a, estado.cola.length)), 0, it);
      if (enTurno) estado.indice = Math.max(0, estado.cola.findIndex((x) => x.uid === enTurno));
      guardar(); emitir();
    });
    return responder(res, 200, vista());
  }

  if (ruta === 'cola/vaciar') {
    await enCola(async () => { estado.cola = []; estado.indice = 0; await tocarActual(); });
    return responder(res, 200, vista());
  }

  if (ruta === 'control') {
    if (!ACCIONES.includes(b.accion)) throw err(400, 'Acción no válida');
    const s = Number(b.segundo);
    if (b.accion === 'ir' && !(Number.isFinite(s) && s >= 0)) throw err(400, 'Segundo no válido');
    await enCola(() => control(b.accion, s));
    return responder(res, 200, vista());
  }

  if (simulado && ruta === 'simulado/cambiar') {
    // Solo para pruebas con --simulado: imita a alguien que pone un video a mano en Prometeo.
    const id = String(b.id || '').padEnd(11, 'x').slice(0, 11);
    proveedores.youtube.cambiarAMano({ id, titulo: texto(b.titulo, 100) || id, autor: 'A mano', duracion: 30 });
    return responder(res, 200, { ok: true });
  }

  if (simulado && ruta === 'simulado/inicio') {
    // Solo para pruebas con --simulado: hace que el inicio falle o venga vacío.
    proveedores.youtube.modoInicio(['falla', 'vacio'].includes(b.modo) ? b.modo : 'normal');
    return responder(res, 200, { ok: true });
  }

  if (simulado && ruta === 'simulado/listas') {
    // Solo para pruebas con --simulado: hace que las listas de la cuenta fallen o vengan vacías; devuelve cuántas lecturas hubo.
    if (b.modo) proveedores.youtube.modoListas(['falla', 'vacio'].includes(b.modo) ? b.modo : 'normal');
    if (b.olvidar === true) memoriaCuenta.clear();
    return responder(res, 200, { ok: true, lecturas: proveedores.youtube.lecturasListas() });
  }

  if (ruta === 'ventana') {
    if (!['mostrar', 'ocultar'].includes(b.accion)) throw err(400, 'Acción no válida');
    if (!simulado) {
      if (!ctx) throw err(502, 'Prometeo no tiene el navegador abierto');
      ventanaVisible = b.accion === 'mostrar';
      for (const p of ctx.pages()) await colocar(p, ventanaVisible).catch(() => {});
    } else ventanaVisible = b.accion === 'mostrar';
    emitir();
    return responder(res, 200, vista());
  }

  return responder(res, 404, { error: 'No existe' });
}

const servidor = http.createServer((req, res) => {
  manejar(req, res).catch((e) => {
    const codigo = e.codigo || 500;
    if (codigo === 500) log(`Error interno: ${e.stack || e}`);
    if (!res.headersSent) responder(res, codigo, { error: e.codigo ? e.message : 'Error interno', detalle: e.detalle || '' });
    else res.end();
  });
});
servidor.listen(config.puerto, '127.0.0.1', () => {
  try { fs.writeFileSync(rToken, fichaBandeja); } catch (e) { log(`No pude escribir bandeja.token: ${corto(e)}`); }
  log(`Agente ${VERSION} escuchando en 127.0.0.1:${config.puerto}${simulado ? ' (simulado)' : ''}`);
});

if (simulado) {
  proveedores.youtube = crearSimulado({ log, alFinal: () => enCola(finDeVideo) });
  reanudarTrasActualizar();
} else {
  conectarEdge();
}

process.on('SIGINT', async () => {
  log('Cerrando');
  try { guardar(); } catch {}
  try { await ctx?.close(); } catch {}
  process.exit(0);
});
