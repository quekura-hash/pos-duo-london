import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { it } from 'node:test';
import { lineasTicketCorte, renderTicketCorteEscPos, renderTicketCorteTexto, NEGOCIOS } from '../src/ticket.ts';
import { api, appAdmin, appCajero } from './ayudas/app.ts';
import { nuevoMundo, politica, porAlmacen } from './ayudas/comun.ts';

const JEANS = '0002026090782', MASCADA = '7501234567890', BOLSA = '0000000000017';
const pesos = (n: number) => Math.round(n * 100);

porAlmacen('Ticket de cierre de corte: 5 ventas (una con tarjeta), una devolución en efectivo y un cambio', (alm) => {
  it('TC1 el ticket resume el día, separa tarjeta de efectivo, muestra la diferencia tal cual y el fondo', async (t) => {
    const ctx = nuevoMundo(alm, politica());
    t.after(ctx.limpiar);
    const adm = await appAdmin(ctx); t.after(() => adm.cerrar());
    const caja = await appCajero(ctx, 'DUO', 1, 'Ana'); t.after(() => caja.cerrar());
    await api(adm.url, '/api/admin/administradores', { nombre: 'Edgardo', clave: 'clave-segura', clave_caja: '2468' });
    await api(adm.url, '/api/admin/cajeros', { nombre: 'Lupe', clave: '4321' });
    ctx.m.pump(); ctx.m.pump(); ctx.m.pump();
    await api(caja.url, '/api/login', { usuario: 'Lupe', clave: '4321' });
    const vender = async (codigo: string, precio: number | null, pago: 'efectivo' | 'tarjeta' = 'efectivo') => {
      const cart = (await api(caja.url, '/api/venta/nueva', {})).json.cart;
      const l = (await api(caja.url, '/api/venta/escanear', { cart, codigo })).json.linea;
      let total = l.importe ?? 0;
      if (precio !== null) total = (await api(caja.url, '/api/venta/editar-linea', { cart, linea_id: l.linea_id, precio_unit: pesos(precio), clave: '2468' })).json.carrito.total;
      else total = (await api(caja.url, '/api/venta/actual', {})).json.carrito.total;
      const r = pago === 'tarjeta'
        ? await api(caja.url, '/api/venta/cobrar-tarjeta', { cart, autorizacion: 'A12345', marca: 'visa', ultimos4: '4242' })
        : await api(caja.url, '/api/venta/cobrar-efectivo', { cart, recibido: Math.ceil(total / 10000) * 10000 });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      return r.json.venta;
    };
    // 5 ventas: 4 en efectivo y 1 con tarjeta
    await vender(JEANS, null);               // $899
    const masc = await vender(MASCADA, null); // $120
    const bolsa = await vender(BOLSA, null);  // $450
    await vender(JEANS, null, 'tarjeta');     // $899 con tarjeta
    await vender(MASCADA, 1250);              // $1,250 (precio editado)
    // devolución en efectivo de la bolsa ($450)
    const d = await api(caja.url, '/api/venta/devolver', { sale_id: bolsa.sale_id, renglones: [{ linea_id: bolsa.lineas[0].linea_id, qty: 1 }], motivo: 'defecto', autoriza: { nombre: 'Edgardo', clave: '2468' } });
    assert.equal(d.status, 200, JSON.stringify(d.json));
    // cambio: la mascada de $120 por una bolsa de $450 (la clienta paga $330)
    const cart = (await api(caja.url, '/api/venta/nueva', {})).json.cart;
    await api(caja.url, '/api/venta/cambio/iniciar', { cart, sale_id: masc.sale_id, renglones: [{ linea_id: masc.lineas[0].linea_id, qty: 1 }], clienta: { nombre: 'Ana López', telefono: '6531234567' }, motivo: 'no le quedó' });
    await api(caja.url, '/api/venta/escanear', { cart, codigo: BOLSA });
    assert.equal((await api(caja.url, '/api/venta/cobrar-efectivo', { cart, recibido: pesos(330) })).status, 200);
    // cierre guiado: fondo exacto y conteo con $1 de sobrante
    await api(caja.url, '/api/cierre/fondo', { denominaciones: { '100000': 5 } });
    const esperado = (await api(caja.url, '/api/corte')).json.vivo.efectivo_ventas_esperado;
    const contado = esperado + 100;
    const den: Record<string, number> = {}; let r = contado;
    for (const x of [100000, 50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100]) { const n = Math.floor(r / x); if (n) { den[String(x)] = n; r -= n * x; } }
    await api(caja.url, '/api/efectivo/conteo', { moneda: 'MXN', denominaciones: den, alcance: 'ventas' });
    const vivo = (await api(caja.url, '/api/corte')).json.vivo;
    const sinTot = await api(caja.url, '/api/corte/cerrar', { clave: '4321', observaciones: 'x' });
    assert.equal(sinTot.json.error?.codigo, 'CIERRE_INCOMPLETO', 'sin la totalización bancaria no se cierra');
    // la terminal dice $10 más que el sistema: el corte cierra pero queda marcada la diferencia, también en el ticket
    const tarjetaNeta = vivo.cobros_tarjeta - vivo.devoluciones_a_tarjeta;
    const noVerificada = await api(caja.url, '/api/corte/cerrar', { clave: '4321', totalizacion: tarjetaNeta + 1000 });
    assert.equal(noVerificada.json.error?.codigo, 'TOTALIZACION_NO_VERIFICADA', 'si no coincide, primero hay que agotar los 3 intentos');
    for (let i = 1; i <= 3; i++) await api(caja.url, '/api/corte/verificar-totalizacion', { valor: tarjetaNeta + 1000 });
    const c = await api(caja.url, '/api/corte/cerrar', { clave: '4321', totalizacion: tarjetaNeta + 1000, observaciones: 'Sobrante de $1, probable propina.' });
    assert.deepEqual([c.json.corte.totalizacion_bancaria.coincide, c.json.corte.totalizacion_bancaria.diferencia, c.json.corte.totalizacion_bancaria.sistema], [false, 1000, tarjetaNeta]);
    assert.match(c.json.ticket_texto, /TOTALIZACIÓN BANCARIA[\s\S]*Total de la terminal[\s\S]*Tarjeta en el sistema[\s\S]*NO COINCIDIÓ\s+\+\$10\.00[\s\S]*Intentos de captura\s+3/);
    assert.equal(c.status, 200, JSON.stringify(c.json));
    const k = c.json.corte;
    const ticket = renderTicketCorteTexto(k, NEGOCIOS.DUO);
    writeFileSync('/tmp/claude-0/ticket-cierre.txt', ticket);
    // cifras: efectivo 899+120+450+1,250 = 2,719 + 330 del cambio − 450 de la devolución = 2,599
    assert.equal(esperado, pesos(2599));
    const iVenta = ticket.indexOf('VENTAS NETAS'), iEfectivo = ticket.search(/^EFECTIVO +\$/m), iTarjeta = ticket.search(/^TARJETA +\$/m), iCambios = ticket.indexOf('SE RECIBIÓ MERCANCÍA A CAMBIO'), iConc = ticket.indexOf('DESGLOSE DE EFECTIVO'), iFondo = ticket.indexOf('Fondo $');
    assert.ok(iVenta > 0 && iVenta < iEfectivo && iEfectivo < iTarjeta && iTarjeta < iCambios && iCambios < iConc && iConc < iFondo, 'jerarquía: ventas netas (arriba, una sola vez), efectivo, tarjeta, cambios, desglose del efectivo y fondo al final');
    assert.doesNotMatch(ticket, /CÓMO SE COBRÓ|TOTAL EN EFECTIVO|CONCILIACIÓN|Total en pesos|Efectivo de ventas esperado/, 'sin títulos ni renglones repetidos');
    assert.equal((ticket.match(/VENTAS NETAS/g) ?? []).length, 1, 'VENTAS NETAS sale una sola vez, arriba');
    assert.doesNotMatch(ticket, /VENTA TOTAL DEL DÍA/);
    assert.match(ticket, /^ +DÚO New York\n +AV\. LIBERTAD[\s\S]*KARINA PALAFOX[\s\S]*RFC: PAVK[\s\S]*Tienda DUO - Caja 1\n +TELÉFONO 534-0607/, 'datos de la tienda como en el ticket de venta');
    assert.doesNotMatch(ticket, /\$3,948\.00/, 'ya no se muestra la venta total (ventas + devoluciones)');
    assert.match(ticket, /\nEFECTIVO +\$3,049\.00\nTARJETA +\$899\.00\n/);
    assert.match(ticket, /Fondo \$5,000\.00 confirmado · completo/);
    assert.match(ticket, /SE RECIBIÓ MERCANCÍA A CAMBIO +-\$120\.00\nDiferencias cobradas en cambios +\$330\.00\nDevoluciones con reembolso +-\$450\.00/);
    assert.doesNotMatch(ticket, /DÓLARES|Dólares/, 'sin dólares no hay bloque de dólares ni total de pesos y dólares');
    assert.match(ticket, /VENTAS NETAS\s+\$3,498\.00/);
    const netas = lineasTicketCorte(k, NEGOCIOS.DUO).find((l) => l.texto.includes('3,498.00') && l.grande);
    assert.ok(netas, 'el importe de VENTAS NETAS sale en doble tamaño');
    assert.match(ticket, /DESGLOSE DE EFECTIVO\nPesos: +\$3,049\.00\n +Devoluciones en efectivo +-\$450\.00\n +Esperado +\$2,599\.00\n +Contado[\s\S]*Diferencia +\+\$1\.00 SOBRANTE/);
    assert.doesNotMatch(ticket, /en el cajón|con fondo/, 'el fondo y las ventas son paquetes separados: no se suman en el ticket');
    assert.match(ticket, /Firma de la cajera/);
    assert.doesNotMatch(ticket, /quien revisa/, 'solo firma la cajera');
    assert.ok(ticket.split('\n').every((l) => l.length <= 48), 'cabe en 48 columnas');
    // la impresora recibe negrita y doble tamaño en lo importante, y el logo no se imprime en el cierre
    const bytes = renderTicketCorteEscPos(k, NEGOCIOS.DUO);
    const tiene = (seq: number[]) => bytes.some((_, i) => seq.every((x, j) => bytes[i + j] === x));
    assert.ok(tiene([0x1b, 0x45, 1]) && tiene([0x1d, 0x21, 0x11]), 'negrita y doble tamaño');
    assert.equal(tiene([0x1d, 0x76, 0x30]), false, 'sin logo (GS v 0)');
  });
});

