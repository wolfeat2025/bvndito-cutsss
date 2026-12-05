// Bvndito Cutsss · app del barbero (semana de prueba).
// Todo se dibuja como texto HTML desde el estado E y se vuelve a dibujar cuando cambian los datos.
import { firebaseConfig } from './config.js';
import { iniciar, entrar, db, doc, collection, onSnapshot, setDoc, deleteDoc, query, where, getDocs, writeBatch, arrayUnion, addDoc, increment } from './db.js';
import { hoyISO, hhmm, sumarDias, lunesDe, deISO, fechaCorta, fechaLarga, normal, tel8, capitalizar, primerNombre, esc, pesos, idAzar, leerLocal, guardarLocal, comprimir, igLimpio, numWhatsApp, parecido, EMU, CONFIG_EMU } from './comun.js';
import { buscarChoque, horasTomadas, fechaSugerida, redondearCuarto, mensajeRecordatorio, minutosManuales } from './agenda.js';
import { PRECIOS_BASE, preciosValidos, revisarFormPrecios, csvCortes, csvClientes } from './ajustes.js';
import { HORARIO_BASE, NOMBRES_DIA, ORDEN_SEMANA, horarioValido, resumenHorario, formHorario, revisarFormHorario, revisarBloqueo, bloqueosDe, todoElDia, textoBloqueo, citasDentro, haceCuanto } from './horario.js';

/* ---------- Negocio ---------- */
// Los precios los puede cambiar el barbero (Mis números → Precios); estos son los de partida.
const SERV = { basico: { n: 'Básico', p: PRECIOS_BASE.basico }, completo: { n: 'Completo', p: PRECIOS_BASE.completo } };
const EXTRA = { diseno: { n: 'Diseño', p: PRECIOS_BASE.diseno }, cejas: { n: 'Cejas', p: PRECIOS_BASE.cejas } };
const PAGO = { efectivo: 'Efectivo', transferencia: 'Transferencia', tarjeta: 'Tarjeta' };
let MULTA = PRECIOS_BASE.multa;
function aplicarPrecios(datos) {
  const p = preciosValidos(datos);
  SERV.basico.p = p.basico; SERV.completo.p = p.completo; EXTRA.diseno.p = p.diseno; EXTRA.cejas.p = p.cejas; MULTA = p.multa;
}
const preciosActuales = () => ({ basico: SERV.basico.p, completo: SERV.completo.p, diseno: EXTRA.diseno.p, cejas: EXTRA.cejas.p, multa: MULTA });
const RESERVA_MIN = 60;
const MIN_VALIDO = 5;
const codigoOk = (c) => typeof c === 'string' && /^[A-Za-z0-9]{24,64}$/.test(c);
const VERSION_APP = 'v5.2 · 5 dic';
const MIN_CHIPS = [20, 30, 40, 50, 60];
const PARTES = ['Lados', 'Arriba', 'Nuca', 'Barba', 'Cejas', 'Diseño', 'Máquina'];
const FILTROS = [['todos', 'Todos'], ['fav', '★ Favoritos'], ['debe', 'Deben'], ['hora', 'Con hora'], ['nuevos', 'Nuevos'],
  ['frec', 'Frecuentes'], ['perdidos', '+30 días sin venir'], ['ocultos', 'Ocultos']];
const ORDENES = [['az', 'A–Z'], ['ult', 'Última visita'], ['vis', 'Más cortes']];

/* ---------- Estado ---------- */
const E = {
  fase: 'cargando', b: null, p: null, uid: null, offline: false,
  clientes: {}, citas: [], visitas: [], llegadas: [], cargado: {}, procesados: new Set(), fotos: {},
  dia: hoyISO(), screen: 'hoy', from: 'hoy', ficha: null, sheet: null, viewer: null, qr: false,
  q: '', per: 'semana', editNota: false, cmp: {}, avisarIG: true, cobro: null, nv: null, citaSel: null, form: {}, quitar: false, toast: null,
  filtro: 'todos', orden: 'az', swAbierto: null, editFotos: false, fotoSel: null, borrarK: null, confirmar: false, fus: null,
  gesto: false, tragar: false, deshacer: null, focoTras: null,
  prox: null, anular: false,
  // v5: horario, bloqueos y el bot de Instagram
  horario: HORARIO_BASE.slice(), bot: {}, bloqueos: [], avisos: [], bloqSel: null, igRevisando: null,
};
const root = document.getElementById('app');
const META = { includeMetadataChanges: true };

