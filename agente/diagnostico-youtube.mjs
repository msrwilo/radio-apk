// Diagnóstico de «a continuación» y recomendados contra YouTube REAL (Y2). Se corre en Prometeo, con el agente DETENIDO
// (comparten el perfil de Edge). Abre Edge a la vista, toca el primer resultado de una búsqueda, lee lo que lee el agente,
// pasa al siguiente video de YouTube y vuelve a leer. Escribe diagnostico-youtube.json y diagnostico-youtube.png.
// Uso: node diagnostico-youtube.mjs [--q=lofi]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { leerSiguientesEnPagina } from './proveedores/youtube.js';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const q = (process.argv.find((a) => a.startsWith('--q=')) || '--q=lofi').slice(4);
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const { chromium } = await import('playwright-core');
const ctx = await chromium.launchPersistentContext(path.join(aqui, 'perfil-edge'), {
  channel: 'msedge', headless: false, viewport: null, chromiumSandbox: true,
  ignoreDefaultArgs: ['--disable-extensions'],
  args: ['--autoplay-policy=no-user-gesture-required', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
});
const salida = { fecha: new Date().toISOString(), q, pasos: [] };
try {
  const p = ctx.pages()[0] || (await ctx.newPage());
  await p.goto(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await p.waitForSelector('a[href*="/watch?v="]', { timeout: 20000 });
  const href = await p.evaluate(() => [...document.querySelectorAll('a[href*="/watch?v="]')].map((a) => a.getAttribute('href')).find((h) => /[?&]v=[\w-]{11}/.test(h || '')));
  await p.goto(new URL(href, 'https://www.youtube.com').href, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await p.waitForSelector('video', { timeout: 20000 });

  const leer = async (nombre) => {
    await espera(5000);
    const info = await p.evaluate(() => {
      const f = document.querySelector('ytd-watch-flexy');
      const idVideo = (() => { try { return document.querySelector('#movie_player')?.getVideoData?.()?.video_id || new URLSearchParams(location.search).get('v'); } catch { return null; } })();
      const raizSec = window.ytInitialData?.contents?.twoColumnWatchNextResults;
      return {
        url: location.href, idVideo,
        ytInitialData_idVideo: window.ytInitialData?.currentVideoEndpoint?.watchEndpoint?.videoId || null,
        hayFlexy: !!f, flexyTieneData: !!f?.data, flexyClavesData: f?.data ? Object.keys(f.data).slice(0, 20) : null,
        flexyTieneResponse: !!f?.data?.response,
        flexy_idVideo: f?.data?.response?.currentVideoEndpoint?.watchEndpoint?.videoId || null,
        claves_twoColumnWatchNextResults: raizSec ? Object.keys(raizSec) : null,
        tieneAutoplay: !!raizSec?.autoplay,
        etiquetas: {
          'ytd-compact-video-renderer': document.querySelectorAll('ytd-compact-video-renderer').length,
          'yt-lockup-view-model': document.querySelectorAll('yt-lockup-view-model').length,
          'ytd-compact-autoplay-renderer': document.querySelectorAll('ytd-compact-autoplay-renderer').length,
          '#secondary a[watch]': document.querySelectorAll('#secondary a[href*="/watch?v="]').length,
        },
      };
    });
    const lectura = await p.evaluate(leerSiguientesEnPagina, info.idVideo || '');
    salida.pasos.push({ nombre, pagina: info, lectura });
    await p.screenshot({ path: path.join(aqui, `diagnostico-youtube-${salida.pasos.length}.png`) }).catch(() => {});
    console.log(`\n== ${nombre}`);
    console.log(`video ${info.idVideo} · continuación: ${lectura.continuacion ? `${lectura.continuacion.id} «${lectura.continuacion.titulo}»` : 'NO SE PUDO LEER'} · recomendados: ${lectura.recomendados.length} · vía: ${lectura.diag?.via} (${lectura.diag?.continuacionPor})`);
  };

  await leer('1. Video recién abierto (carga completa)');
  // Pasa al siguiente por la vía de YouTube (navegación interna: aquí ytInitialData suele quedarse viejo).
  const antes = salida.pasos[0].lectura.continuacion?.id;
  await p.evaluate(() => document.querySelector('.ytp-next-button')?.click());
  await espera(2000);
  await leer('2. Después de pulsar «siguiente» de YouTube (navegación interna)');
  const despues = salida.pasos[1].pagina.idVideo;
  salida.resumen = {
    pasoAlSiguienteEsperado: !!antes && despues === antes,
    ytInitialDataQuedoViejo: salida.pasos[1].pagina.ytInitialData_idVideo !== despues,
    continuacionDelVideoNuevo: !!salida.pasos[1].lectura.continuacion,
  };
  console.log('\nResumen:', salida.resumen);
} catch (e) {
  salida.error = String(e?.stack || e);
  console.log('ERROR:', e?.message || e);
} finally {
  fs.writeFileSync(path.join(aqui, 'diagnostico-youtube.json'), JSON.stringify(salida, null, 2));
  console.log('\nGuardado diagnostico-youtube.json. Mándalo junto con registro.log si algo falló.');
  await ctx.close().catch(() => {});
}
