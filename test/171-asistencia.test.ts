import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { horarioVigente, reporteAsistencia, semanaLunes } from '../src/asistencia.ts';
import { api, appAdmin, appCajero } from './ayudas/app.ts';
import { ALMACENES, nuevoMundo, politica } from './ayudas/comun.ts';

const sqlite = ALMACENES.find((a) => a.nombre === 'sqlite')!;
// 2026-11-02 es lunes. Hermosillo = UTC-7: 10:00 local = 17:00Z.
const L = '2026-11-02';

test('AS1 semanaLunes y horario: una semana sin horario propio usa el de la anterior', () => {
  assert.equal(semanaLunes('2026-11-08'), L); // domingo
  assert.equal(semanaLunes(L), L);
  const op = (semana: string, turnos: any) => ({ op_id: semana, tipo: 'horario.guardado', tienda: null, caja: null, origen: 'c', ocurrio_en: '2026-11-01T00:00:00Z', payload: { tienda: 'DUO', semana, turnos } });
  const ops = [op(L, { a: { 1: { ini: '10:00', fin: '19:00' } } })] as any[];
  assert.equal(horarioVigente(ops, 'DUO', L).propio, true);
  const sig = horarioVigente(ops, 'DUO', '2026-11-09');
  assert.equal(sig.propio, false); assert.equal(sig.semana_origen, L); assert.deepEqual(sig.turnos.a![1], { ini: '10:00', fin: '19:00' });
  assert.equal(horarioVigente(ops, 'LON', L).semana_origen, null);
});

test('AS2 reporte: retardo con tolerancia, salida anticipada, y sin checada solo se marca', () => {
  const h = { op_id: 'h', tipo: 'horario.guardado', tienda: null, caja: null, origen: 'c', ocurrio_en: '2026-11-01T00:00:00Z', payload: { tienda: 'DUO', semana: L, turnos: { a: { 1: { ini: '10:00', fin: '19:00' }, 2: { ini: '10:00', fin: '19:00' }, 3: { ini: '10:00', fin: '19:00' }, 4: { ini: '10:00', fin: '19:00' } } } } };
  const c = (id: string, tipo: string, iso: string) => ({ op_id: id, tipo: 'asistencia.checada', tienda: 'DUO', caja: 1, origen: 'x', ocurrio_en: iso, payload: { persona_id: 'a', nombre: 'Ana', tipo, tienda: 'DUO', caja: 1, metodo: 'clave' } });
  const ops = [h,
    c('1', 'entrada', '2026-11-02T17:05:00Z'), c('2', 'salida', '2026-11-03T02:00:00Z'), // lunes: 10:05–19:00 → ok (dentro de tolerancia)
    c('3', 'entrada', '2026-11-03T17:25:00Z'), c('4', 'salida', '2026-11-04T01:30:00Z'), // martes: 10:25–18:30 → retardo 25 y salida anticipada 30
    c('5', 'entrada', '2026-11-04T17:00:00Z'), // miércoles: sin salida
  ] as any[];
  const f = reporteAsistencia(ops, { desde: L, hasta: '2026-11-05', personas: [{ id: 'a', nombre: 'Ana' }], tiendas: ['DUO'], ahora: '2026-11-06T18:00:00Z' });
  assert.deepEqual(f.map((x) => x.estado), ['ok', 'retardo_y_salida_anticipada', 'sin_salida', 'sin_entrada']);
  assert.equal(f[1]!.retardo_min, 25); assert.equal(f[1]!.salida_anticipada_min, 30);
  assert.equal(f[0]!.retardo_min, 0); assert.equal(f[0]!.minutos, 535);
});

test('AS3 caja y Administración: horario semanal, checar con clave (entrada y luego salida) y reporte', async (t) => {
  const ctx = nuevoMundo(sqlite, politica());
  const adm = await appAdmin(ctx);
  const caja = await appCajero(ctx, 'DUO', 1, 'Ana');
  t.after(async () => { await adm.cerrar(); await caja.cerrar(); ctx.limpiar(); });
  ctx.m.reloj.fijar('2026-11-02T16:00:00Z'); // lunes 9:00 local
  const lupe = (await api(adm.url, '/api/admin/cajeros', { nombre: 'Lupe', clave: '4321', tienda: 'DUO' })).json;
  for (let i = 0; i < 6; i++) ctx.m.pump();
  const personas = (await api(caja.url, '/api/asistencia/personas')).json.personas as any[];
  const yo = personas.find((p) => p.alias === 'Lupe'); assert.ok(yo); assert.equal(yo.dentro, false);
  // Administración arma el horario de la semana: Lupe lunes 10–19
  const id = yo.id;
  assert.equal((await api(adm.url, '/api/admin/horarios', { tienda: 'DUO', semana: '2026-11-03', turnos: {} })).status, 409); // no es lunes
  assert.equal((await api(adm.url, '/api/admin/horarios', { tienda: 'DUO', semana: L, turnos: { [id]: { 1: { ini: '19:00', fin: '10:00' } } } })).status, 409);
  const g = await api(adm.url, '/api/admin/horarios', { tienda: 'DUO', semana: L, turnos: { [id]: { 1: { ini: '10:00', fin: '19:00' } } } });
  assert.equal(g.status, 200); assert.deepEqual(g.json.turnos[id][1], { ini: '10:00', fin: '19:00' });
  for (let i = 0; i < 6; i++) ctx.m.pump();
  // clave equivocada / alias inexistente
  assert.ok([403, 409].includes((await api(caja.url, '/api/asistencia/checar', { usuario: 'Lupe', clave: '0000' })).status));
  assert.ok([403, 409].includes((await api(caja.url, '/api/asistencia/checar', { usuario: 'Nadie', clave: '4321' })).status));
  // entrada a las 10:03
  ctx.m.reloj.fijar('2026-11-02T17:03:00Z');
  const e = (await api(caja.url, '/api/asistencia/checar', { usuario: 'Lupe', clave: '4321' })).json;
  assert.equal(e.tipo, 'entrada'); assert.deepEqual(e.turno, { ini: '10:00', fin: '19:00' });
  assert.equal(e.personas.find((p: any) => p.alias === 'Lupe').dentro, true);
  // el mismo toque repetido al instante no cuenta
  assert.equal((await api(caja.url, '/api/asistencia/checar', { usuario: 'Lupe', clave: '4321' })).status, 409);
  // salida a las 19:02
  ctx.m.reloj.fijar('2026-11-03T02:02:00Z');
  const s = (await api(caja.url, '/api/asistencia/checar', { usuario: 'Lupe', clave: '4321' })).json;
  assert.equal(s.tipo, 'salida'); assert.ok(s.anterior);
  for (let i = 0; i < 8; i++) ctx.m.pump();
  const r = (await api(adm.url, `/api/admin/asistencia?desde=${L}&hasta=${L}`)).json;
  const fila = r.filas.find((x: any) => x.nombre === 'Lupe');
  assert.equal(fila.estado, 'ok'); assert.equal(fila.turno.ini, '10:00'); assert.equal(fila.minutos, 539);
});

