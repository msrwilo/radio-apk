// Prueba el agente desde la misma máquina: node probar.mjs --clave=TU_CLAVE [--q=lofi] [--puerto=8787]
const arg = (n, d) => (process.argv.find((a) => a.startsWith(`--${n}=`)) || `--${n}=${d}`).slice(n.length + 3);
const base = `http://127.0.0.1:${arg('puerto', 8787)}/api`;
const clave = arg('clave', '');
const q = arg('q', 'lofi');
const espera = (s) => new Promise((r) => setTimeout(r, s * 1000));
let ficha = '';
async function pedir(metodo, ruta, cuerpo) {
  const r = await fetch(base + ruta, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(ficha ? { Authorization: `Bearer ${ficha}` } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  return { codigo: r.status, ...j };
}
const resumen = (e) => `${e.codigo} · ${e.actual ? e.actual.titulo : 'nada'} · ${e.pausado ? 'pausa' : 'suena'} · ${e.envivo ? 'en vivo' : e.posicion + 's'} · cola ${e.cola?.length}/${e.indice}${e.error ? ' · ERROR: ' + e.error : ''}`;
const paso = (t) => console.log(`\n== ${t}`);

paso('salud'); console.log(await pedir('GET', '/salud'));
paso('sin ficha debe dar 401'); console.log((await pedir('GET', '/estado')).codigo);
paso('clave mala debe dar 401'); console.log((await pedir('POST', '/sesion', { clave: 'mala-mala' })).codigo);
paso('entrar'); const s = await pedir('POST', '/sesion', { clave, nombre: 'prueba' });
if (!s.ficha) { console.log(s); process.exit(1); } ficha = s.ficha; console.log('ficha recibida');
paso(`buscar «${q}»`); const b = await pedir('GET', `/buscar?proveedor=youtube&q=${encodeURIComponent(q)}`);
if (!b.resultados?.length) { console.log(b); process.exit(1); }
b.resultados.slice(0, 5).forEach((r, i) => console.log(`${i + 1}. ${r.titulo} — ${r.autor} (${r.duracion ? r.duracion + ' s' : 'en vivo'})`));
// Y9 (0.1.14): listas de reproducción que YouTube puso entre los resultados.
console.log(`Listas: ${(b.listas || []).length}`); (b.listas || []).forEach((l) => console.log(`   [antes del ${l.antesDe + 1}] ${l.nombre} — ${l.autor} (${l.total ?? '?'} canciones, ${l.id})`));
paso('reproducir el 1'); console.log(resumen(await pedir('POST', '/reproducir', b.resultados[0])));
paso('agregar el 2 y el 3 al final'); await pedir('POST', '/cola/agregar', b.resultados[1]); console.log(resumen(await pedir('POST', '/cola/agregar', b.resultados[2])));
await espera(6); paso('estado a los 6 s'); const e6 = await pedir('GET', '/estado'); console.log(resumen(e6));
paso('a continuación de YouTube y recomendados (agente 0.1.7)');
console.log(e6.continuacion ? `a continuación: ${e6.continuacion.titulo} — ${e6.continuacion.autor} (${e6.continuacion.duracion ? e6.continuacion.duracion + ' s' : '?'})` : 'a continuación: NO SE PUDO LEER (mira registro.log)');
console.log(`recomendados: ${e6.recomendados?.length ?? 'no vienen'}`);
(e6.recomendados || []).slice(0, 3).forEach((r, i) => console.log(`  ${i + 1}. ${r.titulo} — ${r.autor}`));
paso('pausa'); console.log(resumen(await pedir('POST', '/control', { accion: 'pausa' })));
await espera(2); paso('reanudar'); console.log(resumen(await pedir('POST', '/control', { accion: 'reanudar' })));
paso('siguiente (con cola propia toca la de la cola)'); console.log(resumen(await pedir('POST', '/control', { accion: 'siguiente' })));
paso('anterior (lleva menos de 3 s: vuelve al anterior)'); console.log(resumen(await pedir('POST', '/control', { accion: 'anterior' })));
paso('mostrar ventana'); console.log((await pedir('POST', '/ventana', { accion: 'mostrar' })).ventana);
await espera(3);
paso('ocultar ventana'); console.log((await pedir('POST', '/ventana', { accion: 'ocultar' })).ventana);
paso('vaciar la cola'); console.log(resumen(await pedir('POST', '/cola/vaciar')));
console.log('\nListo.');
