// v5: horario de atención y horas bloqueadas (las usa el bot de Instagram para no ofrecer horas que no van).
// Solo funciones puras: no tocan Firebase ni la pantalla, así se pueden probar con node.
// El servidor del bot tiene la misma lógica en functions/lib/agenda.js.

// Índice 0 = domingo, como Date.getDay(). Texto 'HH:MM-HH:MM'; vacío = cerrado.
export const HORARIO_BASE = ['', '11:00-20:00', '11:00-20:00', '11:00-20:00', '11:00-20:00', '11:00-20:00', '11:00-20:00'];
export const NOMBRES_DIA = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
export const ORDEN_SEMANA = [1, 2, 3, 4, 5, 6, 0]; // en pantalla, de lunes a domingo

export function aMin(h) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(h ?? '').trim());
  if (!m) return null;
  const hh = +m[1], mm = +m[2];
  return hh < 24 && mm < 60 ? hh * 60 + mm : null;
}
const p2 = (n) => String(n).padStart(2, '0');
const aHora = (min) => `${p2(Math.floor(min / 60))}:${p2(min % 60)}`;

// '11:00-20:00' → { a: '11:00', b: '20:00' } o null si está cerrado o mal escrito.
export function rango(txt) {
  const [x, y] = String(txt ?? '').split('-');
  const a = aMin(x), b = aMin(y);
  return a != null && b != null && b > a ? { a: aHora(a), b: aHora(b) } : null;
}

// Lo guardado en config/horario → 7 textos válidos. Si no hay nada guardado, el de partida.
export function horarioValido(datos) {
  const dias = Array.isArray(datos && datos.dias) && datos.dias.length === 7 ? datos.dias : HORARIO_BASE;
  return dias.map((t) => (rango(t) ? `${rango(t).a}-${rango(t).b}` : ''));
}

// "Lun a sáb 11:00–20:00" para la fila de Ajustes.
export function resumenHorario(horario) {
  const corto = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  const grupos = [];
  for (const d of ORDEN_SEMANA) {
    const t = horario[d] || '';
    const g = grupos[grupos.length - 1];
    if (g && g.t === t) g.dias.push(d); else grupos.push({ t, dias: [d] });
  }
  const abiertos = grupos.filter((g) => g.t);
  if (!abiertos.length) return 'Todos los días cerrado';
  return abiertos.map((g) => {
    const r = rango(g.t), n = g.dias.length > 2 ? `${corto[g.dias[0]]} a ${corto[g.dias[g.dias.length - 1]]}` : g.dias.map((d) => corto[d]).join(' y ');
    return `${n[0].toUpperCase() + n.slice(1)} ${r.a}–${r.b}`;
  }).join(' · ');
}

// Formulario de la hoja (uno por día: { on, a, b }) → { dias } o { error: índice del día malo }.
export const formHorario = (horario) => horario.map((t) => { const r = rango(t); return { on: !!r, a: r ? r.a : '11:00', b: r ? r.b : '20:00' }; });
export function revisarFormHorario(form) {
  const dias = [];
  for (let i = 0; i < 7; i++) {
    const f = form[i] || {};
    if (!f.on) { dias.push(''); continue; }
    const a = aMin(f.a), b = aMin(f.b);
    if (a == null || b == null || b - a < 60) return { error: i };
    dias.push(`${aHora(a)}-${aHora(b)}`);
  }
  return { dias };
}

// Bloqueos: { fecha, todoElDia } o { fecha, desde, hasta }, con nota opcional.
export function revisarBloqueo(f) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.fecha || '')) return { error: 'fecha' };
  const nota = String(f.nota || '').trim().slice(0, 80);
  if (f.todo) return { bloqueo: { fecha: f.fecha, todoElDia: true, nota } };
  const a = aMin(f.desde), b = aMin(f.hasta);
  if (a == null) return { error: 'desde' };
  if (b == null || b <= a) return { error: 'hasta' };
  return { bloqueo: { fecha: f.fecha, desde: aHora(a), hasta: aHora(b), todoElDia: false, nota } };
}
export const bloqueosDe = (lista, fecha) => (lista || []).filter((x) => x.fecha === fecha)
  .sort((x, y) => (x.todoElDia ? -1 : y.todoElDia ? 1 : (x.desde || '').localeCompare(y.desde || '')));
export const todoElDia = (lista, fecha) => bloqueosDe(lista, fecha).find((x) => x.todoElDia) || null;
export const textoBloqueo = (x) => (x.todoElDia ? 'Todo el día' : `${x.desde} – ${x.hasta}`);

// ¿Alguna de estas citas queda dentro del bloqueo? (para avisar al barbero que esas horas siguen agendadas)
export function citasDentro(bloqueo, citas) {
  const a = bloqueo.todoElDia ? 0 : aMin(bloqueo.desde), b = bloqueo.todoElDia ? 24 * 60 : aMin(bloqueo.hasta);
  return (citas || []).filter((c) => c.fecha === bloqueo.fecha && ['pendiente', 'llego'].includes(c.est)
    && aMin(c.h) != null && aMin(c.h) < b && aMin(c.h) + 60 > a);
}

// Hace cuánto llegó un aviso: "recién", "hace 5 min", "hace 2 h", "ayer".
export function haceCuanto(ms, ahora = Date.now()) {
  const m = Math.max(0, Math.round((ahora - (ms || ahora)) / 60000));
  if (m < 2) return 'recién';
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  return h < 48 ? 'ayer' : `hace ${Math.round(h / 24)} días`;
}
