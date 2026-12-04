import assert from 'node:assert/strict';
import { it } from 'node:test';
import { calcularDescuentos, esReducidoVip } from '../src/promociones.ts';
import { REDUCIDO_VIP_INICIAL } from '../src/proyecciones.ts';
import { api, appAdmin, appCajero } from './ayudas/app.ts';
import { ALMACENES, nuevoMundo, politica } from './ayudas/comun.ts';

const sqlite = ALMACENES.find((a) => a.nombre === 'sqlite')!;
const linea = (id: string, descripcion: string, marca: string, departamento: string, precio: number) => ({ linea_id: id, item_id: id, item_no: id, codigo: id, descripcion, marca, estilo: '', lote: '', departamento, qty: 1, precio_unit: precio, descuento: 0, importe: precio }) as never;
const HOY = '2026-12-04';
const familia = { marcas: ["Victoria's Secret"], departamentos: ['Skincare'], reducido: REDUCIDO_VIP_INICIAL };
const montos = (r: ReturnType<typeof calcularDescuentos>) => Object.fromEntries(r.lineas.map((l) => [l.linea_id, l.descuento]));

it('VR1 el motor: ropa al porcentaje del cliente y bolsos, accesorios y LEE al reducido; Andrea (sin reducido) al 50 % en todo; Victoria\'s Secret sin descuento', () => {
  const lineas = [
    linea('ropa', 'Blusa floral', 'ACME', 'Dama', 100000),
    linea('aretes', 'ARETES dorados', 'FASHION', 'Accesorios', 20000),
    linea('bolso', 'Bolso mini', 'ACME', 'Bolsos y Carteras', 50000),
    linea('cartera', 'Cartera piel', 'ACME', 'Bolsos y Carteras', 30000),
    linea('pashmina', 'Pashmina S/M', 'ACME', 'Accesorios', 18900),
    linea('bufanda', 'Bufanda lana', 'ACME', 'Accesorios', 25000),
    linea('cinto', 'Cinto Valiz', 'ACME', 'Accesorios', 19900),
    linea('collar', 'Collar perlas', 'ACME', 'Accesorios', 10000),
    linea('popular', 'AP 1 X ACCESORIO POPULAR', 'AP', 'Accesorios', 5500),
    linea('fashion', 'Accesorio fashion', 'FASHION', 'Accesorios', 15000),
    linea('bolsa', 'Bolsa de mano', 'ACME', 'Bolsos y Carteras', 40000),
    linea('lee', 'Pantalon recto', 'LEE', 'Caballero', 80000),
    linea('vs', 'Brasier', "Victoria's Secret", 'Lenceria', 90000),
  ];
  // Liz y Margarita: 25 % en general, 15 % en bolsos, accesorios y LEE
  const liz = { id: 'vip-liz', nombre: 'Liz Palafox', pct: 25, pct_reducido: 15, ...familia };
  const r = calcularDescuentos(lineas, [], null, HOY, () => 0, 'DUO', null, liz);
  assert.deepEqual(montos(r), {
    ropa: 25000, // 25 %
    aretes: 3000, bolso: 7500, cartera: 4500, pashmina: 2800, bufanda: 3800, cinto: 3000, collar: 1500, popular: 800, fashion: 2300, bolsa: 6000, lee: 12000, // 15 %, en pesos enteros ($28.35 → $28; $37.50 → $38; $29.85 → $30)
    vs: 0, // excepción
  });
  assert.equal(r.lineas[0]!.descuento_detalle![0]!.nombre, 'Descuento VIP 25% (15% en bolsos y accesorios): Liz Palafox');
  // Andrea Villalobos: 50 % en todo (menos Victoria's Secret): sin porcentaje reducido, nada cambia
  const andrea = { id: 'vip-andrea', nombre: 'Andrea Villalobos', pct: 50, pct_reducido: null, ...familia };
  const ra = calcularDescuentos(lineas, [], null, HOY, () => 0, 'DUO', null, andrea);
  assert.deepEqual([montos(ra).ropa, montos(ra).bolso, montos(ra).lee, montos(ra).aretes, montos(ra).vs], [50000, 25000, 40000, 10000, 0]);
  assert.equal(ra.lineas[0]!.descuento_detalle![0]!.nombre, 'Descuento VIP 50%: Andrea Villalobos');
  // un cliente sin lista (cliente antiguo): el reducido no hace nada
  const sinLista = calcularDescuentos(lineas, [], null, HOY, () => 0, 'DUO', null, { id: 'v', nombre: 'Sin Lista', pct: 25, pct_reducido: 15, marcas: [], departamentos: [] });
  assert.equal(montos(sinLista).bolso, 12500);
});

