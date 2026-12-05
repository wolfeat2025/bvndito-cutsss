import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  minutosHasta,
  ahoraChile, estadoDia, validarHora, horarioValido, horarioTexto, proximosDias, resumirLibres, sumarDias, diaSemana, fechaLarga, HORARIO_BASE,
} from '../lib/agenda.js';

const horario = horarioValido(null); // lunes a sábado 11:00-20:00
// Jueves 3 de diciembre de 2026, 10:00 en Chile.
const ahora = { fecha: '2026-12-03', min: 600, hora: '10:00', ms: 0 };

test('fechas sin correrse de día', () => {
  assert.equal(sumarDias('2026-12-31', 1), '2027-01-01');
  assert.equal(diaSemana('2026-12-06'), 0); // domingo
  assert.equal(fechaLarga('2026-12-04'), 'viernes 4 de diciembre');
});

test('la hora de Chile se calcula aunque el servidor esté en UTC', () => {
  // 3 dic 2026 15:30 UTC = 12:30 en Chile (horario de verano, UTC-3)
  const a = ahoraChile(new Date('2026-12-03T15:30:00Z'));
  assert.equal(a.fecha, '2026-12-03');
  assert.equal(a.hora, '12:30');
  // 4 dic 02:00 UTC = 3 dic 23:00 en Chile
  assert.equal(ahoraChile(new Date('2026-12-04T02:00:00Z')).fecha, '2026-12-03');
});

test('horario: el de partida y uno guardado', () => {
  assert.deepEqual(horarioValido(undefined), HORARIO_BASE);
  assert.equal(horarioTexto(horario), 'lunes a sábado de 11:00 a 20:00; domingo cerrado');
  const otro = horarioValido({ dias: ['', '10:00-19:00', '10:00-19:00', 'mal', '10:00-19:00', '10:00-19:00', '12:00-18:00'] });
  assert.equal(otro[3], '');
  assert.match(horarioTexto(otro), /miércoles cerrado/);
});

test('horas libres de un día vacío: desde la apertura hasta una hora antes del cierre', () => {
  const d = estadoDia({ fecha: '2026-12-04', horario, citas: [], bloqueos: [], ahora });
  assert.equal(d.estado, 'ok');
  assert.equal(d.libres[0], '11:00');
  assert.equal(d.libres[d.libres.length - 1], '19:00');
});

test('las citas activas ocupan una hora; las quitadas o terminadas no', () => {
  const citas = [
    { id: 'a', fecha: '2026-12-04', h: '15:00', est: 'pendiente' },
    { id: 'b', fecha: '2026-12-04', h: '16:30', est: 'llego' },
    { id: 'c', fecha: '2026-12-04', h: '12:00', est: 'quitada' },
    { id: 'd', fecha: '2026-12-04', h: '13:00', est: 'novino' },
  ];
  const { libres } = estadoDia({ fecha: '2026-12-04', horario, citas, bloqueos: [], ahora });
  assert.ok(libres.includes('12:00') && libres.includes('13:00'));
  for (const h of ['14:30', '15:00', '15:30', '16:00', '16:30', '17:00']) assert.ok(!libres.includes(h), h);
  assert.ok(libres.includes('14:00') && libres.includes('17:30'));
});

test('por Instagram se agenda desde mañana y hasta 5 días adelante', () => {
  assert.equal(estadoDia({ fecha: '2026-12-03', horario, citas: [], bloqueos: [], ahora }).estado, 'pronto');
  assert.equal(estadoDia({ fecha: '2026-12-04', horario, citas: [], bloqueos: [], ahora }).estado, 'ok');
  assert.equal(estadoDia({ fecha: '2026-12-08', horario, citas: [], bloqueos: [], ahora }).estado, 'ok');
  assert.equal(estadoDia({ fecha: '2026-12-09', horario, citas: [], bloqueos: [], ahora }).estado, 'lejos');
});

test('minutos que faltan para una hora, cruzando días', () => {
  assert.equal(minutosHasta({ fecha: '2026-12-03', min: 600 }, '2026-12-03', '18:00'), 480);
  assert.equal(minutosHasta({ fecha: '2026-12-03', min: 22 * 60 }, '2026-12-04', '08:00'), 600);
});

test('domingo, días bloqueados, días pasados y muy lejanos', () => {
  assert.equal(estadoDia({ fecha: '2026-12-06', horario, citas: [], bloqueos: [], ahora }).estado, 'cerrado');
  assert.equal(estadoDia({ fecha: '2026-12-05', horario, citas: [], bloqueos: [{ fecha: '2026-12-05', todoElDia: true }], ahora }).estado, 'bloqueado');
  assert.equal(estadoDia({ fecha: '2026-12-02', horario, citas: [], bloqueos: [], ahora }).estado, 'pasado');
  assert.equal(estadoDia({ fecha: '2026-12-30', horario, citas: [], bloqueos: [], ahora }).estado, 'lejos');
});

test('bloqueo de unas horas', () => {
  const { libres } = estadoDia({ fecha: '2026-12-04', horario, citas: [], bloqueos: [{ fecha: '2026-12-04', desde: '15:00', hasta: '17:00' }], ahora });
  assert.ok(libres.includes('14:00') && libres.includes('17:00'));
  assert.ok(!libres.includes('14:30') && !libres.includes('16:00'));
});

test('validar una hora y sugerir otras', () => {
  const citas = [{ id: 'a', fecha: '2026-12-04', h: '15:00', est: 'pendiente' }];
  assert.equal(validarHora({ fecha: '2026-12-04', hora: '16:00', horario, citas, bloqueos: [], ahora }).ok, true);
  const no = validarHora({ fecha: '2026-12-04', hora: '15:00', horario, citas, bloqueos: [], ahora });
  assert.equal(no.ok, false);
  assert.match(no.error, /no está libre.*Libres ese día: 11:00/);
  // Cambiar su propia hora a la misma franja: no choca consigo misma.
  assert.equal(validarHora({ fecha: '2026-12-04', hora: '15:30', horario, citas, bloqueos: [], ahora, sinCita: 'a' }).ok, true);
  assert.equal(validarHora({ fecha: '2026-12-06', hora: '12:00', horario, citas, bloqueos: [], ahora }).ok, false);
});

test('resumen para la IA: primero horas en punto', () => {
  assert.deepEqual(resumirLibres(['11:00', '11:30', '12:00', '12:30', '13:00']), ['11:00', '12:00', '13:00']);
  assert.deepEqual(resumirLibres(['14:30', '17:30']), ['14:30', '17:30']);
});

test('lista de próximos días con cerrados y bloqueados', () => {
  const txt = proximosDias(ahora, horario, [{ fecha: '2026-12-05', todoElDia: true }], 3);
  assert.match(txt, /jueves 3 de diciembre \(hoy\) = 2026-12-03/);
  assert.match(txt, /viernes 4 de diciembre \(mañana\) = 2026-12-04/);
  assert.match(txt, /sábado 5 de diciembre = 2026-12-05 · no atiende/);
  assert.match(txt, /domingo 6 de diciembre = 2026-12-06 · cerrado/);
});
