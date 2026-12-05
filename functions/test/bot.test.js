// Conversaciones completas contra el emulador de Firestore, con una IA e Instagram de mentira.
// Correr con: node test/correr.mjs  (levanta el emulador si no está corriendo)
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { guardarEvento, atenderChat, registrarEco, conectarCuenta, olvidarCuentas, aContents, limpiarChats } from '../lib/bot.js';

const hayEmulador = !!process.env.FIRESTORE_EMULATOR_HOST;
const opciones = { skip: hayEmulador ? false : 'sin emulador (usa node test/correr.mjs)' };
let db;
before(() => { if (hayEmulador) { initializeApp({ projectId: 'demo-bvndito' }); db = getFirestore(); } });

// Jueves 3 de diciembre de 2026, 10:00 en Chile. "Mañana" = viernes 4.
const AHORA = { fecha: '2026-12-03', min: 600, hora: '10:00', ms: Date.now() };
const MANANA = '2026-12-04';
const azar = () => Math.random().toString(36).slice(2, 10);

// Una barbería nueva con el bot encendido y su cuenta de Instagram conectada.
async function barberiaNueva({ activo = true } = {}) {
  const b = 'Prueba' + azar() + 'abcdefghijklmnop';
  const cuenta = '17841' + Math.floor(Math.random() * 1e10);
  await db.doc(`barberias/${b}/config/bot`).set({ activo });
  await db.doc(`bot/${cuenta}`).set({ token: 'token-prueba', b, usuario: 'bvndito_cutsss' });
  olvidarCuentas();
  return { b, cuenta };
}
// Instagram de mentira: guarda lo que se manda.
function igFalso() {
  const enviados = [];
  return {
    enviados,
    enviar: async (token, cuenta, destino, texto) => { enviados.push({ destino, texto }); return { message_id: 'mid-' + enviados.length }; },
    perfil: async () => ({ username: 'diego.soto', name: 'Diego Soto' }),
  };
}
// IA de mentira: cada paso recibe la conversación y devuelve las "parts" del modelo.
function iaFalsa(pasos) {
  const vistos = [];
  return {
    vistos,
    quedan: () => pasos.length,
    async generar({ system, contents }) {
      vistos.push({ system, contents: JSON.parse(JSON.stringify(contents)) });
      const paso = pasos.shift();
      if (!paso) throw new Error('Se llamó a la IA más veces de lo esperado');
      return { parts: paso({ system, contents }) };
    },
  };
}
const llamar = (name, args) => [{ functionCall: { name, args } }];
const decir = (text) => [{ text }];
const ultimaRespuesta = (contents) => contents[contents.length - 1].parts.find((p) => p.functionResponse)?.functionResponse.response;
let n = 0;
const mensaje = (cuenta, cliente, texto) => ({ tipo: 'mensaje', cuenta, cliente, mid: 'm' + (++n) + azar(), texto, ts: Date.now() + n });
const atender = (db2, ig, llm, cuenta, u) => atenderChat({ db: db2, ig, llm, cuentaId: cuenta, u, ahora: AHORA, log: { error() {} } });

