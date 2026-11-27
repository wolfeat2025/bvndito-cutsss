// v4: precios editables y respaldo en planilla (CSV).
// Solo funciones puras: no tocan Firebase ni la pantalla, así se pueden probar con node.

/* ---------- Precios ---------- */
// Lo que el barbero puede cambiar. Si no ha guardado nada, valen estos.
export const PRECIOS_BASE = { basico: 10000, completo: 15000, diseno: 2000, cejas: 2000, multa: 4000 };
export const PRECIO_MAX = 1000000;

// Lo que escribe el barbero ("12.000", "$ 12000", "12000") → número entero, o null si no sirve.
export function leerPrecio(v) {
  const s = String(v ?? '').replace(/[$.\s]/g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Math.round(Number(s));
  return n >= 0 && n <= PRECIO_MAX ? n : null;
}

// Mezcla lo guardado en Firebase con los precios base: un valor raro o faltante deja el precio base.
export function preciosValidos(datos) {
  const out = { ...PRECIOS_BASE };
  if (datos && typeof datos === 'object') {
    for (const k of Object.keys(PRECIOS_BASE)) {
      const n = typeof datos[k] === 'number' ? leerPrecio(datos[k]) : null;
      if (n != null) out[k] = n;
    }
  }
  return out;
}

// Revisa el formulario completo. Devuelve { precios } o { error: 'clave' } con el primer campo malo.
export function revisarFormPrecios(form) {
  const precios = {};
  for (const k of Object.keys(PRECIOS_BASE)) {
    const n = leerPrecio(form[k]);
    if (n == null) return { error: k };
    precios[k] = n;
  }
  if (!precios.basico || !precios.completo) return { error: precios.basico ? 'completo' : 'basico' };
  return { precios };
}

/* ---------- Planilla (CSV) ---------- */
// Excel en Chile separa con punto y coma; el BOM hace que lea bien los tildes.
const SEP = ';';

// Una celda: entre comillas si hace falta, y sin fórmulas (alguien podría escribir "=..." como nombre en el QR).
export function celda(v) {
  if (v == null) return '';
  let s = String(v);
  if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s) && !/^\+?[\d\s]+$/.test(s)) s = "'" + s;
  return /[";\r\n]/.test(s) || s !== s.trim() ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function hacerCSV(cabecera, filas) {
  return '﻿' + [cabecera, ...filas].map((f) => f.map(celda).join(SEP)).join('\r\n') + '\r\n';
}

const NOMBRE_SERV = { basico: 'Básico', completo: 'Completo' };
const NOMBRE_EXTRA = { diseno: 'Diseño', cejas: 'Cejas' };
const NOMBRE_PAGO = { efectivo: 'Efectivo', transferencia: 'Transferencia', tarjeta: 'Tarjeta' };

// Cortes cobrados: uno por fila, del más antiguo al más nuevo.
export function csvCortes(visitas, clientes) {
  const filas = [...visitas]
    .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)))
    .map((v) => {
      const c = clientes[v.cl] || {};
      return [v.fecha, v.n || c.n || '', c.tel || '', NOMBRE_SERV[v.serv] || v.serv || '',
        (Array.isArray(v.extras) ? v.extras : []).map((x) => NOMBRE_EXTRA[x] || x).join(', '),
        NOMBRE_PAGO[v.pago] || v.pago || '', Number(v.total) || 0, Number(v.min) || '', v.minManual ? 'sí' : ''];
    });
  return hacerCSV(['Fecha', 'Cliente', 'Teléfono', 'Servicio', 'Extras', 'Pago', 'Total', 'Minutos', 'Minutos a mano'], filas);
}

// Fichas de clientes, ordenadas por nombre (las borradas no están; las ocultas sí, marcadas).
export function csvClientes(clientes) {
  const filas = Object.values(clientes)
    .filter((c) => c && c.n)
    .sort((a, b) => a.n.localeCompare(b.n, 'es'))
    .map((c) => [c.n, c.tel || '', c.ig || '', c.email || '', c.cumple || '', c.vis || 0, c.ult || '',
      c.debe || 0, (Array.isArray(c.corte) ? c.corte : []).filter((x) => x && (x.k || x.v)).map((x) => [x.k, x.v].filter(Boolean).join(': ')).join(' · '),
      c.notas || '', c.refe || '', c.fav ? 'sí' : '', c.oculto ? 'sí' : '']);
  return hacerCSV(['Nombre', 'Teléfono', 'Instagram', 'Email', 'Cumpleaños', 'Cortes', 'Última visita', 'Debe', 'Su corte', 'Notas', 'Lo recomendó', 'Favorito', 'Oculto'], filas);
}
