// Horarios y checador de entrada/salida. Código PURO sobre la bitácora:
//  · `horario.guardado`   (Administración): { tienda, semana (lunes AAAA-MM-DD), turnos: { [persona_id]: { [dia 0=dom…6=sáb]: { ini:'HH:MM', fin:'HH:MM' } } }, por }
//      Un horario por tienda y semana; lo último que se guardó manda. Una semana sin horario propio usa el de la semana anterior más reciente.
//  · `asistencia.checada` (caja):           { persona_id, nombre, tipo:'entrada'|'salida', tienda, caja, metodo:'clave'|'huella'|'manual', en? }
//      La hora la pone el sistema (`ocurrio_en`); `en` solo existe en las correcciones manuales de Administración (con `motivo` y `por`).
// Una checada que falta NUNCA se convierte sola en falta ni en descuento: solo se marca para que Administración la revise.
import type { Op } from './tipos.ts';

export const TOLERANCIA_MIN = 10;
export type TipoChecada = 'entrada' | 'salida';
export interface Turno { ini: string; fin: string }
export type TurnosSemana = Record<string, Record<string, Turno>>;
export interface Checada { persona_id: string; nombre: string; tipo: TipoChecada; tienda: string; caja: number | null; metodo: string; en: string; motivo?: string; por?: string }

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const MS_DIA = 86_400_000;
/** Hora local de Hermosillo (UTC-7 fijo) como «milisegundos locales». */
const local = (iso: string) => Date.parse(iso) - 7 * 3_600_000;
export const fechaDe = (iso: string) => new Date(local(iso)).toISOString().slice(0, 10);
const minutosDe = (iso: string) => { const d = new Date(local(iso)); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const aMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const diaSemana = (fecha: string) => new Date(`${fecha}T12:00:00Z`).getUTCDay();
export const sumarDias = (fecha: string, n: number) => new Date(Date.parse(`${fecha}T12:00:00Z`) + n * MS_DIA).toISOString().slice(0, 10);
/** Lunes de la semana a la que pertenece la fecha. */
export const semanaLunes = (fecha: string) => sumarDias(fecha, -((diaSemana(fecha) + 6) % 7));
export const fechaValida = (f: unknown): f is string => typeof f === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f) && new Date(`${f}T12:00:00Z`).toISOString().slice(0, 10) === f;

/** Limpia los turnos recibidos: solo días 0-6 con HH:MM válidos y fin posterior al inicio. Devuelve el mensaje de error si algo no sirve. */
export function normalizarTurnos(t: unknown): { ok: true; turnos: TurnosSemana } | { ok: false; mensaje: string } {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return { ok: false, mensaje: 'los turnos no son válidos' };
  const out: TurnosSemana = {};
  for (const [persona, dias] of Object.entries(t as Record<string, unknown>)) {
    if (!dias || typeof dias !== 'object') return { ok: false, mensaje: 'los turnos no son válidos' };
    const lim: Record<string, Turno> = {};
    for (const [d, v] of Object.entries(dias as Record<string, unknown>)) {
      if (v === null || v === undefined) continue; // día libre
      const x = v as Partial<Turno>;
      if (!/^[0-6]$/.test(d) || typeof x.ini !== 'string' || typeof x.fin !== 'string' || !HHMM.test(x.ini) || !HHMM.test(x.fin)) return { ok: false, mensaje: 'cada turno lleva hora de entrada y de salida válidas (HH:MM)' };
      if (aMin(x.fin) <= aMin(x.ini)) return { ok: false, mensaje: 'la salida debe ser después de la entrada' };
      lim[d] = { ini: x.ini, fin: x.fin };
    }
    if (Object.keys(lim).length) out[persona] = lim;
  }
  return { ok: true, turnos: out };
}

/** El horario que rige esa semana en esa tienda: el guardado para ella o, si no hay, el de la semana anterior más reciente. */
export function horarioVigente(ops: Op[], tienda: string, semana: string): { semana_origen: string | null; propio: boolean; turnos: TurnosSemana } {
  const porSemana = new Map<string, TurnosSemana>();
  for (const o of ops) if (o.tipo === 'horario.guardado' && o.payload.tienda === tienda && fechaValida(o.payload.semana)) porSemana.set(o.payload.semana, o.payload.turnos ?? {});
  if (porSemana.has(semana)) return { semana_origen: semana, propio: true, turnos: porSemana.get(semana)! };
  const antes = [...porSemana.keys()].filter((s) => s < semana).sort().pop();
  return antes ? { semana_origen: antes, propio: false, turnos: porSemana.get(antes)! } : { semana_origen: null, propio: false, turnos: {} };
}

/** El turno de una persona ese día (en la tienda que sea), o null si descansa. */
export function turnoDe(ops: Op[], personaId: string, fecha: string, tiendas: string[]): (Turno & { tienda: string }) | null {
  const semana = semanaLunes(fecha), dia = String(diaSemana(fecha));
  for (const t of tiendas) { const x = horarioVigente(ops, t, semana).turnos[personaId]?.[dia]; if (x) return { ...x, tienda: t }; }
  return null;
}

