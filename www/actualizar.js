// Actualización sola de la APK (etapa U, 3 dic 2026). Solo corre dentro de la APK; en el navegador no hace nada.
// Busca en GitHub la versión «apk-<n>» más nueva; si es mayor que la instalada, la baja en silencio (complemento nativo
// «Actualizador») y avisa. Android siempre pide un toque para instalar. Diseño: radio-flujo.md §8.1, radio-backend.md §6.
import { elegirOpcion, confirmar } from './ui-comun.js?v=1';

const API = 'https://api.github.com/repos/msrwilo/radio-apk/releases?per_page=30';
const CADA = 6 * 3600 * 1000;
const K_REVISADO = 'radio.actualizacion.revisado';
const K_POSPONER = 'radio.actualizacion.posponer';

export function crearActualizador({ toast, opciones }) {
  const C = window.Capacitor;
  const A = C && C.Plugins && C.Plugins.Actualizador;
  if (!A) return null;
  const leer = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const poner = (k, v) => { try { localStorage.setItem(k, String(v)); } catch { /* */ } };

  let instalada = 0;          // versionCode de esta APK
  let lista = null;           // { n, url, sha256, nombre, ruta? } de la versión nueva ya bajada
  let ocupado = false;

  // Renglón en la hoja de ajustes (el botón con el nombre del visual): «Versión 12 · Buscar actualización».
  const fila = document.createElement('div');
  fila.className = 'opt';
  fila.innerHTML = '<span>Versión de la app</span><div class="seg"><button type="button" class="on">…</button></div>';
  const boton = fila.querySelector('button');
  if (opciones) opciones.appendChild(fila);
  const pintar = (txt) => { boton.textContent = txt; };
  boton.addEventListener('click', e => { e.stopPropagation(); if (lista && lista.ruta) ofrecer(true); else buscar(true); });

  async function ultima() {
    const r = await fetch(API, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
    if (!r.ok) throw new Error('GitHub respondió ' + r.status);
    const rels = await r.json();
    let mejor = null;
    for (const v of rels) {
      const m = /^apk-(\d+)$/.exec(v.tag_name || '');
      if (!m || v.draft || v.prerelease) continue;
      const n = +m[1];
      const apk = (v.assets || []).find(a => a.name === `La-Fortaleza-Radio-${n}.apk`);
      const h = /sha256:\s*([0-9a-f]{64})/i.exec(v.body || '');
      if (apk && h && (!mejor || n > mejor.n)) mejor = { n, url: apk.browser_download_url, sha256: h[1].toLowerCase(), nombre: apk.name };
    }
    return mejor;
  }

  async function buscar(aMano = false) {
    if (ocupado) return;
    ocupado = true;
    try {
      if (aMano) pintar('Buscando…');
      const u = await ultima();
      poner(K_REVISADO, Date.now());
      if (!u || u.n <= instalada) { pintar(`${instalada} · al día`); if (aMano) toast('La app está al día', `Versión ${instalada}`); return; }
      pintar(`Bajando la ${u.n}…`);
      let bajando = true;   // un aviso de avance que llegue tarde no debe pisar «Instalar la …»
      const quita = await A.addListener('avance', a => { if (bajando && a.total > 0) pintar(`Bajando la ${u.n}… ${Math.round(100 * a.bajado / a.total)} %`); });
      try { lista = { ...u, ...(await A.descargar({ url: u.url, sha256: u.sha256, nombre: u.nombre })) }; }
      finally { bajando = false; quita && quita.remove && quita.remove(); }
      pintar(`Instalar la ${u.n}`);
      if (aMano || String(u.n) !== leer(K_POSPONER)) ofrecer(aMano);
    } catch (e) {
      pintar(`${instalada} · Buscar actualización`);
      if (aMano) toast('No pude buscar la versión nueva', (e && e.message) || '¿Hay internet?');
    } finally { ocupado = false; }
  }

  // ---- Launcher del coche (Alduin): el launcher no tiene red en esta ROM, asi que la radio lo actualiza ----
  const PAQ_LAUNCHER = 'com.lafortalezaceramica.launcher';
  let listaLauncher = null;
  async function buscarLauncher() {
    try {
      const inst = Number((await A.versionDe({ paquete: PAQ_LAUNCHER })).codigo) || 0;
      if (!inst) return;   // este equipo no tiene el launcher
      const r = await fetch(API, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
      if (!r.ok) return;
      let mejor = null;
      for (const v of await r.json()) {
        const m = /^launcher-(\d+)$/.exec(v.tag_name || '');
        if (!m || v.draft || v.prerelease) continue;
        const n = +m[1];
        const apk = (v.assets || []).find(a => a.name === `FortalezaLauncher-${n}.apk`);
        const h = /sha256:\s*([0-9a-f]{64})/i.exec(v.body || '');
        if (apk && h && (!mejor || n > mejor.n)) mejor = { n, url: apk.browser_download_url, sha256: h[1].toLowerCase(), nombre: apk.name };
      }
      if (!mejor || mejor.n <= inst) return;
      listaLauncher = { ...mejor, ...(await A.descargar({ url: mejor.url, sha256: mejor.sha256, nombre: mejor.nombre })) };
      if (String(mejor.n) === leer('radio.actualizacion.posponer.launcher')) return;
      const op = await elegirOpcion({
        titulo: 'Versión nueva del launcher del coche',
        opciones: [
          { id: 'instalar', texto: `Instalar el launcher ${mejor.n}`, sub: `Tienes el ${inst}. Android pide un toque en «Actualizar».`, icono: 'actualizar' },
          { id: 'despues', texto: 'Después', sub: 'Te lo vuelve a ofrecer al abrir la radio', icono: 'cerrar' }
        ]
      });
      if (op !== 'instalar') { poner('radio.actualizacion.posponer.launcher', mejor.n); return; }
      let { permitido } = await A.puedeInstalar();
      if (!permitido) ({ permitido } = await A.abrirPermiso());
      if (!permitido) { toast('Sin permiso', 'Activa «Permitir de esta fuente» para la radio'); return; }
      await A.instalar({ ruta: listaLauncher.ruta });
    } catch (e) { /* sin internet o sin launcher: se intenta en la siguiente revision */ }
  }

  async function ofrecer() {
    if (!lista || !lista.ruta) return;
    const op = await elegirOpcion({
      titulo: 'Versión nueva de la app',
      opciones: [
        { id: 'instalar', texto: `Instalar la versión ${lista.n}`, sub: `Tienes la ${instalada}. Android pide un toque en «Actualizar».`, icono: 'actualizar' },
        { id: 'despues', texto: 'Después', sub: 'Queda en Ajustes › Versión de la app', icono: 'cerrar' }
      ]
    });
    if (op !== 'instalar') { poner(K_POSPONER, lista.n); return; }
    try {
      let { permitido } = await A.puedeInstalar();
      if (!permitido) {
        const si = await confirmar({ titulo: 'Falta un permiso (solo la primera vez)', texto: 'Android abrirá un ajuste: activa «Permitir de esta fuente» para La Fortaleza Radio y vuelve con la flecha de atrás.', boton: 'Abrir el ajuste' });
        if (!si) return;
        ({ permitido } = await A.abrirPermiso());
        if (!permitido) { toast('Sin permiso', 'La versión nueva queda lista para cuando lo actives'); return; }
      }
      await A.instalar({ ruta: lista.ruta });
    } catch (e) { toast('No se pudo instalar', (e && e.message) || ''); }
  }

  (async () => {
    try { instalada = Number((await A.version()).codigo) || 0; } catch { instalada = 0; }
    pintar(`${instalada} · Buscar actualización`);
    setTimeout(() => buscar(false), 4000);   // al abrir la app (una consulta a GitHub; el límite es 60 por hora)
    setInterval(() => buscar(false), CADA);
    setTimeout(buscarLauncher, 20000);
    setInterval(buscarLauncher, CADA);
  })();
  return { buscar };
}