/* ---------- Utilidades de la app ---------- */
const R = (col) => collection(db, 'barberias', E.b, col);
const ref = (col, id) => doc(db, 'barberias', E.b, col, id);
const nuevoId = (col) => doc(R(col)).id;
const fallo = (e) => { console.error('Firestore', e); avisa('No se pudo guardar', 'Revisa la señal e inténtalo de nuevo', true); };
// Guarda y además aplica el cambio en pantalla al tiro (la copia de Firestore llega un instante después).
function cambiar(col, id, datos) {
  if (col === 'citas') { const c = E.citas.find((x) => x.id === id); if (c) Object.assign(c, datos); }
  if (col === 'clientes' && E.clientes[id]) Object.assign(E.clientes[id], datos);
  return setDoc(ref(col, id), datos, { merge: true }).catch(fallo);
}
const cli = (id) => E.clientes[id] || { id, n: 'Cliente', corte: [], vis: 0 };
const arr = (x) => (Array.isArray(x) ? x : []);
const sinVacios = (o) => { Object.keys(o).forEach((k) => { if (o[k] === undefined) delete o[k]; }); return o; };
// Junta muchas escrituras en lotes de Firestore (máximo 500 por lote).
function lotes() {
  let b = writeBatch(db), n = 0; const listos = [];
  const add = (op, ...args) => { b[op](...args); if (++n >= 450) { listos.push(b.commit()); b = writeBatch(db); n = 0; } };
  add.fin = () => { if (n) listos.push(b.commit()); return Promise.all(listos); };
  return add;
}
const porHora = (a, b) => (a.h || '').localeCompare(b.h || '');
const citasDe = (iso) => E.citas.filter((c) => c.fecha === iso).sort(porHora);
// Solo un corte de HOY está en la silla. Uno empezado otro día y nunca cobrado queda "Sin cobrar" y no bloquea nada.
const enCurso = () => E.citas.find((c) => c.est === 'encurso' && c.fecha === hoyISO());
const elapsed = (c) => Math.floor(((c && c.run && c.run.acc) || 0) + (c && c.run && c.run.desde ? (Date.now() - c.run.desde) / 1000 : 0));
const corriendo = (c) => !!(c && c.run && c.run.desde);
const fmt = (s) => { s = Math.max(0, s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60, p = (v) => String(v).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(x)}` : `${p(m)}:${p(x)}`; };
const prom = (a) => a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0;
function actual() {
  const hoy = citasDe(hoyISO());
  return hoy.find((c) => c.est === 'encurso')
    || hoy.filter((c) => c.est === 'llego').sort((a, b) => (a.llego || a.h).localeCompare(b.llego || b.h))[0]
    || hoy.find((c) => c.est === 'pendiente');
}
function caja(lista) {
  const r = { total: 0, efectivo: 0, transferencia: 0, tarjeta: 0 };
  lista.filter((c) => c.est === 'listo').forEach((c) => { r.total += c.total || 0; r[c.pago] = (r[c.pago] || 0) + (c.total || 0); });
  return r;
}
const buscarCliente = (nombre, tel) => {
  const t = tel8(tel), n = normal(nombre), lista = Object.values(E.clientes);
  return (t.length === 8 && lista.find((c) => tel8(c.tel) === t))
    || lista.find((c) => normal(c.n) === n) || lista.find((c) => arr(c.alias).includes(n)) || null;
};
// ¿Quién es el que avisó desde el QR? Devuelve el cliente si es seguro; si hay duda, los candidatos.
// Seguro: mismo celular, mismo teléfono, nombre idéntico (a la ficha o a un alias) a uno solo,
// o nombre parecido a uno solo de los que tienen hora hoy. Nunca se adivina entre varios.
function identificar(x, pendientes) {
  const lista = Object.values(E.clientes), t = tel8(x.tel);
  if (x.dev) { const c = lista.find((y) => arr(y.devs).includes(x.dev)); if (c) return { c, dudas: [] }; }
  if (t.length === 8) { const c = lista.find((y) => tel8(y.tel) === t); if (c) return { c, dudas: [] }; }
  const otroTel = (c) => t.length === 8 && tel8(c.tel).length === 8;
  const pts = lista.map((c) => ({ c, p: parecido(x.nombre, [c.n, ...arr(c.alias)]) })).filter((o) => o.p >= 50).sort((a, b) => b.p - a.p);
  const exactos = pts.filter((o) => o.p === 100);
  if (exactos.length === 1 && !otroTel(exactos[0].c)) return { c: exactos[0].c, dudas: [] };
  const conHora = pts.filter((o) => o.p >= 80 && pendientes.some((y) => y.cl === o.c.id));
  if (conHora.length === 1 && !otroTel(conHora[0].c)) return { c: conHora[0].c, dudas: [] };
  return { c: null, dudas: pts.slice(0, 3).map((o) => o.c.id) };
}
// v3: precios, choques de hora y contacto.
const precio = (serv, extras) => (SERV[serv] || SERV.basico).p + arr(extras).reduce((a, x) => a + (EXTRA[x] ? EXTRA[x].p : 0), 0);
const choqueCon = (fecha, hora, sinId) => buscarChoque(citasDe(fecha), hora, RESERVA_MIN, sinId);
const tieneHoraFutura = (k, sinId) => { const hoy = hoyISO(); return E.citas.some((y) => y.cl === k && y.id !== sinId && y.est === 'pendiente' && y.fecha >= hoy); };
const contactable = (c) => !!(numWhatsApp(c.tel) || c.ig);
const fotosDe = (k) => (Array.isArray(E.fotos[k]) ? E.fotos[k] : []);
const ordenFoto = (f) => (typeof f.orden === 'number' ? f.orden : -(f.creado || 0));

let toastT;
function avisa(a, b, mal, deshacer) {
  E.toast = [a, b, !!mal]; E.deshacer = deshacer || null; clearTimeout(toastT);
  toastT = setTimeout(() => { E.toast = null; E.deshacer = null; render(); }, deshacer ? 5500 : 3200); render();
}

/* ---------- Íconos ---------- */
const S = (p) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const ic = {
  hoy: S('<rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>'),
  cli: S('<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20.5c.8-4 3.8-6 7.5-6s6.7 2 7.5 6"/>'),
  num: S('<path d="M5 20V12M12 20V5M19 20v-5"/>'),
  qr: S('<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2"/>'),
  cam: S('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'),
  lupa: S('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>'),
  up: S('<path d="M6 15l6-6 6 6"/>'), down: S('<path d="M6 9l6 6 6-6"/>'), mas: S('<path d="M12 5v14M5 12h14"/>'),
  pausa: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>',
  rayo: S('<path d="M13 2.5L5 13.5h6l-1 8 8-11h-6z"/>'),
  reloj: S('<path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9"/>'),
  moneda: S('<circle cx="12" cy="12" r="8.5"/><path d="M14.5 9.2c-.4-.9-1.4-1.4-2.5-1.4-1.5 0-2.5.8-2.5 1.9 0 2.6 5 1.4 5 4.1 0 1.1-1 1.9-2.5 1.9-1.2 0-2.2-.5-2.6-1.5M12 6.5v1.3M12 16.2v1.3"/>'),
  bajar: S('<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14"/>'),
  tijera: S('<circle cx="6" cy="7" r="2.6"/><circle cx="6" cy="17" r="2.6"/><path d="M8.2 8.4L20 17.5M8.2 15.6L20 6.5"/>'),
  ig: S('<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.2" cy="6.8" r=".8" fill="currentColor"/>'),
  wa: S('<path d="M4 20l1.3-3.9A8 8 0 1 1 8 18.8z"/><path d="M9.2 9.3c.3 2.3 2.2 4.3 4.6 4.8l1-1.1 1.7.8-.3 1.3c-3.6.4-7.2-3.1-7.1-6.9l1.3-.3.8 1.7z"/>'),
  mail: S('<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="M4 7l8 6 8-6"/>'),
  tel: S('<path d="M6.5 3.5h3l1.5 4-2 1.5a11 11 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 4.5 5.5a2 2 0 0 1 2-2z"/>'),
  estrella: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z"/></svg>',
  estrella0: S('<path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z"/>'),
  orden: S('<path d="M7 4v16M4 17l3 3 3-3M17 20V4M14 7l3-3 3 3"/>'),
  candado: S('<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>'),
  horario: S('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
};
const mono = '<span class="mono"><img src="iconos/icon-192.png" alt="Bvndito Cutsss"></span>';

/* ---------- Piezas ---------- */
function thumb(k, conLabel = true) {
  const c = cli(k);
  if (!c.thumb) return `<span class="thumb none">Sin foto aún</span>`;
  return `<button class="thumb" data-a="ver" data-k="${k}" aria-label="Ver fotos de ${esc(c.n)}"><img src="${c.thumb}" alt="">${conLabel && c.ult ? `<span class="lbl">${fechaCorta(c.ult)}</span>` : ''}</button>`;
}
function spec(c) {
  const corte = (c.corte || []).filter((x) => x && x.k && x.v);
  if (!corte.length) return `<div class="spec vacio">Aún no hay datos de su corte. Se agregan en su ficha, en "Editar".</div>`;
  return `<div class="spec">${corte.map((x) => `<div class="r"><span>${esc(x.k)}</span><b>${esc(x.v)}</b></div>`).join('')}</div>`;
}
function estadoFila(c) {
  if (c.est === 'llego') return `<span class="dot">● Llegó ${c.llego || ''}</span>`;
  if (c.est === 'encurso') return c.fecha === hoyISO() ? 'En la silla' : 'Sin cobrar';
  if (c.est === 'listo') return `${c.min || '—'} min · ${pesos(c.total)}`;
  if (c.est === 'novino') return 'No vino';
  return SERV[c.serv] ? SERV[c.serv].n : '';
}
const igb = (c) => (c.origen === 'ig' ? `<i class="igb" title="Agendó por Instagram">${ic.ig}</i>` : '');
const fila = (c) => `<button class="row ${c.est === 'listo' ? 'done' : ''} ${c.est === 'novino' ? 'no' : ''}" data-a="cita" data-id="${c.id}"><span>${c.h}</span><span class="ell">${igb(c)}${esc(cli(c.cl).n)}</span><span>${estadoFila(c)}</span></button>`;

/* ---------- v5: avisos del bot y bloqueos ---------- */
// Lo que hizo el bot de Instagram: horas nuevas, cambios, cancelaciones y chats que necesitan al barbero.
function avisosBot() {
  if (!E.avisos.length) return '';
  const lista = E.avisos.slice(0, 4);
  const caps = { reserva: 'Hora nueva por Instagram', cambio: 'Cambio de hora por Instagram', cancelacion: 'Canceló por Instagram', derivado: 'Te necesitan en Instagram', error: 'El bot no pudo responder', atraso: 'Llega atrasado' };
  const cards = lista.map((a) => {
    const abrir = a.ig ? `<a class="on" href="https://ig.me/m/${encodeURIComponent(a.ig)}" target="_blank" rel="noopener">Abrir chat</a>` : '';
    let botones = '';
    const perdonar = /se le anotaron/.test(a.texto || '') && a.cl && E.clientes[a.cl] ? `<button data-a="av-perdonar" data-id="${a.id}">No cobrarle</button>` : '';
    if (a.tipo === 'reserva' || a.tipo === 'cambio') botones = `${a.fecha ? `<button data-a="av-ver" data-id="${a.id}">Ver ${a.fecha === hoyISO() ? 'hoy' : fechaCorta(a.fecha)}</button>` : ''}${perdonar}<button data-a="av-ok" data-id="${a.id}">OK</button>`;
    else if (a.tipo === 'cancelacion') botones = `${/se le anotaron/.test(a.texto || '') && a.cl && E.clientes[a.cl] ? `<button data-a="av-perdonar" data-id="${a.id}">No cobrarle</button>` : ''}<button data-a="av-ok" data-id="${a.id}">OK</button>`;
    else botones = `${abrir}<button data-a="av-ok" data-id="${a.id}">Listo</button>`;
    return `<div class="duda avig ${a.tipo === 'derivado' || a.tipo === 'error' ? 'urge' : ''}"><span class="cap gold">${ic.ig}${caps[a.tipo] || 'Instagram'} · ${haceCuanto(a.creado)}</span>
      <div class="txt">${esc(a.texto || '')}</div><div class="tog">${botones}</div></div>`;
  }).join('');
  const mas = E.avisos.length > 1 ? `<button class="link" data-a="av-todos">${E.avisos.length > lista.length ? `Hay ${E.avisos.length - lista.length} más · ` : ''}Marcar todo como visto</button>` : '';
  return cards + mas;
}
// Bloqueos del día que se está mirando (Instagram no ofrece esas horas).
function bloqueosHoy(iso) {
  const bs = bloqueosDe(E.bloqueos, iso), todo = bs.find((x) => x.todoElDia);
  if (todo) return `<div class="aviso bloq"><div><b>${ic.candado}No atiendes este día</b>${todo.nota ? ` · ${esc(todo.nota)}` : ''}. Instagram no ofrece horas.</div><div class="rowbtns"><span></span><button data-a="bloq-ver" data-id="${todo.id}">Desbloquear</button></div></div>`;
  if (!bs.length) return '';
  return `<div class="list"><span class="cap">Bloqueado para Instagram</span>${bs.map((x) => `<button class="row bloq" data-a="bloq-ver" data-id="${x.id}"><span>${x.desde}</span><span class="ell">${ic.candado}Hasta las ${x.hasta}${x.nota ? ` · ${esc(x.nota)}` : ''}</span><span>Quitar ›</span></button>`).join('')}</div>`;
}
const linkBloquear = (iso) => (iso >= hoyISO() && !todoElDia(E.bloqueos, iso) ? `<button class="link" data-a="bloquear">${ic.candado} Bloquear horas de este día</button>` : '');

/* ---------- Pantalla Hoy ---------- */
function vistaHoy() {
  const hoy = hoyISO(), esHoy = E.dia === hoy, lista = citasDe(E.dia), cj = caja(lista);
  const etiqueta = esHoy ? fechaLarga(E.dia) : (E.dia === sumarDias(hoy, 1) ? 'Mañana · ' : E.dia === sumarDias(hoy, -1) ? 'Ayer · ' : '') + fechaLarga(E.dia);
  let html = `<div class="hrow">${mono}<div class="grow dia"><button class="ar" data-a="dia" data-v="-1" aria-label="Día anterior">‹</button>
      <button class="lbl ${esHoy ? '' : 'otro'}" data-a="dia" data-v="0">${etiqueta}</button><button class="ar" data-a="dia" data-v="1" aria-label="Día siguiente">›</button></div>
      <button class="qrbtn" data-a="qr">${ic.qr}QR</button></div>`;
  if (E.offline) html += `<span class="offline">● Sin señal: se guarda en el teléfono y se sube al volver la señal</span>`;
  if (/iPhone|iPad|iPod/.test(navigator.userAgent) && !navigator.standalone && !leerLocal('bv_inst')) {
    html += `<div class="aviso"><div><b>Déjala como app:</b> toca el botón Compartir de Safari (el cuadrado con la flecha) y elige "Agregar a inicio".</div><div class="rowbtns"><span></span><button data-a="inst-ok">Listo</button></div></div>`;
  }
  const listos = lista.filter((c) => c.est === 'listo').length, no = lista.filter((c) => c.est === 'novino').length;
  const quedan = lista.filter((c) => ['pendiente', 'llego', 'encurso'].includes(c.est)).length;
  html += `<div class="money"><span class="cap">${esHoy ? 'Caja de hoy' : 'Caja del día'}</span><span class="amt"><sup>$</sup>${cj.total.toLocaleString('es-CL')}</span>
    <span class="sub">Efectivo ${cj.efectivo.toLocaleString('es-CL')} · Transferencia ${cj.transferencia.toLocaleString('es-CL')}${cj.tarjeta ? ' · Tarjeta ' + cj.tarjeta.toLocaleString('es-CL') : ''}</span></div>`;
  if (lista.length) {
    html += `<div class="segs" style="grid-template-columns:repeat(${lista.length},1fr)">${lista.map((c) => `<i class="${c.est === 'listo' ? 'ok' : c.est === 'novino' ? 'no' : c.est === 'encurso' ? 'now' : c.est === 'llego' ? 'llego' : ''}"></i>`).join('')}</div>
      <div class="segl"><span>${listos} listo${listos === 1 ? '' : 's'}${no ? ` · ${no} no vino` : ''}</span><span>${quedan} por delante</span></div>`;
  }
  html += avisosBot() + bloqueosHoy(E.dia);
  if (!esHoy) {
    const futuro = E.dia > hoy; // en días que vienen, cada hora pendiente lleva su botón "Recordar"
    html += lista.length ? `<div class="list"><span class="cap">Horas del día</span>${futuro ? cuentaRecordados(lista) : ''}${lista.map(futuro ? filaRecordar : fila).join('')}</div>`
      : `<div class="vacio-box"><b>Sin horas este día</b>Toca + para agregar una.</div>`;
    return html + linkBloquear(E.dia);
  }
  const cur = actual();
  if (!lista.length) return html + `<div class="vacio-box"><b>Todavía no hay nadie hoy</b>Cuando un cliente escanee tu QR aparece aquí solo. Las horas agendadas se agregan con +.</div>` + linkBloquear(E.dia);
  html += dudasHoy() + tarjeta(cur);
  const prox = lista.filter((c) => c !== cur && (c.est === 'pendiente' || c.est === 'llego'));
  if (prox.length) {
    let rows = '', hPrev = cur ? parseInt(cur.h, 10) : null;
    prox.forEach((c) => { const h = parseInt(c.h, 10);
      if (hPrev != null) for (let x = hPrev + 1; x < h; x++) rows += `<div class="row free"><span>${String(x).padStart(2, '0')}:00</span><span>Libre</span><span></span></div>`;
      rows += fila(c); hPrev = h; });
    html += `<div class="list"><span class="cap">Después</span>${rows}</div>`;
  }
  const hechos = lista.filter((c) => c.est === 'listo' || c.est === 'novino');
  if (hechos.length) html += `<div class="list"><span class="cap">Ya pasaron</span>${hechos.map(fila).join('')}</div>`;
  return html + linkBloquear(E.dia);
}

function tarjeta(cur) {
  if (!cur) return `<div class="metal next"><span class="cap gold">Día terminado</span><div class="nm">No quedan clientes</div><div class="sub">Revisa cómo te fue en "Mis números".</div></div>`;
  const c = cli(cur.cl), s = SERV[cur.serv] || SERV.basico;
  if (cur.est === 'encurso') {
    const run = corriendo(cur);
    return `<div class="metal hi next"><div class="minitimer"><span class="cap ${run ? 'gold rec' : 'pau'}">${run ? 'En la silla' : 'En pausa'}</span><span class="t" data-tm="${cur.id}">${fmt(elapsed(cur))}</span></div>
      <div><div class="nm">${esc(c.n)}</div><div class="sub">${s.n} · ${pesos(s.p)}</div></div>
      <button class="btn" data-a="foco">Volver al corte</button></div>`;
  }
  const compacta = E.cmp[cur.id] ?? (cur.est !== 'llego');
  const cuando = cur.est === 'llego' ? `Llegó ${cur.llego}` : `Su hora ${cur.h}`;
  if (compacta) {
    return `<div class="metal ${cur.est === 'llego' ? 'hi' : ''} next cmp">
      ${c.thumb ? `<span class="thumb"><img src="${c.thumb}" alt=""></span>` : '<span class="thumb none">—</span>'}
      <button data-a="compactar" data-id="${cur.id}" style="min-width:0" aria-label="Abrir tarjeta de ${esc(c.n)}"><div class="nm ell">${esc(c.n)}</div><div class="sub ell opn">${cuando} · ${s.n}${ic.down}</div></button>
      <button class="pill" data-a="empezar" data-id="${cur.id}">Empezar</button></div>`;
  }
  const cap = cur.est === 'llego' ? `<span class="cap gold">Llegó ${cur.llego}${cur.sinHora ? ' · sin hora' : ` · su hora ${cur.h}`}</span>` : `<span class="cap">Su hora ${cur.h} · aún no llega</span>`;
  const chips = [`<span class="chip">${s.n} · ${pesos(s.p)}</span>`, c.vis ? `<span class="chip">${c.vis + 1}ª visita</span>` : `<span class="chip gold">Primera vez</span>`,
    cur.sinHora && cur.conHora ? '<span class="chip gold">Dice que tenía hora</span>' : '', c.prov ? '<span class="chip gold">Sin confirmar</span>' : '', c.debe ? `<span class="chip red">Debe ${pesos(c.debe)}</span>` : '',
    cur.origen === 'ig' ? '<span class="chip">Agendó por Instagram</span>' : '', cur.nota ? `<span class="chip gold">${esc(cur.nota)}</span>` : ''].join('');
  return `<div class="metal ${cur.est === 'llego' ? 'hi' : ''} next">
    <div class="head">${cap}<button class="chev" data-a="compactar" data-id="${cur.id}" aria-label="Achicar tarjeta">${ic.up}</button></div>
    <div class="who">${thumb(cur.cl)}<div><button class="nm" data-a="ficha" data-k="${cur.cl}" style="text-align:left">${esc(c.n)}</button><div class="chips">${chips}</div></div></div>
    ${spec(c)}
    <button class="btn" data-a="empezar" data-id="${cur.id}">Empezar corte</button>
    <button class="link" data-a="novino" data-id="${cur.id}">No vino</button></div>`;
}

// Llegadas por QR que no calzaron seguro con nadie: el barbero decide quién es.
function dudasHoy() {
  return citasDe(hoyISO()).filter((c) => cli(c.cl).prov && c.est !== 'novino').map((cita) => {
    const p = cli(cita.cl), cands = arr(cita.dudas).filter((k) => E.clientes[k] && k !== cita.cl);
    return `<div class="duda"><span class="cap gold">¿Quién llegó${cita.llego ? ' a las ' + cita.llego : ''}?</span>
      <div class="txt">Escribió <b>«${esc(p.n)}»</b>${cands.length ? ' y se parece a:' : '. No se parece a ninguno de tus clientes.'}</div>
      <div class="tog">${cands.map((k) => `<button class="on" data-a="duda-si" data-id="${cita.id}" data-k="${k}">Es ${esc(cli(k).n)}</button>`).join('')}
        <button data-a="duda-nuevo" data-k="${cita.cl}">Es nuevo</button><button data-a="duda-otro" data-k="${cita.cl}">Es otro…</button></div></div>`;
  }).join('');
}

/* ---------- Modo foco ---------- */
function vistaFoco() {
  const cur = enCurso();
  if (!cur) { E.screen = 'hoy'; return vistaHoy(); }
  const c = cli(cur.cl), s = SERV[cur.serv] || SERV.basico, e = elapsed(cur), run = corriendo(cur);
  const C = 2 * Math.PI * 92, pct = Math.min(1, e / (RESERVA_MIN * 60)), over = e > RESERVA_MIN * 60;
  const nx = citasDe(cur.fecha).find((x) => x.id !== cur.id && (x.est === 'llego' || x.est === 'pendiente') && x.h >= cur.h) || citasDe(cur.fecha).find((x) => x.est === 'llego');
  return `<div class="foco-top"><button class="back" data-a="tab" data-v="hoy">‹ Hoy</button><span class="sub">${cur.sinHora ? 'Llegó ' + cur.llego : 'Su hora ' + cur.h}</span></div>
    <div class="ring"><svg viewBox="0 0 208 208"><defs><linearGradient id="gr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6dc98"/><stop offset="1" stop-color="#b8862f"/></linearGradient></defs>
      <circle cx="104" cy="104" r="92" fill="none" stroke="#1b1b1b" stroke-width="7"/>
      <circle data-ring cx="104" cy="104" r="92" fill="none" stroke="${over ? '#ff5a4f' : run ? 'url(#gr)' : '#f0b768'}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${(C * (1 - pct)).toFixed(1)}"/></svg>
      <div class="in"><span class="cap ${run ? 'rec' : 'pau'}">${run ? 'Corriendo' : 'En pausa'}</span><span class="t" data-tm="${cur.id}">${fmt(e)}</span><small data-over class="${over ? 'over' : ''}">${over ? 'pasó la hora reservada' : `de ${RESERVA_MIN} min reservados`}</small></div></div>
    <div class="ctrl">${run ? `<button data-a="pausa">${ic.pausa}Pausar</button>` : `<button class="play" data-a="play">${ic.play}Seguir</button>`}</div>
    <div class="foco-who"><button class="nm" data-a="ficha" data-k="${cur.cl}">${esc(c.n)}</button><div class="sub">${s.n} · ${pesos(s.p)}${c.vis ? ` · ${c.vis + 1}ª visita` : ' · primera vez'}</div></div>
    <div class="foco-corte">${thumb(cur.cl)}${spec(c)}</div>
    <button class="btn" data-a="cobrar">Terminar y cobrar</button>
    ${nx ? `<div class="metal despues"><div><span class="sub">Después</span>${esc(cli(nx.cl).n)}</div><b>${nx.est === 'llego' ? 'Llegó' : nx.h}</b></div>` : ''}`;
}

/* ---------- Clientes y ficha ---------- */
function pasaFiltro(c, f) {
  if (f === 'ocultos') return !!c.oculto;
  if (c.oculto) return false;
  if (f === 'fav') return !!c.fav;
  if (f === 'debe') return (c.debe || 0) > 0;
  if (f === 'hora') { const hoy = hoyISO(); return E.citas.some((y) => y.cl === c.id && y.est === 'pendiente' && y.fecha >= hoy); }
  if (f === 'nuevos') return (c.vis || 0) <= 1;
  if (f === 'frec') return (c.vis || 0) >= 5;
  if (f === 'perdidos') return !!c.ult && c.ult < sumarDias(hoyISO(), -30);
  return true;
}
// Busca en nombre, alias, Instagram, correo, notas, su corte y teléfono.
function coincide(c, q) {
  if (!q) return true;
  const texto = [c.n, ...arr(c.alias), c.ig, c.email, c.notas, ...arr(c.corte).map((x) => `${x.k} ${x.v}`)].map(normal).join(' | ');
  if (texto.includes(q.replace(/^@/, ''))) return true;
  const d = q.replace(/\D/g, '');
  return d.length >= 3 && String(c.tel || '').replace(/\D/g, '').includes(d);
}
function vistaClientes() {
  const lista = Object.values(E.clientes);
  const cuantos = (f) => lista.filter((c) => pasaFiltro(c, f)).length;
  const chips = FILTROS.map(([k, t]) => {
    const n = k === 'todos' ? 0 : cuantos(k);
    if (!n && k !== E.filtro && k !== 'todos' && k !== 'fav') return '';
    return `<button class="${E.filtro === k ? 'on' : ''}" data-a="filtro" data-v="${k}">${t}${n ? ` <small>${n}</small>` : ''}</button>`;
  }).join('');
  const pista = lista.length && !leerLocal('bv_pista_sw') ? `<div class="aviso"><div><b>Desliza un cliente:</b> hacia la izquierda para borrarlo u ocultarlo, hacia la derecha para marcarlo como favorito ★.</div><div class="rowbtns"><span></span><button data-a="pista-ok">Entendido</button></div></div>` : '';
  return `<div class="rowbtns"><div class="ttl">Clientes</div><button class="mini-link" data-a="nuevo-cliente">+ Nuevo</button></div>
    <label class="search">${ic.lupa}<input data-in="buscar" placeholder="Nombre, teléfono, IG o corte" value="${esc(E.q)}" aria-label="Buscar cliente" autocomplete="off" autocapitalize="off" autocorrect="off"></label>
    <div class="filtros">${chips}</div>${pista}
    <div data-lista>${listaClientes()}</div>`;
}
function listaClientes() {
  const q = normal(E.q), todos = Object.values(E.clientes);
  const ks = todos.filter((c) => pasaFiltro(c, E.filtro) && coincide(c, q));
  const az = (a, b) => a.n.localeCompare(b.n);
  const cmp = { az, ult: (a, b) => (b.ult || '').localeCompare(a.ult || '') || az(a, b), vis: (a, b) => (b.vis || 0) - (a.vis || 0) || az(a, b) }[E.orden] || az;
  ks.sort((a, b) => (E.filtro === 'todos' ? (b.fav ? 1 : 0) - (a.fav ? 1 : 0) : 0) || cmp(a, b));
  const ord = ORDENES.find((o) => o[0] === E.orden) || ORDENES[0];
  const cab = `<div class="rowbtns cuenta"><span class="sub">${ks.length} cliente${ks.length === 1 ? '' : 's'}</span><button class="mini-link orden" data-a="orden">${ic.orden}${ord[1]}</button></div>`;
  if (!ks.length) {
    const msg = !todos.length ? 'Aún no hay clientes. Aparecen solos cuando escanean el QR o cuando agregas una hora.' : q ? 'Nadie con esa búsqueda.' : 'Nadie en este filtro.';
    return `${todos.length ? cab : ''}<p class="centro">${msg}</p>`;
  }
  return cab + ks.map(filaCliente).join('');
}
function filaCliente(c) {
  const sub = c.prov ? 'Sin confirmar · llegó por QR'
    : (c.vis ? `${c.vis} visita${c.vis === 1 ? '' : 's'} · última ${fechaCorta(c.ult)}` : 'Primera vez') + (c.debe ? ' · debe ' + pesos(c.debe) : '');
  return `<div class="swi ${E.swAbierto === c.id ? 'abierto' : ''}" data-sw="${c.id}">
    <div class="swi-bg"><span class="swi-fav">${c.fav ? ic.estrella0 : ic.estrella}${c.fav ? 'Quitar' : 'Favorito'}</span><button class="swi-x" data-a="borrar-cli" data-k="${c.id}" aria-label="Borrar u ocultar a ${esc(c.n)}">✕</button></div>
    <button class="cli" data-a="ficha" data-k="${c.id}">${c.thumb ? `<span class="thumb"><img src="${c.thumb}" alt="" draggable="false"></span>` : '<span class="thumb none">—</span>'}
      <span class="nomb"><b>${c.fav ? `<i class="star">${ic.estrella}</i>` : ''}${esc(c.n)}</b><span class="sub">${sub}</span></span><span class="ch">›</span></button></div>`;
}
function contacto(c) {
  const w = numWhatsApp(c.tel), out = [];
  if (c.ig) out.push(`<a class="cpill" href="https://instagram.com/${encodeURIComponent(c.ig)}" target="_blank" rel="noopener">${ic.ig}@${esc(c.ig)}</a>`);
  if (w) out.push(`<a class="cpill" href="https://wa.me/${w}" target="_blank" rel="noopener">${ic.wa}WhatsApp</a>`);
  if (c.tel) out.push(`<a class="cpill" href="tel:${esc(String(c.tel).replace(/[^\d+]/g, ''))}">${ic.tel}Llamar</a>`);
  if (c.email) out.push(`<a class="cpill" href="mailto:${esc(c.email)}">${ic.mail}Correo</a>`);
  return out.length ? `<div class="cpills">${out.join('')}</div>` : '';
}
function cumple(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return null;
  const hoy = deISO(hoyISO()), [, m, d] = iso.split('-').map(Number);
  const prox = new Date(hoy.getFullYear(), m - 1, d); if (prox < hoy) prox.setFullYear(prox.getFullYear() + 1);
  const dias = Math.round((prox - hoy) / 864e5), f = fechaCorta(hoyISO(prox));
  return { pronto: dias <= 7, t: dias === 0 ? `¡Hoy! (${f})` : dias <= 7 ? `En ${dias} día${dias === 1 ? '' : 's'} (${f})` : f };
}
function info(c) {
  const r = [], cu = cumple(c.cumple);
  if (cu) r.push(`<div class="r"><span>Cumple</span><b class="${cu.pronto ? 'oro' : ''}">${cu.t}</b></div>`);
  if (c.refe) r.push(`<div class="r"><span>Lo trajo</span><b>${esc(c.refe)}</b></div>`);
  if (c.notas) r.push(`<div class="r"><span>Notas</span><b class="pre">${esc(c.notas)}</b></div>`);
  return r.length ? `<div class="spec">${r.join('')}</div>` : '';
}
const campo = (t, k, v, extra = '') => `<label class="campo"><span>${t}</span><input class="inp" data-in="${k}" value="${esc(v || '')}" ${extra}></label>`;
function editorFicha() {
  const f = E.form, usadas = f.corte.map((x) => normal(x.k));
  return `<div class="edit">
    ${campo('Nombre', 'f-n', f.n, 'autocapitalize="words" autocomplete="off"')}
    ${campo('Teléfono', 'f-tel', f.tel, 'inputmode="tel" autocomplete="off"')}
    <label class="campo"><span>Instagram</span><span class="arroba"><b>@</b><input class="inp" data-in="f-ig" value="${esc(f.ig)}" autocapitalize="off" autocorrect="off" autocomplete="off" spellcheck="false" placeholder="usuario"></span></label>
    <span class="cap">Su corte</span>
    ${f.corte.map((x, i) => `<div class="cr"><input class="inp crk" data-in="f-k" data-i="${i}" value="${esc(x.k)}" placeholder="Parte" aria-label="Parte"><input class="inp" data-in="f-v" data-i="${i}" value="${esc(x.v)}" placeholder="Ej: fade medio" aria-label="Cómo"><button class="crx" data-a="f-quitar" data-i="${i}" aria-label="Quitar">✕</button></div>`).join('')}
    <div class="tog">${PARTES.filter((p) => !usadas.includes(normal(p))).map((p) => `<button data-a="f-parte" data-v="${p}">+ ${p}</button>`).join('')}<button data-a="f-parte" data-v="">+ Otra</button></div>
    <button class="mini-link" style="text-align:left" data-a="f-mas">${f.mas ? '− Menos datos' : '+ Más datos: correo, cumpleaños, quién lo trajo, notas'}</button>
    ${f.mas ? `${campo('Correo (opcional)', 'f-email', f.email, 'type="email" inputmode="email" autocapitalize="off" autocomplete="off"')}
      ${campo('Cumpleaños', 'f-cumple', f.cumple, 'type="date"')}
      ${campo('Quién lo trajo', 'f-refe', f.refe, 'autocapitalize="words" placeholder="Ej: lo recomendó Diego"')}
      <label class="campo"><span>Notas</span><textarea class="inp" data-in="f-notas" rows="3" placeholder="Ej: piel sensible, no le gusta la navaja">${esc(f.notas)}</textarea></label>` : ''}
    <div class="rowbtns"><button class="link" style="width:auto" data-a="cancelar-nota">Cancelar</button><button class="mini-link" data-a="guardar-nota">Guardar</button></div></div>`;
}
function vistaFicha() {
  const k = E.ficha, c = E.clientes[k];
  if (!c) { E.screen = E.from; return vista(); }
  const fs = fotosDe(k), f0 = fs[0], img = f0 ? f0.data : c.thumb;
  const mins = E.visitas.filter((v) => v.cl === k && v.min >= MIN_VALIDO).map((v) => v.min);
  const cuando = c.ult ? `Último corte · ${fechaCorta(c.ult)}` : f0 ? `Foto del ${fechaCorta(f0.fecha)}` : '';
  const hero = img ? `<button class="hero" data-a="portada" aria-label="Cambiar foto principal"><img src="${img}" alt="Foto principal de ${esc(c.n)}" draggable="false"><span class="hero-cam">${ic.cam}Cambiar foto</span><div class="over"><div class="nm">${esc(c.n)}</div><div class="sub">${cuando}</div></div></button>`
    : `<button class="hero none" data-a="portada"><div><div class="nm" style="color:var(--ink)">${esc(c.n)}</div><span class="addtxt">${ic.cam}Agregar foto</span><div>o sácale una al cobrar su corte.</div></div></button>`;
  let fotos;
  if (E.editFotos) {
    fotos = `<div class="fld"><div class="rowbtns"><span class="cap">Arrastra para ordenar</span><button class="mini-link" data-a="editar-fotos">Listo</button></div>
      <div class="fgrid">${fs.map((f, i) => `<div class="ft" data-ft="${f.id}"><img src="${f.data}" alt="" draggable="false"><span class="lbl ${i === 0 ? 'oro' : ''}">${i === 0 ? 'Principal' : fechaCorta(f.fecha)}</span><button class="fx" data-a="foto-borrar" data-k="${k}" data-id="${f.id}" aria-label="Borrar foto">✕</button></div>`).join('')}
        <button class="addfoto" data-a="foto-agregar" aria-label="Agregar foto">+</button></div>
      <p class="sub centro">Toca una foto para cambiarla o dejarla como principal. La primera es la principal.</p></div>`;
  } else {
    const resto = fs.slice(1).map((x, i) => `<button class="thumb" data-a="ver" data-k="${k}" data-i="${i + 1}" data-ft="${x.id}"><img src="${x.data}" alt="" draggable="false"><span class="lbl">${fechaCorta(x.fecha)}</span></button>`).join('');
    fotos = `<div class="fld">${fs.length ? `<div class="rowbtns"><span class="cap">Fotos · ${fs.length}</span><button class="mini-link" data-a="editar-fotos">Ordenar o borrar</button></div>` : ''}
      <div class="thumbs">${resto}<button class="addfoto" data-a="foto-agregar" aria-label="Agregar foto">+</button></div></div>`;
  }
  const prov = c.prov ? `<div class="duda"><span class="cap gold">Llegó por QR · sin confirmar</span><div class="txt">¿Es alguien que ya tienes anotado con otro nombre?</div>
      <div class="tog"><button class="on" data-a="duda-otro" data-k="${k}">Buscar quién es</button><button data-a="duda-nuevo" data-k="${k}">Es nuevo</button></div></div>` : '';
  const oculto = c.oculto ? `<div class="aviso"><div><b>Cliente oculto:</b> no aparece en la lista. Vuelve solo si regresa o le agendas una hora.</div><div class="rowbtns"><span></span><button data-a="mostrar" data-k="${k}">Mostrar de nuevo</button></div></div>` : '';
  return `<div class="rowbtns"><button class="back" data-a="back">‹ ${E.from === 'clientes' ? 'Clientes' : 'Volver'}</button>
      <button class="favbtn ${c.fav ? 'on' : ''}" data-a="fav" data-k="${k}" aria-label="${c.fav ? 'Quitar de favoritos' : 'Marcar como favorito'}">${c.fav ? ic.estrella : ic.estrella0}</button></div>
    ${prov}${oculto}${hero}${E.editNota ? '' : contacto(c)}
    <div class="fld"><div class="rowbtns"><span class="cap gold">${E.editNota ? 'Editar ficha' : 'Su corte'}</span>${E.editNota ? '' : `<button class="mini-link" data-a="editar">Editar</button>`}</div>${E.editNota ? editorFicha() : spec(c)}</div>
    ${E.editNota ? '' : info(c)}
    ${fotos}
    <div class="stats"><div class="stat"><b>${c.vis || 0}</b><span>visitas</span></div><div class="stat"><b>${mins.length ? prom(mins) + "'" : '—'}</b><span>min promedio</span></div>
      <div class="stat"><b>${c.debe ? pesos(c.debe) : '$0'}</b><span>debe</span></div></div>
    ${c.debe ? `<button class="link" data-a="perdonar">Ya pagó lo que debía: dejar en $0</button>` : ''}
    <button class="btn dark" data-a="nueva" data-k="${k}">Agendar una hora</button>
    <div class="pie"><button class="link" data-a="fusionar">Es la misma persona que otro cliente: juntar fichas</button>
      <button class="link red" data-a="borrar-cli" data-k="${k}">Borrar u ocultar cliente</button></div>`;
}

/* ---------- Mis números ---------- */
// Abajo de los números van siempre los ajustes (precios y respaldo), haya cortes o no.
function vistaNumeros() {
  const P = preciosActuales();
  return cuerpoNumeros() + `<div class="list ajustes"><span class="cap">Ajustes</span>
    <button class="row aj" data-a="instagram"><span>${ic.ig}</span><span><b>Instagram automático</b><span class="sub">${esc(estadoIG().corto)}</span></span><span>›</span></button>
    <button class="row aj" data-a="horario"><span>${ic.horario}</span><span><b>Horario de atención</b><span class="sub">${esc(resumenHorario(E.horario))}</span></span><span>Cambiar ›</span></button>
    <button class="row aj" data-a="precios"><span>${ic.moneda}</span><span><b>Precios</b><span class="sub">Básico ${pesos(P.basico)} · Completo ${pesos(P.completo)}</span></span><span>Cambiar ›</span></button>
    <button class="row aj" data-a="respaldo"><span>${ic.bajar}</span><span><b>Descargar respaldo</b><span class="sub">Tus cortes y clientes en planilla (Excel)</span></span><span>›</span></button></div>`;
}
function cuerpoNumeros() {
  const hoy = hoyISO(), sem = E.per === 'semana';
  const desde = sem ? lunesDe(hoy) : hoy.slice(0, 8) + '01';
  const antes = sem ? sumarDias(desde, -7) : mesAntes(desde);
  // Los cortes de menos de 5 minutos no cuentan para los tiempos: casi siempre es que se olvidó iniciar el reloj.
  const todos = E.visitas.filter((v) => v.fecha >= desde);
  const vs = todos.filter((v) => v.min >= MIN_VALIDO);
  const prev = E.visitas.filter((v) => v.fecha >= antes && v.fecha < desde && v.min >= MIN_VALIDO);
  let html = `<div class="ttl">Mis números</div>
    <div class="segc" style="grid-template-columns:1fr 1fr"><button class="${sem ? 'on' : ''}" data-a="per" data-v="semana">Esta semana</button><button class="${sem ? '' : 'on'}" data-a="per" data-v="mes">Este mes</button></div>`;
  if (!todos.length) return html + `<div class="vacio-box"><b>Todavía no hay cortes ${sem ? 'esta semana' : 'este mes'}</b>Cuando termines y cobres un corte, aquí vas a ver cuánto te demoras y cuánto ganas por hora.</div>`;
  if (!vs.length) return html + `<div class="duo"><div class="card-s plata"><span class="bdg">${ic.moneda}</span><b>${pesos(todos.reduce((a, v) => a + (v.total || 0), 0))}</b><span>cobrado ${sem ? 'esta semana' : 'este mes'}</span></div>
      <div class="card-s"><span class="bdg">${ic.tijera}</span><b>${todos.length}</b><span>cortes ${sem ? 'esta semana' : 'este mes'}</span></div></div>
    <div class="vacio-box"><b>Aún no hay tiempos</b>Los cortes de menos de ${MIN_VALIDO} minutos no cuentan para el promedio. Toca "Empezar corte" cuando el cliente se siente.</div>`;
  const p = prom(vs.map((v) => v.min));
  let delta = '';
  if (prev.length) { const d = prom(prev.map((v) => v.min)) - p; const cuando = sem ? 'la semana pasada' : 'el mes pasado';
    delta = d > 0 ? `<span class="delta">↓ ${d} min más rápido que ${cuando}</span>` : d < 0 ? `<span class="delta peor">↑ ${-d} min más lento que ${cuando}</span>` : `<span class="delta">Igual que ${cuando}</span>`; }
  const porServ = (k) => prom(vs.filter((v) => v.serv === k).map((v) => v.min));
  const tope = Math.max(60, porServ('basico'), porServ('completo'));
  const totalMin = vs.reduce((a, v) => a + v.min, 0), totalPlata = vs.reduce((a, v) => a + (v.total || 0), 0);
  const rap = vs.reduce((a, v) => (v.min < a.min ? v : a)), len = vs.reduce((a, v) => (v.min > a.min ? v : a));
  let lab, col;
  if (sem) { lab = ['L', 'M', 'M', 'J', 'V', 'S']; col = lab.map((_, i) => todos.filter((v) => v.fecha === sumarDias(desde, i)).length); }
  else { const n = Math.ceil(deISO(hoy).getDate() / 7); lab = Array.from({ length: n }, (_, i) => `Sem ${i + 1}`); col = lab.map((_, i) => todos.filter((v) => Math.floor((deISO(v.fecha).getDate() - 1) / 7) === i).length); }
  const mx = Math.max(1, ...col);
  const hechos = citasDe(hoy).filter((c) => c.est === 'listo');
  html += `<div class="metal hi kpi"><span class="cap gold">Tiempo promedio por corte</span><div class="big">${p}<small>min</small></div>${delta}</div>
    <div class="bars">${['basico', 'completo'].map((k) => { const m = porServ(k); return `<div class="bar"><div class="l"><span>${SERV[k].n}</span><b>${m ? m + ' min' : '—'}</b></div><div class="tr"><i style="width:${m / tope * 100}%"></i></div></div>`; }).join('')}</div>
    <div class="duo">
      <div class="card-s plata"><span class="bdg">${ic.moneda}</span><b>${pesos(totalMin ? totalPlata / totalMin * 60 : 0)}</b><span>ganas por hora cortando</span></div>
      <div class="card-s"><span class="bdg">${ic.tijera}</span><b>${todos.length}</b><span>cortes ${sem ? 'esta semana' : 'este mes'}</span></div>
      <div class="card-s rapido"><span class="bdg">${ic.rayo}</span><b>${rap.min} min</b><span class="ell">el más rápido · ${esc(primerNombre(rap.n))}</span></div>
      <div class="card-s lento"><span class="bdg">${ic.reloj}</span><b>${len.min} min</b><span class="ell">el más lento · ${esc(primerNombre(len.n))}</span></div></div>
    <div><span class="cap">${sem ? 'Cortes por día' : 'Cortes por semana'}</span>
      <div class="cols" style="grid-template-columns:repeat(${col.length},1fr)">${col.map((v, i) => `<div class="${v === mx && v ? 'top' : ''}"><b>${v}</b><i style="height:${v / mx * 66}px"></i><span>${lab[i]}</span></div>`).join('')}</div></div>
    <div class="list today"><span class="cap">Hoy</span>${hechos.map((c) => `<div class="row"><span style="color:var(--ink)">${esc(cli(c.cl).n)} <span class="sub">· ${(SERV[c.serv] || SERV.basico).n}</span></span><span>${c.min} min</span></div>`).join('') || '<p class="centro">Todavía no terminas ningún corte hoy.</p>'}</div>`;
  return html;
}
const mesAntes = (iso) => { const d = deISO(iso); d.setDate(1); d.setMonth(d.getMonth() - 1); return hoyISO(d); };

/* ---------- v3: piezas de pantalla ---------- */
// 1. Choque de horas: aviso dentro de la hoja, en vez del botón de guardar.
function avisoChoque(f) {
  const c = f.choque && E.citas.find((x) => x.id === f.choque);
  if (!c) return '';
  return `<div class="duda choque"><div class="txt">Ya tienes a <b>${esc(cli(c.cl).n)}</b> a las <b>${c.h}</b>.</div>
    <div class="tog"><button class="on" data-a="choque-si">Agendar igual</button><button data-a="choque-no">Cambiar hora</button></div></div>`;
}
function textoTomadas(fecha) {
  const hs = horasTomadas(citasDe(fecha));
  return hs.length ? `Ya tomadas: ${hs.join(' · ')}` : 'No hay horas tomadas ese día';
}
// 2. Recordatorio: en días futuros, la fila de cita pendiente lleva su botón al lado (un botón no puede ir dentro de otro).
function filaRecordar(c) {
  if (c.est !== 'pendiente') return fila(c);
  const lado = contactable(cli(c.cl))
    ? `<button class="recordar ${c.recordado ? 'hecho' : ''}" data-a="recordar" data-id="${c.id}">${c.recordado ? '✓ Recordado' : 'Recordar'}</button>`
    : '<span class="sin-contacto">sin contacto</span>';
  return `<div class="row-rec">${fila(c)}${lado}</div>`;
}
function cuentaRecordados(lista) {
  const pend = lista.filter((c) => c.est === 'pendiente' && contactable(cli(c.cl)));
  if (!pend.length) return '';
  return `<div class="recuento"><span>Recordados ${pend.filter((c) => c.recordado).length} de ${pend.length}</span><span class="sub">un toque por mensaje</span></div>`;
}
// 3. ¿Cuándo vuelve? (hoja que sale después de cobrar)
function hojaProxima() {
  const P = E.prox; if (!P || !E.clientes[P.cl]) { E.sheet = null; return ''; }
  const c = cli(P.cl), sem = [14, 21, 28].map((n) => [sumarDias(P.desde, n), `En ${n / 7} semanas`]).filter(([f]) => f !== P.sug);
  const chip = (f, t, on) => `<button class="${on ? 'on' : ''}" data-a="prox" data-v="${f}">${t}<small>${on ? '' : ' · ' + fechaCorta(f)}</small></button>`;
  return `<div class="sh-head"><div><h3>¿Le agendas la próxima a ${esc(primerNombre(c.n))}?</h3><div class="sub">A las ${P.h}, como hoy</div></div><button class="x" data-a="cerrar" aria-label="Cerrar">✕</button></div>
    <div class="tog prox">${chip(P.sug, `${fechaLarga(P.sug)} (sugerido)`, true)}${sem.map(([f, t]) => chip(f, t, false)).join('')}</div>
    <button class="link" data-a="prox-no">Ahora no</button>`;
}
// 4. Corregir un cobro ya hecho.
function formCorreccion(f) {
  return `<div class="fld corr"><span class="cap gold">Corregir cobro</span>
    <div class="segc" style="grid-template-columns:1fr 1fr">${Object.entries(SERV).map(([key, s]) => `<button class="${f.serv === key ? 'on' : ''}" data-a="co-serv" data-v="${key}">${s.n}<small>${pesos(s.p)}</small></button>`).join('')}</div>
    <div class="tog">${Object.entries(EXTRA).map(([key, x]) => `<button class="${f.extras.includes(key) ? 'on' : ''}" data-a="co-extra" data-v="${key}">+ ${x.n} ${pesos(x.p)}</button>`).join('')}</div>
    <div class="segc" style="grid-template-columns:repeat(3,1fr)">${Object.entries(PAGO).map(([key, n]) => `<button class="${f.pago === key ? 'on' : ''}" data-a="co-pago" data-v="${key}">${n}</button>`).join('')}</div>
    <div class="dos"><label class="campo"><span>Total $</span><input class="inp" type="number" inputmode="numeric" min="0" step="500" data-in="co-total" value="${esc(f.total)}"></label>
      <label class="campo"><span>Minutos</span><input class="inp" type="number" inputmode="numeric" min="1" max="600" data-in="co-min" value="${esc(f.min)}"></label></div>
    <button class="btn" data-a="co-guardar">Guardar corrección</button><button class="link" data-a="co-cancelar">Cancelar</button></div>`;
}
// 5. El reloj marcó muy poco: ¿cuánto duró de verdad?
function preguntaMinutos(seg, k) {
  const v = k.minManual, enChip = MIN_CHIPS.includes(+v);
  return `<div class="fld manual"><span class="cap gold">El reloj marcó ${Math.round(seg / 60)} min. ¿Cuánto duró de verdad?</span>
    <div class="tog">${MIN_CHIPS.map((m) => `<button class="${+v === m ? 'on' : ''}" data-a="min-manual" data-v="${m}">${m} min</button>`).join('')}</div>
    <input class="inp" type="number" inputmode="numeric" min="5" max="240" data-in="min-manual" value="${enChip || v == null ? '' : esc(v)}" placeholder="Otro: escribe los minutos" aria-label="Minutos que duró el corte"></div>`;
}

/* ---------- v4: precios y respaldo ---------- */
const CAMPOS_PRECIO = [['basico', 'Corte básico'], ['completo', 'Corte completo'], ['diseno', 'Extra: diseño'], ['cejas', 'Extra: cejas'], ['multa', 'Multa si no viene']];
function hojaPrecios() {
  const f = E.form;
  return `<div class="sh-head"><div><h3>Tus precios</h3><div class="sub">Los cortes ya cobrados no cambian.</div></div><button class="x" data-a="cerrar" aria-label="Cerrar">✕</button></div>
    <div class="precios">${CAMPOS_PRECIO.map(([k, t]) => `<label class="campo ${f.mal === k ? 'mal' : ''}"><span>${t}</span><span class="peso"><b>$</b><input class="inp" type="text" inputmode="numeric" data-in="pr-${k}" value="${esc(f[k])}" autocomplete="off" aria-label="${t} en pesos"></span></label>`).join('')}</div>
    <button class="btn" data-a="guardar-precios">Guardar precios</button>
    <button class="link" data-a="precios-base">Volver a los de siempre</button>`;
}
function hojaRespaldo() {
  const R2 = E.respaldo || {};
  if (R2.estado === 'error') return `<div class="sh-head"><h3>Descargar respaldo</h3><button class="x" data-a="cerrar" aria-label="Cerrar">✕</button></div>
    <p class="centro">No se pudieron leer tus cortes. Revisa la señal e inténtalo de nuevo.</p><button class="btn dark" data-a="respaldo">Reintentar</button>`;
  const listo = R2.estado === 'listo';
  const opc = (k, t, n, txt) => `<button class="opcion" data-a="bajar" data-v="${k}" ${listo ? '' : 'disabled'}><b>${ic.bajar} ${t}${listo ? ` · ${n}` : ''}</b><span>${txt}</span></button>`;
  return `<div class="sh-head"><div><h3>Descargar respaldo</h3><div class="sub">${listo ? 'Elige qué guardar. Se abre en Excel o Google Sheets.' : 'Juntando tus datos…'}</div></div><button class="x" data-a="cerrar" aria-label="Cerrar">✕</button></div>
    ${opc('cortes', 'Cortes', listo ? `${R2.nCortes} en total` : '', 'Fecha, cliente, servicio, pago, total y minutos de cada corte cobrado.')}
    ${opc('clientes', 'Clientes', listo ? `${R2.nClientes} fichas` : '', 'Nombre, teléfono, Instagram, cuántos cortes, lo que debe y su corte.')}
    <p class="sub centro">Guárdalo en Archivos, Drive o mándatelo por WhatsApp. Hazlo una vez al mes.</p>`;
}
async function prepararRespaldo() {
  E.respaldo = { estado: 'cargando' };
  try {
    // Todos los cortes, no solo los de los últimos meses que usa la pantalla.
    const s = await getDocs(R('visitas'));
    const visitas = s.docs.map((d) => d.data());
    if (E.sheet !== 'respaldo') return;
    E.respaldo = { estado: 'listo', nCortes: visitas.length, nClientes: Object.keys(E.clientes).length,
      cortes: csvCortes(visitas, E.clientes), clientes: csvClientes(E.clientes) };
  } catch (e) { console.error('respaldo', e); E.respaldo = { estado: 'error' }; }
  E.forzar = true; render();
}
// En iPhone se usa "Compartir" (deja guardar en Archivos o mandar por WhatsApp); en el resto, descarga normal.
// Va directo desde el toque del botón: Safari no deja compartir si antes hubo que esperar a la red.
function bajarArchivo(tipo) {
  const R2 = E.respaldo; if (!R2 || R2.estado !== 'listo') return;
  const nombre = `bvndito-${tipo}-${hoyISO()}.csv`, blob = new Blob([R2[tipo]], { type: 'text/csv;charset=utf-8' });
  const iphone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const descargar = () => {
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    avisa('Respaldo descargado', nombre);
  };
  let file = null;
  try { file = new File([blob], nombre, { type: 'text/csv' }); } catch (e) { file = null; }
  if (iphone && file && navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: nombre }).then(() => avisa('Respaldo listo', nombre))
      .catch((e) => { if (e && e.name !== 'AbortError') descargar(); });
  } else descargar();
}
function guardarPrecios() {
  const r = revisarFormPrecios(E.form);
  if (r.error) {
    E.form.mal = r.error; E.focoTras = `[data-in="pr-${r.error}"]`;
    const t = (CAMPOS_PRECIO.find(([k]) => k === r.error) || [])[1] || 'Un precio';
    avisa(`Revisa: ${t}`, r.error === 'basico' || r.error === 'completo' ? 'Escribe un monto mayor a $0' : 'Escribe solo el monto, ej: 12000', true);
    E.forzar = true; render(); return;
  }
  aplicarPrecios(r.precios); // se ve al tiro, aunque no haya señal
  setDoc(ref('config', 'precios'), { ...r.precios, cambiado: Date.now() }).catch(fallo);
  E.sheet = null; E.form = {}; avisa('Precios guardados', `Básico ${pesos(r.precios.basico)} · Completo ${pesos(r.precios.completo)}`);
}

/* ---------- v5: horario, bloqueos e Instagram automático ---------- */
// Estado del bot para mostrar: conectado o no, encendido o no, y el último problema si hay.
function estadoIG() {
  const g = E.bot.ig || {}, conectado = !!g.usuario;
  const corto = !conectado ? 'Sin conectar' : `${E.bot.activo ? 'Encendido' : 'Apagado'} · @${g.usuario}${g.error ? ' · revisar' : ''}`;
  return { conectado, corto, usuario: g.usuario || '', error: g.error || '' };
}
function hojaHorario() {
  const f = E.form;
  return `<div class="sh-head"><div><h3>Horario de atención</h3><div class="sub">El bot de Instagram solo ofrece horas dentro de este horario.</div></div><button class="x" data-a="cerrar" aria-label="Cerrar">✕</button></div>
    <div class="hdias">${ORDEN_SEMANA.map((i) => { const d = f.h[i]; return `<div class="hdia ${f.mal === i ? 'mal' : ''}">
      <button class="hnom ${d.on ? 'on' : ''}" data-a="h-dia" data-i="${i}" role="switch" aria-checked="${d.on}"><span class="sw ${d.on ? 'on' : ''}"></span>${NOMBRES_DIA[i]}</button>
      ${d.on ? `<span class="hhoras"><input class="inp" type="time" step="900" data-in="h-a" data-i="${i}" value="${d.a}" aria-label="${NOMBRES_DIA[i]}: abre"><span>a</span><input class="inp" type="time" step="900" data-in="h-b" data-i="${i}" value="${d.b}" aria-label="${NOMBRES_DIA[i]}: cierra"></span>` : '<span class="sub">Cerrado</span>'}</div>`; }).join('')}</div>
    <button class="btn" data-a="h-guardar">Guardar horario</button>
    <button class="link" data-a="h-base">Volver al de siempre (lunes a sábado, 11 a 20)</button>`;
}
function guardarHorario() {
  const r = revisarFormHorario(E.form.h);
  if (r.error != null) { E.form.mal = r.error; avisa(`Revisa el ${NOMBRES_DIA[r.error].toLowerCase()}`, 'Tiene que cerrar al menos una hora después de abrir', true); E.forzar = true; render(); return; }
  E.horario = r.dias.slice();
  setDoc(ref('config', 'horario'), { dias: r.dias, cambiado: Date.now() }).catch(fallo);
  E.sheet = null; E.form = {}; avisa('Horario guardado', resumenHorario(r.dias));
}
function hojaBloqueo() {
  const f = E.form;
  return `<div class="sh-head"><div><h3>Bloquear ${f.fecha === hoyISO() ? 'hoy' : fechaLarga(f.fecha)}</h3><div class="sub">Instagram no ofrece estas horas. Lo que ya tienes agendado sigue igual.</div></div><button class="x" data-a="cerrar" aria-label="Cerrar">✕</button></div>
    <div class="segc" style="grid-template-columns:1fr 1fr"><button class="${f.todo ? 'on' : ''}" data-a="bq-todo" data-v="1">Todo el día</button><button class="${f.todo ? '' : 'on'}" data-a="bq-todo" data-v="0">Unas horas</button></div>
    ${f.todo ? '' : `<div class="dos"><label class="campo ${f.mal === 'desde' ? 'mal' : ''}"><span>Desde</span><input class="inp" type="time" step="900" data-in="bq-desde" value="${f.desde}"></label>
      <label class="campo ${f.mal === 'hasta' ? 'mal' : ''}"><span>Hasta</span><input class="inp" type="time" step="900" data-in="bq-hasta" value="${f.hasta}"></label></div>`}
    <input class="inp" data-in="bq-nota" value="${esc(f.nota)}" placeholder="Motivo (opcional), ej: médico" autocomplete="off" aria-label="Motivo">
    <button class="btn" data-a="bq-guardar">${ic.candado} Bloquear</button>`;
}
function guardarBloqueo() {
  const r = revisarBloqueo(E.form);
  if (r.error) { E.form.mal = r.error; avisa(r.error === 'hasta' ? 'Revisa la hora de término' : 'Revisa la hora de inicio', 'Tiene que terminar después de empezar', true); E.forzar = true; render(); return; }
  const b = r.bloqueo, id = nuevoId('bloqueos');
  E.bloqueos = [...E.bloqueos, { id, ...b }]; // se ve al tiro, aunque no haya señal
  setDoc(ref('bloqueos', id), { ...b, creado: Date.now() }).catch(fallo);
  const dentro = citasDentro(b, E.citas);
  E.sheet = null; E.form = {};
  avisa(b.todoElDia ? 'Día bloqueado' : `Bloqueado de ${b.desde} a ${b.hasta}`,
    dentro.length ? `Ojo: ya tienes a ${dentro.map((c) => primerNombre(cli(c.cl).n)).join(', ')} agendado` : 'Instagram no va a ofrecer esas horas');
}
function hojaBloqVer() {
  const x = E.bloqueos.find((y) => y.id === E.bloqSel); if (!x) { E.sheet = null; return ''; }
  return `<div class="sh-head"><div><h3>${x.todoElDia ? 'Día bloqueado' : 'Horas bloqueadas'}</h3><div class="sub">${fechaLarga(x.fecha)} · ${textoBloqueo(x)}${x.nota ? ` · ${esc(x.nota)}` : ''}</div></div><button class="x" data-a="cerrar" aria-label="Cerrar">✕</button></div>
    <p class="sub" style="margin:0;font-size:14.5px">Mientras esté bloqueado, el bot de Instagram no ofrece ${x.todoElDia ? 'horas ese día' : 'esas horas'}.</p>
    <button class="btn dark" data-a="bloq-quitar" data-id="${x.id}">Quitar bloqueo</button><button class="link" data-a="cerrar">Dejarlo así</button>`;
}
// Inicio de sesión unificado de Meta (app "Bvndito Bot"): el barbero entra con su Instagram y acepta;
// Meta lo devuelve al bot (función "instagram"), que guarda la conexión. En "state" va el código de la barbería.
function linkConectarIG() {
  return 'https://www.facebook.com/dialog/oauth?' + new URLSearchParams({
    client_id: '2148355209120513', config_id: '1849435449517798', display: 'popup',
    override_default_response_type: 'true', response_type: 'code', prompt: 'login', state: E.b || '',
    redirect_uri: 'https://southamerica-west1-bvndito-cuts.cloudfunctions.net/instagram',
  });
}
function hojaInstagram() {
  const s = estadoIG(), f = E.form, g = E.bot.ig || {};
  // Se compara con lo que había antes de pegar el token (los relojes del teléfono y del servidor no siempre calzan).
  const revisando = !!E.igRevisando && (g.revisado || 0) === E.igRevisando.antes && Date.now() - E.igRevisando.desde < 90000;
  const estado = revisando ? `<div class="clock"><span>Revisando el token con Instagram…</span></div>`
    : s.conectado ? `<div class="clock"><span style="color:var(--green)">● Conectado</span><b style="color:var(--ink)">@${esc(s.usuario)}</b></div>`
      : `<div class="clock"><span>Todavía no está conectado a tu Instagram</span></div>`;
  return `<div class="sh-head"><div><h3>Instagram automático</h3><div class="sub">Responde solo tus mensajes: horas libres, precios y agendar.</div></div><button class="x" data-a="cerrar" aria-label="Cerrar">✕</button></div>
    ${estado}${s.error && !revisando ? `<p class="ig-error">${esc(s.error)}</p>` : ''}
    ${s.conectado ? '' : `<button class="btn dark" data-a="ig-meta">${ic.ig} Conectar mi Instagram</button>
    <p class="sub" style="margin:0">Entras con tu Instagram, aceptas, y vuelves con un ✅. Antes acepta la invitación de evaluador de <b>Bvndito Bot</b> (Instagram → Configuración → Apps y sitios web).</p>`}
    <button class="sw-row" data-a="ig-activo" role="switch" aria-checked="${!!E.bot.activo}"><b>${ic.ig}Responder solo</b><span class="sw ${E.bot.activo ? 'on' : ''}"></span></button>
    <div class="ig-como">Cuando alguien te escribe, el bot espera unos segundos y responde. Si tú le escribes en persona a alguien, el bot no se mete en ese chat por 6 horas. Lo que agenda aparece en Hoy con el ícono de Instagram.</div>
    <label class="campo"><span>Datos de transferencia (el bot se los da a quien quiera transferir)</span><textarea class="inp" rows="3" data-in="ig-transf" placeholder="Ej: Banco Estado, cuenta RUT 12.345.678-9, Juan Pérez">${esc(f.transf)}</textarea></label>
    <button class="sw-row" data-a="ig-multa" role="switch" aria-checked="${E.bot.multaCancelar !== false}"><b>Cobrar ${pesos(MULTA)} si cancela por Instagram</b><span class="sw ${E.bot.multaCancelar !== false ? 'on' : ''}"></span></button>
    <button class="btn" data-a="ig-guardar">Guardar</button>
    <button class="mini-link" style="text-align:left" data-a="ig-avanzado">${f.avanzado ? '− Ocultar conexión' : '+ Conectar la cuenta (lo hace Fabián)'}</button>
    ${f.avanzado ? `<label class="campo"><span>Token de acceso de Instagram (de Meta for Developers)</span><textarea class="inp mono-txt" rows="3" data-in="ig-token" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Pega aquí el token completo">${esc(f.token)}</textarea></label>
      <button class="btn dark" data-a="ig-conectar">Conectar</button>
      <p class="sub">El token se guarda donde la app no lo puede volver a leer: solo lo usa el servidor del bot.</p>` : ''}`;
}
function conectarIG() {
  const t = String(E.form.token || '').trim();
  if (t.length < 20 || /\s/.test(t)) { avisa('Ese token no se ve bien', 'Cópialo completo, sin espacios', true); return; }
  E.igRevisando = { antes: (E.bot.ig && E.bot.ig.revisado) || 0, desde: Date.now() };
  setTimeout(() => { E.forzar = true; render(); }, 91000); // si el servidor no contesta, deja de decir "revisando"
  setDoc(ref('privado', 'instagram'), { token: t, ts: Date.now() }).catch(fallo);
  E.form.token = ''; E.form.avanzado = false; E.forzar = true; render();
}

/* ---------- Hojas ---------- */
function hoja() {
  if (!E.sheet) return '';
  let body = '';
  if (E.sheet === 'cobro') {
    const cur = enCurso(); if (!cur) { E.sheet = null; return ''; }
    const c = cli(cur.cl), k = E.cobro, seg = elapsed(cur);
    const total = precio(k.serv, k.extras) + (k.debe ? (c.debe || 0) : 0);
    body = `<div class="sh-head"><h3>Cobrar a ${esc(primerNombre(c.n))}</h3><button class="x" data-a="cerrar" aria-label="Cerrar">✕</button></div>
      <div class="clock"><span class="pau">${ic.pausa}Reloj detenido · tiempo del corte</span><span class="t">${fmt(seg)}</span></div>
      ${seg < MIN_VALIDO * 60 ? preguntaMinutos(seg, k) : ''}
      <div class="fld"><span class="cap">Servicio</span><div class="segc" style="grid-template-columns:1fr 1fr">${Object.entries(SERV).map(([key, s]) => `<button class="${k.serv === key ? 'on' : ''}" data-a="serv" data-v="${key}">${s.n}<small>${pesos(s.p)}</small></button>`).join('')}</div></div>
      <div class="fld"><span class="cap">Extras</span><div class="tog">${Object.entries(EXTRA).map(([key, x]) => `<button class="${k.extras.includes(key) ? 'on' : ''}" data-a="extra" data-v="${key}">+ ${x.n} ${pesos(x.p)}</button>`).join('')}
        ${c.debe ? `<button class="${k.debe ? 'on' : ''}" data-a="debe">+ Lo que debía ${pesos(c.debe)}</button>` : ''}</div></div>
      <div class="fld"><span class="cap">Pago</span><div class="segc" style="grid-template-columns:repeat(3,1fr)">${Object.entries(PAGO).map(([key, n]) => `<button class="${k.pago === key ? 'on' : ''}" data-a="pago" data-v="${key}">${n}</button>`).join('')}</div></div>
      <label class="fotobox ${k.foto ? 'ok' : ''}"><input type="file" accept="image/*" capture="environment" class="vis-hidden" data-file="cobro">
        ${k.foto ? `<span class="thumb"><img src="${k.thumb}" alt=""></span><span><b>Foto lista</b><span>Toca para cambiarla</span></span>` : `<span class="camico">${ic.cam}</span><span><b>${k.subiendo ? 'Preparando foto…' : 'Sacar foto del corte'}</b><span>Para recordarlo la próxima vez</span></span>`}</label>
      <div class="total"><span class="sub">Total</span><b>${pesos(total)}</b></div>
      <button class="btn" data-a="confirmar" ${k.subiendo ? 'disabled' : ''}>Confirmar ${pesos(total)}</button>
      <button class="link" data-a="cerrar">Falta retocar algo</button>`;
  }
  if (E.sheet === 'novino') {
    const cita = E.citas.find((x) => x.id === E.nv); if (!cita) { E.sheet = null; return ''; }
    const c = cli(cita.cl);
    body = `<div class="sh-head"><h3>¿${esc(primerNombre(c.n))} no vino?</h3><button class="x" data-a="cerrar" aria-label="Cerrar">✕</button></div>
      <p class="sub" style="margin:0;font-size:14.5px">Se marca en rojo en la barra del día y se le anotan ${pesos(MULTA)} para su próximo corte.</p>
      <button class="sw-row" data-a="ig" role="switch" aria-checked="${E.avisarIG}"><b>${ic.ig}Avisarle por Instagram</b><span class="sw ${E.avisarIG ? 'on' : ''}"></span></button>
      ${E.avisarIG ? `<div class="dm"><div class="bub">${esc(mensajeNoVino(c, cita))}</div><small>${c.ig ? `El mensaje se copia y se abre el perfil de @${esc(c.ig)}: toca "Mensaje" y pégalo.` : 'El mensaje se copia y tú lo pegas en su chat de Instagram. Si guardas su Instagram en la ficha, se abre solo.'}</small></div>` : ''}
      <button class="btn red" data-a="confirmar-nv">Sí, no vino</button><button class="link" data-a="cerrar">Cancelar</button>`;
  }
  if (E.sheet === 'nueva') {
    const f = E.form, hoy = hoyISO();
    body = `<div class="sh-head"><h3>Agregar hora</h3><button class="x" data-a="cerrar" aria-label="Cerrar">✕</button></div>
      <div class="fld"><span class="cap">Cliente</span><input class="inp" data-in="n-nombre" value="${esc(f.nombre)}" placeholder="Nombre" autocomplete="off" autocapitalize="words" aria-label="Nombre del cliente">
        <div class="sugs" data-sugs>${sugerencias()}</div>
        <input class="inp" data-in="n-tel" value="${esc(f.tel)}" placeholder="Teléfono (opcional)" inputmode="tel" aria-label="Teléfono"></div>
      <div class="fld"><span class="cap">Día</span><div class="segc" style="grid-template-columns:repeat(3,1fr)">
        <button class="${f.fecha === hoy ? 'on' : ''}" data-a="n-dia" data-v="${hoy}">Hoy</button><button class="${f.fecha === sumarDias(hoy, 1) ? 'on' : ''}" data-a="n-dia" data-v="${sumarDias(hoy, 1)}">Mañana</button>
        <button class="${f.fecha > sumarDias(hoy, 1) || f.fecha < hoy ? 'on' : ''}" data-a="n-otro">Otro día</button></div>
        ${f.otro ? `<input class="inp" type="date" data-in="n-fecha" value="${f.fecha}" min="${hoy}" aria-label="Fecha">` : ''}</div>
      <div class="fld"><span class="cap">Hora</span><input class="inp" type="time" step="900" data-in="n-hora" value="${f.hora}" aria-label="Hora">
        <span class="sub tomadas" data-tomadas>${textoTomadas(f.fecha)}</span></div>
      <div class="fld"><span class="cap">Servicio</span><div class="segc" style="grid-template-columns:1fr 1fr">${Object.entries(SERV).map(([key, s]) => `<button class="${f.serv === key ? 'on' : ''}" data-a="n-serv" data-v="${key}">${s.n}<small>${pesos(s.p)}</small></button>`).join('')}</div></div>
      ${f.choque ? avisoChoque(f) : '<button class="btn" data-a="guardar-nueva">Agregar</button>'}`;
  }
  if (E.sheet === 'cliente') {
    const f = E.form;
    body = `<div class="sh-head"><h3>Nuevo cliente</h3><button class="x" data-a="cerrar" aria-label="Cerrar">✕</button></div>
      <input class="inp" data-in="c-nombre" value="${esc(f.nombre)}" placeholder="Nombre" autocapitalize="words" autocomplete="off" aria-label="Nombre">
      <input class="inp" data-in="c-tel" value="${esc(f.tel)}" placeholder="Teléfono (opcional)" inputmode="tel" aria-label="Teléfono">
      <button class="btn" data-a="guardar-cliente">Guardar</button>`;
  }
  if (E.sheet === 'cita') {
    const cita = E.citas.find((x) => x.id === E.citaSel); if (!cita) { E.sheet = null; return ''; }
    const c = cli(cita.cl), s = SERV[cita.serv] || SERV.basico, esHoy = cita.fecha === hoyISO(), abierta = cita.est === 'pendiente' || cita.est === 'llego';
    const f = E.form;
    body = `<div class="sh-head"><div><h3>${esc(c.n)}</h3><div class="sub">${fechaLarga(cita.fecha)} · ${cita.h} · ${s.n}</div></div><button class="x" data-a="cerrar" aria-label="Cerrar">✕</button></div>
      ${cita.origen === 'ig' || cita.nota ? `<div class="clock"><span>${cita.origen === 'ig' ? `${ic.ig}Agendó por Instagram` : 'Nota'}</span>${cita.nota ? `<b class="nota-cita">${esc(cita.nota)}</b>` : ''}</div>` : ''}
      ${cita.est === 'listo' ? (f.corr ? formCorreccion(f) : `<div class="clock"><span>${cita.min} min${cita.minManual ? ' (a mano)' : ''} · ${PAGO[cita.pago] || ''}</span><b style="color:var(--ink);font-size:20px">${pesos(cita.total)}</b></div>
          <button class="btn dark" data-a="co-abrir">Corregir cobro</button>`) : ''}
      ${cita.est === 'novino' ? `<div class="clock"><span>No vino</span><span>se le anotaron ${pesos(MULTA)}</span></div>` : ''}
      ${cita.est === 'llego' ? `<div class="clock"><span style="color:var(--green)">● Llegó ${cita.llego}</span><span>${cita.sinHora ? 'sin hora' : ''}</span></div>` : ''}
      ${abierta && esHoy && !enCurso() ? `<button class="btn" data-a="empezar" data-id="${cita.id}">Empezar corte</button>` : ''}
      ${abierta && f.editH ? `<div class="fld"><span class="cap">Nueva hora</span><div class="dos"><input class="inp" type="date" data-in="e-fecha" value="${f.fecha}" aria-label="Día"><input class="inp" type="time" step="900" data-in="e-hora" value="${f.hora}" aria-label="Hora"></div>
          <div class="segc" style="grid-template-columns:1fr 1fr">${Object.entries(SERV).map(([key, x]) => `<button class="${f.serv === key ? 'on' : ''}" data-a="e-serv" data-v="${key}">${x.n}</button>`).join('')}</div>
          ${f.choque ? avisoChoque(f) : '<button class="btn dark" data-a="guardar-hora">Guardar cambios</button>'}</div>`
        : abierta ? `<button class="btn dark" data-a="cambiar-hora">Cambiar hora o servicio</button>` : ''}
      <button class="btn dark" data-a="ficha" data-k="${cita.cl}">Ver ficha de ${esc(primerNombre(c.n))}</button>
      ${abierta && esHoy ? `<button class="link" data-a="novino" data-id="${cita.id}">No vino</button>` : ''}
      ${(cita.est !== 'encurso' || cita.fecha !== hoyISO()) && cita.est !== 'listo' ? `<button class="link red" data-a="quitar">${E.quitar ? 'Toca otra vez para quitarla' : 'Quitar de la agenda'}</button>` : ''}
      ${cita.est === 'listo' && !f.corr ? `<button class="link red" data-a="anular">${E.anular ? 'Toca otra vez para anular el cobro' : 'Anular cobro'}</button>` : ''}`;
  }
  if (E.sheet === 'proxima') { body = hojaProxima(); if (!body) return ''; }
  if (E.sheet === 'portada') {
    const k = E.ficha, c = cli(k), fs = fotosDe(k);
    body = `<div class="sh-head"><h3>Foto principal</h3><button class="x" data-a="cerrar" aria-label="Cerrar">✕</button></div>
      ${fs.length > 1 ? `<div class="fld"><span class="cap">Elegir otra de sus fotos</span><div class="fgrid">${fs.map((f, i) => `<button class="ft ${i === 0 ? 'sel' : ''}" data-a="foto-principal" data-k="${k}" data-id="${f.id}"><img src="${f.data}" alt="" draggable="false"><span class="lbl ${i === 0 ? 'oro' : ''}">${i === 0 ? 'Actual' : fechaCorta(f.fecha)}</span></button>`).join('')}</div></div>` : ''}
      <button class="btn" data-a="foto-agregar">${ic.cam} Sacar o subir una foto nueva</button>
      ${fs.length ? `<button class="btn dark" data-a="ver" data-k="${k}" data-i="0">Ver en grande</button>` : ''}
      <p class="sub centro">La foto nueva queda como principal de ${esc(primerNombre(c.n))}.</p>`;
  }
  if (E.sheet === 'foto') {
    const k = E.ficha, fs = fotosDe(k), i = fs.findIndex((f) => f.id === E.fotoSel), f = fs[i];
    if (!f) { E.sheet = null; return ''; }
    body = `<div class="sh-head"><div><h3>Foto del ${fechaCorta(f.fecha)}</h3><div class="sub">${i === 0 ? 'Es la principal' : `Posición ${i + 1} de ${fs.length}`}</div></div><button class="x" data-a="cerrar" aria-label="Cerrar">✕</button></div>
      <div class="hoja-foto"><img src="${f.data}" alt="" draggable="false"></div>
      ${i > 0 ? `<button class="btn" data-a="foto-principal" data-k="${k}" data-id="${f.id}">Dejar como principal</button>` : ''}
      <button class="btn dark" data-a="foto-reemplazar" data-k="${k}" data-id="${f.id}">Cambiar por otra foto</button>
      <button class="btn dark" data-a="ver" data-k="${k}" data-i="${i}">Ver en grande</button>
      <button class="link red" data-a="foto-borrar" data-k="${k}" data-id="${f.id}">Borrar foto</button>`;
  }
  if (E.sheet === 'borrar') {
    const k = E.borrarK, c = E.clientes[k]; if (!c) { E.sheet = null; return ''; }
    const nc = E.citas.filter((y) => y.cl === k && y.est === 'pendiente' && y.fecha >= hoyISO()).length;
    body = `<div class="sh-head"><h3>¿Qué hacemos con ${esc(primerNombre(c.n))}?</h3><button class="x" data-a="cerrar" aria-label="Cerrar">✕</button></div>
      ${c.oculto ? `<button class="opcion" data-a="mostrar" data-k="${k}"><b>Mostrar de nuevo</b><span>Vuelve a aparecer en la lista de clientes.</span></button>`
        : `<button class="opcion" data-a="ocultar" data-k="${k}"><b>Ocultar</b><span>Sale de la lista. Sus cortes siguen contando en Mis números y vuelve solo si regresa.${nc ? ` Su hora agendada se mantiene.` : ''}</span></button>`}
      <button class="opcion red" data-a="borrar-todo" data-k="${k}"><b>Borrar todo</b>
        <span>Se borran su ficha, fotos, horas${nc ? ` (tiene ${nc} agendada${nc === 1 ? '' : 's'})` : ''} y cortes. Mis números baja. No se puede deshacer.</span></button>
      <button class="link" data-a="cerrar">Cancelar</button>`;
    if (E.confirmar) body = `<div class="sh-head"><h3>¿Borrar a ${esc(c.n)}?</h3><button class="x" data-a="cerrar" aria-label="Cerrar">✕</button></div>
      <p class="sub" style="margin:0;font-size:14.5px">Se borra todo: ficha, fotos, horas${nc ? ` (${nc} agendada${nc === 1 ? '' : 's'})` : ''} y cortes. No se puede deshacer.</p>
      <button class="btn red" data-a="borrar-todo" data-k="${k}">Sí, borrar</button>
      <button class="btn dark" data-a="borrar-no">No</button>`;
  }
  if (E.sheet === 'precios') body = hojaPrecios();
  if (E.sheet === 'respaldo') body = hojaRespaldo();
  if (E.sheet === 'horario') body = hojaHorario();
  if (E.sheet === 'bloqueo') body = hojaBloqueo();
  if (E.sheet === 'bloq-ver') { body = hojaBloqVer(); if (!body) return ''; }
  if (E.sheet === 'instagram') body = hojaInstagram();
  if (E.sheet === 'fusion') {
    const F = E.fus, de = cli(F.de);
    if (!E.clientes[F.de]) { E.sheet = null; return ''; }
    if (F.a && E.clientes[F.a]) {
      const a = cli(F.a), nom = F.nombre || a.n;
      body = `<div class="sh-head"><h3>Juntar en una sola ficha</h3><button class="x" data-a="cerrar" aria-label="Cerrar">✕</button></div>
        <p class="sub" style="margin:0;font-size:14.5px">Se juntan horas, cortes, fotos, deuda y datos de contacto de <b>${esc(de.n)}</b> y <b>${esc(a.n)}</b>. Queda una sola ficha.</p>
        <div class="fld"><span class="cap">Nombre que queda</span><div class="segc" style="grid-template-columns:1fr 1fr">${[a.n, de.n].map((n) => `<button class="${n === nom ? 'on' : ''}" data-a="fus-nombre" data-v="${esc(n)}">${esc(n)}</button>`).join('')}</div></div>
        <button class="btn" data-a="fus-ok">Juntar fichas</button><button class="link" data-a="fus-volver">Elegir otro cliente</button>`;
    } else {
      body = `<div class="sh-head"><div><h3>${F.modo === 'duda' ? `¿Quién es «${esc(de.n)}»?` : `Juntar a ${esc(primerNombre(de.n))} con…`}</h3>
          <div class="sub">${F.modo === 'duda' ? 'Toca a la persona que ya tienes anotada.' : 'Elige la otra ficha de la misma persona.'}</div></div><button class="x" data-a="cerrar" aria-label="Cerrar">✕</button></div>
        <label class="search">${ic.lupa}<input data-in="fus-q" placeholder="Buscar" value="${esc(F.q)}" autocomplete="off" autocapitalize="off" autocorrect="off" aria-label="Buscar cliente"></label>
        <div class="fus-lista" data-fus>${listaFusion()}</div>`;
    }
  }
  return `<div class="dim" data-a="cerrar-fondo"><div class="sheet" role="dialog" aria-modal="true"><span class="handle"></span>${body}</div></div>`;
}
function listaFusion() {
  const F = E.fus, q = normal(F.q), de = cli(F.de);
  const ks = Object.values(E.clientes).filter((c) => c.id !== F.de && coincide(c, q))
    .map((c) => ({ c, p: parecido(de.n, [c.n, ...arr(c.alias)]) })).sort((a, b) => b.p - a.p || a.c.n.localeCompare(b.c.n)).slice(0, 40);
  if (!ks.length) return '<p class="centro">Nadie con ese nombre.</p>';
  return ks.map(({ c }) => `<button class="cli" data-a="fus-elegir" data-k="${c.id}">${c.thumb ? `<span class="thumb"><img src="${c.thumb}" alt=""></span>` : '<span class="thumb none">—</span>'}
    <span class="nomb"><b>${esc(c.n)}</b><span class="sub">${c.vis ? `${c.vis} visita${c.vis === 1 ? '' : 's'}` : 'Primera vez'}${c.tel ? ' · ' + esc(c.tel) : ''}${c.oculto ? ' · oculto' : ''}</span></span><span class="ch">›</span></button>`).join('');
}
const mensajeNoVino = (c, cita) => `Hola ${primerNombre(c.n)}, no alcanzaste a llegar a tu hora de hoy a las ${cita.h}. Como dice nuestra política, se suman ${pesos(MULTA)} a tu próximo corte. Cuando quieras, agenda de nuevo por aquí.`;
function sugerencias() {
  const q = normal(E.form.nombre);
  if (!q || E.form.cl) return '';
  return Object.values(E.clientes).filter((c) => normal(c.n).includes(q)).slice(0, 6)
    .map((c) => `<button data-a="sug" data-k="${c.id}">${esc(c.n)}</button>`).join('');
}

function visor() {
  if (!E.viewer) return '';
  const k = E.viewer.k, c = cli(k), fs = Array.isArray(E.fotos[k]) ? E.fotos[k] : [];
  const i = Math.min(E.viewer.i, Math.max(0, fs.length - 1)), f = fs[i];
  const img = f ? `<img src="${f.data}" alt="Corte del ${fechaCorta(f.fecha)}">` : c.thumb ? `<img src="${c.thumb}" alt="">` : 'Cargando fotos…';
  return `<div class="viewer" role="dialog"><div class="sh-head"><div><div class="nm" style="font-size:20px">${esc(c.n)}</div><div class="sub">${f ? 'Corte del ' + fechaCorta(f.fecha) : ''}</div></div><button class="x" data-a="cerrar-visor" aria-label="Cerrar">✕</button></div>
    <div class="big">${img}</div>
    ${fs.length > 1 ? `<div class="strip">${fs.map((x, j) => `<button class="${j === i ? 'on' : ''}" data-a="vi" data-i="${j}"><img src="${x.data}" alt="${fechaCorta(x.fecha)}" draggable="false"></button>`).join('')}</div>` : ''}
    ${f ? `<div class="vacc">${i > 0 ? `<button data-a="foto-principal" data-k="${k}" data-id="${f.id}">${ic.estrella0}Principal</button>` : `<span class="es-ppal">${ic.estrella}Principal</span>`}
      <button data-a="foto-reemplazar" data-k="${k}" data-id="${f.id}">${ic.cam}Cambiar</button><button class="red" data-a="foto-borrar" data-k="${k}" data-id="${f.id}">✕ Borrar</button></div>` : ''}
    ${(c.corte || []).length ? spec(c) : ''}</div>`;
}

function urlQR() {
  const base = location.href.split(/[?#]/)[0].replace(/[^/]*$/, '');
  return `${base}llegue.html?p=${E.p}${EMU ? '&emu=1' : ''}`;
}
function pantallaQR() {
  if (!E.qr) return '';
  let dibujo = '<p>Preparando el código…</p>';
  if (E.p && typeof window.qrcode === 'function') { const q = window.qrcode(0, 'M'); q.addData(urlQR()); q.make(); dibujo = q.createSvgTag({ cellSize: 8, margin: 0, scalable: true }); }
  else if (E.p) dibujo = '<p>Se necesita señal la primera vez para dibujar el código.</p>';
  return `<div class="qrfull" role="dialog"><div class="logo"><img src="iconos/icon-192.png" alt=""></div><span class="marca">BVNDITO CUTSSS</span>
    <h3>Escanea para avisar<br>que llegaste</h3><div class="qr" data-qr-url="${E.p ? esc(urlQR()) : ''}">${dibujo}</div>
    <p>Apunta la cámara de tu celular al código.</p>
    <button class="listo" data-a="cerrar-qr">Listo</button></div>`;
}

/* ---------- Pantallas de entrada ---------- */
function pantalla(titulo, texto, extra = '') {
  return `<div class="scr"><div class="pantalla">${mono.replace('class="mono"', 'class="mono" style="width:76px;height:76px;margin:0 auto"')}<h1>${titulo}</h1><p>${texto}</p>${extra}</div></div>`;
}

function vista() {
  if (E.fase === 'sinConfig') return pantalla('Falta conectar la base de datos', 'Esta copia de la app todavía no tiene su proyecto de Firebase. Fabián lo agrega en js/config.js.');
  if (E.fase === 'bienvenida') return pantalla('Falta tu link', 'Abre el link que te mandó Fabián. Si lo tienes copiado, pégalo aquí:',
    `<input class="inp" data-in="link" placeholder="Pega aquí el link" autocomplete="off" aria-label="Link"><button class="btn" data-a="pegar-link">Entrar</button>`);
  if (E.fase === 'error') return pantalla('No se pudo conectar', 'La primera vez se necesita señal. Revisa el wifi o los datos y vuelve a abrir la app.', `<button class="btn dark" data-a="recargar">Reintentar</button>`);
  if (E.fase === 'cargando') return pantalla('Bvndito Cutsss', 'Cargando tu agenda…');
  const pant = { hoy: vistaHoy, foco: vistaFoco, clientes: vistaClientes, ficha: vistaFicha, numeros: vistaNumeros }[E.screen] || vistaHoy;
  const html = pant();
  const tab = E.screen === 'ficha' ? (E.from === 'foco' ? 'hoy' : E.from) : E.screen;
  const nav = E.screen === 'foco' ? '' : `<nav class="nav">${[['hoy', 'Hoy', ic.hoy], ['clientes', 'Clientes', ic.cli], ['numeros', 'Mis números', ic.num]].map(([k, n, i]) => `<button class="${tab === k ? 'on' : ''}" data-a="tab" data-v="${k}">${i}${n}</button>`).join('')}</nav>`;
  const fab = E.screen === 'hoy' ? `<button class="fab" data-a="nueva" aria-label="Agregar hora">${ic.mas}</button>` : '';
  const toast = E.toast ? `<div class="toast ${E.deshacer ? 'con-accion' : ''}" role="status"><span class="ok ${E.toast[2] ? 'mal' : ''}">${E.toast[2] ? '!' : '✓'}</span><div>${esc(E.toast[0])}<span>${esc(E.toast[1])}</span></div>${E.deshacer ? '<button class="undo" data-a="deshacer">Deshacer</button>' : ''}</div>` : '';
  const ver = E.screen === 'numeros' ? `<p class="ver">Bvndito Cutsss · ${VERSION_APP}</p>` : '';
  return `<div class="scr">${html}${ver}</div>${fab}${nav}${hoja()}${visor()}${pantallaQR()}${toast}`;
}

/* ---------- Dibujar ---------- */
let ultimaPantalla = '', ultimaHoja = '', pendiente = false;
function render() {
  const a = document.activeElement;
  if (a && root.contains(a) && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && a.type !== 'file' && !E.forzar) { pendiente = true; return; }
  // Mientras el dedo arrastra una foto o desliza un cliente no se redibuja (cortaría el gesto).
  if (E.gesto) { pendiente = true; return; }
  E.forzar = false; pendiente = false;
  const scr = root.querySelector('.scr'), y = scr ? scr.scrollTop : 0;
  const sh = root.querySelector('.sheet'), sy = sh ? sh.scrollTop : 0;
  const clave = E.fase + E.screen + E.ficha + E.dia;
  root.innerHTML = vista();
  if (clave === ultimaPantalla) { const s2 = root.querySelector('.scr'); if (s2) s2.scrollTop = y; }
  if (E.sheet && E.sheet === ultimaHoja) { const h2 = root.querySelector('.sheet'); if (h2) h2.scrollTop = sy; }
  ultimaPantalla = clave; ultimaHoja = E.sheet;
  if (E.focoTras) { const el = root.querySelector(E.focoTras); E.focoTras = null; if (el) el.focus(); }
}
let cuadro = 0;
const pedirRender = () => { if (!cuadro) cuadro = requestAnimationFrame(() => { cuadro = 0; render(); }); };
root.addEventListener('focusout', () => setTimeout(() => { const a = document.activeElement; if (pendiente && !(a && root.contains(a) && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA'))) render(); }, 450));

/* ---------- Acciones ---------- */
const horaSugerida = () => { const d = new Date(); d.setMinutes(0); d.setHours(d.getHours() + 1); return hhmm(d); };

function act(a, d) {
  const cur = enCurso();
  switch (a) {
    case 'tab': E.screen = d.v; E.editNota = false; E.editFotos = false; E.swAbierto = null; if (d.v === 'hoy') E.dia = hoyISO(); break;
    case 'dia': E.dia = d.v === '0' ? hoyISO() : sumarDias(E.dia, +d.v); break;
    case 'inst-ok': guardarLocal('bv_inst', '1'); break;
    case 'compactar': { const c = E.citas.find((x) => x.id === d.id); if (c) E.cmp[c.id] = !(E.cmp[c.id] ?? (c.est !== 'llego')); break; }
    case 'empezar': {
      if (cur && cur.id !== d.id) { avisa(`Termina primero a ${primerNombre(cli(cur.cl).n)}`, 'Hay un corte en curso'); return; }
      cambiar('citas', d.id, { est: 'encurso', run: { acc: 0, desde: Date.now() }, inicio: Date.now() });
      E.sheet = null; E.screen = 'foco'; E.cobro = null; break; }
    case 'foco': E.screen = 'foco'; break;
    case 'pausa': if (cur) cambiar('citas', cur.id, { run: { acc: elapsed(cur), desde: null } }); break;
    case 'play': if (cur) cambiar('citas', cur.id, { run: { acc: elapsed(cur), desde: Date.now() } }); break;
    case 'cobrar': {
      if (!cur) return;
      if (corriendo(cur)) cambiar('citas', cur.id, { run: { acc: elapsed(cur), desde: null } });
      const c = cli(cur.cl);
      if (!E.cobro || E.cobro.id !== cur.id) E.cobro = { id: cur.id, serv: cur.serv || 'basico', extras: [], pago: 'efectivo', foto: null, thumb: null, debe: !!c.debe };
      E.sheet = 'cobro'; break; }
    case 'serv': E.cobro.serv = d.v; break;
    case 'extra': { const e = E.cobro.extras, i = e.indexOf(d.v); i < 0 ? e.push(d.v) : e.splice(i, 1); break; }
    case 'debe': E.cobro.debe = !E.cobro.debe; break;
    case 'pago': E.cobro.pago = d.v; break;
    case 'confirmar': confirmarCobro(cur); return;
    case 'novino': E.nv = d.id; E.sheet = 'novino'; break;
    case 'ig': E.avisarIG = !E.avisarIG; break;
    case 'confirmar-nv': {
      const cita = E.citas.find((x) => x.id === E.nv); if (!cita) break;
      const c = cli(cita.cl);
      let copiado = false;
      if (E.avisarIG && navigator.clipboard) { navigator.clipboard.writeText(mensajeNoVino(c, cita)).catch(() => {}); copiado = true; }
      if (E.avisarIG && c.ig) window.open(`https://instagram.com/${encodeURIComponent(c.ig)}`, '_blank', 'noopener');
      const b = writeBatch(db);
      b.set(ref('citas', cita.id), { est: 'novino' }, { merge: true });
      b.set(ref('clientes', cita.cl), { debe: (c.debe || 0) + MULTA }, { merge: true });
      b.commit().catch(fallo);
      E.sheet = null;
      avisa(`${c.n} no vino`, copiado ? 'Mensaje copiado: pégalo en su chat de Instagram' : `Se le anotaron ${pesos(MULTA)}`);
      return; }
    case 'qr': E.qr = true; break;
    case 'cerrar-qr': E.qr = false; break;
    case 'cerrar': E.sheet = null; E.quitar = false; E.anular = false; E.prox = null; break;
    case 'ver': E.viewer = { k: d.k, i: +(d.i || 0) }; E.sheet = null; cargarFotos(d.k); break;
    case 'vi': E.viewer.i = +d.i; break;
    case 'cerrar-visor': E.viewer = null; break;
    case 'ficha': if (E.screen !== 'ficha') E.from = E.screen; E.ficha = d.k; E.screen = 'ficha'; E.editNota = false; E.editFotos = false; E.sheet = null; E.viewer = null; E.swAbierto = null; cargarFotos(d.k); break;
    case 'back': E.screen = E.from; E.editFotos = false; break;
    case 'editar': {
      const c = cli(E.ficha), corte = arr(c.corte).map((x) => ({ k: x.k, v: x.v }));
      E.form = { n: c.n, tel: c.tel || '', ig: c.ig || '', email: c.email || '', cumple: c.cumple || '', refe: c.refe || '', notas: c.notas || '',
        corte: corte.length ? corte : [{ k: '', v: '' }] };
      E.form.mas = !!(c.email || c.cumple || c.refe || c.notas);
      E.editNota = true; E.editFotos = false; break; }
    case 'cancelar-nota': E.editNota = false; break;
    case 'f-parte': { const f = E.form, i = f.corte.length; const vacia = f.corte.findIndex((x) => !x.k && !x.v);
      if (vacia >= 0) { f.corte[vacia].k = d.v; E.focoTras = `[data-in="${d.v ? 'f-v' : 'f-k'}"][data-i="${vacia}"]`; }
      else { f.corte.push({ k: d.v, v: '' }); E.focoTras = `[data-in="${d.v ? 'f-v' : 'f-k'}"][data-i="${i}"]`; }
      break; }
    case 'f-quitar': E.form.corte.splice(+d.i, 1); if (!E.form.corte.length) E.form.corte.push({ k: '', v: '' }); break;
    case 'f-mas': E.form.mas = !E.form.mas; break;
    case 'guardar-nota': {
      const f = E.form, n = capitalizar(f.n), c = cli(E.ficha);
      if (!n) { avisa('Falta el nombre', 'Escribe el nombre del cliente', true); return; }
      const email = (f.email || '').trim();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { avisa('Ese correo no se ve bien', 'Revísalo o déjalo vacío', true); return; }
      const datos = { n, tel: f.tel.trim(), ig: igLimpio(f.ig), email, cumple: f.cumple || '', refe: capitalizar(f.refe || ''), notas: (f.notas || '').trim(),
        corte: f.corte.map((x) => ({ k: capitalizar(x.k), v: x.v.trim() })).filter((x) => x.k && x.v) };
      // Si le cambia el nombre, el anterior queda como alias: así el QR lo sigue reconociendo.
      if (normal(c.n) !== normal(n)) datos.alias = [...new Set([...arr(c.alias), normal(c.n)])].filter((x) => x && x !== normal(n));
      cambiar('clientes', E.ficha, datos);
      E.editNota = false; avisa('Ficha guardada', n); return; }
    case 'fav': {
      const c = E.clientes[d.k]; if (!c) break;
      cambiar('clientes', d.k, { fav: !c.fav }); E.swAbierto = null;
      avisa(c.fav ? `★ ${primerNombre(c.n)} es favorito` : `${primerNombre(c.n)} ya no es favorito`, c.fav ? 'Aparece arriba en Clientes' : ''); return; }
    case 'filtro': E.filtro = d.v; E.swAbierto = null; break;
    case 'orden': { const i = ORDENES.findIndex((o) => o[0] === E.orden); E.orden = ORDENES[(i + 1) % ORDENES.length][0]; break; }
    case 'pista-ok': guardarLocal('bv_pista_sw', '1'); break;
    case 'borrar-cli': E.borrarK = d.k; E.confirmar = false; E.sheet = 'borrar'; E.swAbierto = null; break;
    case 'ocultar': {
      const k = d.k, c = cli(k); cambiar('clientes', k, { oculto: true }); E.sheet = null;
      if (E.screen === 'ficha' && E.ficha === k) E.screen = 'clientes';
      avisa(`${primerNombre(c.n)} quedó oculto`, 'Está en el filtro "Ocultos"', false, () => { cambiar('clientes', k, { oculto: false }); });
      return; }
    case 'mostrar': cambiar('clientes', d.k, { oculto: false }); E.sheet = null; avisa(`${primerNombre(cli(d.k).n)} vuelve a la lista`, ''); return;
    case 'borrar-todo': if (!E.confirmar) { if (enSilla(d.k)) { avisa('Está en la silla', 'Termina su corte primero', true); return; } E.confirmar = true; break; } borrarTodo(d.k); return;
    case 'borrar-no': E.confirmar = false; break;
    case 'deshacer': { const f = E.deshacer; E.deshacer = null; E.toast = null; clearTimeout(toastT); if (f) f(); break; }
    case 'portada': if (!fotosDe(E.ficha).length && E.fotos[E.ficha] !== 'cargando') { elegirFoto({ tipo: 'agregar', k: E.ficha }); return; } E.sheet = 'portada'; break;
    case 'foto-agregar': elegirFoto({ tipo: 'agregar', k: E.ficha }); E.sheet = null; break;
    case 'foto-reemplazar': elegirFoto({ tipo: 'reemplazar', k: d.k, id: d.id }); E.sheet = null; break;
    case 'foto-principal': hacerPrincipal(d.k, d.id); E.sheet = null; if (E.viewer) E.viewer.i = 0; avisa('Foto principal cambiada', cli(d.k).n); return;
    case 'foto-borrar': borrarFoto(d.k, d.id); E.sheet = null; return;
    case 'editar-fotos': E.editFotos = !E.editFotos; E.editNota = false; break;
    case 'fusionar': E.fus = { de: E.ficha, modo: 'ficha', q: '', a: null, nombre: null }; E.sheet = 'fusion'; break;
    case 'duda-otro': E.fus = { de: d.k, modo: 'duda', q: '', a: null, nombre: null }; E.sheet = 'fusion'; break;
    case 'fus-elegir':
      if (E.fus.modo === 'duda') { const a = d.k; E.sheet = null; confirmarDuda(E.fus.de, a); return; }
      E.fus.a = d.k; E.fus.nombre = cli(d.k).n; break;
    case 'fus-nombre': E.fus.nombre = d.v; break;
    case 'fus-volver': E.fus.a = null; break;
    case 'fus-ok': { const F = E.fus; E.sheet = null; fusionar(F.de, F.a, F.nombre || cli(F.a).n, true); return; }
    case 'duda-si': confirmarDuda(cli((E.citas.find((x) => x.id === d.id) || {}).cl).id, d.k); return;
    case 'duda-nuevo': {
      const k = d.k; cambiar('clientes', k, { prov: false });
      E.citas.filter((y) => y.cl === k && y.dudas).forEach((y) => cambiar('citas', y.id, { dudas: null }));
      avisa(`${primerNombre(cli(k).n)} quedó como cliente nuevo`, ''); return; }
    case 'perdonar': cambiar('clientes', E.ficha, { debe: 0 }); break;
    case 'per': E.per = d.v; break;
    case 'nueva': {
      const c = d.k ? cli(d.k) : null;
      E.form = { nombre: c ? c.n : '', tel: c ? (c.tel || '') : '', cl: c ? c.id : null, fecha: E.screen === 'hoy' && E.dia >= hoyISO() ? E.dia : hoyISO(), hora: horaSugerida(), serv: 'basico', otro: false };
      E.form.otro = E.form.fecha > sumarDias(hoyISO(), 1);
      E.sheet = 'nueva'; break; }
    case 'sug': { const c = cli(d.k); Object.assign(E.form, { nombre: c.n, tel: c.tel || '', cl: c.id }); break; }
    case 'n-dia': E.form.fecha = d.v; E.form.otro = false; limpiarChoque(); break;
    case 'n-otro': E.form.otro = true; if (E.form.fecha <= sumarDias(hoyISO(), 1)) E.form.fecha = sumarDias(hoyISO(), 2); limpiarChoque(); break;
    case 'n-serv': E.form.serv = d.v; break;
    case 'guardar-nueva': guardarNueva(); return;
    case 'nuevo-cliente': E.form = { nombre: '', tel: '' }; E.sheet = 'cliente'; break;
    case 'guardar-cliente': {
      const n = capitalizar(E.form.nombre); if (!n) { avisa('Falta el nombre', '', true); return; }
      const ya = buscarCliente(n, E.form.tel);
      const id = ya ? ya.id : nuevoId('clientes');
      if (!ya) cambiar('clientes', id, { n, tel: E.form.tel.trim(), corte: [], vis: 0, creado: Date.now() });
      else { if (ya.oculto) cambiar('clientes', id, { oculto: false }); avisa(`${ya.n} ya estaba anotado`, 'Te muestro su ficha'); }
      E.sheet = null; E.from = 'clientes'; E.ficha = id; E.screen = 'ficha'; break; }
    case 'cita': E.citaSel = d.id; E.sheet = 'cita'; E.quitar = false; E.anular = false; E.form = {}; break;
    case 'cambiar-hora': { const c = E.citas.find((x) => x.id === E.citaSel); E.form = { editH: true, fecha: c.fecha, hora: c.h, serv: c.serv || 'basico' }; break; }
    case 'e-serv': E.form.serv = d.v; break;
    case 'guardar-hora': guardarHora(); return;
    /* v3 */
    case 'choque-si': { const f = E.form; if (f.choque) f.aunqueChoque = true; f.choque = null; if (E.sheet === 'nueva') guardarNueva(); else guardarHora(); return; }
    case 'choque-no': E.form.choque = null; E.focoTras = E.sheet === 'nueva' ? '[data-in="n-hora"]' : '[data-in="e-hora"]'; break;
    case 'recordar': recordar(d.id); break;
    case 'prox': {
      const P = E.prox; if (!P) break;
      const c = cli(P.cl);
      E.form = { nombre: c.n, tel: c.tel || '', cl: P.cl, fecha: d.v, hora: P.h, serv: P.serv || 'basico', otro: d.v > sumarDias(hoyISO(), 1) };
      E.prox = null; E.sheet = 'nueva'; break; }
    case 'prox-no': E.prox = null; E.sheet = null; break;
    case 'co-abrir': {
      const c = E.citas.find((x) => x.id === E.citaSel); if (!c) break;
      E.form = { corr: true, serv: c.serv || 'basico', extras: arr(c.extras).slice(), pago: c.pago || 'efectivo', total: c.total ?? precio(c.serv, c.extras), min: c.min ?? '' };
      E.anular = false; break; }
    case 'co-serv': E.form.serv = d.v; E.form.total = precio(E.form.serv, E.form.extras); break;
    case 'co-extra': { const e = E.form.extras, i = e.indexOf(d.v); i < 0 ? e.push(d.v) : e.splice(i, 1); E.form.total = precio(E.form.serv, e); break; }
    case 'co-pago': E.form.pago = d.v; break;
    case 'co-cancelar': E.form = {}; break;
    case 'co-guardar': guardarCorreccion(); return;
    case 'anular': if (!E.anular) { E.anular = true; break; } E.anular = false; anularCobro(E.citaSel); return;
    case 'min-manual': if (E.cobro) E.cobro.minManual = +d.v; break;
    case 'quitar': {
      if (!E.quitar) { E.quitar = true; break; }
      setDoc(ref('citas', E.citaSel), { est: 'quitada' }, { merge: true }).catch(fallo);
      E.sheet = null; E.quitar = false; avisa('Hora quitada de la agenda', ''); return; }
    case 'pegar-link': {
      const v = (E.form.link || '').trim(), m = v.match(/[?&]b=([A-Za-z0-9]+)/), b = m ? m[1] : v;
      if (!codigoOk(b)) { avisa('Ese link no sirve', 'Copia el link completo que te mandó Fabián', true); return; }
      guardarLocal('bv_llave', b); location.href = location.pathname + '?b=' + b + (EMU ? '&emu=1' : ''); return; }
    case 'recargar': location.reload(); return;
    /* v4 */
    case 'precios': { const P = preciosActuales(); E.form = {}; Object.keys(P).forEach((k) => { E.form[k] = String(P[k]); }); E.sheet = 'precios'; break; }
    case 'precios-base': E.form = {}; Object.keys(PRECIOS_BASE).forEach((k) => { E.form[k] = String(PRECIOS_BASE[k]); }); break;
    case 'guardar-precios': guardarPrecios(); return;
    case 'respaldo': E.sheet = 'respaldo'; prepararRespaldo(); break;
    case 'bajar': bajarArchivo(d.v); return;
    /* v5: avisos del bot */
    case 'av-ok': quitarAviso(d.id); break;
    case 'av-todos': E.avisos.map((x) => x.id).forEach(quitarAviso); avisa('Avisos vistos', ''); return;
    case 'av-ver': { const x = E.avisos.find((y) => y.id === d.id); if (x && x.fecha) { E.dia = x.fecha; E.screen = 'hoy'; } quitarAviso(d.id); break; }
    case 'av-perdonar': {
      const x = E.avisos.find((y) => y.id === d.id);
      if (x && x.cl && E.clientes[x.cl]) { const c = cli(x.cl); cambiar('clientes', x.cl, { debe: Math.max(0, (c.debe || 0) - MULTA) }); avisa(`No se le cobra a ${primerNombre(c.n)}`, `Se le quitaron ${pesos(MULTA)}`); }
      quitarAviso(d.id); return; }
    /* v5: bloqueos */
    case 'bloquear': E.form = { fecha: E.dia, todo: false, desde: '15:00', hasta: '17:00', nota: '', mal: null }; E.sheet = 'bloqueo'; break;
    case 'bq-todo': E.form.todo = d.v === '1'; E.form.mal = null; break;
    case 'bq-guardar': guardarBloqueo(); return;
    case 'bloq-ver': E.bloqSel = d.id; E.sheet = 'bloq-ver'; break;
    case 'bloq-quitar': {
      const id = d.id; E.bloqueos = E.bloqueos.filter((x) => x.id !== id);
      deleteDoc(ref('bloqueos', id)).catch(fallo); E.sheet = null; avisa('Bloqueo quitado', 'Instagram puede volver a ofrecer esas horas'); return; }
    /* v5: horario */
    case 'horario': E.form = { h: formHorario(E.horario), mal: null }; E.sheet = 'horario'; break;
    case 'h-dia': { const x = E.form.h[+d.i]; if (x) x.on = !x.on; E.form.mal = null; break; }
    case 'h-base': E.form.h = formHorario(HORARIO_BASE); E.form.mal = null; break;
    case 'h-guardar': guardarHorario(); return;
    /* v5: Instagram automático */
    case 'instagram': E.form = { transf: E.bot.transferencia || '', token: '', avanzado: !estadoIG().conectado }; E.sheet = 'instagram'; break;
    case 'ig-activo': {
      if (!estadoIG().conectado && !E.bot.activo) { avisa('Primero hay que conectar tu Instagram', 'Lo hace Fabián una sola vez', true); return; }
      const v = !E.bot.activo; E.bot = { ...E.bot, activo: v };
      setDoc(ref('config', 'bot'), { activo: v }, { merge: true }).catch(fallo);
      avisa(v ? 'Instagram automático encendido' : 'Instagram automático apagado', v ? 'El bot responde tus mensajes' : 'Respondes tú, como antes'); return; }
    case 'ig-multa': { const v = E.bot.multaCancelar === false; E.bot = { ...E.bot, multaCancelar: v }; setDoc(ref('config', 'bot'), { multaCancelar: v }, { merge: true }).catch(fallo); break; }
    case 'ig-guardar': {
      const t = String(E.form.transf || '').trim().slice(0, 300); E.bot = { ...E.bot, transferencia: t };
      setDoc(ref('config', 'bot'), { transferencia: t }, { merge: true }).catch(fallo);
      E.sheet = null; avisa('Guardado', t ? 'El bot ya tiene tus datos de transferencia' : ''); return; }
    case 'ig-avanzado': E.form.avanzado = !E.form.avanzado; break;
    case 'ig-conectar': conectarIG(); return;
    case 'ig-meta': location.href = linkConectarIG(); return;
    default: return;
  }
  E.forzar = true; render();
}

