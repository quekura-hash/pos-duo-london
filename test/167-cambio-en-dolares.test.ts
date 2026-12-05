import assert from 'node:assert/strict';
import { it } from 'node:test';
import { renderTicketCorteTexto } from '../src/ticket.ts';
import { nuevoMundo, politica, porAlmacen } from './ayudas/comun.ts';

const TASA = 190000; // $19.00 MXN por USD

porAlmacen('Cambio dado en dólares: se confirma en el corte', (alm) => {
  const escenario = () => {
    const ctx = nuevoMundo(alm, politica());
    ctx.m.fijarTipoCambioInicial(TASA);
    const caja = ctx.m.caja('DUO', 1);
    const vender = (precio: number, pago: (c: string) => void) => { const cart = caja.abrirCarrito(); caja.agregarLinea(cart, { item_id: ctx.items[2]!.item_id, qty: 1, precio_unit: precio }); pago(cart); };
    // $849 pagados con US$50 (= $950): el sistema espera $101 de cambio en pesos; $1,000 en pesos exactos.
    vender(84900, (c) => caja.cobrarEfectivoMixto(c, { usd: 5000 }));
    vender(100000, (c) => caja.cobrarEfectivo(c, 100000));
    return { ctx, caja };
  };

  it('CD1 faltan US$5 y sobran $95 (= US$5 a $19.00): se propone y, al confirmar, los dos conteos cuadran', (t) => {
    const { ctx, caja } = escenario();
    t.after(ctx.limpiar);
    const hoy = caja.corteEnVivo('2026-10-01');
    assert.deepEqual([hoy.efectivo_usd_esperado, hoy.efectivo_esperado], [5000, 89900]);
    // Se le dieron US$5 de cambio al cliente y solo $6 en pesos: en el cajón hay US$45 y $994.
    caja.registrarConteo({ moneda: 'USD', denominaciones: { '20': 2, '5': 1 }, usuario: 'Ana' });
    caja.registrarConteo({ moneda: 'MXN', denominaciones: { '50000': 1, '20000': 2, '5000': 1, '2000': 2, '200': 2 }, usuario: 'Ana' });
    const k = caja.corteEnVivo('2026-10-01');
    assert.deepEqual([k.diferencia_usd, k.diferencia_mxn], [-500, 9500]);
    assert.deepEqual(k.cambio_usd_sugerido, { usd: 500, pesos: 9500, tasa: TASA });
    assert.equal(k.cambio_usd_confirmado, null);
    caja.confirmarCambioEnDolares('Ana');
    const d = caja.corteEnVivo('2026-10-01');
    assert.deepEqual([d.diferencia_usd, d.diferencia_mxn, d.cambio_usd_sugerido, d.conteo_desactualizado], [0, 0, null, { mxn: false, usd: false }]);
    assert.deepEqual(d.cambio_usd_confirmado, { usd: 500, pesos: 9500 });
    assert.match(renderTicketCorteTexto({ ...d, cerrado_en: '2026-10-01T20:00:00.000Z' } as any), /Cambio dado en dólares\s+US\$5\.00/);
    // ya no se puede confirmar otra vez
    assert.throws(() => caja.confirmarCambioEnDolares('Ana'), { codigo: 'SIN_DIFERENCIA_USD' });
  });

  it('CD2 si los pesos que sobran no coinciden con los dólares que faltan, no se propone nada', (t) => {
    const { ctx, caja } = escenario();
    t.after(ctx.limpiar);
    caja.registrarConteo({ moneda: 'USD', denominaciones: { '20': 2, '5': 1 }, usuario: 'Ana' });
    caja.registrarConteo({ moneda: 'MXN', denominaciones: { '50000': 1, '20000': 2, '5000': 1, '2000': 1 }, usuario: 'Ana' });
    const k = caja.corteEnVivo('2026-10-01');
    assert.equal(k.cambio_usd_sugerido, null);
    assert.throws(() => caja.confirmarCambioEnDolares('Ana'), { codigo: 'SIN_DIFERENCIA_USD' });
  });
});