test('AS4 [navegador] la caja: botón de entrada y salida con clave, y Administración: horario y asistencia', { timeout: 240_000, skip: process.env.POS_CHROMIUM ? false : 'Chromium no encontrado' }, async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.POS_CHROMIUM, args: ['--no-sandbox'] });
  const ctx = nuevoMundo(sqlite, politica());
  const adm = await appAdmin(ctx);
  const caja = await appCajero(ctx, 'DUO', 1, 'Ana');
  t.after(async () => { await browser.close(); await adm.cerrar(); await caja.cerrar(); ctx.limpiar(); });
  ctx.m.reloj.fijar('2026-11-02T17:03:00Z'); // lunes 10:03 local
  await api(adm.url, '/api/admin/cajeros', { nombre: 'Lupe', clave: '4321', tienda: 'DUO' });
  for (let i = 0; i < 6; i++) ctx.m.pump();
  const errores: string[] = [];
  // Caja: sin iniciar sesión, desde la pantalla de inicio
  const pc = await (await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'es-MX' })).newPage();
  pc.on('pageerror', (e) => errores.push(String(e)));
  await pc.goto(caja.url);
  await pc.click('#btn-checador-login');
  await pc.click('[data-chk]:has-text("Lupe")');
  await pc.fill('#chk-clave', '0000');
  await pc.click('#chk-ok');
  await pc.waitForFunction(() => /clave no es correcta/.test(document.querySelector('#msg-chk')!.textContent!));
  await pc.fill('#chk-clave', '4321');
  await pc.click('#chk-ok');
  await pc.waitForSelector('#chk-listo');
  assert.match((await pc.textContent('#dlg-checador'))!, /Entrada registrada[\s\S]*Lupe/);
  await pc.click('#chk-listo');
  // Administración: Personal › Horarios (Lupe lunes 10–19) y Asistencia
  for (let i = 0; i < 6; i++) ctx.m.pump();
  const a = await (await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'es-MX' })).newPage();
  a.on('pageerror', (e) => errores.push(String(e)));
  const lupeId = (await api(caja.url, '/api/asistencia/personas')).json.personas.find((p: any) => p.alias === 'Lupe').id;
  await api(adm.url, '/api/admin/horarios', { tienda: 'DUO', semana: L, turnos: { [lupeId]: { 1: { ini: '10:00', fin: '19:00' } } } }); // la pantalla usa la semana real de hoy; el de la semana de la prueba va por la API
  await a.goto(adm.url);
  await a.waitForSelector('#nav');
  await a.click('#nav button[data-vista="empleadas"]');
  await a.click('#per-tab-horarios');
  await a.waitForSelector('#tabla-horario');
  await a.click('[data-hor-tienda="DUO"]');
  await a.waitForSelector('#tabla-horario');
  await a.evaluate(() => { const v = (sel: string, x: string) => { const i = document.querySelector<HTMLInputElement>(sel)!; i.value = x; }; const base = [...document.querySelectorAll<HTMLInputElement>('[data-hor$="|1|ini"]')][0]!.dataset.hor!.split('|')[0]; v(`[data-hor="${base}|1|ini"]`, '10:00'); v(`[data-hor="${base}|1|fin"]`, '19:00'); });
  await a.click('#hor-guardar');
  await a.waitForFunction(() => /Horario guardado/.test(document.querySelector('#hor-aviso')!.textContent!));
  await a.click('#per-tab-asistencia');
  await a.waitForSelector('#tabla-asistencia', { state: 'attached' }).catch(() => {});
  await a.fill('#as-desde', '2026-11-02');
  await a.fill('#as-hasta', '2026-11-02');
  await a.click('#form-asist button[type=submit]');
  await a.waitForFunction(() => /2 nov/.test(document.querySelector('#tabla-asistencia')?.textContent ?? ''));
  assert.match((await a.textContent('#tabla-asistencia'))!, /Lupe[\s\S]*10:00–19:00[\s\S]*10:03/);
  assert.deepEqual(errores.filter((e) => !/401|403|Failed to load resource/.test(e)), []);
});
