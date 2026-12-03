// Proveedor falso para probar el agente sin Edge ni YouTube: node agente.js --simulado
// Tiene la misma forma que youtube.js. No toca internet.
// Y5b: [id, nombre, canciones] de la cuenta de ejemplo.
const LISTAS_SIM = [
  ['LL', 'Videos que me gustan', 8],
  ['WL', 'Ver más tarde', 3],
  ['PLsim00001', 'Para trabajar en el taller', 12],
  ['PLsimgrande', 'Todo lo que escucho', 600],
];

// Y9: listas que salen en la búsqueda: [id, nombre, canciones, antesDe].
const LISTAS_BUS = [
  ['PLsimbus01', 'Lista buscada', 7, 2],
  ['OLAKsim02', 'Álbum buscado', 4, 5],
];

export function crearSimulado({ alFinal, log }) {
  let item = null;
  let pausado = true;
  let posicion = 0;
  let duracion = 20;
  let reloj = null;
  let modoInicio = 'normal';
  let modoListas = 'normal';
  let lecturasListas = 0; // cuántas veces se «leyó YouTube» (para probar la memoria de 10 minutos)

  const arrancar = () => {
    clearInterval(reloj);
    reloj = setInterval(() => {
      if (!item || pausado) return;
      posicion += 1;
      if (posicion >= duracion) {
        clearInterval(reloj);
        pausado = true;
        Promise.resolve(alFinal()).catch(() => {});
      }
    }, 1000);
  };

  return {
    nombre: 'youtube',
    async buscar(q) {
      if (q === 'falla') throw new Error('YouTube cambió su página');
      const n = q === 'muchos' ? 8 : 3;
      const resultados = Array.from({ length: n }, (_, i) => ({
        proveedor: 'youtube', id: `sim${String(i + 1).padStart(8, '0')}`.slice(0, 11), titulo: `${q} ${i + 1}`,
        autor: 'Canal simulado', duracion: 20, miniatura: null,
      }));
      // Y9: con «sinlistas» no trae listas; si no, dos de ejemplo intercaladas (después del 2.º video y al final).
      const listas = q === 'sinlistas' ? [] : LISTAS_BUS.map(([id, nombre, total, antesDe]) => ({
        id, nombre: `${nombre} (${q})`, autor: 'Canal de listas', total, miniatura: null, antesDe: Math.min(antesDe, n),
      }));
      return { resultados, listas };
    },
    async reproducir(it, desde = 0) {
      if (it.id === 'sin_acceso1') throw new Error('el video no está disponible');
      item = it; pausado = false; posicion = desde; duracion = it.duracion || 20; arrancar();
      log?.(`Simulado: tocando ${it.id}`);
    },
    // Y2: lo que YouTube pondría después. Datos inventados pero estables para cada video (se calculan del id).
    // Si el título del video lleva «sinsig», imita que la página no deja leer nada (listas vacías).
    async siguientes(idEsperado) {
      if (!item || (idEsperado && idEsperado !== item.id)) return { continuacion: null, recomendados: [] };
      if (/sinsig/.test(item.titulo || '')) return { continuacion: null, recomendados: [] };
      const n = [...item.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 99999999, 7);
      const mk = (k, nom) => ({
        proveedor: 'youtube', id: `${nom}${String((n + k) % 100000000).padStart(8, '0')}`.slice(0, 11),
        titulo: `${nom === 'con' ? 'A continuación' : 'Recomendado'} ${k} de ${item.titulo}`, autor: 'Canal simulado',
        duracion: 20, miniatura: null,
      });
      return { continuacion: mk(1, 'con'), recomendados: [2, 3, 4, 5, 6].map((k) => mk(k, 'rec')) };
    },
    // Y4: inicio inventado y estable. Con fuente «music» hay tres estantes; con «youtube», uno.
    // `inicioFalla` y `inicioVacio` los pone la prueba para imitar a YouTube sin dejar leer.
    async inicio(fuente, refrescar = false) {
      if (modoInicio === 'falla') throw new Error('YouTube cambió su página');
      if (modoInicio === 'vacio') return { fuente, secciones: [], leido: new Date().toISOString() };
      const mk = (pre, k, extra = '') => ({
        proveedor: 'youtube', id: `${pre}${String(1000 + k).padStart(8, '0')}`.slice(0, 11),
        titulo: `${extra}${pre === 'ini' ? 'Inicio' : 'Estante'} ${k}`, autor: 'Canal simulado', duracion: k % 7 === 0 ? null : 120 + k, miniatura: null,
      });
      const lista = (pre, n, extra) => Array.from({ length: n }, (_, i) => mk(pre, i + 1, extra));
      const secciones = fuente === 'music'
        ? [{ titulo: 'Escucha de nuevo', items: lista('mus', 6) }, { titulo: 'Mixes para ti', items: lista('mix', 5) }, { titulo: 'Canciones del momento', items: lista('mom', 8) }]
        : [{ titulo: 'Recomendado para ti', items: lista('ini', 12) }];
      return { fuente, secciones, leido: new Date().toISOString() };
    },
    // Solo pruebas: cambia cómo responde `inicio` ('normal' | 'falla' | 'vacio').
    modoInicio(m) { modoInicio = m; },
    // Y5b: listas de la cuenta inventadas y estables. «PLsimgrande» tiene 600 en YouTube; el agente lee 500 (el tope).
    async listasCuenta() {
      lecturasListas++;
      if (modoListas === 'falla') throw new Error('YouTube no cargó la página');
      if (modoListas === 'vacio') return { cuenta: [], leido: new Date().toISOString() };
      return {
        cuenta: LISTAS_SIM.map(([id, nombre, n]) => ({ id, nombre, total: n, miniatura: null })),
        leido: new Date().toISOString(),
      };
    },
    async listaCuenta(id) {
      lecturasListas++;
      if (modoListas === 'falla') throw new Error('YouTube no cargó la página');
      const l = LISTAS_SIM.find((x) => x[0] === id) || LISTAS_BUS.find((x) => x[0] === id);
      if (!l || modoListas === 'vacio') return { id, nombre: l ? l[1] : 'Lista de YouTube', items: [], leido: new Date().toISOString() };
      const pre = id.slice(-3).replace(/[^\w]/g, 'x');
      const items = Array.from({ length: Math.min(l[2], 500) }, (_, i) => ({
        proveedor: 'youtube', id: `c${pre}${String(i + 1).padStart(7, '0')}`.slice(0, 11),
        titulo: `${l[1]} · canción ${i + 1}`, autor: 'Canal de la cuenta', duracion: 20 + (i % 5), miniatura: null,
      }));
      return { id, nombre: l[1], autor: LISTAS_BUS.some((x) => x[0] === id) ? 'Canal de listas' : '', items, leido: new Date().toISOString() };
    },
    // Solo pruebas: cambia cómo responden las listas de la cuenta ('normal' | 'falla' | 'vacio') y cuenta lecturas.
    modoListas(m) { modoListas = m; },
    lecturasListas() { return lecturasListas; },
    async cargado() { return !!item; },
    async estado() { return item ? { id: item.id, titulo: item.titulo, autor: item.autor, pausado, posicion, duracion, envivo: false, anuncio: false } : null; },
    // Solo pruebas: alguien cambió el video directamente en el navegador de Prometeo.
    cambiarAMano(v) { item = v; pausado = false; posicion = 0; duracion = v.duracion || 20; arrancar(); },
    async control(a, s) {
      if (!item) return;
      if (a === 'pausa') pausado = true;
      else if (a === 'reanudar') { pausado = false; arrancar(); }
      else if (a === 'ir') posicion = s;
    },
    async detener() { item = null; pausado = true; posicion = 0; clearInterval(reloj); },
  };
}
