import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { chromium } from 'playwright-core';
import { api, appCajero } from './ayudas/app.ts';
import { ALMACENES, nuevoMundo, politica } from './ayudas/comun.ts';

const RAIZ = join(import.meta.dirname, '..');
const chromiumPath = [process.env.POS_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium/chrome-linux/chrome'].find((p) => p && existsSync(p));
const sqlite = ALMACENES.find((a) => a.nombre === 'sqlite')!;
const MASCADA = '7501234567890'; // $120
const BOLSA = '0000000000017'; // $450

describe('[navegador real] Cambio de una venta de la otra caja: botón en «Hacer cambio», diferencia solo con tarjeta', { timeout: 240_000, skip: chromiumPath ? false : 'Chromium no encontrado (defina POS_CHROMIUM)' }, () => {
  it('EU1 la pantalla dice «Ticket»; una venta de la Caja 2 se puede cambiar en la Caja 1 y la diferencia solo se cobra con tarjeta', async (t) => {
    const browser = await chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
    const ctx = nuevoMundo(sqlite, politica());
    const c1 = await appCajero(ctx, 'DUO', 1, 'Ana');
    const c2 = await appCajero(ctx, 'DUO', 2, 'Beto');
    t.after(async () => { await browser.close(); await c1.cerrar(); await c2.cerrar(); ctx.limpiar(); });
    // la clienta compra una mascada en efectivo en la Caja 2
    const cart = (await api(c2.url, '/api/venta/nueva', {})).json.cart;
    await api(c2.url, '/api/venta/escanear', { cart, codigo: MASCADA });
    await api(c2.url, '/api/venta/cobrar-efectivo', { cart, recibido: 12000 });
    ctx.m.pump(); ctx.m.pump(); ctx.m.pump();

    const page = await (await browser.newContext({ viewport: { width: 1366, height: 820 }, locale: 'es-MX' })).newPage();
    const errores: string[] = [];
    page.on('pageerror', (e) => errores.push(String(e)));
    await page.goto(c1.url);
    await page.click('#btn-devolucion');
    await page.waitForSelector('#form-buscar-venta');
    // la etiqueta dice «Ticket», no «Folio»
    assert.match((await page.textContent('label:has(#bv-folio)'))!, /^\s*Ticket/);
    assert.doesNotMatch((await page.textContent('#form-buscar-venta'))!, /Folio/);
    await page.fill('#bv-folio', 'D2-000001');
    await page.press('#bv-folio', 'Enter');
    await page.waitForSelector('[data-venta-ajena]');
    assert.match((await page.textContent('[data-venta-ajena]'))!, /Esta venta se hizo en la Caja 2/);
    assert.doesNotMatch((await page.textContent('[data-venta-ajena]'))!, /\$120\.00/, 'no se muestran importes de la otra caja');
    await page.screenshot({ path: join(RAIZ, 'docs', 'capturas', 'cambio-entre-cajas-1-buscar.png') });

    // se acepta el cambio aquí y se escanea algo más caro
    await page.fill('[data-venta-ajena] input[data-linea]', '1');
    await page.click('#btn-cambio-otra-caja');
    await page.waitForSelector('#dlg-datos-cambio[open]');
    await page.fill('#dc-nombre', 'Ana López'); await page.fill('#dc-telefono', '6531234567'); await page.fill('#dc-motivo', 'quiso otra cosa');
    await page.click('#form-datos-cambio button[type=submit]');
    await page.waitForSelector('#cuerpo tr.fila-cambio');
    // con la mercancía recibida y nada que llevarse hay saldo a favor: aquí no se devuelve dinero
    await page.waitForSelector('#saldo-favor-monto');
    assert.match((await page.textContent('#saldo-favor-texto'))!, /Caja 2.*igual o más/);
    assert.equal(await page.locator('#btn-devolver-dinero').isVisible(), false, 'no hay botón de devolver dinero');
    await page.fill('#scan', BOLSA); await page.press('#scan', 'Enter');
    await page.waitForSelector('#aviso-entre-cajas:not([hidden])');
    assert.match((await page.textContent('#aviso-entre-cajas'))!, /Caja 2.*\$330\.00.*solo con tarjeta/);
    assert.equal(await page.textContent('#total'), '$330.00');
    for (const f of ['efectivo', 'mixto', 'regalo', 'credito']) assert.equal(await page.isDisabled(`[data-forma="${f}"]`), true, `${f} no se permite`);
    assert.equal(await page.getAttribute('[data-forma="tarjeta"]', 'aria-pressed'), 'true', 'la tarjeta queda elegida');
    await page.screenshot({ path: join(RAIZ, 'docs', 'capturas', 'cambio-entre-cajas-2-cobro.png') });

    // se cobra con tarjeta
    await page.fill('#tj-auth', '7c2a');
    await page.click('#btn-cobrar');
    await page.waitForSelector('#dlg-ticket[open] #ticket-texto');
    const ticket = (await page.textContent('#ticket-texto'))!;
    assert.match(ticket, /SE RECIBIÓ A CAMBIO:[\s\S]*MASCADA/);
    assert.match(ticket, /Venta original: D2-000001/);
    assert.match(ticket, /Cambio entre cajas: venta de la Caja 2/);
    assert.match(ticket, /TOTAL A PAGAR\s+\$330\.00/);
    await page.screenshot({ path: join(RAIZ, 'docs', 'capturas', 'cambio-entre-cajas-3-ticket.png') });
    assert.deepEqual(errores, []);
  });
  it('EU2 en la Caja 2 una venta de la Caja 1 se cambia con la diferencia solo en efectivo: el botón de tarjeta queda deshabilitado', async (t) => {
    const browser = await chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
    const ctx = nuevoMundo(sqlite, politica());
    const c1 = await appCajero(ctx, 'DUO', 1, 'Ana');
    const c2 = await appCajero(ctx, 'DUO', 2, 'Beto');
    t.after(async () => { await browser.close(); await c1.cerrar(); await c2.cerrar(); ctx.limpiar(); });
    const cart = (await api(c1.url, '/api/venta/nueva', {})).json.cart;
    await api(c1.url, '/api/venta/escanear', { cart, codigo: MASCADA });
    await api(c1.url, '/api/venta/cobrar-efectivo', { cart, recibido: 12000 });
    ctx.m.pump(); ctx.m.pump(); ctx.m.pump();
    const page = await (await browser.newContext({ viewport: { width: 1366, height: 820 }, locale: 'es-MX' })).newPage();
    const errores: string[] = [];
    page.on('pageerror', (e) => errores.push(String(e)));
    await page.goto(c2.url);
    await page.click('#btn-devolucion');
    await page.waitForSelector('#form-buscar-venta');
    await page.fill('#bv-folio', 'D1-000001');
    await page.press('#bv-folio', 'Enter');
    await page.waitForSelector('[data-venta-ajena]');
    assert.equal(await page.isDisabled('#btn-cambio-otra-caja'), true, 'el botón de tarjeta solo está habilitado en la Caja 1');
    assert.equal(await page.isDisabled('#btn-cambio-otra-caja-efectivo'), false);
    await page.fill('[data-venta-ajena] input[data-linea]', '1');
    await page.click('#btn-cambio-otra-caja-efectivo');
    await page.waitForSelector('#dlg-datos-cambio[open]');
    await page.fill('#dc-nombre', 'Ana López'); await page.fill('#dc-telefono', '6531234567'); await page.fill('#dc-motivo', 'quiso otra cosa');
    await page.click('#form-datos-cambio button[type=submit]');
    await page.waitForSelector('#cuerpo tr.fila-cambio');
    await page.fill('#scan', BOLSA); await page.press('#scan', 'Enter');
    await page.waitForSelector('#aviso-entre-cajas:not([hidden])');
    assert.match((await page.textContent('#aviso-entre-cajas'))!, /Caja 1.*\$330\.00.*solo en efectivo/);
    for (const f of ['tarjeta', 'mixto', 'regalo', 'credito']) assert.equal(await page.isDisabled(`[data-forma="${f}"]`), true, `${f} no se permite`);
    assert.equal(await page.getAttribute('[data-forma="efectivo"]', 'aria-pressed'), 'true', 'el efectivo queda elegido');
    await page.fill('#recibido', '330');
    await page.click('#btn-cobrar');
    await page.waitForSelector('#dlg-ticket[open] #ticket-texto');
    assert.match((await page.textContent('#ticket-texto'))!, /Cambio entre cajas: venta de la Caja 1/);
    assert.deepEqual(errores, []);
  });
});
