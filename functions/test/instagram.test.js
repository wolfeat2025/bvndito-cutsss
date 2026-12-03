import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { firmaValida, leerEventos, enMensajes, partirTexto } from '../lib/instagram.js';
import { leerTurno } from '../lib/gemini.js';

const CUENTA = '1784100000000001';
const cuerpo = (messaging) => ({ object: 'instagram', entry: [{ id: CUENTA, time: 1, messaging }] });

test('firma de Meta: acepta la buena (con cualquiera de las claves) y rechaza el resto', () => {
  const raw = Buffer.from(JSON.stringify(cuerpo([])));
  const firma = 'sha256=' + createHmac('sha256', 'clave-ig').update(raw).digest('hex');
  assert.equal(firmaValida(raw, firma, 'clave-ig'), true);
  assert.equal(firmaValida(raw, firma, 'otra, clave-ig'), true);
  assert.equal(firmaValida(raw, firma, 'otra'), false);
  assert.equal(firmaValida(raw, 'sha256=abc', 'clave-ig'), false);
  assert.equal(firmaValida(raw, undefined, 'clave-ig'), false);
});

test('webhook: mensajes de clientes, ecos y lo que se ignora', () => {
  const ev = leerEventos(cuerpo([
    { sender: { id: '111' }, recipient: { id: CUENTA }, timestamp: 1000, message: { mid: 'm1', text: ' ¿tienes hora mañana? ' } },
    { sender: { id: CUENTA }, recipient: { id: '111' }, timestamp: 1100, message: { mid: 'm2', text: 'Sí, a las 15', is_echo: true } },
    { sender: { id: '222' }, recipient: { id: CUENTA }, timestamp: 1200, message: { mid: 'm3', attachments: [{ type: 'audio' }] } },
    { sender: { id: '333' }, recipient: { id: CUENTA }, timestamp: 1300, message: { mid: 'm4', attachments: [{ type: 'story_mention' }] } },
    { sender: { id: '444' }, recipient: { id: CUENTA }, timestamp: 1400, read: { mid: 'm1' } },
    { sender: { id: '555' }, recipient: { id: CUENTA }, timestamp: 1500, message: { mid: 'm5', text: '🔥', reply_to: { story: { id: 's1' } } } },
    { sender: { id: '666' }, recipient: { id: CUENTA }, timestamp: 1600, message: { mid: 'm6', is_deleted: true } },
  ]));
  assert.equal(ev.length, 4);
  assert.deepEqual(ev[0], { tipo: 'mensaje', cuenta: CUENTA, cliente: '111', mid: 'm1', texto: '¿tienes hora mañana?', ts: 1000 });
  assert.equal(ev[1].tipo, 'eco');
  assert.equal(ev[1].cliente, '111');
  assert.match(ev[2].texto, /audio/);
  assert.match(ev[3].texto, /^\[Respondiendo a una historia del barbero\] 🔥/);
});

test('respuesta del bot → un mensaje por párrafo, máximo 3, y nunca más de 1000 bytes', () => {
  assert.deepEqual(enMensajes('Hola!\n\nMañana tengo 15:00 y 16:00.'), ['Hola!', 'Mañana tengo 15:00 y 16:00.']);
  assert.equal(enMensajes('a\n\nb\n\nc\n\nd').length, 3);
  const largo = 'palabra '.repeat(400);
  for (const p of partirTexto(largo)) assert.ok(Buffer.byteLength(p) <= 900);
});

test('turno de Gemini: texto sin pensamientos y llamadas a herramientas', () => {
  const t = leerTurno([{ text: 'pensando...', thought: true }, { text: 'Hola' }, { functionCall: { name: 'ver_horas_libres', args: { fecha: '2026-12-04' } } }]);
  assert.equal(t.texto, 'Hola');
  assert.equal(t.llamadas[0].name, 'ver_horas_libres');
});
