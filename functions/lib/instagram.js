// Instagram (API con inicio de sesión unificado de Meta): leer los webhooks, verificar la firma y mandar mensajes.
// Desde fines de 2026 las apps nuevas de Meta no tienen "inicio de sesión de Instagram": todo va por graph.facebook.com
// con un token de usuario del sistema (SUAT) que no vence. Por eso ya no hay renovación nocturna.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const VERSION_API = 'v27.0';
const API = `https://graph.facebook.com/${VERSION_API}`;

export class ErrorIG extends Error {
  constructor(mensaje, detalle) { super(mensaje); this.detalle = detalle || null; this.codigo = detalle?.code ?? null; }
}

// Meta firma cada aviso con la clave secreta de la app: "sha256=<hex>".
// `secretos` puede traer varias claves separadas por coma (la de Instagram y la de la app): sirve cualquiera.
export function firmaValida(cuerpo, cabecera, secretos) {
  const m = /^sha256=([a-f0-9]{64})$/i.exec(String(cabecera || ''));
  if (!m || !cuerpo) return false;
  const recibida = Buffer.from(m[1].toLowerCase(), 'hex');
  return String(secretos || '').split(',').map((s) => s.trim()).filter(Boolean).some((s) => {
    const esperada = createHmac('sha256', s).update(cuerpo).digest();
    return esperada.length === recibida.length && timingSafeEqual(esperada, recibida);
  });
}

// Lo que el modelo lee cuando el cliente manda algo que no es texto.
function notaAdjunto(tipos) {
  if (tipos.includes('audio')) return '[Mandó un audio. No puedes escucharlo.]';
  if (tipos.includes('image')) return '[Mandó una foto. No puedes verla.]';
  if (tipos.some((t) => ['video', 'ig_reel', 'reel', 'share', 'post', 'story'].includes(t))) return '[Compartió una publicación o video. No puedes verlo.]';
  if (tipos.some((t) => ['sticker', 'like_heart'].includes(t))) return '[Mandó un sticker o un corazón.]';
  return '[Mandó un adjunto que no puedes ver.]';
}

// El cuerpo del webhook → lista de eventos:
//   { tipo: 'mensaje', cuenta, cliente, mid, texto, ts }  lo que escribió un cliente
//   { tipo: 'eco', cuenta, cliente, mid, texto, ts }      lo que salió desde la cuenta del barbero (el bot o él en persona)
// Se ignoran lecturas, reacciones, mensajes borrados o no soportados, menciones en historias y mensajes de prueba.
export function leerEventos(body) {
  const out = [];
  for (const entry of body?.entry ?? []) {
    const cuenta = String(entry?.id ?? '');
    // Formato normal: entry[].messaging[]. Por si Meta lo manda como entry[].changes[] (field "messages"), se lee igual.
    const eventos = [...(entry?.messaging ?? []),
      ...(entry?.changes ?? []).filter((c) => c?.field === 'messages' && c?.value?.message).map((c) => c.value)];
    for (const ev of eventos) {
      const m = ev?.message;
      if (!m || m.is_deleted || m.is_unsupported || m.is_self) continue;
      const ts = Number(ev.timestamp) || Date.now();
      const mid = m.mid ? String(m.mid) : null;
      const tipos = (m.attachments ?? []).map((a) => a?.type).filter(Boolean);
      if (tipos.includes('story_mention')) continue;
      let texto = String(m.text ?? '').trim();
      if (m.is_echo) {
        if (!ev.recipient?.id) continue;
        out.push({ tipo: 'eco', cuenta, cliente: String(ev.recipient.id), mid, texto: texto || (tipos.length ? notaAdjunto(tipos) : ''), ts });
        continue;
      }
      const de = String(ev.sender?.id ?? '');
      if (!de || de === cuenta) continue;
      if (!texto && tipos.length) texto = notaAdjunto(tipos);
      else if (texto && tipos.length) texto += ' ' + notaAdjunto(tipos);
      if (!texto) continue;
      if (m.reply_to?.story) texto = `[Respondiendo a una historia del barbero] ${texto}`;
      out.push({ tipo: 'mensaje', cuenta, cliente: de, mid, texto: texto.slice(0, 2000), ts });
    }
  }
  return out;
}