test('pregunta por horas, agenda y queda en la app con su ficha y un aviso', opciones, async () => {
  const { b, cuenta } = await barberiaNueva();
  await db.doc(`barberias/${b}/citas/ya`).set({ fecha: MANANA, h: '15:00', cl: 'otro', serv: 'basico', est: 'pendiente' });
  const ig = igFalso();
  const u = 'cli' + azar();

  assert.equal(await guardarEvento(db, mensaje(cuenta, u, 'hola, tienes hora mañana en la tarde?')), 'ok');
  const ia1 = iaFalsa([
    ({ system }) => { assert.match(system, /viernes 4 de diciembre \(mañana\) = 2026-12-04/); assert.match(system, /@diego\.soto/); return llamar('ver_horas_libres', { fecha: MANANA }); },
    ({ contents }) => {
      const r = ultimaRespuesta(contents);
      assert.match(r.horas, /libres 11:00/);
      assert.doesNotMatch(r.horas, /15:00/); // ocupada
      return decir('Hola! Mañana viernes tengo 16:00, 17:00 o 18:00. ¿Básico o completo?');
    },
  ]);
  assert.equal(await atender(db, ig, ia1, cuenta, u), true);
  assert.equal(ig.enviados.length, 1);
  assert.match(ig.enviados[0].texto, /16:00, 17:00 o 18:00/);
  assert.equal(await atender(db, ig, iaFalsa([]), cuenta, u), false, 'no queda nada pendiente');

  await guardarEvento(db, mensaje(cuenta, u, 'completo a las 4, soy diego soto. dale confirmo'));
  const ia2 = iaFalsa([
    ({ contents }) => {
      assert.equal(contents[0].role, 'user'); // el historial parte con el cliente
      assert.ok(contents.some((c) => c.role === 'model' && c.parts.some((p) => /16:00, 17:00/.test(p.text || ''))));
      return llamar('agendar', { fecha: MANANA, hora: '16:00', servicio: 'completo', nombre: 'diego soto', acepto_politica: true });
    },
    ({ contents }) => { assert.match(ultimaRespuesta(contents).resultado, /Reserva creada: Completo \(\$15\.000\) el viernes 4 de diciembre a las 16:00, a nombre de Diego Soto/); return decir('Listo Diego, quedaste el viernes 4 a las 16:00 ✂️'); },
  ]);
  await atender(db, ig, ia2, cuenta, u);

  const citas = (await db.collection(`barberias/${b}/citas`).where('h', '==', '16:00').get()).docs.map((d) => d.data());
  assert.equal(citas.length, 1);
  assert.equal(citas[0].origen, 'ig');
  assert.equal(citas[0].est, 'pendiente');
  assert.equal(citas[0].serv, 'completo');
  const ficha = (await db.doc(`barberias/${b}/clientes/${citas[0].cl}`).get()).data();
  assert.equal(ficha.n, 'Diego Soto');
  assert.equal(ficha.igid, u);
  assert.equal(ficha.ig, 'diego.soto');
  const avisos = (await db.collection(`barberias/${b}/avisos`).get()).docs.map((d) => d.data());
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0].tipo, 'reserva');
  assert.match(avisos[0].texto, /Diego Soto agendó por Instagram: viernes 4 de diciembre a las 16:00 · Completo/);
  const chat = (await db.doc(`bot/${cuenta}/chats/${u}`).get()).data();
  assert.equal(chat.cl, citas[0].cl);
  assert.equal(chat.historial.length, 4);

  // Otra persona intenta la misma hora: la agenda no la deja.
  const u2 = 'cli' + azar();
  await guardarEvento(db, mensaje(cuenta, u2, 'quiero mañana a las 16, básico, soy Pedro. confirmo'));
  const ia3 = iaFalsa([
    () => llamar('agendar', { fecha: MANANA, hora: '16:00', servicio: 'basico', nombre: 'Pedro Pérez', acepto_politica: true }),
    ({ contents }) => { const r = ultimaRespuesta(contents); assert.equal(r.ok, false); assert.match(r.error, /no está libre/); return decir('Uy, las 16:00 se acaba de tomar. ¿Te sirve 17:00?'); },
  ]);
  await atender(db, igFalso(), ia3, cuenta, u2);
  assert.equal((await db.collection(`barberias/${b}/citas`).where('fecha', '==', MANANA).where('h', '==', '16:00').get()).size, 1);

  // El mismo cliente vuelve: el bot ya sabe quién es y ve su hora.
  await guardarEvento(db, mensaje(cuenta, u, 'a qué hora era lo mío?'));
  const ia4 = iaFalsa([
    ({ system }) => { assert.match(system, /Cliente conocido: Diego Soto/); assert.match(system, /Ya tiene hora: viernes 4 de diciembre a las 16:00/); return decir('Tu hora es el viernes 4 a las 16:00 💈'); },
  ]);
  await atender(db, ig, ia4, cuenta, u);
});

