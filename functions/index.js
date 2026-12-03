// Bvndito Cutsss · bot de Instagram (Cloud Functions de Firebase, mismo proyecto que la app).
//
//   instagram           dirección del webhook de Meta: recibe los mensajes y los deja guardados
//   responder           espera unos segundos, conversa con Gemini y responde por Instagram
//   conectarInstagram   cuando se pega un token en la app, lo revisa y activa los avisos de mensajes
//   mantencionDiaria    cada noche: renueva el token de Instagram (dura 60 días) y borra los chats de más de 30 días
//
// Claves (se cargan una vez con `firebase functions:secrets:set NOMBRE`):
//   GEMINI_API_KEY   clave de Google AI Studio
//   IG_APP_SECRET    clave secreta de la app de Instagram en Meta (para verificar que los avisos vienen de Meta)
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
import { ESPERA_MS, atenderChat, guardarEvento, tomarTurno, soltarTurno, conectarCuenta, renovarTokens, limpiarChats, anotarFirmaMala } from './lib/bot.js';

// Misma región que la base de datos de Firestore (São Paulo).
const REGION = 'southamerica-east1';
setGlobalOptions({ region: REGION, maxInstances: 5, memory: '256MiB' });

initializeApp();
const db = getFirestore();
const ig = crearInstagram();
const GEMINI_API_KEY = defineSecret('GEMINI_API_KEY');
const IG_APP_SECRET = defineSecret('IG_APP_SECRET');
const IG_VERIFY_TOKEN = defineSecret('IG_VERIFY_TOKEN');
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

export const instagram = onRequest({ secrets: [IG_APP_SECRET, IG_VERIFY_TOKEN], invoker: 'public', timeoutSeconds: 30 }, async (req, res) => {
  // Meta verifica la dirección una vez: hay que devolver el "challenge" si la palabra calza.
  if (req.method === 'GET') {
    const q = req.query || {};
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

export const mantencionDiaria = onSchedule({ schedule: 'every day 04:00', timeZone: 'America/Santiago', timeoutSeconds: 300 }, async () => {
  try { await renovarTokens({ db, ig }); } catch (e) { logger.error('No se pudo renovar el token', e); }
  try { logger.info('Chats viejos borrados', await limpiarChats({ db })); } catch (e) { logger.error('No se pudieron borrar los chats viejos', e); }
});
