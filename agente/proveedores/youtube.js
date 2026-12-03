// Proveedor de YouTube (TRD §5). Es la parte frágil: si YouTube cambia su página, se ajusta aquí.
// Pestaña A: reproductor (watch?v=ID). Pestaña B: buscador (results?search_query=Q).
const ID = /^[\w-]{11}$/;
const LIMITE_LISTA = 500; // Y5b: canciones que se leen de una lista de la cuenta

const aSeg = (t) => {
  if (!t) return null;
  const p = String(t).split(':').map(Number);
  if (p.some((n) => Number.isNaN(n))) return null;
  return p.reduce((a, n) => a * 60 + n, 0);
};

// ---------- Y2: «a continuación» y recomendados ----------
// Se ejecuta DENTRO de la página del video (por eso no usa nada de afuera). Se exporta para poder probarla con datos de ejemplo.
// Devuelve { continuacion, recomendados, diag }. Nunca lanza: si no puede leer, devuelve listas vacías y el diagnóstico.
//
// ATENCIÓN: escrita sin poder abrir YouTube real (23 nov 2026). Las formas de los datos salen de la forma conocida de la
// página («compactVideoRenderer», «lockupViewModel», «autoplay.sets») y NO están verificadas. Si falla, el agente deja
// el diagnóstico en registro.log y diagnostico-siguientes.png, y `diagnostico-youtube.mjs` vuelca la estructura real.
export function leerSiguientesEnPagina(idActual) {
  const ID11 = /^[\w-]{11}$/;
  const durTxt = /^\d{1,2}(:\d{2}){1,2}$/;
  const diag = { idActual, fuentes: [], via: null };
  const txt = (t) => {
    if (!t) return '';
    if (typeof t === 'string') return t;
    if (t.simpleText) return t.simpleText;
    if (t.content) return t.content;
    if (Array.isArray(t.runs)) return t.runs.map((r) => r.text || '').join('');
    return '';
  };
  const duracionEn = (o, prof = 0) => {
    if (!o || prof > 12) return null;
    if (typeof o === 'string') return durTxt.test(o.trim()) ? o.trim() : null;
    if (typeof o !== 'object') return null;
    for (const k of Object.keys(o)) { const r = duracionEn(o[k], prof + 1); if (r) return r; }
    return null;
  };
  const ultimaMiniatura = (arr) => (Array.isArray(arr) && arr.length ? arr[arr.length - 1]?.url || null : null);

  // Saca los videos de un trozo de datos. `autoId` = el que va dentro de «compactAutoplayRenderer» (forma antigua del siguiente).
  function extraer(raiz) {
    const lista = [];
    const vistos = new Set();
    let autoId = null;
    const agregar = (o, esAuto) => {
      if (!o.id || !ID11.test(o.id) || !o.titulo || o.id === idActual) return;
      if (esAuto && !autoId) autoId = o.id;
      if (vistos.has(o.id)) return;
      vistos.add(o.id); lista.push(o);
    };
    const recorrer = (o, prof, esAuto) => {
      if (!o || typeof o !== 'object' || prof > 16) return;
      if (Array.isArray(o)) { for (const x of o) recorrer(x, prof + 1, esAuto); return; }
      const c = o.compactVideoRenderer;
      if (c && c.videoId) {
        agregar({
          id: c.videoId,
          titulo: txt(c.title),
          autor: txt(c.longBylineText) || txt(c.shortBylineText),
          duracionTexto: txt(c.lengthText) || duracionEn(c.thumbnailOverlays),
          miniatura: ultimaMiniatura(c.thumbnail?.thumbnails),
        }, esAuto);
      }
      const l = o.lockupViewModel;
      if (l && l.contentId && (!l.contentType || /VIDEO/.test(l.contentType))) {
        const m = l.metadata?.lockupMetadataViewModel;
        const filas = m?.metadata?.contentMetadataViewModel?.metadataRows || [];
        agregar({
          id: l.contentId,
          titulo: txt(m?.title),
          autor: filas[0]?.metadataParts?.[0]?.text?.content || '',
          duracionTexto: duracionEn(l.contentImage),
          miniatura: ultimaMiniatura(l.contentImage?.thumbnailViewModel?.image?.sources),
        }, esAuto);
      }
      for (const k of Object.keys(o)) recorrer(o[k], prof + 1, esAuto || k === 'compactAutoplayRenderer');
    };
    recorrer(raiz, 0, false);
    return { lista, autoId };
  }

  // Id del video que YouTube pondría después (forma: autoplay.autoplay.sets[].autoplayVideo.watchEndpoint.videoId).
  function idAutoplay(w) {
    try {
      for (const s of w?.autoplay?.autoplay?.sets || []) {
        const id = s?.autoplayVideo?.watchEndpoint?.videoId || s?.autoplayVideo?.commandMetadata?.webCommandMetadata?.url?.match(/[?&]v=([\w-]{11})/)?.[1];
        if (id && ID11.test(id)) return id;
      }
    } catch {}
    return null;
  }

  let resultado = null;
  try {
    // 1) Datos de la página. Los de «window.ytInitialData» solo valen si son del video actual: cuando YouTube cambia de
    //    video por su cuenta no los recarga. Los del elemento «ytd-watch-flexy» sí se actualizan.
    const flexy = document.querySelector('ytd-watch-flexy');
    const candidatos = [
      ['flexy.data.response', () => flexy?.data?.response, false],
      ['flexy.data', () => flexy?.data, false],
      ['ytInitialData', () => window.ytInitialData, true],
    ];
    for (const [nombre, dame, exigeId] of candidatos) {
      const f = { nombre, tiene: false, fresco: null, n: 0 };
      diag.fuentes.push(f);
      let d = null;
      try { d = dame(); } catch {}
      const w = d?.contents?.twoColumnWatchNextResults;
      f.tiene = !!w;
      if (!w) continue;
      const idDatos = d?.currentVideoEndpoint?.watchEndpoint?.videoId || null;
      f.fresco = idDatos ? idDatos === idActual : null;
      if (f.fresco === false || (exigeId && f.fresco !== true)) continue;
      const { lista, autoId } = extraer(w.secondaryResults);
      f.n = lista.length;
      if (!lista.length) continue;
      const idAuto = idAutoplay(w) || autoId;
      resultado = { lista, idAuto, via: nombre };
      break;
    }
    // 2) Plan B: la página ya dibujada (siempre está al día). Enlaces a videos del lateral.
    if (!resultado) {
      const f = { nombre: 'DOM', tiene: false, fresco: true, n: 0 };
      diag.fuentes.push(f);
      const raiz = document.querySelector('#secondary') || document.querySelector('ytd-watch-next-secondary-results-renderer');
      f.tiene = !!raiz;
      const lista = [];
      const vistos = new Set();
      let idAuto = null;
      if (raiz) {
        for (const a of raiz.querySelectorAll('a[href*="/watch?v="]')) {
          const m = (a.getAttribute('href') || '').match(/[?&]v=([\w-]{11})/);
          if (!m || m[1] === idActual || vistos.has(m[1])) continue;
          const caja = a.closest('ytd-compact-video-renderer, yt-lockup-view-model, ytd-compact-autoplay-renderer') || a.parentElement;
          const t = (caja?.querySelector('#video-title')?.textContent || a.getAttribute('title') || a.getAttribute('aria-label') || a.textContent || '').trim().replace(/\s+/g, ' ');
          if (!t || durTxt.test(t)) continue;
          vistos.add(m[1]);
          if (!idAuto && caja?.closest?.('ytd-compact-autoplay-renderer')) idAuto = m[1];
          lista.push({
            id: m[1], titulo: t.slice(0, 200),
            autor: (caja?.querySelector('ytd-channel-name a, ytd-channel-name, .yt-content-metadata-view-model-wiz__metadata-text')?.textContent || '').trim(),
            duracionTexto: duracionEn(caja?.innerText?.split('\n')) || null,
            miniatura: caja?.querySelector('img')?.src || null,
          });
        }
      }
      f.n = lista.length;
      if (lista.length) resultado = { lista, idAuto, via: 'DOM' };
    }
  } catch (e) {
    diag.error = String(e && e.message || e).slice(0, 160);
  }
  if (!resultado) {
    try {
      diag.pagina = {
        url: location.href, titulo: document.title,
        secundario: !!document.querySelector('#secondary'),
        enlaces: document.querySelectorAll('a[href*="/watch?v="]').length,
        raizDatos: Object.keys(window.ytInitialData?.contents || {}),
      };
    } catch {}
    return { continuacion: null, recomendados: [], diag };
  }
  diag.via = resultado.via;
  // La continuación: el que YouTube marca como siguiente; si no lo marca, el primero del lateral (se avisa en el diagnóstico).
  let cont = resultado.idAuto ? resultado.lista.find((x) => x.id === resultado.idAuto) : null;
  if (!cont) { cont = resultado.lista[0]; diag.continuacionPor = 'primero'; } else diag.continuacionPor = 'autoplay';
  return {
    continuacion: cont,
    recomendados: resultado.lista.filter((x) => x.id !== cont.id).slice(0, 20),
    diag,
  };
}