function guardarNueva() {
  const f = E.form, n = capitalizar(f.nombre);
  if (!n) { avisa('Falta el nombre', 'Escribe a quién le agendas', true); return; }
  if (!/^\d{2}:\d{2}$/.test(f.hora || '')) { avisa('Falta la hora', 'Elige a qué hora viene', true); return; }
  const ch = f.aunqueChoque ? null : choqueCon(f.fecha, f.hora, null);
  if (ch) { f.choque = ch.id; E.forzar = true; render(); return; } // primero avisa; guarda solo con "Agendar igual"
  const b = writeBatch(db);
  let id = f.cl;
  if (!id) { const ya = buscarCliente(n, f.tel); if (ya) id = ya.id; }
  if (!id) { id = nuevoId('clientes'); b.set(ref('clientes', id), { n, tel: (f.tel || '').trim(), corte: [], vis: 0, creado: Date.now() }); }
  else {
    if (f.tel && !cli(id).tel) b.set(ref('clientes', id), { tel: f.tel.trim() }, { merge: true });
    if (cli(id).oculto) b.set(ref('clientes', id), { oculto: false }, { merge: true }); // vuelve a la lista
  }
  b.set(ref('citas', nuevoId('citas')), { fecha: f.fecha, h: f.hora, cl: id, serv: f.serv, est: 'pendiente', creado: Date.now() });
  b.commit().catch(fallo);
  E.sheet = null; E.screen = 'hoy'; E.dia = f.fecha;
  avisa(`Agendado: ${primerNombre(n)}`, `${f.fecha === hoyISO() ? 'Hoy' : fechaLarga(f.fecha)} · ${f.hora}`);
}

