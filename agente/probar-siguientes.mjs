// Prueba la lectura de «a continuación» y recomendados con DATOS DE EJEMPLO (no con YouTube real). Uso: node probar-siguientes.mjs
// Sirve para comprobar la lógica (formas de datos, video viejo, plan B). Que YouTube real tenga esas formas se comprueba
// en Prometeo con diagnostico-youtube.cmd.
import { leerSiguientesEnPagina } from './proveedores/youtube.js';

let fallos = 0;
const ok = (c, t) => { console.log(`${c ? 'OK   ' : 'FALLA'} ${t}`); if (!c) fallos++; };
const ACTUAL = 'actual00001';
const compacto = (id, titulo, autor, dur) => ({ compactVideoRenderer: {
  videoId: id, title: { simpleText: titulo }, longBylineText: { runs: [{ text: autor }] },
  lengthText: { simpleText: dur }, thumbnail: { thumbnails: [{ url: `https://i.ytimg.com/vi/${id}/default.jpg` }, { url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` }] },
} });
const lockup = (id, titulo, autor, dur) => ({ lockupViewModel: {
  contentId: id, contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
  contentImage: { thumbnailViewModel: { image: { sources: [{ url: `https://i.ytimg.com/vi/${id}/hq.jpg` }] }, overlays: [{ thumbnailBottomOverlayViewModel: { badges: [{ thumbnailBadgeViewModel: { text: dur } }] } }] } },
  metadata: { lockupMetadataViewModel: { title: { content: titulo }, metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: autor } }] }] } } } },
} });
const datos = (resultados, autoId, idVideo = ACTUAL) => ({
  currentVideoEndpoint: { watchEndpoint: { videoId: idVideo } },
  contents: { twoColumnWatchNextResults: {
    ...(autoId ? { autoplay: { autoplay: { sets: [{ autoplayVideo: { watchEndpoint: { videoId: autoId } } }] } } } : {}),
    secondaryResults: { secondaryResults: { results: resultados } },
  } },
});
function correr({ ytInitialData, flexy, dom }) {
  globalThis.window = { ytInitialData };
  globalThis.location = { href: 'https://www.youtube.com/watch?v=' + ACTUAL };
  globalThis.document = {
    title: 'x', querySelector: (s) => (s === 'ytd-watch-flexy' ? (flexy ? { data: flexy } : null) : dom && s === '#secondary' ? dom : null),
    querySelectorAll: () => [],
  };
  return leerSiguientesEnPagina(ACTUAL);
}

