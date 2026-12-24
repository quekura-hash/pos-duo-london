import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { it } from 'node:test';
import { chromium } from 'playwright-core';
import { api, appAdmin } from './ayudas/app.ts';
import { ServicioAdmin } from '../src/app/servicio.ts';
import { aplicarManuales } from '../src/metas.ts';
import type { VentaHistorica } from '../src/ventas-historicas.ts';
import { fechaLocal } from '../src/util.ts';
import { ALMACENES, nuevoMundo, politica, porAlmacen } from './ayudas/comun.ts';

const fila = (fecha: string, total: number, folio: number): VentaHistorica => ({ folio, fecha, tipo: 'venta', piezas: 1, total, pago: 'efectivo', pago_original: 'Cash' });

it('MM1 aplicarManuales: un importe positivo sustituye la meta del día; lo demás queda igual', () => {
  assert.deepEqual(aplicarManuales({ a: 1, b: 2 }, { b: 500, c: 700, d: 0 }), { a: 1, b: 500, c: 700 });
  assert.deepEqual(aplicarManuales({ a: 1 }, undefined), { a: 1 });
});

porAlmacen('Metas a mano: Administración fija la meta de un día y se conserva al volver a publicar', (alm) => {
  const admin = (ctx: ReturnType<typeof nuevoMundo>) => new ServicioAdmin({ central: ctx.m.central as never, actor: { rol: 'admin', usuario: 'Edgardo' }, fuente: () => ctx.m.central.repo.ops(), cajas: [{ tienda: 'DUO', caja: 1 }, { tienda: 'LON', caja: 1 }], reloj: ctx.m.reloj });
  it('MM2 la meta a mano manda sobre la calculada, llega a las cajas, sobrevive a un cambio de incremento y «quitar» regresa a la calculada', async (t) => {
    const ctx = nuevoMundo(alm, politica());
    t.after(ctx.limpiar);
    const a = admin(ctx);
    // el reloj de la prueba marca el jueves 1/oct/2026; el día equivalente es el jueves 2/oct/2025
    ctx.m.central.importarVentasHistoricas({ tienda: 'DUO', caja: 1, lote: 'p', por: 'Edgardo', filas: [fila('2025-10-02', 100000, 1)] });
    ctx.m.pump();
    const duo = () => a.metasAdmin().tiendas.find((x) => x.tienda === 'DUO')!;
    const lon = () => a.metasAdmin().tiendas.find((x) => x.tienda === 'LON')!;
    assert.equal(duo().periodos.dia!.meta, 100000);
    assert.equal(lon().sin_historial, true);
    // DÚO: $5,000 a mano hoy; London (sin historial) también puede tener meta del día
    a.guardarMetas({ manuales: { DUO: { '2026-10-01': 5000 }, LON: { '2026-10-01': 7500 } } });
    ctx.m.pump(); ctx.m.pump();
    assert.equal(duo().periodos.dia!.meta, 500000);
    assert.equal(duo().dias[0]!.manual, true);
    assert.equal(duo().dias[1]!.manual, false);
    assert.equal(lon().periodos.dia!.meta, 750000);
    assert.equal(lon().sin_historial, false, 'con una meta a mano la tienda ya tiene meta');
    assert.ok(ctx.m.caja('DUO', 1).metasAvance()!.dia, 'la caja recibe la meta publicada');
    assert.ok(ctx.m.caja('LON', 1).metasAvance()!.dia, 'también London, que no tenía historial');
    // cambiar el incremento vuelve a publicar: la meta a mano no se pierde
    a.guardarMetas({ tiendas: { DUO: { incremento_pct: 5 } } });
    ctx.m.pump(); ctx.m.pump();
    assert.equal(duo().periodos.dia!.meta, 500000);
    assert.equal(duo().dias[1]!.meta, 0, 'los demás días siguen con la calculada (sin historial ese día)');
    // quitar la de DÚO regresa a la calculada con el año pasado + incremento
    a.guardarMetas({ manuales: { DUO: { '2026-10-01': null } } });
    ctx.m.pump(); ctx.m.pump();
    assert.equal(duo().periodos.dia!.meta, 105000);
    assert.equal(duo().dias[0]!.manual, false);
    assert.equal(lon().periodos.dia!.meta, 750000, 'la de London sigue');
    // validaciones
    assert.throws(() => a.guardarMetas({ manuales: { DUO: { '2026-13-45': 100 } } }), /fecha/);
    assert.throws(() => a.guardarMetas({ manuales: { DUO: { '2026-10-02': 1.5 } } }), /pesos enteros/);
    assert.throws(() => a.guardarMetas({ manuales: { XXX: { '2026-10-02': 100 } } }), /no existe/);
  });
});