export function checadasDe(ops: Op[]): Checada[] {
  const out: Checada[] = [];
  for (const o of ops) {
    if (o.tipo !== 'asistencia.checada' || (o.payload.tipo !== 'entrada' && o.payload.tipo !== 'salida')) continue;
    out.push({ persona_id: String(o.payload.persona_id), nombre: String(o.payload.nombre ?? ''), tipo: o.payload.tipo, tienda: String(o.payload.tienda ?? ''), caja: o.payload.caja ?? null, metodo: String(o.payload.metodo ?? 'clave'), en: typeof o.payload.en === 'string' ? o.payload.en : o.ocurrio_en, ...(o.payload.motivo ? { motivo: String(o.payload.motivo) } : {}), ...(o.payload.por ? { por: String(o.payload.por) } : {}) });
  }
  return out.sort((a, b) => a.en.localeCompare(b.en));
}

/** Lo que toca registrar ahora: entrada si no hay checada hoy o la última fue salida; salida si la última fue entrada. */
export function siguienteChecada(ops: Op[], personaId: string, ahoraIso: string): { tipo: TipoChecada; ultima: Checada | null } {
  const hoy = fechaDe(ahoraIso);
  const mias = checadasDe(ops).filter((c) => c.persona_id === personaId && fechaDe(c.en) === hoy);
  const ultima = mias.at(-1) ?? null;
  return { tipo: !ultima || ultima.tipo === 'salida' ? 'entrada' : 'salida', ultima };
}

export type EstadoDia = 'ok' | 'retardo' | 'salida_anticipada' | 'retardo_y_salida_anticipada' | 'sin_entrada' | 'sin_salida' | 'en_turno' | 'pendiente' | 'sin_turno';
export interface FilaAsistencia {
  fecha: string; persona_id: string; nombre: string; tienda: string | null; turno: Turno | null;
  entrada: string | null; salida: string | null; retardo_min: number; salida_anticipada_min: number; minutos: number; estado: EstadoDia;
}

/**
 * Asistencia por persona y día entre dos fechas. `personas`: a quién se reporta (id y nombre). Solo sale una fila por día con turno o con checadas.
 * Sin entrada o sin salida se MARCA (`sin_entrada`, `sin_salida`) para que Administración lo revise: nunca es falta ni descuento automático.
 */
export function reporteAsistencia(ops: Op[], o: { desde: string; hasta: string; personas: { id: string; nombre: string }[]; tiendas: string[]; ahora: string; tolerancia?: number }): FilaAsistencia[] {
  const tol = o.tolerancia ?? TOLERANCIA_MIN, hoy = fechaDe(o.ahora), ahoraMin = minutosDe(o.ahora);
  const checadas = checadasDe(ops);
  const filas: FilaAsistencia[] = [];
  for (let f = o.desde; f <= o.hasta; f = sumarDias(f, 1)) {
    for (const p of o.personas) {
      const turno = turnoDe(ops, p.id, f, o.tiendas);
      const mias = checadas.filter((c) => c.persona_id === p.id && fechaDe(c.en) === f);
      if (!turno && !mias.length) continue;
      const ent = mias.find((c) => c.tipo === 'entrada') ?? null, sal = [...mias].reverse().find((c) => c.tipo === 'salida') ?? null;
      const retardo = turno && ent ? Math.max(0, minutosDe(ent.en) - aMin(turno.ini)) : 0;
      const anticipada = turno && sal ? Math.max(0, aMin(turno.fin) - minutosDe(sal.en)) : 0;
      const tarde = retardo > tol, temprano = anticipada > tol;
      const pasado = f < hoy;
      let estado: EstadoDia;
      if (!turno) estado = 'sin_turno';
      else if (!ent) estado = f > hoy || (f === hoy && ahoraMin <= aMin(turno.ini) + tol) ? 'pendiente' : 'sin_entrada';
      else if (!sal) estado = pasado || (f === hoy && ahoraMin > aMin(turno.fin) + 60) ? 'sin_salida' : 'en_turno';
      else estado = tarde && temprano ? 'retardo_y_salida_anticipada' : tarde ? 'retardo' : temprano ? 'salida_anticipada' : 'ok';
      const minutos = ent && sal ? Math.max(0, Math.round((Date.parse(sal.en) - Date.parse(ent.en)) / 60000)) : 0;
      filas.push({ fecha: f, persona_id: p.id, nombre: p.nombre, tienda: turno?.tienda ?? ent?.tienda ?? null, turno: turno ? { ini: turno.ini, fin: turno.fin } : null, entrada: ent?.en ?? null, salida: sal?.en ?? null, retardo_min: tarde ? retardo : 0, salida_anticipada_min: temprano ? anticipada : 0, minutos, estado });
    }
  }
  return filas;
}