test('cambiar y cancelar: cambia sin costo y al cancelar anota la multa', opciones, async () => {
  const { b, cuenta } = await barberiaNueva();
  const u = 'cli' + azar();
  await db.doc(`barberias/${b}/clientes/k1`).set({ n: 'Ana Rojas', igid: u, vis: 3, corte: [] });
  await db.doc(`barberias/${b}/citas/c1`).set({ fecha: MANANA, h: '12:00', cl: 'k1', serv: 'basico', est: 'pendiente' });
  await db.doc(`barberias/${b}/citas/ajena`).set({ fecha: MANANA, h: '18:00', cl: 'otra', serv: 'basico', est: 'pendiente' });
  const ig = igFalso();

  await guardarEvento(db, mensaje(cuenta, u, 'puedo cambiar mi hora para las 2?'));
  await atender(db, ig, iaFalsa([
    () => llamar('mis_horas', {}),
    ({ contents }) => { assert.match(ultimaRespuesta(contents).horas, /cita_id c1: viernes 4 de diciembre \(2026-12-04\) a las 12:00/); return llamar('cambiar_hora', { cita_id: 'c1', fecha: MANANA, hora: '14:00' }); },
    ({ contents }) => { assert.match(ultimaRespuesta(contents).resultado, /Hora cambiada: ahora es el viernes 4 de diciembre a las 14:00/); return decir('Listo, quedaste a las 14:00.'); },
  ]), cuenta, u);
  assert.equal((await db.doc(`barberias/${b}/citas/c1`).get()).get('h'), '14:00');

  // No puede tocar horas de otra persona.
  await guardarEvento(db, mensaje(cuenta, u, 'cancela la de las 18'));
  await atender(db, ig, iaFalsa([
    () => llamar('cancelar_hora', { cita_id: 'ajena', confirmo: true }),
    ({ contents }) => { assert.equal(ultimaRespuesta(contents).ok, false); return decir('No encuentro esa hora a tu nombre.'); },
  ]), cuenta, u);
  assert.equal((await db.doc(`barberias/${b}/citas/ajena`).get()).get('est'), 'pendiente');

  await guardarEvento(db, mensaje(cuenta, u, 'mejor cancela la mía, sí confirmo'));
  await atender(db, ig, iaFalsa([
    () => llamar('cancelar_hora', { cita_id: 'c1', confirmo: true }),
    ({ contents }) => { assert.match(ultimaRespuesta(contents).resultado, /cancelada\. Se anotaron \$4\.000/); return decir('Listo, cancelada.'); },
  ]), cuenta, u);
  assert.equal((await db.doc(`barberias/${b}/citas/c1`).get()).get('est'), 'quitada');
  assert.equal((await db.doc(`barberias/${b}/clientes/k1`).get()).get('debe'), 4000);
  const tipos = (await db.collection(`barberias/${b}/avisos`).get()).docs.map((d) => d.get('tipo')).sort();
  assert.deepEqual(tipos, ['cambio', 'cancelacion']);
});