// Normaliza un elemento leído de la página al formato del agente. null si no sirve.
const normItem = (o) => (o && ID.test(o.id) && o.titulo ? {
  proveedor: 'youtube', id: o.id, titulo: o.titulo.slice(0, 200), autor: (o.autor || '').slice(0, 120),
  duracion: aSeg(o.duracionTexto),
  miniatura: o.miniatura && o.miniatura.startsWith('https://') && o.miniatura.length <= 400 ? o.miniatura : `https://i.ytimg.com/vi/${o.id}/hqdefault.jpg`,
} : null);

// ---------- Y4: inicio de YouTube / YouTube Music ----------
// Se ejecuta DENTRO de la página de inicio (por eso no usa nada de afuera). Se exporta para poder probarla con datos de ejemplo.
// `fuente`: 'youtube' (www.youtube.com) o 'music' (music.youtube.com). Devuelve { secciones: [{ titulo, items }], diag }. Nunca lanza.
//
// ATENCIÓN: escrita sin poder abrir YouTube real (23 nov 2026). Las formas de los datos salen de la forma conocida de la
// página («richItemRenderer», «videoRenderer», «lockupViewModel», «ytmusic-carousel-shelf-renderer») y NO están verificadas.
// Si falla, el agente deja el diagnóstico en registro.log y diagnostico-inicio.png; `diagnostico-inicio.mjs` vuelca la estructura real.
export function leerInicioEnPagina(fuente) {
  const ID11 = /^[\w-]{11}$/;
  const durTxt = /^\d{1,2}(:\d{2}){1,2}$/;
  const diag = { fuente, via: null, intentos: [] };
  const txt = (t) => {
    if (!t) return '';
    if (typeof t === 'string') return t;
    if (t.simpleText) return t.simpleText;
    if (t.content) return t.content;
    if (Array.isArray(t.runs)) return t.runs.map((r) => r.text || '').join('');
    return '';
  };
  const duracionEn = (o, prof = 0) => {
    if (!o || prof > 12) return null;
    if (typeof o === 'string') return durTxt.test(o.trim()) ? o.trim() : null;
    if (typeof o !== 'object') return null;
    for (const k of Object.keys(o)) { const r = duracionEn(o[k], prof + 1); if (r) return r; }
    return null;
  };
  const ultimaMiniatura = (arr) => (Array.isArray(arr) && arr.length ? arr[arr.length - 1]?.url || null : null);
  const limpio = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const vistos = new Set();
  const secciones = [];
  const nueva = (titulo) => { const s = { titulo: limpio(titulo) || 'Recomendado para ti', items: [] }; secciones.push(s); return s; };
  const agregar = (sec, o) => {
    if (!o || !o.id || !ID11.test(o.id) || !o.titulo || vistos.has(o.id)) return;
    vistos.add(o.id); sec.items.push(o);
  };

  // 1) Datos de la página (youtube.com): los videos del inicio, en las dos formas que usa YouTube.
  function porDatos() {
    const raiz = window.ytInitialData?.contents;
    if (!raiz) return;
    const sec = nueva('Recomendado para ti');
    const recorrer = (o, prof) => {
      if (!o || typeof o !== 'object' || prof > 18) return;
      if (Array.isArray(o)) { for (const x of o) recorrer(x, prof + 1); return; }
      const v = o.videoRenderer;
      if (v && v.videoId) {
        agregar(sec, {
          id: v.videoId, titulo: txt(v.title),
          autor: txt(v.ownerText) || txt(v.longBylineText) || txt(v.shortBylineText),
          duracionTexto: txt(v.lengthText) || duracionEn(v.thumbnailOverlays),
          miniatura: ultimaMiniatura(v.thumbnail?.thumbnails),
        });
      }
      const l = o.lockupViewModel;
      if (l && l.contentId && (!l.contentType || /VIDEO/.test(l.contentType))) {
        const m = l.metadata?.lockupMetadataViewModel;
        const filas = m?.metadata?.contentMetadataViewModel?.metadataRows || [];
        agregar(sec, {
          id: l.contentId, titulo: txt(m?.title),
          autor: filas[0]?.metadataParts?.[0]?.text?.content || '',
          duracionTexto: duracionEn(l.contentImage),
          miniatura: ultimaMiniatura(l.contentImage?.thumbnailViewModel?.image?.sources),
        });
      }
      for (const k of Object.keys(o)) recorrer(o[k], prof + 1);
    };
    recorrer(raiz, 0);
    if (!sec.items.length) secciones.pop();
  }

  // 2) La página ya dibujada. YouTube: tarjetas del inicio. YouTube Music: estantes («carruseles»).
  const idDe = (a) => (a.getAttribute('href') || '').match(/[?&]v=([\w-]{11})/)?.[1] || null;
  function domYoutube() {
    const sec = nueva('Recomendado para ti');
    for (const a of document.querySelectorAll('ytd-rich-item-renderer a[href*="/watch?v="], yt-lockup-view-model a[href*="/watch?v="]')) {
      const id = idDe(a);
      if (!id) continue;
      const caja = a.closest('ytd-rich-item-renderer, yt-lockup-view-model') || a.parentElement;
      const t = limpio(caja?.querySelector('#video-title')?.textContent || a.getAttribute('title') || a.getAttribute('aria-label') || a.textContent);
      if (!t || durTxt.test(t)) continue;
      agregar(sec, {
        id, titulo: t.slice(0, 200),
        autor: limpio(caja?.querySelector('ytd-channel-name a, ytd-channel-name, .yt-content-metadata-view-model-wiz__metadata-text')?.textContent),
        duracionTexto: duracionEn(caja?.innerText?.split('\n')) || null,
        miniatura: caja?.querySelector('img')?.src || null,
      });
    }
    if (!sec.items.length) secciones.pop();
  }
  function domMusic() {
    const estantes = document.querySelectorAll('ytmusic-carousel-shelf-renderer, ytmusic-shelf-renderer, ytmusic-immersive-carousel-shelf-renderer');
    for (const e of estantes) {
      const titulo = limpio(e.querySelector('.title, h2, yt-formatted-string.title')?.textContent);
      const sec = nueva(titulo);
      for (const t of e.querySelectorAll('ytmusic-two-row-item-renderer, ytmusic-responsive-list-item-renderer, ytmusic-player-queue-item')) {
        const a = [...t.querySelectorAll('a[href*="watch?v="]')][0];
        const id = a && idDe(a);
        if (!id) continue; // álbumes y listas sin video: se descartan
        const nombre = limpio(t.querySelector('.title, yt-formatted-string.title, .title-column')?.textContent || a.getAttribute('title') || a.getAttribute('aria-label'));
        const sub = limpio(t.querySelector('.subtitle, .secondary-flex-columns')?.textContent);
        const partes = sub.split('•').map((x) => x.trim()).filter(Boolean);
        const img = t.querySelector('img');
        agregar(sec, {
          id, titulo: nombre.slice(0, 200),
          autor: (partes.find((x) => !/^(Canción|Video|Sencillo|Álbum|EP|Song|Single|Album)$/i.test(x)) || '').slice(0, 120),
          duracionTexto: duracionEn(t.innerText?.split('\n')) || null,
          miniatura: img && img.src && img.src.startsWith('https://') ? img.src : null,
        });
      }
      if (!sec.items.length) secciones.pop();
    }
  }

  const intentos = fuente === 'music' ? [['DOM-music', domMusic], ['datos', porDatos]] : [['datos', porDatos], ['DOM', domYoutube]];
  for (const [nombre, fn] of intentos) {
    const antes = secciones.length;
    try { fn(); } catch (e) { diag.error = String(e && e.message || e).slice(0, 160); }
    const n = secciones.slice(antes).reduce((a, s) => a + s.items.length, 0);
    diag.intentos.push({ nombre, n });
    if (n) { diag.via = nombre; break; }
  }
  if (!diag.via) {
    try {
      diag.pagina = {
        url: location.href, titulo: document.title,
        enlaces: document.querySelectorAll('a[href*="watch?v="]').length,
        estantes: document.querySelectorAll('ytmusic-carousel-shelf-renderer').length,
        tarjetas: document.querySelectorAll('ytd-rich-item-renderer').length,
        raizDatos: Object.keys(window.ytInitialData?.contents || {}),
        texto: (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 160),
      };
    } catch {}
  }
  return { secciones: secciones.filter((s) => s.items.length), diag };
}

