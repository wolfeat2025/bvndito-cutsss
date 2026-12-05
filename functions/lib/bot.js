// El bot de Instagram por dentro: guarda lo que llega, conversa con la IA y escribe en la agenda de la app.
//
// Firestore (solo lo lee y escribe el servidor; la app no tiene acceso):
//   bot/{cuenta}                          token de Instagram, barbería (b) y usuario de la cuenta conectada
//   bot/{cuenta}/chats/{cliente}          historial corto, pausa, perfil y ficha enlazada de cada persona que escribe
//   bot/{cuenta}/chats/{cliente}/entrantes/{id}   cada mensaje recibido (respondido: true/false)
// Lo que ve el barbero en su app:
//   barberias/{b}/citas, clientes, avisos y config/bot (encendido, estado de la conexión).
import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import {
  ahoraChile, aMin, aHora, esFecha, sumarDias, fechaLarga, estadoDia, resumirLibres, motivoDia, validarHora,
  horarioValido, DIAS_MAX, CAMBIO_GRATIS_H, TOLERANCIA_MIN, minutosHasta,
} from './agenda.js';
import { armarPrompt, HERRAMIENTAS, preciosValidos, pesos, SERVICIOS, NEGOCIO } from './prompt.js';
import { leerTurno } from './gemini.js';
import { enMensajes } from './instagram.js';

export const ESPERA_MS = 6000; // se espera un poco por si la persona manda varios mensajes seguidos
const HORA = 3600e3;
export const PAUSA_BARBERO = 6 * HORA; // si el barbero responde en persona, el bot no se mete en ese chat
export const PAUSA_DERIVADO = 3 * HORA; // después de pasarle el chat al barbero (si él responde, rige PAUSA_BARBERO)
const HISTORIAL = 24; // mensajes que se guardan por chat
const HISTORIAL_MS = 7 * 24 * HORA; // lo más viejo no se le muestra a la IA
const TURNO_MS = 150e3; // un turno de respuesta trabado se libera después de esto

export const normal = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
export const capitalizar = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase().replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toUpperCase()).slice(0, 60);
const idDe = (mid) => createHash('sha1').update(String(mid)).digest('hex');
const igLimpio = (s) => String(s || '').trim().replace(/^@+/, '').toLowerCase();

/* ---------- Datos de la barbería ---------- */
export function barberia(db, b) {
  const col = (c) => db.collection('barberias').doc(b).collection(c);
  const lista = (s) => s.docs.map((d) => ({ id: d.id, ...d.data() }));
  return {
    b, col,
    async config() {
      const [pr, ho, bo] = await Promise.all(['precios', 'horario', 'bot'].map((id) => col('config').doc(id).get()));
      return { precios: preciosValidos(pr.data()), horario: horarioValido(ho.data()), bot: bo.data() || {} };
    },
    citasEntre: async (desde, hasta) => lista(await col('citas').where('fecha', '>=', desde).where('fecha', '<=', hasta).get()),
    bloqueosEntre: async (desde, hasta) => lista(await col('bloqueos').where('fecha', '>=', desde).where('fecha', '<=', hasta).get()),
    async cliente(id) {
      if (!id) return null;
      const s = await col('clientes').doc(id).get();
      return s.exists ? { id: s.id, ...s.data() } : null;
    },
    // La ficha de quien escribe: por su id de Instagram o por su usuario guardado en la ficha.
    async clientePorIg(igsid, usuario) {
      let s = await col('clientes').where('igid', '==', igsid).limit(1).get();
      if (!s.empty) return { id: s.docs[0].id, ...s.docs[0].data() };
      if (!usuario) return null;
      s = await col('clientes').select('ig').get();
      const d = s.docs.find((x) => igLimpio(x.get('ig')) === igLimpio(usuario));
      return d ? this.cliente(d.id) : null;
    },
    // Una ficha con ese nombre exacto (y sin Instagram de otra persona), solo si hay una sola.
    async clientePorNombre(nombre, igsid) {
      const s = await col('clientes').select('n', 'alias', 'igid').get();
      const n = normal(nombre);
      const iguales = s.docs.filter((d) => (normal(d.get('n')) === n || (d.get('alias') || []).includes(n)) && (!d.get('igid') || d.get('igid') === igsid));
      return iguales.length === 1 ? this.cliente(iguales[0].id) : null;
    },
    async proximasDe(ids, ahora) {
      const out = [];
      for (const id of [...new Set(ids.filter(Boolean))]) {
        const s = await col('citas').where('cl', '==', id).get();
        out.push(...lista(s));
      }
      return out.filter((c) => c.est === 'pendiente' && (c.fecha > ahora.fecha || (c.fecha === ahora.fecha && (aMin(c.h) ?? 0) >= ahora.min - 30)))
        .sort((a, c) => (a.fecha + a.h).localeCompare(c.fecha + c.h));
    },
  };
}