test('cambiar con menos de 10 horas cuesta la multa y avisar atraso da la tolerancia', opciones, async () => {
  const { b, cuenta } = await barberiaNueva();
  const u = 'cli' + azar();
  await db.doc(`barberias/${b}/clientes/k2`).set({ n: 'Luis Mora', igid: u, vis: 1, corte: [] });
  await db.doc(`barberias/${b}/citas/hoy1`).set({ fecha: AHORA.fecha, h: '18:00', cl: 'k2', serv: 'basico', est: 'pendiente' });
  await db.doc(`barberias/${b}/citas/hoy2`).set({ fecha: AHORA.fecha, h: '10:30', cl: 'k2', serv: 'basico', est: 'pendiente' });
  const ig = igFalso();

  await guardarEvento(db, mensaje(cuenta, u, 'puedo pasar lo de las 6 a mañana a las 12?'));
  await atender(db, ig, iaFalsa([
    () => llamar('cambiar_hora', { cita_id: 'hoy1', fecha: MANANA, hora: '12:00' }),
    ({ contents }) => { const r = ultimaRespuesta(contents); assert.equal(r.ok, false); assert.match(r.error, /menos de 10 horas.*\$4\.000/); return decir('Como faltan menos de 10 horas, cambiarla tiene un valor de $4.000. ¿Te parece?'); },
  ]), cuenta, u);
  assert.equal((await db.doc(`barberias/${b}/citas/hoy1`).get()).get('fecha'), AHORA.fecha);

  await guardarEvento(db, mensaje(cuenta, u, 'ya dale'));
  await atender(db, ig, iaFalsa([
    () => llamar('cambiar_hora', { cita_id: 'hoy1', fecha: MANANA, hora: '12:00', acepto_multa: true }),
    ({ contents }) => { assert.match(ultimaRespuesta(contents).resultado, /Hora cambiada.*Se anotaron \$4\.000/); return decir('Listo.'); },
  ]), cuenta, u);
  assert.equal((await db.doc(`barberias/${b}/citas/hoy1`).get()).get('fecha'), MANANA);
  assert.equal((await db.doc(`barberias/${b}/clientes/k2`).get()).get('debe'), 4000);

  await guardarEvento(db, mensaje(cuenta, u, 'voy 10 min atrasado'));
  await atender(db, ig, iaFalsa([
    ({ system }) => { assert.match(system, /15 minutos de tolerancia/); assert.match(system, /efectivo o transferencia/); assert.match(system, /completo \$20\.000/); return llamar('avisar_atraso', { cita_id: 'hoy2', minutos: 10 }); },
    ({ contents }) => { assert.match(ultimaRespuesta(contents).resultado, /lo esperan hasta las 10:45/); return decir('Te esperamos hasta las 10:45.'); },
  ]), cuenta, u);
  const avisos = (await db.collection(`barberias/${b}/avisos`).get()).docs.map((d) => d.data());
  assert.ok(avisos.some((x) => x.tipo === 'atraso' && /hasta las 10:45/.test(x.texto)));
  assert.ok(avisos.some((x) => x.tipo === 'cambio' && /se le anotaron \$4\.000/.test(x.texto)));
});

test('si el barbero responde en persona, el bot se queda callado en ese chat', opciones, async () => {
  const { cuenta } = await barberiaNueva();
  const u = 'cli' + azar();
  const ig = igFalso();
  const chatRef = db.doc(`bot/${cuenta}/chats/${u}`);
  // Primero el bot responde: su propio eco no cuenta como el barbero.
  await guardarEvento(db, mensaje(cuenta, u, 'cuánto sale el corte?'));
  await atender(db, ig, iaFalsa([() => decir('El básico vale $10.000 y el completo $15.000.')]), cuenta, u);
  assert.equal(await registrarEco(db, chatRef, { texto: 'El básico vale $10.000 y el completo $15.000.', mid: 'x', ts: Date.now() }), 'eco-bot');
  assert.ok(!((await chatRef.get()).get('pausaHasta') > Date.now()));
  // El barbero escribe él mismo desde Instagram.
  assert.equal(await guardarEvento(db, { tipo: 'eco', cuenta, cliente: u, mid: 'y', texto: 'wena hermano, te espero', ts: Date.now() }), 'eco-barbero');
  assert.ok((await chatRef.get()).get('pausaHasta') > Date.now() + 5 * 3600e3);
  await guardarEvento(db, mensaje(cuenta, u, 'ya voy en camino'));
  const ia = iaFalsa([]); // si se llama a la IA, la prueba falla
  await atender(db, ig, ia, cuenta, u);
  assert.equal(ig.enviados.length, 1);
  const hist = (await chatRef.get()).get('historial');
  assert.deepEqual(hist.map((x) => x.r), ['u', 'b', 'b', 'u']);
  assert.equal(hist[2].barbero, true);
});

