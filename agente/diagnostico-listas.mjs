// Diagnóstico de Y5b: abre Edge (con el perfil del agente, a la vista), carga las listas de la cuenta
// (https://www.youtube.com/feed/playlists) y la primera lista que encuentre, corre la misma lectura que usa el agente y
// guarda lo que vio. Uso: diagnostico-listas.cmd (con el agente CERRADO).
// Deja diagnostico-listas-cuenta.json, diagnostico-listas-una.json y sus capturas .png: mándalos al chat de la radio.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { leerListasCuentaEnPagina, leerListaEnPagina } from './proveedores/youtube.js';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const config = (() => { try { return JSON.parse(fs.readFileSync(path.join(aqui, 'config.json'), 'utf8')); } catch { return {}; } })();
const perfil = path.resolve(aqui, config.perfilEdge || 'perfil-edge');
const ctx = await chromium.launchPersistentContext(perfil, {
  channel: 'msedge', headless: false, viewport: { width: 1280, height: 900 }, ignoreDefaultArgs: ['--disable-extensions'],
});
const p = ctx.pages()[0] || (await ctx.newPage());
const estructura = () => p.evaluate(() => ({
  url: location.href, titulo: document.title,
  raizDatos: Object.keys(window.ytInitialData?.contents || {}),
  lockups: document.querySelectorAll('yt-lockup-view-model').length,
  gridPlaylist: document.querySelectorAll('ytd-grid-playlist-renderer').length,
  filasLista: document.querySelectorAll('ytd-playlist-video-renderer').length,
  enlacesLista: document.querySelectorAll('a[href*="list="]').length,
  sesionIniciada: !!document.querySelector('#avatar-btn, button[aria-label*="Cuenta de Google"], button[aria-label*="Google Account"]'),
  texto: (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 300),
}));

let primera = null;
console.log('\n== Listas de la cuenta: https://www.youtube.com/feed/playlists');
try {
  await p.goto('https://www.youtube.com/feed/playlists', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await p.waitForSelector('yt-lockup-view-model, ytd-rich-item-renderer, ytd-grid-playlist-renderer', { timeout: 15000 }).catch(() => console.log('(no apareció el selector esperado en 15 s)'));
  for (let i = 0; i < 3; i++) { await p.evaluate(() => window.scrollBy(0, 2400)); await p.waitForTimeout(600); }
  await p.evaluate(() => window.scrollTo(0, 0));
  const r = await p.evaluate(leerListasCuentaEnPagina);
  // Muestra de la forma real de los datos: el primer objeto que parezca una tarjeta de lista.
  const muestra = await p.evaluate(() => {
    let hallado = null;
    const buscar = (o, prof) => {
      if (hallado || !o || typeof o !== 'object' || prof > 22) return;
      if (Array.isArray(o)) { for (const x of o) buscar(x, prof + 1); return; }
      if (o.lockupViewModel || o.gridPlaylistRenderer || o.playlistRenderer) { hallado = o; return; }
      for (const k of Object.keys(o)) buscar(o[k], prof + 1);
    };
    buscar(window.ytInitialData?.contents, 0);
    return hallado ? JSON.stringify(hallado).slice(0, 6000) : null;
  });
  fs.writeFileSync(path.join(aqui, 'diagnostico-listas-cuenta.json'), JSON.stringify({ via: r.diag?.via, diag: r.diag, estructura: await estructura(), listas: r.listas, muestra }, null, 2));
  await p.screenshot({ path: path.join(aqui, 'diagnostico-listas-cuenta.png') });
  console.log(`Listas leídas: ${r.listas.length} (vía ${r.diag?.via}).`);
  for (const l of r.listas.slice(0, 8)) console.log(`  - ${l.nombre} (${l.id}): ${l.total ?? '?'} canciones`);
  primera = r.listas.find((l) => l.total !== 0) || r.listas[0] || null;
} catch (e) {
  console.log(`Falló: ${String(e?.message || e).slice(0, 200)}`);
}

if (primera) {
  console.log(`\n== Una lista: ${primera.nombre} (${primera.id})`);
  try {
    await p.goto(`https://www.youtube.com/playlist?list=${encodeURIComponent(primera.id)}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await p.waitForSelector('ytd-playlist-video-renderer, yt-lockup-view-model, ytd-alert-with-button-renderer', { timeout: 15000 }).catch(() => console.log('(no apareció el selector esperado en 15 s)'));
    const r1 = await p.evaluate(leerListaEnPagina);
    let r2 = null;
    if (r1.hayMas) {
      for (let i = 0; i < 6; i++) { await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await p.waitForTimeout(1200); }
      r2 = await p.evaluate(leerListaEnPagina);
      await p.evaluate(() => window.scrollTo(0, 0));
    }
    const muestra = await p.evaluate(() => {
      let hallado = null;
      const buscar = (o, prof) => {
        if (hallado || !o || typeof o !== 'object' || prof > 24) return;
        if (Array.isArray(o)) { for (const x of o) buscar(x, prof + 1); return; }
        if (o.playlistVideoRenderer || (o.lockupViewModel && o.lockupViewModel.contentId)) { hallado = o; return; }
        for (const k of Object.keys(o)) buscar(o[k], prof + 1);
      };
      buscar(window.ytInitialData?.contents, 0);
      return hallado ? JSON.stringify(hallado).slice(0, 6000) : null;
    });
    const r = r2 && r2.items.length > r1.items.length ? r2 : r1;
    fs.writeFileSync(path.join(aqui, 'diagnostico-listas-una.json'), JSON.stringify({
      id: primera.id, nombre: r.nombre, total: r.total, hayMas: r1.hayMas, leidasAlInicio: r1.items.length, leidasAlBajar: r2?.items.length ?? null,
      diag: r.diag, estructura: await estructura(), primeros: r.items.slice(0, 5), muestra,
    }, null, 2));
    await p.screenshot({ path: path.join(aqui, 'diagnostico-listas-una.png') });
    console.log(`Nombre: ${r.nombre}. Canciones leídas: ${r.items.length} (vía ${r.diag?.via}; saltadas ${r.diag?.saltados}). ¿Había más al bajar? ${r1.hayMas ? 'sí' : 'no'}`);
    for (const x of r.items.slice(0, 3)) console.log(`  - ${x.titulo} · ${x.autor} · ${x.duracionTexto || '?'}`);
  } catch (e) {
    console.log(`Falló: ${String(e?.message || e).slice(0, 200)}`);
  }
} else {
  console.log('\nNo hubo una lista para abrir.');
}
await ctx.close();
console.log('\nListo. Manda al chat de la radio los archivos diagnostico-listas-*.json y .png');