function confirmarCobro(cur) {
  if (!cur || !E.cobro) return;
  const c = cli(cur.cl), k = E.cobro, seg = elapsed(cur);
  // Si el reloj marcó menos de MIN_VALIDO y el barbero dijo cuánto duró, vale lo que dijo.
  const manual = seg < MIN_VALIDO * 60 ? minutosManuales(k.minManual) : null;
  const min = manual || Math.max(1, Math.round(seg / 60)), marca = manual ? { minManual: true } : {};
  const total = precio(k.serv, k.extras) + (k.debe ? (c.debe || 0) : 0);
  const b = writeBatch(db);
  b.set(ref('citas', cur.id), { est: 'listo', total, pago: k.pago, serv: k.serv, extras: k.extras, min, ...marca, run: { acc: seg, desde: null }, fin: Date.now() }, { merge: true });
  b.set(ref('visitas', nuevoId('visitas')), { fecha: cur.fecha, cl: cur.cl, n: c.n, serv: k.serv, total, pago: k.pago, min, ...marca, extras: k.extras, cita: cur.id });
  const cambios = { vis: (c.vis || 0) + 1, ult: cur.fecha };
  if (k.debe) cambios.debe = 0;
  if (k.foto) cambios.thumb = k.thumb;
  b.set(ref('clientes', cur.cl), cambios, { merge: true });
  if (k.foto) { const ahora = Date.now(); b.set(ref('fotos', nuevoId('fotos')), { cl: cur.cl, fecha: cur.fecha, data: k.foto, mini: k.thumb, creado: ahora, orden: -ahora }); }
  b.commit().catch(fallo);
  delete E.fotos[cur.cl];
  E.sheet = null; E.cobro = null; E.screen = 'hoy'; E.dia = hoyISO();
  // ¿Cuándo vuelve? Solo si no tiene ya otra hora agendada.
  if (!tieneHoraFutura(cur.cl, cur.id)) {
    const fechas = [...E.visitas.filter((v) => v.cl === cur.cl).map((v) => v.fecha), c.ult, cur.fecha];
    E.prox = { cl: cur.cl, h: redondearCuarto(cur.h), serv: k.serv, sug: fechaSugerida(cur.fecha, fechas), desde: cur.fecha };
    E.sheet = 'proxima';
  }
  avisa(`${c.n} · ${pesos(total)}`, `${min} min${manual ? ' (a mano)' : ''} · ${PAGO[k.pago]}${k.foto ? ' · foto guardada' : ''}`);
}