/* ---------- Herramientas que usa la IA ---------- */
// ctx: { db, B, cfg, ahora, u (id de Instagram), perfil, chat, cliente } — las herramientas lo van actualizando.
export function crearHerramientas(ctx) {
  const { db, B } = ctx;
  const error = (texto) => ({ ok: false, error: texto });
  const aviso = (tx, datos) => tx.set(B.col('avisos').doc(), { ...datos, ig: ctx.perfil?.usuario || '', creado: Date.now() });
  const misCitasIds = () => [ctx.cliente?.id, ...(ctx.chat.otros || [])];
  // ¿La cita es de quien escribe (o de alguien que agendó desde este chat)?
  const esMia = (c) => c && (c.cl === ctx.cliente?.id || (ctx.chat.citas || []).includes(c.id) || (ctx.chat.otros || []).includes(c.cl));

  async function citaPropia(id) {
    const s = await B.col('citas').doc(String(id || '').trim() || '-').get();
    const c = s.exists ? { id: s.id, ...s.data() } : null;
    if (!esMia(c)) return { error: 'No encontré esa hora entre las horas de este cliente. Usa mis_horas para ver el cita_id correcto.' };
    if (c.est !== 'pendiente') return { error: 'Esa hora ya no está pendiente (ya pasó, se canceló o está en curso).' };
    if (c.fecha < ctx.ahora.fecha || (c.fecha === ctx.ahora.fecha && (aMin(c.h) ?? 0) < ctx.ahora.min)) return { error: 'Esa hora ya pasó.' };
    return { c };
  }

  const H = {
    async ver_horas_libres({ fecha, dias }) {
      fecha = String(fecha || '').trim();
      if (!esFecha(fecha)) return error('Fecha no válida: usa AAAA-MM-DD.');
      const n = Math.max(1, Math.min(7, Math.round(Number(dias) || 1)));
      const hasta = sumarDias(fecha, n - 1);
      const [citas, bloqueos] = await Promise.all([B.citasEntre(fecha, hasta), B.bloqueosEntre(fecha, hasta)]);
      const lineas = [];
      for (let i = 0; i < n; i++) {
        const f = sumarDias(fecha, i);
        const d = estadoDia({ fecha: f, horario: ctx.cfg.horario, citas, bloqueos, ahora: ctx.ahora });
        lineas.push(`${fechaLarga(f)} (${f}): ${d.estado === 'ok' ? 'libres ' + resumirLibres(d.libres).join(', ') : motivoDia(d.estado)}`);
      }
      return { ok: true, horas: lineas.join('\n') };
    },

    async agendar({ fecha, hora, servicio, nombre, nota, acepto_politica }) {
      if (acepto_politica !== true) return error('No se reservó: primero confirma día, hora, servicio y precio con el cliente, recuérdale la política de cancelación y espera un sí claro.');
      const serv = servicio === 'completo' || servicio === 'basico' ? servicio : null;
      if (!serv) return error('Servicio no válido: usa basico o completo.');
      const n = capitalizar(nombre);
      if (n.length < 2) return error('Falta el nombre de quien se corta el pelo.');
      fecha = String(fecha || '').trim();
      const m = aMin(hora);
      if (!esFecha(fecha) || m == null) return error('Fecha u hora no válida (AAAA-MM-DD y HH:MM).');
      const h = aHora(m);

      // ¿Para quién? El de este chat, o otra persona (si da otro nombre, por ejemplo su hijo).
      let cl = ctx.cliente;
      const paraOtro = !!cl && normal(cl.n) !== normal(n) && !(cl.alias || []).includes(normal(n)) && normal(cl.n).split(' ')[0] !== normal(n).split(' ')[0];
      if (paraOtro) cl = await B.clientePorNombre(n, null);
      else if (!cl) cl = await B.clientePorNombre(n, ctx.u);
      const deEsteChat = !paraOtro;
      const clRef = cl ? B.col('clientes').doc(cl.id) : B.col('clientes').doc();
      const citaRef = B.col('citas').doc();
      const notaLimpia = String(nota || '').trim().slice(0, 200);

      const r = await db.runTransaction(async (tx) => {
        const [cs, bs] = await Promise.all([
          tx.get(B.col('citas').where('fecha', '==', fecha)),
          tx.get(B.col('bloqueos').where('fecha', '==', fecha)),
        ]);
        const citas = cs.docs.map((d) => ({ id: d.id, ...d.data() }));
        const igual = cl && citas.find((c) => c.cl === cl.id && c.h === h && c.est === 'pendiente');
        if (igual) return { ya: true, id: igual.id };
        const v = validarHora({ fecha, hora: h, horario: ctx.cfg.horario, citas, bloqueos: bs.docs.map((d) => d.data()), ahora: ctx.ahora });
        if (!v.ok) return { error: v.error };
        if (!cl) {
          tx.set(clRef, {
            n, tel: '', corte: [], vis: 0, creado: Date.now(), origen: 'ig',
            ...(deEsteChat ? { igid: ctx.u, ig: ctx.perfil?.usuario || '' } : {}),
          });
        } else {
          const extra = {};
          if (deEsteChat && !cl.igid) extra.igid = ctx.u;
          if (deEsteChat && !cl.ig && ctx.perfil?.usuario) extra.ig = ctx.perfil.usuario;
          if (cl.oculto) extra.oculto = false;
          if (Object.keys(extra).length) tx.set(clRef, extra, { merge: true });
        }
        tx.set(citaRef, {
          fecha, h, cl: clRef.id, serv, est: 'pendiente', creado: Date.now(), origen: 'ig', politica: Date.now(),
          ...(notaLimpia ? { nota: notaLimpia } : {}),
        });
        aviso(tx, { tipo: 'reserva', texto: `${n} agendó por Instagram: ${fechaLarga(fecha)} a las ${h} · ${SERVICIOS[serv]}`, cita: citaRef.id, cl: clRef.id, fecha, h });
        return { ok: true };
      });
      if (r.error) return error(`No se reservó. ${r.error}`);
      const fichaId = cl ? cl.id : clRef.id;
      ctx.chat.citas = [...new Set([...(ctx.chat.citas || []), r.id || citaRef.id])].slice(-10);
      if (deEsteChat) { if (!ctx.cliente) ctx.cliente = await B.cliente(fichaId); }
      else ctx.chat.otros = [...new Set([...(ctx.chat.otros || []), fichaId])].slice(-5);
      const debe = (deEsteChat ? ctx.cliente?.debe : cl?.debe) || 0;
      const texto = `${SERVICIOS[serv]} (${pesos(ctx.cfg.precios[serv])}) el ${fechaLarga(fecha)} a las ${h}, a nombre de ${n}.`;
      return {
        ok: true,
        resultado: (r.ya ? 'Esa hora ya estaba agendada: ' : 'Reserva creada: ') + texto + (debe > 0 ? ` Tiene ${pesos(debe)} pendientes que se suman a ese corte.` : ''),
        confirmacion: `Listo, quedaste agendado: ${texto} Te esperamos en ${NEGOCIO.direccion} ✂️`,
      };
    },

    async mis_horas() {
      const lista = await B.proximasDe(misCitasIds(), ctx.ahora);
      const extra = [];
      for (const id of ctx.chat.citas || []) {
        if (lista.some((c) => c.id === id)) continue;
        const s = await B.col('citas').doc(id).get();
        if (s.exists && s.get('est') === 'pendiente' && s.get('fecha') >= ctx.ahora.fecha) extra.push({ id: s.id, ...s.data() });
      }
      const todas = [...lista, ...extra].sort((a, c) => (a.fecha + a.h).localeCompare(c.fecha + c.h));
      if (!todas.length) return { ok: true, horas: 'No tiene horas agendadas desde hoy en adelante.' };
      const nombres = {};
      for (const c of todas) if (!nombres[c.cl]) nombres[c.cl] = (await B.cliente(c.cl))?.n || '';
      return {
        ok: true,
        horas: todas.map((c) => `cita_id ${c.id}: ${fechaLarga(c.fecha)} (${c.fecha}) a las ${c.h} · ${SERVICIOS[c.serv] || 'Corte'} · a nombre de ${nombres[c.cl]}`).join('\n'),
      };
    },

    async cambiar_hora({ cita_id, fecha, hora, servicio, acepto_multa }) {
      const { c, error: e } = await citaPropia(cita_id);
      if (e) return error(e);
      // Gratis hasta CAMBIO_GRATIS_H horas antes; con menos, cuesta lo mismo que cancelar.
      const multa = ctx.cfg.bot.multaCancelar !== false && minutosHasta(ctx.ahora, c.fecha, c.h) < CAMBIO_GRATIS_H * 60 ? ctx.cfg.precios.multa : 0;
      if (multa && acepto_multa !== true) return error(`No se cambió: faltan menos de ${CAMBIO_GRATIS_H} horas para su hora (${fechaLarga(c.fecha)} a las ${c.h}), así que cambiarla ahora tiene un valor de ${pesos(multa)}, igual que cancelar. Explícaselo y, si acepta, vuelve a llamar con acepto_multa=true.`);
      fecha = String(fecha || '').trim();
      const m = aMin(hora);
      if (!esFecha(fecha) || m == null) return error('Fecha u hora no válida (AAAA-MM-DD y HH:MM).');
      const h = aHora(m);
      const serv = servicio === 'completo' || servicio === 'basico' ? servicio : c.serv;
      const ref = B.col('citas').doc(c.id);
      const quien = (await B.cliente(c.cl))?.n || 'Un cliente';
      const r = await db.runTransaction(async (tx) => {
        const [cs, bs, actual] = await Promise.all([
          tx.get(B.col('citas').where('fecha', '==', fecha)), tx.get(B.col('bloqueos').where('fecha', '==', fecha)), tx.get(ref),
        ]);
        if (!actual.exists || actual.get('est') !== 'pendiente') return { error: 'Esa hora ya no está pendiente.' };
        const v = validarHora({ fecha, hora: h, horario: ctx.cfg.horario, citas: cs.docs.map((d) => ({ id: d.id, ...d.data() })), bloqueos: bs.docs.map((d) => d.data()), ahora: ctx.ahora, sinCita: c.id });
        if (!v.ok) return { error: v.error };
        tx.set(ref, { fecha, h, serv, recordado: null, cambiadaPor: 'ig', cambiada: Date.now() }, { merge: true });
        if (multa) tx.set(B.col('clientes').doc(c.cl), { debe: FieldValue.increment(multa) }, { merge: true });
        aviso(tx, { tipo: 'cambio', texto: `${quien} cambió su hora por Instagram: de ${fechaLarga(c.fecha)} ${c.h} a ${fechaLarga(fecha)} ${h}` + (multa ? ` · con menos de ${CAMBIO_GRATIS_H} h de aviso, se le anotaron ${pesos(multa)}` : ''), cita: c.id, cl: c.cl, fecha, h });
        return { ok: true };
      });
      if (r.error) return error(`No se cambió. ${r.error}`);
      const transf = String(ctx.cfg.bot.transferencia || '').trim();
      return { ok: true, resultado: `Hora cambiada: ahora es el ${fechaLarga(fecha)} a las ${h} (${SERVICIOS[serv]}, ${pesos(ctx.cfg.precios[serv])}).` + (multa
        ? ` Se anotaron ${pesos(multa)} por cambiar con menos de ${CAMBIO_GRATIS_H} horas: puede transferirlos${transf ? ` (datos: ${transf})` : ' (el barbero le manda los datos)'} o se suman a ese corte.`
        : ' Sin costo.') };
    },

    async cancelar_hora({ cita_id, confirmo }) {
      if (confirmo !== true) return error('No se canceló: primero recuérdale la política y espera que confirme.');
      const { c, error: e } = await citaPropia(cita_id);
      if (e) return error(e);
      const multa = ctx.cfg.bot.multaCancelar !== false ? ctx.cfg.precios.multa : 0;
      const ficha = await B.cliente(c.cl);
      await db.runTransaction(async (tx) => {
        tx.set(B.col('citas').doc(c.id), { est: 'quitada', canceladaPor: 'ig', cancelada: Date.now() }, { merge: true });
        if (multa) tx.set(B.col('clientes').doc(c.cl), { debe: FieldValue.increment(multa) }, { merge: true });
        aviso(tx, { tipo: 'cancelacion', texto: `${ficha?.n || 'Un cliente'} canceló por Instagram su hora del ${fechaLarga(c.fecha)} a las ${c.h}` + (multa ? ` · se le anotaron ${pesos(multa)}` : ''), cita: c.id, cl: c.cl, fecha: c.fecha, h: c.h });
      });
      const transf = String(ctx.cfg.bot.transferencia || '').trim();
      return {
        ok: true,
        resultado: `Hora del ${fechaLarga(c.fecha)} a las ${c.h} cancelada.` + (multa
          ? ` Se anotaron ${pesos(multa)} por la cancelación: puede transferirlos${transf ? ` (datos: ${transf})` : ' (el barbero le manda los datos)'} o se suman a su próximo corte.`
          : ' Sin costo.'),
      };
    },

    async avisar_atraso({ cita_id, minutos }) {
      const s = await B.col('citas').doc(String(cita_id || '').trim() || '-').get();
      const c = s.exists ? { id: s.id, ...s.data() } : null;
      if (!esMia(c)) return error('No encontré esa hora entre las horas de este cliente. Usa mis_horas para ver el cita_id correcto.');
      if (c.fecha !== ctx.ahora.fecha || !['pendiente', 'llego'].includes(c.est)) return error('Esa hora no es de hoy o ya no está pendiente.');
      const limite = aHora((aMin(c.h) ?? 0) + TOLERANCIA_MIN);
      const min = Math.max(0, Math.round(Number(minutos) || 0));
      const quien = (await B.cliente(c.cl))?.n || 'Un cliente';
      await B.col('avisos').add({ tipo: 'atraso', texto: `${quien} avisa que llega atrasado${min ? ` (unos ${min} min)` : ''} a su hora de las ${c.h}. Tolerancia hasta las ${limite}.`, ig: ctx.perfil?.usuario || '', cita: c.id, cl: c.cl, fecha: c.fecha, h: c.h, creado: Date.now() });
      const multa = ctx.cfg.precios.multa;
      return { ok: true, resultado: `Barbero avisado. Su hora es a las ${c.h} y lo esperan hasta las ${limite} (${TOLERANCIA_MIN} minutos de tolerancia). Si llega después, pierde la hora y se suman ${pesos(multa)} a su próximo corte.` };
    },

    async pasar_al_barbero({ motivo }) {
      const m = String(motivo || '').trim().slice(0, 300) || 'quiere hablar contigo';
      const quien = ctx.cliente?.n || ctx.perfil?.nombre || (ctx.perfil?.usuario ? '@' + ctx.perfil.usuario : 'Alguien');
      await B.col('avisos').add({ tipo: 'derivado', texto: `${quien} necesita que le respondas en Instagram: ${m}`, ig: ctx.perfil?.usuario || '', cl: ctx.cliente?.id || null, creado: Date.now() });
      ctx.derivado = true;
      return { ok: true, resultado: 'El barbero fue avisado y le va a responder personalmente. Despídete en una frase y no sigas la conversación.' };
    },

    async no_responder() {
      ctx.silencio = true;
      return { ok: true };
    },
  };

  return {
    async ejecutar(nombre, args) {
      const f = H[nombre];
      if (!f) return error(`No existe la herramienta ${nombre}.`);
      try { return await f(args || {}); } catch (e) { return error(`Falló ${nombre}: ${e.message}`); }
    },
  };
}

