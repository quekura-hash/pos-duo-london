import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { api, appAdmin, appCajero } from './ayudas/app.ts';
import { ALMACENES, nuevoMundo, politica } from './ayudas/comun.ts';

const sqlite = ALMACENES.find((a) => a.nombre === 'sqlite')!;

test('DO1 aviso de cambio de dólar: solo cuando cambia, una vez por caja, con «Enterada» registrada', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.POS_CHROMIUM, args: ['--no-sandbox'] });
  const ctx = nuevoMundo(sqlite, politica());
  const adm = await appAdmin(ctx);
  const caja = await appCajero(ctx, 'DUO', 1, 'Ana');
  t.after(async () => { await browser.close(); await adm.cerrar(); await caja.cerrar(); ctx.limpiar(); });
  await api(adm.url, '/api/admin/cajeros', { nombre: 'Lupe', clave: '4321' });
  await api(adm.url, '/api/admin/tipo-cambio', { tasa: 184000, confirmar: true });
  for (let i = 0; i < 6; i++) ctx.m.pump();
  await api(caja.url, '/api/login', { usuario: 'Lupe', clave: '4321' });
  // el primer precio no avisa
  assert.equal((await api(caja.url, '/api/tipo-cambio')).json.tipo_cambio.aviso, null);
  await api(adm.url, '/api/admin/tipo-cambio', { tasa: 187500, confirmar: true });
  for (let i = 0; i < 6; i++) ctx.m.pump();
  const a = (await api(caja.url, '/api/tipo-cambio')).json.tipo_cambio.aviso;
  assert.deepEqual([a.anterior, a.texto], ['18.40', '18.75']);
  const pc = await (await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'es-MX' })).newPage();
  await pc.goto(caja.url);
  await pc.waitForSelector('#dlg-aviso-dolar[open]');
  assert.match(await pc.locator('#dlg-aviso-dolar').innerText(), /Recuerda actualizar el letrero del precio del dólar/);
  await pc.keyboard.press('Escape');
  assert.equal(await pc.locator('#dlg-aviso-dolar[open]').count(), 1, 'no se cierra sin Enterada');
  await pc.click('#dolar-enterada');
  await pc.waitForFunction(() => !document.querySelector('#dlg-aviso-dolar[open]'));
  assert.equal((await api(caja.url, '/api/tipo-cambio')).json.tipo_cambio.aviso, null);
});