test('pasar al barbero, no responder lo personal, bot apagado y errores de la IA', opciones, async () => {
  const { b, cuenta } = await barberiaNueva();
  const ig = igFalso();
  // Color: se deriva y el chat queda en pausa 12 horas.
  const u1 = 'cli' + azar();
  await guardarEvento(db, mensaje(cuenta, u1, 'hola quiero hacerme color platinado'));
  await atender(db, ig, iaFalsa([
    () => llamar('pasar_al_barbero', { motivo: 'quiere color platinado' }),
    () => decir('Buenísimo, el color lo ve el barbero en persona: te responde él por aquí 🙌'),
  ]), cuenta, u1);
  const pausa = (await db.doc(`bot/${cuenta}/chats/${u1}`).get()).get('pausaHasta');
  assert.ok(pausa > Date.now() + 2.5 * 3600e3 && pausa < Date.now() + 3.5 * 3600e3);
  const derivado = (await db.collection(`barberias/${b}/avisos`).where('tipo', '==', 'derivado').get()).docs[0].data();
  assert.match(derivado.texto, /necesita que le respondas en Instagram: quiere color platinado/);

  // Un amigo: no se responde nada y no hay avisos nuevos.
  const u2 = 'cli' + azar();
  await guardarEvento(db, mensaje(cuenta, u2, 'jajaja viste el partido anoche'));
  const antes = ig.enviados.length;
  await atender(db, ig, iaFalsa([() => llamar('no_responder', { motivo: 'amigo' })]), cuenta, u2);
  assert.equal(ig.enviados.length, antes);

  // La IA falla: no se responde y el barbero ve un aviso.
  const u3 = 'cli' + azar();
  await guardarEvento(db, mensaje(cuenta, u3, 'hay hora el sábado?'));
  await atender(db, ig, { generar: async () => { throw new Error('Gemini 429: cuota'); } }, cuenta, u3);
  const err = (await db.collection(`barberias/${b}/avisos`).where('tipo', '==', 'error').get()).docs[0].data();
  assert.match(err.texto, /no pudo responderle \(Gemini 429: cuota\)/);
  assert.equal((await db.collection(`bot/${cuenta}/chats/${u3}/entrantes`).where('respondido', '==', false).get()).size, 0);

  // Bot apagado: los mensajes quedan guardados, pero nadie responde.
  await db.doc(`barberias/${b}/config/bot`).set({ activo: false }, { merge: true });
  const u4 = 'cli' + azar();
  await guardarEvento(db, mensaje(cuenta, u4, 'hola'));
  await atender(db, ig, iaFalsa([]), cuenta, u4);
  assert.equal((await db.doc(`bot/${cuenta}/chats/${u4}`).get()).get('historial').length, 1);
});

test('días bloqueados por el barbero no se ofrecen', opciones, async () => {
  const { b, cuenta } = await barberiaNueva();
  await db.collection(`barberias/${b}/bloqueos`).add({ fecha: MANANA, todoElDia: true, nota: 'médico' });
  const u = 'cli' + azar();
  await guardarEvento(db, mensaje(cuenta, u, 'tienes mañana?'));
  await atender(db, igFalso(), iaFalsa([
    ({ system }) => { assert.match(system, /viernes 4 de diciembre \(mañana\) = 2026-12-04 · no atiende/); return llamar('ver_horas_libres', { fecha: MANANA, dias: 2 }); },
    ({ contents }) => { const r = ultimaRespuesta(contents).horas; assert.match(r, /viernes 4 de diciembre \(2026-12-04\): el barbero no atiende/); assert.match(r, /sábado 5 de diciembre \(2026-12-05\): libres 11:00/); return decir('Mañana no atiende, pero el sábado tengo 11:00, 12:00 o 13:00.'); },
  ]), cuenta, u);
});

