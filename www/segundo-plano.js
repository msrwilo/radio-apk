// Permisos para que la música siga con la app atrás o la pantalla apagada (29 dic 2026). Solo corre dentro de la APK.
// Al abrir pide lo que falte: notificaciones, batería sin restricciones y, en las marcas que lo tienen, su ajuste propio.
// Queda un renglón en Ajustes para volver a hacerlo. Lado nativo: SegundoPlanoPlugin.java.
import { confirmar } from './ui-comun.js?v=1';

const K_BATERIA = 'radio.segundoplano.pospuesto';
const K_MARCA = 'radio.segundoplano.marca';
const K_AVISOS = 'radio.segundoplano.avisos';
const ESPERA = 7 * 24 * 3600 * 1000; // si dice que no, se vuelve a preguntar a los 7 días

const MARCAS = {
  xiaomi: { titulo: 'Un ajuste más de Xiaomi', texto: 'Xiaomi cierra las apps por su cuenta. En la lista que se abre, activa «La Fortaleza Radio» y vuelve con la flecha de atrás.' },
  oppo: { titulo: 'Un ajuste más de tu teléfono', texto: 'Este teléfono cierra las apps por su cuenta. En la pantalla que se abre, permite a «La Fortaleza Radio» iniciarse sola y seguir en segundo plano.' },
  coche: { titulo: 'Un ajuste más del coche', texto: 'La pantalla del coche cierra las apps por su cuenta. En la lista que se abre, marca «La Fortaleza Radio».' }
};

export function crearSegundoPlano({ toast, opciones }) {
  const C = window.Capacitor;
  const S = C && C.Plugins && C.Plugins.SegundoPlano;
  if (!S) return null;
  const leer = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const poner = (k, v) => { try { localStorage.setItem(k, String(v)); } catch { /* */ } };
  let ocupado = false;

  const fila = document.createElement('div');
  fila.className = 'opt';
  fila.innerHTML = '<span>Segundo plano</span><div class="seg"><button type="button" class="on">…</button></div>';
  const boton = fila.querySelector('button');
  if (opciones) opciones.appendChild(fila);
  const pintar = e => { boton.textContent = e.bateria && !e.restringida ? 'Permitido' : 'Permitir'; };

  async function pedir(aMano) {
    if (ocupado) return;
    ocupado = true;
    try {
      let e = await S.estado();
      pintar(e);
      if (e.oculta) return;
      if (!e.avisos && (aMano || !leer(K_AVISOS))) { poner(K_AVISOS, 1); e = await S.pedirAvisos(); }
      if (!e.bateria || e.restringida) {
        if (!aMano && Date.now() - Number(leer(K_BATERIA) || 0) < ESPERA) return;
        const si = await confirmar({
          titulo: 'Música con la pantalla apagada',
          texto: e.restringida
            ? 'El segundo plano está prohibido para la radio. En la ficha que se abre, entra a Batería y elige «Sin restricciones».'
            : 'Android preguntará si la radio puede ejecutarse siempre en segundo plano. Elige «Permitir» para que la música no se corte.',
          boton: 'Continuar'
        });
        if (!si) { poner(K_BATERIA, Date.now()); return; }
        e = await S.pedirBateria();
        pintar(e);
        if (!e.bateria || e.restringida) { poner(K_BATERIA, Date.now()); return; }
      }
      const m = MARCAS[e.fabricante];
      if (m && (aMano || !leer(K_MARCA))) {
        poner(K_MARCA, 1);
        if (await confirmar({ titulo: m.titulo, texto: m.texto, boton: 'Abrir el ajuste' })) await S.abrirFabricante();
      } else if (aMano) toast('Segundo plano permitido', 'La música sigue con la pantalla apagada');
    } catch (err) {
      if (aMano) toast('No se pudo abrir el ajuste', (err && err.message) || '');
    } finally { ocupado = false; }
  }

  boton.addEventListener('click', ev => { ev.stopPropagation(); pedir(true); });
  setTimeout(() => pedir(false), 1500);
  return { pedir };
}
