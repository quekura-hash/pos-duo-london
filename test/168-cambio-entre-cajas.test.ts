import assert from 'node:assert/strict';
import { it } from 'node:test';
import { devoluciones } from '../src/proyecciones.ts';
import { nuevoMundo, politica, porAlmacen, servicioDe } from './ayudas/comun.ts';

const MASCADA = '7501234567890'; // $120
const BOLSA = '0000000000017'; // $450
const JEANS = '0002026090782'; // $899
const CLIENTA = { clienta: { nombre: 'Ana López', telefono: '6531234567' }, motivo: 'talla' };

porAlmacen('Cambio de una venta de la otra caja: la diferencia se paga solo con tarjeta y nunca sale efectivo de este cajón', (alm) => {
  /** Caja 2 vende en efectivo; la clienta regresa a la Caja 1 a cambiar. */
  const preparar = async (t: any, codigo: string, recibido: number) => {
    const ctx = nuevoMundo(alm, politica());
    t.after(ctx.limpiar);
    ctx.m.reloj.fijar('2026-11-14T20:00:00Z');
    const caja1 = servicioDe(ctx, 'DUO', 1, 'Ana');
    const caja2 = servicioDe(ctx, 'DUO', 2, 'Bea');
    const c0 = caja2.svc.nuevaVenta(); caja2.svc.escanear(c0, codigo);
    const original = (await caja2.svc.cobrarEfectivo(c0, recibido)).venta;
    ctx.m.pump(); ctx.m.pump();
    const corte = (s: typeof caja1) => s.svc.corte('2026-11-14').vivo;
    return { ctx, caja1, caja2, original, corte };
  };

  it('EC1 sin la marca de «cambio entre cajas» la venta de la otra caja se sigue rechazando (la devolución de dinero es solo en su caja)', async (t) => {
    const { caja1, original } = await preparar(t, MASCADA, 12000);
    const c = caja1.svc.nuevaVenta();
    assert.throws(() => caja1.svc.iniciarCambio(c, original.sale_id, [{ linea_id: original.lineas[0]!.linea_id, qty: 1 }], CLIENTA), { codigo: 'DEVOLUCION_OTRA_CAJA' });
    assert.throws(() => caja1.svc.caja.devolver({ sale_id: original.sale_id, renglones: [{ linea_id: original.lineas[0]!.linea_id, qty: 1 }], motivo: 'x' }), { codigo: 'DEVOLUCION_OTRA_CAJA' });
  });

  it('EC2 se lleva algo más caro: la diferencia se cobra con tarjeta en la Caja 1; el efectivo de ninguna caja se mueve; el ticket dice de qué caja es', async (t) => {
    const { ctx, caja1, caja2, original, corte } = await preparar(t, MASCADA, 12000);
    const efectivo1 = corte(caja1).efectivo_esperado, efectivo2 = corte(caja2).efectivo_esperado;
    const c = caja1.svc.nuevaVenta();
    const v = caja1.svc.iniciarCambio(c, original.sale_id, [{ linea_id: original.lineas[0]!.linea_id, qty: 1 }], CLIENTA, true);
    assert.equal(v.carrito.cambio?.entre_cajas, 2);
    caja1.svc.escanear(c, BOLSA); // $450: la diferencia es $330
    await assert.rejects(caja1.svc.cobrarEfectivo(c, 33000), { codigo: 'CAMBIO_ENTRE_CAJAS' });
    await assert.rejects(caja1.svc.cobrarTarjetaManual(c, { autorizacion: 'A123', importe: 30000, recibido: 3000 }), { codigo: 'CAMBIO_ENTRE_CAJAS' }, 'ni siquiera un mixto con efectivo');
    const r = await caja1.svc.cobrarTarjetaManual(c, { autorizacion: 'A123' });
    assert.deepEqual(r.venta.pagos.map((p: any) => [p.metodo, p.monto]), [['credito_cambio', 12000], ['tarjeta', 33000]]);
    assert.match(r.ticket_texto, /SE RECIBIÓ A CAMBIO[\s\S]*MASCADA/);
    assert.match(r.ticket_texto, /Venta original: D2-/);
    assert.match(r.ticket_texto, /Cambio entre cajas: venta de la Caja 2/);
    ctx.m.pump(); ctx.m.pump();
    const dev = devoluciones(ctx.m.central.repo.ops()).find((d) => d.por_cambio)!;
    assert.deepEqual([dev.caja, dev.caja_origen, dev.entre_cajas, dev.reembolsos.length], [1, 2, true, 0]);
    // cortes: ninguna caja movió efectivo; la Caja 1 solo ve la mercancía recibida y el cobro con tarjeta
    assert.equal(corte(caja1).efectivo_esperado, efectivo1, 'el cajón de la Caja 1 no cambia');
    assert.equal(corte(caja2).efectivo_esperado, efectivo2, 'el cajón de la Caja 2 tampoco: su venta en efectivo sigue como estaba');
    assert.equal(corte(caja1).mercancia_recibida_por_cambio, 12000);
    assert.equal(corte(caja1).diferencias_cobradas_en_cambios, 33000);
    assert.equal(corte(caja2).mercancia_recibida_por_cambio ?? 0, 0, 'el corte de la Caja 2 no se toca');
  });

  it('EC3 si se lleva algo que cuesta menos no se devuelve dinero de este cajón: se rechaza y se indica la caja donde se vendió', async (t) => {
    const { caja1, original } = await preparar(t, BOLSA, 45000);
    const c = caja1.svc.nuevaVenta();
    caja1.svc.iniciarCambio(c, original.sale_id, [{ linea_id: original.lineas[0]!.linea_id, qty: 1 }], CLIENTA, true);
    caja1.svc.escanear(c, MASCADA); // $120 por una bolsa de $450: saldo a favor de la clienta
    await assert.rejects(caja1.svc.cobrarEfectivo(c, 0), (e: any) => e.codigo === 'CAMBIO_ENTRE_CAJAS' && /Caja 2/.test(e.message));
    assert.throws(() => caja1.svc.caja.devolverEfectivoDeCambio(c, 'Ana'), { codigo: 'CAMBIO_ENTRE_CAJAS' });
    assert.equal(caja1.svc.vista(c).total, 0);
    assert.equal(caja1.svc.vista(c).cambio?.saldo_favor, 33000);
  });

  it('EC4 cambio parejo (mismo precio): no hay nada que pagar y queda marcado como cambio entre cajas', async (t) => {
    const { ctx, caja1, original } = await preparar(t, JEANS, 90000);
    const c = caja1.svc.nuevaVenta();
    caja1.svc.iniciarCambio(c, original.sale_id, [{ linea_id: original.lineas[0]!.linea_id, qty: 1 }], CLIENTA, true);
    caja1.svc.escanear(c, JEANS);
    const r = await caja1.svc.cobrarEfectivo(c, 0);
    assert.deepEqual(r.venta.pagos.map((p: any) => [p.metodo, p.monto]), [['credito_cambio', 89900]]);
    ctx.m.pump(); ctx.m.pump();
    assert.equal(devoluciones(ctx.m.central.repo.ops()).find((d) => d.por_cambio)!.entre_cajas, true);
  });

  it('EC5 la pieza ya cambiada en la Caja 1 no se puede volver a cambiar ni devolver en la Caja 2', async (t) => {
    const { ctx, caja1, caja2, original } = await preparar(t, MASCADA, 12000);
    const c = caja1.svc.nuevaVenta();
    caja1.svc.iniciarCambio(c, original.sale_id, [{ linea_id: original.lineas[0]!.linea_id, qty: 1 }], CLIENTA, true);
    caja1.svc.escanear(c, BOLSA);
    await caja1.svc.cobrarTarjetaManual(c, { autorizacion: 'A123' });
    ctx.m.pump(); ctx.m.pump();
    const c2 = caja2.svc.nuevaVenta();
    assert.throws(() => caja2.svc.iniciarCambio(c2, original.sale_id, [{ linea_id: original.lineas[0]!.linea_id, qty: 1 }], CLIENTA), { codigo: 'DEVOLUCION_EXCEDE' });
  });

  it('EC6 solo entre cajas de la MISMA tienda: otra tienda sigue rechazada', async (t) => {
    const { ctx, original } = await preparar(t, MASCADA, 12000);
    const lon = servicioDe(ctx, 'LON', 1, 'Eva');
    const c = lon.svc.nuevaVenta();
    assert.throws(() => lon.svc.iniciarCambio(c, original.sale_id, [{ linea_id: original.lineas[0]!.linea_id, qty: 1 }], CLIENTA, true), (e: any) => ['DEVOLUCION_OTRA_CAJA', 'DEVOLUCION_BLOQUEADA'].includes(e.codigo));
  });

  it('EC7 sin conexión con el hub no se puede verificar la venta de la otra caja: se rechaza (no se confía en un ticket)', async (t) => {
    const { ctx, caja1, original } = await preparar(t, MASCADA, 12000);
    ctx.m.caerHub('DUO');
    const c = caja1.svc.nuevaVenta();
    assert.throws(() => caja1.svc.iniciarCambio(c, original.sale_id, [{ linea_id: original.lineas[0]!.linea_id, qty: 1 }], CLIENTA, true), (e: any) => e.codigo === 'DEVOLUCION_BLOQUEADA');
  });

  it('EC8 en la Caja 2 el cambio de una venta de la Caja 1 solo se paga en efectivo: sin tarjeta, y el efectivo entra a su cajón', async (t) => {
    const ctx = nuevoMundo(alm, politica());
    t.after(ctx.limpiar);
    ctx.m.reloj.fijar('2026-11-14T20:00:00Z');
    const caja1 = servicioDe(ctx, 'DUO', 1, 'Ana');
    const caja2 = servicioDe(ctx, 'DUO', 2, 'Bea');
    const c0 = caja1.svc.nuevaVenta(); caja1.svc.escanear(c0, MASCADA);
    const original = (await caja1.svc.cobrarEfectivo(c0, 12000)).venta;
    ctx.m.pump(); ctx.m.pump();
    const efectivo2 = caja2.svc.corte('2026-11-14').vivo.efectivo_esperado;
    const c = caja2.svc.nuevaVenta();
    const v = caja2.svc.iniciarCambio(c, original.sale_id, [{ linea_id: original.lineas[0]!.linea_id, qty: 1 }], CLIENTA, true);
    assert.equal(v.carrito.cambio?.entre_cajas, 1);
    caja2.svc.escanear(c, BOLSA); // $450: la diferencia es $330
    await assert.rejects(caja2.svc.cobrarTarjetaManual(c, { autorizacion: 'A123' }), (e: any) => ['CAMBIO_ENTRE_CAJAS', 'PAGO_NO_PERMITIDO'].includes(e.codigo));
    assert.throws(() => caja2.svc.caja.iniciarCobroTarjeta(c), (e: any) => ['CAMBIO_ENTRE_CAJAS', 'PAGO_NO_PERMITIDO'].includes(e.codigo));
    const r = await caja2.svc.cobrarEfectivo(c, 33000);
    assert.deepEqual(r.venta.pagos.map((p: any) => [p.metodo, p.monto]), [['credito_cambio', 12000], ['efectivo', 33000]]);
    ctx.m.pump(); ctx.m.pump();
    assert.equal(caja2.svc.corte('2026-11-14').vivo.efectivo_esperado, efectivo2 + 33000, 'la diferencia en efectivo entra al cajón de la Caja 2');
  });
});