porAlmacen('Ticket de corte: tipo de cambio y equivalente en pesos de los dólares recibidos', (alm) => {
  const TASA = 180000;
  it('TC1 el ticket trae el tipo de cambio y el equivalente en pesos de los dólares; con dos tasas en el día, una línea por tasa; sin dólares, el tipo de cambio vigente y $0.00', (t) => {
    const ctx = nuevoMundo(alm, politica());
    t.after(ctx.limpiar);
    ctx.m.fijarTipoCambioInicial(TASA);
    const caja = ctx.m.caja('DUO', 1);
    const texto = () => renderTicketCorteTexto(caja.corteEnVivo('2026-10-01') as never, NEGOCIOS.DUO).replace(/[ \t]+/g, ' ');
    // sin dólares todavía: el tipo de cambio vigente y equivalente en cero
    assert.doesNotMatch(texto(), /Dólares:/, 'sin movimiento de dólares no hay bloque de dólares');
    // 1.ª venta: US$50 a $18.00 = $900 (más $400 en pesos)
    const c1 = caja.abrirCarrito();
    caja.agregarLinea(c1, { item_id: ctx.items[2]!.item_id, qty: 4, precio_unit: 30000 });
    caja.cobrarEfectivoMixto(c1, { usd: 5000, pesos: 40000 });
    assert.match(texto(), /Dólares:\s+Esperado US\$50\.00\s+Sin conteo de dólares\s+Tipo de cambio \$18\.00 MXN\/USD\s+TOTAL EFECTIVO \(pesos \+ dólares\)\s+Esperado \$1,500\.00/);
    // la tasa cambia y entra otra venta con dólares: una línea por tasa y el equivalente suma cada una con SU tasa
    ctx.m.central.fijarTipoCambio(190000, 'admin', 1); ctx.m.pump();
    const c2 = caja.abrirCarrito();
    caja.agregarLinea(c2, { item_id: ctx.items[2]!.item_id, qty: 1, precio_unit: 30000 });
    caja.cobrarEfectivoMixto(c2, { usd: 1000, pesos: 12000 });
    const t2 = texto();
    assert.match(t2, /Dólares:\s+Esperado US\$60\.00/);
    assert.match(t2, /US\$50\.00 a \$18\.00 \$900\.00\n US\$10\.00 a \$19\.00 \$190\.00\nTOTAL EFECTIVO/);
  });
});