// ---------- Y5b: listas de la cuenta de YouTube (solo leer) ----------
// Se ejecutan DENTRO de la página (por eso no usan nada de afuera). Se exportan para poder probarlas con datos de ejemplo.
//
// ATENCIÓN: escritas sin poder abrir YouTube real (23 nov 2026). Las formas de los datos salen de la forma conocida de la
// página («lockupViewModel» con contentType de lista, «gridPlaylistRenderer», «playlistVideoRenderer») y NO están
// verificadas. Si fallan, el agente deja el diagnóstico en registro.log y diagnostico-listas.png; `diagnostico-listas.mjs`
// vuelca la estructura real.

// https://www.youtube.com/feed/playlists → { listas: [{ id, nombre, total, miniatura }], diag }. Nunca lanza.
export function leerListasCuentaEnPagina() {
  const IDL = /^[\w-]{2,64}$/;
  const diag = { via: null, intentos: [] };
  const txt = (t) => {
    if (!t) return '';
    if (typeof t === 'string') return t;
    if (t.simpleText) return t.simpleText;
    if (t.content) return t.content;
    if (Array.isArray(t.runs)) return t.runs.map((r) => r.text || '').join('');
    return '';
  };
  const limpio = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  // «12 videos», «1 video», «1,234 canciones», «Sin videos»: el primer texto con forma de conteo dentro del objeto.
  const reTotal = /^(\d[\d.,\s]*)\s+(videos?|canciones?|songs?|elementos?)\b/i;
  const totalEn = (o, prof = 0) => {
    if (!o || prof > 14) return null;
    if (typeof o === 'string') { const m = reTotal.exec(o.trim()); return m ? Number(m[1].replace(/[^\d]/g, '')) : (/^sin videos/i.test(o.trim()) ? 0 : null); }
    if (typeof o !== 'object') return null;
    for (const k of Object.keys(o)) { const r = totalEn(o[k], prof + 1); if (r !== null) return r; }
    return null;
  };
  const primeraUrl = (o, prof = 0) => {
    if (!o || prof > 14 || typeof o !== 'object') return null;
    if (Array.isArray(o.sources) && o.sources.length) return o.sources[o.sources.length - 1]?.url || null;
    if (Array.isArray(o.thumbnails) && o.thumbnails.length) return o.thumbnails[o.thumbnails.length - 1]?.url || null;
    for (const k of Object.keys(o)) { const r = primeraUrl(o[k], prof + 1); if (r) return r; }
    return null;
  };
  // Las mezclas automáticas (RD…) no son listas guardadas: su página no existe como lista. Se descartan.
  const valida = (id) => IDL.test(id || '') && !/^RD/.test(id);
  const listas = [];
  const vistos = new Set();
  const agregar = (o) => {
    if (!o || !valida(o.id) || !o.nombre || vistos.has(o.id)) return;
    vistos.add(o.id);
    listas.push({ id: o.id, nombre: limpio(o.nombre).slice(0, 120), total: Number.isFinite(o.total) ? o.total : null, miniatura: o.miniatura || null });
  };

  // 1) Datos de la página.
  function porDatos() {
    const raiz = window.ytInitialData?.contents;
    if (!raiz) return;
    const recorrer = (o, prof) => {
      if (!o || typeof o !== 'object' || prof > 22) return;
      if (Array.isArray(o)) { for (const x of o) recorrer(x, prof + 1); return; }
      const l = o.lockupViewModel;
      if (l && l.contentId && /PLAYLIST|PODCAST|ALBUM/.test(l.contentType || '')) {
        const m = l.metadata?.lockupMetadataViewModel;
        agregar({ id: l.contentId, nombre: txt(m?.title), total: totalEn(l.contentImage) ?? totalEn(m?.metadata), miniatura: primeraUrl(l.contentImage) });
      }
      const g = o.gridPlaylistRenderer || o.playlistRenderer || o.compactPlaylistRenderer;
      if (g && g.playlistId) {
        agregar({ id: g.playlistId, nombre: txt(g.title), total: Number(g.videoCount) || totalEn(txt(g.videoCountText)) || totalEn(txt(g.videoCountShortText)) || totalEn(g.thumbnailOverlays), miniatura: primeraUrl(g.thumbnail || g.thumbnailRenderer) });
      }
      for (const k of Object.keys(o)) recorrer(o[k], prof + 1);
    };
    recorrer(raiz, 0);
  }
  // 2) La página dibujada: cualquier tarjeta con enlace a una lista.
  function porDom() {
    for (const a of document.querySelectorAll('a[href*="list="]')) {
      const id = (a.getAttribute('href') || '').match(/[?&]list=([\w-]+)/)?.[1];
      if (!valida(id)) continue;
      const caja = a.closest('ytd-rich-item-renderer, yt-lockup-view-model, ytd-grid-playlist-renderer, ytd-playlist-renderer') || a.parentElement;
      const nombre = limpio(caja?.querySelector('h3, #video-title, .yt-lockup-metadata-view-model-wiz__title, [title]')?.textContent || a.getAttribute('title') || a.getAttribute('aria-label'));
      if (!nombre) continue;
      const img = caja?.querySelector('img');
      agregar({ id, nombre, total: totalEn((caja?.innerText || '').split('\n')), miniatura: img && img.src && img.src.startsWith('https://') ? img.src : null });
    }
  }

  for (const [nombre, fn] of [['datos', porDatos], ['DOM', porDom]]) {
    const antes = listas.length;
    try { fn(); } catch (e) { diag.error = String(e && e.message || e).slice(0, 160); }
    diag.intentos.push({ nombre, n: listas.length - antes });
    if (listas.length > antes && !diag.via) { diag.via = nombre; break; }
  }
  if (!diag.via) {
    try {
      diag.pagina = {
        url: location.href, titulo: document.title,
        enlacesLista: document.querySelectorAll('a[href*="list="]').length,
        lockups: document.querySelectorAll('yt-lockup-view-model').length,
        raizDatos: Object.keys(window.ytInitialData?.contents || {}),
        sesionIniciada: !!document.querySelector('#avatar-btn, button[aria-label*="Cuenta de Google"], button[aria-label*="Google Account"]'),
        texto: (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 200),
      };
    } catch {}
  }
  return { listas, diag };
}