/* ---------- Conversación con la IA ---------- */
// Corre la IA con las herramientas hasta que responde con texto (máximo 6 vueltas).
export async function conversar({ llm, system, contents, ejecutar, maxPasos = 6 }) {
  const acciones = [];
  const textos = [];
  for (let paso = 0; paso < maxPasos; paso++) {
    const { parts } = await llm.generar({ system, contents, tools: HERRAMIENTAS });
    contents.push({ role: 'model', parts });
    const { texto, llamadas } = leerTurno(parts);
    if (texto) textos.push(texto);
    if (!llamadas.length) return { texto: texto || textos[textos.length - 1] || '', acciones };
    const respuestas = [];
    for (const ll of llamadas) {
      const r = await ejecutar(ll.name, ll.args || {});
      acciones.push({ nombre: ll.name, args: ll.args || {}, r });
      respuestas.push({ functionResponse: { name: ll.name, ...(ll.id ? { id: ll.id } : {}), response: r } });
    }
    if (llamadas.every((l) => l.name === 'no_responder')) return { texto: '', acciones, silencio: true };
    contents.push({ role: 'user', parts: respuestas });
  }
  return { texto: textos[textos.length - 1] || '', acciones, error: textos.length ? null : 'La IA no terminó de responder.' };
}

// Historial guardado → turnos para la IA. Lo de la barbería (bot o barbero en persona) va como "model".
export function aContents(historial, nuevos, ahoraMs = Date.now()) {
  const turnos = [];
  const recientes = (historial || []).filter((x) => x && x.t && ahoraMs - (x.ts || 0) < HISTORIAL_MS);
  while (recientes.length && recientes[0].r !== 'u') recientes.shift(); // la IA tiene que partir con un mensaje del cliente
  for (const x of recientes) {
    const role = x.r === 'u' ? 'user' : 'model';
    const ultimo = turnos[turnos.length - 1];
    if (ultimo && ultimo.role === role) ultimo.parts.push({ text: x.t }); else turnos.push({ role, parts: [{ text: x.t }] });
  }
  const parts = nuevos.map((t) => ({ text: t }));
  const ultimo = turnos[turnos.length - 1];
  if (ultimo && ultimo.role === 'user') ultimo.parts.push(...parts); else turnos.push({ role: 'user', parts });
  return turnos;
}

