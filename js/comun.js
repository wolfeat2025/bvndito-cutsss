// Utilidades compartidas entre la app del barbero y la página del cliente.

const p2 = (n) => String(n).padStart(2, '0');

// Fechas en la hora del teléfono (Chile). Formato de guardado: 'AAAA-MM-DD' y 'HH:MM'.
export const hoyISO = (d = new Date()) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const hhmm = (d = new Date()) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;
export const deISO = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
export const sumarDias = (iso, n) => { const d = deISO(iso); d.setDate(d.getDate() + n); return hoyISO(d); };
export const lunesDe = (iso) => { const d = deISO(iso); const w = (d.getDay() + 6) % 7; d.setDate(d.getDate() - w); return hoyISO(d); };
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const MESES_L = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
export const fechaCorta = (iso) => { const d = deISO(iso); return `${d.getDate()} ${MESES[d.getMonth()]}`; };
export const fechaLarga = (iso) => { const d = deISO(iso); return `${DIAS[d.getDay()]} ${d.getDate()} de ${MESES_L[d.getMonth()]}`; };
export const diaSemana = (iso) => DIAS[deISO(iso).getDay()];

// Para comparar nombres y teléfonos escritos de distintas formas.
export const normal = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
export const tel8 = (t) => String(t || '').replace(/\D/g, '').slice(-8);
export const capitalizar = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase().replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toUpperCase());
export const primerNombre = (n) => String(n || '').trim().split(' ')[0];

export const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const pesos = (n) => '$' + Math.round(n || 0).toLocaleString('es-CL');

export function idAzar(n) {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const r = crypto.getRandomValues(new Uint32Array(n));
  return Array.from(r, (x) => abc[x % abc.length]).join('');
}

export const leerLocal = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
export const guardarLocal = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) { /* modo privado */ } };

// Achica una foto a JPEG. Recibe el archivo del celular o un data URL ya guardado.
// Devuelve un data URL (se guarda tal cual en Firestore).
export function comprimir(file, max, calidad) {
  return new Promise((ok, mal) => {
    const propio = typeof file !== 'string';
    const url = propio ? URL.createObjectURL(file) : file;
    const soltar = () => { if (propio) URL.revokeObjectURL(url); };
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      soltar();
      ok(c.toDataURL('image/jpeg', calidad));
    };
    img.onerror = () => { soltar(); mal(new Error('No se pudo leer la foto')); };
    img.src = url;
  });
}

// Identificador al azar de este celular (página del QR). Sirve para reconocer al cliente la próxima vez.
export function idCelular() {
  let d = leerLocal('bv_dev');
  if (!/^[A-Za-z0-9]{16,40}$/.test(d || '')) { d = idAzar(20); guardarLocal('bv_dev', d); }
  return d;
}

// Instagram escrito de cualquier forma (@usuario, link del perfil) → "usuario".
export const igLimpio = (s) => String(s || '').trim()
  .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/[/?#].*$/, '').replace(/^@+/, '')
  .replace(/[^A-Za-z0-9._]/g, '').slice(0, 30);

// Teléfono chileno → número para wa.me (56 9 XXXX XXXX). Vacío si no se entiende.
export function numWhatsApp(t) {
  const d = String(t || '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('569')) return d;
  if (d.length === 9 && d.startsWith('9')) return '56' + d;
  if (d.length === 8) return '569' + d;
  if (d.length >= 10) return d;
  return '';
}

// ¿Qué tan parecido es un nombre escrito por el cliente al de una ficha? 0 a 100.
//  100: igual (sin tildes ni mayúsculas) al nombre o a un alias.
//   80: todas las palabras calzan y el primer nombre es el mismo ("Matias" → "Matías Berrios").
//   60: todas las palabras calzan pero no empieza igual ("Berrios" → "Matías Berrios").
//   50: el primer nombre se parece ("Mati" → "Matías", "Matis" → "Matías").
function distancia(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
const palabras = (s) => normal(s).split(' ').filter(Boolean);
const calza = (w, v, primera) => w === v
  || ((primera ? w.length >= 3 : true) && v.startsWith(w))
  || (primera && v.length >= 3 && w.startsWith(v))
  || (w.length >= 4 && v.length >= 4 && distancia(w, v) <= 1);
export function parecido(escrito, nombres) {
  const t = palabras(escrito); if (!t.length) return 0;
  let mejor = 0;
  for (const n of nombres) {
    const u = palabras(n); if (!u.length) continue;
    if (t.join(' ') === u.join(' ')) return 100;
    const todas = t.every((w, i) => u.some((v) => calza(w, v, i === 0)));
    if (todas) mejor = Math.max(mejor, calza(t[0], u[0], true) ? 80 : 60);
    else if (calza(t[0], u[0], true)) mejor = Math.max(mejor, 50);
  }
  return mejor;
}

// Modo de prueba local: ?emu=1 usa los emuladores de Firebase en este PC.
export const EMU = new URLSearchParams(location.search).has('emu');
export const CONFIG_EMU = { apiKey: 'demo-clave', authDomain: 'demo-bvndito.firebaseapp.com', projectId: 'demo-bvndito', appId: 'demo-app' };
