import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { api, appAdmin, appCajero } from './ayudas/app.ts';
import { ALMACENES, nuevoMundo, politica } from './ayudas/comun.ts';

const sqlite = ALMACENES.find((a) => a.nombre === 'sqlite')!;

test('MS1 mensajes: Administración elige tienda; cada caja anota que lo recibió y quién lo leyó', async (t) => {
  const ctx = nuevoMundo(sqlite, politica());
  const adm = await appAdmin(ctx);
  const caja = await appCajero(ctx, 'DUO', 1, 'Ana');
  t.after(async () => { await adm.cerrar(); await caja.cerrar(); ctx.limpiar(); });
  await api(adm.url, '/api/admin/cajeros', { nombre: 'Lupe', clave: '4321' });
  await api(adm.url, '/api/admin/cajeros', { nombre: 'Rosa', clave: '5555' });
  for (let i = 0; i < 4; i++) ctx.m.pump();
  // validaciones
  assert.equal((await api(adm.url, '/api/admin/mensajes', { texto: 'x', tiendas: ["DUO"] })).status, 409);
  assert.equal((await api(adm.url, '/api/admin/mensajes', { texto: 'Hola cajas', tiendas: [] })).status, 409);
  // solo London: la caja de DÚO no lo recibe
  await api(adm.url, '/api/admin/mensajes', { texto: 'Solo para London', tiendas: ['LON'] });
  // para DÚO
  await api(adm.url, '/api/admin/mensajes', { texto: 'Aviso para DÚO', tiendas: ['DUO'] });
  for (let i = 0; i < 6; i++) ctx.m.pump();
  await api(caja.url, '/api/login', { usuario: 'Lupe', clave: '4321' });
  const m1 = (await api(caja.url, '/api/mensajes')).json;
  assert.deepEqual(m1.mensajes.map((m: any) => m.texto), ['Aviso para DÚO']);
  assert.equal(m1.sin_leer, 1);
  // Lupe lo abre: queda registrado; Rosa aún lo tiene sin leer
  const m2 = (await api(caja.url, '/api/mensajes/leer', {})).json;
  assert.equal(m2.sin_leer, 0);
  await api(caja.url, '/api/logout', {});
  await api(caja.url, '/api/login', { usuario: 'Rosa', clave: '5555' });
  assert.equal((await api(caja.url, '/api/mensajes')).json.sin_leer, 1);
  for (let i = 0; i < 6; i++) ctx.m.pump();
  const lista = (await api(adm.url, '/api/admin/mensajes')).json.mensajes as any[];
  const d = lista.find((m) => m.texto === 'Aviso para DÚO').destinos;
  assert.ok(d.length > 0 && d.every((x: any) => x.tienda === 'DUO'));
  const c1 = d.find((x: any) => x.caja === 1);
  assert.ok(c1.recibido_en);
  assert.deepEqual(c1.lecturas.map((l: any) => l.cajera), ['Lupe']);
  const lon = lista.find((m) => m.texto === 'Solo para London').destinos;
  assert.ok(lon.every((x: any) => x.tienda === 'LON'));
});

test('MS2 mensajes: la caja ya no lleva la ventanita y Administración los manda y ve quién los leyó', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.POS_CHROMIUM, args: ['--no-sandbox'] });
  const ctx = nuevoMundo(sqlite, politica());
  const adm = await appAdmin(ctx);
  const caja = await appCajero(ctx, 'DUO', 1, 'Ana');
  t.after(async () => { await browser.close(); await adm.cerrar(); await caja.cerrar(); ctx.limpiar(); });
  await api(adm.url, '/api/admin/cajeros', { nombre: 'Lupe', clave: '4321' });
  await api(adm.url, '/api/admin/mensajes', { texto: 'Liz y Margarita traen descuento familiar', tiendas: ['DUO', 'LON'] });
  for (let i = 0; i < 8; i++) ctx.m.pump();
  await api(caja.url, '/api/login', { usuario: 'Lupe', clave: '4321' });
  const pc = await (await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'es-MX' })).newPage();
  await pc.goto(caja.url);
  await pc.waitForSelector('#scan');
  assert.equal(await pc.locator('#msg-barra').count(), 0, 'la ventanita de mensajes ya no está en la barra lateral de la caja');
  assert.equal(await pc.locator('#msg-badge').count(), 0);
  await api(caja.url, '/api/mensajes/leer', {}); // la lectura sigue disponible por la API (la nueva pantalla de mensajes la usará)
  for (let i = 0; i < 8; i++) ctx.m.pump();
  const pa = await (await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'es-MX' })).newPage();
  await pa.goto(adm.url);
  await pa.waitForSelector('#nav');
  await pa.click('#nav button[data-vista="mensajes"]');
  await pa.waitForSelector('.msg-env');
  assert.match(await pa.locator('.msg-env').first().innerText(), /leído por\s*Lupe/);
});

test('MS3 la caja de Windows y la de prueba (que traen su propia página) ya no traen la ventanita de mensajes', async () => {
  const { readFileSync } = await import('node:fs');
  for (const f of ['scripts/construir-caja.mjs', 'scripts/construir-prueba.mjs']) assert.doesNotMatch(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /id="msg-barra"/, f);
});

test('MS4 retirar: la caja ya no lo ve; Administración lo conserva marcado con quién y cuándo', async (t) => {
  const ctx = nuevoMundo(sqlite, politica());
  const adm = await appAdmin(ctx);
  const caja = await appCajero(ctx, 'DUO', 1, 'Ana');
  t.after(async () => { await adm.cerrar(); await caja.cerrar(); ctx.limpiar(); });
  await api(adm.url, '/api/admin/cajeros', { nombre: 'Lupe', clave: '4321' });
  const env = (await api(adm.url, '/api/admin/mensajes', { texto: 'Mensaje de prueba', tiendas: ['DUO', 'LON'] })).json.mensajes[0];
  for (let i = 0; i < 6; i++) ctx.m.pump();
  await api(caja.url, '/api/login', { usuario: 'Lupe', clave: '4321' });
  assert.equal((await api(caja.url, '/api/mensajes')).json.mensajes.length, 1);
  assert.equal((await api(adm.url, '/api/admin/mensajes/retirar', { mensaje_id: 'no-existe' })).status, 409);
  const r = (await api(adm.url, '/api/admin/mensajes/retirar', { mensaje_id: env.mensaje_id })).json.mensajes[0];
  assert.deepEqual([r.mensaje_id, !!r.retirado, r.destinos.length > 0], [env.mensaje_id, true, true]);
  for (let i = 0; i < 6; i++) ctx.m.pump();
  const c = (await api(caja.url, '/api/mensajes')).json;
  assert.deepEqual([c.mensajes.length, c.visibles.length, c.sin_leer], [0, 0, 0]);
});

test('MS5 recibido: en una PC real solo la caja de esa PC acusa recibo (no las otras cajas del mismo proceso)', async (t) => {
  const ctx = nuevoMundo(sqlite, politica());
  t.after(ctx.limpiar);
  ctx.m.ctx.soloAcusaCaja = 'DUO/1';
  const r = ctx.m.central.enviarMensaje({ texto: 'Aviso de prueba', tiendas: ['DUO', 'LON'] }, 'Edgardo');
  assert.equal(r.ok, true);
  for (let i = 0; i < 8; i++) ctx.m.pump();
  const todos = [...ctx.m.cajas.values()].flatMap((c) => c.opsDe('mensaje.recibido')).map((o) => `${o.payload.tienda}/${o.payload.caja}`);
  assert.deepEqual([...new Set(todos)], ['DUO/1']);
});