// 1) Forma de siempre: autoplay marca el siguiente, que no es el primero de la lista.
{
  const r = correr({ ytInitialData: datos([compacto('aaaaaaaaaa1', 'Uno', 'Canal A', '3:45'), compacto('bbbbbbbbbb2', 'Dos', 'Canal B', '1:02:10'), compacto(ACTUAL, 'El mismo', 'X', '1:00')], 'bbbbbbbbbb2') });
  ok(r.continuacion?.id === 'bbbbbbbbbb2' && r.diag.continuacionPor === 'autoplay', 'forma antigua: usa el que marca «autoplay» aunque no sea el primero');
  ok(r.continuacion?.autor === 'Canal B' && r.continuacion?.duracionTexto === '1:02:10', 'lee canal y duración');
  ok(r.recomendados.length === 1 && r.recomendados[0].id === 'aaaaaaaaaa1', 'recomendados: sin la continuación y sin el video actual');
  ok(r.continuacion.miniatura.endsWith('hqdefault.jpg'), 'toma la miniatura más grande');
}
// 2) Forma antigua con «compactAutoplayRenderer» y sin sets.
{
  const lista = [{ compactAutoplayRenderer: { contents: [compacto('ccccccccc3x', 'Auto', 'Canal C', '2:00')] } }, compacto('ddddddddd4x', 'Otro', 'Canal D', '4:00')];
  const r = correr({ ytInitialData: datos(lista, null) });
  ok(r.continuacion?.id === 'ccccccccc3x' && r.diag.continuacionPor === 'autoplay', 'compactAutoplayRenderer cuenta como el siguiente');
}
// 3) Forma nueva (lockupViewModel), sin marca de autoplay: se toma el primero y se avisa.
{
  const r = correr({ ytInitialData: datos([lockup('eeeeeeeee5x', 'Nuevo 1', 'Canal E', '3:21'), lockup('fffffffff6x', 'Nuevo 2', 'Canal F', '5:00'), { lockupViewModel: { contentId: 'PLxxxxxxxxxxx', contentType: 'LOCKUP_CONTENT_TYPE_PLAYLIST' } }], null) });
  ok(r.continuacion?.id === 'eeeeeeeee5x' && r.diag.continuacionPor === 'primero', 'forma nueva: sin marca, toma el primero y lo anota en el diagnóstico');
  ok(r.continuacion?.autor === 'Canal E' && r.recomendados.length === 1, 'forma nueva: lee canal y deja fuera listas de reproducción');
}
// 4) Datos viejos (de otro video) se ignoran: nunca se pasan como actuales.
{
  const r = correr({ ytInitialData: datos([compacto('ggggggggg7x', 'Viejo', 'Canal G', '3:00')], 'ggggggggg7x', 'otrovideo01') });
  ok(r.continuacion === null && r.diag.fuentes.find((f) => f.nombre === 'ytInitialData')?.fresco === false, 'ytInitialData de otro video se descarta');
}
// 5) Los datos del elemento de la página (se actualizan al cambiar de video) ganan sobre los viejos.
{
  const r = correr({
    ytInitialData: datos([compacto('ggggggggg7x', 'Viejo', 'Canal G', '3:00')], 'ggggggggg7x', 'otrovideo01'),
    flexy: { response: datos([compacto('hhhhhhhhh8x', 'Fresco', 'Canal H', '2:30')], 'hhhhhhhhh8x') },
  });
  ok(r.continuacion?.id === 'hhhhhhhhh8x' && r.diag.via === 'flexy.data.response', 'los datos de ytd-watch-flexy ganan sobre los viejos');
}
// 6) Plan B: la página dibujada.
{
  const enlace = (id) => ({ getAttribute: (n) => (n === 'href' ? `/watch?v=${id}` : null), textContent: '', closest: () => caja(id) });
  const caja = (id) => ({
    querySelector: (s) => (s === '#video-title' ? { textContent: `  Título   del ${id} ` } : s.includes('ytd-channel-name') ? { textContent: ' Canal DOM ' } : s === 'img' ? { src: 'https://i.ytimg.com/vi/x/d.jpg' } : null),
    innerText: `Título\n3:33\nCanal`, closest: () => (id === 'iiiiiiiii9x' ? {} : null),
  });
  const dom = { querySelectorAll: () => [enlace('iiiiiiiii9x'), enlace('jjjjjjjjj0x'), enlace(ACTUAL)] };
  const r = correr({ ytInitialData: undefined, dom });
  ok(r.diag.via === 'DOM' && r.continuacion?.id === 'iiiiiiiii9x' && r.continuacion.duracionTexto === '3:33', 'plan B (página dibujada): lee enlaces, título y duración');
  ok(r.continuacion?.autor === 'Canal DOM' && r.continuacion.titulo === 'Título del iiiiiiiii9x', 'plan B: limpia espacios del título');
  ok(r.recomendados.length === 1 && r.recomendados[0].id === 'jjjjjjjjj0x', 'plan B: salta el video actual');
}
// 7) Nada legible: listas vacías y diagnóstico, sin lanzar.
{
  const r = correr({ ytInitialData: { contents: { otraCosa: {} } } });
  ok(r.continuacion === null && r.recomendados.length === 0 && r.diag.pagina && !r.diag.error, 'sin datos legibles: vacío + diagnóstico, sin romper');
}
console.log(fallos ? `\n${fallos} falla(s)` : '\nTodo bien.');
process.exit(fallos ? 1 : 0);