/* ---------- v3: acciones ---------- */
// 1. Choque de horas. Cambiar el día o la hora borra el "Agendar igual" anterior.
function limpiarChoque() { if (E.form) { delete E.form.aunqueChoque; E.form.choque = null; } }
function guardarHora() {
  const f = E.form, id = E.citaSel, cita = E.citas.find((x) => x.id === id);
  if (!cita) { E.sheet = null; return; }
  if (!/^\d{2}:\d{2}$/.test(f.hora || '')) { avisa('Falta la hora', 'Elige a qué hora viene', true); return; }
  const ch = f.aunqueChoque ? null : choqueCon(f.fecha, f.hora, id);
  if (ch) { f.choque = ch.id; E.forzar = true; render(); return; }
  const datos = { fecha: f.fecha, h: f.hora, serv: f.serv };
  if (cita.recordado && (cita.fecha !== f.fecha || cita.h !== f.hora)) datos.recordado = null; // el recordatorio era para la hora vieja
  cambiar('citas', id, datos);
  E.sheet = null; avisa('Hora cambiada', `${fechaLarga(f.fecha)} · ${f.hora}`);
}

// 2. Recordatorio. window.open tiene que ir dentro del toque o Safari lo bloquea.
function recordar(id) {
  const cita = E.citas.find((x) => x.id === id); if (!cita) return;
  const c = cli(cita.cl), msg = mensajeRecordatorio(c.n, cita.fecha, cita.h, hoyISO()), w = numWhatsApp(c.tel);
  if (w) window.open(`https://wa.me/${w}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
  else if (c.ig) {
    if (navigator.clipboard) navigator.clipboard.writeText(msg).catch(() => {});
    window.open(`https://instagram.com/${encodeURIComponent(c.ig)}`, '_blank', 'noopener');
    avisa('Mensaje copiado', `Pégalo en el chat de @${c.ig}`);
  } else return;
  cambiar('citas', id, { recordado: true });
}

