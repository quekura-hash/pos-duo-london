import assert from 'node:assert/strict';
import { it } from 'node:test';
import { calcularDescuentos } from '../src/promociones.ts';
import { REDUCIDO_VIP_INICIAL } from '../src/proyecciones.ts';
import { api, appAdmin } from './ayudas/app.ts';
import { ALMACENES, nuevoMundo, politica } from './ayudas/comun.ts';

const sqlite = ALMACENES.find((a) => a.nombre === 'sqlite')!;
const linea = (id: string, descripcion: string, marca: string, precio: number) => ({ linea_id: id, item_id: id, item_no: id, codigo: id, descripcion, marca, estilo: '', lote: '', departamento: 'Dama', qty: 1, precio_unit: precio, descuento: 0, importe: precio, descuento_detalle: [] }) as any;
const montos = (r: ReturnType<typeof calcularDescuentos>) => Object.fromEntries(r.lineas.map((l) => [l.linea_id, l.descuento]));

it('VX1 palabras en la descripción que no llevan descuento VIP: al inicio de la palabra, sin acentos ni mayúsculas; ganan al porcentaje reducido', () => {
  const lineas = [linea('ropa', 'Blusa floral', 'ACME', 100000), linea('perfume', 'PERFUMES Mujer 50ml', 'ACME', 80000), linea('aretes', 'ARETES dorados', 'ACME', 20000), linea('regalo', 'Tarjeta de Regalo', 'ACME', 40000)];
  const v = { id: 'v', nombre: 'Liz', pct: 25, pct_reducido: 15, marcas: [], departamentos: [], palabras: ['perfume', 'regalo'], reducido: REDUCIDO_VIP_INICIAL };
  assert.deepEqual(montos(calcularDescuentos(lineas, [], null, '2026-12-04', () => 0, 'DUO', null, v)), { ropa: 25000, perfume: 0, aretes: 3000, regalo: 0 });
  // sin la lista, todo lleva descuento
  const sin = calcularDescuentos(lineas, [], null, '2026-12-04', () => 0, 'DUO', null, { ...v, palabras: [] });
  assert.equal(montos(sin).perfume, 20000);
});

it('VX2 Administración guarda las palabras y se conservan si no se mandan', async (t) => {
  const ctx = nuevoMundo(sqlite, politica());
  const adm = await appAdmin(ctx);
  t.after(async () => { await adm.cerrar(); ctx.limpiar(); });
  const a = await api(adm.url, '/api/admin/vip/excepciones', { marcas: ['Skincare'], departamentos: [], palabras: ['perfume', ' gift  card '] });
  assert.deepEqual(a.json.excepciones.palabras, ['perfume', 'gift card']);
  const b = await api(adm.url, '/api/admin/vip/excepciones', { marcas: [], departamentos: [] });
  assert.deepEqual(b.json.excepciones.palabras, ['perfume', 'gift card']);
  assert.equal((await api(adm.url, '/api/admin/vip/excepciones', { palabras: ['x'] })).status >= 400, true);
});
