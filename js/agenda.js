// Bvndito Cutsss · reglas de la agenda (v3).
// Solo cálculos: no dibuja nada ni toca la base de datos. app.js las usa para avisar choques,
// sugerir la próxima hora, armar el recordatorio y validar los minutos escritos a mano.
import { deISO, sumarDias, fechaLarga, primerNombre } from './comun.js';

// Citas que ocupan la silla: las que ya pasaron (listo, no vino) no chocan con nada.
export const ACTIVAS = ['pendiente', 'llego', 'encurso'];

// '14:30' → 870. Devuelve null si no es una hora.
export const aMinutos = (h) => { const m = /^(\d{1,2}):(\d{2})$/.exec(h || ''); return m ? +m[1] * 60 + +m[2] : null; };

// Primera cita activa del día que queda a menos de `margen` minutos de `hora` (sin contar la cita `sinId`).
export function buscarChoque(citasDelDia, hora, margen, sinId) {
  const m = aMinutos(hora);
  if (m == null) return null;
  return citasDelDia.find((c) => {
    const x = aMinutos(c.h);
    return c.id !== sinId && ACTIVAS.includes(c.est) && x != null && Math.abs(x - m) < margen;
  }) || null;
}

// Horas ya ocupadas ese día, ordenadas: ['10:00', '11:30'].
export const horasTomadas = (citasDelDia, sinId) =>
  citasDelDia.filter((c) => c.id !== sinId && ACTIVAS.includes(c.est) && aMinutos(c.h) != null).map((c) => c.h).sort();

// Días hasta su próxima visita: el promedio entre sus visitas (21 si tiene menos de 2),
// redondeado a semanas completas para que caiga el mismo día de la semana. Entre 1 y 12 semanas.
export function diasHastaProxima(fechas, porDefecto = 21) {
  const fs = [...new Set(fechas.filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f || '')))].sort();
  let dias = porDefecto;
  if (fs.length >= 2) dias = (deISO(fs[fs.length - 1]) - deISO(fs[0])) / 864e5 / (fs.length - 1);
  return Math.min(12, Math.max(1, Math.round(dias / 7))) * 7;
}
export const fechaSugerida = (desde, fechas) => sumarDias(desde, diasHastaProxima(fechas));

// '15:37' → '15:30'. Para la próxima hora de alguien que llegó sin hora.
export function redondearCuarto(h) {
  const m = aMinutos(h);
  if (m == null) return h;
  const r = Math.min(23 * 60 + 45, Math.round(m / 15) * 15);
  return `${String(Math.floor(r / 60)).padStart(2, '0')}:${String(r % 60).padStart(2, '0')}`;
}

export function mensajeRecordatorio(nombre, fecha, hora, hoy) {
  const cuando = fecha === sumarDias(hoy, 1) ? 'mañana' : `el ${fechaLarga(fecha)}`;
  return `Hola ${primerNombre(nombre)}, te recuerdo tu hora en Bvndito Cutsss ${cuando} a las ${hora}. Si no puedes venir, avísame por aquí.`;
}

// Minutos que escribió el barbero cuando se le olvidó el reloj. Válidos entre 5 y 240; si no, null.
export function minutosManuales(v) {
  if (v === '' || v == null) return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 5 && n <= 240 ? n : null;
}