it('TC2 el desglose de pesos solo trae esperado, contado y diferencia, con los gastos (y retiros, devoluciones en efectivo…) solo si los hubo; los créditos de empleadas salen junto a las formas de cobro', () => {
  const k = {
    tienda: 'DUO', caja: 1, fecha: '2026-12-02', folio_inicial: 1, folio_final: 9, tickets: 9, ventas_netas: 500000, descuentos: 0,
    cobros_efectivo: 100000, cobros_efectivo_usd: 0, cobros_tarjeta: 300000, ventas_a_credito_empleadas: 76400,
    mxn: { cobros: 120000, cambio: 20000, gastos: 45000, devoluciones: 0, retiros: 0, entradas: 0, ajustes: 0 }, efectivo_ventas_esperado: 55000,
    conteo_alcance: 'ventas', conteo_mxn: { contado: 55000 }, diferencia_mxn: 0, fondo_autorizado: 450000, fondo_confirmado: 450000, fondo_estado: 'completo',
  };
  const texto = renderTicketCorteTexto(k as never, NEGOCIOS.DUO);
  assert.match(texto, /\nEFECTIVO +\$1,000\.00\nTARJETA +\$3,000\.00\nCRÉDITO DE EMPLEADAS \(no es cobro\) +\$764\.00\n/);
  assert.match(texto, /DESGLOSE DE EFECTIVO\nPesos: +\$1,000\.00\n +Gastos de caja +-\$450\.00\n +Esperado +\$550\.00\n +Contado +\$550\.00\n +Diferencia +\$0\.00 SIN DIFERENCIA/);
  assert.doesNotMatch(texto, /cobros|Cobros recibidos|Cambio entregado|Retiros|Devoluciones en efectivo/, 'sin cobros recibidos ni renglones de lo que no hubo');
  // sin gastos ni créditos no sale nada de eso
  const limpio = renderTicketCorteTexto({ ...k, ventas_a_credito_empleadas: 0, mxn: { ...k.mxn, gastos: 0 } } as never, NEGOCIOS.DUO);
  assert.doesNotMatch(limpio, /Gastos de caja|CRÉDITO DE EMPLEADAS/);
  assert.match(limpio, /DESGLOSE DE EFECTIVO\nPesos:\n +Esperado +\$550\.00/, 'sin gastos ni otros movimientos, «Pesos:» va sin importe: el esperado ya es ese total');
});