/* ---------- Guardar lo que llega del webhook ---------- */
const cacheCuentas = new Map();
export async function buscarCuenta(db, id) {
  const c = cacheCuentas.get(id);
  if (c && Date.now() - c.t < 60e3) return c.v;
  const s = await db.collection('bot').doc(String(id)).get();
  let v = s.exists ? { id: s.id, ...s.data() } : null;
  if (!v) {
    const q = await db.collection('bot').where('appId', '==', String(id)).limit(1).get();
    if (!q.empty) v = { id: q.docs[0].id, ...q.docs[0].data() };
  }
  cacheCuentas.set(id, { v, t: Date.now() });
  return v;
}
export const olvidarCuentas = () => cacheCuentas.clear();

// Un mensaje de un cliente queda como "entrante" (el que dispara la respuesta).
// Un eco es algo que salió desde la cuenta: si no lo mandó el bot, lo escribió el barbero en persona.
export async function guardarEvento(db, e) {
  const cuenta = await buscarCuenta(db, e.cuenta);
  if (!cuenta) return 'sin-cuenta';
  const chatRef = db.collection('bot').doc(cuenta.id).collection('chats').doc(e.cliente);
  if (e.tipo === 'eco') return registrarEco(db, chatRef, e);
  try {
    await chatRef.collection('entrantes').doc(idDe(e.mid || `${e.cliente}-${e.ts}`)).create({ t: e.texto, ts: e.ts, respondido: false });
  } catch (err) {
    if (err.code === 6 || /already exists/i.test(err.message)) return 'repetido'; // Meta reintenta: no se procesa dos veces
    throw err;
  }
  await db.runTransaction(async (tx) => {
    const s = await tx.get(chatRef);
    if (e.ts > (s.get('ultimoEntrante') || 0)) tx.set(chatRef, { ultimoEntrante: e.ts }, { merge: true });
  });
  return 'ok';
}