const chromiumPath = [process.env.POS_CHROMIUM, '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium/chrome-linux/chrome'].find((p) => p && existsSync(p));
it('MM3 [navegador] Administración fija la meta de hoy a mano desde el reporte y la quita', { timeout: 240_000, skip: chromiumPath ? false : 'Chromium no encontrado' }, async (t) => {
  const browser = await chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
  const ctx = nuevoMundo(ALMACENES.find((x) => x.nombre === 'sqlite')!, politica());
  const adm = await appAdmin(ctx);
  t.after(async () => { await browser.close(); await adm.cerrar(); ctx.limpiar(); });
  // la pantalla usa la fecha real: se carga el año pasado de ese mes para que DÚO tenga meta en el mes
  const hoy = fechaLocal(new Date().toISOString());
  const [y, m] = hoy.split('-').map(Number) as [number, number];
  const mes = `${y - 1}-${String(m).padStart(2, '0')}`;
  ctx.m.central.importarVentasHistoricas({ tienda: 'DUO', caja: 1, lote: 'p', por: 'Edgardo', filas: [fila(`${mes}-02`, 100000, 1), fila(`${mes}-03`, 50000, 2)] });
  ctx.m.pump(); ctx.m.pump();
  const errores: string[] = [];
  const a = await (await browser.newContext({ viewport: { width: 1366, height: 1000 }, locale: 'es-MX' })).newPage();
  a.on('pageerror', (e) => errores.push(String(e)));
  await a.goto(adm.url);
  await a.waitForSelector('#nav');
  await a.click('#nav button[data-vista="configuracion"]');
  await a.click('#cfg-tab-metas');
  await a.waitForSelector('#form-metas');
  const filaHoy = a.locator(`[data-reporte-meta="DUO"] tr[data-fecha="${hoy}"]`);
  await filaHoy.locator('.mt-manual').fill('100000');
  await filaHoy.locator('.mt-fijar').click();
  await a.waitForFunction(() => /Meta a mano guardada/.test(document.querySelector('#msg-metas')!.textContent!));
  assert.match((await a.textContent(`[data-reporte-meta="DUO"] tr[data-fecha="${hoy}"]`))!, /\$100,000\.00[\s\S]*a mano/);
  assert.equal((await api(adm.url, '/api/admin/metas')).json.tiendas.find((x: { tienda: string }) => x.tienda === 'DUO').dias.find((d: { fecha: string }) => d.fecha === hoy).meta, 10000000);
  await filaHoy.scrollIntoViewIfNeeded();
  await a.evaluate(() => window.scrollBy(0, 250));
  await a.screenshot({ path: 'docs/capturas/47-meta-a-mano.png' });
  await a.locator(`[data-reporte-meta="DUO"] tr[data-fecha="${hoy}"] .mt-quitar`).click();
  await a.waitForFunction(() => /Meta a mano quitada/.test(document.querySelector('#msg-metas')!.textContent!));
  assert.equal(await a.locator(`[data-reporte-meta="DUO"] tr[data-fecha="${hoy}"] [data-meta-manual]`).count(), 0);
  assert.deepEqual(errores.filter((e) => !/401|403|Failed to load resource/.test(e)), []);
});