// 4. Corregir o anular un cobro. La visita se busca por su cita; si no hay señal, se usa la copia local.
async function visitasDeCita(id) {
  try {
    const s = await getDocs(query(R('visitas'), where('cita', '==', id)));
    return s.docs.map((d) => ({ ref: d.ref, datos: d.data() }));
  } catch (e) {
    console.error('visitas de la cita', e);
    return E.visitas.filter((v) => v.cita === id).map(({ id: vid, ...datos }) => ({ ref: ref('visitas', vid), datos }));
  }
}
async function guardarCorreccion() {
  const id = E.citaSel, f = E.form, cita = E.citas.find((x) => x.id === id);
  if (!cita || cita.est !== 'listo') return;
  const total = Math.round(Number(f.total)), min = Math.round(Number(f.min));
  if (String(f.total ?? '').trim() === '' || !Number.isFinite(total) || total < 0) { avisa('Revisa el total', 'Escribe cuánto cobraste', true); return; }
  if (!Number.isFinite(min) || min < 1 || min > 600) { avisa('Revisa los minutos', 'Escribe cuánto duró el corte', true); return; }
  const datos = { total, serv: f.serv, extras: f.extras.slice(), pago: f.pago, min };
  cambiar('citas', id, datos); // no toca la deuda ni las visitas del cliente
  E.sheet = null; E.form = {};
  avisa('Cobro corregido', `${pesos(total)} · ${PAGO[f.pago]} · ${min} min`);
  const vs = await visitasDeCita(id);
  const L = lotes(); vs.forEach((v) => L('set', v.ref, datos, { merge: true }));
  L.fin().catch(fallo);
}
async function anularCobro(id) {
  const cita = E.citas.find((x) => x.id === id); if (!cita || cita.est !== 'listo') return;
  const k = cita.cl, c = cli(k), visAntes = c.vis || 0;
  E.sheet = null;
  const vs = await visitasDeCita(id);
  // Copia para "Deshacer". La foto del corte no se toca.
  const copia = { est: 'listo', total: cita.total ?? null, pago: cita.pago ?? null, min: cita.min ?? null, minManual: cita.minManual ?? null };
  const vacia = { est: 'llego', total: null, pago: null, min: null, minManual: null };
  const L = lotes();
  vs.forEach((v) => L('delete', v.ref));
  L('set', ref('citas', id), vacia, { merge: true });
  L('set', ref('clientes', k), { vis: Math.max(0, visAntes - 1) }, { merge: true });
  L.fin().catch(fallo);
  Object.assign(cita, vacia);
  if (E.clientes[k]) E.clientes[k].vis = Math.max(0, visAntes - 1);
  avisa('Cobro anulado', `${primerNombre(c.n)} vuelve a "Llegó". La foto se queda.`, false, () => {
    const D = lotes();
    vs.forEach((v) => D('set', v.ref, v.datos));
    D('set', ref('citas', id), copia, { merge: true });
    D('set', ref('clientes', k), { vis: visAntes }, { merge: true });
    D.fin().catch(fallo);
    const ct = E.citas.find((x) => x.id === id); if (ct) Object.assign(ct, copia);
    if (E.clientes[k]) E.clientes[k].vis = visAntes;
    E.forzar = true; render();
  });
}

