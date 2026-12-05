// Bvndito Cutsss · bot de Instagram (Cloud Functions de Firebase, mismo proyecto que la app).
//
//   instagram           dirección del webhook de Meta: recibe los mensajes y los deja guardados.
//                       También es la "URL de redireccionamiento" del inicio de sesión unificado: el barbero abre el
//                       link, acepta, y Meta lo trae acá con ?code=...&state=<id de la barbería>.
//   responder           espera unos segundos, conversa con Gemini y responde por Instagram
//   conectarInstagram   cuando se pega un token en la app, lo revisa y activa los avisos de mensajes
//   mantencionDiaria    cada noche: borra los chats de más de 30 días (el token no vence, no se renueva)
//
// Claves (se cargan una vez con `firebase functions:secrets:set NOMBRE`):
//   GEMINI_API_KEY   clave de Google AI Studio
//   IG_APP_SECRET    clave secreta de la app en Meta (Configuración → Básica): firma los avisos y canjea el código
//   IG_VERIFY_TOKEN  una palabra cualquiera; la misma va en Meta al configurar el webhook
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { onRequest } from 'firebase-functions/https';
import { onDocumentCreated, onDocumentWritten } from 'firebase-functions/firestore';
import { onSchedule } from 'firebase-functions/scheduler';
import { defineSecret } from 'firebase-functions/params';
import { setGlobalOptions } from 'firebase-functions/options';
import * as logger from 'firebase-functions/logger';
import { crearGemini } from './lib/gemini.js';
import { crearInstagram, firmaValida, leerEventos } from './lib/instagram.js';
import { ESPERA_MS, atenderChat, guardarEvento, tomarTurno, soltarTurno, conectarCuenta, limpiarChats, anotarFirmaMala } from './lib/bot.js';

// Misma región que la base de datos de Firestore (Santiago).
const REGION = 'southamerica-west1';
// App "Bvndito Bot" en Meta (el identificador es público, va en el link de inicio de sesión).
const META_APP_ID = '2148355209120513';
// Tiene que ser idéntica a la registrada en Meta (API setup with Unified login → URL de redireccionamiento).
const URL_VUELTA = `https://${REGION}-bvndito-cuts.cloudfunctions.net/instagram`;
setGlobalOptions({ region: REGION, maxInstances: 5, memory: '256MiB' });

initializeApp();
const db = getFirestore();
const ig = crearInstagram();
const GEMINI_API_KEY = defineSecret('GEMINI_API_KEY');
const IG_APP_SECRET = defineSecret('IG_APP_SECRET');
const IG_VERIFY_TOKEN = defineSecret('IG_VERIFY_TOKEN');
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// Página corta que ve el barbero en el celular al volver de Meta.
const escapar = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function pagina(res, ok, texto, b = '') {
  const volver = b ? `<p><a href="https://wolfeat2025.github.io/bvndito-cutsss/?b=${encodeURIComponent(b)}" style="display:inline-block;margin-top:12px;padding:14px 22px;border-radius:12px;background:#eee;color:#111;font-weight:700;text-decoration:none">Volver a la app</a></p>` : '';
  res.status(ok ? 200 : 400).type('html').send(`<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Bvndito Cutsss</title></head>
<body style="font-family:system-ui,sans-serif;background:#111;color:#eee;display:grid;place-items:center;min-height:90vh;margin:0;padding:24px;text-align:center">
<div><div style="font-size:56px">${ok ? '✅' : '⚠️'}</div><h1 style="font-size:22px">${ok ? 'Instagram conectado' : 'No se pudo conectar'}</h1>
<p style="font-size:17px;line-height:1.5;max-width:420px">${escapar(texto)}</p>${volver}</div></body></html>`);
}

