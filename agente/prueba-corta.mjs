// Prueba corta de la etapa 6 (TRD §5): Edge con perfil aparte, ventana fuera de pantalla, toca un video.
// Uso:
//   node prueba-corta.mjs --abrir-perfil              abre Edge visible para instalar el bloqueador (una vez)
//   node prueba-corta.mjs [--video=ID] [--minutos=10] [--visible]  abre Edge (oculto, o a la vista con --visible), toca el video y vigila
import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const perfil = path.join(aqui, 'perfil-edge');
const bitacora = path.join(aqui, 'prueba-corta.log');
const arg = (n, d) => (process.argv.find(a => a.startsWith(`--${n}=`)) || `--${n}=${d}`).split('=')[1];
const abrirPerfil = process.argv.includes('--abrir-perfil');
const visible = process.argv.includes('--visible'); // ventana a la vista, para poder usarla
const video = arg('video', 'jfKfPfyJRdk'); // transmisión en vivo de lofi; cambia con --video=ID
const minutos = Number(arg('minutos', 10));

const log = (o) => {
  const l = JSON.stringify({ t: new Date().toISOString(), ...o });
  console.log(l);
  fs.appendFileSync(bitacora, l + '\n');
};

if (abrirPerfil) {
  const ctx = await chromium.launchPersistentContext(perfil, {
    channel: 'msedge', headless: false, viewport: null, chromiumSandbox: true,
    ignoreDefaultArgs: ['--disable-extensions'],
  });
  const p = ctx.pages()[0] || await ctx.newPage();
  await p.goto('https://microsoftedge.microsoft.com/addons/Microsoft-Edge-Extensions-Home');
  console.log('Instala tu bloqueador de anuncios en esta ventana y luego CIERRA la ventana de Edge.');
  await new Promise(r => ctx.on('close', r));
  process.exit(0);
}

const ctx = await chromium.launchPersistentContext(perfil, {
  channel: 'msedge', headless: false, viewport: null, chromiumSandbox: true,
  ignoreDefaultArgs: ['--disable-extensions'],
  args: [
    ...(visible ? [] : ['--window-position=-32000,-32000']),
    '--autoplay-policy=no-user-gesture-required',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
  ],
});
const page = ctx.pages()[0] || await ctx.newPage();
await page.goto(`https://www.youtube.com/watch?v=${video}`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('video', { timeout: 30000 });
await page.evaluate(() => document.querySelector('video').play().catch(() => {}));

const cdp = await ctx.newCDPSession(page);
const leer = async () => {
  const v = await page.evaluate(() => {
    const e = document.querySelector('video');
    return {
      pausado: e.paused, seg: Math.round(e.currentTime * 10) / 10, listo: e.readyState,
      anuncio: !!document.querySelector('.ad-showing'),
      titulo: document.title.slice(0, 60),
    };
  });
  let ventana = null;
  try {
    const { windowId } = await cdp.send('Browser.getWindowForTarget');
    ventana = (await cdp.send('Browser.getWindowBounds', { windowId })).bounds;
  } catch {}
  return { ...v, extensiones: ctx.serviceWorkers().length, ventana };
};

log({ evento: 'inicio', video, minutos });
const lecturas = [];
const fin = Date.now() + minutos * 60000;
while (Date.now() < fin) {
  await new Promise(r => setTimeout(r, 15000));
  try { const l = await leer(); lecturas.push(l); log({ evento: 'lectura', ...l }); }
  catch (e) { log({ evento: 'error', mensaje: String(e).slice(0, 200) }); }
}
const primera = lecturas[0], ultima = lecturas.at(-1);
const resumen = {
  evento: 'resumen',
  avanzo: !!(primera && ultima && ultima.seg > primera.seg + 60),
  pausadoAlFinal: ultima?.pausado,
  lecturasConAnuncio: lecturas.filter(l => l.anuncio).length,
  lecturas: lecturas.length,
  extensionesDetectadas: ultima?.extensiones,
  ventanaFueraDePantalla: !!(ultima?.ventana && ultima.ventana.left < -1000),
  modoVisible: visible,
};
log(resumen);
await ctx.close();