// https://www.youtube.com/playlist?list=<id> → { nombre, total, items: [{ id, titulo, autor, duracionTexto, miniatura }], hayMas, diag }.
// `items` en el orden de la lista, sin Shorts ni videos privados o borrados. `hayMas`: YouTube tiene más al bajar. Nunca lanza.
export function leerListaEnPagina() {
  const ID11 = /^[\w-]{11}$/;
  const durTxt = /^\d{1,2}(:\d{2}){1,2}$/;
  const diag = { via: null, intentos: [], saltados: 0 };
  const txt = (t) => {
    if (!t) return '';
    if (typeof t === 'string') return t;
    if (t.simpleText) return t.simpleText;
    if (t.content) return t.content;
    if (Array.isArray(t.runs)) return t.runs.map((r) => r.text || '').join('');
    return '';
  };
  const limpio = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const duracionEn = (o, prof = 0) => {
    if (!o || prof > 12) return null;
    if (typeof o === 'string') return durTxt.test(o.trim()) ? o.trim() : null;
    if (typeof o !== 'object') return null;
    for (const k of Object.keys(o)) { const r = duracionEn(o[k], prof + 1); if (r) return r; }
    return null;
  };
  const segATexto = (s) => { const n = Number(s); if (!Number.isFinite(n) || n <= 0) return null; const m = Math.floor(n / 60), x = n % 60; return `${m}:${String(x).padStart(2, '0')}`; };
  const ultimaMiniatura = (arr) => (Array.isArray(arr) && arr.length ? arr[arr.length - 1]?.url || null : null);
  // Videos que no se pueden tocar: privados, borrados o no disponibles.
  const noDisponible = /^\[?(private video|deleted video|video privado|video eliminado|video borrado|vídeo privado|vídeo eliminado)\]?$/i;
  const items = [];
  const vistos = new Set();
  const agregar = (o) => {
    if (!o || !ID11.test(o.id || '') || vistos.has(o.id)) return;
    const t = limpio(o.titulo);
    if (!t || noDisponible.test(t) || o.noTocable || o.short) { diag.saltados++; return; }
    vistos.add(o.id);
    items.push({ id: o.id, titulo: t.slice(0, 200), autor: limpio(o.autor).slice(0, 120), duracionTexto: o.duracionTexto || null, miniatura: o.miniatura || null });
  };
  let hayMas = false;

  function porDatos() {
    const raiz = window.ytInitialData?.contents;
    if (!raiz) return;
    const recorrer = (o, prof) => {
      if (!o || typeof o !== 'object' || prof > 24) return;
      if (Array.isArray(o)) { for (const x of o) recorrer(x, prof + 1); return; }
      if (o.continuationItemRenderer) hayMas = true;
      const v = o.playlistVideoRenderer;
      if (v && v.videoId) {
        agregar({
          id: v.videoId, titulo: txt(v.title),
          autor: txt(v.shortBylineText) || txt(v.longBylineText) || txt(v.ownerText),
          duracionTexto: txt(v.lengthText) || segATexto(v.lengthSeconds) || duracionEn(v.thumbnailOverlays),
          miniatura: ultimaMiniatura(v.thumbnail?.thumbnails),
          noTocable: v.isPlayable === false,
          short: !!v.navigationEndpoint?.reelWatchEndpoint,
        });
        return;
      }
      const l = o.lockupViewModel;
      if (l && l.contentId && (!l.contentType || /VIDEO/.test(l.contentType))) {
        const m = l.metadata?.lockupMetadataViewModel;
        const filas = m?.metadata?.contentMetadataViewModel?.metadataRows || [];
        agregar({
          id: l.contentId, titulo: txt(m?.title),
          autor: filas[0]?.metadataParts?.[0]?.text?.content || '',
          duracionTexto: duracionEn(l.contentImage),
          miniatura: ultimaMiniatura(l.contentImage?.thumbnailViewModel?.image?.sources),
        });
        return;
      }
      for (const k of Object.keys(o)) recorrer(o[k], prof + 1);
    };
    recorrer(raiz, 0);
  }
  // La página dibujada (también trae lo que cargó al bajar, más allá de las primeras 100).
  function porDom() {
    for (const r of document.querySelectorAll('ytd-playlist-video-renderer')) {
      const a = r.querySelector('a#video-title, a[href*="watch?v="]');
      const href = a?.getAttribute('href') || '';
      const id = href.match(/[?&]v=([\w-]{11})/)?.[1];
      if (!id) { if (/\/shorts\//.test(href)) diag.saltados++; continue; }
      const img = r.querySelector('img');
      agregar({
        id, titulo: a.getAttribute('title') || a.textContent,
        autor: r.querySelector('ytd-channel-name a, #channel-name a, ytd-channel-name')?.textContent,
        duracionTexto: duracionEn((r.querySelector('ytd-thumbnail-overlay-time-status-renderer, badge-shape, #time-status')?.textContent || '').split('\n').map((x) => x.trim())),
        miniatura: img && img.src && img.src.startsWith('https://') ? img.src : null,
        noTocable: r.hasAttribute('is-unavailable') || r.hasAttribute('disabled'),
      });
    }
    if (document.querySelector('ytd-playlist-video-list-renderer ytd-continuation-item-renderer')) hayMas = true;
  }

  // Con datos de la página se leen las primeras ~100; el DOM puede tener más (si el agente bajó). Se usa la que traiga más.
  const ensayos = [];
  for (const [nombre, fn] of [['datos', porDatos], ['DOM', porDom]]) {
    items.length = 0; vistos.clear(); const s0 = diag.saltados; diag.saltados = 0; hayMas = false;
    try { fn(); } catch (e) { diag.error = String(e && e.message || e).slice(0, 160); }
    diag.intentos.push({ nombre, n: items.length, saltados: diag.saltados });
    ensayos.push({ nombre, items: [...items], hayMas, saltados: diag.saltados });
    diag.saltados = s0;
  }
  const mejor = ensayos.reduce((a, b) => (b.items.length > a.items.length ? b : a));
  diag.via = mejor.items.length ? mejor.nombre : null;
  diag.saltados = mejor.saltados;

  const md = window.ytInitialData?.metadata?.playlistMetadataRenderer;
  const cab = window.ytInitialData?.header;
  const nombre = limpio(md?.title || txt(cab?.playlistHeaderRenderer?.title) || txt(cab?.pageHeaderRenderer?.pageTitle)
    || document.querySelector('yt-dynamic-sizing-formatted-string, h1')?.textContent || document.title.replace(/\s*-\s*YouTube\s*$/, ''));
  // Y9: el canal dueño de la lista (si la página lo dice). Para las de la búsqueda, la app ya lo trae de la tarjeta.
  const autor = limpio(txt(cab?.playlistHeaderRenderer?.ownerText)
    || cab?.pageHeaderRenderer?.content?.pageHeaderViewModel?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text?.content || '');
  const totalTxt = txt(cab?.playlistHeaderRenderer?.numVideosText) || txt(cab?.playlistHeaderRenderer?.stats?.[0]) || '';
  const total = Number((/(\d[\d.,]*)/.exec(totalTxt) || [])[1]?.replace(/[^\d]/g, '')) || null;
  if (!diag.via) {
    try {
      diag.pagina = {
        url: location.href, titulo: document.title,
        filas: document.querySelectorAll('ytd-playlist-video-renderer').length,
        enlaces: document.querySelectorAll('a[href*="watch?v="]').length,
        raizDatos: Object.keys(window.ytInitialData?.contents || {}),
        alerta: limpio(document.querySelector('ytd-alert-with-button-renderer, yt-alert-renderer')?.textContent).slice(0, 160),
        texto: (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 200),
      };
    } catch {}
  }
  return { nombre: nombre.slice(0, 120), autor: autor.slice(0, 120), total, items: mejor.items, hayMas: mejor.hayMas, diag };
}

// 0.1.12: corre dentro de la pestaña 2. Ningún video ni audio puede sonar ahí: se silencia y se pausa en cuanto arranca.
export function callarPagina() {
  const callar = (e) => {
    const m = e.target;
    if (!m || (m.tagName !== 'VIDEO' && m.tagName !== 'AUDIO')) return;
    m.muted = true;
    try { m.pause(); } catch {}
  };
  document.addEventListener('play', callar, true);
  document.addEventListener('playing', callar, true);
  document.addEventListener('loadedmetadata', (e) => { if (e.target && /^(VIDEO|AUDIO)$/.test(e.target.tagName)) e.target.muted = true; }, true);
}

// 0.1.11 (diagnóstico). Corre dentro de cada página del reproductor. Solo observa: no toca el video.
export function vigilarReproductor() {
  if (window.top !== window) return;
  const limpio = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => !!(el && el.getClientRects().length && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden');
  const datos = () => {
    const mp = document.querySelector('#movie_player');
    const v = document.querySelector('video');
    let id = null, ps = null, cpn = null, estadoRep = null;
    try { id = mp?.getVideoData?.()?.video_id || null; } catch {}
    try { const pr = mp?.getPlayerResponse?.() || window.ytInitialPlayerResponse; const st = pr?.playabilityStatus; if (st) ps = { status: st.status, reason: limpio(st.reason || st.errorScreen?.playerErrorMessageRenderer?.reason?.simpleText || '').slice(0, 200) }; } catch {}
    try { cpn = mp?.getVideoStats?.()?.cpn || null; } catch {}
    try { estadoRep = mp?.getPlayerState?.(); } catch {}
    const err = document.querySelector('.ytp-error');
    // Avisos que YouTube pone encima de la página (bloqueador, «¿sigues ahí?», inicio de sesión, verificación).
    const avisos = [...document.querySelectorAll('ytd-enforcement-message-view-model, tp-yt-paper-dialog, yt-confirm-dialog-renderer, ytd-popup-container [role="dialog"], ytd-mealbar-promo-renderer, yt-playability-error-supported-renderers')]
      .filter(visible).map((el) => `${el.tagName.toLowerCase()}: ${limpio(el.innerText).slice(0, 160)}`).slice(0, 4);
    return {
      id, url: location.href.slice(0, 120), t: v ? Math.round(v.currentTime || 0) : null,
      d: v && Number.isFinite(v.duration) ? Math.round(v.duration) : null,
      pausado: v ? v.paused : null, listo: v ? v.readyState : null, red: v ? v.networkState : null,
      estadoRep, anuncio: !!document.querySelector('.html5-video-player.ad-showing'),
      errorYoutube: visible(err) ? {
        motivo: limpio(err.querySelector('.ytp-error-content-wrap-reason')?.innerText).slice(0, 200),
        detalle: limpio(err.querySelector('.ytp-error-content-wrap-subreason')?.innerText).slice(0, 200),
        todo: limpio(err.innerText).slice(0, 300),
      } : null,
      playability: ps, cpn, avisos, webdriver: navigator.webdriver, visibilidad: document.visibilityState, foco: document.hasFocus(),
      hora: new Date().toISOString(),
    };
  };
  const enviar = (tipo, extra) => { try { window.__ytDiag && window.__ytDiag({ tipo, ...datos(), ...(extra || {}) }); } catch {} };
  // Pantalla de error de YouTube: se revisa cada segundo y se avisa cuando aparece (una vez por aparición).
  let errorVisto = false, avisosVistos = '';
  setInterval(() => {
    const err = document.querySelector('.ytp-error');
    const hay = visible(err);
    if (hay && !errorVisto) enviar('error-youtube');
    errorVisto = hay;
    const d = datos();
    const a = d.avisos.join(' | ');
    if (a && a !== avisosVistos) enviar('aviso-en-pantalla');
    avisosVistos = a;
  }, 1000);
  // Error del propio <video> (red, decodificación, fuente no admitida).
  document.addEventListener('error', (e) => {
    const v = e.target;
    if (!v || v.tagName !== 'VIDEO') return;
    enviar('error-video', { codigo: v.error?.code ?? null, mensaje: limpio(v.error?.message).slice(0, 200) });
  }, true);
  // Pausa que el agente no pidió y que no es el final del video. Se espera un momento para descartar el final y los anuncios.
  let ultimaPausa = 0;
  document.addEventListener('pause', (e) => {
    const v = e.target;
    if (!v || v.tagName !== 'VIDEO') return;
    if (Date.now() - (window.__ytPausaPedida || 0) < 4000) return;
    setTimeout(() => {
      if (!v.paused || v.ended) return;
      if (Number.isFinite(v.duration) && v.duration - v.currentTime < 2) return;
      if (Date.now() - ultimaPausa < 5000) return;
      ultimaPausa = Date.now();
      enviar('pausa-sin-orden');
    }, 1500);
  }, true);
}

export function crearYoutube({ ctx, colocarPagina, alFinal, log }) {
  let reproductor = null;
  let buscador = null;
  let cadenaBusqueda = Promise.resolve();
  const cacheInicio = new Map(); // fuente -> { t, promesa }

  async function paginaReproductor() {
    if (reproductor && !reproductor.isClosed()) return reproductor;
    reproductor = ctx.pages().find((p) => !p.isClosed() && p !== buscador) || (await ctx.newPage());
    await reproductor.exposeFunction('__ytFin', (info) => {
      log?.(`YouTube: fin de video aceptado ${JSON.stringify(info)}`);
      Promise.resolve(alFinal()).catch(() => {});
    }).catch(() => {});
    await reproductor.exposeFunction('__ytLog', (txt) => { log?.(`YouTube: ${txt}`); }).catch(() => {});
    // YouTube usa el mismo <video> para los anuncios: su «ended» NO es el fin de la canción.
    // Se acepta solo si no hay anuncio, si el video sigue en su final y si dura lo que se esperaba (window.__ytEsperada).
    await reproductor.addInitScript(() => {
      document.addEventListener('ended', (e) => {
        const v = e.target;
        if (!v || v.tagName !== 'VIDEO' || !window.__ytFin) return;
        const lee = () => {
          const rep = document.querySelector('.html5-video-player');
          return {
            anuncio: !!(rep && rep.classList.contains('ad-showing')),
            t: Math.round(v.currentTime || 0),
            d: Number.isFinite(v.duration) ? Math.round(v.duration) : null,
          };
        };
        const antes = lee();
        setTimeout(() => {
          const ahora = lee();
          // La duración esperada solo vale para el video que pidió el agente, no para los que YouTube pone solo.
          let idAhora = null;
          try { idAhora = document.querySelector('#movie_player')?.getVideoData?.()?.video_id || null; } catch {}
          const esp = window.__ytEsperadaId && window.__ytEsperadaId === idAhora ? window.__ytEsperada : null;
          const alFinal = v.ended || (ahora.d !== null && ahora.d - ahora.t < 2);
          const distinto = esp && ahora.d !== null && Math.abs(ahora.d - esp) > 3;
          if (antes.anuncio || ahora.anuncio || !alFinal || distinto) {
            if (window.__ytLog) window.__ytLog(`ended ignorado (antes ${JSON.stringify(antes)}, ahora ${JSON.stringify(ahora)}, esperada ${esp})`);
            return;
          }
          window.__ytFin(ahora);
        }, 600);
      }, true);
    });
    // 0.1.11 (diagnóstico): avisa cuando YouTube muestra su pantalla de error, cuando el <video> falla y cuando el video se
    // pausa sin que el agente lo pidiera. No cambia la reproducción; solo deja constancia en registro.log y una captura.
    await reproductor.exposeFunction('__ytDiag', (info) => { diagnosticoReproductor(info).catch(() => {}); }).catch(() => {});
    await reproductor.addInitScript(vigilarReproductor);
    reproductor.on('crash', () => log?.('YouTube: DIAG la pestaña del reproductor se cayó (crash)'));
    reproductor.on('pageerror', (e) => {
      const m = String(e?.message || e);
      if (/playability|LOGIN_REQUIRED|UNPLAYABLE|ERROR|bot/i.test(m)) log?.(`YouTube: DIAG error de la página: ${m.slice(0, 200)}`);
    });
    if (colocarPagina) await colocarPagina(reproductor).catch(() => {});
    return reproductor;
  }

  let capturas = 0;
  async function diagnosticoReproductor(info) {
    log?.(`YouTube: DIAG ${info?.tipo || '?'} ${JSON.stringify(info).slice(0, 1500)}`);
    if (info?.tipo === 'pausa-sin-orden' || capturas >= 20 || !reproductor || reproductor.isClosed()) return;
    capturas++;
    const hora = new Date().toISOString().slice(11, 19).replace(/:/g, '');
    const nombre = `diagnostico-error-${hora}.png`;
    await reproductor.screenshot({ path: nombre }).then(() => log?.(`YouTube: DIAG captura ${nombre}`)).catch(() => {});
  }

  // 0.1.11: qué abre la segunda pestaña y si deja algún video sonando ahí.
  async function abrirEnBuscador(p, url, motivo) {
    log?.(`Pestaña 2 (${motivo}): abre ${url}`);
    await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  }
  async function revisarBuscador(p, motivo) {
    const r = await p.evaluate(() => {
      const vs = [...document.querySelectorAll('video')];
      return {
        videos: vs.length,
        sonando: vs.filter((v) => !v.paused && !v.ended && v.readyState > 2).length,
        conSonido: vs.filter((v) => !v.paused && !v.muted && v.volume > 0).length,
      };
    }).catch(() => null);
    if (r && r.sonando) log?.(`Pestaña 2 (${motivo}): DIAG hay ${r.sonando} video(s) sonando en la página (${r.conSonido} con sonido) ${JSON.stringify(r)}`);
    else log?.(`Pestaña 2 (${motivo}): lista, sin videos sonando ${JSON.stringify(r)}`);
  }

  async function paginaBuscador() {
    if (buscador && !buscador.isClosed()) return buscador;
    buscador = await ctx.newPage();
    // 0.1.12: la pestaña 2 solo lee. El inicio de YouTube reproduce solo una vista previa CON SONIDO, y eso es un
    // segundo reproductor de la misma cuenta a la vez que la pestaña 1 (ver radio.md, «Agente 0.1.12»).
    await buscador.addInitScript(callarPagina).catch(() => {});
    // Si Edge la abrió en una ventana nueva, se acomoda igual que la principal.
    if (colocarPagina) await colocarPagina(buscador).catch(() => {});
    return buscador;
  }

  async function buscarUna(q) {
    const p = await paginaBuscador();
    await abrirEnBuscador(p, `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`, 'búsqueda');
    await p.waitForFunction(() => window.ytInitialData || document.querySelector('ytd-video-renderer, yt-lockup-view-model'), null, { timeout: 15000 });
    // Los resultados se dibujan un momento después de que existan los datos iniciales.
    await p.waitForSelector('ytd-video-renderer, yt-lockup-view-model, a[href*="/watch?v="]', { timeout: 8000 }).catch(() => {});
    const { videos: lista, listas: listasEnc } = await p.evaluate(() => {
      const ID11 = /^[\w-]{11}$/;
      const fuera = [];
      const vistos = new Set();
      const agregar = (o) => { if (o.id && ID11.test(o.id) && o.titulo && !vistos.has(o.id)) { vistos.add(o.id); fuera.push(o); } };
      // Y9: listas de reproducción entre los resultados. `antesDe`: cuántos videos iban antes de ella (para intercalarla).
      // Sin mezclas automáticas (RD…): no tienen página de lista.
      const IDL = /^[\w-]{2,64}$/;
      const listas = [];
      const vistasL = new Set();
      const txt = (t) => (!t ? '' : typeof t === 'string' ? t : t.simpleText || t.content || (Array.isArray(t.runs) ? t.runs.map((r) => r.text || '').join('') : ''));
      const limpio = (t) => String(t || '').replace(/\s+/g, ' ').trim();
      const reTotal = /(\d[\d.,\s]*)\s+(videos?|vídeos?|canciones?|songs?|elementos?|episodios?|episodes?)\b/i;
      const totalEn = (o, prof = 0) => {
        if (!o || prof > 14) return null;
        if (typeof o === 'string') { const m = reTotal.exec(o.trim()); return m ? Number(m[1].replace(/[^\d]/g, '')) : null; }
        if (typeof o !== 'object') return null;
        for (const k of Object.keys(o)) { const r = totalEn(o[k], prof + 1); if (r !== null) return r; }
        return null;
      };
      const primeraUrl = (o, prof = 0) => {
        if (!o || prof > 14 || typeof o !== 'object') return null;
        if (Array.isArray(o.sources) && o.sources.length) return o.sources[o.sources.length - 1]?.url || null;
        if (Array.isArray(o.thumbnails) && o.thumbnails.length) return o.thumbnails[o.thumbnails.length - 1]?.url || null;
        for (const k of Object.keys(o)) { const r = primeraUrl(o[k], prof + 1); if (r) return r; }
        return null;
      };
      const agregarLista = (o) => {
        if (!o || !IDL.test(o.id || '') || /^RD/.test(o.id) || vistasL.has(o.id)) return;
        const nombre = limpio(o.nombre); if (!nombre) return;
        vistasL.add(o.id);
        listas.push({ id: o.id, nombre: nombre.slice(0, 120), autor: limpio(o.autor).slice(0, 120), total: Number.isFinite(o.total) ? o.total : null, miniatura: o.miniatura || null, antesDe: fuera.length });
      };
      const durTxt = /^\d{1,2}(:\d{2}){1,2}$/;
      // Busca dentro de un objeto el primer texto con forma de duración (3:45, 1:02:10).
      const duracionEn = (o, prof = 0) => {
        if (!o || prof > 12) return null;
        if (typeof o === 'string') return durTxt.test(o.trim()) ? o.trim() : null;
        if (typeof o !== 'object') return null;
        for (const k of Object.keys(o)) { const r = duracionEn(o[k], prof + 1); if (r) return r; }
        return null;
      };
      // 1) Datos de la página, con las dos formas que usa YouTube: videoRenderer (la de siempre) y lockupViewModel (la nueva).
      const recorrer = (o, prof = 0) => {
        if (!o || typeof o !== 'object' || prof > 14) return;
        if (Array.isArray(o)) { for (const x of o) recorrer(x, prof + 1); return; }
        const v = o.videoRenderer;
        if (v && v.videoId) {
          agregar({
            id: v.videoId,
            titulo: v.title?.runs?.[0]?.text || v.title?.simpleText || '',
            autor: v.ownerText?.runs?.[0]?.text || '',
            duracionTexto: v.lengthText?.simpleText || null,
            miniatura: v.thumbnail?.thumbnails?.slice(-1)[0]?.url || null,
          });
        }
        const l = o.lockupViewModel;
        if (l && l.contentId && /PLAYLIST|ALBUM|PODCAST/.test(l.contentType || '')) {
          const m = l.metadata?.lockupMetadataViewModel;
          const filas = m?.metadata?.contentMetadataViewModel?.metadataRows || [];
          agregarLista({
            id: l.contentId, nombre: txt(m?.title),
            autor: filas[0]?.metadataParts?.[0]?.text?.content || '',
            total: totalEn(l.contentImage) ?? totalEn(m?.metadata),
            miniatura: primeraUrl(l.contentImage),
          });
          return;
        }
        const pl = o.playlistRenderer;
        if (pl && pl.playlistId) {
          agregarLista({
            id: pl.playlistId, nombre: txt(pl.title),
            autor: txt(pl.shortBylineText) || txt(pl.longBylineText),
            total: Number(pl.videoCount) || totalEn(txt(pl.videoCountText)),
            miniatura: primeraUrl(pl.thumbnails || pl.thumbnail),
          });
          return;
        }
        if (l && l.contentId && (!l.contentType || /VIDEO/.test(l.contentType))) {
          const m = l.metadata?.lockupMetadataViewModel;
          const filas = m?.metadata?.contentMetadataViewModel?.metadataRows || [];
          agregar({
            id: l.contentId,
            titulo: m?.title?.content || '',
            autor: filas[0]?.metadataParts?.[0]?.text?.content || '',
            duracionTexto: duracionEn(l.contentImage),
            miniatura: l.contentImage?.thumbnailViewModel?.image?.sources?.slice(-1)[0]?.url || null,
          });
        }
        for (const k of Object.keys(o)) recorrer(o[k], prof + 1);
      };
      try { recorrer(window.ytInitialData?.contents?.twoColumnSearchResultsRenderer?.primaryContents || window.ytInitialData); } catch (e) { /* sigue con el plan B */ }
      if (fuera.length) return { videos: fuera, listas };
      // 2) Plan B: la página ya dibujada. Cualquier enlace a un video (sin Shorts) con su título; los enlaces a una
      // lista (playlist?list=) son listas.
      listas.length = 0; vistasL.clear();
      for (const a of document.querySelectorAll('a[href*="/watch?v="], a[href*="/playlist?list="]')) {
        const href = a.getAttribute('href') || '';
        const caja = a.closest('ytd-video-renderer, yt-lockup-view-model, ytd-rich-item-renderer, ytd-playlist-renderer') || a.parentElement;
        const idL = href.match(/[?&]list=([\w-]+)/)?.[1];
        if (idL && (/\/playlist\?/.test(href) || caja?.matches?.('ytd-playlist-renderer'))) {
          const img = caja?.querySelector('img');
          agregarLista({
            id: idL,
            nombre: caja?.querySelector('h3, #video-title, [title]')?.textContent || a.getAttribute('title') || a.textContent,
            autor: caja?.querySelector('ytd-channel-name a, .yt-content-metadata-view-model-wiz__metadata-text')?.textContent || '',
            total: totalEn((caja?.innerText || '').split('\n')),
            miniatura: img && img.src && img.src.startsWith('https://') ? img.src : null,
          });
          continue;
        }
        if (idL) continue;   // el primer video de una lista no es un resultado suelto
        const m = href.match(/[?&]v=([\w-]{11})/);
        if (!m) continue;
        const t = (a.getAttribute('title') || a.getAttribute('aria-label') || a.textContent || '').trim().replace(/\s+/g, ' ');
        if (!t || durTxt.test(t)) continue;
        agregar({
          id: m[1],
          titulo: t.slice(0, 200),
          autor: (caja?.querySelector('ytd-channel-name a, .yt-content-metadata-view-model-wiz__metadata-text')?.textContent || '').trim(),
          duracionTexto: duracionEn(caja?.innerText?.split('\n')) || null,
          miniatura: caja?.querySelector('img')?.src || null,
        });
      }
      return { videos: fuera, listas };
    });
    await revisarBuscador(p, 'búsqueda');
    if (!lista.length) {
      // Sin resultados: se deja constancia para saber qué página vio el agente.
      const dx = await p.evaluate(() => ({
        url: location.href, titulo: document.title,
        datos: !!window.ytInitialData,
        raiz: Object.keys(window.ytInitialData?.contents || {}),
        enlaces: document.querySelectorAll('a[href*="/watch?v="]').length,
        texto: (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 200),
      })).catch(() => null);
      log?.(`YouTube: búsqueda «${q}» sin resultados. Página: ${JSON.stringify(dx)}`);
      await p.screenshot({ path: 'diagnostico-busqueda.png' }).catch(() => {});
    }
    const videos = lista
      .filter((r) => ID.test(r.id) && r.titulo)
      .slice(0, 20)
      .map((r) => ({
        proveedor: 'youtube',
        id: r.id,
        titulo: r.titulo,
        autor: r.autor,
        duracion: aSeg(r.duracionTexto),
        miniatura: r.miniatura && r.miniatura.startsWith('https://') ? r.miniatura : null,
      }));
    // Y9: hasta 8 listas, cada una con la posición del video ante el que va (nunca más allá del último video).
    const listas = (listasEnc || []).slice(0, 8).map((x) => ({
      id: x.id, nombre: x.nombre, autor: x.autor || '', total: Number.isFinite(x.total) ? x.total : null,
      miniatura: x.miniatura && x.miniatura.startsWith('https://') ? x.miniatura : null,
      antesDe: Math.max(0, Math.min(Number(x.antesDe) || 0, videos.length)),
    }));
    if (listas.length) log?.(`YouTube: búsqueda «${q}» con ${videos.length} videos y ${listas.length} listas`);
    return { resultados: videos, listas };
  }

  // Y4: lee el inicio. Comparte la pestaña del buscador (una cosa a la vez).
  async function inicioUna(fuente) {
    const p = await paginaBuscador();
    const url = fuente === 'music' ? 'https://music.youtube.com/' : 'https://www.youtube.com/';
    await abrirEnBuscador(p, url, `inicio ${fuente}`);
    await p.waitForSelector(
      fuente === 'music' ? 'ytmusic-carousel-shelf-renderer, ytmusic-two-row-item-renderer' : 'ytd-rich-item-renderer, yt-lockup-view-model',
      { timeout: 15000 },
    ).catch(() => {});
    // El inicio dibuja más tarjetas al bajar: dos bajadas cortas y de vuelta arriba.
    for (let i = 0; i < 2; i++) {
      await p.evaluate(() => window.scrollBy(0, 1800)).catch(() => {});
      await p.waitForTimeout(700);
    }
    await p.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
    await revisarBuscador(p, `inicio ${fuente}`);
    const r = await p.evaluate(leerInicioEnPagina, fuente).catch((e) => ({ secciones: [], diag: { error: String(e?.message || e).slice(0, 160) } }));
    let total = 0;
    const secciones = [];
    for (const s of r?.secciones || []) {
      const items = (s.items || []).map(normItem).filter(Boolean).slice(0, 24).slice(0, Math.max(0, 60 - total));
      total += items.length;
      if (items.length) secciones.push({ titulo: String(s.titulo || '').slice(0, 80), items });
    }
    if (!secciones.length) {
      log?.(`YouTube: inicio (${fuente}) sin videos. Diagnóstico: ${JSON.stringify(r?.diag || null)}`);
      await p.screenshot({ path: 'diagnostico-inicio.png' }).catch(() => {});
    } else {
      log?.(`YouTube: inicio (${fuente}) con ${total} videos en ${secciones.length} secciones (vía ${r.diag?.via})`);
    }
    return { fuente, secciones, leido: new Date().toISOString() };
  }

  // Y5b: las listas de la cuenta (feed/playlists). Si la página no carga, lanza (→ 502); si carga pero no se puede leer,
  // devuelve cuenta vacía y deja diagnóstico.
  async function listasCuentaUna() {
    const p = await paginaBuscador();
    await abrirEnBuscador(p, 'https://www.youtube.com/feed/playlists', 'listas de la cuenta');
    await p.waitForSelector('yt-lockup-view-model, ytd-rich-item-renderer, ytd-grid-playlist-renderer', { timeout: 15000 }).catch(() => {});
    // Las tarjetas se siguen dibujando al bajar (cuentas con muchas listas).
    for (let i = 0; i < 3; i++) {
      await p.evaluate(() => window.scrollBy(0, 2400)).catch(() => {});
      await p.waitForTimeout(600);
    }
    await p.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
    await revisarBuscador(p, 'listas de la cuenta');
    const r = await p.evaluate(leerListasCuentaEnPagina).catch((e) => ({ listas: [], diag: { error: String(e?.message || e).slice(0, 160) } }));
    const cuenta = (r?.listas || []).slice(0, 200).map((l) => ({
      id: l.id, nombre: String(l.nombre || '').slice(0, 120), total: Number.isFinite(l.total) ? l.total : null,
      miniatura: typeof l.miniatura === 'string' && l.miniatura.startsWith('https://') && l.miniatura.length <= 400 ? l.miniatura : null,
    }));
    if (!cuenta.length) {
      log?.(`YouTube: listas de la cuenta sin leer. Diagnóstico: ${JSON.stringify(r?.diag || null)}`);
      await p.screenshot({ path: 'diagnostico-listas.png' }).catch(() => {});
    } else {
      log?.(`YouTube: ${cuenta.length} listas de la cuenta (vía ${r.diag?.via})`);
    }
    return { cuenta, leido: new Date().toISOString() };
  }

  // Y5b: una lista de la cuenta (playlist?list=). Hasta 500 canciones: si YouTube tiene más, baja la página para que cargue.
  async function listaCuentaUna(id) {
    const p = await paginaBuscador();
    await abrirEnBuscador(p, `https://www.youtube.com/playlist?list=${encodeURIComponent(id)}`, 'una lista');
    await p.waitForSelector('ytd-playlist-video-renderer, yt-lockup-view-model, ytd-alert-with-button-renderer', { timeout: 15000 }).catch(() => {});
    let r = await p.evaluate(leerListaEnPagina).catch((e) => ({ items: [], diag: { error: String(e?.message || e).slice(0, 160) } }));
    if (r?.hayMas && (r.items || []).length < LIMITE_LISTA) {
      let antes = -1, quietas = 0;
      for (let i = 0; i < 20 && quietas < 2; i++) {
        await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)).catch(() => {});
        await p.waitForTimeout(1200);
        const n = await p.evaluate(() => document.querySelectorAll('ytd-playlist-video-renderer').length).catch(() => 0);
        if (n >= LIMITE_LISTA + 50) break;
        quietas = n === antes ? quietas + 1 : 0;
        antes = n;
      }
      const r2 = await p.evaluate(leerListaEnPagina).catch(() => null);
      if (r2 && (r2.items || []).length > (r.items || []).length) r = r2;
      await p.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
    }
    await revisarBuscador(p, 'una lista');
    const items = (r?.items || []).map(normItem).filter(Boolean).slice(0, LIMITE_LISTA);
    if (!items.length) {
      log?.(`YouTube: lista ${id} sin canciones leídas. Diagnóstico: ${JSON.stringify(r?.diag || null)}`);
      await p.screenshot({ path: 'diagnostico-listas.png' }).catch(() => {});
    } else {
      log?.(`YouTube: lista ${id} con ${items.length} canciones (vía ${r.diag?.via}; saltadas ${r.diag?.saltados || 0})`);
    }
    return { id, nombre: String(r?.nombre || '').slice(0, 120) || 'Lista de YouTube', autor: String(r?.autor || '').slice(0, 120), items, leido: new Date().toISOString() };
  }

  // Una lectura a la vez: comparten la pestaña del buscador con la búsqueda y el inicio.
  async function soltarBuscador() {
    if (buscador && !buscador.isClosed()) await buscador.goto('about:blank').catch(() => {});
  }
  // Cada lectura de la pestaña 2 termina con la pestaña en blanco, salga bien o mal.
  const yLimpiar = (leer) => async () => { try { return await leer(); } finally { await soltarBuscador(); } };

  function enFila(leer) {
    const promesa = cadenaBusqueda.then(yLimpiar(leer));
    cadenaBusqueda = promesa.catch(() => {});
    return promesa;
  }

  return {
    nombre: 'youtube',

    // Y5b: listas de la cuenta de YouTube del perfil de Edge. Solo se leen; nunca se modifican. La memoria de 10 minutos
    // la lleva el agente.
    listasCuenta() { return enFila(() => listasCuentaUna()); },
    listaCuenta(id) { return enFila(() => listaCuentaUna(id)); },

    // Y4: inicio con recomendaciones. Se guarda 5 minutos por fuente; `refrescar` salta la memoria.
    // Un fallo o una lectura vacía no se guarda.
    inicio(fuente, refrescar = false) {
      const c = cacheInicio.get(fuente);
      if (!refrescar && c && Date.now() - c.t < 5 * 60 * 1000) return c.promesa;
      const promesa = cadenaBusqueda.then(yLimpiar(() => inicioUna(fuente)));
      cadenaBusqueda = promesa.catch(() => {});
      const entrada = { t: Date.now(), promesa };
      cacheInicio.set(fuente, entrada);
      promesa.then((r) => { if (!r.secciones.length && cacheInicio.get(fuente) === entrada) cacheInicio.delete(fuente); },
        () => { if (cacheInicio.get(fuente) === entrada) cacheInicio.delete(fuente); });
      return promesa;
    },

    // Una búsqueda a la vez: comparten pestaña. Y9 (0.1.14): devuelve { resultados, listas }.
    buscar(q) {
      const p = cadenaBusqueda.then(yLimpiar(() => buscarUna(q)));
      cadenaBusqueda = p.catch(() => {});
      return p;
    },

    async reproducir(item, desde = 0) {
      if (!ID.test(item.id)) throw new Error('Identificador de video no válido');
      const p = await paginaReproductor();
      await p.evaluate(() => { window.__ytPausaPedida = Date.now(); }).catch(() => {});
      await p.goto(`https://www.youtube.com/watch?v=${item.id}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await p.waitForSelector('video', { timeout: 20000 });
      await p.evaluate(([esp, id]) => { window.__ytEsperada = esp; window.__ytEsperadaId = id; }, [item.duracion || null, item.id]).catch(() => {});
      const r = await p.evaluate(async (desdeSeg) => {
        const v = document.querySelector('video');
        const t0 = Date.now();
        while (v.readyState < 2 && Date.now() - t0 < 15000) await new Promise((x) => setTimeout(x, 250));
        const err = document.querySelector('.ytp-error');
        // 0.1.11: se devuelve también lo que dice YouTube, para que llegue al aviso y a registro.log.
        if (err && getComputedStyle(err).display !== 'none') return 'error:' + (err.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 160);
        if (v.readyState < 2) return 'no-cargo';
        if (desdeSeg > 5 && Number.isFinite(v.duration)) v.currentTime = desdeSeg;
        await v.play().catch(() => {});
        return 'ok';
      }, desde);
      if (r !== 'ok') {
        const texto = String(r).startsWith('error') ? String(r).slice(6) : '';
        throw new Error(String(r).startsWith('error') ? `el video no está disponible${texto ? ` (YouTube dice: ${texto})` : ''}` : 'el video no cargó a tiempo');
      }
      log?.(`YouTube: tocando ${item.id}`);
    },

    async cargado() {
      return !!(reproductor && !reproductor.isClosed() && reproductor.url().includes('youtube.com/watch'));
    },

    async estado() {
      if (!(await this.cargado())) return null;
      return reproductor.evaluate(() => {
        const v = document.querySelector('video');
        if (!v) return null;
        let envivo = false;
        try {
          const dv = document.querySelector('#movie_player')?.getVideoData?.();
          envivo = !!(dv?.isLive || window.ytInitialPlayerResponse?.videoDetails?.isLive) || !Number.isFinite(v.duration);
        } catch {}
        // Qué video está sonando de verdad (YouTube puede cambiarlo solo con su reproducción automática).
        let id = null, titulo = '', autor = '';
        try {
          const dv = document.querySelector('#movie_player')?.getVideoData?.() || {};
          id = dv.video_id || null; titulo = dv.title || ''; autor = dv.author || '';
        } catch {}
        if (!id) id = new URLSearchParams(location.search).get('v');
        if (!titulo) titulo = document.title.replace(/^\(\d+\)\s*/, '').replace(/ - YouTube$/, '');
        return {
          id, titulo, autor,
          pausado: v.paused,
          posicion: envivo ? 0 : Math.floor(v.currentTime || 0),
          duracion: !envivo && Number.isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration) : null,
          envivo,
          anuncio: !!document.querySelector('.ad-showing'),
        };
      }).catch(() => null);
    },

    // Y2: lo que YouTube pondría después y los recomendados del lateral, del video que está cargado.
    // `idEsperado`: el video del que se quiere la lista; si la página ya muestra otro, se devuelve vacío (el agente reintenta).
    async siguientes(idEsperado) {
      const vacio = { continuacion: null, recomendados: [] };
      if (!(await this.cargado())) return vacio;
      const idPagina = await reproductor.evaluate(() => {
        try { return document.querySelector('#movie_player')?.getVideoData?.()?.video_id || new URLSearchParams(location.search).get('v'); } catch { return null; }
      }).catch(() => null);
      if (idEsperado && idPagina && idPagina !== idEsperado) return vacio;
      const r = await reproductor.evaluate(leerSiguientesEnPagina, idPagina || idEsperado || '').catch((e) => ({ diag: { error: String(e?.message || e).slice(0, 160) } }));
      const norm = normItem;
      const continuacion = norm(r?.continuacion);
      const recomendados = (r?.recomendados || []).map(norm).filter(Boolean);
      if (!continuacion) {
        log?.(`YouTube: sin «a continuación» para ${idPagina}. Diagnóstico: ${JSON.stringify(r?.diag || null)}`);
        await reproductor.screenshot({ path: 'diagnostico-siguientes.png' }).catch(() => {});
      } else {
        log?.(`YouTube: continuación ${continuacion.id} («${continuacion.titulo.slice(0, 50)}») y ${recomendados.length} recomendados (vía ${r.diag?.via}, ${r.diag?.continuacionPor})`);
      }
      return { continuacion, recomendados };
    },

    async control(accion, segundo) {
      if (!(await this.cargado())) return;
      await reproductor.evaluate(([a, s]) => {
        const v = document.querySelector('video');
        if (!v) return;
        if (a === 'pausa') { window.__ytPausaPedida = Date.now(); v.pause(); }
        else if (a === 'reanudar') v.play().catch(() => {});
        else if (a === 'ir' && Number.isFinite(v.duration)) v.currentTime = s;
        else if (a === 'inicio') v.currentTime = 0;
      }, [accion, segundo]);
    },

    async detener() {
      if (reproductor && !reproductor.isClosed()) {
        await reproductor.evaluate(() => { window.__ytPausaPedida = Date.now(); }).catch(() => {});
        await reproductor.goto('about:blank').catch(() => {});
      }
    },
  };
}