async function fotoElegida(tipo, file) {
  try {
    E.cobro.subiendo = true; E.forzar = true; render();
    const [foto, mini] = await Promise.all([comprimir(file, 1000, 0.72), comprimir(file, 240, 0.7)]);
    Object.assign(E.cobro, { foto, thumb: mini, subiendo: false });
  } catch (e) { if (E.cobro) E.cobro.subiendo = false; avisa('No se pudo usar esa foto', 'Prueba con otra', true); }
  E.forzar = true; render();
}

async function cargarFotos(k) {
  if (Array.isArray(E.fotos[k]) || E.fotos[k] === 'cargando') return;
  E.fotos[k] = 'cargando';
  try {
    const s = await getDocs(query(R('fotos'), where('cl', '==', k)));
    E.fotos[k] = s.docs.map((x) => Object.assign({ id: x.id }, x.data())).sort((a, b) => ordenFoto(a) - ordenFoto(b));
  } catch (e) { console.error(e); delete E.fotos[k]; }
  pedirRender();
}

/* ---------- Fotos de la ficha ---------- */
// La primera foto es la principal: la grande de arriba y la miniatura de la lista (campo "thumb" del cliente).
// Sin "capture": el iPhone deja elegir entre sacar foto o la galería.
const picker = document.createElement('input');
picker.type = 'file'; picker.accept = 'image/*'; picker.className = 'vis-hidden'; picker.setAttribute('aria-hidden', 'true');
document.body.appendChild(picker);
let pickerPara = null;
function elegirFoto(para) { pickerPara = para; picker.value = ''; picker.click(); }
picker.addEventListener('change', () => { const f = picker.files && picker.files[0], para = pickerPara; pickerPara = null; if (f && para) fotoNueva(para, f); });

async function fotoNueva(para, file) {
  const k = para.k;
  avisa('Preparando foto…', '');
  let data, mini;
  try { [data, mini] = await Promise.all([comprimir(file, 1000, 0.72), comprimir(file, 240, 0.7)]); }
  catch (e) { avisa('No se pudo usar esa foto', 'Prueba con otra', true); return; }
  if (!Array.isArray(E.fotos[k])) { delete E.fotos[k]; await cargarFotos(k); }
  const fs = fotosDe(k);
  if (para.tipo === 'reemplazar') {
    const f = fs.find((x) => x.id === para.id); if (!f) return;
    Object.assign(f, { data, mini });
    setDoc(ref('fotos', f.id), { data, mini }, { merge: true }).catch(fallo);
    if (fs[0] === f) syncThumb(k);
    avisa('Foto cambiada', cli(k).n);
  } else {
    const ahora = Date.now(), id = nuevoId('fotos');
    const f = { id, cl: k, fecha: hoyISO(), data, mini, creado: ahora, orden: -ahora };
    fs.unshift(f); E.fotos[k] = fs;
    const { id: _, ...datos } = f;
    setDoc(ref('fotos', id), datos).catch(fallo);
    syncThumb(k);
    avisa('Foto agregada', `Quedó como principal de ${primerNombre(cli(k).n)}`);
  }
  E.forzar = true; render();
}
// Deja la miniatura del cliente igual a su primera foto.
async function syncThumb(k) {
  const f = fotosDe(k)[0];
  let mini = null;
  if (f) { if (!f.mini) { try { f.mini = await comprimir(f.data, 240, 0.7); setDoc(ref('fotos', f.id), { mini: f.mini }, { merge: true }).catch(() => {}); } catch (e) { f.mini = null; } } mini = f.mini || null; }
  if (E.clientes[k] && E.clientes[k].thumb === mini) return;
  cambiar('clientes', k, { thumb: mini });
  pedirRender();
}
// Guarda el orden de todas sus fotos tal como están en pantalla.
function guardarOrden(k) {
  const L = lotes();
  fotosDe(k).forEach((f, n) => { f.orden = n; L('set', ref('fotos', f.id), { orden: n }, { merge: true }); });
  L.fin().catch(fallo);
  syncThumb(k);
}
function moverFoto(k, id, destId) {
  const fs = fotosDe(k), i = fs.findIndex((f) => f.id === id), j = fs.findIndex((f) => f.id === destId);
  if (i < 0 || j < 0 || i === j) return;
  const [f] = fs.splice(i, 1); fs.splice(j, 0, f);
  guardarOrden(k);
}
function hacerPrincipal(k, id) {
  const fs = fotosDe(k), i = fs.findIndex((f) => f.id === id); if (i <= 0) return;
  const [f] = fs.splice(i, 1); fs.unshift(f);
  guardarOrden(k);
}
function borrarFoto(k, id) {
  const fs = fotosDe(k), i = fs.findIndex((f) => f.id === id); if (i < 0) return;
  const [f] = fs.splice(i, 1);
  deleteDoc(ref('fotos', id)).catch(fallo);
  if (i === 0) syncThumb(k);
  if (E.viewer && E.viewer.k === k) { if (!fs.length) E.viewer = null; else E.viewer.i = Math.min(E.viewer.i, fs.length - 1); }
  if (!fs.length) E.editFotos = false;
  avisa('Foto borrada', '', false, () => {
    const lista = fotosDe(k); lista.splice(Math.min(i, lista.length), 0, f);
    const { id: _, ...datos } = f;
    setDoc(ref('fotos', f.id), datos).catch(fallo);
    if (i === 0) syncThumb(k);
    E.forzar = true; render();
  });
}

/* ---------- Juntar fichas, confirmar llegadas, borrar ---------- */
// Pasa todo lo de "de" a la ficha "a" y borra "de". El nombre que queda lo elige el barbero;
// los otros nombres quedan como alias para que el QR los siga reconociendo.
async function fusionar(de, a, nombre, irAFicha) {
  const D = E.clientes[de], A = E.clientes[a];
  if (!D || !A || de === a) return;
  avisa('Juntando fichas…', '');
  try {
    const [cs, vs, fs, vsA] = await Promise.all([
      getDocs(query(R('citas'), where('cl', '==', de))), getDocs(query(R('visitas'), where('cl', '==', de))),
      getDocs(query(R('fotos'), where('cl', '==', de))),
      nombre !== A.n ? getDocs(query(R('visitas'), where('cl', '==', a))) : Promise.resolve({ docs: [] }),
    ]);
    const L = lotes();
    cs.docs.forEach((d) => L('set', d.ref, { cl: a, dudas: null }, { merge: true }));
    vs.docs.forEach((d) => L('set', d.ref, { cl: a, n: nombre }, { merge: true }));
    vsA.docs.forEach((d) => L('set', d.ref, { n: nombre }, { merge: true }));
    fs.docs.forEach((d) => L('set', d.ref, { cl: a }, { merge: true }));
    const unir = (x, y) => [...new Set([...arr(x), ...arr(y)])];
    const notas = [A.notas, D.notas].filter(Boolean).filter((x, i, l) => l.indexOf(x) === i).join('\n');
    const fotosA = fotosDe(a).length || A.thumb;
    const datos = sinVacios({
      n: nombre, tel: A.tel || D.tel || '', ig: A.ig || D.ig || '', email: A.email || D.email || '', cumple: A.cumple || D.cumple || '',
      refe: A.refe || D.refe || '', notas, corte: arr(A.corte).length ? A.corte : arr(D.corte),
      vis: (A.vis || 0) + (D.vis || 0), ult: [A.ult, D.ult].filter(Boolean).sort().pop() || undefined, debe: (A.debe || 0) + (D.debe || 0),
      fav: !!(A.fav || D.fav), oculto: false, prov: false,
      alias: unir(unir(A.alias, D.alias), [normal(A.n), normal(D.n)]).filter((x) => x && x !== normal(nombre)),
      devs: unir(A.devs, D.devs), thumb: fotosA ? A.thumb || null : D.thumb || null,
      creado: Math.min(A.creado || Date.now(), D.creado || Date.now()),
    });
    L('set', ref('clientes', a), datos, { merge: true });
    L('delete', ref('clientes', de));
    L.fin().catch(fallo);
    delete E.fotos[a]; delete E.fotos[de];
    if (E.ficha === de || irAFicha) { E.ficha = a; if (E.screen === 'ficha' || irAFicha) { E.screen = 'ficha'; if (E.from === 'ficha') E.from = 'clientes'; } }
    cargarFotos(a).then(() => syncThumb(a));
    avisa('Fichas juntadas', nombre);
  } catch (e) { fallo(e); }
}
// "Es X": la persona que avisó por QR (ficha provisoria p) es el cliente a.
// Si a tenía hora hoy, esa hora queda como "llegó" y el aviso suelto se quita.
function confirmarDuda(p, a) {
  if (!p || !E.clientes[p] || !E.clientes[a]) return;
  const hoy = hoyISO(), suelta = E.citas.find((y) => y.cl === p && y.fecha === hoy && y.est === 'llego' && y.sinHora);
  const suya = citasDe(hoy).find((y) => y.cl === a && y.est === 'pendiente');
  if (suelta && suya) {
    cambiar('citas', suya.id, { est: 'llego', llego: suelta.llego || hhmm() });
    cambiar('citas', suelta.id, { est: 'quitada', dudas: null });
    E.citas = E.citas.filter((y) => y.id !== suelta.id);
  }
  fusionar(p, a, cli(a).n, E.screen === 'ficha');
}
const enSilla = (k) => { const c = enCurso(); return !!c && c.cl === k; };
async function borrarTodo(k) {
  const c = E.clientes[k]; if (!c) return;
  if (enSilla(k)) { avisa('Está en la silla', 'Termina su corte primero', true); return; }
  E.sheet = null; E.confirmar = false;
  if (E.screen === 'ficha' && E.ficha === k) E.screen = 'clientes';
  try {
    const snaps = await Promise.all(['citas', 'visitas', 'fotos'].map((col) => getDocs(query(R(col), where('cl', '==', k)))));
    const L = lotes();
    snaps.forEach((sn) => sn.docs.forEach((d) => L('delete', d.ref)));
    L('delete', ref('clientes', k));
    L.fin().catch(fallo);
    delete E.fotos[k];
    avisa(`${c.n} borrado`, 'Se borró su ficha, fotos, horas y cortes');
  } catch (e) { fallo(e); }
}