export async function registrarEco(db, chatRef, e) {
  return db.runTransaction(async (tx) => {
    const s = await tx.get(chatRef);
    const c = s.data() || {};
    const nuestro = (c.enviados || []).some((x) => (e.mid && x.mid === e.mid) || (normal(x.t) === normal(e.texto) && Math.abs(e.ts - (x.ts || 0)) < 10 * 60e3));
    if (nuestro) return 'eco-bot';
    const historial = [...(c.historial || []), { r: 'b', t: e.texto || '[mensaje]', ts: e.ts, barbero: true }].slice(-HISTORIAL);
    tx.set(chatRef, { historial, pausaHasta: Math.max(c.pausaHasta || 0, e.ts + PAUSA_BARBERO), barberoEn: e.ts }, { merge: true });
    return 'eco-barbero';
  });
}

/* ---------- Turno de respuesta (uno a la vez por chat) ---------- */
export async function tomarTurno(db, chatRef) {
  return db.runTransaction(async (tx) => {
    const s = await tx.get(chatRef);
    const p = s.get('procesando') || 0;
    if (p && Date.now() - p < TURNO_MS) return false;
    tx.set(chatRef, { procesando: Date.now() }, { merge: true });
    return true;
  });
}
export const soltarTurno = (chatRef) => chatRef.set({ procesando: FieldValue.delete() }, { merge: true });

