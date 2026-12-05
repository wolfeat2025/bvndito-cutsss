// Agenda del bot: horario de atención, bloqueos y horas libres.
// Igual que la app: fechas 'AAAA-MM-DD', horas 'HH:MM', cada hora reservada dura 60 minutos,
// y una cita ocupa la silla mientras está 'pendiente', 'llego' o 'encurso'.
// Todo se calcula en la hora de Chile, aunque el servidor esté en otro país.

export const ZONA = 'America/Santiago';
export const DURACION = 60; // minutos que se reserva cada hora
export const PASO = 30; // cada cuántos minutos puede empezar una hora
export const ANTICIPACION = 60; // no se ofrecen horas que parten en menos de esto (si DIAS_MIN es 0)
// Reglas del barbero (5-dic): por Instagram se agenda con 1 día de anticipación y hasta 5 días adelante.
export const DIAS_MIN = 1; // 1 = desde mañana; 0 = también hoy
export const DIAS_MAX = 5; // hasta cuántos días adelante se agenda
export const CAMBIO_GRATIS_H = 10; // cambiar la hora es gratis hasta estas horas antes; después cuesta lo mismo que cancelar
export const TOLERANCIA_MIN = 15; // minutos de espera por atraso; después se pierde la hora
export const ACTIVAS = ['pendiente', 'llego', 'encurso'];

// Mismo horario de partida que la app (js/horario.js). Índice 0 = domingo.
export const HORARIO_BASE = ['', '11:00-20:00', '11:00-20:00', '11:00-20:00', '11:00-20:00', '11:00-20:00', '11:00-20:00'];

const p2 = (n) => String(n).padStart(2, '0');
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

// '14:30' → 870. null si no es una hora válida.
export function aMin(h) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(h ?? '').trim());
  if (!m) return null;
  const hh = +m[1], mm = +m[2];
  return hh < 24 && mm < 60 ? hh * 60 + mm : null;
}
export const aHora = (min) => `${p2(Math.floor(min / 60))}:${p2(min % 60)}`;
export const esFecha = (f) => /^\d{4}-\d{2}-\d{2}$/.test(String(f ?? '')) && !Number.isNaN(Date.parse(f + 'T00:00:00Z'));

// Fechas sin zona horaria: se calculan en UTC para no correrse un día.
export function sumarDias(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const diaSemana = (iso) => new Date(iso + 'T12:00:00Z').getUTCDay();
export function fechaLarga(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  return `${DIAS[d.getUTCDay()]} ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}`;
}

// La hora de Chile en este momento: { fecha: '2026-12-03', min: 870, hora: '14:30', ms }.
export function ahoraChile(fecha = new Date()) {
  const partes = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(fecha).map((p) => [p.type, p.value]));
  const min = (+partes.hour % 24) * 60 + +partes.minute;
  return { fecha: `${partes.year}-${partes.month}-${partes.day}`, min, hora: aHora(min), ms: fecha.getTime() };
}

// '11:00-20:00' → { a: 660, b: 1200 }. Vacío o mal escrito → null (cerrado).
export function rango(txt) {
  const [x, y] = String(txt ?? '').split('-');
  const a = aMin(x), b = aMin(y);
  return a != null && b != null && b > a ? { a, b } : null;
}

// Lo que viene de config/horario → 7 textos válidos (índice 0 = domingo). Si no hay nada, el horario de partida.
export function horarioValido(datos) {
  const dias = Array.isArray(datos?.dias) && datos.dias.length === 7 ? datos.dias : HORARIO_BASE;
  return dias.map((t) => (rango(t) ? String(t) : ''));
}

// "lunes a sábado de 11:00 a 20:00; domingo cerrado" (para el prompt del bot).
export function horarioTexto(horario) {
  const orden = [1, 2, 3, 4, 5, 6, 0];
  const grupos = [];
  for (const d of orden) {
    const t = horario[d] || '';
    const g = grupos[grupos.length - 1];
    if (g && g.t === t) g.dias.push(d); else grupos.push({ t, dias: [d] });
  }
  return grupos.map((g) => {
    const nombres = g.dias.length > 2 ? `${DIAS[g.dias[0]]} a ${DIAS[g.dias[g.dias.length - 1]]}` : g.dias.map((d) => DIAS[d]).join(' y ');
    const r = rango(g.t);
    return r ? `${nombres} de ${aHora(r.a)} a ${aHora(r.b)}` : `${nombres} cerrado`;
  }).join('; ');
}

// Intervalos ocupados por bloqueos del barbero ese día. Un bloqueo sin horas es todo el día.
export function intervalosBloqueo(bloqueos, fecha) {
  return (bloqueos || []).filter((x) => x && x.fecha === fecha).map((x) => {
    const a = aMin(x.desde), b = aMin(x.hasta);
    return x.todoElDia || a == null || b == null || b <= a ? { a: 0, b: 24 * 60, todo: true } : { a, b };
  });
}
export const diaBloqueado = (bloqueos, fecha) => intervalosBloqueo(bloqueos, fecha).some((i) => i.todo);