test('mensajes repetidos por Meta no se procesan dos veces y el historial se arma bien', opciones, async () => {
  const { cuenta } = await barberiaNueva();
  const e = mensaje(cuenta, 'cli' + azar(), 'hola');
  assert.equal(await guardarEvento(db, e), 'ok');
  assert.equal(await guardarEvento(db, e), 'repetido');
  assert.equal(await guardarEvento(db, { ...e, cuenta: '999' }), 'sin-cuenta');
  const c = aContents([{ r: 'b', t: 'mensaje viejo del barbero', ts: Date.now() }, { r: 'u', t: 'a', ts: Date.now() }, { r: 'u', t: 'b', ts: Date.now() }], ['c']);
  assert.equal(c.length, 1);
  assert.deepEqual(c[0].parts.map((p) => p.text), ['a', 'b', 'c']);
});

test('conectar la cuenta con el token pegado en la app', opciones, async () => {
  const b = 'Prueba' + azar() + 'abcdefghijklmnop';
  const igOk = { yo: async () => ({ user_id: '17841999', username: 'bvndito_cutsss', id: '555' }), suscribir: async () => ({ success: true }) };
  const r = await conectarCuenta({ db, ig: igOk, b, token: 'IGAA' + 'x'.repeat(40) });
  assert.equal(r.ok, true);
  assert.equal((await db.doc('bot/17841999').get()).get('b'), b);
  const estado = (await db.doc(`barberias/${b}/config/bot`).get()).get('ig');
  assert.equal(estado.usuario, 'bvndito_cutsss');
  assert.equal(estado.error, null);
  const igMalo = { yo: async () => { throw new Error('Invalid OAuth access token'); } };
  await conectarCuenta({ db, ig: igMalo, b, token: 'IGAA' + 'y'.repeat(40) });
  assert.match((await db.doc(`barberias/${b}/config/bot`).get()).get('ig.error'), /no aceptó el token: Invalid OAuth/);
});

test('privacidad: los mensajes de más de 30 días se borran solos', opciones, async () => {
  const { cuenta } = await barberiaNueva();
  const DIA = 864e5, viejo = Date.now() - 40 * DIA, nuevo = Date.now() - DIA;
  const chats = db.collection('bot').doc(cuenta).collection('chats');
  // Un chat con movimiento reciente, que además tiene mensajes de hace 40 días
  await chats.doc('activo').set({ ultimoEntrante: nuevo, actualizado: nuevo, historial: [{ r: 'u', t: 'hola hace tiempo', ts: viejo }, { r: 'u', t: 'hola', ts: nuevo }], enviados: [{ r: 'b', t: 'respuesta vieja', ts: viejo }] });
  await chats.doc('activo').collection('entrantes').doc('v').set({ t: 'hola hace tiempo', ts: viejo, respondido: true });
  await chats.doc('activo').collection('entrantes').doc('n').set({ t: 'hola', ts: nuevo, respondido: true });
  // Un chat sin movimiento hace 40 días
  await chats.doc('dormido').set({ ultimoEntrante: viejo, actualizado: viejo, historial: [{ r: 'u', t: 'chao', ts: viejo }], perfil: { usuario: 'x' } });
  await chats.doc('dormido').collection('entrantes').doc('v').set({ t: 'chao', ts: viejo, respondido: true });

  const r = await limpiarChats({ db });
  assert.ok(r.mensajes >= 2 && r.chats >= 1, JSON.stringify(r));
  const activo = await chats.doc('activo').get();
  assert.deepEqual(activo.get('historial').map((x) => x.t), ['hola']);
  assert.deepEqual(activo.get('enviados'), []);
  assert.deepEqual((await chats.doc('activo').collection('entrantes').get()).docs.map((d) => d.id), ['n']);
  assert.equal((await chats.doc('dormido').get()).exists, false);
  assert.equal((await chats.doc('dormido').collection('entrantes').get()).size, 0);
});