/* ---------- Responder lo pendiente de un chat ---------- */
// Devuelve true si había mensajes pendientes (respondidos o no), false si no quedaba nada.
export async function atenderChat({ db, ig, llm, cuentaId, u, ahora = ahoraChile(), log = console }) {
  const chatRef = db.collection('bot').doc(cuentaId).collection('chats').doc(u);
  const pend = await chatRef.collection('entrantes').where('respondido', '==', false).get();
  if (pend.empty) return false;
  const nuevos = pend.docs.map((d) => ({ ref: d.ref, ...d.data() })).sort((a, b) => a.ts - b.ts);
  const marcar = async () => { const b = db.batch(); nuevos.forEach((x) => b.update(x.ref, { respondido: true })); await b.commit(); };
  const deUsuario = nuevos.map((x) => ({ r: 'u', t: x.t, ts: x.ts }));
  // Guarda el historial sin pisar lo que el webhook haya agregado mientras tanto (por ejemplo, un mensaje del barbero).
  const guardar = async (extra = [], cambios = {}) => db.runTransaction(async (tx) => {
    const s = await tx.get(chatRef);
    const historial = [...(s.get('historial') || []), ...deUsuario, ...extra].sort((a, b) => (a.ts || 0) - (b.ts || 0)).slice(-HISTORIAL);
    tx.set(chatRef, { historial, actualizado: Date.now(), ...cambios }, { merge: true });
  });

  const cuentaSnap = await db.collection('bot').doc(cuentaId).get();
  const cuenta = cuentaSnap.data();
  if (!cuenta?.b || !cuenta?.token) { await guardar(); await marcar(); return true; }
  const B = barberia(db, cuenta.b);
  const cfg = await B.config();
  const chat = (await chatRef.get()).data() || {};

  // Apagado o en pausa (el barbero está respondiendo en persona): solo se guarda.
  if (!cfg.bot.activo || (chat.pausaHasta || 0) > Date.now()) { await guardar(); await marcar(); return true; }

  // Quién escribe.
  let perfil = chat.perfil || null;
  if (!perfil) {
    try { const p = await ig.perfil(cuenta.token, u); perfil = { usuario: p.username || '', nombre: p.name || '' }; } catch (e) { perfil = { usuario: '', nombre: '' }; }
  }
  let cliente = chat.cl ? await B.cliente(chat.cl) : null;
  if (!cliente) cliente = await B.clientePorIg(u, perfil.usuario);

  const [bloqueos, proximas] = await Promise.all([
    B.bloqueosEntre(ahora.fecha, sumarDias(ahora.fecha, DIAS_MAX)),
    B.proximasDe([cliente?.id], ahora),
  ]);
  const ctx = { db, B, cfg, ahora, u, perfil, chat: { citas: chat.citas || [], otros: chat.otros || [] }, cliente, silencio: false, derivado: false };
  const herramientas = crearHerramientas(ctx);
  const system = armarPrompt({ ahora, horario: cfg.horario, bloqueos, precios: cfg.precios, bot: cfg.bot, cliente, perfil, proximas });
  const contents = aContents(chat.historial, nuevos.map((x) => x.t), ahora.ms);

  let r;
  try {
    r = await conversar({ llm, system, contents, ejecutar: (n, a) => herramientas.ejecutar(n, a) });
  } catch (e) {
    log.error?.('IA', e);
    r = { texto: '', acciones: [], error: e.message };
  }
  const cambios = { citas: ctx.chat.citas, otros: ctx.chat.otros };
  if (perfil.usuario) cambios.perfil = perfil; // si Instagram no lo entregó, se vuelve a pedir la próxima vez
  if (ctx.cliente?.id) cambios.cl = ctx.cliente.id;
  if (ctx.derivado) cambios.pausaHasta = Date.now() + PAUSA_DERIVADO;

  let texto = r.texto;
  if (!texto && !r.silencio) {
    // La IA reservó pero no escribió nada: se manda la confirmación de la herramienta.
    const hecho = [...(r.acciones || [])].reverse().find((a) => a.r?.ok && a.r?.confirmacion);
    if (hecho) texto = hecho.r.confirmacion;
  }
  if (!texto) {
    if (!r.silencio) await avisoError(B, chatRef, chat, perfil, cliente, `El bot no pudo responderle${r.error ? ` (${r.error})` : ''}. Respóndele tú.`);
    await guardar([], cambios); await marcar(); return true;
  }

  // Enviar: cada mensaje queda anotado ANTES de salir, para reconocer su eco y no confundirlo con el barbero.
  const enviados = [];
  try {
    for (const t of enMensajes(texto)) {
      const nota = { t, ts: Date.now() };
      await db.runTransaction(async (tx) => {
        const s = await tx.get(chatRef);
        const lista = (s.get('enviados') || []).filter((x) => Date.now() - (x.ts || 0) < 15 * 60e3);
        tx.set(chatRef, { enviados: [...lista, nota].slice(-12) }, { merge: true });
      });
      const res = await ig.enviar(cuenta.token, cuentaId, u, t);
      enviados.push({ r: 'b', t, ts: nota.ts });
      if (res?.message_id) {
        await db.runTransaction(async (tx) => {
          const s = await tx.get(chatRef);
          tx.set(chatRef, { enviados: (s.get('enviados') || []).map((x) => (x.ts === nota.ts && x.t === t ? { ...x, mid: res.message_id } : x)) }, { merge: true });
        });
      }
    }
  } catch (e) {
    log.error?.('Instagram', e);
    await avisoError(B, chatRef, chat, perfil, cliente, `El bot no pudo mandar su respuesta por Instagram (${e.message}). Respóndele tú.`);
    if (/token|OAuth|session|expired|permission/i.test(e.message)) {
      await B.col('config').doc('bot').set({ ig: { error: `Instagram rechazó el envío: ${e.message}`, revisado: Date.now() } }, { merge: true });
    }
  }
  await guardar(enviados, cambios);
  await marcar();
  return true;
}