// ¿Cómo está ese día? { estado: 'ok'|'pasado'|'lejos'|'cerrado'|'bloqueado'|'lleno', libres: ['11:00', ...] }
// `sinCita`: id de una cita que no cuenta (la que se está cambiando de hora).
export function estadoDia({ fecha, horario, citas, bloqueos, ahora, sinCita = null }) {
  if (!esFecha(fecha)) return { estado: 'invalida', libres: [] };
  if (fecha < ahora.fecha) return { estado: 'pasado', libres: [] };
  if (fecha > sumarDias(ahora.fecha, DIAS_MAX)) return { estado: 'lejos', libres: [] };
  if (fecha < sumarDias(ahora.fecha, DIAS_MIN)) return { estado: 'pronto', libres: [] };
  const r = rango(horario[diaSemana(fecha)]);
  if (!r) return { estado: 'cerrado', libres: [] };
  const bloq = intervalosBloqueo(bloqueos, fecha);
  if (bloq.some((i) => i.todo)) return { estado: 'bloqueado', libres: [] };
  const ocupado = (citas || [])
    .filter((c) => c && c.fecha === fecha && c.id !== sinCita && ACTIVAS.includes(c.est) && aMin(c.h) != null)
    .map((c) => ({ a: aMin(c.h), b: aMin(c.h) + DURACION }))
    .concat(bloq);
  const desde = fecha === ahora.fecha ? ahora.min + ANTICIPACION : 0;
  const libres = [];
  for (let m = r.a; m + DURACION <= r.b; m += PASO) {
    if (m < desde) continue;
    if (ocupado.some((o) => m < o.b && o.a < m + DURACION)) continue;
    libres.push(aHora(m));
  }
  return { estado: libres.length ? 'ok' : 'lleno', libres };
}

// Para mostrarle al modelo: primero las horas en punto; las y media solo si no hay en punto cerca.
export function resumirLibres(libres, max = 8) {
  const enPunto = libres.filter((h) => h.endsWith(':00'));
  const lista = enPunto.length >= Math.min(3, libres.length) ? enPunto : libres;
  return lista.length > max ? lista.filter((_, i) => i % Math.ceil(lista.length / max) === 0) : lista;
}

const MOTIVOS = {
  invalida: 'fecha no válida (usa AAAA-MM-DD)',
  pasado: 'ese día ya pasó',
  lejos: `solo se agenda hasta ${DIAS_MAX} días adelante`,
  pronto: 'por Instagram se agenda con un día de anticipación, desde mañana',
  cerrado: 'la barbería no atiende ese día',
  bloqueado: 'el barbero no atiende ese día (lo bloqueó)',
  lleno: 'no quedan horas libres',
};
export const motivoDia = (estado) => MOTIVOS[estado] || '';

// Valida una hora concreta. { ok: true } o { ok: false, error }.
export function validarHora({ fecha, hora, horario, citas, bloqueos, ahora, sinCita = null }) {
  const h = aMin(hora);
  if (h == null) return { ok: false, error: 'Hora no válida: usa HH:MM.' };
  const dia = estadoDia({ fecha, horario, citas, bloqueos, ahora, sinCita });
  if (dia.estado !== 'ok' && dia.estado !== 'lleno') return { ok: false, error: `No se puede el ${esFecha(fecha) ? fechaLarga(fecha) : fecha}: ${motivoDia(dia.estado)}.` };
  if (dia.libres.includes(aHora(h))) return { ok: true };
  const otras = resumirLibres(dia.libres);
  return {
    ok: false,
    error: `Las ${aHora(h)} del ${fechaLarga(fecha)} no está libre.` + (otras.length ? ` Libres ese día: ${otras.join(', ')}.` : ' Ese día no quedan horas libres.'),
  };
}

// Lista de los próximos días para el prompt: "- jueves 4 de diciembre (mañana) = 2026-12-04".
export function proximosDias(ahora, horario, bloqueos, n = DIAS_MAX) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const f = sumarDias(ahora.fecha, i);
    const marca = i === 0 ? ' (hoy)' : i === 1 ? ' (mañana)' : '';
    const nota = !rango(horario[diaSemana(f)]) ? ' · cerrado' : diaBloqueado(bloqueos, f) ? ' · no atiende (bloqueado)' : i < DIAS_MIN ? ' · no se agenda por Instagram' : '';
    out.push(`- ${fechaLarga(f)}${marca} = ${f}${nota}`);
  }
  return out.join('\n');
}

// Minutos que faltan para una hora (negativo si ya pasó).
export function minutosHasta(ahora, fecha, h) {
  const dias = Math.round((Date.parse(fecha + 'T00:00:00Z') - Date.parse(ahora.fecha + 'T00:00:00Z')) / 864e5);
  return dias * 1440 + (aMin(h) ?? 0) - ahora.min;
}