// Instagram acepta hasta 1000 bytes por mensaje. Parte por párrafos y, si hace falta, por palabras.
export function partirTexto(texto, maxBytes = 900) {
  const bytes = (s) => Buffer.byteLength(s, 'utf8');
  const partes = [];
  let actual = '';
  const agregar = (trozo, sep) => {
    const candidato = actual ? actual + sep + trozo : trozo;
    if (bytes(candidato) <= maxBytes) { actual = candidato; return; }
    if (actual) partes.push(actual);
    actual = '';
    if (bytes(trozo) <= maxBytes) { actual = trozo; return; }
    for (const palabra of trozo.split(/\s+/)) agregar(palabra, ' ');
  };
  for (const parrafo of String(texto ?? '').trim().split(/\n{2,}/)) if (parrafo.trim()) agregar(parrafo.trim(), '\n\n');
  if (actual) partes.push(actual);
  return partes.filter((p) => p.trim());
}

// La respuesta del bot → mensajes de Instagram: un párrafo por mensaje (como escribe una persona), máximo 3.
export function enMensajes(texto) {
  const parrafos = String(texto ?? '').replace(/\r/g, '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  if (parrafos.length > 3) parrafos.splice(2, parrafos.length - 2, parrafos.slice(2).join('\n'));
  return parrafos.flatMap((p) => partirTexto(p));
}

async function pedir(url, opciones = {}, fetchFn = fetch) {
  const r = await fetchFn(url, { ...opciones, signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j?.error) throw new ErrorIG(j?.error?.message || `Instagram respondió ${r.status}`, j?.error);
  return j;
}

// Cliente de la API. `fetchFn` se cambia en las pruebas.
export function crearInstagram(fetchFn = fetch) {
  const conToken = (token) => ({ Authorization: `Bearer ${token}` });
  return {
    // Manda un texto a un cliente. Devuelve { message_id }.
    enviar: (token, cuenta, destino, texto) => pedir(`${API}/${cuenta}/messages`, {
      method: 'POST',
      headers: { ...conToken(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient: { id: destino }, message: { text: texto } }),
    }, fetchFn),
    // Nombre y usuario de quien escribe (solo funciona con quien le escribió a la cuenta).
    perfil: (token, igsid) => pedir(`${API}/${igsid}?fields=name,username`, { headers: conToken(token) }, fetchFn),
    // La cuenta de Instagram que el barbero compartió con la app: { user_id, username, id }.
    // Con el token de usuario del sistema, /me es el "usuario del sistema"; la cuenta está en assigned_instagram_accounts.
    async yo(token) {
      const r = await pedir(`${API}/me/assigned_instagram_accounts?fields=id,username`, { headers: conToken(token) }, fetchFn);
      const c = (r?.data ?? [])[0];
      if (!c?.id) throw new ErrorIG('El token no tiene ninguna cuenta de Instagram compartida');
      return { user_id: String(c.id), username: c.username || '', id: String(c.id) };
    },
    // Cambia el código que Meta deja en la dirección de vuelta por el token (se hace en el servidor, con la clave secreta).
    canjear: (codigo, { appId, secreto, vuelta }) => pedir(`${API}/oauth/access_token?${new URLSearchParams({
      client_id: appId, client_secret: secreto, redirect_uri: vuelta, code: codigo,
    })}`, {}, fetchFn),
    // Activa los avisos de mensajes para la cuenta. Prueba con ecos y, si Meta no los acepta, solo mensajes.
    async suscribir(token, cuenta) {
      try {
        return await pedir(`${API}/${cuenta}/subscribed_apps?subscribed_fields=messages,message_echoes`, { method: 'POST', headers: conToken(token) }, fetchFn);
      } catch (e) {
        return pedir(`${API}/${cuenta}/subscribed_apps?subscribed_fields=messages`, { method: 'POST', headers: conToken(token) }, fetchFn);
      }
    },
  };
}