// Un aviso de error en la app, como mucho uno cada 2 horas por chat.
async function avisoError(B, chatRef, chat, perfil, cliente, texto) {
  if (Date.now() - (chat.ultimoError || 0) < 2 * HORA) return;
  const quien = cliente?.n || (perfil?.usuario ? '@' + perfil.usuario : 'Alguien');
  await B.col('avisos').add({ tipo: 'error', texto: `${quien}: ${texto}`, ig: perfil?.usuario || '', cl: cliente?.id || null, creado: Date.now() });
  await chatRef.set({ ultimoError: Date.now() }, { merge: true });
}

/* ---------- Conectar la cuenta y renovar el acceso ---------- */
// El token lo pega Fabián en la app (Mis números → Instagram). Se revisa, se guarda aparte y se activan los avisos.
export async function conectarCuenta({ db, ig, b, token }) {
  const cfgRef = db.collection('barberias').doc(b).collection('config').doc('bot');
  token = String(token || '').trim();
  if (token.length < 20 || /\s/.test(token)) {
    await cfgRef.set({ ig: { error: 'Eso no parece un token de Instagram. Cópialo completo desde Meta.', revisado: Date.now() } }, { merge: true });
    return { ok: false };
  }
  try {
    const yo = await ig.yo(token);
    const cuenta = String(yo.user_id || yo.id || '');
    if (!cuenta) throw new Error('Instagram no dijo qué cuenta es');
    let errorAvisos = null;
    try { await ig.suscribir(token, cuenta); } catch (e) { errorAvisos = e.message; }
    await db.collection('bot').doc(cuenta).set({ token, b, usuario: yo.username || '', appId: String(yo.id || ''), renovado: Date.now(), conectado: Date.now() }, { merge: true });
    olvidarCuentas();
    await cfgRef.set({ ig: {
      usuario: yo.username || '', cuenta, conectado: Date.now(), revisado: Date.now(),
      error: errorAvisos ? `Conectado, pero Meta no activó los avisos de mensajes: ${errorAvisos}` : null,
    } }, { merge: true });
    return { ok: true, cuenta, usuario: yo.username };
  } catch (e) {
    await cfgRef.set({ ig: { error: `Instagram no aceptó el token: ${e.message}`, revisado: Date.now() } }, { merge: true });
    return { ok: false };
  }
}