/* ---------- Eventos ---------- */
root.addEventListener('click', (e) => {
  // El toque que termina un gesto (deslizar, mantener presionado) no cuenta como toque.
  if (E.tragar) { E.tragar = false; e.preventDefault(); return; }
  const b = e.target.closest('[data-a]');
  // Con un cliente deslizado (X a la vista), tocar cualquier otra cosa lo cierra.
  if (E.swAbierto && !(b && b.dataset.a === 'borrar-cli')) { E.swAbierto = null; E.forzar = true; render(); return; }
  if (!b || !root.contains(b)) return;
  if (b.dataset.a === 'cerrar-fondo') { if (e.target === b) act('cerrar', {}); return; }
  act(b.dataset.a, b.dataset);
});
root.addEventListener('input', (e) => {
  const t = e.target, k = t.dataset.in; if (!k) return;
  const f = E.form;
  if (k === 'buscar') { E.q = t.value; root.querySelector('[data-lista]').innerHTML = listaClientes(); return; }
  if (k === 'link') f.link = t.value;
  if (k === 'n-nombre') { f.nombre = t.value; f.cl = null; const s = root.querySelector('[data-sugs]'); if (s) s.innerHTML = sugerencias(); }
  if (k === 'n-tel') f.tel = t.value;
  if (k === 'n-fecha') f.fecha = t.value || f.fecha;
  if (k === 'n-hora') f.hora = t.value;
  if (k === 'c-nombre') f.nombre = t.value;
  if (k === 'c-tel') f.tel = t.value;
  if (k === 'e-fecha') f.fecha = t.value || f.fecha;
  if (k === 'e-hora') f.hora = t.value;
  if (k === 'f-n') f.n = t.value;
  if (k === 'f-tel') f.tel = t.value;
  if (k === 'f-ig') f.ig = t.value;
  if (k === 'f-email') f.email = t.value;
  if (k === 'f-cumple') f.cumple = t.value;
  if (k === 'f-refe') f.refe = t.value;
  if (k === 'f-notas') f.notas = t.value;
  if (k === 'f-k' || k === 'f-v') { const i = +t.dataset.i; if (f.corte[i]) f.corte[i][k === 'f-k' ? 'k' : 'v'] = t.value; }
  if (k === 'fus-q' && E.fus) { E.fus.q = t.value; const l = root.querySelector('[data-fus]'); if (l) l.innerHTML = listaFusion(); }
  /* v3 */
  if (k === 'n-fecha') { const s = root.querySelector('[data-tomadas]'); if (s) s.textContent = textoTomadas(f.fecha); }
  if (['n-fecha', 'n-hora', 'e-fecha', 'e-hora'].includes(k)) { delete f.aunqueChoque; if (f.choque) { f.choque = null; pedirRender(); } }
  if (k === 'co-total') f.total = t.value;
  if (k === 'co-min') f.min = t.value;
  if (k === 'min-manual' && E.cobro) E.cobro.minManual = t.value;
  /* v4 */
  if (k.startsWith('pr-')) { f[k.slice(3)] = t.value; if (f.mal === k.slice(3)) { f.mal = null; t.closest('.campo').classList.remove('mal'); } }
  /* v5 */
  if ((k === 'h-a' || k === 'h-b') && f.h) { const x = f.h[+t.dataset.i]; if (x) x[k === 'h-a' ? 'a' : 'b'] = t.value; }
  if (k === 'bq-desde') f.desde = t.value;
  if (k === 'bq-hasta') f.hasta = t.value;
  if (k === 'bq-nota') f.nota = t.value;
  if (k === 'ig-transf') f.transf = t.value;
  if (k === 'ig-token') f.token = t.value;
});
// Un aviso del bot visto: se borra (así la lista no crece).
function quitarAviso(id) {
  E.avisos = E.avisos.filter((x) => x.id !== id);
  deleteDoc(ref('avisos', id)).catch(fallo);
}

/* ---------- Gestos ---------- */
// Deslizar un cliente: ← deja ver la X (borrar u ocultar), → marca o quita favorito.
// Fotos: mantener presionada una miniatura entra a "ordenar o borrar"; ahí se arrastran para ordenar.
const ABRE = 76, UMBRAL_FAV = 80;
let G = null;
const finGesto = () => { if (G && G.timer) clearTimeout(G.timer); G = null; if (E.gesto) { E.gesto = false; E.forzar = true; render(); } };
root.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  E.tragar = false;
  if (G) finGesto();
  const x = e.clientX, y = e.clientY;
  const fila = e.target.closest('.swi .cli');
  if (fila) { const k = fila.closest('.swi').dataset.sw; G = { tipo: 'sw', el: fila, sw: fila.closest('.swi'), k, x, y, base: E.swAbierto === k ? -ABRE : 0, modo: null, t: 0 }; return; }
  const ft = e.target.closest('[data-ft]');
  if (!ft || e.target.closest('.fx') || E.screen !== 'ficha' || E.sheet || E.viewer) return;
  if (E.editFotos && ft.classList.contains('ft')) {
    const tiles = [...root.querySelectorAll('.fgrid .ft[data-ft]')].map((t) => ({ id: t.dataset.ft, el: t, r: t.getBoundingClientRect() }));
    G = { tipo: 'arr', el: ft, id: ft.dataset.ft, x, y, tiles, dest: null, mov: false };
    try { ft.setPointerCapture(e.pointerId); } catch (_) { /* nada */ }
    return;
  }
  if (!E.editFotos) {
    G = { tipo: 'lp', x, y, timer: setTimeout(() => {
      if (!G || G.tipo !== 'lp') return;
      G = null; E.tragar = true; E.editFotos = true; E.editNota = false;
      if (navigator.vibrate) navigator.vibrate(12);
      E.forzar = true; render();
    }, 450) };
  }
});
root.addEventListener('pointermove', (e) => {
  if (!G) return;
  const dx = e.clientX - G.x, dy = e.clientY - G.y;
  if (G.tipo === 'lp') { if (Math.hypot(dx, dy) > 8) { clearTimeout(G.timer); G = null; } return; }
  if (G.tipo === 'sw') {
    if (!G.modo) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.3) { G.modo = 'h'; E.gesto = true; G.el.style.transition = 'none'; }
      else if (Math.abs(dy) > 10) { G = null; return; } else return;
    }
    const t = Math.max(-140, Math.min(140, G.base + dx)); G.t = t;
    G.el.style.transform = `translateX(${t}px)`;
    G.sw.classList.toggle('der', t > 0); G.sw.classList.toggle('listo-fav', t > UMBRAL_FAV);
    return;
  }
  if (G.tipo === 'arr') {
    if (!G.mov && Math.hypot(dx, dy) < 6) return;
    if (!G.mov) { G.mov = true; E.gesto = true; G.el.classList.add('arrastrando'); }
    G.el.style.transform = `translate(${dx}px, ${dy}px) scale(1.06)`;
    let mejor = null, dist = Infinity;
    for (const t of G.tiles) { const cx = t.r.left + t.r.width / 2, cy = t.r.top + t.r.height / 2, d = Math.hypot(e.clientX - cx, e.clientY - cy); if (d < dist) { dist = d; mejor = t; } }
    const dest = mejor && dist < mejor.r.width ? mejor.id : null;
    if (dest !== G.dest) { G.tiles.forEach((t) => t.el.classList.toggle('destino', t.id === dest && t.id !== G.id)); G.dest = dest; }
    e.preventDefault();
  }
}, { passive: false });
function soltar(e, cancelado) {
  if (!G) return;
  const g = G;
  if (g.tipo === 'lp') { clearTimeout(g.timer); G = null; return; }
  if (g.tipo === 'sw') {
    G = null;
    if (!g.modo) return; // fue un toque: lo maneja el click
    E.tragar = true; E.gesto = false;
    g.el.style.transition = ''; g.el.style.transform = '';
    if (!cancelado && g.t > UMBRAL_FAV) { E.swAbierto = null; act('fav', { k: g.k }); return; }
    E.swAbierto = !cancelado && g.t < -ABRE / 2 ? g.k : null;
    E.forzar = true; render(); return;
  }
  if (g.tipo === 'arr') {
    G = null; E.gesto = false;
    if (!g.mov) { if (!cancelado) { E.tragar = true; E.fotoSel = g.id; E.sheet = 'foto'; } E.forzar = true; render(); return; }
    E.tragar = true;
    if (!cancelado && g.dest && g.dest !== g.id) moverFoto(E.ficha, g.id, g.dest);
    E.forzar = true; render();
  }
}
root.addEventListener('pointerup', (e) => soltar(e, false));
root.addEventListener('pointercancel', (e) => soltar(e, true));
// Sin el menú del iPhone (guardar imagen, copiar) al mantener presionada una foto.
root.addEventListener('contextmenu', (e) => { if (e.target.closest('[data-ft], .hero, .thumb, .cli')) e.preventDefault(); });
root.addEventListener('change', (e) => {
  const t = e.target.dataset.file; if (!t || !e.target.files || !e.target.files[0]) return;
  fotoElegida(t, e.target.files[0]);
});

// Reloj: solo se actualizan los números, sin redibujar la pantalla.
setInterval(() => {
  if (E.fase !== 'app') return;
  const cur = enCurso();
  // Pasó la medianoche mirando el día que terminó: salta al día nuevo. Si estaba mirando otro día, no lo mueve.
  if (E.diaVisto && E.diaVisto !== hoyISO() && E.dia === E.diaVisto && E.screen === 'hoy') { E.dia = hoyISO(); pedirRender(); }
  E.diaVisto = hoyISO();
  if (!cur || !corriendo(cur)) return;
  const e = elapsed(cur);
  root.querySelectorAll(`[data-tm="${cur.id}"]`).forEach((x) => { x.textContent = fmt(e); });
  const ring = root.querySelector('[data-ring]');
  if (ring) {
    const C = 2 * Math.PI * 92; ring.setAttribute('stroke-dashoffset', (C * (1 - Math.min(1, e / (RESERVA_MIN * 60)))).toFixed(1));
    if (e > RESERVA_MIN * 60) { ring.setAttribute('stroke', '#ff5a4f'); const o = root.querySelector('[data-over]'); if (o) { o.textContent = 'pasó la hora reservada'; o.className = 'over'; } }
  }
}, 1000);

/* ---------- Llegadas desde el QR ---------- */
let oyendoLlegadas = false;
function unirse() {
  setDoc(doc(db, 'locales', E.p), { sello: E.b, duenos: arrayUnion(E.uid) }, { merge: true })
    .then(oirLlegadas)
    .catch((e) => { console.error('unirse', e); setTimeout(unirse, 15000); });
}
function oirLlegadas() {
  if (oyendoLlegadas) return; oyendoLlegadas = true;
  onSnapshot(collection(db, 'locales', E.p, 'llegadas'), (s) => { E.llegadas = s.docs; procesarLlegadas(); },
    (e) => { console.error('llegadas', e); oyendoLlegadas = false; setTimeout(oirLlegadas, 15000); });
}
// Cada aviso se convierte en cita con un id que sale del id del aviso ("ll" + id): si la app está abierta
// en dos lados (por ejemplo Safari y el ícono de inicio), los dos escriben el mismo documento y no se duplica.
function procesarLlegadas() {
  if (!E.cargado.clientes || !E.cargado.citas) return;
  for (const d of E.llegadas) {
    if (E.procesados.has(d.id)) continue;
    E.procesados.add(d.id);
    const b = writeBatch(db);
    const aviso = convertirLlegada(b, doc(db, 'locales', E.p, 'llegadas', d.id), d.data(), d.id);
    b.commit().catch((e) => { console.error('llegada', e); E.procesados.delete(d.id); });
    if (aviso) avisa(aviso[0], aviso[1]);
  }
}
function convertirLlegada(b, refLl, x, llId) {
  const cuando = x.ts && x.ts.toDate ? x.ts.toDate() : new Date();
  b.delete(refLl);
  if (hoyISO(cuando) !== hoyISO()) return null;
  const hora = hhmm(cuando), hoy = hoyISO();
  const pendientes = citasDe(hoy).filter((y) => y.est === 'pendiente');
  const { c, dudas } = identificar(x, pendientes);
  const cita = c && pendientes.find((y) => y.cl === c.id);
  if (c) {
    // Lo que escribió el cliente y su celular quedan en la ficha para reconocerlo la próxima vez.
    const extra = {}, nn = normal(x.nombre);
    if (x.tel && !c.tel) extra.tel = x.tel;
    if (c.oculto) extra.oculto = false;
    if (nn && nn !== normal(c.n) && !arr(c.alias).includes(nn)) extra.alias = arrayUnion(nn);
    if (x.dev && !arr(c.devs).includes(x.dev)) extra.devs = arrayUnion(x.dev);
    if (Object.keys(extra).length) b.set(ref('clientes', c.id), extra, { merge: true });
  }
  if (cita) {
    b.set(ref('citas', cita.id), { est: 'llego', llego: hora }, { merge: true });
    E.cmp[cita.id] = undefined;
    return [`${capitalizar(primerNombre(c.n))} llegó`, `Su hora ${cita.h}`];
  }
  let id = c && c.id;
  if (!id) {
    // Nadie seguro: ficha nueva. Si se parece a alguien, queda "sin confirmar" y el barbero decide en Hoy.
    id = 'll' + llId;
    b.set(ref('clientes', id), sinVacios({ n: capitalizar(x.nombre), tel: x.tel || '', corte: [], vis: 0, creado: Date.now(),
      devs: x.dev ? [x.dev] : [], prov: dudas.length ? true : undefined }), { merge: true });
  }
  b.set(ref('citas', 'll' + llId), sinVacios({ fecha: hoy, h: hora, cl: id, serv: 'basico', est: 'llego', llego: hora, sinHora: true, conHora: !!x.conHora,
    creado: Date.now(), dudas: !c && dudas.length ? dudas : undefined }), { merge: true });
  const quien = capitalizar(primerNombre(c ? c.n : x.nombre));
  return [`${quien} llegó`, !c && dudas.length ? `¿Es ${cli(dudas[0]).n}? Confírmalo en Hoy` : 'Sin hora: quedó en la fila'];
}

/* ---------- Arranque ---------- */
function oirDatos() {
  onSnapshot(doc(db, 'barberias', E.b, 'config', 'app'), META, (s) => {
    if (s.exists()) { const p = s.data().p; if (p && p !== E.p) { E.p = p; unirse(); } }
    else if (!s.metadata.fromCache && !E.creando) { E.creando = true; setDoc(s.ref, { p: idAzar(20), creado: Date.now() }).catch(fallo); }
  }, (e) => console.error('config', e));
  onSnapshot(doc(db, 'barberias', E.b, 'config', 'precios'), (s) => {
    aplicarPrecios(s.exists() ? s.data() : null); pedirRender();
  }, (e) => console.error('precios', e));
  const listo = () => {
    if (E.fase === 'cargando' && E.cargado.clientes && E.cargado.citas) E.fase = 'app';
    procesarLlegadas(); pedirRender();
  };
  onSnapshot(R('clientes'), META, (s) => {
    E.clientes = {}; s.docs.forEach((d) => { E.clientes[d.id] = Object.assign({ id: d.id }, d.data()); });
    E.cargado.clientes = true; E.offline = s.metadata.fromCache; listo();
  }, (e) => console.error('clientes', e));
  onSnapshot(query(R('citas'), where('fecha', '>=', sumarDias(hoyISO(), -21))), META, (s) => {
    E.citas = s.docs.map((d) => Object.assign({ id: d.id }, d.data())).filter((c) => c.est !== 'quitada');
    E.cargado.citas = true; E.offline = s.metadata.fromCache; listo();
  }, (e) => console.error('citas', e));
  onSnapshot(query(R('visitas'), where('fecha', '>=', mesAntes(hoyISO().slice(0, 8) + '01'))), (s) => {
    E.visitas = s.docs.map((d) => Object.assign({ id: d.id }, d.data())); pedirRender();
  }, (e) => console.error('visitas', e));
  /* v5: horario, bloqueos y bot de Instagram */
  onSnapshot(doc(db, 'barberias', E.b, 'config', 'horario'), (s) => { E.horario = horarioValido(s.exists() ? s.data() : null); pedirRender(); }, (e) => console.error('horario', e));
  onSnapshot(doc(db, 'barberias', E.b, 'config', 'bot'), (s) => { E.bot = s.exists() ? s.data() : {}; pedirRender(); }, (e) => console.error('bot', e));
  onSnapshot(query(R('bloqueos'), where('fecha', '>=', sumarDias(hoyISO(), -7))), (s) => {
    E.bloqueos = s.docs.map((d) => Object.assign({ id: d.id }, d.data())); pedirRender();
  }, (e) => console.error('bloqueos', e));
  let primeraVez = true;
  onSnapshot(R('avisos'), (s) => {
    const antes = new Set(E.avisos.map((x) => x.id));
    E.avisos = s.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => (b.creado || 0) - (a.creado || 0));
    // Con la app abierta, lo nuevo del bot también sale como aviso abajo.
    const nuevo = !primeraVez && E.avisos.find((x) => !antes.has(x.id));
    primeraVez = false;
    if (nuevo) avisa(nuevo.tipo === 'reserva' ? 'Hora nueva por Instagram' : nuevo.tipo === 'derivado' ? 'Te necesitan en Instagram' : 'Instagram', nuevo.texto || '');
    else pedirRender();
  }, (e) => console.error('avisos', e));
}

async function arrancar() {
  const cfg = EMU ? CONFIG_EMU : firebaseConfig;
  if (!cfg) { E.fase = 'sinConfig'; return render(); }
  const qs = new URLSearchParams(location.search);
  let b = qs.get('b');
  if (!codigoOk(b)) { const g = leerLocal('bv_llave'); b = codigoOk(g) ? g : null; }
  if (!b) { E.fase = 'bienvenida'; E.form = { link: '' }; return render(); }
  guardarLocal('bv_llave', b);
  // El link con ?b= queda en la barra: así "Agregar a inicio" en el iPhone guarda la app ya con el código.
  if (qs.get('b') !== b) { qs.set('b', b); history.replaceState(null, '', location.pathname + '?' + qs.toString()); }
  E.b = b; E.fase = 'cargando'; render();
  iniciar(cfg, EMU, true);
  try { E.uid = await entrar(); } catch (e) { console.error(e); E.fase = 'error'; return render(); }
  oirDatos();
}

if ('serviceWorker' in navigator && !EMU) navigator.serviceWorker.register('sw.js').catch(() => {});
arrancar();
window.__E = E; // para las pruebas automáticas
