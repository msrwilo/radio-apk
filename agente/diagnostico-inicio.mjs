// Diagnóstico de Y4: abre Edge (con el perfil del agente, a la vista), carga el inicio de YouTube y el de YouTube Music,
// corre la misma lectura que usa el agente y guarda lo que vio. Uso: diagnostico-inicio.cmd (con el agente CERRADO).
// Deja diagnostico-inicio-youtube.json, diagnostico-inicio-music.json y sus capturas .png: mándalos al chat de la radio.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { leerInicioEnPagina } from './proveedores/youtube.js';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const config = (() => { try { return JSON.parse(fs.readFileSync(path.join(aqui, 'config.json'), 'utf8')); } catch { return {}; } })();
const perfil = path.resolve(aqui, config.perfilEdge || 'perfil-edge');
const ctx = await chromium.launchPersistentContext(perfil, {
  channel: 'msedge', headless: false, viewport: { width: 1280, height: 900 }, ignoreDefaultArgs: ['--disable-extensions'],
});
const p = ctx.pages()[0] || (await ctx.newPage());
for (const fuente of ['youtube', 'music']) {
  const url = fuente === 'music' ? 'https://music.youtube.com/' : 'https://www.youtube.com/';
  console.log(`\n== ${fuente}: ${url}`);
  try {
    await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await p.waitForSelector(fuente === 'music' ? 'ytmusic-carousel-shelf-renderer, ytmusic-two-row-item-renderer' : 'ytd-rich-item-renderer, yt-lockup-view-model', { timeout: 15000 }).catch(() => console.log('(no apareció el selector esperado en 15 s)'));
    for (let i = 0; i < 2; i++) { await p.evaluate(() => window.scrollBy(0, 1800)); await p.waitForTimeout(700); }
    await p.evaluate(() => window.scrollTo(0, 0));
    const lectura = await p.evaluate(leerInicioEnPagina, fuente);
    const estructura = await p.evaluate(() => ({
      url: location.href, titulo: document.title,
      raizDatos: Object.keys(window.ytInitialData?.contents || {}),
      tarjetasYoutube: document.querySelectorAll('ytd-rich-item-renderer').length,
      lockups: document.querySelectorAll('yt-lockup-view-model').length,
      estantesMusic: document.querySelectorAll('ytmusic-carousel-shelf-renderer').length,
      itemsMusic: document.querySelectorAll('ytmusic-two-row-item-renderer').length,
      enlaces: document.querySelectorAll('a[href*="watch?v="]').length,
      sesionIniciada: !!document.querySelector('#avatar-btn, ytmusic-settings-button img, button[aria-label*="Cuenta de Google"]'),
      texto: (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 300),
    }));
    const salida = { fuente, via: lectura.diag?.via, diag: lectura.diag, estructura, secciones: lectura.secciones.map((s) => ({ titulo: s.titulo, n: s.items.length, primeros: s.items.slice(0, 3) })) };
    fs.writeFileSync(path.join(aqui, `diagnostico-inicio-${fuente}.json`), JSON.stringify(salida, null, 2));
    await p.screenshot({ path: path.join(aqui, `diagnostico-inicio-${fuente}.png`) });
    const total = lectura.secciones.reduce((a, s) => a + s.items.length, 0);
    console.log(`Videos leídos: ${total} en ${lectura.secciones.length} secciones (vía ${lectura.diag?.via}). Sesión iniciada: ${estructura.sesionIniciada}`);
    for (const s of lectura.secciones.slice(0, 4)) console.log(`  - ${s.titulo}: ${s.items.length}`);
  } catch (e) {
    console.log(`Falló: ${String(e?.message || e).slice(0, 200)}`);
  }
}
await ctx.close();
console.log('\nListo. Manda al chat de la radio los archivos diagnostico-inicio-*.json y .png');