// Los tokens duran 60 días: se renuevan cada 5.
export async function renovarTokens({ db, ig, ahoraMs = Date.now() }) {
  const s = await db.collection('bot').get();
  for (const d of s.docs) {
    const x = d.data();
    if (!x.token || ahoraMs - (x.renovado || 0) < 5 * 24 * HORA) continue;
    try {
      const r = await ig.renovar(x.token);
      if (!r?.access_token) throw new Error('respuesta sin token');
      await d.ref.set({ token: r.access_token, renovado: ahoraMs, vence: ahoraMs + (Number(r.expires_in) || 0) * 1000 }, { merge: true });
    } catch (e) {
      if (x.b) await db.collection('barberias').doc(x.b).collection('config').doc('bot').set({ ig: { error: `No se pudo renovar el acceso a Instagram (${e.message}). Hay que pegar un token nuevo.`, revisado: ahoraMs } }, { merge: true });
    }
  }
}

/* ---------- Privacidad: los chats se borran solos ---------- */
// Los mensajes de Instagram se guardan 30 días (para responder con contexto). Las horas y las fichas siguen en la app.
// Un chat sin movimiento en 30 días se borra entero; la ficha del cliente guarda su usuario de Instagram.
export const GUARDAR_DIAS = 30;
export async function limpiarChats({ db, ahoraMs = Date.now(), dias = GUARDAR_DIAS }) {
  const limite = ahoraMs - dias * 24 * HORA;
  let mensajes = 0, chats = 0;
  for (const cuenta of await db.collection('bot').listDocuments()) {
    const lista = await cuenta.collection('chats').get();
    for (const chat of lista.docs) {
      const viejos = await chat.ref.collection('entrantes').where('ts', '<', limite).get();
      for (let i = 0; i < viejos.size; i += 400) {
        const lote = db.batch();
        viejos.docs.slice(i, i + 400).forEach((d) => lote.delete(d.ref));
        await lote.commit();
      }
      mensajes += viejos.size;
      const borrado = await db.runTransaction(async (tx) => {
        const s = await tx.get(chat.ref);
        if (!s.exists) return false;
        const c = s.data();
        const ultimo = Math.max(c.ultimoEntrante || 0, c.actualizado || 0, c.barberoEn || 0);
        if (ultimo < limite && !c.procesando) { tx.delete(chat.ref); return true; }
        const reciente = (x) => (x?.ts || 0) >= limite;
        const h = c.historial || [], e = c.enviados || [];
        if (!h.every(reciente) || !e.every(reciente)) tx.update(chat.ref, { historial: h.filter(reciente), enviados: e.filter(reciente) });
        return false;
      });
      if (borrado) chats++;
    }
  }
  return { mensajes, chats };
}

// Llegó un aviso con firma que no calza: se anota en la app para revisar la clave secreta (máximo uno por hora).
export async function anotarFirmaMala(db, body) {
  const id = body?.entry?.[0]?.id;
  if (!id) return;
  const cuenta = await buscarCuenta(db, String(id));
  if (!cuenta?.b) return;
  const ref = db.collection('barberias').doc(cuenta.b).collection('config').doc('bot');
  const s = await ref.get();
  if (Date.now() - (s.get('ig.firmaMala') || 0) < HORA) return;
  await ref.set({ ig: { error: 'Llegan mensajes de Instagram con una firma que no calza: revisa la clave IG_APP_SECRET.', firmaMala: Date.now() } }, { merge: true });
}
