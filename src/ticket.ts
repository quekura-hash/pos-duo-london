import type { Devolucion } from './proyecciones.ts';
import type { RetiroRegistrado } from './retiros.ts';
import type { GastoRegistrado } from './gastos.ts';
import type { Venta } from './tipos.ts';
import { formatoTasa } from './dinero.ts';
import { fechaLocal, hora12 } from './util.ts';

/** MXN desde centavos enteros, sin coma flotante: 123450 -> "$1,234.50". */
export function formatoMXN(centavos: number): string {
  const neg = centavos < 0;
  const a = Math.abs(centavos);
  const ent = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}$${ent}.${String(a % 100).padStart(2, '0')}`;
}

/** USD desde centavos de dólar: 5000 -> "US$50.00". */
export function formatoUSD(centavos: number): string {
  return `US${formatoMXN(centavos)}`;
}

export interface NegocioCfg {
  nombre: string;
  /** Letra que identifica la tienda en el código del ticket. */
  letra: string;
  /** Datos de la tienda que salen en el encabezado del ticket (editables en Administración → Configuración → Tiendas). */
  razon_social?: string;
  rfc?: string;
  direccion?: string;
  ciudad?: string;
  telefono?: string;
  /** Leyendas al pie, CONFIGURABLES. "No hacemos devoluciones de efectivo" es un aviso al cliente, no un bloqueo del programa. */
  leyendas: string[];
  /** Caracteres por renglón. 48 = papel de 80 mm con la fuente A de la Epson TM-T20II (576 puntos); 42 dejaba un margen vacío a la derecha. */
  columnas: number;
}

/** Política de devolución de DÚO (del ticket vigente; se edita en Administración). */
export const POLITICA_DUO = [
  'PÓLIZA DE DEVOLUCIÓN',
  'Las prendas y/o artículos tienen una garantía de (5) días a partir de la compra en defectos de fabricación, siempre y cuando no haya sido usada.',
  '***NO HAY CAMBIOS SIN RECIBO***',
  'No hacemos devoluciones de efectivo',
  'EN VESTIDOS Y ACCESORIOS DE NOCHE NO HAY CAMBIOS NI DEVOLUCIONES SIN EXCEPCIÓN',
];
export const NEGOCIOS: Record<string, NegocioCfg> = {
  DUO: {
    nombre: 'DÚO New York', letra: 'D', columnas: 48, leyendas: POLITICA_DUO,
    razon_social: 'KARINA PALAFOX VILLALOBOS', rfc: 'PAVK-781208-TB9', direccion: 'AV. LIBERTAD entre calles 8 y 9 #803', ciudad: 'San Luis Río Colorado, Sonora', telefono: '534-0607',
  },
  // London Love: sin datos de fábrica; se capturan en Administración → Configuración → Tiendas.
  LON: { nombre: 'London Love', letra: 'L', leyendas: ['No hacemos devoluciones de efectivo'], columnas: 48 },
};

/** Código que identifica la venta sin ambigüedad entre las cuatro series: tienda + caja + folio. */
export function codigoTicket(tienda: string, caja: number, folio: number, negocios = NEGOCIOS, serie?: 'CR'): string {
  const letra = negocios[tienda]?.letra;
  if (!letra) throw new Error(`tienda sin letra de ticket: ${tienda}`);
  return `${serie ? 'CR-' : ''}${letra}${caja}-${String(folio).padStart(6, '0')}`;
}
/** Folio tal como se imprime: ventas `000123`; compras a crédito de empleada `CR-000123` (serie aparte). */
export const folioImpreso = (folio: number | null | undefined, serie?: 'CR'): string => `${serie ? 'CR-' : ''}${String(folio ?? 0).padStart(6, '0')}`;

/**
 * Limpia lo que entrega un lector de códigos: quita el `{B` que algunas impresoras meten al principio del Code128 (y el símbolo que el teclado
 * pone en lugar de «{») y cambia por «-» los símbolos que una distribución de teclado distinta pone en lugar del guion (`D1'000001`).
 */
export function limpiarLectura(texto: string): string {
  const t = texto.trim().toUpperCase().replace(/^[^A-Z0-9\s]*\{?B(?=CR|[A-Z]\s*\d)/, '');
  return t.replace(/[^A-Z0-9\s]+/g, '-');
}
/** Interpreta un código escaneado de un ticket. Un folio suelto (tickets antiguos) NO se interpreta: falta el contexto. */
export function interpretarCodigoTicket(texto: string, negocios = NEGOCIOS): { tienda: string; caja: number; folio: number; serie?: 'CR' } | null {
  const m = /^(CR-)?([A-Z])(\d)-(\d{6,})$/.exec(limpiarLectura(texto));
  if (!m) return null;
  const tienda = Object.keys(negocios).find((t) => negocios[t]!.letra === m[2]);
  return tienda ? { tienda, caja: Number(m[3]), folio: Number(m[4]), ...(m[1] ? { serie: 'CR' as const } : {}) } : null;
}

/**
 * Lo que alguien teclea para buscar un ticket: el código impreso (D2-000003, D2000003) o solo el folio (3, 000003).
 * Con el código se sabe de qué tienda y caja es; con el folio suelto no. null = no es un folio.
 */
export function interpretarFolio(texto: unknown, negocios = NEGOCIOS): { folio: number; tienda?: string; caja?: number; serie?: 'CR' } | null {
  const t = limpiarLectura(String(texto ?? ''));
  if (/^\d{1,9}$/.test(t)) return Number(t) > 0 ? { folio: Number(t) } : null;
  const cr = /^CR\s*-?\s*(\d{1,9})$/i.exec(t); // «CR-000012»: solo el folio de crédito (de cualquier caja)
  if (cr) return Number(cr[1]) > 0 ? { folio: Number(cr[1]), serie: 'CR' } : null;
  const m = /^(CR\s*-?\s*)?([A-Za-z])\s*(\d)\s*-?\s*(\d{1,9})$/i.exec(t);
  if (!m) return null;
  const tienda = Object.keys(negocios).find((k) => negocios[k]!.letra === m[2]!.toUpperCase());
  return tienda && Number(m[4]) > 0 ? { folio: Number(m[4]), tienda, caja: Number(m[3]), ...(m[1] ? { serie: 'CR' as const } : {}) } : null;
}

export interface LineaTicket {
  item_no: string | null;
  codigo: string;
  descripcion: string;
  marca: string;
  estilo: string;
  lote: string;
  qty: number;
  precio_unit: number;
  descuento: number;
  importe: number;
  /** Origen del descuento (promoción, cupón o descuento autorizado). */
  descuentos?: { tipo: 'manual' | 'promo' | 'cupon' | 'empleada' | 'vip'; nombre: string; monto: number; motivo?: string }[];
  /** Venta o recarga de tarjeta de regalo: no lleva Item #, marca, estilo ni lote. */
  tarjeta_regalo?: boolean;
  /** Meses de vigencia de la tarjeta vendida (si falta, 12). */
  vigencia_meses?: number;
}
/** Cambio de mercancía: lo recibido a cambio se muestra DENTRO del ticket de la venta nueva (no hay un comprobante aparte de crédito). */
export interface CambioTicket {
  /** Código de la venta original (D2-000007). */
  origen: string;
  recibidas: { qty: number; descripcion: string; marca: string; estilo: string; item_no: string | null; codigo: string; precio_unit: number; importe: number }[];
  /** Valor de lo recibido a cambio. */
  recibido: number;
  /** Diferencia final: total de lo nuevo − lo recibido. Positiva = la clienta paga; negativa = se le devuelve. */
  neto: number;
  /** La venta original es de otra caja de la tienda («Caja 2»). */
  entre_cajas?: string;
  /** Dinero que sale de la tienda por la diferencia a favor de la clienta (solo si se autorizó). */
  reembolsos: Devolucion['reembolsos'];
  autorizado_por?: string;
}
export interface Ticket {
  cambio?: CambioTicket;
  /** Venta a una empleada; `credito` = se cargó a su cuenta (se descuenta de su nómina) y el ticket lleva su firma. */
  empleada?: { nombre: string; credito: boolean };
  /** Venta con descuento de cliente VIP. */
  vip?: { nombre: string; pct: number };
  /** Cupones de recompensa que se imprimen al final (cada uno con su QR). */
  recompensas?: import('./recompensas.ts').RecompensaEmitida[];
  /** Avisos que se imprimen en letras grandes antes de las leyendas (vestido de noche, venta final con descuento). */
  avisos_grandes?: string[];
  /** Quién atendió la venta (no se imprime si fue «Autocompra» o no se registró). */
  vendio?: string;
  negocio: string;
  tienda: string;
  caja: number;
  cajero: string;
  fecha: string; // DD/MM/YYYY (America/Hermosillo)
  hora: string; // HH:MM
  folio: number;
  /** `CR`: compra a crédito de empleada (folio de su propia serie, no de ventas). */
  serie?: 'CR';
  /** Cuenta de la empleada al cobrar: no cambia al reimprimir. */
  credito?: { limite: number; saldo: number; disponible: number; abonos: { fecha: string; monto: number }[] };
  codigo_ticket: string;
  lineas: LineaTicket[];
  total: number;
  pagos: { etiqueta: string; monto: number; recibido?: number; cambio?: number; tarjeta?: string; saldo_despues?: number; autorizacion?: string; marca?: string; ultimos4?: string; dolares?: { usd: number; tasa: number; version: number; equivalente: number; pesos: number; cambio: number } }[];
  /** Encabezado bajo el nombre: dirección, ciudad, razón social y RFC (lo que esté capturado). */
  encabezado: string[];
  telefono: string;
  leyendas: string[];
  columnas: number;
  reimpresion: number;
  /** Ticket de regalo: sin precios, pagos ni descuentos; lleva el código de la compra para el cambio. */
  regalo?: boolean;
}

/** Configuración de fábrica del negocio con lo editado en Administración encima (cadena vacía = no mostrar; la política se parte en renglones). */
export function aplicarDatosTienda(base: NegocioCfg, d?: import('./proyecciones.ts').DatosTienda): NegocioCfg {
  if (!d) return base;
  const c: NegocioCfg = { ...base };
  if (d.nombre) c.nombre = d.nombre;
  for (const k of ['razon_social', 'rfc', 'direccion', 'ciudad', 'telefono'] as const) if (d[k] !== undefined) c[k] = d[k];
  if (d.politica !== undefined) c.leyendas = d.politica.split('\n').map((x) => x.trim()).filter(Boolean);
  return c;
}
/** Líneas del encabezado de la tienda (las vacías no salen). */
export const encabezadoDe = (cfg: NegocioCfg): string[] => [cfg.direccion, cfg.ciudad, cfg.razon_social, cfg.rfc ? `RFC: ${cfg.rfc}` : ''].map((x) => (x ?? '').trim()).filter(Boolean);

export const AVISO_VESTIDO_NOCHE = 'EN VESTIDO DE NOCHE NO HAY CAMBIOS NI DEVOLUCIONES';
export const AVISO_VENTA_FINAL = 'VENTA FINAL NO CAMBIOS NI DEVOLUCIONES';
/**
 * Avisos en letras grandes de un ticket: lleva vestido de noche y/o algún descuento (manual, promoción, cupón, empleada o VIP). Una promoción puede pedir que su
 * descuento NO imprima «venta final» (`sin_venta_final`): si todos los descuentos del ticket son de ese tipo, el aviso no sale.
 */
export function avisosGrandes(v: Pick<Venta, 'lineas'>): string[] {
  const out: string[] = [];
  if (v.lineas.some((l) => !l.tarjeta_regalo && /\bnoche\b/.test(String(l.departamento ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()))) out.push(AVISO_VESTIDO_NOCHE);
  if (v.lineas.some((l) => l.descuento > 0 && (!l.descuento_detalle?.length || l.descuento_detalle.some((d) => !d.sin_venta_final)))) out.push(AVISO_VENTA_FINAL);
  return out;
}
export function construirTicket(v: Venta, cfg: NegocioCfg = NEGOCIOS[v.tienda]!, reimpresion = 0, negocios = NEGOCIOS, cambio?: { dev: Devolucion; origen: Venta }): Ticket {
  const local = new Date(Date.parse(v.ocurrio_en) - 7 * 3600_000).toISOString();
  const [y, mo, d] = fechaLocal(v.ocurrio_en).split('-');
  return {
    negocio: cfg.nombre, tienda: v.tienda, caja: v.caja, cajero: v.cajero, ...(avisosGrandes(v).length ? { avisos_grandes: avisosGrandes(v) } : {}), vendio: v.vendedora_id ? v.vendedora : undefined, recompensas: v.recompensas,
    fecha: `${d}/${mo}/${y}`, hora: local.slice(11, 16), folio: v.folio, ...(v.serie ? { serie: v.serie } : {}), ...(v.credito ? { credito: v.credito } : {}), codigo_ticket: codigoTicket(v.tienda, v.caja, v.folio, negocios, v.serie),
    lineas: v.lineas.map((l) => ({
      item_no: l.item_no, codigo: l.codigo, descripcion: l.descripcion, marca: l.marca, estilo: l.estilo, lote: l.lote,
      qty: l.qty, precio_unit: l.precio_unit, descuento: l.descuento, importe: l.importe, descuentos: l.descuento_detalle?.map((d) => ({ tipo: d.tipo, nombre: d.nombre, monto: d.monto, ...(d.motivo ? { motivo: d.motivo } : {}) })), tarjeta_regalo: l.tarjeta_regalo ? true : undefined, ...(l.tarjeta_regalo?.meses ? { vigencia_meses: l.tarjeta_regalo.meses } : {}),
    })),
    total: v.total,
    ...(cambio ? { cambio: cambioDeTicket(v, cambio.dev, cambio.origen, negocios) } : {}),
    ...(v.empleada ? { empleada: { nombre: v.empleada.nombre, credito: v.pagos.some((p) => p.metodo === 'credito_empleada') } } : {}),
    ...(v.vip ? { vip: { nombre: v.vip.nombre, pct: v.vip.pct } } : {}),
    pagos: v.pagos.filter((p) => !(cambio && p.metodo === 'credito_cambio')).map((p) => ({ etiqueta: p.metodo === 'efectivo' ? 'Efectivo MXN' : p.metodo === 'efectivo_usd' ? 'Efectivo (dólares)' : p.metodo === 'tarjeta_regalo' ? 'Tarjeta de regalo' : p.metodo === 'credito_empleada' ? 'Crédito de empleada (nómina)' : p.metodo === 'deposito' ? `Depósito ${p.folio_deposito ?? ''}`.trim() : p.metodo === 'credito_cambio' ? `Mercancía recibida a cambio (folio ${String(p.folio_origen ?? 0).padStart(6, '0')})` : 'Tarjeta', monto: p.monto, recibido: p.recibido, cambio: p.cambio, tarjeta: p.tarjeta, saldo_despues: p.saldo_despues, autorizacion: p.autorizacion, marca: p.marca, ultimos4: p.ultimos4, dolares: p.metodo === 'efectivo_usd' ? { usd: p.usd!, tasa: p.tasa!, version: p.tasa_version!, equivalente: p.equivalente!, pesos: p.pesos_recibidos!, cambio: p.cambio_mxn! } : undefined })),
    encabezado: encabezadoDe(cfg), telefono: cfg.telefono ?? '', leyendas: cfg.leyendas, columnas: cfg.columnas, reimpresion,
  };
}

function cambioDeTicket(v: Venta, dev: Devolucion, origen: Venta, negocios: Record<string, NegocioCfg>): CambioTicket {
  return {
    origen: codigoTicket(origen.tienda, origen.caja, origen.folio, negocios, origen.serie),
    ...(origen.tienda === v.tienda && origen.caja !== v.caja ? { entre_cajas: `Caja ${origen.caja}` } : {}),
    recibidas: dev.lineas.map((dl) => {
      const l = origen.lineas.find((x) => x.linea_id === dl.linea_id)!;
      return { qty: dl.qty, descripcion: l.descripcion, marca: l.marca, estilo: l.estilo, item_no: l.item_no, codigo: l.codigo, precio_unit: l.precio_unit, importe: dl.importe };
    }),
    recibido: dev.importe, neto: v.total - dev.importe, reembolsos: dev.reembolsos, ...(dev.autorizado_por ? { autorizado_por: dev.autorizado_por } : {}),
  };
}

function envolver(texto: string, cols: number): string[] {
  const out: string[] = [];
  let linea = '';
  for (const palabra of texto.split(' ')) {
    if (linea && (linea + ' ' + palabra).length > cols) { out.push(linea); linea = palabra; }
    else linea = linea ? `${linea} ${palabra}` : palabra;
  }
  if (linea) out.push(linea);
  return out;
}
/** Empaqueta campos completos ("Marca: X", "Estilo: Y"…) en renglones sin partir un campo entre dos renglones. */
function empaquetar(campos: string[], cols: number): string[] {
  const out: string[] = [];
  let linea = '';
  for (const c of campos) {
    if (linea && (linea + '  ' + c).length > cols) { out.push(linea); linea = c; }
    else linea = linea ? `${linea}  ${c}` : c;
  }
  if (linea) out.push(linea);
  return out;
}
/**
 * Ticket de regalo de una venta: la mercancía SIN precios, descuentos, pagos ni cajero, con el código de la compra (para el cambio) y la
 * política de la tienda. Las tarjetas de regalo no se incluyen (no tienen cambio). Devuelve null si no hay mercancía.
 */
export function construirTicketRegalo(v: Venta, cfg: NegocioCfg = NEGOCIOS[v.tienda]!, negocios = NEGOCIOS): Ticket | null {
  const base = construirTicket(v, cfg, 0, negocios);
  const lineas = base.lineas.filter((l) => !l.tarjeta_regalo);
  return lineas.length ? { ...base, lineas, pagos: [], total: 0, regalo: true } : null;
}
/** Marco con «TICKET DE REGALO» de `ancho` columnas (3 renglones de alto). Solo ASCII, para que salga igual en cualquier impresora. */
const TITULO_REGALO = 'TICKET DE REGALO';
function marcoRegalo(ancho: number): string[] {
  const dentro = Math.max(TITULO_REGALO.length, ancho - 2);
  const borde = `+${'='.repeat(dentro)}+`;
  const fila = (x: string) => { const izq = Math.floor((dentro - x.length) / 2); return `|${' '.repeat(izq)}${x}${' '.repeat(dentro - izq - x.length)}|`; };
  return [borde, fila(''), fila(TITULO_REGALO), fila(''), borde];
}
/** El ticket de regalo NO lleva fecha, folio ni artículos: solo la tienda, el rótulo enmarcado, teléfono, política y el código de barras de la compra. */
function armarTicketRegalo(t: Ticket, anchoMarco: number): { antes: string[]; marco: string[]; despues: string[] } {
  const c = t.columnas;
  const regla = '-'.repeat(c);
  const antes: string[] = [centrar(t.negocio, c)];
  for (const x of t.encabezado) antes.push(...envolver(x, c).map((y) => centrar(y, c)));
  antes.push(centrar(`Tienda ${t.tienda} - Caja ${t.caja}`, c), '');
  const despues: string[] = [''];
  if (t.telefono) despues.push(centrar(`TELÉFONO ${t.telefono}`, c));
  if (t.leyendas.length) despues.push('');
  for (const leyenda of t.leyendas) despues.push(...envolver(leyenda, c).map((x) => centrar(x, c)));
  despues.push(regla, centrar(t.codigo_ticket, c));
  return { antes, marco: marcoRegalo(anchoMarco), despues };
}
function renderTicketRegaloTexto(t: Ticket): string {
  const c = t.columnas;
  const { antes, marco, despues } = armarTicketRegalo(t, c);
  return [...antes, ...marco, ...despues].join('\n') + '\n';
}
/** ESC/POS del ticket de regalo: el marco va en doble tamaño y negritas (cabe si el papel tiene al menos 36 columnas); si no, en tamaño normal. */
function escPosTicketRegalo(t: Ticket): number[] {
  const grande = t.columnas >= 36;
  const { antes, marco, despues } = armarTicketRegalo(t, grande ? Math.floor(t.columnas / 2) : t.columnas);
  const b: number[] = [...aCP858(antes.join('\n')), 0x0a];
  if (grande) b.push(0x1b, 0x61, 1, 0x1b, 0x45, 1, 0x1d, 0x21, 0x11, ...aCP858(marco.join('\n')), 0x0a, 0x1d, 0x21, 0x00, 0x1b, 0x45, 0, 0x1b, 0x61, 0);
  else b.push(...aCP858(marco.join('\n')), 0x0a);
  b.push(...aCP858(despues.join('\n')), 0x0a);
  return b;
}

/** Envuelve con sangría francesa: los renglones siguientes empiezan bajo el texto, no bajo la cantidad. */
function envolverConSangria(prefijo: string, texto: string, cols: number): string[] {
  const sangria = ' '.repeat(prefijo.length);
  const [primero = '', ...resto] = envolver(texto, cols - prefijo.length);
  return [prefijo + primero, ...resto.map((x) => sangria + x)];
}
/** Primer renglón de un artículo: «1 MASCADA EFENTUS A-12» (cantidad, descripción, marca y estilo; sin rótulos ni lote). */
export function renglonArticulo(l: { qty: number; descripcion: string; marca: string; estilo: string; tarjeta_regalo?: boolean }, cols: number): string[] {
  const texto = (l.tarjeta_regalo ? [l.descripcion] : [l.descripcion, l.marca, l.estilo]).map((x) => (x ?? '').trim()).filter(Boolean).join(' ');
  return envolverConSangria(`${l.qty} `, texto, cols);
}
/**
 * Segundo renglón de un artículo: «#1003 7501234567890» y a la derecha el importe («4 x $55.00  $220.00» con varias piezas).
 * Va en UN solo renglón cuando cabe; si no, el importe pasa al siguiente. Sin Item # no se imprime nada de más.
 */
export function renglonIdentificacion(l: { item_no: string | null; codigo: string; qty: number; precio_unit: number; tarjeta_regalo?: boolean }, importe: number, cols: number, conPrecioUnitario = true): string[] {
  const id = [l.tarjeta_regalo || !l.item_no ? '' : `#${l.item_no}`, l.codigo].filter(Boolean).join(' ');
  const der = l.qty === 1 || !conPrecioUnitario ? formatoMXN(importe) : `${l.qty} x ${formatoMXN(l.precio_unit)}  ${formatoMXN(importe)}`;
  return id.length + 1 + der.length <= cols ? [dos(id, der, cols)] : [id, dos('', der, cols)];
}
const centrar = (t: string, cols: number) => ' '.repeat(Math.max(0, Math.floor((cols - t.length) / 2))) + t;
const dos = (izq: string, der: string, cols: number) => izq + ' '.repeat(Math.max(1, cols - izq.length - der.length)) + der;

/**
 * Texto del ticket. Precios finales y total neto: NO hay renglón de IVA, impuesto ni porcentaje alguno (presentación
 * comercial; no implica que los productos sean fiscalmente exentos). Cada artículo en dos renglones: «cantidad descripción marca estilo» y «#Item código … importe».
 */
/** Marca un renglón que sale en letras grandes en la impresora (en texto plano sale centrado, normal). */
const GRANDE = '\u0001';
export function renderTicketTexto(t: Ticket): string {
  if (t.regalo) return renderTicketRegaloTexto(t);
  const c = t.columnas;
  return armarTicket(t).flatMap((x) => (x.startsWith(GRANDE) ? envolver(x.slice(1), c).map((y) => centrar(y, c)) : [x])).join('\n') + '\n';
}
function armarTicket(t: Ticket): string[] {
  const c = t.columnas;
  const regla = '-'.repeat(c);
  const L: string[] = [];
  L.push(centrar(t.negocio, c));
  for (const x of t.encabezado) L.push(...envolver(x, c).map((y) => centrar(y, c)));
  L.push(centrar(`Tienda ${t.tienda} - Caja ${t.caja}`, c));
  L.push(`Vendedora-Cajera: ${t.cajero}`.slice(0, c), ...(t.vendio ? [`Vendió: ${t.vendio}`.slice(0, c)] : []), `Fecha: ${t.fecha}  Hora: ${hora12(t.hora)}`, `Folio: ${folioImpreso(t.folio, t.serie)}`);
  if (t.serie === 'CR') L.push(centrar('COMPRA A CRÉDITO DE EMPLEADA', c));
  if (t.empleada) L.push(`Empleada: ${t.empleada.nombre}`.slice(0, c));
  if (t.vip) L.push(`Cliente VIP: ${t.vip.nombre}`.slice(0, c));
  if (t.reimpresion > 0) L.push(centrar(`*** REIMPRESIÓN ${t.reimpresion} ***`, c));
  L.push(regla);
  if (t.cambio) L.push('ARTÍCULO NUEVO:');
  for (const l of t.lineas) {
    L.push(...renglonArticulo(l, c));
    L.push(...renglonIdentificacion(l, l.qty * l.precio_unit, c));
    if (l.tarjeta_regalo) L.push(`Vigencia: ${l.vigencia_meses ?? 12} ${(l.vigencia_meses ?? 12) === 1 ? 'mes' : 'meses'} desde la compra o la última recarga`);
    if (l.descuento > 0) {
      if (l.descuentos?.length) {
        for (const d of l.descuentos) {
          const rot = d.tipo === 'cupon' ? `Cupón ${d.nombre}` : d.tipo === 'promo' ? d.nombre : d.nombre;
          const [a, ...resto] = envolver(rot, Math.max(10, c - formatoMXN(d.monto).length - 2));
          L.push(dos(a ?? '', `-${formatoMXN(d.monto)}`, c), ...resto);
        }
      } else L.push(dos('Descuento', `-${formatoMXN(l.descuento)}`, c));
    }
  }
  // Motivo del descuento manual: una sola vez en el ticket (un descuento a toda la venta se reparte en varios renglones con el mismo motivo).
  const motivos = [...new Set(t.lineas.flatMap((l) => (l.descuentos ?? []).map((d) => d.motivo).filter((m): m is string => !!m)))];
  for (const m of motivos) L.push(...envolver(`Motivo del descuento: ${m}`, c));
  if (t.cambio) {
    // Lo recibido a cambio baja el total de la operación en este mismo ticket; no es dinero ni un saldo a favor.
    L.push(regla, 'SE RECIBIÓ A CAMBIO:');
    for (const r of t.cambio.recibidas) {
      L.push(...renglonArticulo({ ...r, tarjeta_regalo: false }, c));
      L.push(...renglonIdentificacion({ ...r, tarjeta_regalo: false }, -r.importe, c, false));
    }
    L.push(`Venta original: ${t.cambio.origen}`);
    if (t.cambio.entre_cajas) L.push(...envolver(`Cambio entre cajas: venta de la ${t.cambio.entre_cajas}`, c));
    L.push(regla);
    L.push(t.cambio.neto >= 0 ? dos('TOTAL A PAGAR', formatoMXN(t.cambio.neto), c) : dos('DIFERENCIA A DEVOLVER', formatoMXN(-t.cambio.neto), c));
  } else L.push(regla, dos('TOTAL', formatoMXN(t.total), c));
  for (const r of t.cambio?.reembolsos ?? []) L.push(dos(textoReembolso(r), formatoMXN(r.monto), c));
  if (t.cambio?.autorizado_por && t.cambio.reembolsos.some((r) => r.metodo === 'efectivo')) L.push(...envolver(`Devolución de efectivo autorizada por ${t.cambio.autorizado_por}`, c));
  for (const p of t.pagos) {
    L.push(dos(p.etiqueta, formatoMXN(p.monto), c));
    if (p.tarjeta) L.push(dos(`  Tarjeta: ${p.tarjeta}`, p.saldo_despues !== undefined ? `Saldo ${formatoMXN(p.saldo_despues)}` : '', c));
    if (p.autorizacion) L.push(dos(`  Aut. ${p.autorizacion}`, [p.marca?.toUpperCase(), p.ultimos4 ? `****${p.ultimos4}` : ''].filter(Boolean).join(' '), c));
    if (p.dolares) {
      // El total sigue en MXN; aquí solo se documenta lo que se recibió y con qué tasa (la de ESE cobro, aunque hoy sea otra).
      const d = p.dolares;
      L.push(dos('  USD recibidos', formatoUSD(d.usd), c), dos(`  Tasa ${formatoTasa(d.tasa)} MXN/USD (v${d.version})`, '', c), dos('  Equivalente MXN', formatoMXN(d.equivalente), c));
      if (d.pesos > 0) L.push(dos('  Pesos recibidos', formatoMXN(d.pesos), c));
      L.push(dos('  Cambio MXN', formatoMXN(d.cambio), c));
    }
    if (p.recibido !== undefined) L.push(dos('Recibido', formatoMXN(p.recibido), c), dos('Cambio', formatoMXN(p.cambio ?? 0), c));
  }
  L.push(regla);
  if (t.empleada?.credito) L.push(...envolver('Cargo a la cuenta de la empleada: se descuenta de su nómina.', c), '', '', '_'.repeat(Math.min(c, 32)), `Firma: ${t.empleada.nombre}`.slice(0, c), regla);
  if (t.empleada?.credito && t.credito) {
    const fe = (f: string) => { const [y, m, d] = f.split('-'); return `${d}/${m}/${y}`; };
    L.push(dos('Límite de crédito', formatoMXN(t.credito.limite), c), dos('Saldo después de esta compra', formatoMXN(t.credito.saldo), c), dos('Crédito disponible', formatoMXN(t.credito.disponible), c));
    L.push(t.credito.abonos.length ? 'Últimos abonos de nómina:' : 'Sin abonos registrados.');
    for (const a of t.credito.abonos) L.push(dos(`  ${fe(a.fecha)}`, formatoMXN(a.monto), c));
    L.push(regla);
  }
  if (t.avisos_grandes?.length) for (const a of t.avisos_grandes) L.push('', `${GRANDE}${a}`);
  if (t.telefono) L.push('', centrar(`TELÉFONO ${t.telefono}`, c));
  if (t.leyendas.length) L.push('');
  for (const leyenda of t.leyendas) L.push(...envolver(leyenda, c).map((x) => centrar(x, c)));
  L.push(centrar(t.codigo_ticket, c));
  for (const r of t.recompensas ?? []) L.push('', ...textoCupon(r, t));
  return L;
}

const fechaCorta = (iso: string) => iso.split('-').reverse().join('/');
/** Texto del cupón de recompensa impreso al final del ticket (el QR va aparte). */
export function textoCupon(r: import('./recompensas.ts').RecompensaEmitida, t: Pick<Ticket, 'columnas' | 'negocio'>): string[] {
  const c = t.columnas;
  const q = r.promo;
  const premio = q ? (q.tipo === 'nxm' ? `Lleva ${q.lleva} y paga ${q.paga}` : q.tipo === 'paquete' ? `Lleva ${q.lleva} por ${formatoMXN(q.precio!)}` : `${formatoMXN(q.descuenta!)} de descuento por cada ${formatoMXN(q.cada!)} de compra`)
    : r.pct !== undefined ? `${r.pct}% de descuento` : `${formatoMXN(r.monto!)} de descuento`;
  return [
    '='.repeat(c), centrar('¡TE GANASTE UN CUPÓN!', c), ...envolver(r.nombre, c).map((x) => centrar(x, c)),
    ...envolver(`${premio}${q && q.tipo !== 'por_cada' ? ' (en la mercancía de la promoción)' : ''} en tu próxima compra`, c).map((x) => centrar(x, c)),
    ...(r.minimo > 0 ? [centrar(`Compra mínima: ${formatoMXN(r.minimo)}`, c)] : []),
    centrar(`Válido del ${fechaCorta(r.valido_desde)} al ${fechaCorta(r.valido_hasta)}`, c),
    ...envolver(`Solo en ${t.negocio}. Un solo uso, no acumulable con otras promociones.`, c).map((x) => centrar(x, c)),
    centrar(`Código: ${r.codigo}`, c), '='.repeat(c),
  ];
}

/** QR nativo de la impresora (GS ( k, modelo 2). NO validado con una impresora real. */
export function qrEscPos(texto: string): number[] {
  const d = aCP858(texto);
  const n = d.length + 3;
  return [
    0x1b, 0x61, 1,
    0x1d, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0, // modelo 2
    0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x43, 6, // tamaño del módulo
    0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31, // corrección de errores M
    0x1d, 0x28, 0x6b, n & 255, n >> 8, 0x31, 0x50, 0x30, ...d, // guardar datos
    0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30, // imprimir
    0x0a, 0x1b, 0x61, 0,
  ];
}

// ── ESC/POS (Epson TM-T20II según lectura fotográfica de la etiqueta; NO validado en equipo real) ──
const CP858: Record<string, number> = {
  'á': 0xa0, 'é': 0x82, 'í': 0xa1, 'ó': 0xa2, 'ú': 0xa3, 'ñ': 0xa4, 'Ñ': 0xa5, 'Á': 0xb5, 'É': 0x90, 'Í': 0xd6, 'Ó': 0xe0, 'Ú': 0xe9,
  'ü': 0x81, 'Ü': 0x9a, '¿': 0xa8, '¡': 0xad, '°': 0xf8, '€': 0xd5,
};
export function aCP858(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80) out.push(cp);
    else out.push(CP858[ch] ?? 0x3f); // carácter no representable -> '?'
  }
  return out;
}

// ── depósitos en garantía (pruebas de vestidos de noche) ──
export interface DatosTicketDeposito {
  folio: string; /** Folio + código secreto (lo que lleva el código de barras). */ codigo?: string; tienda: string; caja: number; cajero: string; clienta: string; concepto: string; monto: number; ocurrio_en: string;
}
/** Comprobante de depósito: es la prueba de la clienta para recuperar o aplicar el dinero. El folio también va como código de barras (lo imprime `renderDepositoEscPos`). */
export function renderTicketDepositoTexto(d: DatosTicketDeposito, cfg: NegocioCfg, reimpresion = 0): string {
  const c = cfg.columnas;
  const regla = '-'.repeat(c);
  const local = new Date(Date.parse(d.ocurrio_en) - 7 * 3600_000).toISOString();
  const [y, mo, dd] = fechaLocal(d.ocurrio_en).split('-');
  const L: string[] = [centrar(cfg.nombre, c)];
  for (const x of encabezadoDe(cfg)) L.push(...envolver(x, c).map((y2) => centrar(y2, c)));
  L.push(centrar(`Tienda ${d.tienda} - Caja ${d.caja}`, c), '', centrar('COMPROBANTE DE DEPÓSITO', c));
  if (reimpresion > 0) L.push(centrar(`REIMPRESIÓN ${reimpresion}`, c));
  L.push('', `Folio: ${d.folio}`, ...(d.codigo ? [`Código: ${d.codigo}`.slice(0, c)] : []), `Fecha: ${dd}/${mo}/${y}  ${hora12(local.slice(11, 16))}`, ...envolver(`Clienta: ${d.clienta}`, c), ...envolver(`Concepto: ${d.concepto}`, c), regla);
  L.push(dos('DEPÓSITO RECIBIDO', formatoMXN(d.monto), c), regla);
  L.push(...envolver('Este depósito NO es una venta. Conserve este comprobante: con él se recupera el depósito o se aplica a una compra, sujeto a la revisión de la prenda. Sin el código no se entrega: si lo pierde, se pide la autorización de una segunda persona.', c));
  L.push('', `Recibió: ${d.cajero}`.slice(0, c), '');
  return L.join('\n') + '\n';
}
export type ResolucionDeposito = 'devolucion' | 'fee' | 'aplicacion';
export interface DatosTicketResolucion {
  tipo: ResolucionDeposito; folio: string; tienda: string; caja: number; usuario: string; clienta: string; ocurrio_en: string;
  /** Saldo antes y después de esta operación. */
  saldo_antes: number; saldo_despues: number; monto: number;
  motivo?: string; autorizado_por?: string | null; folio_venta?: number;
  /** El comprobante se perdió: se resolvió con doble clave. */
  comprobante_extraviado?: boolean;
}
/** Comprobante de una resolución del depósito: devolución de dinero, fee retenido por daño o saldo aplicado a una compra. */
export function renderTicketResolucionDepositoTexto(r: DatosTicketResolucion, cfg: NegocioCfg, reimpresion = 0): string {
  const c = cfg.columnas;
  const regla = '-'.repeat(c);
  const local = new Date(Date.parse(r.ocurrio_en) - 7 * 3600_000).toISOString();
  const [y, mo, dd] = fechaLocal(r.ocurrio_en).split('-');
  const titulo = r.tipo === 'devolucion' ? 'DEVOLUCIÓN DE DEPÓSITO' : r.tipo === 'fee' ? 'FEE POR DAÑO' : 'DEPÓSITO APLICADO A COMPRA';
  const L: string[] = [centrar(cfg.nombre, c)];
  for (const x of encabezadoDe(cfg)) L.push(...envolver(x, c).map((y2) => centrar(y2, c)));
  L.push(centrar(`Tienda ${r.tienda} - Caja ${r.caja}`, c), '', centrar(titulo, c));
  if (reimpresion > 0) L.push(centrar(`REIMPRESIÓN ${reimpresion}`, c));
  L.push('', `Depósito: ${r.folio}`, `Fecha: ${dd}/${mo}/${y}  ${hora12(local.slice(11, 16))}`, ...envolver(`Clienta: ${r.clienta}`, c), regla);
  L.push(dos('Saldo antes', formatoMXN(r.saldo_antes), c));
  L.push(dos(r.tipo === 'devolucion' ? 'DEVUELTO A LA CLIENTA' : r.tipo === 'fee' ? 'RETENIDO POR DAÑO' : 'APLICADO A LA COMPRA', formatoMXN(r.monto), c));
  L.push(dos('Saldo restante', formatoMXN(r.saldo_despues), c), regla);
  if (r.tipo === 'aplicacion' && r.folio_venta != null) L.push(`Compra: folio ${String(r.folio_venta).padStart(6, '0')}`);
  if (r.motivo) L.push(...envolver(`Motivo: ${r.motivo}`, c));
  if (r.comprobante_extraviado) L.push(...envolver('Comprobante extraviado: autorizado con doble clave.', c));
  if (r.autorizado_por) L.push(`Autorizó: ${r.autorizado_por}`.slice(0, c));
  if (r.tipo === 'devolucion') L.push('', ...envolver('Recibí la cantidad indicada. La prenda se devolvió sin daños.', c), '', '', '_'.repeat(c), 'Firma de la clienta', ...envolver(r.clienta, c));
  if (r.tipo === 'fee') L.push('', ...envolver('Se retuvo del depósito el importe del daño a la prenda.', c));
  L.push('', `Atendió: ${r.usuario}`.slice(0, c), '');
  return L.join('\n') + '\n';
}
/** ESC/POS de un comprobante con el folio como código de barras Code128 (el mismo que lee el lector de la caja); abre el cajón solo si se pide. */
export function renderDepositoEscPos(texto: string, codigo: string, opts: { abrirCajon?: boolean; logo?: import('./logos-ticket.ts').LogoRaster; logoRelleno?: boolean; columnas?: number } = {}): Uint8Array {
  const b: number[] = [0x1b, 0x40, 0x1b, 0x74, 19];
  if (opts.abrirCajon) b.push(0x1b, 0x70, 0x00, 25, 250);
  if (opts.logo) b.push(...rasterEscPos(opts.logo, opts.logoRelleno ? (opts.columnas ?? 42) * 12 : 0));
  b.push(...aCP858(texto.replace(/\n$/, '')), 0x0a);
  if (codigo) {
    const datos = aCP858(`{B${codigo}`); // Code128 juego B
    const ancho = (opts.columnas ?? 42) * 12 >= 480 ? 2 : 1; // papel de 80 mm: módulo de 2 puntos; de 58 mm: 1, para que quepa el código largo
    b.push(0x1b, 0x61, 1, 0x1d, 0x68, 80, 0x1d, 0x77, ancho, 0x1d, 0x48, 0, 0x1d, 0x6b, 73, datos.length, ...datos, 0x0a, 0x1b, 0x61, 0); // centrado, SIN texto debajo (algunas impresoras imprimen ahí el «{B» del Code128; el folio ya va en el texto del comprobante)
  }
  b.push(0x0a, 0x0a, 0x1d, 0x56, 66, 0);
  return Uint8Array.from(b);
}

export function renderTicketEscPos(t: Ticket, opts: { abrirCajon?: boolean; logo?: import('./logos-ticket.ts').LogoRaster; /** Rellena el logo con blanco hasta el ancho del papel (para impresoras que no centran imágenes); manda más datos y en algunas impresoras lentas provoca pausas. */ logoRelleno?: boolean } = {}): Uint8Array {
  const b: number[] = [];
  b.push(0x1b, 0x40); // ESC @ inicializar
  b.push(0x1b, 0x74, 19); // ESC t 19: página de códigos PC858 (acentos del español)
  if (opts.abrirCajon) b.push(0x1b, 0x70, 0x00, 25, 250); // ESC p: pulso al cajón
  if (opts.logo) b.push(...rasterEscPos(opts.logo, opts.logoRelleno ? t.columnas * 12 : 0)); // logo de la tienda arriba, centrado (GS v 0); letra A = 12 puntos por columna
  if (t.regalo) b.push(...escPosTicketRegalo(t));
  else {
    // Los avisos (vestido de noche, venta final) salen centrados, en negritas y en doble tamaño; el resto del ticket, normal.
    let normal: string[] = [];
    const vaciar = () => { if (normal.length) b.push(...aCP858(normal.join('\n')), 0x0a); normal = []; };
    for (const x of armarTicket({ ...t, recompensas: undefined })) {
      if (!x.startsWith(GRANDE)) { normal.push(x); continue; }
      vaciar();
      b.push(0x1b, 0x61, 1, 0x1b, 0x45, 1, 0x1d, 0x21, 0x11, ...aCP858(envolver(x.slice(1), Math.floor(t.columnas / 2)).join('\n')), 0x0a, 0x1d, 0x21, 0x00, 0x1b, 0x45, 0, 0x1b, 0x61, 0);
    }
    vaciar();
  }
  const datos = aCP858(`{B${t.codigo_ticket}`); // Code128 juego B
  b.push(0x1b, 0x61, 1); // centrar
  b.push(0x1d, 0x68, 80, 0x1d, 0x77, 2, 0x1d, 0x48, 0); // alto, ancho, sin texto HRI (ya va impreso)
  b.push(0x1d, 0x6b, 73, datos.length, ...datos); // GS k 73 n d1..dn
  b.push(0x0a);
  // Cupones de recompensa: al final del MISMO ticket, cada uno con su texto y su QR (el código es lo que lee el lector 2D).
  for (const r of t.recompensas ?? []) { b.push(0x0a, ...aCP858(textoCupon(r, t).join('\n')), 0x0a, ...qrEscPos(r.codigo)); }
  b.push(0x0a, 0x0a);
  b.push(0x1d, 0x56, 66, 0); // GS V 66 0: avance y corte parcial
  return Uint8Array.from(b);
}

/** Imagen en 1 bit como ESC/POS «GS v 0» (modo normal), centrada. NO validado con una impresora real. */
export function rasterEscPos(l: import('./logos-ticket.ts').LogoRaster, anchoPuntos = 0): number[] {
  let bytes = Array.from(atob(l.datos), (c) => c.charCodeAt(0));
  let bpr = Math.ceil(l.ancho / 8);
  // Algunas impresoras ignoran «centrar» (ESC a) en las imágenes y la dejan pegada a la izquierda: se rellena con blanco hasta el ancho del papel para que quede al centro sin depender de ello.
  const total = Math.ceil(anchoPuntos / 8);
  if (total > bpr) {
    const izq = Math.floor((total - bpr) / 2), der = total - bpr - izq, filas: number[] = [];
    for (let y = 0; y < l.alto; y++) filas.push(...new Array<number>(izq).fill(0), ...bytes.slice(y * bpr, (y + 1) * bpr), ...new Array<number>(der).fill(0));
    bytes = filas; bpr = total;
  }
  return [0x1b, 0x61, 1, 0x1d, 0x76, 0x30, 0, bpr & 255, bpr >> 8, l.alto & 255, l.alto >> 8, ...bytes, 0x0a, 0x1b, 0x61, 0];
}

// ── ticket de devolución: lleva folio de la MISMA serie que las ventas (P-08) ──
export function renderTicketDevolucionTexto(d: Devolucion, v: Venta, cfg: NegocioCfg = NEGOCIOS[v.tienda]!, negocios = NEGOCIOS): string {
  const c = cfg.columnas;
  const regla = '-'.repeat(c);
  const local = new Date(Date.parse(d.ocurrio_en) - 7 * 3600_000).toISOString();
  const [y, mo, dd] = fechaLocal(d.ocurrio_en).split('-');
  const L: string[] = [centrar(cfg.nombre, c), ...encabezadoDe(cfg).flatMap((x) => envolver(x, c).map((y) => centrar(y, c))), centrar(`Tienda ${d.tienda} - Caja ${d.caja}`, c), centrar(d.por_cambio && d.venta_cambio ? TITULO_COMPROBANTE.cambio : TITULO_COMPROBANTE.devolucion, c)];
  L.push(`Vendedora-Cajera: ${d.cajero}`.slice(0, c), `Fecha: ${dd}/${mo}/${y}  Hora: ${hora12(local.slice(11, 16))}`, `Folio: ${String(d.folio ?? 0).padStart(6, '0')}`);
  L.push(`Venta original: ${codigoTicket(v.tienda, v.caja, v.folio, negocios, v.serie)}`, regla);
  for (const dl of d.lineas) {
    const l = v.lineas.find((x) => x.linea_id === dl.linea_id)!;
    L.push(...renglonArticulo({ ...l, qty: dl.qty, tarjeta_regalo: !!l.tarjeta_regalo }, c));
    L.push(...renglonIdentificacion({ ...l, qty: dl.qty, tarjeta_regalo: !!l.tarjeta_regalo }, dl.importe, c, false));
  }
  L.push(regla, dos('TOTAL DEVUELTO', formatoMXN(d.importe), c));
  for (const r of d.reembolsos) L.push(dos(textoReembolso(r), formatoMXN(r.monto), c));
  if (d.autorizado_por && d.reembolsos.some((r) => r.metodo === 'efectivo')) L.push(...envolver(`Devolución de efectivo autorizada por ${d.autorizado_por}`, c));
  L.push(regla, centrar(codigoTicket(d.tienda, d.caja, d.folio ?? 0, negocios), c));
  return L.join('\n') + '\n';
}

/** Datos de lo que se imprime al revertir una venta o al hacer un cambio / devolución. */
export interface ComprobanteClienta {
  tipo: 'cambio' | 'devolucion' | 'cancelacion';
  tienda: string;
  caja: number;
  /** Folio del documento (el de la devolución); las cancelaciones no consumen folio: se usa el de la venta original. */
  folio: number;
  ocurrio_en: string;
  cajero: string;
  autorizado_por?: string | null;
  clienta?: { nombre: string; telefono: string } | null;
  motivo?: string | null;
  /** Venta de origen. */
  venta: Venta;
  /** Lo que regresa la clienta. */
  lineas: { linea_id: string; qty: number; importe: number }[];
  importe: number;
  reembolsos: { metodo: 'efectivo' | 'tarjeta' | 'tarjeta_regalo' | 'credito_empleada'; monto: number; tarjeta?: string }[];
  /** Cambio: lo que se lleva a cambio (de la venta nueva). */
  se_lleva?: { descripcion: string; qty: number; importe?: number }[];
  /** Cambio: total de la mercancía nueva (para mostrar la diferencia en el comprobante de control). */
  nuevo_total?: number;
}
const TITULO_COMPROBANTE = { cambio: 'SE HIZO CAMBIO', devolucion: 'RECIBÍ DEVOLUCIÓN', cancelacion: 'VENTA CANCELADA' } as const;
const textoReembolso = (r: ComprobanteClienta['reembolsos'][number]) => (r.metodo === 'efectivo' ? 'Reembolso en efectivo MXN' : r.metodo === 'tarjeta' ? 'Reverso a tarjeta bancaria' : r.metodo === 'credito_empleada' ? 'Abono a la cuenta de la empleada' : `A tarjeta de regalo ${r.tarjeta}`);

/** Ticket de la clienta al revertir una venta: dice VENTA CANCELADA (los cambios y devoluciones usan renderTicketDevolucionTexto). */
export function renderTicketCancelacionTexto(x: ComprobanteClienta, cfg: NegocioCfg = NEGOCIOS[x.venta.tienda]!, negocios = NEGOCIOS): string {
  const c = cfg.columnas;
  const regla = '-'.repeat(c);
  const local = new Date(Date.parse(x.ocurrio_en) - 7 * 3600_000).toISOString();
  const [y, mo, dd] = fechaLocal(x.ocurrio_en).split('-');
  const L: string[] = [centrar(cfg.nombre, c), ...encabezadoDe(cfg).flatMap((t) => envolver(t, c).map((u) => centrar(u, c))), centrar(`Tienda ${x.tienda} - Caja ${x.caja}`, c), centrar(TITULO_COMPROBANTE.cancelacion, c)];
  L.push(`Vendedora-Cajera: ${x.cajero}`.slice(0, c), `Fecha: ${dd}/${mo}/${y}  Hora: ${hora12(local.slice(11, 16))}`, `Venta cancelada: ${codigoTicket(x.venta.tienda, x.venta.caja, x.venta.folio, negocios, x.venta.serie)}`, regla);
  for (const dl of x.lineas) {
    const l = x.venta.lineas.find((q) => q.linea_id === dl.linea_id)!;
    L.push(...renglonArticulo({ ...l, qty: dl.qty, tarjeta_regalo: !!l.tarjeta_regalo }, c));
    L.push(...renglonIdentificacion({ ...l, qty: dl.qty, tarjeta_regalo: !!l.tarjeta_regalo }, dl.importe, c, false));
  }
  L.push(regla, dos('TOTAL DEVUELTO', formatoMXN(x.importe), c));
  for (const r of x.reembolsos) L.push(dos(textoReembolso(r), formatoMXN(r.monto), c));
  if (x.motivo) L.push(...envolver(`Motivo: ${x.motivo}`, c));
  if (x.autorizado_por) L.push(...envolver(`Autorizó: ${x.autorizado_por}`, c));
  L.push(regla, centrar(codigoTicket(x.venta.tienda, x.venta.caja, x.venta.folio, negocios, x.venta.serie), c));
  return L.join('\n') + '\n';
}

/** Segundo ticket: el que firma la clienta («Recibí devolución…» / «Recibí cambio del artículo…»). Se queda en la tienda. */
export function renderTicketFirmaTexto(x: ComprobanteClienta, cfg: NegocioCfg = NEGOCIOS[x.venta.tienda]!, negocios = NEGOCIOS): string {
  const c = cfg.columnas;
  const regla = '-'.repeat(c);
  const local = new Date(Date.parse(x.ocurrio_en) - 7 * 3600_000).toISOString();
  const [y, mo, dd] = fechaLocal(x.ocurrio_en).split('-');
  const L: string[] = [centrar(cfg.nombre, c), centrar(`Tienda ${x.tienda} - Caja ${x.caja}`, c), centrar(TITULO_COMPROBANTE[x.tipo], c), centrar('COPIA PARA LA TIENDA (FIRMA)', c)];
  L.push(`Fecha: ${dd}/${mo}/${y}  Hora: ${hora12(local.slice(11, 16))}`, `Folio: ${String(x.folio).padStart(6, '0')}`, `Venta original: ${codigoTicket(x.venta.tienda, x.venta.caja, x.venta.folio, negocios, x.venta.serie)}`, `Vendedora-Cajera: ${x.cajero}`.slice(0, c));
  if (x.autorizado_por) L.push(...envolver(`Autorizó: ${x.autorizado_por}`, c));
  L.push(regla);
  if (x.clienta) L.push(...envolver(`Clienta: ${x.clienta.nombre}`, c), `Teléfono: ${x.clienta.telefono}`.slice(0, c));
  if (x.motivo) L.push(...envolver(`Motivo: ${x.motivo}`, c));
  L.push(regla);
  const articulos = x.lineas.flatMap((dl) => {
    const l = x.venta.lineas.find((q) => q.linea_id === dl.linea_id)!;
    return [...renglonArticulo({ ...l, qty: dl.qty, tarjeta_regalo: !!l.tarjeta_regalo }, c), ...(x.tipo === 'cambio' ? [dos('', formatoMXN(dl.importe), c)] : [])];
  });
  if (x.tipo === 'cambio') {
    L.push(...envolver('Recibí cambio del artículo:', c), ...articulos);
    if (x.se_lleva?.length) L.push('Me llevo a cambio:', ...x.se_lleva.flatMap((p) => [...envolverConSangria(`${p.qty} `, p.descripcion, c), ...(p.importe !== undefined ? [dos('', formatoMXN(p.importe), c)] : [])]));
    if (x.nuevo_total !== undefined) {
      const neto = x.nuevo_total - x.importe;
      L.push(regla, dos('Mercancía nueva', formatoMXN(x.nuevo_total), c), dos('Mercancía recibida a cambio', formatoMXN(-x.importe), c), dos(neto >= 0 ? 'TOTAL A PAGAR' : 'DIFERENCIA A DEVOLVER', formatoMXN(Math.abs(neto)), c));
    }
  } else {
    L.push(...envolver(`Recibí devolución por ${formatoMXN(x.importe)} de:`, c), ...articulos);
  }
  for (const r of x.reembolsos) L.push(dos(textoReembolso(r), formatoMXN(r.monto), c));
  L.push('', '', '_'.repeat(Math.min(c, 32)), 'Nombre y firma de la clienta', regla);
  return L.join('\n') + '\n';
}

/** Texto plano a ESC/POS (mismo supuesto de página de códigos que el ticket; sin validar en equipo real). */
export function renderTextoEscPos(texto: string, opts: { abrirCajon?: boolean } = {}): Uint8Array {
  const b: number[] = [0x1b, 0x40, 0x1b, 0x74, 19];
  if (opts.abrirCajon) b.push(0x1b, 0x70, 0x00, 25, 250);
  b.push(...aCP858(texto.replace(/\n$/, '')), 0x0a, 0x0a, 0x0a, 0x1d, 0x56, 66, 0);
  return Uint8Array.from(b);
}

// ── ticket de retiro de efectivo ──
/** Datos del retiro para el cajón y el supervisor: desglose por billete, tipo de cambio, total en pesos y el efectivo de venta antes y después. */
export function renderTicketRetiroTexto(r: RetiroRegistrado, cfg: NegocioCfg, reimpresion = 0): string {
  const c = cfg.columnas;
  const regla = '-'.repeat(c);
  const local = new Date(Date.parse(r.ocurrio_en) - 7 * 3600_000).toISOString();
  const [y, mo, dd] = fechaLocal(r.ocurrio_en).split('-');
  const L: string[] = [centrar(cfg.nombre, c)];
  for (const x of encabezadoDe(cfg)) L.push(...envolver(x, c).map((y2) => centrar(y2, c)));
  L.push(centrar(`Tienda ${r.tienda} - Caja ${r.caja}`, c), '', centrar('*** RETIRO DE EFECTIVO ***', c));
  if (reimpresion > 0) L.push(centrar(`REIMPRESIÓN ${reimpresion}`, c));
  L.push('', `Retiro: ${r.folio_retiro}`, `Fecha: ${dd}/${mo}/${y}  ${hora12(local.slice(11, 16))}`, `Vendedora-Cajera: ${r.usuario}`.slice(0, c), regla);
  const denoms = (d: Record<string, number>, valor: (k: number) => number, fmt: (v: number) => string) => Object.keys(d).map(Number).sort((a, b) => b - a)
    .map((k) => dos(`${d[String(k)]} x ${fmt(valor(k))}`, fmt(valor(k) * d[String(k)]!), c));
  if (r.mxn.total > 0) L.push('PESOS', ...denoms(r.mxn.denominaciones, (k) => k, formatoMXN), dos('Total pesos', formatoMXN(r.mxn.total), c));
  if (r.usd.total > 0) {
    L.push('DÓLARES', ...denoms(r.usd.denominaciones, (k) => k * 100, formatoUSD), dos('Total dólares', formatoUSD(r.usd.total), c));
    L.push(`Tipo de cambio ${formatoTasa(r.tasa!)} MXN/USD (v${r.tasa_version})`, dos('Equivalente en pesos', formatoMXN(r.equivalente_mxn - r.mxn.total), c));
  }
  L.push(regla, dos('TOTAL RETIRADO (MXN)', formatoMXN(r.equivalente_mxn), c), regla);
  L.push('Efectivo de venta en caja:', dos('  Antes del retiro', formatoMXN(r.venta_antes), c), dos('  Después del retiro', formatoMXN(r.venta_despues), c));
  L.push('', '', 'Firma de quien retira:', '', '_'.repeat(c), '', 'Firma de quien recibe:', '', '_'.repeat(c));
  return L.join('\n') + '\n';
}

/** Recibo de «Gasto de caja»: lo firma quien recibe el dinero, quien lo entrega y, si lo hubo, quien autorizó. */
export function renderTicketGastoTexto(g: GastoRegistrado, cfg: NegocioCfg, reimpresion = 0): string {
  const c = cfg.columnas;
  const regla = '-'.repeat(c);
  const local = new Date(Date.parse(g.ocurrio_en) - 7 * 3600_000).toISOString();
  const [y, mo, dd] = fechaLocal(g.ocurrio_en).split('-');
  const L: string[] = [centrar(cfg.nombre, c)];
  for (const x of encabezadoDe(cfg)) L.push(...envolver(x, c).map((y2) => centrar(y2, c)));
  L.push(centrar(`Tienda ${g.tienda} - Caja ${g.caja}`, c), '', centrar('*** GASTO DE CAJA ***', c), centrar('RECIBO', c));
  if (reimpresion > 0) L.push(centrar(`REIMPRESIÓN ${reimpresion}`, c));
  L.push('', `Folio: ${g.folio_gasto}`, `Fecha: ${dd}/${mo}/${y}  ${hora12(local.slice(11, 16))}`, regla);
  L.push(...envolver(`Concepto: ${g.concepto}`, c), ...envolver(`Recibe: ${g.recibio}`, c), regla, dos('IMPORTE', formatoMXN(g.monto), c), regla);
  L.push(...envolver(`Recibí de ${cfg.nombre} la cantidad de ${formatoMXN(g.monto)} por el concepto indicado.`, c));
  L.push('', '', '_'.repeat(c), 'Firma de quien recibe', ...envolver(g.recibio, c));
  L.push('', '', '_'.repeat(c), 'Entrega (Vendedora-Cajera)', ...envolver(g.usuario, c));
  if (g.autorizado_por) L.push('', `Autorizó: ${g.autorizado_por}`.slice(0, c));
  return L.join('\n') + '\n';
}

// ── ticket de cierre de corte ──
/** Datos del corte que imprime el ticket (los de `Caja.corteEnVivo` / el corte guardado; lo que un corte viejo no trae sale «No disponible»). */
export type DatosCorte = Record<string, any>;
/** Un renglón del ticket de cierre: `negrita` y `grande` solo cambian cómo lo marca la impresora; el texto es el mismo. */
export interface LineaCorte { texto: string; negrita?: boolean; grande?: boolean }
/**
 * Ticket de cierre de caja, por orden de importancia: encabezado de la tienda (sin logo), VENTAS NETAS (ya sin devoluciones), totales por forma de pago
 * (efectivo, pesos, dólares, tarjeta), fondo, cambios y devoluciones con las ventas netas, y al final la conciliación del efectivo.
 */
export function lineasTicketCorte(k: DatosCorte, cfg: NegocioCfg = NEGOCIOS[k.tienda]!, opts: { reimpresion?: number } = {}): LineaCorte[] {
  const c = cfg.columnas;
  const regla = '-'.repeat(c);
  const doble = '='.repeat(c);
  const dato = (v: unknown, f: (n: number) => string = formatoMXN) => (typeof v === 'number' ? f(v) : 'No disponible');
  const [y, mo, dd] = String(k.fecha).split('-');
  const dif = (v: number | null | undefined, f: (n: number) => string = formatoMXN) => (typeof v !== 'number' ? '—' : v === 0 ? `${f(0)} SIN DIFERENCIA` : `${v > 0 ? '+' : '-'}${f(Math.abs(v))} ${v > 0 ? 'SOBRANTE' : 'FALTANTE'}`);
  const t = (texto: string): LineaCorte => ({ texto });
  const b = (texto: string): LineaCorte => ({ texto, negrita: true });
  const m = k.mxn ?? {};
  const pesosCobrados = typeof k.cobros_efectivo === 'number' ? k.cobros_efectivo : undefined;
  const usdEquivalente = typeof k.cobros_efectivo_usd === 'number' ? k.cobros_efectivo_usd : 0;
  const L: LineaCorte[] = [t(centrar(cfg.nombre, c)), ...encabezadoDe(cfg).flatMap((x) => envolver(x, c).map((z) => t(centrar(z, c)))), t(centrar(`Tienda ${k.tienda} - Caja ${k.caja}`, c))];
  if (cfg.telefono) L.push(t(centrar(`TELÉFONO ${cfg.telefono}`, c)));
  L.push(t(''), b(centrar('*** CIERRE DE CAJA ***', c)));
  if (opts.reimpresion) L.push(t(centrar(`REIMPRESIÓN ${opts.reimpresion}`, c)));
  L.push(t(`Fecha: ${dd}/${mo}/${y}`), ...(k.cerrado_por ? [t(`Cerró: ${k.cerrado_por}`.slice(0, c))] : []), t(`Folios: ${k.folio_inicial ? `${String(k.folio_inicial).padStart(6, '0')} al ${String(k.folio_final).padStart(6, '0')}` : 'sin movimientos'}`), t(doble));
  // Cortes de arqueo (revisión) hechos antes durante el día: este cierre cubre TODO el día y los anota.
  for (const x of (Array.isArray(k.cierres_previos) ? k.cierres_previos : []) as { cerrado_en: string; ventas: number; fondo_confirmado: boolean; fondo_estado?: string | null; fondo_diferencia?: number }[]) {
    const hora = hora12(new Date(Date.parse(x.cerrado_en) - 7 * 3600_000).toISOString().slice(11, 16));
    for (const z of envolver(`Se hizo un corte de arqueo a las ${hora} con ${formatoMXN(x.ventas)} de venta${x.fondo_confirmado ? ' y se confirmó fondo' : ''}${x.fondo_estado === 'faltante' ? ` con faltante de ${formatoMXN(-(x.fondo_diferencia ?? 0))}` : x.fondo_estado === 'sobrante' ? ` con sobrante de ${formatoMXN(x.fondo_diferencia ?? 0)}` : ''}.`, c)) L.push(t(z));
  }
  // 1) LO MÁS IMPORTANTE: la venta total del día
  L.push({ texto: centrar('VENTAS NETAS', c), negrita: true }, { texto: centrar(formatoMXN(k.ventas_netas), c), negrita: true, grande: true });
  L.push(t(dos(`${k.tickets} ticket${k.tickets === 1 ? '' : 's'} de venta`, k.descuentos ? `descuentos -${formatoMXN(k.descuentos)}` : '', c)));
  // La tarjeta de regalo vendida es venta hoy; lo pagado con una tarjeta ya fue venta cuando se vendió y no se cuenta otra vez.
  if (k.tarjetas_regalo_vendidas) L.push(t(dos('Incluye tarjetas de regalo vendidas', formatoMXN(k.tarjetas_regalo_vendidas), c)));
  if (k.cobros_tarjeta_regalo) L.push(t(dos('No incluye lo pagado con tarjeta de regalo', formatoMXN(k.cobros_tarjeta_regalo), c)));
  L.push(t(doble));
  // 2) cómo se cobró (sin título): cada forma de pago sale una sola vez; lo que no hubo no se imprime
  L.push(b(dos('EFECTIVO', pesosCobrados === undefined ? 'No disponible' : formatoMXN(pesosCobrados + usdEquivalente), c)));
  L.push(b(dos('TARJETA', dato(k.cobros_tarjeta), c)));
  const tb = k.totalizacion_bancaria as { capturado: number; sistema: number; diferencia: number; coincide: boolean; intentos?: number; primera_captura?: number } | undefined;
  if (tb?.coincide) L.push(t(dos(' TERMINAL', 'coincide OK', c)));
  else if (tb) L.push(b('TOTALIZACIÓN BANCARIA'), t(dos('Total de la terminal', formatoMXN(tb.capturado), c)), t(dos('Tarjeta en el sistema', formatoMXN(tb.sistema), c)), b(dos('NO COINCIDIÓ', `${tb.diferencia > 0 ? '+' : '-'}${formatoMXN(Math.abs(tb.diferencia))}`, c)));
  if (tb && (tb.intentos ?? 0) > 1) L.push(t(dos('Intentos de captura', String(tb.intentos), c)), t(dos('Primera captura', formatoMXN(tb.primera_captura ?? tb.capturado), c)));
  if (k.cobros_tarjeta_regalo) L.push(b(dos('TARJETA DE REGALO', formatoMXN(k.cobros_tarjeta_regalo), c)));
  if (k.devoluciones_a_tarjeta) L.push(t(dos('Reembolsos a tarjeta / banco', `-${formatoMXN(k.devoluciones_a_tarjeta)}`, c)));
  if (k.ventas_a_credito_empleadas) L.push(b(dos('CRÉDITO DE EMPLEADAS (no es cobro)', formatoMXN(k.ventas_a_credito_empleadas), c)));
  if (k.mercancia_recibida_por_cambio) L.push(b(dos('SE RECIBIÓ MERCANCÍA A CAMBIO', `-${formatoMXN(k.mercancia_recibida_por_cambio)}`, c)));
  if (k.diferencias_cobradas_en_cambios) L.push(t(dos('Diferencias cobradas en cambios', formatoMXN(k.diferencias_cobradas_en_cambios), c)));
  if (k.devoluciones_con_reembolso) L.push(t(dos('Devoluciones con reembolso', `-${formatoMXN(k.devoluciones_con_reembolso)}`, c)));
  if (k.tickets_cancelados) L.push(t(dos('Ventas canceladas', String(k.tickets_cancelados), c)));
  L.push(t(doble));
  // Depósitos en garantía: NO son ventas; se muestran aparte (y solo si hubo) para que el efectivo esperado se pueda conciliar.
  const dp = k.depositos as { recibidos: number; devueltos: number; aplicados: number; fees: number; pendiente: number; pendiente_n: number } | undefined;
  if (dp && (dp.recibidos || dp.devueltos || dp.aplicados || dp.fees || dp.pendiente)) {
    L.push(b('DEPÓSITOS EN GARANTÍA (no son venta)'), t(dos('Depósitos recibidos', formatoMXN(dp.recibidos), c)), t(dos('Depósitos devueltos', formatoMXN(dp.devueltos), c)), t(dos('Aplicados a compras', formatoMXN(dp.aplicados), c)), t(dos('Fees retenidos por daños', formatoMXN(dp.fees), c)), b(dos(`Saldo pendiente (${dp.pendiente_n})`, formatoMXN(dp.pendiente), c)), t(doble));
  }
  // 3) desglose del efectivo: pesos, dólares y, si hubo dólares, el total de los dos
  const usdHubo = (k.usd?.cobros ?? 0) !== 0 || (k.efectivo_usd_esperado ?? 0) !== 0 || !!k.conteo_usd;
  const hayConteoPesos = k.conteo_alcance === 'ventas' && !!k.conteo_mxn;
  // Con gastos, retiros, devoluciones en efectivo, depósitos, entradas o ajustes, «Pesos:» lleva el total de pesos recibidos en las ventas (ya sin el cambio entregado) y debajo cada movimiento
  // que lo cambia, hasta llegar al esperado. Sin ninguno, el esperado ya es ese total y no se repite.
  const netoPesos = typeof m.cobros === 'number' ? m.cobros - (m.cambio ?? 0) : pesosCobrados;
  const haySalidas = !!(m.devoluciones || m.cancelaciones || m.retiros || m.gastos || m.depositos_recibidos || m.depositos_devueltos || m.entradas || m.ajustes);
  L.push(b('DESGLOSE DE EFECTIVO'), haySalidas && typeof netoPesos === 'number' ? b(dos('Pesos:', formatoMXN(netoPesos), c)) : b('Pesos:'));
  if (m.devoluciones) L.push(t(dos('  Devoluciones en efectivo', `-${formatoMXN(m.devoluciones)}`, c)));
  if (m.cancelaciones) L.push(t(dos('  Cancelaciones', `-${formatoMXN(m.cancelaciones)}`, c)));
  if (m.retiros) L.push(t(dos('  Retiros', `-${formatoMXN(m.retiros)}`, c)));
  if (m.gastos) L.push(t(dos('  Gastos de caja', `-${formatoMXN(m.gastos)}`, c)));
  if (m.depositos_recibidos) L.push(t(dos('  Depósitos recibidos (no son venta)', formatoMXN(m.depositos_recibidos), c)));
  if (m.depositos_devueltos) L.push(t(dos('  Depósitos devueltos', `-${formatoMXN(m.depositos_devueltos)}`, c)));
  if (m.entradas) L.push(t(dos('  Entradas extraordinarias', formatoMXN(m.entradas), c)));
  if (m.ajustes) L.push(t(dos('  Ajustes de Administración', formatoMXN(m.ajustes), c)));
  L.push(t(dos('  Esperado', dato(k.efectivo_ventas_esperado), c)));
  if (hayConteoPesos) L.push(t(dos('  Contado', formatoMXN(k.conteo_mxn.contado), c)), b(dos('  Diferencia', dif(k.diferencia_mxn), c)));
  else L.push(t('  Sin conteo de efectivo de ventas'));
  if (usdHubo) {
    L.push(b('Dólares:'), t(dos('  Esperado', formatoUSD(k.efectivo_usd_esperado ?? 0), c)));
    if (k.conteo_usd) L.push(t(dos('  Contado', formatoUSD(k.conteo_usd.contado), c)), b(dos('  Diferencia', dif(k.diferencia_usd, formatoUSD), c)));
    else L.push(t('  Sin conteo de dólares'));
    if (k.cambio_usd_confirmado) L.push(t(dos('  Cambio dado en dólares', formatoUSD(k.cambio_usd_confirmado.usd), c)));
    // Tipo de cambio con el que se valúan los dólares (el de cada operación; si cambió durante el día, una línea por tasa; sin cobros en dólares, el vigente).
    const porTasa = (Array.isArray(k.usd_por_tasa) ? k.usd_por_tasa : []) as { tasa: number; version: number; usd: number; equivalente: number }[];
    if (porTasa.length > 1) for (const x of porTasa) L.push(t(dos(`  ${formatoUSD(x.usd)} a $${formatoTasa(x.tasa)}`, formatoMXN(x.equivalente), c)));
    else if (porTasa.length === 1 || k.tipo_cambio) L.push(t(dos('  Tipo de cambio', `$${formatoTasa((porTasa[0]?.tasa ?? k.tipo_cambio!.tasa))} MXN/USD`, c)));
    // Total en pesos de los dos: los dólares al tipo de cambio con que se cobraron (el vigente si no hubo cobros en dólares).
    const usdRecibidos = k.usd_recibidos ?? 0;
    const pesosPorDolar = usdRecibidos > 0 ? usdEquivalente / usdRecibidos : (k.tipo_cambio?.tasa ?? 0) / 10000;
    const eq = (usd: number) => Math.round(usd * pesosPorDolar);
    if (typeof k.efectivo_ventas_esperado === 'number') {
      const esperado = k.efectivo_ventas_esperado + eq(k.efectivo_usd_esperado ?? 0);
      L.push(b('TOTAL EFECTIVO (pesos + dólares)'), t(dos('  Esperado', formatoMXN(esperado), c)));
      if (hayConteoPesos && k.conteo_usd) { const contado = k.conteo_mxn.contado + eq(k.conteo_usd.contado); L.push(t(dos('  Contado', formatoMXN(contado), c)), b(dos('  DIFERENCIA', dif(contado - esperado), c))); }
    }
  }
  // Fondo: una sola línea (autorizado solo si es distinto del confirmado)
  const fondoTxt = typeof k.fondo_confirmado !== 'number' ? `Fondo: sin confirmar (autorizado ${dato(k.fondo_autorizado)})`
    : `Fondo ${formatoMXN(k.fondo_confirmado)} confirmado${k.fondo_autorizado !== k.fondo_confirmado ? ` (autorizado ${dato(k.fondo_autorizado)})` : ''}${k.fondo_estado === 'completo' ? ' · completo' : ''}`;
  L.push(...envolver(fondoTxt, c).map(t));
  if (k.fondo_estado && k.fondo_estado !== 'completo') L.push(...envolver(`${k.fondo_estado === 'faltante' ? 'FALTANTE' : 'SOBRANTE'} de ${formatoMXN(Math.abs(k.fondo_diferencia))}: ${k.fondo_nota ?? ''}`, c).map(t));
  if (k.observaciones) L.push(t(regla), ...envolver(`Observaciones: ${k.observaciones}`, c).map(t));
  L.push(t(regla), t(''), t(''), t('_'.repeat(Math.min(c, 32))), t('Firma de la cajera'), t(regla));
  return L;
}
export function renderTicketCorteTexto(k: DatosCorte, cfg: NegocioCfg = NEGOCIOS[k.tienda]!, opts: { reimpresion?: number } = {}): string {
  return lineasTicketCorte(k, cfg, opts).map((l) => l.texto).join('\n') + '\n';
}
/** ESC/POS del cierre: negrita (ESC E) y doble tamaño (GS !) en los renglones que lo piden. No validado con una impresora real. */
export function renderTicketCorteEscPos(k: DatosCorte, cfg: NegocioCfg = NEGOCIOS[k.tienda]!, opts: { reimpresion?: number } = {}): Uint8Array {
  const b: number[] = [0x1b, 0x40, 0x1b, 0x74, 19];
  for (const l of lineasTicketCorte(k, cfg, opts)) {
    if (l.negrita) b.push(0x1b, 0x45, 1);
    if (l.grande) b.push(0x1b, 0x61, 1, 0x1d, 0x21, 0x11); // centrado y doble tamaño
    b.push(...aCP858(l.grande ? l.texto.trim() : l.texto), 0x0a);
    if (l.grande) b.push(0x1d, 0x21, 0x00, 0x1b, 0x61, 0);
    if (l.negrita) b.push(0x1b, 0x45, 0);
  }
  b.push(0x0a, 0x0a, 0x1d, 0x56, 66, 0);
  return Uint8Array.from(b);
}
