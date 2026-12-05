// Mensajes de Administración a las cajas. Código PURO sobre la bitácora:
//  · `mensaje.enviado`  (Administración): { mensaje_id, texto, tiendas: ['DUO'|'LON'…], por }
//  · `mensaje.recibido` (cada caja, sola, al llegarle):  { mensaje_id, tienda, caja }
//  · `mensaje.leido`    (cada caja, cuando una cajera lo abre): { mensaje_id, tienda, caja, cajera }
// Así queda explícito qué caja lo recibió y qué cajera lo leyó, y cuándo.
import type { Op } from './tipos.ts';

/** Días que un mensaje se queda en la ventanita de la caja; el historial («Ver todos» y Administración) lo conserva. */
export const DIAS_MENSAJE = 7;
export const MAX_TEXTO_MENSAJE = 600;
/** Cuántos mensajes recientes se ven directo en la ventanita. */
export const MENSAJES_VISIBLES = 3;

export interface MensajeEnviado { mensaje_id: string; texto: string; por: string; ocurrio_en: string; tiendas: string[]; retirado: { por: string; en: string } | null }
export interface Lectura { cajera: string; en: string }
export interface DestinoMensaje { tienda: string; caja: number; recibido_en: string | null; lecturas: Lectura[] }
export interface MensajeConEstado extends MensajeEnviado { destinos: DestinoMensaje[] }

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Los mensajes enviados, del más reciente al más antiguo. */
export function mensajesEnviados(ops: Op[]): MensajeEnviado[] {
  const m = new Map<string, MensajeEnviado>();
  for (const o of ops) if (o.tipo === 'mensaje.enviado') m.set(o.payload.mensaje_id, { mensaje_id: o.payload.mensaje_id, texto: String(o.payload.texto ?? ''), por: String(o.payload.por ?? ''), ocurrio_en: o.ocurrio_en, tiendas: Array.isArray(o.payload.tiendas) ? o.payload.tiendas : [], retirado: null });
  // «Retirar»: el mensaje deja de verse en las cajas; en Administración queda marcado con quién y cuándo (el primero que lo retira).
  for (const o of ops) if (o.tipo === 'mensaje.retirado') { const x = m.get(o.payload.mensaje_id); if (x && !x.retirado) x.retirado = { por: String(o.payload.por ?? ''), en: o.ocurrio_en }; }
  return [...m.values()].sort((a, b) => b.ocurrio_en.localeCompare(a.ocurrio_en));
}

/** ¿Sigue en la ventanita de la caja? (los últimos DIAS_MENSAJE días) */
export const vigenteEnVentanita = (m: Pick<MensajeEnviado, 'ocurrio_en'>, ahora: string) => Date.parse(ahora) - Date.parse(m.ocurrio_en) <= DIAS_MENSAJE * 86_400_000;

/** Para Administración: cada mensaje con, por cada caja destinataria, cuándo lo recibió y qué cajeras lo leyeron (y cuándo). */
export function mensajesConEstado(ops: Op[], cajas: { tienda: string; caja: number }[]): MensajeConEstado[] {
  const recibidos = new Map<string, string>();
  const lecturas = new Map<string, Map<string, Lectura>>();
  for (const o of ops) {
    const p = o.payload;
    if (o.tipo === 'mensaje.recibido') {
      const k = `${p.mensaje_id}|${p.tienda}/${p.caja}`;
      if (!recibidos.has(k)) recibidos.set(k, o.ocurrio_en);
    } else if (o.tipo === 'mensaje.leido') {
      const k = `${p.mensaje_id}|${p.tienda}/${p.caja}`;
      const porCajera = lecturas.get(k) ?? lecturas.set(k, new Map()).get(k)!;
      const c = norm(String(p.cajera ?? ''));
      if (!porCajera.has(c)) porCajera.set(c, { cajera: String(p.cajera ?? ''), en: o.ocurrio_en });
    }
  }
  return mensajesEnviados(ops).map((m) => ({
    ...m,
    destinos: cajas.filter((c) => m.tiendas.includes(c.tienda)).map((c) => {
      const k = `${m.mensaje_id}|${c.tienda}/${c.caja}`;
      const l = [...(lecturas.get(k)?.values() ?? [])].sort((a, b) => a.en.localeCompare(b.en));
      return { tienda: c.tienda, caja: c.caja, recibido_en: recibidos.get(k) ?? null, lecturas: l };
    }),
  }));
}

/** Para una caja: los mensajes de su tienda y cuáles ya leyó la cajera que tiene la sesión. */
export function mensajesDeCaja(ops: Op[], tienda: string, caja: number, cajera: string, ahora: string) {
  const mios = new Set<string>();
  for (const o of ops) if (o.tipo === 'mensaje.leido' && o.payload.tienda === tienda && o.payload.caja === caja && norm(String(o.payload.cajera ?? '')) === norm(cajera)) mios.add(o.payload.mensaje_id);
  const todos = mensajesEnviados(ops).filter((m) => m.tiendas.includes(tienda) && !m.retirado).map((m) => ({ ...m, leido: mios.has(m.mensaje_id), vigente: vigenteEnVentanita(m, ahora) }));
  const visibles = todos.filter((m) => m.vigente);
  return { mensajes: todos, visibles: visibles.slice(0, MENSAJES_VISIBLES), sin_leer: visibles.filter((m) => !m.leido).length };
}