it('VR2 cómo se busca: por el inicio de una palabra de la descripción, sin importar mayúsculas ni acentos; las marcas, palabra completa', () => {
  const r = REDUCIDO_VIP_INICIAL;
  for (const d of ['ARETES', 'Aretes largos', 'Set de collares', 'Bolsos de dama', 'CARTERA', 'Bufandas', 'Cintos', 'pashmina', 'Accesorios de noche', 'Porta-bolso']) assert.equal(esReducidoVip({ descripcion: d, marca: 'X' }, r), true, d);
  for (const d of ['Blusa', 'Escollar', 'Carrete', 'Vestido', 'Pantalon cintura alta', 'Sombrero']) assert.equal(esReducidoVip({ descripcion: d, marca: 'X' }, { palabras: ['arete', 'collar', 'bolso', 'cinto'], marcas: [] }), false, d);
  // las bolsas de regalo del catálogo también llevan el reducido (15 %); las cajas y envolturas, no
  for (const d of ['BOLSA DE REGALO', 'bolsa de regalo', 'BOLSA DE REGALO CHICA', 'BOLSA REGALO', 'BOLSA D REGALO', 'bolsa de 15']) assert.equal(esReducidoVip({ descripcion: d, marca: '' }, r), true, d);
  for (const d of ['CAJA DE REGALO', 'caja grande navidad', 'ENVOLTURA CHICA RAYAS']) assert.equal(esReducidoVip({ descripcion: d, marca: '' }, r), false, d);
  assert.equal(esReducidoVip({ descripcion: 'Pantalon', marca: 'LEE' }, r), true);
  assert.equal(esReducidoVip({ descripcion: 'Pantalon', marca: 'Lee Jeans' }, r), true);
  assert.equal(esReducidoVip({ descripcion: 'Pantalon', marca: 'LEEDS' }, r), false);
  assert.equal(esReducidoVip({ descripcion: 'Pantalon', marca: 'Kelee' }, r), false);
});

it('VR3 de punta a punta: Administración guarda el % en bolsos y accesorios y la lista; la caja lo ve, aplica 25 % a la ropa y 15 % a bolsos y accesorios, y lo conserva al editar al cliente', async (t) => {
  const ctx = nuevoMundo(sqlite, politica());
  const adm = await appAdmin(ctx);
  const caja = await appCajero(ctx, 'DUO', 1, 'Lupe');
  t.after(async () => { await adm.cerrar(); await caja.cerrar(); ctx.limpiar(); });
  await api(adm.url, '/api/admin/cajeros', { nombre: 'Lupe', clave: '4321' });
  // validación: entero de 1 a 100 (vacío = el mismo)
  assert.equal((await api(adm.url, '/api/admin/vip', { nombre: 'Liz Palafox', pct: 25, pct_reducido: 0 })).status >= 400, true);
  assert.equal((await api(adm.url, '/api/admin/vip', { nombre: 'Liz Palafox', pct: 25, pct_reducido: 12.5 })).status >= 400, true);
  const alta = await api(adm.url, '/api/admin/vip', { nombre: 'Liz Palafox', pct: 25, pct_reducido: 15 });
  assert.equal(alta.status, 200, JSON.stringify(alta.json));
  const liz = alta.json.clientes[0];
  assert.deepEqual([liz.pct, liz.pct_reducido], [25, 15]);
  // la lista inicial viene de fábrica y se puede editar sin perder el resto
  assert.deepEqual(alta.json.excepciones.reducido, REDUCIDO_VIP_INICIAL);
  const ex = await api(adm.url, '/api/admin/vip/excepciones', { marcas: ["Victoria's Secret"], departamentos: ['Skincare'], reducido_palabras: ['bolso', 'arete'], reducido_marcas: ['LEE'] });
  assert.deepEqual(ex.json.excepciones.reducido, { palabras: ['bolso', 'arete'], marcas: ['LEE'] });
  const soloExcepciones = await api(adm.url, '/api/admin/vip/excepciones', { marcas: ['Skincare'], departamentos: [] });
  assert.deepEqual(soloExcepciones.json.excepciones.reducido, { palabras: ['bolso', 'arete'], marcas: ['LEE'] }, 'si no se manda la lista, se conserva');
  await api(adm.url, '/api/admin/vip/excepciones', { marcas: [], departamentos: [], reducido_palabras: ['bolso', 'arete'], reducido_marcas: ['LEE'] });
  // editar al cliente sin mandar el reducido lo conserva; mandarlo vacío lo quita
  const edit = await api(adm.url, '/api/admin/vip', { id: liz.id, telefono: '6861234567' });
  assert.equal(edit.json.clientes[0].pct_reducido, 15);
  for (let i = 0; i < 4; i++) ctx.m.pump();
  assert.equal((await api(caja.url, '/api/login', { usuario: 'Lupe', clave: '4321' })).status, 200);
  assert.deepEqual((await api(caja.url, '/api/venta/vip')).json.vips, [{ id: liz.id, nombre: 'Liz Palafox', pct: 25, pct_reducido: 15 }]);
  // una venta: jeans $899 (ropa, 25 %) y un bolso de $500 dado de alta desde la caja (15 %)
  const c = (await api(caja.url, '/api/venta/nueva', {})).json.cart;
  await api(caja.url, '/api/venta/escanear', { cart: c, codigo: '0002026090782' });
  const alta2 = await api(caja.url, '/api/venta/nuevo-articulo', { cart: c, codigo: '202612040', descripcion: 'BOLSO MINI', marca: 'ACME', estilo: 'B1', lote: '1', departamento: 'Dama', precio: 50000, clave: '4321' });
  assert.equal(alta2.status, 200, JSON.stringify(alta2.json));
  const ok = await api(caja.url, '/api/venta/vip', { cart: c, vip_id: liz.id, clave: '4321' });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  // 25 % de 899 = 224.75 → $225 ; 15 % de 500 = $75
  assert.equal(ok.json.carrito.descuentos, 22500 + 7500, JSON.stringify(ok.json.carrito));
  assert.equal(ok.json.carrito.total, 89900 + 50000 - 30000);
  assert.deepEqual([ok.json.carrito.vip.pct, ok.json.carrito.vip.pct_reducido], [25, 15]);
  // quitar el reducido: todo vuelve al 25 %
  assert.equal((await api(adm.url, '/api/admin/vip', { id: liz.id, pct_reducido: null })).json.clientes[0].pct_reducido, null);
});