// El barbero vuelve del inicio de sesión unificado: se canjea el código por el token y se conecta su cuenta.
async function volverDeMeta(req, res) {
  const q = req.query || {};
  if (q.error) { pagina(res, false, `Meta dice: ${q.error_description || q.error}. Avísale a Fabián.`); return; }
  const b = String(q.state || '');
  // La app nunca crea el documento barberias/{b}: solo sus subcolecciones (citas, clientes, config...).
  if (!/^[A-Za-z0-9]{24,64}$/.test(b) || !(await db.collection('barberias').doc(b).listCollections()).length) {
    pagina(res, false, 'El link no corresponde a ninguna barbería. Pídele a Fabián el link de nuevo.');
    return;
  }
  try {
    const secreto = String(IG_APP_SECRET.value() || '').split(',')[0].trim();
    const r = await ig.canjear(String(q.code), { appId: META_APP_ID, secreto, vuelta: URL_VUELTA });
    if (!r?.access_token) throw new Error('Meta no entregó el acceso');
    const c = await conectarCuenta({ db, ig, b, token: r.access_token });
    logger.info('Conectar Instagram (link)', { ok: c.ok, usuario: c.usuario || null });
    if (c.ok) pagina(res, true, `Listo: el bot ya atiende @${c.usuario}.`, b);
    else pagina(res, false, 'Meta aceptó, pero la cuenta no quedó conectada. En la app, Instagram automático dice qué pasó.', b);
  } catch (e) {
    logger.error('No se pudo canjear el código de Meta', e);
    pagina(res, false, `Meta no aceptó la conexión (${e.message}). Avísale a Fabián.`, b);
  }
}

export const instagram = onRequest({ secrets: [IG_APP_SECRET, IG_VERIFY_TOKEN], invoker: 'public', timeoutSeconds: 30 }, async (req, res) => {
  // Meta verifica la dirección una vez: hay que devolver el "challenge" si la palabra calza.
  if (req.method === 'GET') {
    const q = req.query || {};
    if (q.code || q.error) { await volverDeMeta(req, res); return; }
    const modo = q['hub.mode'] ?? q.hub?.mode;
    const palabra = q['hub.verify_token'] ?? q.hub?.verify_token;
    const reto = q['hub.challenge'] ?? q.hub?.challenge;
    if (modo === 'subscribe' && palabra && palabra === IG_VERIFY_TOKEN.value()) { res.status(200).type('text/plain').send(String(reto ?? '')); return; }
    res.sendStatus(403);
    return;
  }
  if (req.method !== 'POST') { res.sendStatus(405); return; }
  const secreto = IG_APP_SECRET.value();
  if (secreto && secreto !== 'pendiente') {
    if (!firmaValida(req.rawBody, req.get('x-hub-signature-256'), secreto)) {
      logger.warn('Aviso de Instagram con firma inválida');
      await anotarFirmaMala(db, req.body).catch(() => {});
      res.sendStatus(401);
      return;
    }
  } else {
    logger.warn('IG_APP_SECRET sin configurar: no se verifica la firma');
  }
  for (const e of leerEventos(req.body)) {
    try { await guardarEvento(db, e); } catch (err) { logger.error('No se pudo guardar el evento', err); }
  }
  res.sendStatus(200);
});

export const responder = onDocumentCreated({
  document: 'bot/{cuenta}/chats/{u}/entrantes/{mid}', secrets: [GEMINI_API_KEY], timeoutSeconds: 180, memory: '512MiB',
}, async (event) => {
  const { cuenta, u } = event.params;
  const ts = event.data?.get('ts') || 0;
  await esperar(ESPERA_MS);
  const chatRef = db.collection('bot').doc(cuenta).collection('chats').doc(u);
  const chat = (await chatRef.get()).data() || {};
  if ((chat.ultimoEntrante || 0) > ts) return; // llegó otro mensaje después: ese responde todo junto
  if (!(await tomarTurno(db, chatRef))) return; // ya hay una respuesta en curso: esa recoge este mensaje
  try {
    const llm = crearGemini({ clave: GEMINI_API_KEY.value() });
    for (let vuelta = 0; vuelta < 3; vuelta++) {
      if (!(await atenderChat({ db, ig, llm, cuentaId: cuenta, u, log: logger }))) break;
    }
  } catch (e) {
    logger.error('No se pudo responder', e);
  } finally {
    await soltarTurno(chatRef).catch(() => {});
  }
});

export const conectarInstagram = onDocumentWritten({ document: 'barberias/{b}/privado/instagram' }, async (event) => {
  const despues = event.data?.after;
  if (!despues?.exists) return;
  const r = await conectarCuenta({ db, ig, b: event.params.b, token: despues.get('token') });
  logger.info('Conectar Instagram', { ok: r.ok, usuario: r.usuario || null });
  await despues.ref.delete().catch(() => {});
});

// Cloud Scheduler no existe en Santiago: esta tarea corre en São Paulo (lo más cercano) y borra en la base de Santiago.
export const mantencionDiaria = onSchedule({ schedule: 'every day 04:00', timeZone: 'America/Santiago', timeoutSeconds: 300, region: 'southamerica-east1' }, async () => {
  try { logger.info('Chats viejos borrados', await limpiarChats({ db })); } catch (e) { logger.error('No se pudieron borrar los chats viejos', e); }
});
