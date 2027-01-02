// Pestañas (Visuales, Reproductor, Remoto) y franja «Ahora suena».
const PESTANAS = [
  { id: 'visuales', nombre: 'Visuales' },
  { id: 'reproductor', nombre: 'Música' },
  { id: 'remoto', nombre: 'Radio' }
];
const SVG = {
  aleatorio: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h3c5 0 5 10 10 10h3M4 17h3c2 0 3-1.500 4-3.500M13 10.500c1-2 2-3.500 4-3.500h3M17.500 4.500L20 7l-2.500 2.500M17.500 14.500L20 17l-2.500 2.500"/></svg>',
  repetir: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 11V9.500A2.500 2.500 0 017.500 7H19M16.500 4.500L19 7l-2.500 2.500M19 13v1.500a2.500 2.500 0 01-2.500 2.500H5M7.500 14.500L5 17l2.500 2.500"/></svg>',
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14M18 5.5v13l-9-6.5z"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 5v14M6 5.5v13l9-6.5z"/></svg>',
  play: '<svg class="i-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" class="fill"/></svg><svg class="i-pause" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg>'
};
const ICONO = 'icon-192.png';

export function crearPestanas({ body, store, alCambiar, alPulsarPlay, alPulsarPrev, alPulsarNext, alPulsarInfo, alPulsarAleatorio, alPulsarRepetir, disponible = () => true }) {
  const visibles = PESTANAS.filter(p => p.id === 'visuales' || disponible(p.id));
  const guardada = store.get('radio.pestana');
  let actual = visibles.some(p => p.id === guardada) ? guardada : 'visuales';

  const nav = document.createElement('nav');
  nav.id = 'tabs'; nav.className = 'ui'; nav.setAttribute('role', 'tablist'); nav.setAttribute('aria-label', 'Secciones');
  nav.innerHTML = visibles.map(p => `<button type="button" role="tab" data-tab="${p.id}" aria-selected="false">${p.nombre}</button>`).join('');

  const panel = document.createElement('main');
  panel.id = 'panel'; panel.className = 'ui-sheet';
  panel.innerHTML = visibles.filter(p => p.id !== 'visuales').map(p =>
    `<section id="p-${p.id}" class="p-card" role="tabpanel" aria-label="${p.nombre}"><h2>${p.nombre}</h2><p>Próximamente</p></section>`).join('');

  const franja = document.createElement('div');
  franja.id = 'franja'; franja.className = 'ui'; franja.setAttribute('role', 'group'); franja.setAttribute('aria-label', 'Ahora suena');
  franja.innerHTML =
    `<img class="fr-art" id="frArt" src="${ICONO}" alt="" width="44" height="44" decoding="async">` +
    '<div class="fr-txt" id="frTxt"><b id="frTitulo">La Fortaleza Radio</b><span id="frSub">—</span></div>' +
    `<button type="button" id="frAleatorio" class="fr-modo" aria-label="Aleatorio" hidden>${SVG.aleatorio}</button>` +
    `<button type="button" id="frPrev" aria-label="Anterior" hidden>${SVG.prev}</button>` +
    `<button type="button" id="frPlay" aria-label="Reproducir o pausar">${SVG.play}</button>` +
    `<button type="button" id="frNext" aria-label="Siguiente" hidden>${SVG.next}</button>` +
    `<button type="button" id="frRepetir" class="fr-modo" aria-label="Repetir" hidden>${SVG.repetir}<sup>1</sup></button>` +
    '<i class="fr-prog" hidden><b id="frBar"></b></i>';

  body.append(nav, panel, franja);
  const $ = id => document.getElementById(id);
  let conInfo = false;
  const click = (id, f) => $(id).addEventListener('click', e => { e.stopPropagation(); if (f) f(); });
  click('frPlay', alPulsarPlay); click('frAleatorio', alPulsarAleatorio); click('frRepetir', alPulsarRepetir); click('frPrev', alPulsarPrev); click('frNext', alPulsarNext);
  // Tocar la carátula o el título lleva a la vista de lo que suena (decide app.js según la fuente).
  for (const id of ['frArt', 'frTxt']) $(id).addEventListener('click', e => { if (alPulsarInfo) { e.stopPropagation(); alPulsarInfo(); } });

  function elegir(id, avisar = true) {
    if (!visibles.some(p => p.id === id)) id = 'visuales';
    actual = id;
    body.dataset.tab = id;
    body.classList.toggle('t-otra', id !== 'visuales');
    nav.querySelectorAll('button').forEach(b => {
      const on = b.dataset.tab === id;
      b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on));
    });
    // Solo las secciones de pestaña (hijas directas): antes se ocultaban también las <section> de adentro
    // (la lista del Reproductor, los grupos del Inicio de Remoto) y ya no volvían a verse.
    panel.querySelectorAll(':scope > section').forEach(s => { s.hidden = s.id !== 'p-' + id; });
    store.set('radio.pestana', id);
    if (avisar && alCambiar) alCambiar(id);
  }
  nav.addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]');
    if (b) { e.stopPropagation(); elegir(b.dataset.tab); }
  });
  elegir(actual, false);

  return {
    get actual() { return actual; },
    elegir,
    // datos: { titulo, sub, anterior, siguiente, progreso (0 a 1, o null si es en vivo), imagen }
    franja(d) {
      $('frTitulo').textContent = d.titulo;
      $('frSub').textContent = d.sub;
      $('frPrev').hidden = !d.anterior; $('frNext').hidden = !d.siguiente;
      const modos = d.repetir !== undefined;
      franja.classList.toggle('con-modos', modos);
      $('frAleatorio').hidden = $('frRepetir').hidden = !modos;
      if (modos) {
        $('frAleatorio').classList.toggle('on', !!d.aleatorio);
        $('frAleatorio').setAttribute('aria-pressed', String(!!d.aleatorio));
        const r = $('frRepetir');
        r.classList.toggle('on', d.repetir !== 'no'); r.classList.toggle('una', d.repetir === 'una');
        r.setAttribute('aria-label', d.repetir === 'no' ? 'Repetir: no' : d.repetir === 'todo' ? 'Repetir: toda la lista' : 'Repetir: una canción');
      }
      const img = $('frArt'), src = d.imagen || ICONO;
      if (img.getAttribute('src') !== src) img.src = src;
      conInfo = true;
      franja.classList.add('con-info');
      const prog = franja.querySelector('.fr-prog');
      prog.hidden = d.progreso == null;
      if (d.progreso != null) $('frBar').style.width = Math.max(0, Math.min(1, d.progreso)) * 100 + '%';
    }
  };
}
